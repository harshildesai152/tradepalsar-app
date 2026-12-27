/* /api/sector-flux -> the page's props.
   data   [{ name, series, advancing, declining }]   % vs previous close per 5-minute slot
   stocks (sector, slot) => [{ symbol, name, change, ltp, volume, volumeRatio, spark }]
   volumeRatio = volume so far / the volume normal for that time of day, worked out by the backend */
export function toPageData(res) {
  if (!res || !Array.isArray(res.sectors)) return { data: null, stocks: null };
  const data = res.sectors.map((s) => ({
    name: s.name,
    series: s.series,
    advancing: s.advancing,
    declining: s.declining,
  }));
  const bySector = res.stocks || {};
  const stocks = (name, slot) =>
    (bySector[name] || [])
      .filter((st) => st.change[slot] != null)
      .map((st) => {
        const spark = [];
        for (let j = 0; j <= slot; j++) {
          if ((j % 3 === 0 || j === slot) && st.change[j] != null) spark.push(st.change[j]);
        }
        return {
          symbol: st.symbol,
          name: st.name || undefined,
          change: st.change[slot],
          ltp: st.ltp[slot],
          volume: st.volume[slot],
          volumeRatio: st.volume_ratio?.[slot] ?? undefined,
          spark,
        };
      });
  return { data, stocks };
}

/* Put the live point (/api/sector-flux/live: every stock and sector right now, computed by the backend) on the
   day's history. Returns the same object when there is nothing to change.
   A live point for a newer slot opens that slot: the history only has it once the slot's first minute has
   closed, and without this the page fell back to older prices for a minute or more, every five minutes.
   Until then the slots in between, and the volumes, repeat their last reading, as the backend does.
   A live point older than the history is ignored. */
export function withLive(res, live) {
  if (!res || !live || !live.live || live.trade_date !== res.trade_date) return res;
  const last = res.latest_slot, n = live.slot;
  if (last == null || last < 0 || n < last) return res;
  let changed = n > last || live.phase !== res.phase;
  const grow = (arr) => (n > last ? [...arr, ...Array(n - last).fill(arr[last])] : arr.slice());
  const put = (arr, v) => { const a = grow(arr); a[n] = v; return a; };
  const sectors = (res.sectors || []).map((s) => {
    const l = live.sectors?.[s.name];
    if (n === last && (!l || (s.series[n] === l.change && s.advancing[n] === l.advancing && s.declining[n] === l.declining))) return s;
    changed = true;
    return {
      ...s,
      series: put(s.series, l ? l.change : s.series[last]),
      advancing: put(s.advancing, l ? l.advancing : s.advancing[last]),
      declining: put(s.declining, l ? l.declining : s.declining[last]),
    };
  });
  const stocks = {};
  Object.entries(res.stocks || {}).forEach(([sec, list]) => {
    stocks[sec] = list.map((st) => {
      const l = live.stocks?.[st.symbol];
      if (n === last && (!l || (st.ltp[n] === l.ltp && st.change[n] === l.change))) return st;
      changed = true;
      return {
        ...st,
        ltp: put(st.ltp, l ? l.ltp : st.ltp[last]),
        change: put(st.change, l ? l.change : st.change[last]),
        volume: grow(st.volume),
        ...(st.volume_ratio ? { volume_ratio: grow(st.volume_ratio) } : {}),
      };
    });
  });
  return changed ? { ...res, sectors, stocks, latest_slot: n, phase: live.phase, market_closed: live.phase === "closed" } : res;
}
