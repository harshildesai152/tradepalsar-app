"use client";

/**
 * Market Intelligence Center — the News tab.
 *
 * Every row here comes from our own backend:
 *   GET  /api/calendar/economic?from&to   BLS / BEA / Fed / RBI release schedules
 *   GET  /api/calendar/stocks?from&to     NSE board meetings + corporate actions
 *   GET  /api/calendar/prices?symbols     live price of the stocks on screen
 *   GET  /api/calendar/holidays           NSE trading holidays
 *   GET  /api/news                        Indian financial RSS feeds
 *
 * There is no sample data on purpose. An empty table means "nothing scheduled" only when
 * the source said so; when a source does not answer, the page says that instead.
 */

import React, { useMemo, useState } from "react";
import {
  IMPACT_STYLE, SENTIMENT, SENTIMENT_STYLE, addDays, dayLabel, eventStyle, formatPrice, inTime,
  isUsableDay, istDay, istTime, relativeTime, shortDay,
} from "@/components/news/format";
import { SectorLogo } from "@/components/ui/SectorLogo";
import { StockLogo } from "@/components/ui/StockLogo";
import { rowsOf, sourcesOf, useCalendar, useNews, useNow, usePrices } from "@/components/news/useNewsData";

const PAGE_SIZE = 12;
const NEWS_VIEW_KEY = "tp.news.view";
const TABS = [
  ["economic", "Economic Calendar"],
  ["stocks", "Stock Results Calendar"],
  ["holidays", "Holiday Calendar"],
];
const PRESETS = [["7D", 7], ["1M", 30], ["3M", 90]];
const COUNTRY = { IN: "India", US: "United States" };
// The exchange's own lists, for the time when NSE does not answer our server.
const NSE_PAGE = {
  stocks: "https://www.nseindia.in/companies-listing/corporate-filings-event-calendar",
  holidays: "https://www.nseindia.in/resources/exchange-communication-holidays",
};
const NO_FILTERS = { search: "", sector: "All", event: "All", impact: "All", country: "All", sentiment: "All", fno: false };

// public/style.css sets `button, select, input { font: inherit; color: inherit }` for the
// whole site, which beats Tailwind's classes; the "!" is what makes these colours count.
const SMALL_BUTTON =
  "cursor-pointer rounded-lg border border-border bg-card px-3 py-1.5 text-xs! font-semibold! text-foreground! " +
  "transition-colors hover:bg-secondary disabled:cursor-not-allowed disabled:opacity-40";

const ICON = {
  calendar: "M8 7V3m8 4V3m-9 8h10M5 21h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v12a2 2 0 002 2z",
  news: "M19 20H5a2 2 0 01-2-2V6a2 2 0 012-2h10a2 2 0 012 2v1m2 4a2 2 0 012 2v8a2 2 0 01-2 2h-3m3-11L19 9m-5 0h4",
  refresh: "M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15",
  search: "M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z",
  list: "M4 6h16M4 12h16M4 18h16",
  grid: "M4 5h6v6H4V5zm10 0h6v6h-6V5zM4 13h6v6H4v-6zm10 0h6v6h-6v-6z",
};

/* ───────────────────────── small UI pieces ───────────────────────── */

function Icon({ name, className = "h-4 w-4", width = 2 }) {
  return (
    <svg className={className} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={width} aria-hidden="true">
      <path strokeLinecap="round" strokeLinejoin="round" d={ICON[name]} />
    </svg>
  );
}

/* the calendar also lists small companies that have no logo file: a plain building stands in for theirs */
const NO_LOGO = (
  <span aria-hidden="true" className="flex h-6 w-6 shrink-0 min-[1360px]:h-7 min-[1360px]:w-7 items-center justify-center rounded-full border border-border bg-secondary text-muted-foreground">
    <svg className="h-3.5 w-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M4 21V5a2 2 0 0 1 2-2h7a2 2 0 0 1 2 2v16M15 9h3a2 2 0 0 1 2 2v10M2 21h20M8 7h3M8 11h3M8 15h3" />
    </svg>
  </span>
);

function Chip({ className = "", children }) {
  return (
    <span className={`inline-flex items-center rounded-md border px-2 py-0.5 text-[11px] font-bold whitespace-nowrap ${className}`}>
      {children}
    </span>
  );
}

function RefreshButton({ busy, onClick, className = "" }) {
  return (
    <button type="button" onClick={onClick} disabled={busy} className={`flex items-center gap-1.5 ${SMALL_BUTTON} ${className}`}>
      <Icon name="refresh" width={2.5} className={`h-3 w-3 ${busy ? "animate-spin" : ""}`} />
      {busy ? "Refreshing…" : "Refresh"}
    </button>
  );
}

