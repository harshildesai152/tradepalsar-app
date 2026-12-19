import Link from "next/link";

export function Mark({ size = 28 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden>
      <rect width="32" height="32" rx="8" fill="#1f55e6" />
      <path d="M5 17.6h5.1l1.9-6.6 3.4 13 3.5-15.4 2.4 9h5.7" fill="none" stroke="#fff" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export default function Logo({ compact = false, href = "/" }) {
  return (
    <Link href={href} className="inline-flex items-center gap-2.5" aria-label="Trade Pulsar home">
      <Mark size={compact ? 26 : 30} />
      <span className="font-display text-[17px] font-bold tracking-tight text-ink">
        Trade <span className="text-brand-600">Pulsar</span>
      </span>
    </Link>
  );
}
