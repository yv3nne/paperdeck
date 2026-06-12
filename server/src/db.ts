/**
 * Postgres pool + schema bootstrap for the PaperDeck self-hosting server.
 *
 * The schema is intentionally tiny: users for auth, and one jsonb blob per
 * project (the ProjectData unit from @paperdeck/core). Sync is last-write-wins
 * with a monotonically increasing `version` integer per project.
 */

import pg from 'pg';

const connectionString = process.env.DATABASE_URL;
if (!connectionString) {
  console.error('[paperdeck] DATABASE_URL is required (e.g. postgres://user:pass@db:5432/paperdeck)');
  process.exit(1);
}

export const pool = new pg.Pool({ connectionString });

const SCHEMA_SQL = `
CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TABLE IF NOT EXISTS users (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email         text UNIQUE NOT NULL,
  password_hash text NOT NULL,
  created_at    timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS projects (
  id         text PRIMARY KEY,
  user_id    uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name       text NOT NULL,
  data       jsonb NOT NULL,
  version    integer NOT NULL DEFAULT 1,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS projects_user_id_idx ON projects (user_id);
`;

/**
 * Create the schema if it does not exist yet. Retries so the api container
 * survives the window where Postgres is still starting up.
 */
export async function bootstrapSchema(retries = 10, delayMs = 2000): Promise<void> {
  for (let attempt = 1; ; attempt++) {
    try {
      await pool.query(SCHEMA_SQL);
      console.log('[paperdeck] database schema ready');
      return;
    } catch (err) {
      if (attempt >= retries) throw err;
      console.warn(
        `[paperdeck] database not ready (attempt ${attempt}/${retries}), retrying in ${delayMs}ms:`,
        err instanceof Error ? err.message : err
      );
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
  }
}
