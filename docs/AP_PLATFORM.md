# AP platform: how it works, and what is missing

## Audit of this repository against the requirements (23 Dec 2026)

| Area | Before | Now | Still missing |
|---|---|---|---|
| Sign-in, sessions, two-factor | Working | Unchanged | Password reset, email address confirmation for clients who join by code |
| AP verification | One registration number, one decision | Per-check documents, review, renewal | Checking against broker/exchange records is done by hand |
| Roles | Admin, sub-broker, client | Plus registration types with different rights | Separate compliance-reviewer login (today: platform admin) |
| Channels | Groups | Type, archive/restore, trade posts | Per-staff channel permissions |
| Trades | Publish, change, outcome | Entry, part booking, expiry, history in channels | Instrument master, price feed, automatic hits |
| Private chat, inbox | Working | Flags, trade references, live read receipts | |
| Client app | Working | New design, join by code | |
| Notifications | In-app, web push | Announcements, access changes | Email |
| Tenant isolation | Query scoping and row-level security | Same for new tables, tested | |
| Market data | None | The app says so and never shows a made-up price | Licensed provider with display rights |

## Rules that need a lawyer's and the broker's confirmation

They live in one file: `apps/api/app/services/permissions.py`. The app shows the same rules from
`KINDS` in `TradePulsar.jsx` (used by the demo only; with a server, the server's answer is shown).

| Registered as | May publish |
|---|---|
| Any verified AP, RA, IA or broker | Service messages, education, market information |
| AP with the broker's written approval | Broker-approved trades |
| SEBI Research Analyst | Research recommendations |
| SEBI Investment Adviser | Personal advice: switched off in this version |

Publishing modes, set by an administrator: `disabled`; `pilot` (trades allowed without verification
and marked "Pilot", for testing only); `live` (every rule applies).

## Trades without a price feed

The AP taps "Entry active", "Target 1 hit", "Stop loss hit", or enters the price at which they booked or
closed. Each target closes an equal share, "Book half" closes half of what is open, and a stop loss or exit
closes the rest. Records cannot be edited or deleted. An intraday trade ends at 15:30, a BTST trade at the
next trading day's close, every F&O trade at contract expiry. If it ends without a recorded exit price, the
result is shown as not available.

## Connecting a price feed later

1. `feed` in `TradePulsar.jsx` (contract at the top of the file) for display.
2. A server worker that calls `record_outcome` from the same feed, so every client sees the same result.
3. Until both exist, keep recording by hand.
