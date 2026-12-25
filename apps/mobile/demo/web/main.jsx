import { createRoot } from "react-dom/client";
import TradePulsar from "../../../web/src/components/desk/TradePulsar.jsx";

createRoot(document.getElementById("r")).render(<TradePulsar />);

// The phone's back button (MainActivity): closes what is open, then goes to the first page. False = nothing left to close.
const press = (selector) => {
  const el = document.querySelector(selector);
  if (el) el.click();
  return !!el;
};
window.tpBack = () => press('.tp-modal > header button[aria-label="Close"]')
  || press(".tp-shell.menu .tp-scrim")
  || [...document.querySelectorAll('button.back[aria-label="Back to list"]')].some((b) => b.offsetParent && (b.click(), true))
  || press('.tp-bottom-nav button:first-child:not([aria-current="page"])');
