import { clsx } from "clsx";
import { twMerge } from "tailwind-merge";

export function cn(...inputs) {
  return twMerge(clsx(inputs));
}

// Format a raw OI count into the most readable Indian unit: K / L / Cr,
// one decimal place. e.g. 47_00_000 -> "47.0L", 1_20_00_000 -> "1.2Cr",
// 45_000 -> "45.0K". Returns "—" for null/NaN.
export function formatOi(n) {
  // Coerce once: the API can send OI as a JSON string. Division coerced fine for
  // K/L/Cr, but the final branch called .toFixed() on the raw value, so large
  // numbers formatted and small ones threw "n.toFixed is not a function".
  const num = Number(n);
  if (n == null || n === "" || Number.isNaN(num)) return "—";
  const a = Math.abs(num);
  if (a >= 1e7) return (num / 1e7).toFixed(1) + "Cr";
  if (a >= 1e5) return (num / 1e5).toFixed(1) + "L";
  if (a >= 1e3) return (num / 1e3).toFixed(1) + "K";
  return num.toFixed(0);
}

// Same, with an explicit +/- sign for change values ("+2.1L", "-45.0K").
export function formatOiSigned(n) {
  const num = Number(n);
  if (n == null || n === "" || Number.isNaN(num)) return "—";
  return (num > 0 ? "+" : "") + formatOi(num);
}
