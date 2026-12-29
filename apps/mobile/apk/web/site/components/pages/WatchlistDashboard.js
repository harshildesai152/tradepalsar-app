"use client";

import React, { useState, useEffect, useMemo, useCallback, useRef } from "react";
import { Header } from "@/components/sectorscope/Header";
import { Sidebar } from "@/components/ui/Sidebar";
import { apiGet, apiPost, apiRequest } from "@/lib/api";
import { cn } from "@/lib/utils";
import { useWatchlistStore } from "@/store/useWatchlistStore";
import { pollInterval, isMarketOpenIST } from "@/lib/market";
import { useISTClock } from "@/hooks/useISTClock";
import { StockLogo } from "@/components/ui/StockLogo";
import { SectorLogo } from "@/components/ui/SectorLogo";
import { usePolling } from "@/components/tradesharing/shared";

// ---------- Subcomponents (unchanged) ----------

// ---------- Sector ----------

// Buckets and colours follow the groupings the Sector Scope page already uses,
// so a stock reads the same colour on both screens. "IT" is matched as a whole
// word: a substring test also hits CAPITAL, FINANCIAL and REALITY.
function sectorTone(sector) {
  const n = (sector || "").toUpperCase().trim();
  const has = (...keys) => keys.some(k => n.includes(k));
  if (!n) return "bg-secondary text-muted-foreground border-border/70";
  if (has("BANK"))
    return "bg-indigo-500/10 text-indigo-600 border-indigo-500/20 dark:bg-indigo-500/15 dark:text-indigo-400 dark:border-indigo-500/25";
  if (has("FINANC", "NBFC", "INSUR", "CAP MARKET"))
    return "bg-purple-500/10 text-purple-600 border-purple-500/20 dark:bg-purple-500/15 dark:text-purple-400 dark:border-purple-500/25";
  if (n === "IT" || n.startsWith("IT ") || has("TECH", "SOFTW", "INFOTECH"))
    return "bg-blue-500/10 text-blue-600 border-blue-500/20 dark:bg-blue-500/15 dark:text-blue-400 dark:border-blue-500/25";
  if (has("AUTO", "TYRE"))
    return "bg-rose-500/10 text-rose-600 border-rose-500/20 dark:bg-rose-500/15 dark:text-rose-400 dark:border-rose-500/25";
  if (has("METAL", "MINING", "STEEL"))
    return "bg-teal-500/10 text-teal-600 border-teal-500/20 dark:bg-teal-500/15 dark:text-teal-400 dark:border-teal-500/25";
  if (has("PHARMA", "HEALTH", "HOSPITAL"))
    return "bg-sky-500/10 text-sky-600 border-sky-500/20 dark:bg-sky-500/15 dark:text-sky-400 dark:border-sky-500/25";
  if (has("FMCG", "CONSUM", "FOOD", "RETAIL", "DURABLES"))
    return "bg-yellow-500/10 text-yellow-700 border-yellow-500/20 dark:bg-yellow-500/15 dark:text-yellow-400 dark:border-yellow-500/25";
  if (has("POWER", "ENERGY", "OIL", "GAS"))
    return "bg-orange-500/10 text-orange-600 border-orange-500/20 dark:bg-orange-500/15 dark:text-orange-400 dark:border-orange-500/25";
  if (has("TELECOM", "MEDIA", "ENTERTAIN"))
    return "bg-fuchsia-500/10 text-fuchsia-600 border-fuchsia-500/20 dark:bg-fuchsia-500/15 dark:text-fuchsia-400 dark:border-fuchsia-500/25";
  if (has("CHEM", "FERT"))
    return "bg-lime-500/10 text-lime-700 border-lime-500/20 dark:bg-lime-500/15 dark:text-lime-400 dark:border-lime-500/25";
  if (has("CAPGOODS", "CAPITAL GOODS", "INFRA", "REALTY", "CEMENT", "CONSTRUCT", "ENGINEER", "DEFENCE"))
    return "bg-amber-500/10 text-amber-600 border-amber-500/20 dark:bg-amber-500/15 dark:text-amber-400 dark:border-amber-500/25";
  return "bg-slate-500/10 text-slate-600 border-slate-500/20 dark:bg-slate-500/15 dark:text-slate-400 dark:border-slate-500/25";
}

// A compact, fixed-height pill. The previous badge was a stacked `flex` block,
// which as a direct child of a <td> stretched to the full column width -- the
// sector cells rendered as one huge lozenge per row instead of a tidy column.
function SectorBadge({ sector, className }) {
  const label = (sector || "").toUpperCase().trim();
  return (
    <span
      title={label || "Sector not set"}
      className={cn(
        // 18px logo + 1px above and below: the badge keeps the 22px height it had with the old icon
        "inline-flex w-fit max-w-full items-center gap-[5px] rounded-lg border py-px pl-0.5 pr-2 text-[9px] font-black uppercase tracking-wider leading-none",
        sectorTone(label),
        className
      )}
    >
      <SectorLogo name={label} className="w-[18px] h-[18px] shrink-0" />
      <span className="truncate">{label || "—"}</span>
    </span>
  );
}

// ---------- SP helpers ----------

const SP_TFS = ["5M", "10M", "15M", "30M", "1H"];

// SP is the product's proprietary calculation and only the backend computes it.
// Never derive it from pct_change: the real scale is 0-100 while an arithmetic
// stand-in tops out near 5, so every invented score rendered as a red "weak"
// badge no matter how strong the stock actually was. Absent SP shows "—".
// Never substitute a neighbouring timeframe either -- that labels a 30M reading
// as 10M, which is the wrong number under the right header.
const getSpVal = (s, tf) => {
  const val = s?.sp?.[tf];
  return val == null ? null : val;
};

