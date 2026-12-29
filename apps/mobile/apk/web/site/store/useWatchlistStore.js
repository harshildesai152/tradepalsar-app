import { create } from "zustand";
import { apiGet } from "@/lib/api";

export const useWatchlistStore = create((set, get) => ({
  watchlists: [],
  loaded: false,

  load: async () => {
    try {
      const data = await apiGet("/api/watchlists");
      if (Array.isArray(data)) set({ watchlists: data, loaded: true });
    } catch (_) {}
  },

  setWatchlists: (watchlists) => set({ watchlists }),

  // True if symbol is in ANY watchlist
  isInAny: (symbol) =>
    get().watchlists.some(wl => wl.symbols?.some(s => s.symbol === symbol)),

  // Optimistically apply a star toggle
  applyToggle: (symbol, watchlistId, addIt) =>
    set(state => ({
      watchlists: state.watchlists.map(wl => {
        if (wl.id !== watchlistId) return wl;
        const syms = wl.symbols || [];
        if (addIt) {
          if (syms.some(s => s.symbol === symbol)) return wl;
          return {
            ...wl,
            symbols: [...syms, { symbol, sort_order: syms.length, added_at: new Date().toISOString() }],
            count: (wl.count || 0) + 1,
          };
        }
        return {
          ...wl,
          symbols: syms.filter(s => s.symbol !== symbol),
          count: Math.max(0, (wl.count || 0) - 1),
        };
      }),
    })),
}));
