import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import SectorFlux from "@/components/sectorflux/SectorFlux";
import { isMarketOpenIST, pollInterval, setMarketHolidays } from "@/lib/market";
import { toPageData, withLive } from "@/lib/sectorFlux";
import { copyText, useApp } from "../../../../web/src/components/desk/TradePulsar.jsx";
import { api } from "../api.js";

/* "Sector Scope & Stocks" of the Trade Pulsar website, inside the app. The page and its helpers are the website's own files,
   unchanged (see apps/mobile/README.md). This file does what the website's pages/SectorScopeStructureDashboard.js does around them, with the
   same two addresses of the same server at the same pace, so the numbers are the website's numbers. Only the website's menu is left out. */

const WEBSITE = "https://tradepalsar-theta.vercel.app"; // also in res/values/app.xml: only this address may open the phone's browser

const LIVE_MS = 3000;          // live prices: one small request every 3 s while the page is open in market hours
const LIVE_KEEP_MS = 20000;    // live requests failing for this long: stop showing the last live prices as current
const NEW_SLOT_MS = 20000;     // a new 5-minute slot asks for the history early, but not more often than this
const FIRST_RETRY_MS = 5000;   // nothing on screen yet (e.g. the server is starting): try again soon
const DELAYED_S = 60;          // prices older than this are labelled as delayed
const KEEP_MS = 120000;        // back on this page within this time: it is there at once, and refreshes

let kept = { at: 0, res: null };

const fmtDay = (iso) => {
  try {
    return new Date(`${iso}T00:00:00+05:30`).toLocaleDateString("en-IN", { weekday: "short", day: "2-digit", month: "short", year: "numeric", timeZone: "Asia/Kolkata" });
  } catch {
    return iso;
  }
};

const openStock = (_type, stock) => { window.location.href = `${WEBSITE}/stock/${encodeURIComponent(stock.symbol)}`; }; // the phone's browser, see MainActivity

