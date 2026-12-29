import { useEffect, useRef } from "react";
import { WatchlistDashboard } from "@/components/pages/WatchlistDashboard";
import { useWatchlistStore } from "@/store/useWatchlistStore";
import { modern } from "./modern.jsx";

/* "Watchlist" of the Trade Pulsar website, its own files. The lists are kept on the server, so they are the same here and there.
   There a row is moved with the mouse, by its handle. A finger can't do that, so here its moves are passed on as the mouse's. */
function Page() {
  const box = useRef(null);
  const none = useWatchlistStore((s) => !s.watchlists.length); // the server always has at least one list: without any, they have not come
  useEffect(() => {
    let from = null;  // the row that is being moved
    let over = null;  // the row under the finger
    let at = null;    // where the finger is
    let timer = null;
    const tell = (el, type) => el.dispatchEvent(new (type.startsWith("mouse") ? MouseEvent : DragEvent)(type, { bubbles: true, cancelable: true }));
    const step = () => {
      if (!from.draggable) return; // the list is filtered
      const list = from.closest(".overflow-auto");
      const { top, bottom } = list.getBoundingClientRect();
      if (at.y > Math.min(bottom, window.innerHeight - 70) - 40) list.scrollTop += 9; // at the edge the list moves on
      else if (at.y < top + 75) list.scrollTop -= 9;
      const row = document.elementFromPoint(at.x, at.y)?.closest("tr[draggable]");
      if (!row || row === over || (!over && row === from)) return;
      if (!over) tell(from, "dragstart");
      over = row;
      tell(row, "dragover");
    };
    const start = (e) => {
      const cell = e.target.closest("tr[draggable] td:first-child");
      if (!cell || from || e.touches.length > 1) return;
      tell(cell.firstElementChild, "mousedown");
      from = cell.parentElement;
      over = null;
    };
    const move = (e) => {
      if (!from) return;
      e.preventDefault();
      at = { x: e.touches[0].clientX, y: e.touches[0].clientY };
      timer ??= setInterval(step, 30);
    };
    const end = (e) => {
      if (!from) return;
      clearInterval(timer);
      timer = null;
      if (over && e.type === "touchend") tell(over, "drop");
      tell(from, "dragend");
      from = null;
    };
    const menu = (e) => { // the options of a list open to the right of it: near the edge of the screen they need to move
      const list = e.target.closest('[aria-haspopup="menu"]')?.closest("[data-wl-menu]");
      if (list) list.style.setProperty("--shift", `${Math.min(0, window.innerWidth - 156 - list.getBoundingClientRect().left)}px`);
    };
    const el = box.current;
    el.addEventListener("touchstart", start, { passive: true });
    el.addEventListener("touchmove", move, { passive: false });
    el.addEventListener("touchend", end);
    el.addEventListener("touchcancel", end);
    el.addEventListener("click", menu, true);
    return () => clearInterval(timer); // the box is gone, and with it what it listened to
  }, []);
  return (
    <div className={none ? "site-watch none" : "site-watch"} ref={box}>
      <WatchlistDashboard />
      {none && <p className="site-note warn">Your watchlists could not be loaded. Check your internet, then press the refresh button above.</p>}
    </div>
  );
}

export default modern("color-mix(in oklch, red, blue)", Page);
