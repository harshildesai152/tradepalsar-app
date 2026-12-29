// Dates (always Indian), labels and colours of the News page.

const DAY_MS = 86400000;
const IST_MS = 19800000; // UTC+5:30, no daylight saving

/** The Indian calendar day at this moment: "2026-12-24". */
export const istDay = (ms) => new Date(ms + IST_MS).toISOString().slice(0, 10);

const utc = (isoDay) => Date.parse(`${isoDay}T00:00:00Z`);
export const addDays = (isoDay, n) => new Date(utc(isoDay) + n * DAY_MS).toISOString().slice(0, 10);
export const daysBetween = (from, to) => Math.round((utc(to) - utc(from)) / DAY_MS);

/** "2026-12-22" -> "22 Dec" */
export const shortDay = (isoDay) =>
  new Date(utc(isoDay)).toLocaleDateString("en-GB", { timeZone: "UTC", day: "numeric", month: "short" });

/** "2026-12-24T14:55:02+05:30" -> "14:55", with the day in front when it is not today */
export function istTime(iso, today) {
  const ms = Date.parse(iso);
  const clock = new Date(ms + IST_MS).toISOString().slice(11, 16);
  const day = istDay(ms);
  return day === today ? clock : `${shortDay(day)}, ${clock}`;
}

/** A day typed by hand passes through 0002, 0020, 0202 ...: those are not asked for. */
export const isUsableDay = (value) =>
  /^20[2-9]\d-\d\d-\d\d$/.test(value || "") && !Number.isNaN(utc(value));

export function relativeTime(iso, now) {
  const minutes = Math.floor((now - Date.parse(iso)) / 60000);
  if (Number.isNaN(minutes)) return "";
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.floor(minutes / 60);
  return hours < 24 ? `${hours}h ago` : `${Math.floor(hours / 24)}d ago`;
}

/** "Today", "Tomorrow", "in 5 days"; nothing for a day that is over. */
export function dayLabel(isoDay, today) {
  const days = daysBetween(today, isoDay);
  if (days < 0) return "";
  if (days === 0) return "Today";
  return days === 1 ? "Tomorrow" : `in ${days} days`;
}

/** Seconds until the next try, in words. */
export function inTime(seconds) {
  if (!seconds || seconds < 60) return "in a moment";
  return `in ${Math.round(seconds / 60)} min`;
}

export const formatPrice = (value) =>
  Number(value).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

const EVENT_STYLE = {
  "Stock Results": "bg-teal-500/10 text-teal-700 dark:text-teal-300 border-teal-500/25",
  Dividend: "bg-violet-500/10 text-violet-700 dark:text-violet-300 border-violet-500/25",
  Split: "bg-amber-500/10 text-amber-700 dark:text-amber-300 border-amber-500/25",
  Bonus: "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border-emerald-500/25",
  Rights: "bg-sky-500/10 text-sky-700 dark:text-sky-300 border-sky-500/25",
  Buyback: "bg-rose-500/10 text-rose-700 dark:text-rose-300 border-rose-500/25",
  Merger: "bg-indigo-500/10 text-indigo-700 dark:text-indigo-300 border-indigo-500/25",
  Demerger: "bg-indigo-500/10 text-indigo-700 dark:text-indigo-300 border-indigo-500/25",
  "Board Meeting": "bg-slate-500/10 text-slate-700 dark:text-slate-300 border-slate-500/25",
};
export const eventStyle = (event) => EVENT_STYLE[event] || "bg-primary/10 text-primary border-primary/25";

export const IMPACT_STYLE = {
  High: "bg-red-500/10 text-red-700 dark:text-red-300 border-red-500/25",
  Medium: "bg-amber-500/10 text-amber-700 dark:text-amber-300 border-amber-500/25",
  Low: "bg-slate-500/10 text-slate-600 dark:text-slate-300 border-slate-500/25",
};

export const SENTIMENT = { positive: "Bullish", negative: "Bearish", neutral: "Neutral" };
export const SENTIMENT_STYLE = {
  Bullish: "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border-emerald-500/25",
  Bearish: "bg-red-500/10 text-red-700 dark:text-red-300 border-red-500/25",
  Neutral: "bg-slate-500/10 text-slate-600 dark:text-slate-300 border-slate-500/25",
};
