import type { APIRoute, GetStaticPaths } from 'astro';
import { renderOg } from '../../lib/og';
import { ogSpec, profileEntry } from '../../lib/seo';

export const getStaticPaths: GetStaticPaths = async () => {
  const d = await profileEntry();
  const slugs = ['home', ...d.projects.filter((p) => !p.hidden).map((p) => p.slug)];
  return slugs.map((slug) => ({ params: { slug } }));
};

export const GET: APIRoute = async ({ params }) => {
  const png = await renderOg(await ogSpec(params.slug as string));
  return new Response(new Uint8Array(png), { headers: { 'Content-Type': 'image/png' } });
};
