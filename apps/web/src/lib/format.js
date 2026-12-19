const IST = "Asia/Kolkata";

export function fmtTime(iso) {
  if (!iso) return "";
  return new Date(iso).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit", timeZone: IST });
}

export function fmtDate(iso) {
  if (!iso) return "";
  return new Date(iso).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: IST });
}

export function fmtDateTime(iso) {
  if (!iso) return "";
  return new Date(iso).toLocaleString("en-IN", {
    day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: IST,
  });
}

export function relTime(iso) {
  if (!iso) return "";
  const diff = (Date.now() - new Date(iso).getTime()) / 1000;
  if (diff < 45) return "just now";
  if (diff < 3600) return `${Math.round(diff / 60)} min ago`;
  if (diff < 86400) return `${Math.round(diff / 3600)} h ago`;
  if (diff < 7 * 86400) return `${Math.round(diff / 86400)} d ago`;
  return fmtDate(iso);
}

export function price(v) {
  if (v === null || v === undefined || v === "") return "—";
  const n = Number(v);
  return n.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

export function entryText(s) {
  return s.entry_low === s.entry_high ? price(s.entry_low) : `${price(s.entry_low)} – ${price(s.entry_high)}`;
}

export const STATUS_LABEL = {
  DRAFT: "Draft", PUBLISHED: "Published", ACTIVE: "Active", MODIFIED: "Modified", TARGET_HIT: "Target hit",
  SL_HIT: "Stop loss hit", CANCELLED: "Cancelled", EXPIRED: "Expired", CLOSED: "Closed",
};

export const LIVE = ["PUBLISHED", "ACTIVE", "MODIFIED"];

export function initials(name = "") {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return "?";
  return ((parts[0][0] || "") + (parts.length > 1 ? parts[parts.length - 1][0] : parts[0][1] || "")).toUpperCase();
}

export function uid() {
  return typeof crypto !== "undefined" && crypto.randomUUID ? crypto.randomUUID() : String(Date.now() + Math.random());
}

export function toISTInputValue(iso) {
  // yyyy-MM-ddTHH:mm in IST for <input type="datetime-local">
  const d = iso ? new Date(iso) : new Date();
  const ist = new Date(d.getTime() + (330 + d.getTimezoneOffset()) * 60000);
  const p = (n) => String(n).padStart(2, "0");
  return `${ist.getFullYear()}-${p(ist.getMonth() + 1)}-${p(ist.getDate())}T${p(ist.getHours())}:${p(ist.getMinutes())}`;
}

export function fromISTInputValue(v) {
  // Interpret the datetime-local value as IST and return ISO UTC
  if (!v) return null;
  return new Date(`${v}:00+05:30`).toISOString();
}
