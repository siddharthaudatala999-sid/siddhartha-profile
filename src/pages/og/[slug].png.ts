import type { APIRoute, GetStaticPaths } from 'astro';
import { OG_SLUGS, renderOg } from '../../lib/og';
import { ogSpec } from '../../lib/seo';

export const getStaticPaths: GetStaticPaths = () => OG_SLUGS.map((slug) => ({ params: { slug } }));

export const GET: APIRoute = async ({ params }) => {
  const png = await renderOg(await ogSpec(params.slug as (typeof OG_SLUGS)[number]));
  return new Response(new Uint8Array(png), { headers: { 'Content-Type': 'image/png' } });
};
