/**
 * PaperDeck self-hosting sync/auth server.
 *
 * Stores users and one ProjectData jsonb blob per project. The desktop app is
 * the primary client (Settings → Hosting → domain). Sync is deliberately
 * simple: last-write-wins, with an integer `version` bumped on every PUT so
 * clients can detect that the server copy moved underneath them.
 *
 * Env:
 *   PORT                http port (default 8080)
 *   DATABASE_URL        postgres connection string
 *   JWT_SECRET          secret for signing auth tokens (required)
 *   ONBOARDING_ENABLED  "true" to allow open registration. When "false"
 *                       (default) /auth/register is closed — except while the
 *                       users table is empty, so the owner account can always
 *                       be created on a fresh deployment.
 *   DOMAIN              informational; the public hostname Caddy serves.
 */

import express, { type NextFunction, type Request, type Response } from 'express';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { z } from 'zod';
import { bootstrapSchema, pool } from './db.js';

// ---------------------------------------------------------------------------
// Config
// ---------------------------------------------------------------------------

const PORT = Number(process.env.PORT ?? 8080);
const ONBOARDING_ENABLED = (process.env.ONBOARDING_ENABLED ?? 'false') === 'true';
const DOMAIN = process.env.DOMAIN ?? '';

const secretFromEnv = process.env.JWT_SECRET;
if (!secretFromEnv) {
  console.error('[paperdeck] JWT_SECRET is required — set it in .env');
  process.exit(1);
}
const JWT_SECRET: string = secretFromEnv;
const TOKEN_TTL = '30d';

// ---------------------------------------------------------------------------
// Validation schemas
// ---------------------------------------------------------------------------

const credentialsSchema = z.object({
  email: z.string().email(),
  password: z.string().min(8, 'password must be at least 8 characters'),
});

/**
 * The server treats ProjectData as an opaque blob; it only insists on the
 * embedded `project.id` / `project.name` it needs for listing and routing.
 */
const projectDataSchema = z
  .object({
    project: z
      .object({
        id: z.string().min(1).max(128),
        name: z.string().min(1),
      })
      .passthrough(),
  })
  .passthrough();

// Desktop app generates ids like "prj_m4x…", so any short string is valid.
const uuidSchema = z.string().min(1).max(128);

// ---------------------------------------------------------------------------
// Auth helpers
// ---------------------------------------------------------------------------

interface AuthedRequest extends Request {
  userId?: string;
}

function signToken(userId: string, email: string): string {
  return jwt.sign({ sub: userId, email }, JWT_SECRET, { expiresIn: TOKEN_TTL });
}

function requireAuth(req: AuthedRequest, res: Response, next: NextFunction): void {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) {
    res.status(401).json({ error: 'missing bearer token' });
    return;
  }
  try {
    const payload = jwt.verify(header.slice('Bearer '.length), JWT_SECRET);
    if (typeof payload === 'string' || typeof payload.sub !== 'string') {
      throw new Error('malformed token payload');
    }
    req.userId = payload.sub;
    next();
  } catch {
    res.status(401).json({ error: 'invalid or expired token' });
  }
}

/** Wrap an async handler so rejections reach the error middleware. */
function wrap(fn: (req: AuthedRequest, res: Response) => Promise<void>) {
  return (req: Request, res: Response, next: NextFunction): void => {
    fn(req as AuthedRequest, res).catch(next);
  };
}

function isUniqueViolation(err: unknown): boolean {
  return typeof err === 'object' && err !== null && (err as { code?: string }).code === '23505';
}

// ---------------------------------------------------------------------------
// App
// ---------------------------------------------------------------------------

const app = express();
app.disable('x-powered-by');
// Behind Caddy (TLS terminator) — trust the first proxy hop so req.ip is the
// real client address (used by the auth rate limiter) and not Caddy's.
app.set('trust proxy', 1);

// Security headers on every response. TLS is terminated by Caddy; HSTS here is
// belt-and-suspenders so the policy ships even if the proxy config drifts.
app.use((_req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
  res.setHeader('Strict-Transport-Security', 'max-age=63072000; includeSubDomains; preload');
  next();
});

