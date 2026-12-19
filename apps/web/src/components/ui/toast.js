"use client";

import { createContext, useCallback, useContext, useState } from "react";
import { CheckCircle2, AlertTriangle, Info, X } from "lucide-react";
import clsx from "clsx";

const Ctx = createContext({ toast: () => {} });

export function ToastProvider({ children }) {
  const [items, setItems] = useState([]);
  const dismiss = useCallback((id) => setItems((xs) => xs.filter((x) => x.id !== id)), []);
  const toast = useCallback(
    (message, tone = "success", opts = {}) => {
      const id = Math.random().toString(36).slice(2);
      setItems((xs) => [...xs.slice(-3), { id, message, tone, action: opts.action }]);
      setTimeout(() => dismiss(id), opts.duration || (tone === "error" ? 7000 : 4000));
    },
    [dismiss],
  );
  return (
    <Ctx.Provider value={{ toast }}>
      {children}
      <div className="pointer-events-none fixed inset-x-0 top-3 z-[60] flex flex-col items-center gap-2 px-3 sm:items-end sm:right-4 sm:left-auto" aria-live="polite">
        {items.map((t) => {
          const Icon = t.tone === "error" ? AlertTriangle : t.tone === "info" ? Info : CheckCircle2;
          return (
            <div key={t.id} className="pointer-events-auto flex w-full max-w-sm items-start gap-2.5 rounded-lg border border-line bg-canvas px-3.5 py-3 shadow-[var(--shadow-raised)] animate-in">
              <Icon className={clsx("mt-0.5 size-4 shrink-0", t.tone === "error" ? "text-sell" : t.tone === "info" ? "text-brand-600" : "text-buy")} />
              <div className="flex-1 text-[13.5px] text-ink">{t.message}</div>
              {t.action && (
                <button className="text-[13px] font-semibold text-brand-600" onClick={() => { t.action.onClick(); dismiss(t.id); }}>{t.action.label}</button>
              )}
              <button onClick={() => dismiss(t.id)} className="text-faint hover:text-ink" aria-label="Dismiss"><X className="size-4" /></button>
            </div>
          );
        })}
      </div>
    </Ctx.Provider>
  );
}

export function useToast() {
  return useContext(Ctx).toast;
}
