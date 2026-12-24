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

## 6. How much it carries
Measured on 24 Dec 2026 on one test machine, with the API held to half a CPU like Render's Starter plan, a database
of 800,000 notices, 160,000 messages and 101 APs, and 1,000 clients of one AP connected at once:

| | Time |
|---|---|
| A new trade is on all 1,000 screens | 0.5 s |
| A changed stop loss is on all of them | 0.3 s |
| 1,000 push messages, when each takes the push service 0.12 s | 7 s |
| Everyone back and up to date after a restart | about 1 min |
| Memory of the API (Starter has 512 MB) | 170 MB |

The database ran on the same machine, so with Neon every step takes a little longer. If 1,000 people open the app within
the same minute, half a CPU is fully busy: they wait some seconds. A larger plan helps there. Keep **one** instance:
open connections and limits live in its memory.

One trade writes about 0.9 KB for each client. An AP with 1,000 clients, 10 trades a day and 3 changes to each adds
about 25 MB a day, most of it notices that are cleared again. Watch "Database size" under Monitoring.

## 7. Smoke test after deploy
```
cd apps/api && python scripts/e2e_smoke.py --web https://<vercel-url> --ws wss://<render>/ws \
  --admin-email ... --admin-password ... --admin-totp-secret ...
```
It creates a throwaway broker and client (`smoke-*@example.com`), so run it on a staging database.

