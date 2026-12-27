import { useState } from "react";

/* The website's components/ui/StockLogo.js without Tailwind: the picture, or the first two letters on the same colour as there.
   Sizes (xs, sm, md, lg) are in app.css, where the page's own styles can overrule them. */
const COLORS = ["#155DFC", "#4F39F6", "#009767", "#E40014", "#DD7400", "#009588", "#9810FA", "#0084CC"];

export function StockLogo({ symbol, size = "sm", className = "", fallback }) {
  const [failed, setFailed] = useState(false);
  const sym = (symbol || "").toUpperCase();
  const cls = `site-logo ${size} ${className}`.trim();
  if (!failed && sym) return <img className={cls} src={`/logos/${encodeURIComponent(sym)}.png`} alt={sym} onError={() => setFailed(true)} />;
  if (fallback) return fallback; // a page's own initials badge
  const sum = [...(sym || "?")].reduce((n, c) => n + c.charCodeAt(0), 0);
  return <div className={cls} style={{ background: COLORS[sum % COLORS.length] }}>{sym.slice(0, 2) || "?"}</div>;
}
