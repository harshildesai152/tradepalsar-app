"use client";

import { Loader2 } from "lucide-react";
import { Skeleton } from "@/components/ui";
import { useAuth } from "@/lib/auth";

/** Shown until it is known who is signed in. The app keeps asking by itself while the server can't be reached. */
export function Waiting() {
  const { unreachable } = useAuth();
  if (unreachable) {
    return (
      <div className="mx-auto flex max-w-sm flex-col items-center px-6 py-24 text-center" role="status">
        <Loader2 className="size-6 animate-spin text-brand-600" aria-hidden />
        <p className="mt-4 font-semibold text-ink">Trying to reach Trade Pulsar</p>
        <p className="mt-1 text-sm text-muted">Check your internet connection. This page opens by itself as soon as it works.</p>
      </div>
    );
  }
  return <div className="mx-auto max-w-5xl space-y-4 p-6" aria-busy="true"><Skeleton className="h-8 w-48" /><Skeleton className="h-28 w-full" /><Skeleton className="h-28 w-full" /></div>;
}
