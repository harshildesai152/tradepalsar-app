// Shared Indian-market session helpers. IST = Asia/Kolkata, session 09:15-15:30
// on weekdays that are not an NSE holiday. Used to drive auto-refresh cadence and market-status badges.

export const MARKET_OPEN_MIN = 9 * 60 + 15; // 09:15 IST
export const MARKET_CLOSE_MIN = 15 * 60 + 40; // 15:40 IST

// Auto-refresh cadence: traders want sub-10s prices while the market is live;
// polling hard outside hours would just burn requests against a static feed.
export const POLL_LIVE_MS = 30000;
export const POLL_CLOSED_MS = 60000;

// IST is UTC+5:30 year-round (India does not observe DST).
const IST_OFFSET_MS = (5 * 60 + 30) * 60 * 1000;

// Return a Date whose wall-clock fields (getHours/getMinutes/...) read as the
// current time in Asia/Kolkata. The previous implementation parsed a localized
// IST *string* with the local-time parser, so on non-IST machines the resulting
// Date pointed at a wrong absolute instant (e.g. nowIST().getHours() was wrong).
export function nowIST() {
  return new Date(Date.now() + IST_OFFSET_MS);
}

// NSE holidays ("2026-12-25"), as the backend sends them with /api/market-status.
// Kept in this browser, so a page knows them before the first answer.
const HOLIDAYS_KEY = "nse_holidays";
let holidays = null;

export function setMarketHolidays(days) {
  if (!Array.isArray(days) || !days.length) return; // the backend has no list yet: keep ours
  holidays = new Set(days);
  try {
    localStorage.setItem(HOLIDAYS_KEY, JSON.stringify(days));
  } catch {
    // storage is blocked: known until the page is reloaded
  }
}

export function isMarketHoliday(date = new Date()) {
  if (!holidays) {
    try {
      holidays = new Set(JSON.parse(localStorage.getItem(HOLIDAYS_KEY)) || []);
    } catch {
      holidays = new Set();
    }
  }
  return holidays.has(new Date(date.getTime() + IST_OFFSET_MS).toISOString().slice(0, 10));
}

// The trading day whose data the pages show, as "2026-12-24": today's from the 09:15 open on,
// until then the last session (weekends and holidays are stepped over).
export function latestTradingDate(now = new Date()) {
  let day = new Date(now.getTime() - MARKET_OPEN_MIN * 60 * 1000); // before the open: still the day before
  const weekday = () => new Date(day.getTime() + IST_OFFSET_MS).getUTCDay();
  while (weekday() === 0 || weekday() === 6 || isMarketHoliday(day)) day = new Date(day.getTime() - 24 * 60 * 60 * 1000);
  return new Date(day.getTime() + IST_OFFSET_MS).toISOString().slice(0, 10);
}

export function isMarketOpenIST(date = new Date()) {
  try {
    const parts = new Intl.DateTimeFormat("en-US", {
      timeZone: "Asia/Kolkata",
      weekday: "short",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    }).formatToParts(date);

    const get = (type) => parts.find((p) => p.type === type)?.value;
    const weekday = get("weekday");
    // Some Intl engines emit "24" for midnight in hour12:false mode.
    const hour = Number(get("hour")) % 24;
    const minute = Number(get("minute"));

    if (weekday === "Sat" || weekday === "Sun" || isMarketHoliday(date)) return false;
    const mins = hour * 60 + minute;
    return mins >= MARKET_OPEN_MIN && mins < MARKET_CLOSE_MIN;
  } catch {
    // Never block the screen on a clock failure -- assume open so live refresh.
    return true;
  }
}

export function pollInterval() {
  return isMarketOpenIST() ? POLL_LIVE_MS : POLL_CLOSED_MS;
}

export function formatISTTime(date, withSeconds = false) {
  const options = {
    timeZone: "Asia/Kolkata",
    hour: "2-digit",
    minute: "2-digit",
    ...(withSeconds ? { second: "2-digit" } : {}),
    hour12: true,
  };
  return new Intl.DateTimeFormat("en-US", options).format(date);
}

export function get3MinMarketTo(date = new Date()) {
  try {
    const parts = new Intl.DateTimeFormat("en-US", {
      timeZone: "Asia/Kolkata",
      weekday: "short",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    }).formatToParts(date);

    const get = (type) => parts.find((p) => p.type === type)?.value;
    const weekday = get("weekday");
    if (weekday === "Sat" || weekday === "Sun" || isMarketHoliday(date)) return "15:40";

    const hour = Number(get("hour")) % 24;
    const minute = Number(get("minute"));
    // The slot that has begun: never one that is still up to 30 s away.
    const totalMin = hour * 60 + minute;

    // Outside market hours (before 09:15 IST or after 15:40 IST), show full market session 15:40
    if (totalMin < 555 || totalMin >= 940) return "15:40";

    // Between 09:15 (555) and 15:30 (930)
    const floored = Math.floor((totalMin - 555) / 3) * 3 + 555;
    const hh = Math.floor(floored / 60);
    const mm = floored % 60;
    return `${String(hh).padStart(2, "0")}:${String(mm).padStart(2, "0")}`;
  } catch {
    return "15:40";
  }
}