// Project blobs can be large (page-1 thumbnails are inlined as data URLs).
app.use(express.json({ limit: '50mb' }));

/**
 * Minimal in-memory per-IP rate limiter (no extra dependency). Guards the auth
 * endpoints against credential brute-forcing. For a multi-instance deployment,
 * swap this for a shared store (Redis) keyed the same way.
 */
function rateLimit(opts: { windowMs: number; max: number }) {
  const hits = new Map<string, { count: number; reset: number }>();
  return (req: Request, res: Response, next: NextFunction): void => {
    const now = Date.now();
    const key = req.ip ?? 'unknown';
    const rec = hits.get(key);
    if (!rec || rec.reset <= now) {
      hits.set(key, { count: 1, reset: now + opts.windowMs });
    } else {
      rec.count += 1;
      if (rec.count > opts.max) {
        res.setHeader('Retry-After', Math.ceil((rec.reset - now) / 1000).toString());
        res.status(429).json({ error: 'too many requests — slow down and try again later' });
        return;
      }
    }
    // Opportunistic cleanup so the map can't grow unbounded.
    if (hits.size > 5000) for (const [k, v] of hits) if (v.reset <= now) hits.delete(k);
    next();
  };
}

// 10 attempts / 15 min / IP on the credential endpoints.
const authLimiter = rateLimit({ windowMs: 15 * 60 * 1000, max: 10 });

// --- Health ----------------------------------------------------------------

app.get('/healthz', wrap(async (_req, res) => {
  try {
    await pool.query('SELECT 1');
    res.json({ ok: true });
  } catch {
    res.status(503).json({ ok: false, error: 'database unreachable' });
  }
}));

// --- Auth ------------------------------------------------------------------

app.post('/auth/register', authLimiter, wrap(async (req, res) => {
  const parsed = credentialsSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'invalid body' });
    return;
  }
  const email = parsed.data.email.toLowerCase();

  if (!ONBOARDING_ENABLED) {
    // Onboarding closed — but always allow the very first (owner) account.
    const { rows } = await pool.query('SELECT 1 FROM users LIMIT 1');
    if (rows.length > 0) {
      res.status(403).json({ error: 'registration is disabled on this server' });
      return;
    }
  }

  const passwordHash = await bcrypt.hash(parsed.data.password, 12);
  try {
    const { rows } = await pool.query<{ id: string; email: string; created_at: string }>(
      'INSERT INTO users (email, password_hash) VALUES ($1, $2) RETURNING id, email, created_at',
      [email, passwordHash]
    );
    const user = rows[0];
    if (!user) throw new Error('insert returned no row');
    res.status(201).json({
      token: signToken(user.id, user.email),
      user: { id: user.id, email: user.email, createdAt: user.created_at },
    });
  } catch (err) {
    if (isUniqueViolation(err)) {
      res.status(409).json({ error: 'an account with this email already exists' });
      return;
    }
    throw err;
  }
}));

app.post('/auth/login', authLimiter, wrap(async (req, res) => {
  const parsed = credentialsSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'email and password are required' });
    return;
  }
  const email = parsed.data.email.toLowerCase();
  const { rows } = await pool.query<{ id: string; email: string; password_hash: string }>(
    'SELECT id, email, password_hash FROM users WHERE email = $1',
    [email]
  );
  const user = rows[0];
  const ok = user ? await bcrypt.compare(parsed.data.password, user.password_hash) : false;
  if (!user || !ok) {
    res.status(401).json({ error: 'invalid email or password' });
    return;
  }
  res.json({ token: signToken(user.id, user.email), user: { id: user.id, email: user.email } });
}));

app.get('/me', requireAuth, wrap(async (req, res) => {
  const { rows } = await pool.query<{ id: string; email: string; created_at: string }>(
    'SELECT id, email, created_at FROM users WHERE id = $1',
    [req.userId]
  );
  const user = rows[0];
  if (!user) {
    res.status(404).json({ error: 'user not found' });
    return;
  }
  res.json({ id: user.id, email: user.email, createdAt: user.created_at });
}));

