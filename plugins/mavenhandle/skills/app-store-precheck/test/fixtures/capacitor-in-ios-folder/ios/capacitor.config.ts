import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.example.wrappershell',
  appName: 'Wrapper Shell',
  webDir: '../web/dist',
  server: {
    url: process.env.LIVE_RELOAD_URL,
  },
};

export default config;
