# Changelog

## 0.4.0 (in progress), one working app on the existing database, not deployed

### Watchlist, Journal and News, three more pages with real data
- **The website's pages Watchlist, Journal and News are in the AP app, below Sector Scope & Stocks.** They are the website's own pages on the same server: a stock added, a trade written or a note changed in the app is on the website too, and the other way round.
- **Watchlist by touch:** the options of a list and the cross that removes a stock are always visible, and a stock is moved by its handle with one finger. On phones the name, the sector and the price fit next to each other. If the lists can't be loaded, the page says so instead of looking empty.
- **Journal:** trades with photos, notes, day plans, reviews, setup, backup and the import of a broker's file. The phone asks where to save a backup or a table for Excel. The form for a trade, the broker's import and the charts by hour fit a phone.
- **News:** the calendars and the live news. "Open source" opens the story in the phone's browser.
- The back button closes what is open on these pages first. News of the demo trades no longer pops up over pages with real data; the bell keeps it.

### Sector Scope & Stocks, the first page with real data
- **The website's page "Sector Scope & Stocks" is in the AP app, right below Overview.** It is the website's own page and it asks the same server, with the login of the app: the same sectors, stocks, numbers and logos, live every few seconds during market hours. After the market closes it shows the last session and says so.
- **Every stock has its logo and its whole name on phones too**, from 320 px wide. The website leaves the logo out of its cards there.
- The website's newer panel for the stocks is in: title, search, All / Bullish / Bearish and the Grid / List switch together.
- When the server sleeps or the internet is gone, the last data stays with a line that says so, and the page goes on by itself. It never shows sample numbers.
- "Export" copies the list for Excel or Google Sheets. On a tablet, the chart buttons of a stock open its page of the website in the browser.
- **33 stock logos from the website:** 28 stocks that had letters, and the right pictures for BIOCON, BRITANNIA, HAL, PATANJALI and PNB. They show on every page.
- How it works and how to add another page of the website: `apps/mobile/README.md`. All pages that are not the website's still show demo data.

### A shorter menu
- **Related pages are tabs of one page.** AP: Trades (Active, History, Analytics), Clients (Messages, Channels, Client List) and Settings (Workspace, Compliance), so 12 entries became 6. Client: Trades (Live, History), Chats (Channels, Personal Chat) and Account (My Account, My AP), so 9 became 5.
- Notifications open from the bell, which is on every page. Every old page is still there, and links and notifications lead to the right tab.
- To add a page, add a line to `nav` in `ApApp` or `ClientApp`. An entry with `tabs` holds several pages.

### Full check of the app, 26 December 2026
Every screen and function was read and tried out: the APK's screens in small and large sizes, a real account from registration to a closed trade in the hosted version, and 5,860 wrong requests to the API.

Fixed in the app:
- **New trade: the strike stays the one on the screen.** It moved with the index while the AP was still writing, and replaced the typed entry, stop loss and targets.
- **With the phone's keyboard open** the menu at the bottom no longer covers the message box and the price fields.
- **A reply to a complaint** leaves the box empty, so a second tap does not send it twice. The same for a reviewer's note.
- **Signing out and in again quickly** no longer ends the new session. Signing out without internet reaches the server at the next start.
- **Nothing is saved twice** when the connection breaks: `apk/web/api.js` repeats only reading and signing in.
- The back button closes the open instrument list instead of leaving the form. The app opens again by itself when Android ends the page to save memory. A phone with a very old browser part shows what to update instead of an empty page.
- Data of another version of the app, saved the same day, no longer stops it with an error. Copying works on phones that refuse the modern way.
- Ready for real prices: a silent connection is started again, an evening without prices is not called a fault, and a new price redraws only what shows a price.

Fixed in the hosted version and the API:
- **Admin console: the reason in "Suspend" and "Reject" can be typed.** Each letter moved the focus to the X, and the first space closed the dialog.
- **The first visit no longer reloads the page** while somebody is filling in the registration.
- **Every trade and every chat has its own line among the phone's notifications.** Before, a second trade replaced the first one.
- **A message after reading is announced again.** Before, there was one notification an hour.
- When an AP is suspended, the open apps of the team and the clients close at once.
- Only people who may publish can change or discard drafts. Two targets with the same price, names made of spaces, and removing a channel with a live trade are refused.
- Unusable input (a wrong date, a number that is too large, an invisible zero character) gets a clear answer instead of a server error.
- API tests: 188.

### Stock logos
- **Every stock and its contracts show the company's logo**, the same ones as on the Trade Pulsar website: trades, history, chat, prices, notifications, latest activity and the form for a new trade. They are part of the app, so they also show without internet. An index, or a stock the website has no logo for, keeps its letters.

