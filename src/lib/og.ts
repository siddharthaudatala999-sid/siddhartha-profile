// Build-time Open Graph images: Satori (JSX-free element tree -> SVG) + resvg (SVG -> PNG).
// Satori converts text to paths, so resvg needs no system fonts. Inter is committed as static WOFF in src/og/fonts.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import satori from 'satori';
import { Resvg } from '@resvg/resvg-js';

export const OG_SIZE = { width: 1200, height: 630 } as const;
export const OG_SLUGS = ['home', 'covalenbridge', 'nirman', 'artha-ai', 'niyat'] as const;
export type OgSlug = (typeof OG_SLUGS)[number];

export interface OgSpec {
  eyebrow: string;
  title: string;
  body: string;
  tags: string[];
}

const font = (weight: 400 | 600 | 700) =>
  // Resolved from the project root: this module is bundled into a build chunk, so import.meta.url is not stable.
  readFileSync(join(process.cwd(), 'src/og/fonts', `inter-latin-${weight}-normal.woff`));
const fonts = [400, 600, 700].map((w) => ({ name: 'Inter', data: font(w as 400 | 600 | 700), weight: w as 400 | 600 | 700, style: 'normal' as const }));

// Founder palette: same tokens as the site (dark canvas, indigo accent, hairlines).
const C = { bg: '#09090B', surface: '#111113', line: '#27272A', fg: '#FAFAFA', muted: '#A1A1AA', accent: '#818CF8' };

type Node = { type: string; props: { style?: Record<string, unknown>; children?: unknown } };
const h = (type: string, style: Record<string, unknown>, children?: unknown): Node => ({ type, props: { style, children } });

function tree(spec: OgSpec): Node {
  // Outer box carries the exact canvas; the padded column is a flex child so padding never overflows it.
  return h(
    'div',
    {
      width: OG_SIZE.width, height: OG_SIZE.height, display: 'flex', background: C.bg, color: C.fg, fontFamily: 'Inter',
      backgroundImage: `radial-gradient(circle at 92% 0%, rgba(129,140,248,0.22), rgba(9,9,11,0) 55%)`,
    },
    [h('div', { display: 'flex', flexDirection: 'column', justifyContent: 'space-between', flex: 1, padding: '64px 72px' }, column(spec))],
  );
}

function column(spec: OgSpec): Node[] {
  const titleSize = spec.title.length > 22 ? 76 : 96;
  return (
    [
      h('div', { display: 'flex', alignItems: 'center', justifyContent: 'space-between' }, [
        h('div', { display: 'flex', alignItems: 'center' }, [
          h('div', { display: 'flex', alignItems: 'center', justifyContent: 'center', width: 52, height: 52, borderRadius: 12, border: `1px solid ${C.line}`, background: C.surface, color: C.accent, fontSize: 22, fontWeight: 700, letterSpacing: '-0.02em' }, 'SU'),
          h('div', { marginLeft: 16, fontSize: 26, fontWeight: 600, color: C.muted }, 'Siddhartha Udatala'),
        ]),
        h('div', { fontSize: 24, fontWeight: 400, color: C.muted }, 'siddharthaudatala.com'),
      ]),
      h('div', { display: 'flex', flexDirection: 'column' }, [
        h('div', { fontSize: 26, fontWeight: 600, color: C.accent, letterSpacing: '0.06em', textTransform: 'uppercase' }, spec.eyebrow),
        h('div', { marginTop: 18, fontSize: titleSize, fontWeight: 700, lineHeight: 1.05, letterSpacing: '-0.035em' }, spec.title),
        h('div', { marginTop: 24, fontSize: 34, fontWeight: 400, lineHeight: 1.35, color: C.muted, maxWidth: 1056 }, spec.body),
      ]),
      h(
        'div',
        { display: 'flex', alignItems: 'center', borderTop: `1px solid ${C.line}`, paddingTop: 28 },
        spec.tags.map((t, i) =>
          h('div', { display: 'flex', marginRight: 12, padding: '6px 16px', border: `1px solid ${C.line}`, borderRadius: 999, background: C.surface, fontSize: 22, fontWeight: 600, color: i === 0 ? C.accent : C.fg }, t),
        ),
      ),
    ]
  );
}

const cache = new Map<string, Buffer>();

/** Deterministic PNG for a spec. Memoised: pages (for the ?v= hash) and the endpoint share one render. */
export async function renderOg(spec: OgSpec): Promise<Buffer> {
  const key = JSON.stringify(spec);
  const hit = cache.get(key);
  if (hit) return hit;
  // satori's element type is React-shaped; our plain tree matches it structurally.
  const svg = await satori(tree(spec) as unknown as Parameters<typeof satori>[0], { ...OG_SIZE, fonts });
  const png = Buffer.from(new Resvg(svg, { fitTo: { mode: 'width', value: OG_SIZE.width } }).render().asPng());
  cache.set(key, png);
  return png;
}

export const ogHash = (png: Buffer) => createHash('sha256').update(png).digest('hex').slice(0, 10);
