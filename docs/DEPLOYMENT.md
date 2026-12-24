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
Render makes `JWT_SECRET` and `ENCRYPTION_KEY` itself.
Keep a copy of `ENCRYPTION_KEY`: without it, stored PAN numbers and two-factor secrets cannot be read.
The API refuses to start in production with development secrets. The keys for push notifications are made
at the first start and kept, encrypted, in the database.

| Name | Value |
|---|---|
| `DATABASE_URL` | The same as in the TradePulse service |
| `PUBLIC_APP_URL`, `CORS_ORIGINS` | The address of the website |
| `ADMIN_EMAIL` | Your email address. While there is no admin, it gets a link to choose a password |
| `VAPID_SUBJECT` | `mailto:` and your support address |
| `BREVO_API_KEY`, `EMAIL_FROM` | For emails. `EMAIL_FROM` must be a sender that is confirmed at Brevo |

A free Brevo account sends 300 emails a day, and TradePulse's sign-in codes use the same account. So this app
stops notices after 100 emails in 24 hours (`EMAIL_DAILY_NOTICES`) and everything after 180 (`EMAIL_DAILY_LIMIT`).

## 3. Web on Vercel
New Vercel project, root directory `apps/web`, framework Next.js. Environment variables:

| Name | Value |
|---|---|
| `API_ORIGIN` | `https://<render-service>.onrender.com` |
| `NEXT_PUBLIC_WS_URL` | `wss://<render-service>.onrender.com/ws` |
| `NEXT_PUBLIC_COMPANY_NAME`, `NEXT_PUBLIC_CONTACT_EMAIL` | Shown in the terms and the privacy policy |
| `NEXT_PUBLIC_LEGAL_APPROVED` | `true` once a lawyer has checked both. Until then they are marked "Draft" |

`/api/*` is proxied through Next, so the refresh cookie stays first-party.

## 4. First admin
The address in `ADMIN_EMAIL` gets a link at the first start. Without emails, run this once in the Render shell:
```
ADMIN_PASSWORD='<strong password>' python -m app.cli.create_admin --email you@yourdomain --name "Your Name"
```
Sign in, set up two-factor authentication (required for admins and APs) and save the recovery codes.

## 5. Before real clients
- Publishing starts as **off** for every AP. **Pilot** is for a small test group and marks every trade.
  **Live** needs a verified broker approval or a Research Analyst registration.
- Have the terms, the privacy policy and `docs/AP_PLATFORM.md` checked by a lawyer.
- Live prices need a licensed provider. Without one, APs record entry, targets and stop loss themselves.

## 6. Smoke test after deploy
```
cd apps/api && python scripts/e2e_smoke.py --web https://<vercel-url> --ws wss://<render>/ws \
  --admin-email ... --admin-password ... --admin-totp-secret ...
```
It creates a throwaway broker and client (`smoke-*@example.com`), so run it on a staging database.

