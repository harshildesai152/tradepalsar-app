"use client";

import { Suspense } from "react";
import DeskPage from "@/components/desk/DeskPage";
import AppShell from "@/components/shell/AppShell";

export default function VerificationPage() {
  return (
    <AppShell>
      <div className="[&_.tp-main]:mx-0! [&_.tp-main]:p-0! [&_.tp-root]:min-h-0! [&_.tp-root]:bg-transparent!"><Suspense><DeskPage app="review" /></Suspense></div>
    </AppShell>
  );
}
