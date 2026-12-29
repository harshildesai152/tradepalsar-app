"use client";

import React, { useEffect, useRef, useState } from "react";
import { X } from "lucide-react";
import { cn } from "@/lib/utils";

export const API = "/api/trade-sharing";

export const ROLE_LABEL = { owner: "Owner", admin: "Admin", member: "Member", viewer: "View only" };

export const inr = (n) =>
  n == null ? "—" : `₹${Number(n).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export const signedPct = (n) => `${n > 0 ? "+" : ""}${Number(n).toFixed(2)}%`;

const IST = { timeZone: "Asia/Kolkata" };
export const clock = (iso) =>
  new Date(iso).toLocaleTimeString("en-IN", { ...IST, hour: "2-digit", minute: "2-digit", hour12: true });
export const day = (iso) =>
  new Date(iso).toLocaleDateString("en-IN", { ...IST, day: "numeric", month: "short", year: "numeric" });
/** Time for today, date otherwise (chat list). */
export const shortWhen = (iso) => (day(iso) === day(new Date().toISOString()) ? clock(iso) : day(iso).replace(/ \d{4}$/, ""));

const initials = (name) => {
  const p = (name || "?").trim().split(/\s+/);
  return ((p[0]?.[0] || "?") + (p.length > 1 ? p[p.length - 1][0] : p[0]?.[1] || "")).toUpperCase();
};

/**
 * Run `task` now, then again `ms` after each run finishes. No WebSocket needed.
 * Hidden tabs do nothing; coming back to the tab refreshes at once.
 */
export function usePolling(task, ms, enabled = true) {
  const latest = useRef(task);
  useEffect(() => {
    latest.current = task;
  }, [task]);

  useEffect(() => {
    if (!enabled) return undefined;
    let timer;
    let stopped = false;
    let running = false;
    const run = async () => {
      if (stopped || running) return;
      clearTimeout(timer);
      if (document.hidden) return; // resumed by visibilitychange
      running = true;
      let ok = true;
      try {
        await latest.current();
      } catch {
        ok = false; // server restarting or offline: slow down, keep trying
      }
      running = false;
      if (!stopped) timer = setTimeout(run, ok ? ms : ms * 3);
    };
    run();
    document.addEventListener("visibilitychange", run);
    return () => {
      stopped = true;
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", run);
    };
  }, [ms, enabled]);
}

export const inputCls =
  "w-full bg-secondary/60 border border-border rounded-xl py-2.5 px-3.5 text-xs font-semibold text-foreground placeholder-muted-foreground outline-none focus:ring-2 focus:ring-primary/40";

const BTN = {
  primary: "bg-indigo-600 hover:bg-indigo-700 text-white!",
  soft: "bg-secondary hover:bg-secondary/70 text-foreground border border-border",
  danger: "bg-rose-600 hover:bg-rose-700 text-white!",
  ghost: "text-muted-foreground! hover:text-foreground! hover:bg-secondary",
};

export function Btn({ kind = "primary", className, ...props }) {
  return (
    <button
      type="button"
      className={cn(
        "inline-flex items-center justify-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-bold transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed focus-visible:outline-2 focus-visible:outline-primary",
        BTN[kind],
        className
      )}
      {...props}
    />
  );
}

/** Two-step button for actions that cannot be undone (no browser pop-up). */
export function ConfirmBtn({ children, confirmText, onConfirm, className, ...props }) {
  const [armed, setArmed] = useState(false);
  return (
    <Btn
      {...props}
      kind={armed ? "danger" : "soft"}
      className={className}
      onBlur={() => setArmed(false)}
      onClick={() => {
        if (armed) onConfirm();
        setArmed(!armed);
      }}
    >
      {armed ? confirmText : children}
    </Btn>
  );
}

export function Avatar({ name, group, small }) {
  return (
    <div
      aria-hidden="true"
      className={cn(
        "shrink-0 flex items-center justify-center text-white font-black select-none",
        small ? "h-8 w-8 text-[10px]" : "h-10 w-10 text-xs",
        group ? "rounded-xl bg-indigo-600" : "rounded-full bg-slate-500"
      )}
    >
      {initials(name)}
    </div>
  );
}

export function Notice({ tone = "error", children }) {
  if (!children) return null;
  return (
    <p
      role={tone === "error" ? "alert" : "status"}
      className={cn(
        "text-xs font-semibold rounded-xl px-3 py-2 border text-left break-words",
        tone === "error"
          ? "bg-rose-500/10 border-rose-500/30 text-rose-700 dark:text-rose-300"
          : "bg-emerald-500/10 border-emerald-500/30 text-emerald-700 dark:text-emerald-300"
      )}
    >
      {children}
    </p>
  );
}

export function Dialog({ title, onClose, children }) {
  const box = useRef(null);
  const close = useRef(onClose);
  useEffect(() => {
    close.current = onClose;
  }, [onClose]);
  useEffect(() => {
    const before = document.activeElement;
    box.current?.focus();
    const onKey = (e) => {
      if (e.key === "Escape") close.current();
      if (e.key !== "Tab" || !box.current) return;
      const items = [...box.current.querySelectorAll("button,input,select,textarea,a[href]")].filter((el) => !el.disabled);
      if (!items.length) return;
      const edge = e.shiftKey ? items[0] : items[items.length - 1];
      if (document.activeElement === edge || (e.shiftKey && document.activeElement === box.current)) {
        e.preventDefault();
        (e.shiftKey ? items[items.length - 1] : items[0]).focus();
      }
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
      before?.focus?.();
    };
  }, []);
  return (
    <div
      className="fixed inset-0 z-[100] bg-black/50 flex items-end sm:items-center justify-center sm:p-4"
      onMouseDown={(e) => e.target === e.currentTarget && onClose()}
    >
      <div
        ref={box}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        tabIndex={-1}
        className="bg-card text-foreground border border-border w-full sm:max-w-md max-h-[90dvh] flex flex-col rounded-t-2xl sm:rounded-2xl shadow-xl outline-none"
      >
        <div className="flex items-center justify-between px-5 py-3.5 border-b border-border shrink-0">
          <h3 className="text-sm font-extrabold">{title}</h3>
          <button type="button" onClick={onClose} aria-label="Close" className="p-1.5 rounded-full hover:bg-secondary cursor-pointer">
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="p-5 overflow-y-auto space-y-4 text-left">{children}</div>
      </div>
    </div>
  );
}
