/* The website's bar on top of a page: the page's name, the clock, notifications, "refresh". The app shows the name and has its own bell, so
   only "refresh" is left, next to the bell. */
export const Header = ({ onRefresh, isRefreshing }) => onRefresh && (
  <button className="site-refresh" type="button" aria-label="Refresh" data-busy={isRefreshing || undefined} onClick={onRefresh}>
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8M21 3v5h-5M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16M8 16H3v5" /></svg>
  </button>
);
