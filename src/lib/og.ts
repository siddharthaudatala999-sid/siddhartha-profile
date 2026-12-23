// Build-time share images: Satori (JSX-free element tree -> SVG) + resvg (SVG -> PNG); the homepage picture holds a
// photo, so sharp turns it into a JPEG (a tenth of the size). Satori converts text to paths, so resvg needs no
// system fonts. Radio Canada (OFL) is committed as static TTF in src/og/fonts.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import satori from 'satori';
import sharp from 'sharp';
import { Resvg } from '@resvg/resvg-js';
import { ARMS, PHOTO } from './arms';

export const OG_SIZE = { width: 1200, height: 630 } as const;
export type OgSlug = string;

export interface OgSpec {
  /** 'ring' is the homepage (photo and light), 'card' a project. */
  kind: 'ring' | 'card';
  name: string;
  /** Small text next to or under the name. */
  role: string;
  /** The big sentence. */
  line: string;
  foot: string;
}

// Resolved from the project root: this module is bundled into a build chunk, so import.meta.url is not stable.
const file = (...p: string[]) => readFileSync(join(process.cwd(), 'src', ...p));
const face = (name: string, f: string, weight: 400 | 700) => ({ name, data: file('og/fonts', f), weight, style: 'normal' as const });
const fonts = [
  face('Text', 'radio-canada-400.ttf', 400),
  face('Text', 'radio-canada-700.ttf', 700),
  face('Display', 'radio-canada-condensed-700.ttf', 700),
];

// Same palette as the site at night: sweater navy, light stripe blue, and the stripes that mean "refused".
const C = { bg: '#14131d', fg: '#ffffff', muted: '#b4b5ca', accent: '#93bdf0', blue: '#1f5a9e', cream: '#e9dfcb', wait: '#ff7a2f' };

type Node = { type: string; props: { style?: Record<string, unknown>; children?: unknown; [attr: string]: unknown } };
const h = (type: string, style: Record<string, unknown>, children?: unknown, attrs: Record<string, unknown> = {}): Node => ({ type, props: { ...attrs, style, children } });
const uri = (type: string, data: Buffer | string) => `data:${type};base64,${Buffer.from(data).toString('base64')}`;
const canvas = (children: Node[]) => h('div', { ...OG_SIZE, display: 'flex', background: C.bg, color: C.fg, fontFamily: 'Text' }, children);

function card(s: OgSpec): Node {
  const stripes = Array.from({ length: 34 }, (_, i) => `<path fill="${C.cream}" d="M${i * 40 - 60} 60l60-60h20l-60 60z"/>`).join('');
  const band = uri('image/svg+xml', `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="60"><path fill="${C.blue}" d="M0 0h1200v60H0z"/>${stripes}</svg>`);
  return canvas([
    h('div', { display: 'flex', flexDirection: 'column', flex: 1 }, [
      h('div', { display: 'flex', flexDirection: 'column', justifyContent: 'space-between', flex: 1, padding: '52px 64px 44px' }, [
        h('div', { display: 'flex', alignItems: 'baseline', fontSize: 40 }, [
          h('div', { fontWeight: 700 }, s.name),
          h('div', { marginLeft: 18, color: C.muted }, s.role),
        ]),
        h('div', { fontFamily: 'Display', fontWeight: 700, fontSize: s.line.length > 46 ? 104 : 116, lineHeight: 1.02, letterSpacing: '-0.01em', textWrap: 'balance', color: C.accent }, s.line),
        h('div', { fontSize: 28, color: C.muted }, s.foot),
      ]),
      h('img', { width: 1200, height: 60 }, undefined, { src: band, width: 1200, height: 60 }),
    ]),
  ]);
}

function ring(s: OgSpec): Node {
  const w = Math.round((OG_SIZE.height * PHOTO.width) / PHOTO.height);
  const line = (width: number, color: string, opacity: number) => `<path d="${ARMS}" fill="none" stroke="${color}" stroke-opacity="${opacity}" stroke-width="${width}" stroke-linejoin="round" stroke-linecap="round"/>`;
  const light = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${PHOTO.width} ${PHOTO.height}" width="${w * 2}" height="${OG_SIZE.height * 2}"><mask id="m"><path fill="#fff" d="M0 0H1400V1120H0Z"/><path fill="#000" d="M612 0 655 560H745L785 0Z"/></mask><g mask="url(#m)">${line(40, '#bcd9ff', 0.13)}${line(19, '#bcd9ff', 0.24)}${line(8, '#ffffff', 1)}</g><circle cx="640" cy="1008" r="68" fill="${C.wait}"/></svg>`;
  const size = { width: w, height: OG_SIZE.height };
  return canvas([
    h('div', { display: 'flex', flexDirection: 'column', justifyContent: 'space-between', width: OG_SIZE.width - w, padding: '40px 20px 40px 36px' }, [
      h('div', { display: 'flex', flexDirection: 'column', fontSize: 27, lineHeight: 1.35 }, [h('div', { fontWeight: 700 }, s.name), h('div', { color: C.muted }, s.role)]),
      h('div', { fontFamily: 'Display', fontWeight: 700, fontSize: s.line.length > 46 ? 62 : 76, lineHeight: 1, letterSpacing: '-0.01em', color: C.accent }, s.line),
      h('div', { fontSize: 24, color: C.muted }, s.foot),
    ]),
    h('div', { display: 'flex', position: 'relative', ...size }, [
      h('img', { position: 'absolute', top: 0, left: 0, ...size }, undefined, { src: uri('image/jpeg', file('assets/images/hero-ring.jpg')), ...size }),
      h('img', { position: 'absolute', top: 0, left: 0, ...size }, undefined, { src: uri('image/svg+xml', light), ...size }),
      h('div', { position: 'absolute', left: Math.round(w * (640 / 1400)) - 38, top: Math.round(630 * (1008 / 1120)) - 13, width: 76, display: 'flex', justifyContent: 'center', fontSize: 18, fontWeight: 700, color: C.bg }, 'Go live'),
    ]),
  ]);
}

const cache = new Map<string, Buffer>();

/** Deterministic image for a spec. Memoised: pages (for the ?v= hash) and the endpoint share one render. */
export async function renderOg(spec: OgSpec): Promise<Buffer> {
  const key = JSON.stringify(spec);
  const hit = cache.get(key);
  if (hit) return hit;
  // satori's element type is React-shaped; our plain tree matches it structurally.
  const tree = spec.kind === 'ring' ? ring(spec) : card(spec);
  const svg = await satori(tree as unknown as Parameters<typeof satori>[0], { ...OG_SIZE, fonts });
  const png = Buffer.from(new Resvg(svg, { fitTo: { mode: 'width', value: OG_SIZE.width } }).render().asPng());
  const out = spec.kind === 'ring' ? await sharp(png).jpeg({ quality: 82, mozjpeg: true }).toBuffer() : png;
  cache.set(key, out);
  return out;
}

export const ogHash = (image: Buffer) => createHash('sha256').update(image).digest('hex').slice(0, 10);
/** The homepage picture is a JPEG, the project cards are PNG. */
export const ogFile = (slug: OgSlug) => (slug === 'home' ? 'home.jpg' : `${slug}.png`);
