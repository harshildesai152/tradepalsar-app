# Changelog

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
