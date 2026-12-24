import Link from "next/link";
import Logo from "./Logo";

export default function AuthLayout({ title, subtitle, children, footer, wide = false }) {
  return (
    <div className="min-h-dvh bg-surface/50 flex flex-col">
      <div className="px-5 pt-6 sm:px-8"><Logo /></div>
      <div className="flex flex-1 items-start justify-center px-4 py-8 sm:items-center">
        <div className={`w-full ${wide ? "max-w-xl" : "max-w-md"}`}>
          <div className="rounded-xl border border-line bg-canvas p-6 shadow-[var(--shadow-raised)] sm:p-8">
            <h1 className="font-display text-[22px] font-semibold tracking-tight">{title}</h1>
            {subtitle && <p className="mt-1.5 text-sm text-muted">{subtitle}</p>}
            <div className="mt-6">{children}</div>
          </div>
          {footer && <div className="mt-5 text-center text-sm text-muted">{footer}</div>}
        </div>
      </div>
      <p className="px-6 pb-6 text-center text-[12px] text-faint">
        Trading involves risk. Trade Pulsar never asks for your trading password, OTP or money.{" "}
        <Link href="/terms" className="underline underline-offset-2 hover:text-ink">Terms</Link>, <Link href="/privacy" className="underline underline-offset-2 hover:text-ink">Privacy</Link>
      </p>
    </div>
  );
}