function SpBadge({ value }) {
  if (value == null) {
    return (
      <div className="w-[52px] h-[30px] flex items-center justify-center rounded-full border border-blue-100/60 dark:border-blue-900/20 bg-[#F4F7FC]/80 dark:bg-blue-950/10 text-[#B0C4DE] dark:text-blue-400/40 text-[11px] font-black font-mono select-none">
        —
      </div>
    );
  }

  const val = Number(value);
  let classes = "";

  if (val >= 75) {
    classes = "bg-emerald-50/65 dark:bg-emerald-500/10 border-emerald-200 dark:border-emerald-500/20 text-emerald-600 dark:text-emerald-400";
  } else if (val >= 50) {
    classes = "bg-amber-50/65 dark:bg-amber-500/10 border-amber-200 dark:border-amber-500/20 text-amber-600 dark:text-amber-400";
  } else {
    classes = "bg-rose-50/65 dark:bg-rose-500/10 border-rose-200 dark:border-rose-500/20 text-rose-600 dark:text-rose-400";
  }

  return (
    <div
      className={cn(
        "w-[52px] h-[30px] flex items-center justify-center rounded-full border text-[11.5px] font-bold font-mono transition-all duration-200 shadow-3xs",
        classes
      )}
      title={`Strength: ${val.toFixed(0)}%`}
    >
      {val.toFixed(0)}
    </div>
  );
}

// Absolute rupee change for the day, from LTP and percent change.
// prev_close = ltp / (1 + pct/100), so change = ltp * pct / (100 + pct).
// The old inline formula was ltp * pct/100, which applies the percentage to the
// *current* price instead of the previous close: 4,316.00 at +3.38% rendered as
// +145.88 when the real move was +141.11.
function absChange(ltp, pct) {
  if (!ltp || pct == null) return null;
  const denom = 100 + pct;
  if (denom === 0) return null;
  return (ltp * pct) / denom;
}

// Rupee + percent string, or an em dash when the feed has no change for this
// symbol. A missing value used to fall through to 0 and render a green "+0.00",
// which reads as "flat" rather than "unknown".
const chgTone = (hasChg, up) =>
  !hasChg
    ? "text-muted-foreground/60"
    : up
      ? "text-emerald-600 dark:text-emerald-400"
      : "text-rose-600 dark:text-rose-400";

const inr = (v) => v.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

// ---------- Add-stock picker ----------

