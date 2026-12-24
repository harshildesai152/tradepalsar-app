"use client";

import { Copy, Download } from "lucide-react";
import { Button } from "@/components/ui";
import { useToast } from "@/components/ui/toast";

export const codesText = (codes) => `Trade Pulsar recovery codes\nEach code works once, in place of the 6-digit code.\n\n${codes.join("\n")}\n`;

export function saveText(name, text) {
  const link = document.createElement("a");
  link.href = URL.createObjectURL(new Blob([text], { type: "text/plain" }));
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}

export default function RecoveryCodes({ codes }) {
  const toast = useToast();
  const copy = async () => {
    try { await navigator.clipboard.writeText(codesText(codes)); toast("Copied"); } catch { toast("Could not copy. Download the file instead.", "error"); }
  };
  return (
    <>
      <ul className="num grid grid-cols-2 gap-2 rounded-md border border-line bg-surface p-4 text-center text-[15px] text-ink">{codes.map((c) => <li key={c}>{c}</li>)}</ul>
      <div className="mt-3 flex gap-2">
        <Button variant="secondary" className="flex-1" icon={Copy} onClick={copy}>Copy</Button>
        <Button variant="secondary" className="flex-1" icon={Download} onClick={() => saveText("trade-pulsar-recovery-codes.txt", codesText(codes))}>Download</Button>
      </div>
    </>
  );
}
