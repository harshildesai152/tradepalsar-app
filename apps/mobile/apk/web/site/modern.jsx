/* The website's pages need a browser part of Android from the last years. An older one would show a page without its colours, so
   it gets this message instead. `test` says what the page's styles need. */
export const modern = (test, Page) => function Modern() {
  if (typeof CSS !== "undefined" && CSS.supports("color", test)) return <Page />;
  return <p className="site-note warn">This page needs a newer &quot;Android System WebView&quot;. Update it and &quot;Google Chrome&quot; in the Play Store, then open the app again. Android 7 can&apos;t show this page.</p>;
};