// A local picker rather than the shared <Dropdown>: that one renders a plain
// text label, so every row read "ADANIENSOL · ADANIENSOL" (the instrument
// master stores name === symbol for most F&O names) and there was nowhere to
// put a logo. Kept in this file so no other page's dropdown changes.
function StockPicker({ stocks, value, onChange, loading }) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const boxRef = useRef(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e) => { if (boxRef.current && !boxRef.current.contains(e.target)) setOpen(false); };
    const onKey = (e) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const q = query.trim().toLowerCase();
  const filtered = useMemo(() => {
    const base = q
      ? stocks.filter(s =>
        (s.symbol || "").toLowerCase().includes(q) ||
        (s.name || "").toLowerCase().includes(q) ||
        (s.sector || "").toLowerCase().includes(q))
      : stocks;
    // The F&O universe is ~200 names; cap anyway so an unfiltered open stays light.
    return base.slice(0, 250);
  }, [stocks, q]);

  const selected = stocks.find(s => s.symbol === value);

  return (
    <div ref={boxRef} className="relative w-56 shrink-0">
      <button
        type="button"
        onClick={() => setOpen(o => !o)}
        aria-haspopup="listbox"
        aria-expanded={open}
        className={cn(
          "flex w-full items-center gap-2 rounded-xl border bg-card px-3 py-2 text-left shadow-3xs transition-colors cursor-pointer",
          open ? "border-primary/50 ring-2 ring-primary/10" : "border-border hover:border-primary/40"
        )}
      >
        {selected ? (
          <>
            <StockLogo symbol={selected.symbol} size="sm" />
            <span className="min-w-0 flex-1 truncate text-xs font-extrabold text-foreground">{selected.symbol}</span>
          </>
        ) : (
          <span className="min-w-0 flex-1 truncate text-xs font-semibold text-muted-foreground/80">
            {loading ? "Loading stocks..." : "Select stock..."}
          </span>
        )}
        <svg
          className={cn("w-3.5 h-3.5 shrink-0 text-muted-foreground transition-transform", open && "rotate-180")}
          fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2.6"
        >
          <path strokeLinecap="round" strokeLinejoin="round" d="M19 9l-7 7-7-7" />
        </svg>
      </button>

      {open && (
        <div className="absolute right-0 z-50 mt-2 w-[22rem] overflow-hidden rounded-2xl border border-border bg-card shadow-xl animate-in fade-in zoom-in-95 duration-150">
          <div className="border-b border-border/70 p-2">
            <div className="relative">
              <svg className="absolute left-2.5 top-1/2 w-3.5 h-3.5 -translate-y-1/2 text-muted-foreground/70" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2.5">
                <path strokeLinecap="round" strokeLinejoin="round" d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
              </svg>
              <input
                autoFocus
                value={query}
                onChange={e => setQuery(e.target.value)}
                placeholder="Search symbol, name or sector..."
                className="w-full rounded-xl border border-border/80 bg-secondary/35 py-2 pl-8 pr-3 text-xs font-semibold text-foreground placeholder-muted-foreground/60 transition-all focus:border-primary/50 focus:outline-none focus:ring-2 focus:ring-primary/10"
              />
            </div>
          </div>

          <ul role="listbox" className="max-h-72 overflow-y-auto py-1">
            {filtered.length === 0 ? (
              <li className="px-3 py-6 text-center text-xs font-bold text-muted-foreground">
                {loading ? "Loading stocks..." : "No matches"}
              </li>
            ) : filtered.map(s => {
              // Only show the company name when it adds something: the master
              // stores it equal to the symbol for most names.
              const sub = s.name && s.name.toUpperCase() !== (s.symbol || "").toUpperCase() ? s.name : null;
              return (
                <li key={s.symbol}>
                  <button
                    type="button"
                    role="option"
                    aria-selected={s.symbol === value}
                    onClick={() => { onChange(s.symbol); setOpen(false); setQuery(""); }}
                    className={cn(
                      "flex w-full items-center gap-2.5 px-2.5 py-2 text-left transition-colors cursor-pointer",
                      s.symbol === value ? "bg-primary/10" : "hover:bg-secondary/50"
                    )}
                  >
                    <StockLogo symbol={s.symbol} size="sm" />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-xs font-extrabold text-foreground">{s.symbol}</span>
                      {sub && <span className="block truncate text-[10px] font-semibold text-muted-foreground">{sub}</span>}
                    </span>
                    {s.sector && <SectorBadge sector={s.sector} className="shrink-0" />}
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </div>
  );
}

// ---------- Main Dashboard ----------

export function WatchlistDashboard() {
  const [isCollapsed, setIsCollapsed] = useState(false);
  const currentTime = useISTClock();
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [viewMode, setViewMode] = useState("table");
  // Timeline (SP timeframe bars) visibility toggle
  const [showTimeline, setShowTimeline] = useState(true);

  // Watchlist API state
  const [watchlists, setWatchlists] = useState([]);
  const [loading, setLoading] = useState(true);
  const [activeWlId, setActiveWlId] = useState(null);

  const [availableStocks, setAvailableStocks] = useState([]);
  const [isStocksLoading, setIsStocksLoading] = useState(true);

  // Filters
  const [searchQuery, setSearchQuery] = useState("");

  // Create watchlist
  const [isCreating, setIsCreating] = useState(false);
  const [newName, setNewName] = useState("");
  const [createError, setCreateError] = useState("");

  // Rename
  const [renamingId, setRenamingId] = useState(null);
  const [renameValue, setRenameValue] = useState("");

  // Tab ⋮ menu
  const [menuOpenId, setMenuOpenId] = useState(null);

  // Delete confirm
  const [deleteTarget, setDeleteTarget] = useState(null);

  // Toast
  const [toast, setToast] = useState(null);

  // Drag-and-drop. canDrag is armed only by the ⠿ handle: the whole <tr> was
  // draggable before, so clicking Remove or selecting text started a reorder.
  const [dragIdx, setDragIdx] = useState(null);
  const [dropIdx, setDropIdx] = useState(null);
  const [canDrag, setCanDrag] = useState(false);

  // The panel badge was a hard-coded green "LIVE" pulse, so it claimed a live
  // feed while the header directly above it read MARKET CLOSED.
  const [marketOpen, setMarketOpen] = useState(false);

  // Add stock static dropdown
  const [addStockSymbol, setAddStockSymbol] = useState("");

  // Global store sync
  const storeSetWatchlists = useWatchlistStore(s => s.setWatchlists);

  // One timer at a time. Without clearing, a previous toast's timeout fired
  // part-way through the next toast and cleared it early, and a timer left
  // pending on unmount called setState after teardown.
  const toastTimer = useRef(null);
  const showToast = useCallback((msg, type = "error") => {
    setToast({ msg, type });
    if (toastTimer.current) clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(null), 3500);
  }, []);

  useEffect(() => () => { if (toastTimer.current) clearTimeout(toastTimer.current); }, []);

  // Market status drives the badge; isMarketOpenIST is local, so no extra call.
  useEffect(() => {
    const sync = () => setMarketOpen(isMarketOpenIST());
    sync();
    const id = setInterval(sync, 2000); // the holiday list can arrive just after the page opens
    return () => clearInterval(id);
  }, []);

  const loadWatchlists = useCallback(async () => {
    try {
      const data = await apiGet("/api/watchlists");
      if (Array.isArray(data)) {
        setWatchlists(data);
        setActiveWlId(prev => {
          if (prev && data.some(w => w.id === prev)) return prev;
          return (data.find(w => w.is_default) || data[0])?.id ?? null;
        });
      } else {
        showToast("Unexpected response loading watchlists.");
      }
    } catch (e) {
      // Swallowing this rendered a permanent "add stocks using +" empty state,
      // so a failed load was indistinguishable from an empty watchlist.
      showToast(e?.message || "Failed to load watchlists.");
    }
  }, [showToast]);

  // Load, then auto-refresh so the "LIVE" badge is truthful: nothing while the tab is
  // hidden, at once when it is shown again. Skips while the user is mid-interaction
  // (rename, create, ⋮ menu) so a refetch never clobbers the optimistic local state
  // those flows rely on.
  usePolling(async () => {
    if (menuOpenId || renamingId || isCreating) return;
    await loadWatchlists();
    setLoading(false);
  }, pollInterval());

  // Keep global store in sync
  useEffect(() => {
    storeSetWatchlists(watchlists);
  }, [watchlists, storeSetWatchlists]);

  // Fetch stock universe (normalizes the response shape) for the add-stock dropdown
  const fetchStocks = useCallback(() => {
    return apiGet("/api/stocks")
      .then(stocks => {
        const list = Array.isArray(stocks)
          ? stocks
          : Array.isArray(stocks?.stocks)
            ? stocks.stocks
            : Array.isArray(stocks?.data)
              ? stocks.data
              : Array.isArray(stocks?.results)
                ? stocks.results
                : [];
        const arr = Array.isArray(list) ? list : [];
        setAvailableStocks(arr);
        return arr;
      })
      .catch(() => []);
  }, []);

  // Fetch stock universe with retries for cold-start / auth timing
  useEffect(() => {
    let cancelled = false;
    let attempts = 0;
    let timer;
    const run = () => {
      fetchStocks().then(list => {
        if (cancelled) return;
        if (list.length === 0 && attempts < 3) {
          attempts++;
          timer = setTimeout(run, 2500);
        } else {
          setIsStocksLoading(false);
        }
      });
    };
    run();
    return () => { cancelled = true; clearTimeout(timer); };
  }, [fetchStocks]);

  // Close ⋮ menu on outside click
  useEffect(() => {
    if (!menuOpenId) return;
    const handler = (e) => {
      if (!e.target.closest("[data-wl-menu]")) setMenuOpenId(null);
    };
    document.addEventListener("mousedown", handler);
    return () => document.removeEventListener("mousedown", handler);
  }, [menuOpenId]);

  // Derived
  const activeWl = watchlists.find(w => w.id === activeWlId) || watchlists[0];

  const displaySymbols = useMemo(() => {
    const syms = (activeWl?.symbols || [])
      .slice()
      .sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0));
    if (!searchQuery) return syms;
    const q = searchQuery.toLowerCase();
    return syms.filter(s => s.symbol.toLowerCase().includes(q) || (s.sector || "").toLowerCase().includes(q));
  }, [activeWl, searchQuery]);

  // List of stocks available to add, fetched from GET /api/stocks (excludes ones already in the active watchlist)
  const addableStocks = useMemo(() => {
    const existing = new Set((activeWl?.symbols || []).map(s => s.symbol));
    return availableStocks.filter(s => !existing.has(s.symbol));
  }, [availableStocks, activeWl]);

  // Operations
  const handleCreate = async (e) => {
    e.preventDefault();
    const name = newName.trim();
    if (!name) return;
    setCreateError("");
    try {
      const wl = await apiPost("/api/watchlists", { name });
      setWatchlists(prev => [...prev, wl]);
      setActiveWlId(wl.id);
      setIsCreating(false);
      setNewName("");
    } catch (err) {
      setCreateError(
        (err.message?.includes("taken") || err.message?.includes("NAME_TAKEN"))
          ? "A watchlist with that name already exists"
          : (err.message || "Failed to create")
      );
    }
  };

  // Pressing Enter submits the form, which unmounts the input and fires its
  // onBlur handler too -- that sent a second identical PATCH every time. The
  // ref is cleared synchronously so the blur call is a no-op.
  const renamingRef = useRef(null);

  const handleRename = async (id) => {
    if (renamingRef.current !== id) return;
    renamingRef.current = null;
    const name = renameValue.trim();
    setRenamingId(null);
    if (!name) return;
    try {
      await apiRequest(`/api/watchlists/${id}`, { method: "PATCH", body: { name } });
      setWatchlists(prev => prev.map(w => w.id === id ? { ...w, name } : w));
    } catch (err) {
      showToast(err.message || "Failed to rename");
    }
  };

  const handleSetDefault = async (id) => {
    setMenuOpenId(null);
    try {
      await apiRequest(`/api/watchlists/${id}`, { method: "PATCH", body: { is_default: true } });
      setWatchlists(prev => prev.map(w => ({ ...w, is_default: w.id === id })));
    } catch (err) {
      showToast(err.message || "Failed to set default");
    }
  };

  const handleDelete = async () => {
    if (!deleteTarget) return;
    const { id } = deleteTarget;
    setDeleteTarget(null);
    try {
      await apiRequest(`/api/watchlists/${id}`, { method: "DELETE" });
      const remaining = watchlists.filter(w => w.id !== id);
      setWatchlists(remaining);
      if (activeWlId === id) {
        setActiveWlId((remaining.find(w => w.is_default) || remaining[0])?.id ?? null);
      }
    } catch (err) {
      showToast(
        err.message?.includes("LAST_WATCHLIST") || err.message?.includes("last")
          ? "Can't delete your only watchlist"
          : (err.message || "Failed to delete")
      );
    }
  };

  const handleRemoveSymbol = async (symbol) => {
    if (!activeWl) return;
    setWatchlists(prev => prev.map(w =>
      w.id === activeWl.id
        ? { ...w, symbols: (w.symbols || []).filter(s => s.symbol !== symbol), count: Math.max(0, (w.count || 0) - 1) }
        : w
    ));
    try {
      await apiRequest(`/api/watchlists/${activeWl.id}/symbols/${symbol}`, { method: "DELETE" });
    } catch (_) {
      loadWatchlists();
    }
  };

  const handleAddSymbol = async (symbol) => {
    if (!activeWl) return;
    setAddStockSymbol("");
    try {
      await apiPost(`/api/watchlists/${activeWl.id}/symbols`, {
        symbol,
        sort_order: activeWl.symbols?.length ?? 0,
      });
      await loadWatchlists();
    } catch (err) {
      if (!err.message?.includes("ALREADY") && !err.message?.includes("409")) {
        showToast(
          err.message?.includes("404") || err.message?.includes("universe")
            ? "Symbol not in F&O universe"
            : (err.message || "Failed to add symbol")
        );
      }
    }
  };

  // Drag-and-drop
  const handleDragStart = (idx) => setDragIdx(idx);
  const handleDragOver = (e, idx) => { e.preventDefault(); setDropIdx(idx); };
  const handleDragEnd = () => { setDragIdx(null); setDropIdx(null); };
  const handleDrop = async (e, toIdx) => {
    e.preventDefault();
    // Reordering a *filtered* view replaced the watchlist's symbols with just
    // the visible subset: hidden rows disappeared from local state until the
    // next poll, and the PATCH carried sort_order for only part of the list.
    if (dragIdx === null || dragIdx === toIdx || !activeWl || searchQuery) {
      setDragIdx(null); setDropIdx(null); return;
    }
    const reordered = [...displaySymbols];
    const [moved] = reordered.splice(dragIdx, 1);
    reordered.splice(toIdx, 0, moved);
    const withOrder = reordered.map((s, i) => ({ ...s, sort_order: i }));
    setWatchlists(prev => prev.map(w =>
      w.id === activeWl.id ? { ...w, symbols: withOrder } : w
    ));
    setDragIdx(null); setDropIdx(null);
    try {
      await apiRequest(`/api/watchlists/${activeWl.id}/reorder`, {
        method: "PATCH",
        body: withOrder.map(s => ({ symbol: s.symbol, sort_order: s.sort_order })),
      });
    } catch (_) {
      loadWatchlists();
    }
  };

  const handleRefresh = () => {
    setIsRefreshing(true);
    loadWatchlists();
    fetchStocks();
    setTimeout(() => setIsRefreshing(false), 700);
  };

  return (
    <div className="flex h-screen w-full bg-background text-foreground transition-colors duration-200 overflow-hidden font-sans">
      <Sidebar
        currentPage="watchlist"
        activeSidebarTab="Watchlist"
        setActiveSidebarTab={() => { }}
        isCollapsed={isCollapsed}
        setIsCollapsed={setIsCollapsed}
      />

      <main className="flex-1 flex flex-col min-w-0 bg-background overflow-y-auto relative">
        <Header
          currentTime={currentTime}
          isCollapsed={isCollapsed}
          setIsCollapsed={setIsCollapsed}
          title="Stock Watchlist"
          subtitle="Multi-list portfolio tracking"
          showTimeframe={false}
          indicatorText="★"
          showNotifications={true}
          onRefresh={handleRefresh}
          isRefreshing={isRefreshing}
        />

        {/* Toast */}
        {toast && (
          <div className="fixed top-4 right-4 z-[500] px-4 py-3 rounded-xl shadow-xl text-xs font-bold bg-rose-600 text-white animate-in slide-in-from-right-4 duration-200">
            {toast.msg}
          </div>
        )}

        <div className="flex flex-col p-4 xl:p-5 gap-4">

          {/* ===== WATCHLIST TOP BAR (TABS & ACTIONS) ===== */}
          <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 select-none pb-1.5 flex-shrink-0">
            {/* Left: Watchlist Circular Tabs */}
            <div className="flex items-end gap-5 flex-wrap">
              {watchlists.map((wl, idx) => {
                const isActive = wl.id === activeWl?.id;
                const isRenaming = renamingId === wl.id;
                return (
                  <div key={wl.id} className="flex flex-col items-center gap-1.5 group relative" data-wl-menu>
                    {/* Circular Tab button */}
                    <div className="relative">
                      <button
                        onClick={() => { setActiveWlId(wl.id); setMenuOpenId(null); }}
                        aria-current={isActive ? "true" : undefined}
                        title={wl.name}
                        className={cn(
                          "w-11 h-11 rounded-full flex items-center justify-center font-black text-xs border transition-all cursor-pointer shadow-xs",
                          isActive
                            ? "bg-primary/10 border-primary text-primary dark:bg-primary/20"
                            : "bg-card text-muted-foreground border-border hover:text-foreground hover:bg-secondary/40"
                        )}
                      >
                        W{idx + 1}
                      </button>

                      {/* ⋮ menu trigger. This was a <span onClick> nested inside
                          the tab <button>: interactive elements cannot nest, and
                          it could not be reached or fired from the keyboard. */}
                      <button
                        type="button"
                        aria-label={`Options for ${wl.name}`}
                        aria-haspopup="menu"
                        aria-expanded={menuOpenId === wl.id}
                        onClick={e => { e.stopPropagation(); setMenuOpenId(menuOpenId === wl.id ? null : wl.id); }}
                        className="absolute -top-1 -right-1 w-5 h-5 rounded-full bg-card border border-border shadow-3xs flex items-center justify-center opacity-0 group-hover:opacity-100 focus-visible:opacity-100 transition-opacity text-muted-foreground hover:text-foreground cursor-pointer z-20"
                      >
                        <svg className="w-2.5 h-2.5" fill="currentColor" viewBox="0 0 24 24">
                          <circle cx="12" cy="5" r="1.5" /><circle cx="12" cy="12" r="1.5" /><circle cx="12" cy="19" r="1.5" />
                        </svg>
                      </button>
                    </div>

                    {/* Label below the circle */}
                    <div className="text-[10px] font-black uppercase tracking-wider text-center max-w-[85px] leading-tight h-4">
                      {isRenaming ? (
                        <form onSubmit={(e) => { e.preventDefault(); handleRename(wl.id); }} onClick={e => e.stopPropagation()}>
                          <input
                            autoFocus
                            value={renameValue}
                            onChange={e => setRenameValue(e.target.value)}
                            onBlur={() => handleRename(wl.id)}
                            className="bg-transparent text-center focus:outline-none w-16 border-b border-primary/50 text-[10px] font-black uppercase tracking-wider text-foreground"
                          />
                        </form>
                      ) : (
                        <span className={cn(isActive ? "text-primary font-black" : "text-muted-foreground")}>
                          {wl.name}
                        </span>
                      )}
                    </div>

                    {/* Menu Dropdown */}
                    {menuOpenId === wl.id && (
                      <div className="absolute top-12 left-0 z-50 mt-1 min-w-[140px] bg-card border border-border rounded-xl shadow-xl overflow-hidden">
                        <button
                          onClick={() => { renamingRef.current = wl.id; setRenamingId(wl.id); setRenameValue(wl.name); setMenuOpenId(null); }}
                          className="w-full flex items-center gap-2 px-3 py-2.5 hover:bg-secondary/50 text-xs font-semibold text-foreground cursor-pointer transition-colors text-left"
                        >
                          Rename
                        </button>
                        {!wl.is_default && (
                          <button
                            onClick={() => handleSetDefault(wl.id)}
                            className="w-full flex items-center gap-2 px-3 py-2.5 hover:bg-secondary/50 text-xs font-semibold text-foreground cursor-pointer transition-colors text-left"
                          >
                            Set default
                          </button>
                        )}
                        <button
                          onClick={() => { setDeleteTarget({ id: wl.id, name: wl.name }); setMenuOpenId(null); }}
                          className="w-full flex items-center gap-2 px-3 py-2.5 hover:bg-rose-50 dark:hover:bg-rose-950/20 text-xs font-semibold text-rose-600 cursor-pointer transition-colors text-left border-t border-border"
                        >
                          Delete
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}

              {/* Inline Create Watchlist */}
              {isCreating ? (
                <form
                  onSubmit={handleCreate}
                  className={cn(
                    "relative flex items-center gap-1 bg-card border rounded-xl px-2.5 py-1.5 shadow-xs animate-in zoom-in-95 duration-200 h-11 self-start",
                    createError ? "border-rose-500/60" : "border-primary/45"
                  )}
                >
                  <input
                    autoFocus
                    type="text"
                    placeholder="New list..."
                    value={newName}
                    onChange={e => { setNewName(e.target.value); setCreateError(""); }}
                    className="bg-transparent text-xs font-bold text-foreground focus:outline-none w-24 pl-1 placeholder:text-muted-foreground/60"
                    required
                  />
                  <button type="submit" className="p-1 text-emerald-500 hover:text-emerald-400 cursor-pointer">
                    <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="3"><path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" /></svg>
                  </button>
                  <button type="button" aria-label="Cancel" onClick={() => { setIsCreating(false); setNewName(""); setCreateError(""); }} className="p-1 text-muted-foreground hover:text-foreground cursor-pointer">
                    <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="3"><path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" /></svg>
                  </button>

                  {/* createError was set by handleCreate but never rendered, so a
                      duplicate name just failed silently. */}
                  {createError && (
                    <span role="alert" className="absolute top-full left-0 mt-1 z-30 whitespace-nowrap rounded-md bg-rose-600 px-2 py-1 text-[10px] font-bold text-white shadow-md">
                      {createError}
                    </span>
                  )}
                </form>
              ) : (
                <button
                  onClick={() => setIsCreating(true)}
                  className="w-11 h-11 rounded-full border border-dashed border-border hover:border-primary/50 hover:bg-primary/5 text-muted-foreground hover:text-primary cursor-pointer transition-all flex items-center justify-center shadow-3xs self-start"
                  title="Create New Watchlist"
                >
                  <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2.8"><path strokeLinecap="round" strokeLinejoin="round" d="M12 4v16m8-8H4" /></svg>
                </button>
              )}
            </div>

            {/* Right: Toggle Actions */}
            <div className="flex items-center gap-3 self-end sm:self-auto">
              {/* Grid/List Toggle */}
              <div className="flex bg-secondary/60 p-0.5 rounded-xl border border-border">
                <button
                  type="button"
                  className={cn(
                    "p-1.5 rounded-lg text-muted-foreground hover:text-foreground transition-all cursor-pointer",
                    viewMode === "grid" ? "bg-white dark:bg-slate-900 shadow-3xs text-primary" : ""
                  )}
                  onClick={() => setViewMode("grid")}
                  title="Grid view"
                >
                  <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2.5">
                    <path strokeLinecap="round" strokeLinejoin="round" d="M4 6a2 2 0 012-2h2a2 2 0 012 2v4a2 2 0 01-2 2H6a2 2 0 01-2-2V6zM14 6a2 2 0 012-2h2a2 2 0 012 2v4a2 2 0 01-2 2h-2a2 2 0 01-2-2V6zM4 16a2 2 0 012-2h2a2 2 0 012 2v4a2 2 0 01-2 2H6a2 2 0 01-2-2v-4zM14 16a2 2 0 012-2h2a2 2 0 012 2v4a2 2 0 01-2 2h-2a2 2 0 01-2-2v-4z" />
                  </svg>
                </button>
                <button
                  type="button"
                  className={cn(
                    "p-1.5 rounded-lg text-muted-foreground hover:text-foreground transition-all cursor-pointer",
                    viewMode === "table" ? "bg-white dark:bg-slate-900 shadow-3xs text-primary" : ""
                  )}
                  onClick={() => setViewMode("table")}
                  title="List view"
                >
                  <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2.5">
                    <path strokeLinecap="round" strokeLinejoin="round" d="M4 6h16M4 12h16M4 18h16" />
                  </svg>
                </button>
              </div>

              {/* Timeline show/hide switch */}
              <button
                type="button"
                role="switch"
                aria-checked={showTimeline}
                onClick={() => setShowTimeline(v => !v)}
                title={showTimeline ? "Hide timeline" : "Show timeline"}
                className="flex items-center gap-2 bg-card border border-border rounded-xl px-3 py-1.5 shadow-3xs cursor-pointer transition-colors hover:border-primary/40"
              >
                <span className={cn("text-[10px] font-black uppercase tracking-wider", showTimeline ? "text-primary" : "text-muted-foreground")}>
                  Timeline
                </span>
                <span className={cn(
                  "relative w-8 h-4.5 rounded-full transition-colors",
                  showTimeline ? "bg-primary" : "bg-secondary border border-border"
                )}>
                  <span className={cn(
                    "absolute top-0.5 left-0.5 w-3.5 h-3.5 rounded-full bg-white shadow-3xs transition-transform",
                    showTimeline && "translate-x-3.5"
                  )} />
                </span>
              </button>

              {/* Add stock static dropdown + Add button */}
              <div className="flex items-center gap-2">
                <StockPicker
                  stocks={addableStocks}
                  value={addStockSymbol}
                  onChange={setAddStockSymbol}
                  loading={isStocksLoading}
                />
                <button
                  type="button"
                  onClick={() => addStockSymbol && handleAddSymbol(addStockSymbol)}
                  disabled={!addStockSymbol}
                  className={cn(
                    "flex items-center gap-1.5 text-xs font-black uppercase tracking-wider px-4.5 py-2.5 rounded-full transition-all cursor-pointer",
                    addStockSymbol
                      ? "bg-primary hover:opacity-95 text-primary-foreground shadow-sm shadow-primary/20 hover:scale-[1.02] active:scale-[0.98]"
                      : "bg-secondary text-muted-foreground/60 cursor-not-allowed"
                  )}
                >
                  <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="3">
                    <path strokeLinecap="round" strokeLinejoin="round" d="M12 4v16m8-8H4" />
                  </svg>
                  Add
                </button>
                {!isStocksLoading && addableStocks.length === 0 && (
                  <span className="text-[10px] font-bold text-muted-foreground/70">No stocks available</span>
                )}
              </div>
            </div>
          </div>

          {/* ===== MAIN SYMBOLS DATA PANEL ===== */}
          <div className="bg-card border border-border rounded-2xl shadow-sm flex flex-col">

            {/* Table top bar */}
            <div className="p-4 border-b border-border/70 flex items-center justify-between gap-3 bg-secondary/10 flex-shrink-0">
              <div className="flex items-center gap-2">
                <span className="text-[11px] font-black uppercase text-muted-foreground tracking-wider">
                  {activeWl?.name || "Watchlist"}
                </span>
                <span
                  title={marketOpen ? "NSE is open — prices refresh automatically" : "NSE is closed — showing the last traded prices"}
                  className={cn(
                    "inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full border text-[8.5px] font-black tracking-wider uppercase",
                    marketOpen
                      ? "bg-emerald-500/10 border-emerald-500/25 text-emerald-600 dark:text-emerald-400"
                      : "bg-secondary border-border text-muted-foreground"
                  )}
                >
                  <span className={cn("h-1.5 w-1.5 rounded-full", marketOpen ? "bg-emerald-500 animate-ping" : "bg-muted-foreground/50")} />
                  {marketOpen ? "Live" : "Closed"}
                </span>
              </div>

              {/* Filter */}
              <div className="relative">
                <svg className="absolute left-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-muted-foreground/70" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2.5"><path strokeLinecap="round" strokeLinejoin="round" d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" /></svg>
                <input
                  type="text"
                  placeholder="Filter rows..."
                  value={searchQuery}
                  onChange={e => setSearchQuery(e.target.value)}
                  className="bg-secondary/35 border border-border/80 rounded-xl pl-7.5 pr-3 py-1.5 text-xs font-semibold text-foreground placeholder-muted-foreground/60 focus:outline-none focus:border-primary/50 focus:ring-2 focus:ring-primary/10 w-36 transition-all"
                />
              </div>
            </div>

            {/* Symbols grid or table display */}
            <div>
              {loading ? (
                <div className="flex items-center justify-center h-32 text-muted-foreground text-xs font-bold">
                  <div className="animate-spin rounded-full h-5 w-5 border-t-2 border-primary mr-2" />
                  Loading...
                </div>
              ) : displaySymbols.length === 0 ? (
                <div className="flex flex-col items-center justify-center h-48 gap-3 px-6 text-center">
                  <svg className="w-10 h-10 text-muted-foreground/25" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="1.2">
                    <path strokeLinecap="round" strokeLinejoin="round" d="M12 2l3.09 6.26L22 9.27l-5 4.87 1.18 6.88L12 17.77l-6.18 3.25L7 14.14 2 9.27l6.91-1.01L12 2z" />
                  </svg>
                  <p className="text-sm font-bold text-muted-foreground">
                    {searchQuery ? "No stocks match your filter." : "Pick a stock from the dropdown above, then hit Add."}
                  </p>
                </div>
              ) : viewMode === "grid" ? (
                /* ==================== GRID VIEW ==================== */
                <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-4 p-4">
                  {displaySymbols.map((s) => {
                    const hasChg = s.pct_change != null;
                    const up = hasChg && s.pct_change >= 0;
                    const chgVal = absChange(s.last_price, s.pct_change);
                    return (
                      <div
                        key={s.symbol}
                        className="bg-card border border-border rounded-2xl p-4 shadow-3xs hover:shadow-2xs transition-all relative group flex flex-col justify-between min-h-[145px]"
                      >
                        {/* Top: Logo, Ticker & Remove Option */}
                        <div className="flex items-start justify-between gap-3">
                          <div className="flex items-center gap-3">
                            <StockLogo symbol={s.symbol} size="lg" />
                            <div className="flex flex-col">
                              <span className="text-sm font-black text-foreground">{s.symbol}</span>
                              <span className="text-[10px] text-muted-foreground font-semibold">NSE • EQ</span>
                            </div>
                          </div>

                          <div className="flex items-center gap-2 shrink-0">
                            {/* Sector already ships in GET /api/watchlists; the
                                badge component existed but was never rendered. */}
                            <SectorBadge sector={s.sector} />
                            <button
                              onClick={() => handleRemoveSymbol(s.symbol)}
                              aria-label={`Remove ${s.symbol} from this watchlist`}
                              className="p-1 rounded bg-secondary/60 text-muted-foreground hover:text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-950/20 transition-all cursor-pointer opacity-0 group-hover:opacity-100 focus-visible:opacity-100"
                              title={`Remove ${s.symbol}`}
                            >
                              <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="3">
                                <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
                              </svg>
                            </button>
                          </div>
                        </div>

                        {/* Middle: Price & Change */}
                        <div className="mt-4 flex items-baseline justify-between">
                          <span className="text-lg font-black font-mono text-foreground">
                            {s.last_price ? `₹${inr(s.last_price)}` : "—"}
                          </span>
                          <span className={cn("text-xs font-black font-mono", chgTone(hasChg, up))}>
                            {chgVal == null
                              ? "—"
                              : `${up ? "+" : ""}${chgVal.toFixed(2)} (${up ? "+" : ""}${s.pct_change.toFixed(2)}%)`}
                          </span>
                        </div>

                        {/* Bottom: TFs bar indicators */}
                        {showTimeline && (
                          <div className="mt-4 pt-3 border-t border-border/40 grid grid-cols-5 gap-1.5 text-center">
                            {SP_TFS.map(tf => (
                              <div key={tf} className="flex flex-col items-center gap-1">
                                <span className="text-[8px] font-black text-muted-foreground/80 font-mono uppercase">{tf}</span>
                                <SpBadge value={getSpVal(s, tf)} />
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              ) : (
                /* ==================== LIST / TABLE VIEW ==================== */
                /* The card never scrolled, so on narrow screens the SP columns
                   ran outside its rounded border and the sticky <thead> had no
                   scroll container of its own to stick to. */
                <div className="overflow-auto max-h-[calc(100vh-16rem)] rounded-b-2xl">
                <table className={cn("w-full text-left border-collapse", showTimeline ? "min-w-[880px]" : "min-w-[560px]")}>
                  <thead className="bg-secondary/20 border-b border-border sticky top-0 z-10">
                    <tr className="text-[10px] font-black uppercase tracking-wider text-muted-foreground">
                      <th className="px-4 py-3 w-9" />
                      {/* The ▲▼ glyphs that used to sit here were decorative:
                          the headers carried cursor-pointer but no handler, so
                          clicking them did nothing. */}
                      <th className="px-4 py-3 whitespace-nowrap">Symbol</th>
                      <th className="px-4 py-3 w-[190px] whitespace-nowrap">Sector</th>
                      <th className="px-4 py-3 w-[150px] text-right whitespace-nowrap">LTP</th>
                      {showTimeline && SP_TFS.map(tf => <th key={tf} className="px-3 py-3 w-[74px] text-center">{tf}</th>)}
                      <th className="px-4 py-3 w-12" />
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border/40">
                    {displaySymbols.map((s, idx) => {
                      const hasChg = s.pct_change != null;
                      const up = hasChg && s.pct_change >= 0;
                      const isDragOver = dropIdx === idx && dragIdx !== null && dragIdx !== idx;
                      const chgVal = absChange(s.last_price, s.pct_change);

                      return (
                        <tr
                          key={s.symbol}
                          draggable={canDrag && !searchQuery}
                          onDragStart={() => handleDragStart(idx)}
                          onDragOver={(e) => handleDragOver(e, idx)}
                          onDragEnd={() => { setCanDrag(false); handleDragEnd(); }}
                          onDrop={(e) => handleDrop(e, idx)}
                          className={cn(
                            "group hover:bg-secondary/20 transition-colors",
                            dragIdx === idx && "opacity-40",
                            isDragOver && "border-t-2 border-t-primary"
                          )}
                        >
                          {/* Drag handle */}
                          <td className="px-4 py-3.5 text-center w-8">
                            <span
                              onMouseDown={() => setCanDrag(true)}
                              onMouseUp={() => setCanDrag(false)}
                              title={searchQuery ? "Clear the filter to reorder rows" : "Drag to reorder"}
                              className={cn(
                                "inline-block select-none text-sm text-muted-foreground/30 group-hover:text-muted-foreground/60",
                                searchQuery ? "cursor-not-allowed opacity-40" : "cursor-grab active:cursor-grabbing"
                              )}
                            >
                              ⠿
                            </span>
                          </td>

                          {/* Symbol */}
                          <td className="px-4 py-3.5">
                            <div className="flex items-center gap-3">
                              <StockLogo symbol={s.symbol} size="lg" />
                              <div className="flex flex-col">
                                <span className="text-sm font-extrabold text-foreground leading-tight">{s.symbol}</span>
                                <span className="text-[10px] text-muted-foreground font-semibold">NSE • EQ</span>
                              </div>
                            </div>
                          </td>

                          {/* Sector — already returned by GET /api/watchlists */}
                          <td className="px-4 py-3.5">
                            <SectorBadge sector={s.sector} />
                          </td>

                          {/* Combined LTP (Price & Change Underneath) */}
                          <td className="px-4 py-3.5 text-right">
                            <div className="flex flex-col items-end">
                              <span className="text-sm font-extrabold font-mono text-foreground leading-tight">
                                {s.last_price ? `₹${inr(s.last_price)}` : "—"}
                              </span>
                              <span className={cn("text-[10px] font-black font-mono mt-0.5", chgTone(hasChg, up))}>
                                {chgVal == null
                                  ? "—"
                                  : `${up ? "+" : ""}${chgVal.toFixed(2)} (${up ? "+" : ""}${s.pct_change.toFixed(2)}%)`}
                              </span>
                            </div>
                          </td>

                          {/* SP signal bars */}
                          {showTimeline && SP_TFS.map(tf => (
                            <td key={tf} className="px-2.5 py-3.5 text-center">
                              <div className="flex justify-center">
                                <SpBadge value={getSpVal(s, tf)} />
                              </div>
                            </td>
                          ))}

                          {/* Remove option */}
                          <td className="px-4 py-3.5 text-center w-10">
                            <button
                              onClick={() => handleRemoveSymbol(s.symbol)}
                              title={`Remove ${s.symbol}`}
                              aria-label={`Remove ${s.symbol} from this watchlist`}
                              className="p-1 rounded text-transparent group-hover:text-muted-foreground focus-visible:text-muted-foreground hover:!text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-950/20 transition-all cursor-pointer"
                            >
                              <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="3"><path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" /></svg>
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Delete confirm modal */}
        {deleteTarget && (
          <div className="fixed inset-0 bg-black/60 backdrop-blur-xs flex items-center justify-center z-[999] p-4 animate-in fade-in duration-200">
            <div className="bg-card border border-border rounded-2xl max-w-sm w-full p-6 shadow-xl space-y-4 text-center animate-in zoom-in-95 duration-200">
              <div className="w-12 h-12 rounded-full bg-rose-50 dark:bg-rose-950/20 text-rose-600 flex items-center justify-center mx-auto">

                <svg className="w-6 h-6" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2.5"><path strokeLinecap="round" strokeLinejoin="round" d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" /></svg>
              </div>
              <div className="space-y-1.5 select-none">
                <h3 className="text-sm font-black uppercase text-foreground">Delete Watchlist</h3>
                <p className="text-xs text-muted-foreground font-medium">
                  Delete <span className="font-extrabold text-foreground">&quot;{deleteTarget.name}&quot;</span>? This cannot be undone.
                </p>
              </div>
              <div className="flex items-center justify-center gap-3 pt-2">
                <button onClick={() => setDeleteTarget(null)} className="px-4 py-2 bg-secondary text-foreground border border-border rounded-xl cursor-pointer text-[10.5px] font-black uppercase tracking-wider transition-colors">Cancel</button>
                <button onClick={handleDelete} className="px-4 py-2 bg-rose-600 hover:bg-rose-500 text-white rounded-xl cursor-pointer text-[10.5px] font-black uppercase tracking-wider transition-colors">Delete</button>
              </div>
            </div>
          </div>
        )}
      </main>
    </div>
  );
}
