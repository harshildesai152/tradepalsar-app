import { homeFor } from "./auth";

/** After signing in, go on to what a notification or an email led to. Only links into this app count. */
export function afterSignIn(me) {
  const home = homeFor(me);
  const next = new URLSearchParams(window.location.search).get("next") || "";
  return home !== "/mfa" && home !== "/pending" && /^\/(open|admin)([/?]|$)/.test(next) ? next : home;
}
