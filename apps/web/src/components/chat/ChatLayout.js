"use client";

import { MessageSquare } from "lucide-react";
import AppShell from "@/components/shell/AppShell";
import { EmptyState, cx } from "@/components/ui";
import ConversationList from "./ConversationList";
import ConversationView from "./ConversationView";

/** Two panes on desktop; list or conversation on mobile. */
export default function ChatLayout({ id }) {
  return (
    <AppShell roles={["client", "broker", "admin"]} wide>
      <div className="-mx-4 -mb-28 -mt-4 flex h-[calc(100dvh-56px-64px)] overflow-hidden border-line sm:-mx-6 lg:mx-0 lg:mb-0 lg:mt-0 lg:h-[calc(100dvh-96px)] lg:rounded-lg lg:border lg:shadow-[var(--shadow-card)]">
        <aside className={cx("w-full border-r border-line bg-canvas lg:block lg:w-80 lg:shrink-0", id ? "hidden" : "block")}>
          <ConversationList activeId={id} />
        </aside>
        <section className={cx("min-w-0 flex-1 bg-canvas", id ? "block" : "hidden lg:block")}>
          {id ? <ConversationView key={id} id={id} /> : (
            <div className="flex h-full items-center justify-center"><EmptyState icon={MessageSquare} title="Trade Chat" body="Choose a conversation to start." /></div>
          )}
        </section>
      </div>
    </AppShell>
  );
}
