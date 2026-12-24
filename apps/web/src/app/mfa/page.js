"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import QRCode from "qrcode";
import AuthLayout from "@/components/shell/AuthLayout";
import RecoveryCodes from "@/components/shell/RecoveryCodes";
import { Alert, Button, Checkbox, Field, Input, Skeleton } from "@/components/ui";
import { post } from "@/lib/api";
import { homeFor, useAuth } from "@/lib/auth";

export default function MfaSetupPage() {
  const { me, ready, acceptTokens, logout } = useAuth();
  const router = useRouter();
  const [setup, setSetup] = useState(null);
  const [qr, setQr] = useState(null);
  const [code, setCode] = useState("");
  const [codes, setCodes] = useState(null); // recovery codes, shown once
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!ready || codes) return;
    if (!me) return router.replace("/login");
    if (!(me.mfa_required && !me.mfa_satisfied)) return router.replace(homeFor(me));
    if (me.user.mfa_enabled) return; // enrolled already: needs a fresh sign-in with a code
    (async () => {
      try {
        const s = await post("/api/auth/mfa/setup");
        setSetup(s);
        setQr(await QRCode.toDataURL(s.otpauth_uri, { margin: 1, width: 220, color: { dark: "#0b1b33" } }));
      } catch (e) {
        setError(e.message);
      }
    })();
  }, [ready, me, codes, router]);

  async function confirm(e) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const data = await post("/api/auth/mfa/confirm", { code });
      setCodes(data.recovery_codes);
      await acceptTokens(data);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  if (codes) {
    return (
      <AuthLayout title="Save your recovery codes" subtitle="If you lose your phone, one of these codes lets you in. They are shown only now.">
        <RecoveryCodes codes={codes} />
        <Checkbox className="mt-5" checked={saved} onChange={(e) => setSaved(e.target.checked)} label="I saved these codes in a safe place, not only on this phone." />
        <Button size="lg" className="mt-5 w-full" disabled={!saved || !me} onClick={() => router.replace(homeFor(me))}>Continue</Button>
      </AuthLayout>
    );
  }

  if (me?.user?.mfa_enabled) {
    return (
      <AuthLayout title="Verify it's you" subtitle="Sign in again and enter your authenticator code.">
        <Button className="w-full" onClick={async () => { await logout(); router.replace("/login"); }}>Go to sign in</Button>
      </AuthLayout>
    );
  }

  return (
    <AuthLayout title="Set up two-factor authentication"
      subtitle="Your account can reach clients, so signing in needs a second step on your phone.">
      {error && <Alert tone="danger" className="mb-4">{error}</Alert>}
      <ol className="space-y-5 text-sm text-ink-2">
        <li>
          <p className="font-medium text-ink">1. Scan this code with an authenticator app</p>
          <p className="mt-0.5 text-muted">Google Authenticator, Microsoft Authenticator, 1Password or similar.</p>
          <div className="mt-3 flex justify-center rounded-md border border-line bg-canvas p-3">
            {/* eslint-disable-next-line @next/next/no-img-element -- generated data URL */}
            {qr ? <img src={qr} alt="Authenticator QR code" width={220} height={220} /> : <Skeleton className="size-[220px]" />}
          </div>
          {setup && (
            <p className="mt-2 text-center text-[12.5px] text-muted">
              Can&apos;t scan? Enter this key: <span className="num select-all break-all text-ink">{setup.secret}</span>
            </p>
          )}
        </li>
        <li>
          <p className="font-medium text-ink">2. Enter the 6-digit code it shows</p>
          <form onSubmit={confirm} className="mt-2 space-y-3">
            <Field htmlFor="code">
              <Input id="code" inputMode="numeric" autoComplete="one-time-code" maxLength={7} value={code}
                onChange={(e) => setCode(e.target.value)} className="num text-lg tracking-[0.3em]" placeholder="000000" />
            </Field>
            <Button type="submit" className="w-full" size="lg" loading={busy} disabled={!setup || code.replace(/\s/g, "").length !== 6}>
              Turn on two-factor authentication
            </Button>
          </form>
        </li>
      </ol>
    </AuthLayout>
  );
}
