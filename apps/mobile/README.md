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
- **Stock logos** are inside the APK: `apps/web/public/logos/<SYMBOL>.webp`, made from the website's `apps/frontend/public/logos`
  with `apps/web/scripts/make_logos.py`. The website is only read. A stock without a logo there shows its letters, as on the website.
  To add one, put it into the website's folder first, run the script and push: GitHub then builds a new APK.
- **The screens still show demo data.** To make one of them real, call the backend with `apk/web/api.js`:

  ```js
  import { api } from "./api.js";
  const { user } = await api.get("/api/auth/me");
  await api.post("/api/...", { any: "data" });
  ```

  The session, its renewal and the way back to the login page are handled there. Reading is repeated when the server is
  waking up. Anything that saves is sent once: if the answer gets lost, show the message of the error and let the person look.
- Still to build when the first screen gets real data: chat files and documents open in a new tab, and the APK has no tabs.

GitHub builds it on every push to `main` that changes it and puts it into **Releases > Trade Pulsar APK**.
`apk/build.sh` does the work and also runs by hand. `demo-debug.jks` (password `android`) is a test key like Android's
own debug key, and everybody can read it. Before the app goes to clients it needs a private key, kept in GitHub's secrets.
