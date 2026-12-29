"use client";

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { apiGet, apiPost } from "@/lib/api";

const DEBOUNCE_MS = 120; // quick clicks on the range buttons
const RETRY_MS = [4000, 8000, 15000, 30000, 60000];
const KEPT = 16; // answers kept in memory for instant switching

/** The time in ms, renewed every `step` (0 in the prerendered HTML). */
export function useNow(step = 15000) {
  const subscribe = useCallback(
    (tick) => {
      const id = setInterval(tick, 1000);
      return () => clearInterval(id);
    },
    []
  );
  return useSyncExternalStore(subscribe, () => Math.floor(Date.now() / step) * step, () => 0);
}

/**
 * GET `path` and keep it current: again after `nextIn(answer)` ms, at once when the tab
 * is opened again, and sooner after a failure. Every path keeps its last answer, so going
 * back to it shows its rows at once, and a failed refresh never empties the page.
 * `nextIn` has to be a function that stays the same between renders.
 */
export function useLive(path, nextIn) {
  const [kept, setKept] = useState(() => new Map()); // path -> answer
  const [failed, setFailed] = useState(null); // { path, message }
  const [round, setRound] = useState(0); // presses of a refresh button
  const due = useRef({}); // path -> when to ask again

  useEffect(() => {
    if (!path) return undefined;
    const ctl = new AbortController();
    let timer = null;
    let running = false;
    let fails = 0;

    const later = (ms) => {
      clearTimeout(timer);
      timer = setTimeout(load, ms);
    };
    async function load() {
      if (running || document.hidden) return; // `resume` picks it up again
      running = true;
      try {
        const data = await apiGet(path, { signal: ctl.signal });
        if (ctl.signal.aborted) return;
        fails = 0;
        const wait = nextIn(data);
        due.current[path] = Date.now() + wait;
        setKept((prev) => {
          const next = new Map(prev);
          next.delete(path);
          next.set(path, data);
          while (next.size > KEPT) next.delete(next.keys().next().value);
          return next;
        });
        setFailed(null);
        later(wait);
      } catch (err) {
        if (ctl.signal.aborted) return; // another path was picked meanwhile
        fails += 1;
        setFailed({ path, message: err?.status ? err.message : "The server did not answer in time." });
        later(RETRY_MS[Math.min(fails, RETRY_MS.length) - 1]);
      } finally {
        running = false;
      }
    }
    const resume = () => {
      if (!document.hidden && !running) later(Math.max(0, (due.current[path] || 0) - Date.now()));
    };

    later(Math.max(DEBOUNCE_MS, (due.current[path] || 0) - Date.now()));
    document.addEventListener("visibilitychange", resume);
    window.addEventListener("online", resume);
    return () => {
      clearTimeout(timer);
      ctl.abort();
      document.removeEventListener("visibilitychange", resume);
      window.removeEventListener("online", resume);
    };
  }, [path, nextIn, round]);

  /** Ask the outside sources first (`post`), then read the answer again. */
  const refresh = useCallback(async (post) => {
    if (post) await apiPost(post).catch(() => {}); // the read below tells what is wrong
    due.current = {};
    setRound((n) => n + 1);
  }, []);

  return {
    data: (path && kept.get(path)) || null,
    error: failed && failed.path === path ? failed.message : null,
    refresh,
  };
}

/** { items, sources } of an answer; a bare list comes from a server without the sources. */
export const rowsOf = (answer) => (Array.isArray(answer) ? answer : answer?.items || []);
export const sourcesOf = (answer) => (Array.isArray(answer) ? [] : answer?.sources || []);

// How soon to look again. The server answers from memory, so this is cheap.
const nextCalendar = (answer) => {
  const states = sourcesOf(answer).map((s) => s.state);
  if (states.includes("loading")) return 4000;
  return states.some((s) => s !== "ok") ? 2 * 60000 : 10 * 60000;
};
const nextNews = (answer) => (answer?.refreshing ? 4000 : rowsOf(answer).length ? 60000 : 30000);
const nextPrices = (answer) => (answer?.pending ? 6000 : answer?.market_open ? 15000 : 5 * 60000);

const NEWS = "/api/news";
const CALENDAR = {
  economic: (from, to) => `/api/calendar/economic?from=${from}&to=${to}&meta=1`,
  stocks: (from, to) => `/api/calendar/stocks?from=${from}&to=${to}&meta=1`,
  holidays: () => "/api/calendar/holidays?meta=1",
};

export const useNews = (on) => useLive(on ? NEWS : null, nextNews);
export const useCalendar = (kind, from, to) => useLive(kind && from ? CALENDAR[kind](from, to) : null, nextCalendar);

/** Live prices of the stocks on screen: { prices: {SYMBOL: {price, change_pct}}, open }.
    `open` (is the market trading?) is null until the first answer. */
export function usePrices(symbols) {
  const list = [...new Set(symbols)].sort().slice(0, 25).join(",");
  const { data } = useLive(list ? `/api/calendar/prices?symbols=${encodeURIComponent(list)}` : null, nextPrices);
  return { prices: data?.prices || {}, open: data ? Boolean(data.market_open) : null };
}
