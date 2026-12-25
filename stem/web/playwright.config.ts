import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: 'e2e',
  timeout: 60_000,
  // Every test starts its own server with its own library.
  fullyParallel: true,
  workers: 3,
  use: { channel: 'chrome', launchOptions: { args: ['--mute-audio'] } },
});