### Accounts, team and administration
- **Forgotten password** and **confirmed email addresses**, by email. A new password signs out every other device at once.
- **Recovery codes** for a lost phone, and a list of the devices that are signed in.
- **An AP can have a team.** The owner invites people by email and decides who may publish trades. Clients can be invited by email too, straight into channels.
- **Emails** for invitations, approvals, complaints and answers, with a daily limit. Trades are never sent by email.
- **APs ask Trade Pulsar a question** in Settings; the answer arrives as a notification.
- **New admin console**: what waits for a decision, verification, APs and plans, questions, users, announcements, holidays and instruments, audit log, monitoring. It works on a phone.
- **Notifications open the trade or chat they are about**, also after signing in.
- What someone hides on the dashboard stays hidden on their other devices. Real accounts keep nothing in the browser.
- **Terms and privacy pages**, marked as drafts until a lawyer has checked them.
- **Safer.** Platform admins cannot publish or change an AP's trades. Clients never see other clients' names. Someone who is removed leaves the open app at once and gets no more notifications. Photos lose their location data before they are sent.
- **Fixed.** An open app stopped with an error when the instrument list was renewed in the morning. A short loss of connection no longer signs anyone out.
- The older screens for the same jobs are gone; their addresses lead to the new ones. Migrations `0005` and `0006`.

### Speed and security
- **A trade reaches 1,000 open apps in about half a second** on half a CPU, a new stop loss in a third of one. The event carries the trade itself; before, every app asked the server for everything again. Opening the app costs the server less than half as much.
- **Notifications on phones go out 20 at a time**, by a worker of their own: 1,000 in about 7 seconds in a test. A slow push service no longer holds up the next trade.
- **A dead connection is noticed.** After a change from Wi-Fi to mobile data an app could look connected and receive nothing. Now every signal to the server must be answered, and "Updates may be late" shows until it works again.
- After a restart of the server the open apps come back spread over up to a minute, and ask only for what changed.
- **Next.js and React updated**: the versions before had known serious security holes.
- A content policy for all pages, a size limit on every request, and push messages only to the browsers' own services. A password check no longer slows down everyone else.
- Notices older than 30 days are cleared (7 days when the database fills up). Trades, messages and records stay.
- Migration `0007` removes indexes nobody used and adds two small ones. API tests: 177.

### Shared database
- **The app uses the database TradePulse already has**, in a schema of its own. Every transaction runs as a role that has no rights on TradePulse's tables and cannot skip row-level security. The server refuses to start if that protection would not apply. Tested against a database that also holds TradePulse-like tables, directly and through a transaction pooler like Neon's.
- **The database can sleep.** The delivery worker no longer asks for work every second. It wakes when something is saved, or when a retry or an expiry is due. `/api/health` does not use the database; the new `/api/ready` does.
- **One request, one connection.** Some pages held one connection while waiting for a second, which could lock up when many people load at once. A slow download no longer keeps a connection busy.
- **Files are limited** to 3 MB each and 60 MB per workspace, and stop before the database is full. Photos are made smaller on the phone before they are sent. Unused uploads and old working data are cleared once a day; trades, messages, consents and the audit log are never removed.
- When the database does not answer, the app says so and asks to try again, instead of a general error.

### Real contracts
- **The sample list of 13 instruments is gone.** An AP chooses from all shares on NSE and BSE and every listed future and option, with the exchange's expiries and strikes. The list is renewed every morning before the market opens. Typing finds a symbol or a company name.
- **Lot sizes belong to an expiry.** SENSEX changes from 20 to 25 and INFY from 400 to 500 with the January 2027 contracts; one fixed number per instrument would have shown a wrong loss. The AP no longer types a lot size, and the server uses the exchange's.
- **A wrong strike is noticed while typing**, with the nearest listed ones. The Up and Down keys go from one listed strike to the next. The server refuses contracts that do not exist.
- **Market holidays** for 2027 from NSE's circular of 22 December 2026. Later ones are added by themselves or by an admin, also for special weekend sessions; open overnight trades then end one trading day later.
- An expiry more than ten months away shows its year. The made-up "trading symbol" under a contract is removed.

## 0.3.1 (2026-12-23), keyboard, not deployed

- **Up and Down keys** now change every number: lots, quantity, lot size and strike did not react before. Lots move by 1, prices by 0.05, strikes to the next real strike. With Shift they move ten steps. Holding the key keeps counting. An empty box starts at a sensible number.
- The keys also move in the instrument list, and Enter picks the marked row.

## 0.3.0 (2026-12-23), one-tap publishing and P&L per lot, not deployed

- **Publish in one tap.** The "Check before publishing" window and its tick are gone. The statement stands next to the button and is stored with every publish. The reason is optional for an AP; a research analyst still has to give one. Only an entry price far from the market asks for a second tap.
- **Default channels.** A channel marked "Default" is already ticked on every new trade. A single trade channel is ticked by itself. The button says how many clients will get the trade, and a channel without clients is refused with a clear message.
- **P&L per lot** in F&O and for the whole quantity in equity, on cards, dashboards, chat and history. The publish form shows the loss at stop for one lot, and for all lots when there are more.
- **Latest activity can be hidden** on the AP's overview and the client's dashboard. The choice is kept on the device. The lines are shorter.
- **Fixed.** Every field shows one focus line instead of two. Touching a price box no longer switches the quick level off, so stop loss and targets keep following the entry price. A button that asks for a second tap no longer moves. Trade names no longer break in narrow cards.
- Migration `0004` adds one column (`client_groups.is_default`). API tests: 77 to 79.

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
