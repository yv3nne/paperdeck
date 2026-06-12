# PaperDeck Server (self-hosting)

A small sync/auth backend so you can run PaperDeck under your own domain on
any VPS. It stores user accounts and one JSON blob per project (the
`ProjectData` unit from `@paperdeck/core`). The desktop app is the primary
client; sync is last-write-wins with a per-project `version` counter.

The stack is three containers: **Postgres 16** (data), the **API**
(Express, port 8080 internal), and **Caddy** (reverse proxy with automatic
TLS — by default from Buypass, an EU-based CA, using a P-384 EC certificate).

## Deploy on a VPS

1. **Point DNS at the box.** Create an A (and optionally AAAA) record for
   your domain, e.g. `paperdeck.example.com`, pointing at the VPS IP. Wait
   for it to resolve — ACME issuance needs it.
2. **Copy this `server/` directory** to the VPS (or clone the repo) and
   create your config:

   ```sh
   cd server
   cp .env.example .env
   $EDITOR .env        # set DOMAIN, ACME_EMAIL, JWT_SECRET, POSTGRES_PASSWORD
   ```

   Generate a strong JWT secret with `openssl rand -hex 32`.
3. **Start the stack** (Docker + the compose plugin must be installed, and
   ports 80/443 open):

   ```sh
   docker compose up -d
   ```

   Caddy obtains the certificate on first start; after ~30 seconds
   `https://<your-domain>/healthz` should return `{"ok":true}`.
4. **Create the owner account.** Even with onboarding disabled, the *first*
   account can always be registered — do it from the desktop app
   (Settings → Hosting → enter your domain → Create account), or via curl:

   ```sh
   curl -X POST https://paperdeck.example.com/auth/register \
     -H 'Content-Type: application/json' \
     -d '{"email":"you@example.com","password":"a-strong-password"}'
   ```

## Turning onboarding on/off

`ONBOARDING_ENABLED` in `.env` controls public registration:

- `false` (default) — `POST /auth/register` returns 403 once at least one
  user exists. The very first account is always allowed, so a fresh server
  is never locked out.
- `true` — anyone who can reach the server may create an account.

After editing `.env`, apply with `docker compose up -d` (the api container
is recreated with the new value).

## Changing the domain

`DOMAIN` in `.env` is the single global switch. To move the server to a new
hostname:

1. Point the new DNS record at the VPS.
2. Edit `DOMAIN=` in `.env`.
3. `docker compose up -d` — Caddy picks up the new site address and issues a
   fresh certificate automatically.
4. Update the domain in the desktop app (Settings → Hosting).

To use Let's Encrypt instead of Buypass, delete the
`issuer acme https://api.buypass.com/acme/directory` line in `Caddyfile`
and run `docker compose restart caddy`.

## Pointing the desktop app at the server

In PaperDeck: **Settings → Hosting**, enter your domain
(e.g. `paperdeck.example.com`), then sign in or create the owner account.
Projects sync as whole blobs; the most recent save wins, and the server
returns an incrementing `version` so clients can notice concurrent edits.

## API summary

All bodies are JSON. Authenticated routes need `Authorization: Bearer <token>`.

| Route | Description |
|---|---|
| `POST /auth/register` | `{email, password}` → `{token, user}` (403 when onboarding is off and a user exists) |
| `POST /auth/login` | `{email, password}` → `{token, user}` |
| `GET /me` | Current user |
| `GET /projects` | List `{id, name, version, updatedAt}` |
| `GET /projects/:id` | Full blob: `{id, name, version, updatedAt, data}` |
| `PUT /projects/:id` | Upsert; body is the `ProjectData` blob → `{id, version, updatedAt}` |
| `DELETE /projects/:id` | Remove a project (204) |
| `GET /healthz` | Liveness + DB check |

## Operations

- **Logs:** `docker compose logs -f api`
- **Backup:** `docker compose exec db pg_dump -U paperdeck paperdeck > backup.sql`
- **Update:** pull the new code, then `docker compose up -d --build`

## Local development (without Docker)

```sh
DATABASE_URL=postgres://localhost/paperdeck JWT_SECRET=dev \
  npm run dev -w @paperdeck/server
```