function Page() {
  const { toast } = useApp();
  const [res, setRes] = useState(() => (Date.now() - kept.at < KEEP_MS ? kept.res : null));
  const [loading, setLoading] = useState(!res);
  const [error, setError] = useState(null);
  const alive = useRef(true);
  const busy = useRef(false);     // one request at a time: a slow answer must not overlap the next one
  const shown = useRef(res);      // what is on screen now, to judge each new answer

  const load = useCallback(() => {
    if (busy.current) return Promise.resolve();
    busy.current = true;
    return api.poll("/api/sector-flux")
      .then((r) => {
        if (!alive.current) return;
        if (!Array.isArray(r?.sectors)) throw new Error("not the answer of this address");
        setError(null);
        const cur = shown.current;
        if (cur) {
          // never step back in time: an older session, or fewer slots of the same one
          if (r.trade_date < cur.trade_date) return;
          if (r.trade_date === cur.trade_date && (r.latest_slot ?? -1) < (cur.latest_slot ?? -1)) return;
          kept = { at: Date.now(), res: cur };
          // nothing new (market closed, or the same minute): keep the page exactly as it is
          if (r.rev && r.rev === cur.rev) return;
        }
        shown.current = r;
        kept = { at: Date.now(), res: r };
        setRes(r);
      })
      // keep the last good session on screen, but say it could not refresh
      .catch((e) => alive.current && setError([502, 503, 504].includes(e?.status)
        ? "The server is starting up. This page keeps trying by itself."
        : "Couldn't load live sector data."))
      .finally(() => {
        busy.current = false;
        if (alive.current) setLoading(false);
      });
  }, []);

  /* live prices: every stock and sector right now, every few seconds during market hours, put on the newest
     5-minute slot. The full day's history still refreshes every 30 s. */
  const [live, setLive] = useState(null);
  const liveBusy = useRef(false);
  const liveOkAt = useRef(0);
  const slotAskedAt = useRef(0);
  const loadLive = useCallback(() => {
    if (liveBusy.current) return;
    liveBusy.current = true;
    api.poll("/api/sector-flux/live")
      .then((l) => {
        if (!alive.current || !l) return;
        liveOkAt.current = Date.now();
        const cur = shown.current;
        // a new 5-minute slot (or day) has begun: fetch its history without waiting for the next refresh
        const behind = cur && (l.trade_date > cur.trade_date || (l.live && l.trade_date === cur.trade_date && l.slot > (cur.latest_slot ?? -1)));
        if (behind && Date.now() - slotAskedAt.current > NEW_SLOT_MS) { slotAskedAt.current = Date.now(); load(); }
        const late = (x) => (x.delay_s ?? 0) > DELAYED_S;
        setLive((p) => (p && p.as_of === l.as_of && p.slot === l.slot && p.live === l.live && p.phase === l.phase && late(p) === late(l) ? p : l));
      })
      // one missed live answer is fine; after several, go back to the history rather than show old prices as live
      .catch(() => { if (alive.current && Date.now() - liveOkAt.current > LIVE_KEEP_MS) setLive(null); })
      .finally(() => { liveBusy.current = false; });
  }, [load]);

  useEffect(() => {
    let timer = null;
    const tick = () => {
      if (document.visibilityState === "visible" && isMarketOpenIST()) loadLive();
      timer = setTimeout(tick, LIVE_MS);
    };
    tick();
    return () => clearTimeout(timer);
  }, [loadLive]);

  useEffect(() => {
    alive.current = true;
    api.poll("/api/market-status").then((s) => setMarketHolidays(s?.holidays)).catch(() => {});
    load();
    let timer = null;
    const schedule = () => {
      timer = setTimeout(() => {
        if (document.visibilityState === "visible") load();
        schedule();
      }, shown.current ? pollInterval() : FIRST_RETRY_MS);
    };
    schedule();
    const onVisible = () => {
      if (document.visibilityState === "visible") load();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      alive.current = false;
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [load]);

  /* "Export" below a sector's stocks makes a file. Where a page can't save files, SectorFlux.jsx asks for help under this
     name (see exportCsv there). Here the list is copied, with tabs, so that it fills columns when it is pasted. */
  useEffect(() => {
    const save = ({ data }) => copyText(data.replaceAll(",", "\t")).then(() => toast("List copied. Paste it into Excel, Google Sheets or WhatsApp."), () => toast("Could not copy the list.", "bad"));
    window.claude = { use: async (what) => (what === "downloads" ? { save } : null) };
    return () => { delete window.claude; };
  }, [toast]);

  const shownRes = useMemo(() => withLive(res, live), [res, live]);
  const { data, stocks } = useMemo(() => toPageData(shownRes), [shownRes]);
  const liveOn = shownRes !== null && live?.live && live.trade_date === res?.trade_date;
  const benchmark = (liveOn && live.benchmark) || res?.benchmark || undefined;
  const today = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
  const pastSession = res && res.trade_date && res.trade_date !== today;
  const feed = useMemo(() => ({
    phase: shownRes?.phase,
    asOf: liveOn ? live.as_of : null,
    delayed: !!liveOn && (live.delay_s ?? 0) > DELAYED_S,
    offline: !!error,
  }), [shownRes?.phase, liveOn, live, error]);

  return (
    <>
      {pastSession && <p className="site-note">{isMarketOpenIST() ? "No prices for today yet" : "Market closed"} · showing the last session, {fmtDay(res.trade_date)}</p>}
      {error && res && <p className="site-note warn">{error} Showing the last data received.</p>}
      <SectorFlux
        data={data || []} // never empty-handed: without this the page draws its own sample numbers
        stocks={stocks || undefined}
        benchmark={benchmark}
        loading={loading && !res}
        error={!res && error ? error : null}
        onRetry={load}
        marketClosed={!!shownRes?.market_closed}
        feed={feed}
        onStockAction={openStock}
        defaultSkin="light"
        loadFonts={false}
      />
    </>
  );
}

// The page's colours need a browser part of Android from 2024 or later. An older one would show it without colours.
const ready = () => typeof CSS !== "undefined" && CSS.supports("color", "light-dark(red, blue)");

export default function SectorScope() {
  if (ready()) return <Page />;
  return <p className="site-note warn">This page needs a newer &quot;Android System WebView&quot;. Update it and &quot;Google Chrome&quot; in the Play Store, then open the app again. Android 7 can&apos;t show this page.</p>;
}
