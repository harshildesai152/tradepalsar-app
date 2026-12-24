# Trade Pulsar app

A private place for exchange-approved Authorised Persons (APs) to share trades with their own clients and talk to them.

- `apps/api`: FastAPI, async SQLAlchemy, PostgreSQL (row-level security), Alembic, WebSockets, Web Push.
- `apps/web`: Next.js 16 PWA, Tailwind v4, white-theme design system.
- `docs/AUDIT.md`: audit of the existing Trade Pulsar repository. `docs/DEPLOYMENT.md`: how to deploy.

Trade Pulsar sends information only. It never takes broker passwords, OTPs or client funds,
and it never invents performance figures: outcomes are what the publisher records.

## Screens

| Address | For |
|---|---|
| `/apply`, `/login`, `/mfa`, `/forgot` | Registration, sign-in, forgotten password |
| `/ap` | AP app: verification, channels, trades, clients, inbox, team |
| `/join/<code>`, `/invite/<token>` | A client or team member joins an AP |
| `/client` | Client app |
| `/admin` | Platform administration, with verification review, questions, announcements, market data |
| `/open?trade=…` | Where notifications lead; opens the right app |

How verification, publishing rights and trades work: `docs/AP_PLATFORM.md`.

## Run locally

Needs Python 3.13, Node 22 and PostgreSQL 14 or newer. The database role must be able to create roles
(`CREATE ROLE tp LOGIN PASSWORD 'tp' CREATEROLE BYPASSRLS`, like the default role of a hosted database).

```
createdb tp_dev && createdb tp_test
cd apps/api
python -m venv .venv && .venv/bin/pip install -r requirements-dev.txt
cp .env.example .env
.venv/bin/alembic upgrade head
ADMIN_PASSWORD='choose-one' .venv/bin/python -m app.cli.create_admin --email you@example.com --name "You"
.venv/bin/uvicorn app.main:app --reload --port 8000

cd ../web
cp .env.example .env.local
npm install && npm run dev
```
Open http://localhost:3000 and sign in; you will be asked to set up two-factor authentication.

## Tests

```
cd apps/api && TEST_DATABASE_URL=postgresql+asyncpg://tp:tp@127.0.0.1:5432/tp_test .venv/bin/pytest -q
cd apps/web && npm run lint && npm run build
cd apps/api && .venv/bin/python scripts/e2e_smoke.py --admin-email ... --admin-password ... --enrol-admin
```