function SkeletonRows({ cols, rows = 6 }) {
  return Array.from({ length: rows }).map((_, r) => (
    <tr key={r} className="border-b border-border/40">
      {Array.from({ length: cols }).map((__, c) => (
        <td key={c} className="px-4 py-4">
          <div className="h-3 animate-pulse rounded bg-muted-foreground/15" style={{ width: `${45 + ((r + c) % 4) * 14}%` }} />
        </td>
      ))}
    </tr>
  ));
}

function Notice({ title, hint, action, onAction, href }) {
  return (
    <div className="mx-auto flex max-w-md flex-col items-center gap-2 px-4 py-14 text-center">
      <Icon name="calendar" width={1.5} className="h-8 w-8 text-muted-foreground/40" />
      <p className="text-sm font-bold text-foreground">{title}</p>
      {hint && <p className="text-xs leading-relaxed text-muted-foreground">{hint}</p>}
      {onAction && (
        <button type="button" onClick={onAction} className={`mt-2 ${SMALL_BUTTON}`}>
          {action}
        </button>
      )}
      {href && (
        <a href={href} target="_blank" rel="noopener noreferrer" className={`mt-2 ${SMALL_BUTTON}`}>
          {action}
        </a>
      )}
    </div>
  );
}

function Pagination({ page, pages, total, onPage }) {
  if (pages <= 1) return null;
  return (
    <div className="flex items-center justify-between gap-3 border-t border-border/60 px-1 pt-4">
      <p className="text-xs font-medium text-muted-foreground">
        Page <span className="font-bold text-foreground">{page}</span> of {pages}
        <span className="hidden sm:inline"> · {total} entries</span>
      </p>
      <div className="flex gap-2">
        <button type="button" onClick={() => onPage(page - 1)} disabled={page === 1} className={SMALL_BUTTON}>
          Previous
        </button>
        <button type="button" onClick={() => onPage(page + 1)} disabled={page === pages} className={SMALL_BUTTON}>
          Next
        </button>
      </div>
    </div>
  );
}

function Th({ className = "", children }) {
  return (
    <th scope="col" className={`px-4 py-3 text-[11px] font-extrabold uppercase tracking-wider text-muted-foreground ${className}`}>
      {children}
    </th>
  );
}

function SelectFilter({ value, onChange, label, options }) {
  return (
    <div className="relative">
      <select
        value={value}
        onChange={(e) => onChange(e.target.value)}
        aria-label={label}
        className="cursor-pointer appearance-none rounded-xl border border-border bg-card py-2 pl-4 pr-10 text-sm! font-medium! transition-colors focus:border-primary/80 focus:outline-none"
      >
        <option value="All">{label}: All</option>
        {options.map((option) => {
          const [key, text] = Array.isArray(option) ? option : [option, option];
          return <option key={key} value={key}>{text}</option>;
        })}
      </select>
      <span className="pointer-events-none absolute inset-y-0 right-0 flex items-center pr-3 text-xs text-muted-foreground">▼</span>
    </div>
  );
}

/** A date box that keeps what is being typed until it is a whole date. */
function DateInput({ value, onPick, label, ...limits }) {
  const [draft, setDraft] = useState(null);
  return (
    <input
      type="date"
      value={draft ?? value}
      onChange={(e) => {
        setDraft(e.target.value);
        if (isUsableDay(e.target.value)) onPick(e.target.value);
      }}
      onBlur={() => setDraft(null)}
      aria-label={label}
      className="cursor-pointer bg-transparent text-xs! font-semibold! focus:outline-none dark:[color-scheme:dark]"
      {...limits}
    />
  );
}

const SOURCE_DOT = { ok: "bg-emerald-500", saved: "bg-amber-500", loading: "bg-slate-400 animate-pulse", down: "bg-red-500" };

