import type { APIRoute } from 'astro';
import { renderOg } from '../../lib/og';
import { ogSpec } from '../../lib/seo';

export const GET: APIRoute = async () => new Response(new Uint8Array(await renderOg(await ogSpec('home'))), { headers: { 'Content-Type': 'image/jpeg' } });
