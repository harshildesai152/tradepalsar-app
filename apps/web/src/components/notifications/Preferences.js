"use client";

import { useEffect, useState } from "react";
import { BellRing } from "lucide-react";
import { Alert, Button, Card, ErrorState, SectionTitle, Skeleton, Toggle } from "@/components/ui";
import { useToast } from "@/components/ui/toast";
import { put } from "@/lib/api";
import { useApi } from "@/lib/hooks";
import { currentSubscription, disablePush, enablePush, pushSupport } from "@/lib/push";

const ROWS = [
  ["push_signals", "New signals", "Alert me when a new signal is published to me."],
  ["push_signal_updates", "Signal updates and cancellations", "Stop loss, target and validity changes, outcomes and cancellations."],
  ["push_messages", "Messages", "New Trade Chat messages while I'm away."],
  ["push_announcements", "Announcements", "Important notices from my sub-broker or Trade Pulsar."],
  ["show_details_in_push", "Show details on the lock screen", "Off keeps signal details private; the notification just says something new arrived."],
];

export default function NotificationPreferences() {
  const toast = useToast();
  const { data, error, loading, reload, setData } = useApi("/api/notification-preferences");
  const [subscribed, setSubscribed] = useState(false);
  const [support, setSupport] = useState({ supported: false });
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setSupport(pushSupport());
    currentSubscription().then((s) => setSubscribed(!!s)).catch(() => {});
  }, []);

  if (loading) return <Card><Skeleton className="h-40" /></Card>;
  if (error) return <Card><ErrorState error={error} onRetry={reload} /></Card>;

  async function setPref(key, value) {
    const next = { ...data, [key]: value };
    setData(next);
    try {
      const body = Object.fromEntries(ROWS.map(([k]) => [k, next[k]]));
      await put("/api/notification-preferences", body);
    } catch (e) {
      setData(data);
      toast(e.message, "error");
    }
  }

  async function togglePush() {
    setBusy(true);
    try {
      if (subscribed) {
        await disablePush();
        setSubscribed(false);
        toast("Push notifications turned off on this device.");
      } else {
        await enablePush(data.vapid_public_key);
        setSubscribed(true);
        toast("Push notifications are on for this device.");
      }
      reload(true);
    } catch (e) {
      toast(e.message, "error");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card>
      <SectionTitle title="Notifications" subtitle="Signals always appear in your feed and notification centre, even with push turned off." />
      <div className="mb-3 flex flex-col gap-3 rounded-md bg-surface p-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-start gap-3">
          <BellRing className="mt-0.5 size-5 text-brand-600" />
          <div>
            <div className="text-sm font-medium">Push on this device</div>
            <div className="text-[12.5px] text-muted">
              {!data.push_available ? "Push isn't configured on the server yet." :
                !support.supported ? "This browser doesn't support push notifications." :
                  subscribed ? "On. You'll get alerts even when the app is closed." : "Off for this device."}
            </div>
          </div>
        </div>
        {data.push_available && support.supported && !support.needsInstall && (
          <Button size="sm" variant={subscribed ? "secondary" : "primary"} loading={busy} onClick={togglePush}>
            {subscribed ? "Turn off" : "Turn on"}
          </Button>
        )}
      </div>
      {support.needsInstall && (
        <Alert tone="info" className="mb-3">On iPhone, add Trade Pulsar to your Home Screen (Share → Add to Home Screen), then open it from there to turn on notifications.</Alert>
      )}
      <div className="divide-y divide-line">
        {ROWS.map(([k, label, desc]) => <Toggle key={k} checked={!!data[k]} onChange={(v) => setPref(k, v)} label={label} description={desc} />)}
      </div>
    </Card>
  );
}
