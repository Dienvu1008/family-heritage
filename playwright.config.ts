import { defineConfig } from '@playwright/test';

// Browser end-to-end tests against the real API + built web client on an in-memory database.
// Locally the installed Microsoft Edge is used; CI installs Chromium.
const PORT = 4173;
export default defineConfig({
  testDir: 'e2e',
  timeout: 90_000,
  expect: { timeout: 15_000 },
  fullyParallel: false,
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL: `http://127.0.0.1:${PORT}`,
    channel: process.env.CI ? undefined : 'msedge',
    trace: 'retain-on-failure',
    locale: 'vi-VN',
    timezoneId: 'Asia/Ho_Chi_Minh',
  },
  webServer: {
    command: 'node node_modules/tsx/dist/cli.mjs apps/api/src/main.ts',
    url: `http://127.0.0.1:${PORT}/healthz`,
    reuseExistingServer: false,
    timeout: 120_000,
    env: { PORT: String(PORT), HOST: '127.0.0.1', WEB_DIR: 'apps/web/dist', PGLITE_DIR: 'memory://', PUBLIC_URL: `http://127.0.0.1:${PORT}`, UPLOAD_DIR: './.e2e-uploads' },
  },
});
