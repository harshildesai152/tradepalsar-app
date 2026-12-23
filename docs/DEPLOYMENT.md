# Deployment

Nothing in this repository deploys itself. Every step below needs the owner's go-ahead,
and none of them changes the existing `tradepalsar` site, its Render service or its tables.

## 1. Database: the one TradePulse already uses
Give the API the same `DATABASE_URL` as the TradePulse backend, exactly as it is (`postgres://`,
`?sslmode=require&channel_binding=require` and the `-pooler` address all work).

`alembic upgrade head` (Render runs it before each deploy) then creates, in that database:

- the schema `tradepulsar_app`, with every table of this app. TradePulse keeps its tables in `public`;
  some have the same name (`users`, `signals`), and the two never meet.
- the role `tradepulsar_app_rw`. It cannot log in, cannot skip row-level security, and has rights only
  in that schema. The API switches to it in every transaction, so even a mistake in a query cannot read
  or change TradePulse data. The API refuses to start if row-level security would not apply.

To remove the app completely: `DROP SCHEMA tradepulsar_app CASCADE; DROP ROLE tradepulsar_app_rw;`

What keeps the shared database healthy:

- **It may sleep.** The API runs no query on a timer. `/api/health`, which Render calls every few seconds,
  does not touch the database; `/api/ready` does.
- **Few connections.** At most 8 (`DB_POOL_SIZE` + `DB_MAX_OVERFLOW`), one per request.
- **Files are limited.** 3 MB each, 60 MB per workspace, and none at all once the whole database, TradePulse
  included, reaches `DATABASE_SIZE_LIMIT_MB` (900, for a plan with 1 GB). Messages and trades go on.
- **No endless queries.** Every statement stops after 15 seconds.

## 2. API on Render
`render.yaml` describes one new web service, `tradepulsar-app-api` (Starter plan, always on,
needed for WebSockets and the delivery workers). Set the `sync: false` values in Render.
Generate secrets locally:

```
python -c "from cryptography.fernet import Fernet;print(Fernet.generate_key().decode())"   # ENCRYPTION_KEY
npx web-push generate-vapid-keys                                                          # VAPID keys
```
The API refuses to start in production with development secrets.

## 3. Web on Vercel
New Vercel project, root directory `apps/web`, framework Next.js. Environment variables:

| Name | Value |
|---|---|
| `API_ORIGIN` | `https://<render-service>.onrender.com` |
| `NEXT_PUBLIC_WS_URL` | `wss://<render-service>.onrender.com/ws` |

`/api/*` is proxied through Next, so the refresh cookie stays first-party.

## 4. First admin
Run once in the Render shell:
```
ADMIN_PASSWORD='<strong password>' python -m app.cli.create_admin --email you@yourdomain --name "Your Name"
```
Sign in and set up two-factor authentication (required for admins and broker owners).

## 5. Before live distribution
Publishing mode starts as **disabled** for every broker. Admins can enable **pilot** (small invited audience).
**Live** requires a verified SEBI registration on the broker and should wait for securities-law review.

## 6. Smoke test after deploy
```
cd apps/api && python scripts/e2e_smoke.py --web https://<vercel-url> --ws wss://<render>/ws \
  --admin-email ... --admin-password ... --admin-totp-secret ...
```
It creates a throwaway broker and client (`smoke-*@example.com`), so run it on a staging database.

