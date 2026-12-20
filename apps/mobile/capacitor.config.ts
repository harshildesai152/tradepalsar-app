import type { CapacitorConfig } from '@capacitor/cli';

// The APK is a thin shell around the hosted PWA. Set TP_APP_URL to the web app
// (staging or production) when syncing; the build workflow passes it in.
const url = process.env.TP_APP_URL || 'https://example.invalid';

const config: CapacitorConfig = {
  appId: 'app.tradepulsar.client',
  appName: 'Trade Pulsar',
  webDir: 'www',
  server: {
    url,
    cleartext: false,
    allowNavigation: [new URL(url).host],
  },
  android: {
    allowMixedContent: false,
  },
};

export default config;
