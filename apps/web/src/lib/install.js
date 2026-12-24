/** The browser's own "install this app" question. It comes once, soon after the page opens, so it is kept here until someone wants it. */
let question = null;
const listeners = new Set();
const tell = () => listeners.forEach((fn) => fn());

if (typeof window !== "undefined") {
  window.addEventListener("beforeinstallprompt", (e) => { e.preventDefault(); question = e; tell(); });
  window.addEventListener("appinstalled", () => { question = null; tell(); });
}

export const canInstall = () => Boolean(question);
export function onInstallChange(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}
export async function install() {
  const q = question;
  question = null;
  await q?.prompt();
  tell();
}
