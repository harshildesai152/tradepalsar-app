# Changelog

## 0.2.1 (2026-12-23), fixes after a full review, not deployed

- **Fixed, server and connection.** Older chat messages were added below the new ones; they now go to their own place. A quiet chat can load its old messages (before, it looked empty). An update was lost when one read failed; it is now asked for again. A client who is removed while the app is open no longer keeps seeing the trades. Form errors use plain words. Members removed from a channel no longer get its pin events.
- **Fixed, rules.** A double tap can't send, save or raise the same thing twice. A stop loss moved past the entry price ends as "Trailing stop hit", not as a loss. A draft needs valid levels, in the demo as on the server. Notifications about a new client open My Clients, and complaints open the Complaints tab.
- **Fixed, demo.** The clock jumped back to the morning after a while and trades ended early. It now runs at normal speed and only moves forward. A new day starts with fresh trades.
- **Screens.** Dashboards show one line per trade. Finished trades show the exit price. Cut-off text, uneven boxes, hidden filters and the crowded phone bar are fixed; iPhones no longer zoom into fields. If one screen fails, the menu stays usable.
- API tests: 76 to 77.

## 0.2.0 (2026-12-23), AP platform, not deployed

- **AP verification.** Seven checks (identity, PAN, broker, exchange, AP registration, segments, broker's written approval to publish), each with a document, a reviewer's decision and a one-year validity. PAN and documents are encrypted; only a masked value is shown. A workspace opens when its base checks are approved. Changing the broker, registration number or segments sends the related checks back for review.
- **Publishing rights** by registration type (AP, Research Analyst, Investment Adviser, Stockbroker) and content type, checked by the server on every publish. These are draft product rules; see `docs/AP_PLATFORM.md`.
- **Trades.** Entry active, part booking, stop loss to cost after entry, automatic end at market close or contract expiry, and the trade card plus every update posted in the channels it was published to. Recorded by the AP until a price feed is connected.
- **Clients** can join with a shared code and wait for the AP's approval. Channels have a fixed type and can be archived and restored. Inbox flags, announcements in channels, replies to complaints.
- **New screens** at `/ap`, `/client`, `/review` and `/join`. Sign-in now opens `/ap` and `/client`. The earlier screens under `/broker` and `/app` still work.
- Fixed: an AP did not see "Read" live when a client read a message.
- Migration `0003` only adds columns and tables. API tests: 57 to 76.

## 0.1.0 (2026-12-19), first build, not deployed

### Phase 1: audit
- Read-only audit of `harshildesai152/tradepalsar`, its Render service, Vercel project and database usage (`docs/AUDIT.md`). Nothing in that repo or its services was changed.

### Phase 2: foundation
- FastAPI + async SQLAlchemy + PostgreSQL API with Alembic migrations (`0001`, `0002`).
- Multi-tenant model: platform admin, broker tenants (owner/staff), clients; one membership per user.
- Tenant isolation enforced twice: query scoping from the signed-in principal and Postgres `FORCE ROW LEVEL SECURITY`. Tenant ids from the browser are never trusted.
- Auth: bcrypt passwords, 15-minute access JWT, rotating httpOnly refresh cookie with reuse detection, CSRF header on refresh, TOTP two-factor (required for admins and broker owners), lockout, rate limits.
- Append-only audit log, consents, immutable signal versions and events (database triggers).

### Phase 3: core app
- Broker applications and admin approval; invitations with consents; client approval; groups.
- Signal drafts, audience preview with recipient-count confirmation, idempotent publish, immutable versions, modify/target/stop-loss/cancel/close, expiry job, publisher-recorded outcomes.
- Delivery funnel per recipient: dispatched, delivered, opened, acknowledged.
- Publishing modes disabled / pilot / live, live gated on verified registration.
- Next.js PWA with separate admin, sub-broker and client apps on the white-theme design system.

### Phase 4: communication
- Trade Chat: direct, group and signal-discussion conversations, attachments (encrypted at rest, type and size checked), read receipts, edits, history.
- WebSocket realtime with first-frame authentication; transactional outbox; in-app notifications with preferences and quiet hours; Web Push with retries and lock-screen-safe text; announcements.

### Phase 5: production readiness
- Admin dashboard, monitoring, compliance and audit views; support requests.
- Installable PWA (manifest, icons, service worker that never caches API data, offline page), security headers.
- 57 automated API tests; end-to-end smoke script through the real web proxy and WebSocket (`apps/api/scripts/e2e_smoke.py`).
- Deployment prep: `render.yaml`, `docs/DEPLOYMENT.md`.
