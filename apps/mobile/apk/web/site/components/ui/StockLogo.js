"use client";

import React, { useState } from "react";
import { cn } from "@/lib/utils";
import { getLogoBg } from "@/lib/sectors";

// Single source of truth for a stock's logo. Serves the browser-cached static
// PNG at /public/logos/{SYMBOL}.png; on a miss (symbol without a bundled logo)
// falls back to colored initials. Used everywhere a ticker is shown so logos
// stay consistent and no page re-implements the img+fallback dance.
const SIZES = {
  xs: "w-4 h-4 text-[8px]",
  sm: "w-5 h-5 text-[9px]",
  md: "w-6 h-6 text-[10px]",
  lg: "w-8 h-8 text-xs",
};

export function StockLogo({ symbol, size = "sm", className, fallback }) {
  const [failed, setFailed] = useState(false);
  const sym = (symbol || "").toUpperCase();
  const sz = SIZES[size] || SIZES.sm;

  if (failed || !sym) {
    if (fallback) return fallback; // a page's own initials badge
    return (
      <div
        className={cn(
          "rounded-full flex items-center justify-center font-extrabold text-white shrink-0 shadow-sm",
          getLogoBg(sym || "?"),
          sz,
          className
        )}
      >
        {sym.slice(0, 2) || "?"}
      </div>
    );
  }

  return (
    // eslint-disable-next-line @next/next/no-img-element -- static local PNG, no next/image loader needed
    <img
      src={`/logos/${sym}.png`}
      alt={sym}
      onError={() => setFailed(true)}
      className={cn(
        "rounded-full object-contain shrink-0 bg-white border border-slate-100 shadow-sm",
        sz,
        className
      )}
    />
  );
}
