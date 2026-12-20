# Trade Pulsar Android shell

A Capacitor app that opens the hosted Trade Pulsar PWA full screen. All logic, data and
security stay in the web app and API.

Build: run the **Android APK** workflow in GitHub Actions with `app_url` set to the web app
(for example the staging URL). It produces an unsigned **debug** APK for testing only.
A Play Store release needs a signing key and a release build.
