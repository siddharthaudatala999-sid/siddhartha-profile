import type { APIRoute, GetStaticPaths } from 'astro';
import { renderOg } from '../../lib/og';
import { ogSpec, profileEntry } from '../../lib/seo';

export const getStaticPaths: GetStaticPaths = async () => {
  const d = await profileEntry();
  return d.projects.filter((p) => !p.hidden).map((p) => ({ params: { slug: p.slug } }));
};

export const GET: APIRoute = async ({ params }) => {
  const png = await renderOg(await ogSpec(params.slug as string));
  return new Response(new Uint8Array(png), { headers: { 'Content-Type': 'image/png' } });
};
