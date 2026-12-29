// Shared sector metadata + sector aggregation helpers.
// Used by SectorScope and SP-Structure dashboards (previously duplicated inline).

// Maps API sector names to icon/colour metadata
export const SECTOR_META = {
  "IT": { id: "it", icon: "monitor", color: "emerald" },
  "PHARMA": { id: "pharma", icon: "briefcase", color: "blue" },
  "BANKING": { id: "banking", icon: "bank", color: "emerald" },
  "BANK": { id: "banking", icon: "bank", color: "emerald" },
  "POWER": { id: "power", icon: "lightning", color: "orange" },
  "AUTO": { id: "auto", icon: "car", color: "purple" },
  "FMCG": { id: "fmcg", icon: "cart", color: "amber" },
  "METAL": { id: "metal", icon: "building", color: "red" },
  "OIL & GAS": { id: "oilgas", icon: "drop", color: "red" },
  "ENERGY": { id: "energy", icon: "drop", color: "red" },
};

export const LOGO_COLORS = ["bg-blue-600", "bg-indigo-600", "bg-emerald-600", "bg-red-600", "bg-amber-600", "bg-teal-600", "bg-purple-600", "bg-sky-600"];

export const getLogoBg = (sym) =>
  LOGO_COLORS[sym.split("").reduce((s, c) => s + c.charCodeAt(0), 0) % LOGO_COLORS.length];

// Aggregates the flat /api/stocks array into a per-sector map with counts,
// average % change, and per-stock rows. Also preserves top-level metadata
// (active_timeframe, sp_finalized, updated_at, count) from the API response.
export function buildSectorsFromStocks(stocks, meta = {}) {
  const map = {};
  stocks.forEach((stock) => {
    const sectorName = (stock.sector || "OTHER").toUpperCase();
    const sectorMeta = SECTOR_META[sectorName] || { id: sectorName.toLowerCase().replace(/\s+/g, ""), icon: "chart", color: "slate" };
    const key = sectorMeta.id;
    if (!map[key]) {
      map[key] = {
        id: sectorMeta.id, name: sectorName,
        pct: 0, up: 0, down: 0,
        icon: sectorMeta.icon, color: sectorMeta.color,
        stocks: []
      };
    }
    map[key].stocks.push({
      rank: stock.sector_rank || map[key].stocks.length + 1,
      symbol: stock.symbol,
      name: stock.name,
      // The newest trade and its change against the previous close; null = unknown, shown as a dash.
      // (undefined only while a backend from before Dec 2026 answers, i.e. during a deploy.)
      ltp: stock.live_price !== undefined ? stock.live_price : stock.last_price,
      chg: stock.day_change_pct !== undefined ? stock.day_change_pct : stock.pct_change,
      sp: stock.sp,
      category: stock.category,
      bias: stock.bias,
      breakout_time: stock.breakout_time,
      breakdown_time: stock.breakdown_time,
      // 1H SP Breakout Panel (computed by the backend from the breakout_event row)
      one_hour_high: stock.one_hour_high ?? null,
      one_hour_low: stock.one_hour_low ?? null,
      one_hour_range_pct: stock.one_hour_range_pct ?? null,
      // 1H SP in the direction of the break (LONG for a breakout, SHORT for a breakdown)
      one_hour_sp: stock.one_hour_sp !== undefined ? stock.one_hour_sp : stock.sp?.["1H"] ?? null,
      sp_panel_eligible: stock.sp_panel_eligible === true,
      initials: stock.symbol.slice(0, 2).toUpperCase(),
      logoBg: getLogoBg(stock.symbol)
    });
    if (stock.pct_change > 0) map[key].up++;
    else if (stock.pct_change < 0) map[key].down++;
  });
  Object.values(map).forEach((sec) => {
    if (sec.stocks.length) {
      sec.pct = parseFloat((sec.stocks.reduce((s, st) => s + (st.chg || 0), 0) / sec.stocks.length).toFixed(2));
      sec.stocks.sort((a, b) => a.rank - b.rank);
    }
  });
  // Attach metadata to the returned object for downstream consumers
  return Object.assign(map, {
    active_timeframe: meta.active_timeframe,
    sp_finalized: meta.sp_finalized,
    updated_at: meta.updated_at,
    count: meta.count,
    board: meta.board ?? null,
  });
}

// The chip beside the board's title. It never says "Live" when the newest price is old.
export function boardState(board, { reachable, now }) {
  if (!reachable) return { tone: "warn", label: "Reconnecting" };
  if (!board) return { tone: "idle", label: "Loading" };
  if (board.phase === "closed") return { tone: "idle", label: "Market closed" };
  if (board.phase === "pre") return { tone: "idle", label: "Pre-open" };
  if (board.phase === "auction") return { tone: "idle", label: "Closing auction" };
  if (board.delay_s == null) return { tone: "warn", label: "No live prices" };
  const behind = board.delay_s + Math.max(0, now - board.receivedAt) / 1000;
  if (behind > 60) return { tone: "warn", label: `Delayed ${Math.round(behind / 60)} min` };
  return { tone: "live", label: "Live" };
}

// Put a small price frame ({ as_of, prices: { SYMBOL: [price, day %] } }, pushed every few
// seconds) on the last full payload. The newer message wins, also for the status chip.
export function withBoardPrices(sectors, frame) {
  const board = sectors.board;
  if (!board || !frame?.prices || frame.receivedAt <= board.receivedAt) return sectors;
  const out = {
    ...sectors,
    board: { ...board, as_of: frame.as_of, delay_s: frame.delay_s, phase: frame.phase, receivedAt: frame.receivedAt },
  };
  Object.entries(sectors).forEach(([key, sec]) => {
    if (!Array.isArray(sec?.stocks) || !sec.stocks.some((s) => frame.prices[s.symbol])) return;
    out[key] = {
      ...sec,
      stocks: sec.stocks.map((s) => {
        const p = frame.prices[s.symbol];
        return p ? { ...s, ltp: p[0], chg: p[1] } : s;
      }),
    };
  });
  return out;
}
