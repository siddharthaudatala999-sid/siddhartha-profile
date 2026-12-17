import { defineConfig } from 'astro/config';
import tailwindcss from '@tailwindcss/vite';

// Static output only (D1). No SSR adapter. The single Pages Function lives in /functions (PR 5).
// trailingSlash 'always' + build.format 'directory' => /projects/x/ is served from
// /projects/x/index.html by Cloudflare Pages with zero redirect hops.
export default defineConfig({
  site: 'https://siddharthaudatala.com',
  output: 'static',
  trailingSlash: 'always',
  build: {
    format: 'directory',
    // Never inline CSS: the CSP has no 'unsafe-inline' for styles.
    inlineStylesheets: 'never',
  },
  vite: {
    plugins: [tailwindcss()],
    build: { assetsInlineLimit: 0 },
  },
  devToolbar: { enabled: false },
});
