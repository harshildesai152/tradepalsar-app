import { useCallback, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import TradePulsar from "../../../web/src/components/desk/TradePulsar.jsx";
import { onEnd, restore, signOut } from "./api.js";
import Login, { Logo, useSlow } from "./Login.jsx";
import Journal from "./site/Journal.jsx";
import News from "./site/News.jsx";
import SectorScope from "./site/SectorScope.jsx";
import Watchlist from "./site/Watchlist.jsx";

const PAGES = { SectorScope, Watchlist, Journal, News }; // pages of the Trade Pulsar website, with its real data

// Nothing of the app is shown until the server has said who this is.
function App() {
  const [user, setUser] = useState(undefined); // undefined: not known yet, null: signed out
  const [error, setError] = useState("");
  const slow = useSlow(user === undefined && !error);
  const check = useCallback(() => {
    setError("");
    restore().then(setUser, (e) => setError(e.message));
  }, []);
  useEffect(() => {
    const stop = onEnd(() => setUser(null));
    check();
    return stop;
  }, [check]);

  if (user) return <TradePulsar key={user.id} pages={PAGES} onSignOut={signOut} />; // its own screens still show demo data; see README
  if (user === null) return <Login onDone={setUser} />;
  return (
    <main className="gate">
      <div className="wait" aria-live="polite">
        <Logo />
        <p>{error || (slow ? "The server is waking up. This can take about a minute." : "Opening Trade Pulsar")}</p>
        {error && <button className="go" onClick={check}>Try again</button>}
        {error && <button className="plain" onClick={signOut}>Sign in again</button>}
      </div>
    </main>
  );
}

createRoot(document.getElementById("r")).render(<App />);

// The phone's back button (MainActivity): closes what is open, then goes to the first page. False = nothing left to close.
const press = (selector) => {
  const el = document.querySelector(selector);
  if (el) el.click();
  return !!el;
};
// On the Watchlist and in the Journal: the last one opened is the last in the page. A list closes by a tap beside it, a dialog by its Close or Cancel.
const closeSite = () => {
  const open = [...document.querySelectorAll('.site-watch .fixed.inset-0, .tjr [style*="position: fixed"], .site-watch [aria-haspopup][aria-expanded="true"], .site-watch button[aria-label="Cancel"]')].pop();
  if (open?.matches('[aria-expanded], [aria-label="Cancel"]')) open.click();
  else if (open) (open.querySelector('button[aria-label="Close"], .bg-secondary') || open).click();
  return !!open;
};
window.tpBack = () => press('.tp-modal > header button[aria-label="Close"]')
  || press(".tp-shell.menu .tp-scrim")
  || press('.tp-picker .cur[aria-expanded="true"]')
  || press('.sx .veil button[aria-label="Close"]')
  || closeSite()
  || [...document.querySelectorAll('button.back[aria-label="Back to list"]')].some((b) => b.offsetParent && (b.click(), true))
  || press('.tp-bottom-nav button:first-child:not([aria-current="page"])');
