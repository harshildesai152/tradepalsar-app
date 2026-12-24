import Link from "next/link";

/** Links open in a new tab, so a half-filled form is not lost. */
export default function AgreeTerms() {
  const link = "font-medium text-brand-600 underline underline-offset-2";
  return <>I agree to the <Link href="/terms" target="_blank" className={link}>terms of service</Link> and the <Link href="/privacy" target="_blank" className={link}>privacy policy</Link>.</>;
}
