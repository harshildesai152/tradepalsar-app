import { NewsSectionDashboard } from "@/components/NewsSectionDashboard";
import { modern } from "./modern.jsx";

/* "News" of the Trade Pulsar website: the news of the market and the calendars, the website's own files. The frame is the one that
   its pages/ConsolidationZoneScannerDashboard.js has around them. */
export default modern("color-mix(in oklch, red, blue)", () => <div className="site-news bg-background p-4 font-sans text-foreground xl:p-5"><NewsSectionDashboard /></div>);
