# Phase 1: Audit of the existing Trade Pulsar project

Date: 19 Dec 2026. Source: `harshildesai152/tradepalsar` at commit `a79a66c` (read-only clone),
plus a read-only look at the Render and Vercel accounts. Nothing in the existing repo, the live
site, the Render service or the Neon database was changed.

## What exists today

| Area | Finding |
|---|---|
| Repo | Monorepo. `apps/backend` (FastAPI, Python 3.11+, async SQLAlchemy) and `apps/frontend` (Next.js 16.2.9, React 19, Tailwind v4). **The repo is public.** |
| Hosting | One Render web service `tradepalsar` (free plan, Singapore). One Vercel project `tradepalsar`. No Render Postgres; the database is Neon (external, no tool access from here). |
| Product | An intraday F&O analytics cockpit: sector scope, SP/CZ math, OI analytics, journal, watchlist. Live data from up to five personal Angel One logins via `AngelAccountPool`. |
| Auth | Email OTP registration + bcrypt password + JWT access (15 min) and refresh cookie (7 days). In-memory rate limiter. |
| Users | `users` table with integer ids, `is_admin` flag. No tenants, roles or memberships. |
| Signals | `signals` table: symbol, BUY/SELL, entry, one SL, one target. Created by `is_admin` users, **hard-deleted** on delete. No versions, audience, recipients or delivery tracking. |
| Chat | `chat_messages` keyed by a free-text `room_id`. No membership. |
| Realtime | `/ws` (market broadcast) and `/ws/chart`. Push only. |
| Design | White canvas, deep ink text, electric-blue accent in oklch tokens; Sora / DM Sans / Manrope / JetBrains Mono served locally. Branded "Orbit" in places. |
| Tests | 491 backend tests. On a clean machine with Python 3.13: **474 passed, 17 failed**, 1 deselected (needs a live Postgres). The failures are in OI/WS-slot/account-expiry tests and look environment-related; not investigated further because that code is not reused. |

## Security gaps confirmed in code

1. `/ws` and `/ws/chart` accept any connection; no authentication.
2. `POST /api/dashboard/admin/run/{step}` and `/admin/backfill` only require a logged-in user, not an admin.
3. `POST /api/auth/register` skips OTP verification when the code is `000000`.
4. `jwt_secret` falls back to a hard-coded development value if the env var is missing.
5. `GET /api/subbrokers` returns every active user's name and email to any logged-in user.
6. Chat: any logged-in user can read or write any `room_id`.
7. `POST /api/auth/forget` returns "No account for this email", revealing which emails exist.
8. No server-side session revocation; logout only clears the cookie.
9. Signals are hard-deleted, so there is no record of what clients were told.
10. Licensing: live market data comes from personal Angel One logins. This needs a commercial data
    licence before paid plans (flagged in the earlier audit; still true).

These are in the existing product and were **not** fixed there (that repo was out of scope). The new
app does not share code paths with them.

## What we reuse in the new app

- **Stack**: FastAPI + async SQLAlchemy + PostgreSQL, Next.js 16 + React 19 + Tailwind v4, Render + Vercel.
- **Patterns**: bcrypt hashing, sliding-window rate limiter, Brevo email, IST-friendly UTC handling.
- **Design system seed**: the white/blue oklch palette and the four self-hosted font families.

## What we do not reuse, and why

- **Market engines and Angel One pool**: the app is a communication product; analytics stay on the
  existing website.
- **The existing `users`, `signals` and `chat_messages` tables**: no tenant model, integer ids, no
  versioning or recipients. Reusing them would mean destructive changes to the production database.
  The app gets its **own database**. Linking existing website accounts later is a non-destructive
  follow-up (single sign-on or a one-time import), and needs your decision.

## Decision: separate repo and separate database

The app lives in the new private repo `harshildesai152/tradepalsar-app` with its own API service
and its own PostgreSQL database. The live site, its Render service and its Neon database are untouched.

**Changed on 23 Dec 2026, at the owner's request:** the app uses the existing Neon database, in a schema of
its own (`tradepulsar_app`), through a role that cannot reach TradePulse's tables. See `docs/DEPLOYMENT.md`.
It stays a separate service: on 20 to 23 Dec the existing one restarted 40 times, mostly because it ran out
of time or memory, so a second application inside it would take both down.
