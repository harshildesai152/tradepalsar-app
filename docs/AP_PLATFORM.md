# AP platform: how it works, and what is missing

## Audit of this repository against the requirements (24 Dec 2026)

| Area | Before | Now | Still missing |
|---|---|---|---|
| Sign-in, sessions, two-factor | Working | Forgotten password, confirmed email addresses, list of devices, recovery codes | |
| AP verification | One registration number, one decision | Per-check documents, review, renewal | Checking against broker/exchange records is done by hand |
| Roles | Admin, AP, client | Registration types with different rights; the AP's team, each allowed to publish or not | Separate compliance-reviewer login (today: platform admin) |
| Channels | Groups | Type, archive/restore, trade posts | Per-staff channel permissions |
| Trades | Publish, change, outcome | Entry, part booking, expiry, history in channels, the exchanges' real contracts | Price feed, automatic hits |
| Private chat, inbox | Working | Flags, trade references, live read receipts | |
| Client app | Working | New design, join by code | |
| Notifications | In-app, web push | Announcements, access changes, email for account matters (never trades) | SMS, WhatsApp |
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

## What regulators are discussing (looked up on 24 Dec 2026)

Not legal advice. Check these with the broker's compliance team and a lawyer before opening the platform.

- **In force:** paragraph 33 of SEBI's Master Circular for Stock Brokers (17 June 2025) is the current frame for APs.
- **Proposed, not decided when this was written:** the exchanges' consultation paper of 6 August 2026
  (https://nsearchives.nseindia.com/web/pressrelease/2026-08/PR_cc_06082026_1_20260806231507.pdf, comments until
  27 August 2026). Among other things an AP would use an official email address on the broker's domain for dealings
  with clients, would not charge clients itself, and would tell the broker about its websites and social accounts;
  brokers would watch an AP's presence online. The paper does not speak about apps or private channels.
  Here nobody can charge clients, every message and trade stays on record, and publishing needs the broker's
  written approval. If the email rule comes, APs should register with that address.
- **Personal data:** the main duties of the Digital Personal Data Protection Rules, 2025 (notice, consent, rights,
  reporting a breach) apply from mid-May 2027. `/privacy` is a draft for that.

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

## Instruments, lot sizes and holidays

Every morning at 8:45 the API reads a broker's public instrument file (`services/reference.py`) and keeps the
result in one row of `market_files`: all NSE and BSE shares, and for each F&O underlying the listed expiries,
strikes and **the lot size of each expiry**. SENSEX, for example, has lots of 20 in December 2026 and 25 from
January 2027. The first source is Upstox's file; if it fails or looks incomplete, Angel One's file is read, the
one TradePulse uses. If both fail, the old list stays and an admin sees why. NSE's own website refuses cloud
servers (HTTP 403 from Render), so it is not used.

The AP can only publish contracts on this list, and the server sets the lot size itself. Strikes that the exchange
adds during the day are accepted: the next steps beyond the listed ends, up to 15%. If the list could not be
renewed for five days it no longer blocks anything.

Days without trading are in `market_days`: the NSE circular for 2027 (NSE/CMTR/78111) to start with, then holidays
announced during the year, and whatever an admin enters. An admin's entry always wins.

No price is part of this. Prices need a licensed feed.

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
