import { useEffect } from "react";
import JournalDashboard from "@/components/pages/JournalDashboard";
import { useApp } from "../../../../web/src/components/desk/TradePulsar.jsx";
import { modern } from "./modern.jsx";

/* "Trade Journal" of the Trade Pulsar website, its own files. It is kept on the server, so the journal is the same here and there.
   "Backup" and the CSV files are links to a file that the page has made. A WebView can't save such a file, the app can: see MainActivity. */
function Page() {
  const { toast } = useApp();
  useEffect(() => {
    const save = (e) => {
      const link = e.target.closest?.("a[download]");
      if (!link || !window.tpFiles) return; // in an ordinary browser the link works by itself
      e.preventDefault();
      fetch(link.href).then((r) => r.blob()).then((file) => new Promise((done, fail) => {
        const reader = new FileReader();
        reader.onload = () => done(reader.result);
        reader.onerror = fail;
        reader.readAsDataURL(file);
      })).then((data) => window.tpFiles.save(link.download, data.slice(data.indexOf(",") + 1)))
        .catch(() => toast("The file could not be saved.", "bad"));
    };
    document.addEventListener("click", save);
    return () => document.removeEventListener("click", save);
  }, [toast]);
  return <JournalDashboard />;
}

export default modern("color-mix(in srgb, red, blue)", Page);
