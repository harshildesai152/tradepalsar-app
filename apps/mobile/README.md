# Trade Pulsar Android shell

A Capacitor app that opens the hosted Trade Pulsar PWA full screen. All logic, data and
security stay in the web app and API.

Build: GitHub builds it (**Android APK** workflow) once the website is online and its address is in the repository
variable `TP_APP_URL`, or when the workflow is started with `app_url`. It produces an unsigned **debug** APK for
testing only. A Play Store release needs a signing key and a release build.

## Demo APK
`demo/` is a separate small app (`app.tradepulsar.demo`) that needs no server: the AP, client and reviewer
screens with demo data, kept on the phone. GitHub builds it on every push to
`main` that changes the screens and puts it into **Releases > Demo APK**. `demo/build.sh` does the work and also runs
by hand. `demo-debug.jks` (password `android`) is a test key like Android's own debug key; never use it for the real app.
The demo cannot connect accounts or phones with each other. That needs the shell above and a running API.
