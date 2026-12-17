import type { APIRoute } from 'astro';
import { PROJECT_SLUGS } from '../lib/schema';

// Final URLs only (trailing slash, no redirects). The 404 page is intentionally absent.
export const GET: APIRoute = ({ site }) => {
  const paths = ['/', ...PROJECT_SLUGS.map((s) => `/projects/${s}/`)];
  const body = paths.map((p) => `  <url><loc>${new URL(p, site).href}</loc></url>`).join('\n');
  return new Response(
    `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${body}\n</urlset>\n`,
    { headers: { 'Content-Type': 'application/xml; charset=utf-8' } },
  );
};
