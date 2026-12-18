import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: { alias: { 'cloudflare:email': fileURLToPath(new URL('./tests/stubs/cloudflare-email.ts', import.meta.url)) } },
  test: { globalSetup: ['./vitest.setup.ts'], include: ['tests/unit/**/*.test.ts', 'tests/dist/**/*.test.ts', 'tests/fake_visitors/**/*.test.ts'] },
});
