"use client";

import { useEffect, useState } from "react";
import { RefreshCw } from "lucide-react";
import "@/lib/install";

/** Registers /sw.js and offers a one-tap reload when a new version is waiting. */
export default function ServiceWorker() {
  const [waiting, setWaiting] = useState(null);

  useEffect(() => {
    if (!("serviceWorker" in navigator) || process.env.NODE_ENV !== "production") return;
    let reloading = false;
    let controlled = Boolean(navigator.serviceWorker.controller);
    navigator.serviceWorker.addEventListener("controllerchange", () => {
      // On the first visit the worker takes over a page that is new already. A reload would throw away what is being typed.
      if (!controlled) { controlled = true; return; }
      if (reloading) return;
      reloading = true;
      window.location.reload();
    });
    navigator.serviceWorker.register("/sw.js", { scope: "/" }).then((reg) => {
      if (reg.waiting && navigator.serviceWorker.controller) setWaiting(reg.waiting);
      reg.addEventListener("updatefound", () => {
        const nw = reg.installing;
        nw?.addEventListener("statechange", () => {
          if (nw.state === "installed" && navigator.serviceWorker.controller) setWaiting(nw);
        });
      });
      setInterval(() => reg.update().catch(() => {}), 30 * 60 * 1000);
    }).catch(() => {}); // the app works without it
  }, []);

  if (!waiting) return null;
  return (
    <div className="fixed inset-x-3 bottom-20 z-[55] mx-auto flex max-w-md items-center gap-3 rounded-lg border border-line bg-canvas px-4 py-3 shadow-[var(--shadow-raised)] sm:bottom-6">
      <RefreshCw className="size-4 text-brand-600" />
      <p className="flex-1 text-[13.5px]">A new version of Trade Pulsar is ready.</p>
      <button className="text-[13.5px] font-semibold text-brand-600" onClick={() => waiting.postMessage({ type: "SKIP_WAITING" })}>
        Update
      </button>
    </div>
  );
}