// --- Project sync ------------------------------------------------------------

app.get('/projects', requireAuth, wrap(async (req, res) => {
  const { rows } = await pool.query<{
    id: string;
    name: string;
    version: number;
    updated_at: string;
  }>(
    'SELECT id, name, version, updated_at FROM projects WHERE user_id = $1 ORDER BY updated_at DESC',
    [req.userId]
  );
  res.json({
    projects: rows.map((r) => ({ id: r.id, name: r.name, version: r.version, updatedAt: r.updated_at })),
  });
}));

app.get('/projects/:id', requireAuth, wrap(async (req, res) => {
  const id = uuidSchema.safeParse(req.params.id);
  if (!id.success) {
    res.status(400).json({ error: 'invalid project id' });
    return;
  }
  const { rows } = await pool.query<{
    id: string;
    name: string;
    data: unknown;
    version: number;
    updated_at: string;
  }>(
    'SELECT id, name, data, version, updated_at FROM projects WHERE id = $1 AND user_id = $2',
    [id.data, req.userId]
  );
  const row = rows[0];
  if (!row) {
    res.status(404).json({ error: 'project not found' });
    return;
  }
  res.json({ id: row.id, name: row.name, version: row.version, updatedAt: row.updated_at, data: row.data });
}));

app.put('/projects/:id', requireAuth, wrap(async (req, res) => {
  const id = uuidSchema.safeParse(req.params.id);
  if (!id.success) {
    res.status(400).json({ error: 'invalid project id' });
    return;
  }
  const parsed = projectDataSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'body must be a ProjectData blob with project.id and project.name' });
    return;
  }
  if (parsed.data.project.id !== id.data) {
    res.status(400).json({ error: 'project.id in body does not match URL' });
    return;
  }

  // Last-write-wins upsert. The WHERE on the conflict branch means a project
  // id owned by another user is never overwritten (0 rows → 403 below).
  const { rows } = await pool.query<{ version: number; updated_at: string }>(
    `INSERT INTO projects (id, user_id, name, data, version, updated_at)
     VALUES ($1, $2, $3, $4, 1, now())
     ON CONFLICT (id) DO UPDATE
       SET name = EXCLUDED.name,
           data = EXCLUDED.data,
           version = projects.version + 1,
           updated_at = now()
       WHERE projects.user_id = $2
     RETURNING version, updated_at`,
    [id.data, req.userId, parsed.data.project.name, JSON.stringify(parsed.data)]
  );
  const row = rows[0];
  if (!row) {
    res.status(403).json({ error: 'project id belongs to another user' });
    return;
  }
  res.json({ id: id.data, version: row.version, updatedAt: row.updated_at });
}));

app.delete('/projects/:id', requireAuth, wrap(async (req, res) => {
  const id = uuidSchema.safeParse(req.params.id);
  if (!id.success) {
    res.status(400).json({ error: 'invalid project id' });
    return;
  }
  const result = await pool.query('DELETE FROM projects WHERE id = $1 AND user_id = $2', [
    id.data,
    req.userId,
  ]);
  if (result.rowCount === 0) {
    res.status(404).json({ error: 'project not found' });
    return;
  }
  res.status(204).end();
}));

// --- Fallbacks ---------------------------------------------------------------

app.use((_req, res) => {
  res.status(404).json({ error: 'not found' });
});

app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
  console.error('[paperdeck] unhandled error:', err);
  if (!res.headersSent) {
    res.status(500).json({ error: 'internal server error' });
  }
});

// ---------------------------------------------------------------------------
// Startup
// ---------------------------------------------------------------------------

async function main(): Promise<void> {
  await bootstrapSchema();
  app.listen(PORT, () => {
    console.log(
      `[paperdeck] server listening on :${PORT}` +
        (DOMAIN ? ` (public domain: ${DOMAIN})` : '') +
        ` — onboarding ${ONBOARDING_ENABLED ? 'enabled' : 'disabled (first account still allowed)'}`
    );
  });
}

main().catch((err) => {
  console.error('[paperdeck] fatal startup error:', err);
  process.exit(1);
});
