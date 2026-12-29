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
- **Sector Scope & Stocks, Watchlist, Journal and News**, below Overview in the AP app, are the website's pages with the website's
  real data: see "Pages of the website".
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
- Still to build when the chat gets real data: its files and documents open in a new tab, and the APK has no tabs.

### Pages of the website
`apk/web/site/` holds the pages of the Trade Pulsar website that the app shows: **Sector Scope & Stocks, Watchlist, Journal and News**.
What they show and save is on the website's server, with the login of the app: the same lists, trades, notes and news here and there.

- **The website's own files, unchanged:** the pages, their helpers and their styles. `apk/copy-site.sh` lists and copies them;
  `web/site/styles/COPIED_FROM` says from which commit. Change them on the website, not here. After a change of the design there:

  ```sh
  cd apps/mobile/apk && ./copy-site.sh ../../../../tradepalsar   # the folder of the website's repository, which is only read
  ```

  Then look at the pages and push: a new APK is built. New numbers and news need no new APK.
- **The app's own files:** `SectorScope.jsx`, `Watchlist.jsx`, `Journal.jsx` and `News.jsx` put a page into the app. `lib/api.js` and
  `store/useAuthStore.js` lead the website's requests through `web/api.js`. `components/ui/Sidebar.js` and `components/sectorscope/Header.js`
  leave out the website's menu and bar. `components/ui/SectorLogo.jsx` is the website's without Next.
- **Styles:** `apk/site-css.mjs` makes `site.css` from the website's Tailwind theme and `style.css`. It holds only inside `.tp-site`, the frame
  of such a page, and the app's general styles end there. What is different in the app on purpose is in `apk/web/app.css`: on phones all logos and
  names, prices and forms fit the screen, and what the website shows only under a mouse is always there.
- **What only the app can do** is in `MainActivity.java`: save a file that a page has made (`tpFiles`: the Journal's backup and its tables for
  Excel), choose several photos, open a link of the news in the phone's browser.
- Sector Scope & Stocks needs an Android System WebView of 2024 (version 123), the other three of 2023 (version 111). An older one shows what to update.
- For another page, add its files to `copy-site.sh`, put it into `PAGES` in `apk/web/main.jsx` and give it a line with `site: true` in `nav` of `ApApp`.

### Building it
GitHub builds it on every push to `main` that changes it and puts it into **Releases > Trade Pulsar APK**.
`apk/build.sh` does the work and also runs by hand. `demo-debug.jks` (password `android`) is a test key like Android's
own debug key, and everybody can read it. Before the app goes to clients it needs a private key, kept in GitHub's secrets.
