import type { ExpoConfig } from 'expo/config';

const config: ExpoConfig = {
  name: 'Receipt Demo',
  slug: 'receipt-demo',
  ios: {
    bundleIdentifier: 'com.example.receiptdemo',
    infoPlist: {
      NSCameraUsageDescription: 'Take a photo of a receipt to add it to your expenses.',
    },
  },
  android: { package: 'com.example.receiptdemo' },
};

export default config;
