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

## Publishing in one tap

An AP picks the contract and taps "Publish to N clients". There is no second window. Asked for by the product
owner, so that a trade is not missed. What a lawyer and the broker should confirm before going live:

- **The statement** ("you are permitted to share this trade and have no undisclosed interest in it") stands
  next to the button instead of being a tick. Tapping Publish is the confirmation. Every publish stores a
  consent row with the version of the text (`publish_statement`, `2026-12-23`).
- **The reason is optional for an AP.** It is still required for research recommendations: SEBI (Research
  Analysts) Regulations 2014, regulation 25(1)(iii), asks an analyst to keep the rationale on record.
- **A price far from the market** (25% for options, 5% for the rest) asks for a second tap, because that is
  usually a typing mistake. Without a price feed this check is not possible.

Channels marked "Default" are already ticked on every new trade (`client_groups.is_default`, shared by the
workspace). If there is only one trade channel, it is ticked by itself.

P&L is shown for one lot in F&O and for the whole quantity in equity. A trade from the older form has no lot
size, so it stays per unit and says so.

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