/** Where the rows come from, how old they are, and what is wrong when a source is silent. */
function Sources({ sources, today, error }) {
  if (!sources.length && !error) return null;
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-[11px] font-medium text-muted-foreground" aria-live="polite">
      {sources.map((s) => (
        <span key={s.name} className="inline-flex items-center gap-1.5">
          <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${SOURCE_DOT[s.state]}`} />
          <span className="font-semibold text-foreground/80">{s.name}</span>
          {s.state === "ok" && s.as_of && <span>updated {istTime(s.as_of, today)} IST</span>}
          {s.state === "loading" && <span>loading…</span>}
          {s.state === "saved" && <span>not answering now, list of {istTime(s.as_of, today)} IST shown</span>}
          {s.state === "down" && <span>not answering, next try {inTime(s.retry_in)}</span>}
        </span>
      ))}
      {error && <span className="font-semibold text-red-600 dark:text-red-400">Could not refresh: {error}</span>}
    </div>
  );
}

function DateCell({ row, today, span }) {
  const label = dayLabel(row.date_iso, today);
  const soon = label === "Today" || label === "Tomorrow";
  return (
    <td rowSpan={span} className="whitespace-nowrap border-r border-border/40 px-4 py-4 align-middle text-sm font-semibold text-foreground">
      {row.date}
      {label && (
        <span className={`mt-0.5 block text-[11px] font-semibold ${soon ? "text-primary" : "text-muted-foreground"}`}>{label}</span>
      )}
    </td>
  );
}

function PriceCell({ quote }) {
  const change = quote?.change_pct;
  if (typeof quote?.price !== "number") return <span className="text-xs font-semibold text-muted-foreground">—</span>;
  const tone = change > 0 ? "text-emerald-600 dark:text-emerald-400"
    : change < 0 ? "text-red-600 dark:text-red-400" : "text-muted-foreground";
  return (
    <>
      <span className="font-mono text-sm font-bold text-foreground">₹{formatPrice(quote.price)}</span>
      {typeof change === "number" && (
        <span className={`ml-1.5 font-mono text-xs font-bold ${tone}`}>
          {change > 0 ? "+" : ""}{change.toFixed(2)}%
        </span>
      )}
    </>
  );
}

/* ───────────────────────── the three tables ───────────────────────── */

const COLUMNS = { economic: 5, stocks: 5, holidays: 4 };

function TableHead({ kind, live }) {
  return (
    <thead>
      <tr className="bg-secondary/50">
        <Th className="w-44">Date</Th>
        {kind === "economic" && <><Th className="w-24">Time (IST)</Th><Th>Event</Th><Th className="w-24">Impact</Th><Th>Details</Th></>}
        {kind === "stocks" && (
          <>
            <Th>Stock Name</Th>
            <Th className="w-36">Event</Th>
            <Th className="w-52 whitespace-nowrap text-right">
              Price (Chg%){live === null ? "" : live ? " · live" : " · last close"}
            </Th>
            <Th>Details</Th>
          </>
        )}
        {kind === "holidays" && <><Th>Holiday</Th><Th className="w-40">Equity &amp; F&amp;O</Th><Th>Closed markets</Th></>}
      </tr>
    </thead>
  );
}

function RowCells({ kind, row, quote }) {
  const name = "text-sm font-bold text-foreground";
  const sub = "mt-0.5 text-[11px] font-semibold text-muted-foreground";
  if (kind === "economic") {
    return (
      <>
        <td className="px-4 py-4 text-xs font-bold text-muted-foreground">{row.time || "—"}</td>
        <td className="px-4 py-4">
          <p className={name}>{row.event}</p>
          <p className={sub}>{COUNTRY[row.country] || row.country} · {row.source}</p>
        </td>
        <td className="px-4 py-4"><Chip className={IMPACT_STYLE[row.impact] || IMPACT_STYLE.Low}>{row.impact}</Chip></td>
        <td className="px-4 py-4 text-sm text-muted-foreground">{row.details || "—"}</td>
      </>
    );
  }
  if (kind === "stocks") {
    return (
      <>
        <td className="px-4 py-4">
          <div className="flex items-center gap-2 min-[1360px]:gap-2.5">
            <StockLogo key={row.symbol} symbol={row.symbol} size="md" className="min-[1360px]:h-7 min-[1360px]:w-7" fallback={NO_LOGO} />
            <div className="min-w-0">
              <p className={name}>{row.stock_name}</p>
              {(row.sector || row.liquid) && (
                <p className={`${sub} flex items-center gap-1.5`}>
                  {row.sector && <SectorLogo name={row.sector} className="h-4 w-4 shrink-0" />}
                  {[row.sector, row.liquid && "F&O"].filter(Boolean).join(" · ")}
                </p>
              )}
            </div>
          </div>
        </td>
        <td className="px-4 py-4"><Chip className={eventStyle(row.event)}>{row.event}</Chip></td>
        <td className="whitespace-nowrap px-4 py-4 text-right"><PriceCell quote={quote} /></td>
        <td className="px-4 py-4 text-sm text-muted-foreground">{row.details || "—"}</td>
      </>
    );
  }
  // `equity_closed` is missing in answers of an older server; there BOTH means it.
  const shut = row.equity_closed ?? row.exchange === "BOTH";
  return (
    <>
      <td className="px-4 py-4">
        <p className={name}>{row.name}</p>
        {row.note && <p className={sub}>{row.note}</p>}
      </td>
      <td className="px-4 py-4">
        <Chip className={shut ? IMPACT_STYLE.High : SENTIMENT_STYLE.Bullish}>{shut ? "Closed" : "Open"}</Chip>
      </td>
      <td className="px-4 py-4 text-sm text-muted-foreground">
        {row.segments?.join(", ") || (row.segments ? "—" : row.exchange === "BOTH" ? "Equity, F&O" : row.exchange)}
        {row.weekend && " · falls on a weekend"}
      </td>
    </>
  );
}

/** Rows of one day share their date cell, the way Sensibull's calendar shows them. */
function CalendarRows({ kind, rows, today, prices }) {
  return rows.map((row, i) => {
    const first = i === 0 || rows[i - 1].date_iso !== row.date_iso;
    let span = 1;
    while (first && rows[i + span]?.date_iso === row.date_iso) span += 1;
    return (
      <tr key={row.id} className="border-t border-border/50 transition-colors hover:bg-secondary/30">
        {first && <DateCell row={row} today={today} span={span} />}
        <RowCells kind={kind} row={row} quote={prices[row.symbol] || row} />
      </tr>
    );
  });
}

/* ───────────────────────── main component ───────────────────────── */

const uniqueSorted = (rows, key) => [...new Set(rows.map((r) => r[key]).filter(Boolean))].sort();

const textOf = (row) =>
  [row.stock_name, row.event, row.details, row.name, row.source, COUNTRY[row.country], row.segments?.join(" "),
    row.headline, row.summary, row.symbols?.join(" ")].filter(Boolean).join(" ").toLowerCase();

function matches(row, f) {
  if (f.search.trim() && !textOf(row).includes(f.search.trim().toLowerCase())) return false;
  return (f.sector === "All" || row.sector === f.sector)
    && (f.event === "All" || row.event === f.event)
    && (f.impact === "All" || row.impact === f.impact)
    && (f.country === "All" || row.country === f.country)
    && (f.sentiment === "All" || SENTIMENT[row.sentiment] === f.sentiment)
    && (!f.fno || row.liquid === true);
}

function readView() {
  try {
    return window.localStorage.getItem(NEWS_VIEW_KEY) === "grid" ? "grid" : "list";
  } catch {
    return "list"; // storage disabled, or no window yet
  }
}

export function NewsSectionDashboard() {
  const [tab, setTab] = useState("calendar"); // 'calendar' | 'news'
  const [kind, setKind] = useState("stocks"); // which calendar
  const [range, setRange] = useState({ days: 45 }); // { days } follows today; { from, to } was picked by hand
  const [wholeYear, setWholeYear] = useState(false); // holidays: also the ones that are over
  const [filters, setFilters] = useState(NO_FILTERS);
  const [wantedPage, setPage] = useState(1);
  const [refreshing, setRefreshing] = useState(false);
  const [openStory, setOpenStory] = useState(null);
  // 'list' = full-width rows (default), 'grid' = cards. Remembered per browser.
  const [newsView, setNewsView] = useState(readView);

  const now = useNow();
  const today = now ? istDay(now) : null;
  const from = range.from || today;
  const to = range.to || (today && addDays(today, range.days));

  const isNews = tab === "news";
  const calendar = useCalendar(isNews ? null : kind, from, to);
  const news = useNews(isNews);
  const { data, error, refresh } = isNews ? news : calendar;
  const loading = !data && !error;

  /* ---------- what is on screen ---------- */

  const rows = useMemo(() => rowsOf(data), [data]);
  const sources = isNews ? [] : sourcesOf(data);
  const silent = sources.filter((s) => s.state === "down");
  const isHolidays = !isNews && kind === "holidays";

  // Filter options are built from the rows of the open tab, so they never offer
  // something that has no rows behind it.
  const sectors = useMemo(() => uniqueSorted(rows, "sector"), [rows]);
  const events = useMemo(() => uniqueSorted(rows, "event"), [rows]);
  const countries = useMemo(() => uniqueSorted(rows, "country"), [rows]);

  const shown = useMemo(
    () => rows.filter((r) => matches(r, filters) && (!isHolidays || wholeYear || r.date_iso >= today)),
    [rows, filters, isHolidays, wholeYear, today]
  );
  const pages = Math.max(1, Math.ceil(shown.length / PAGE_SIZE));
  const page = Math.min(wantedPage, pages); // a refresh or a filter can leave fewer pages
  const visible = shown.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);

  const isStocks = !isNews && kind === "stocks";
  const live = usePrices(isStocks ? visible.map((r) => r.symbol) : []);

  /* ---------- handlers ---------- */

  const filter = (change) => {
    setFilters((f) => ({ ...f, ...change }));
    setPage(1);
  };
  const open = (nextTab, nextKind = kind) => {
    setTab(nextTab);
    setKind(nextKind);
    setFilters(NO_FILTERS);
    setPage(1);
  };
  const pickRange = (next) => {
    setRange(next);
    setPage(1);
  };
  const reload = async () => {
    setRefreshing(true);
    await refresh(isNews ? "/api/news/refresh" : `/api/calendar/refresh?calendar=${kind}`);
    setRefreshing(false);
  };
  const chooseView = (view) => {
    setNewsView(view);
    try {
      window.localStorage.setItem(NEWS_VIEW_KEY, view);
    } catch {
      /* storage disabled: the choice just is not remembered */
    }
  };

  /* ---------- an empty table: why? ---------- */

  const filtered = JSON.stringify(filters) !== JSON.stringify(NO_FILTERS);
  let notice = null;
  if (!loading && !visible.length) {
    if (error && !data) {
      notice = { title: "The server did not answer", hint: `${error} We try again by ourselves.`, action: "Try again", onAction: reload };
    } else if (!isNews && sources.some((s) => s.state === "loading")) {
      notice = { title: "Loading the calendar…", hint: "The source is being read for the first time; this takes a few seconds." };
    } else if (!isNews && sources.length > 0 && silent.length === sources.length) {
      notice = {
        title: `${isStocks ? "NSE" : "The source"} is not answering our server right now`,
        hint: `Nothing is shown rather than something wrong. The next automatic try is ${inTime(Math.min(...silent.map((s) => s.retry_in || 0)))}; the list then stays available even when the source goes quiet again.`,
        // While NSE refuses us the server does not ask again before that time, so no "Try now".
        ...(NSE_PAGE[kind]
          ? { action: "Open the list on NSE ↗", href: NSE_PAGE[kind] }
          : { action: "Try now", onAction: reload }),
      };
    } else if (filtered && rows.length) {
      notice = { title: "Nothing matches these filters", hint: `${rows.length} entries without them.`, action: "Clear filters", onAction: () => filter(NO_FILTERS) };
    } else if (isHolidays) {
      notice = rows.length
        ? { title: "No more holidays in the published list", hint: "The exchange adds next year's list around the turn of the year.", action: "Show the whole year", onAction: () => setWholeYear(true) }
        : { title: "No holiday list yet", hint: "The exchange has not published one.", action: "Try again", onAction: reload };
    } else if (isNews) {
      notice = { title: "No stories right now", hint: data?.warning || "The feeds have nothing new.", action: "Try again", onAction: reload };
    } else {
      notice = {
        title: "No events in this range",
        hint: `Nothing is scheduled between ${shortDay(from)} and ${shortDay(to)}${silent.length ? `, as far as the sources that answer know (${silent.map((s) => s.name).join(", ")} does not)` : ""}.`,
      };
    }
  }

  const updated = isNews ? data?.updated_at : sources.map((s) => s.as_of).filter(Boolean).sort()[0];
  const nextShut = isHolidays && rows.find((r) => r.date_iso >= today && r.equity_closed && !r.weekend);

  /* ───────────────────────── render ───────────────────────── */

  return (
    <div className="w-full space-y-6 rounded-2xl border border-border bg-card p-4 shadow-sm xl:p-6">
      {/* Header */}
      <div className="flex flex-col justify-between gap-6 border-b border-border/60 pb-2 md:flex-row md:items-end">
        <div>
          <span className="inline-flex items-center gap-2 rounded-full border border-primary/10 bg-primary/5 px-3 py-1 text-xs font-semibold uppercase tracking-wider text-primary shadow-sm">
            <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-primary" />
            Live Intel Hub
          </span>
          <h2 className="mt-3 text-balance text-2xl font-black tracking-tight text-foreground sm:text-3xl">
            Market Intelligence Center
          </h2>
          <p className="mt-2 max-w-xl text-xs font-medium text-muted-foreground">
            Corporate events straight from NSE, global macro release schedules, and a live Indian market news feed.
            {updated && <span className="ml-1 text-muted-foreground/80">Updated {relativeTime(updated, now)}.</span>}
          </p>
        </div>

        <div className="flex self-start rounded-xl border border-border bg-secondary p-1 md:self-end" role="group" aria-label="Section">
          {[["calendar", "Calendar"], ["news", "Live News"]].map(([key, label]) => (
            <button
              key={key}
              type="button"
              aria-pressed={tab === key}
              onClick={() => open(key)}
              className={`flex cursor-pointer items-center gap-2 rounded-lg border px-4 py-2 text-sm! font-semibold! transition-all ${
                tab === key ? "border-border/50 bg-card text-foreground! shadow-sm" : "border-transparent text-muted-foreground! hover:text-foreground!"
              }`}
            >
              <Icon name={key} className="h-4 w-4 text-primary" />
              {label}
              {key === "news" && (
                <span className="relative flex h-2 w-2">
                  <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-red-400 opacity-75" />
                  <span className="relative inline-flex h-2 w-2 rounded-full bg-red-500" />
                </span>
              )}
            </button>
          ))}
        </div>
      </div>

      {/* Controls */}
      <div className="space-y-4">
        <div className="flex flex-col gap-4 xl:flex-row xl:items-center xl:justify-between">
          {isNews ? (
            <div className="flex flex-wrap items-center gap-3">
              <span className="text-xs font-extrabold uppercase tracking-widest text-muted-foreground">Realtime Feed</span>
              <div className="flex rounded-lg border border-border bg-secondary p-0.5" role="group" aria-label="News layout">
                {[["list", "List"], ["grid", "Cards"]].map(([view, label]) => (
                  <button
                    key={view}
                    type="button"
                    onClick={() => chooseView(view)}
                    aria-pressed={newsView === view}
                    className={`flex cursor-pointer items-center gap-1 rounded-md px-2 py-1 text-xs! font-semibold! transition-colors ${
                      newsView === view ? "bg-card text-foreground! shadow-sm" : "text-muted-foreground! hover:text-foreground!"
                    }`}
                  >
                    <Icon name={view} className="h-3 w-3" />
                    {label}
                  </button>
                ))}
              </div>
              <RefreshButton busy={refreshing} onClick={reload} />
            </div>
          ) : (
            <div className="flex flex-wrap gap-2" role="group" aria-label="Calendar">
              {TABS.map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  aria-pressed={kind === key}
                  onClick={() => open("calendar", key)}
                  className={`cursor-pointer rounded-lg border px-4 py-2 text-sm! font-semibold! transition-all ${
                    kind === key
                      ? "border-primary bg-primary text-primary-foreground! shadow-sm"
                      : "border-border bg-card text-foreground! hover:bg-secondary/60"
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          )}

          <div className="relative w-full sm:w-72">
            <span className="pointer-events-none absolute inset-y-0 left-0 flex items-center pl-3 text-muted-foreground">
              <Icon name="search" width={2.5} />
            </span>
            <input
              type="search"
              placeholder={isNews ? "Search news stories…" : isHolidays ? "Search holiday…" : isStocks ? "Search company / event…" : "Search event…"}
              value={filters.search}
              onChange={(e) => filter({ search: e.target.value })}
              className="w-full rounded-xl border border-border bg-card py-2 pl-9 pr-4 text-sm! placeholder-muted-foreground transition-colors focus:border-primary/80 focus:outline-none"
            />
          </div>
        </div>

        {/* Filter row */}
        <div className="flex flex-wrap items-center gap-3 border-b border-border/60 pb-5">
          {!isNews && !isHolidays && from && (
            <div className="flex flex-wrap items-center gap-2 rounded-xl border border-border bg-card px-3 py-1.5">
              <Icon name="calendar" className="h-4 w-4 text-primary" />
              <DateInput label="From date" value={from} max={to} onPick={(day) => pickRange({ from: day, to: day > to ? addDays(day, 30) : to })} />
              <span className="text-xs font-bold text-muted-foreground">to</span>
              <DateInput label="To date" value={to} min={from} onPick={(day) => pickRange({ from: day < from ? day : from, to: day })} />
              <span className="hidden text-[11px] font-semibold text-muted-foreground sm:inline">
                ({shortDay(from)} – {shortDay(to)})
              </span>
              <span className="mx-1 h-4 w-px bg-border" />
              {PRESETS.map(([label, days]) => (
                <button
                  key={label}
                  type="button"
                  aria-pressed={range.days === days}
                  onClick={() => pickRange({ days })}
                  className={`cursor-pointer rounded-md px-1.5 py-0.5 text-xs! font-semibold! transition-colors ${
                    range.days === days ? "bg-primary/10 text-primary!" : "text-muted-foreground! hover:bg-secondary hover:text-foreground!"
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          )}

          {isHolidays && (
            <div className="flex rounded-lg border border-border bg-secondary p-0.5" role="group" aria-label="Which holidays">
              {[[false, "Upcoming"], [true, "Whole year"]].map(([all, label]) => (
                <button
                  key={label}
                  type="button"
                  aria-pressed={wholeYear === all}
                  onClick={() => { setWholeYear(all); setPage(1); }}
                  className={`cursor-pointer rounded-md px-3 py-1 text-xs! font-semibold! transition-colors ${
                    wholeYear === all ? "bg-card text-foreground! shadow-sm" : "text-muted-foreground! hover:text-foreground!"
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          )}

          {(isNews || isStocks) && sectors.length > 0 && (
            <SelectFilter label="Sectors" value={filters.sector} options={sectors} onChange={(sector) => filter({ sector })} />
          )}
          {isStocks && events.length > 1 && (
            <SelectFilter label="Events" value={filters.event} options={events} onChange={(event) => filter({ event })} />
          )}
          {!isNews && kind === "economic" && (
            <>
              <SelectFilter label="Impact" value={filters.impact} options={["High", "Medium", "Low"]} onChange={(impact) => filter({ impact })} />
              {countries.length > 1 && (
                <SelectFilter label="Country" value={filters.country} options={countries.map((c) => [c, COUNTRY[c] || c])} onChange={(country) => filter({ country })} />
              )}
            </>
          )}
          {isNews && (
            <SelectFilter label="Sentiment" value={filters.sentiment} options={["Bullish", "Bearish", "Neutral"]} onChange={(sentiment) => filter({ sentiment })} />
          )}

          {isStocks && (
            <label className="flex cursor-pointer select-none items-center gap-2">
              <button
                type="button"
                role="switch"
                aria-checked={filters.fno}
                aria-label="F&O stocks only"
                onClick={() => filter({ fno: !filters.fno })}
                className={`relative h-5 w-9 cursor-pointer rounded-full transition-colors ${filters.fno ? "bg-primary" : "bg-muted-foreground/25"}`}
              >
                <span className={`absolute left-0.5 top-0.5 h-4 w-4 rounded-full bg-white shadow transition-transform ${filters.fno ? "translate-x-4" : "translate-x-0"}`} />
              </button>
              <span className="text-xs font-bold text-muted-foreground">F&amp;O Only</span>
            </label>
          )}

          {!isNews && <RefreshButton busy={refreshing} onClick={reload} className="ml-auto" />}
        </div>
      </div>

      {(sources.length > 0 || (error && data)) && <Sources sources={sources} today={today} error={data ? error : null} />}
      {nextShut && (
        <p className="text-sm text-foreground">
          Next trading holiday: <span className="font-bold">{nextShut.name}</span>, {nextShut.date}
          <span className="text-muted-foreground"> ({dayLabel(nextShut.date_iso, today).toLowerCase()})</span>
        </p>
      )}

      {/* Calendar table */}
      {!isNews ? (
        <div className="space-y-4">
          <div className="overflow-x-auto rounded-xl border border-border">
            <table className="w-full min-w-[720px] border-collapse text-left">
              <TableHead kind={kind} live={live.open} />
              <tbody>
                {loading ? (
                  <SkeletonRows cols={COLUMNS[kind]} />
                ) : notice ? (
                  <tr><td colSpan={COLUMNS[kind]}><Notice {...notice} /></td></tr>
                ) : (
                  <CalendarRows kind={kind} rows={visible} today={today} prices={live.prices} />
                )}
              </tbody>
            </table>
          </div>
          <Pagination page={page} pages={pages} total={shown.length} onPage={setPage} />
        </div>
      ) : (
        <div className="space-y-4">
          {loading ? (
            <div className="space-y-3">
              {Array.from({ length: 5 }).map((_, i) => (
                <div key={i} className="rounded-xl border border-border p-4">
                  <div className="h-3 w-2/3 animate-pulse rounded bg-muted-foreground/15" />
                  <div className="mt-3 h-2 w-full animate-pulse rounded bg-muted-foreground/10" />
                  <div className="mt-2 h-2 w-4/5 animate-pulse rounded bg-muted-foreground/10" />
                </div>
              ))}
            </div>
          ) : notice ? (
            <div className="rounded-xl border border-border"><Notice {...notice} /></div>
          ) : (
            <div className={newsView === "grid" ? "grid gap-5 md:grid-cols-2 lg:grid-cols-3" : "space-y-3"}>
              {visible.map((story) => (
                <NewsCard
                  key={story.id}
                  story={story}
                  now={now}
                  grid={newsView === "grid"}
                  expanded={openStory === story.id}
                  onToggle={() => setOpenStory(openStory === story.id ? null : story.id)}
                />
              ))}
            </div>
          )}
          <Pagination page={page} pages={pages} total={shown.length} onPage={setPage} />
        </div>
      )}
    </div>
  );
}

/* ───────────────────────── one news story ───────────────────────── */

/** `grid` switches between a full-width row and a taller card. */
function NewsCard({ story, now, grid, expanded, onToggle }) {
  const mood = SENTIMENT[story.sentiment] || "Neutral";
  const time = story.published_at ? relativeTime(story.published_at, now) : "";
  const long = (story.summary || "").length > 160;
  const link = "cursor-pointer text-xs! font-bold! text-primary! hover:underline";

  const sentiment = <Chip className={SENTIMENT_STYLE[mood]}>{mood}</Chip>;
  const symbols = (story.symbols || []).slice(0, 3).map((sym) => (
    <Chip key={sym} className="gap-1 border-primary/25 bg-primary/10 pl-1 text-primary"><StockLogo symbol={sym} size="xs" />{sym}</Chip>
  ));
  const more = long && (
    <button type="button" onClick={onToggle} aria-expanded={expanded} className={link}>
      {expanded ? "Show less" : "Read more"}
    </button>
  );
  const source = story.url && (
    <a href={story.url} target="_blank" rel="noopener noreferrer" className={link}>Open source ↗</a>
  );

  if (grid) {
    return (
      <article className="group flex flex-col justify-between rounded-2xl border border-border bg-card p-5 text-left shadow-sm transition-all duration-300 hover:-translate-y-1 hover:border-primary/30 hover:shadow-md">
        <div>
          <div className="mb-4 flex items-center justify-between gap-3">
            <div className="flex min-w-0 items-center gap-2 text-xs font-bold text-muted-foreground">
              <span className="truncate uppercase tracking-wider text-foreground">{story.source}</span>
              {time && <><span>•</span><span className="whitespace-nowrap">{time}</span></>}
            </div>
            {sentiment}
          </div>
          <h3 className="text-base font-extrabold leading-snug text-foreground transition-colors duration-300 group-hover:text-primary">
            {story.headline}
          </h3>
          {story.summary && (
            <p className={`mt-3 text-xs font-medium leading-relaxed text-muted-foreground ${expanded ? "" : "line-clamp-4"}`}>
              {story.summary}
            </p>
          )}
          {symbols.length > 0 && <div className="mt-3 flex flex-wrap gap-1.5">{symbols}</div>}
        </div>
        <div className="mt-5 flex w-full items-center justify-between gap-3 border-t border-border pt-3">
          <span className="flex min-w-0 items-center gap-1.5 text-[10px] font-extrabold uppercase tracking-widest text-muted-foreground">
            {story.sector && <SectorLogo name={story.sector} className="-my-0.5 h-[18px] w-[18px] shrink-0" />}
            <span className="truncate">{story.sector || "Markets"}</span>
          </span>
          <div className="flex items-center gap-3">{more}{source}</div>
        </div>
      </article>
    );
  }

  return (
    <article className="rounded-xl border border-border bg-card p-4 transition-colors hover:border-primary/40">
      <div className="flex flex-wrap items-center gap-2">
        {sentiment}
        {story.sector && (
          <Chip className="gap-1 border-border bg-secondary/60 pl-1 text-muted-foreground">
            <SectorLogo name={story.sector} className="h-4 w-4 shrink-0" />{story.sector}
          </Chip>
        )}
        {symbols}
      </div>
      <h3 className="mt-2 text-sm font-black leading-snug text-foreground">{story.headline}</h3>
      {story.summary && (
        <p className={`mt-1.5 text-xs leading-relaxed text-muted-foreground ${expanded ? "" : "line-clamp-2"}`}>{story.summary}</p>
      )}
      <div className="mt-2.5 flex flex-wrap items-center gap-3 text-[11px] font-semibold text-muted-foreground">
        <span className="text-foreground/70">{story.source}</span>
        {time && <span>{time}</span>}
        {more}
        {source}
      </div>
    </article>
  );
}
