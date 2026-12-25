import { useEffect, useState } from "react";
import { signIn } from "./api.js";

export const Logo = () => (
  <svg className="logo" viewBox="0 0 512 512" aria-hidden="true">
    <rect width="512" height="512" rx="116" fill="#1D55E6" />
    <path d="M118 267h84l27-76 27 128 27-126 22 74h84" fill="none" stroke="#fff" strokeWidth="42" strokeLinejoin="round" strokeLinecap="round" />
  </svg>
);

/** True once something takes longer than usual: the server sleeps when nobody used it for a while. */
export function useSlow(busy) {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    if (!busy) return undefined;
    const timer = setTimeout(() => setSlow(true), 5000);
    return () => { clearTimeout(timer); setSlow(false); };
  }, [busy]);
  return slow;
}

export default function Login({ onDone }) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [shown, setShown] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const slow = useSlow(busy);

  const submit = async (ev) => {
    ev.preventDefault();
    if (busy) return;
    if (!email.trim() || !password) {
      setError("Enter your email and password.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      onDone(await signIn(email, password));
    } catch (e) {
      setError(e.status === 422 ? "Enter a valid email address." : e.message);
      setBusy(false);
    }
  };

  return (
    <main className="gate">
      <form onSubmit={submit} noValidate>
        <Logo />
        <h1>Sign in to Trade Pulsar</h1>
        <p>Use the same email and password as on the Trade Pulsar website.</p>
        <label htmlFor="email">Email</label>
        <input id="email" type="email" inputMode="email" autoComplete="username" autoCapitalize="none" autoCorrect="off" spellCheck="false" value={email} onChange={(ev) => setEmail(ev.target.value)} />
        <label htmlFor="password">Password</label>
        <div className="pw">
          <input id="password" type={shown ? "text" : "password"} autoComplete="current-password" autoCapitalize="none" value={password} onChange={(ev) => setPassword(ev.target.value)} />
          <button type="button" onClick={() => setShown(!shown)} aria-pressed={shown} aria-label={shown ? "Hide password" : "Show password"}>{shown ? "Hide" : "Show"}</button>
        </div>
        <div aria-live="polite">
          {error && <p className="error">{error}</p>}
          {slow && <p className="note">The server is waking up. This can take about a minute.</p>}
        </div>
        <button className="go" disabled={busy}>{busy ? "Signing in" : "Sign in"}</button>
      </form>
    </main>
  );
}
