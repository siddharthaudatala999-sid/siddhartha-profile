import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: 'tests/fake_visitors',
  testMatch: 'journeys.spec.ts',
  workers: 1,
  retries: 0,
  use: { baseURL: 'http://127.0.0.1:4323' },
  webServer: {
    command: 'PORT=4323 pnpm exec tsx tests/e2e/server.mjs',
    url: 'http://127.0.0.1:4323',
    reuseExistingServer: false,
    timeout: 15_000,
  },
});
