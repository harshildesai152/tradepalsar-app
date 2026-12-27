# Trade Pulsar Android shell

A Capacitor app that opens the hosted Trade Pulsar PWA full screen. All logic, data and
security stay in the web app and API.

Build: GitHub builds it (**Android APK** workflow) once the website is online and its address is in the repository
variable `TP_APP_URL`, or when the workflow is started with `app_url`. It produces an unsigned **debug** APK for
testing only. A Play Store release needs a signing key and a release build.

## APK with the website's login
`apk/` is a small Android app that uses the **backend of the Trade Pulsar website** (Render) and its users (Neon).
Nothing in that backend was changed for it.

- Nobody sees a page before the server has accepted their email and password (`apk/web/Login.jsx`, `main.jsx`).
- The address of the backend is `api_host` in `apk/res/values/app.xml`. The app talks to nothing else.
- **Sector Scope & Stocks**, below Overview in the AP app, is the website's page with the website's real data: see
  "Pages of the website".
- **Stock logos** are inside the APK: `apps/web/public/logos/<SYMBOL>.webp`, made from the website's `apps/frontend/public/logos`
  with `apps/web/scripts/make_logos.py`. The website is only read. A stock without a logo there shows its letters, as on the website.
  The script also writes `apk/web/site/logos`, the same pictures with their margins, for the website's pages.
  To add one, put it into the website's folder first, run the script and push: GitHub then builds a new APK.
- **All other screens still show demo data.** To make one of them real, call the backend with `apk/web/api.js`:

  ```js
  import { api } from "./api.js";
  const { user } = await api.get("/api/auth/me");
  await api.post("/api/...", { any: "data" });
  ```

  The session, its renewal and the way back to the login page are handled there. Reading is repeated when the server is
  waking up. Anything that saves is sent once: if the answer gets lost, show the message of the error and let the person look.
- Still to build when the first screen gets real data: chat files and documents open in a new tab, and the APK has no tabs.

### Pages of the website
`apk/web/site/` holds the pages of the Trade Pulsar website that the app shows. So far there is one.

- `components/sectorflux/SectorFlux.jsx`, `lib/sectorFlux.js`, `lib/market.js` and `components/ui/sector-logos/` are the website's
  own files, unchanged, from its commit `4e0b9f5` (27 December 2026). Change them on the website, not here.
- `SectorScope.jsx` does what `SectorScopeStructureDashboard.js` does on the website: it asks `/api/sector-flux` and
  `/api/sector-flux/live` at the same pace, with the login of the app. `components/ui/*.jsx` are the website's two logo components
  without Next and Tailwind.
- The numbers always come from the server. A new design of the page on the website needs a new APK. From the folder of this repository:

  ```sh
  S=../tradepalsar/apps/frontend/src; D=apps/mobile/apk/web/site
  cp $S/components/sectorflux/SectorFlux.jsx $D/components/sectorflux/; cp $S/lib/sectorFlux.js $S/lib/market.js $D/lib/
  cp $S/components/ui/sector-logos/* $D/components/ui/sector-logos/
  ```
- The app's general styles end at `.tp-site`, the frame of such a page. The general styles that the page gets on the website are in `apk/web/app.css`.
  So is the one difference on phones: every stock has its logo and its whole name, where the website leaves the logo out and cuts long names.
- It needs an Android System WebView of 2024 or later (version 123). An older one shows what to update.
- For another page, add it to `PAGES` in `apk/web/main.jsx` and give it a line with `site: true` in `nav` of `ApApp`.

### Building it
GitHub builds it on every push to `main` that changes it and puts it into **Releases > Trade Pulsar APK**.
`apk/build.sh` does the work and also runs by hand. `demo-debug.jks` (password `android`) is a test key like Android's
own debug key, and everybody can read it. Before the app goes to clients it needs a private key, kept in GitHub's secrets.
