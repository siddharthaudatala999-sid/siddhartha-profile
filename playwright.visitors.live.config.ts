import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: 'tests/fake_visitors',
  testMatch: 'live-readonly.spec.ts',
  workers: 1,
  retries: 1,
  use: { serviceWorkers: 'block' },
});
