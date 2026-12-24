import Link from "next/link";
import { Alert } from "@/components/ui";
import Logo from "./Logo";

/** Who runs this installation. Set both before going live, see docs/DEPLOYMENT.md. */
export const COMPANY = process.env.NEXT_PUBLIC_COMPANY_NAME || "[company name and address]";
export const CONTACT = process.env.NEXT_PUBLIC_CONTACT_EMAIL || "[contact email]";

/** `sections` = [[heading, [paragraph or list of points]]]. Raise TERMS_VERSION in apps/api/app/routers/auth.py when the text changes. */
export default function LegalPage({ title, version, intro, sections }) {
  return (
    <div className="min-h-dvh bg-surface/50">
      <header className="mx-auto max-w-3xl px-5 pt-6"><Logo /></header>
      <main className="mx-auto max-w-3xl px-5 py-8">
        <article className="rounded-xl border border-line bg-canvas p-6 shadow-[var(--shadow-card)] sm:p-10">
          <h1 className="font-display text-[26px] font-semibold tracking-tight">{title}</h1>
          <p className="mt-1 text-sm text-muted">Version {version}</p>
          {process.env.NEXT_PUBLIC_LEGAL_APPROVED !== "true" && <Alert tone="warn" className="mt-5" title="Draft">A lawyer has not checked this text yet. It must be checked before Trade Pulsar opens to the public.</Alert>}
          <p className="mt-6 leading-relaxed text-ink-2">{intro}</p>
          {sections.map(([heading, parts], i) => (
            <section key={heading} className="mt-7">
              <h2 className="font-display text-[17px] font-semibold">{i + 1}. {heading}</h2>
              {parts.map((x, k) => Array.isArray(x)
                ? <ul key={k} className="mt-2 list-disc space-y-1.5 pl-5 leading-relaxed text-ink-2">{x.map((y) => <li key={y}>{y}</li>)}</ul>
                : <p key={k} className="mt-2 leading-relaxed text-ink-2">{x}</p>)}
            </section>
          ))}
        </article>
        <p className="mt-5 text-center text-sm text-muted"><Link href="/" className="hover:text-ink">Start page</Link>, <Link href="/terms" className="hover:text-ink">Terms</Link>, <Link href="/privacy" className="hover:text-ink">Privacy</Link></p>
      </main>
    </div>
  );
}
