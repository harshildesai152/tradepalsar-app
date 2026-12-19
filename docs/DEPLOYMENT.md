# Deployment

Nothing in this repository deploys itself. Every step below needs the owner's go-ahead,
and none of them touches the existing `tradepalsar` site, its Render service or its Neon database.

## 1. Database (owner action)
Create a **new** Neon project or branch for this app. Copy its connection string as
`postgresql+asyncpg://USER:PASSWORD@HOST/DB?ssl=require` into the API's `DATABASE_URL`.
Migrations are additive and run with `alembic upgrade head` (Render runs it before each deploy).
The app role must **not** be a superuser or have `BYPASSRLS`, or row-level security is skipped.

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
