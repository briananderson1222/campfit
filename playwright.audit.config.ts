import { defineConfig } from '@playwright/test';

const baseURL = 'http://127.0.0.1:3198';
export default defineConfig({
  testDir: './tests/admin-browser',
  workers: 1,
  retries: 0,
  timeout: 120_000,
  expect: { timeout: 20_000 },
  use: {
    baseURL,
    actionTimeout: 20_000,
    navigationTimeout: 50_000,
    browserName: 'chromium',
    viewport: { width: 1280, height: 800 },
  },
  webServer: {
    command: 'tsx tests/admin-browser/server.ts',
    url: baseURL + '/auth/login',
    reuseExistingServer: false,
    stdout: 'pipe',
    // Build and start once for the entire browser suite.
    timeout: 300_000,
  },
});
