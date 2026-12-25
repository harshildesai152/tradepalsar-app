# Trade Pulsar Android shell

A Capacitor app that opens the hosted Trade Pulsar PWA full screen. All logic, data and
security stay in the web app and API.

Build: run the **Android APK** workflow in GitHub Actions with `app_url` set to the web app
(for example the staging URL). It produces an unsigned **debug** APK for testing only.
A Play Store release needs a signing key and a release build.

## Demo APK
`demo/` is a separate small app (`app.tradepulsar.demo`) that needs no server: the AP, client and reviewer
screens with demo data, kept on the phone. `demo/build.sh` builds it without Gradle; its first lines say what it needs.
It cannot connect accounts or phones with each other. That needs the shell above and a running API.
