import { getEntry } from 'astro:content';
import { DISCLAIMER } from './compliance';
import { external } from './format';
import { ogHash, renderOg, type OgSlug, type OgSpec } from './og';

const clip = (s: string, n: number) => (s.length <= n ? s : `${s.slice(0, n - 1).trimEnd()}…`);

export async function profileEntry() {
  const entry = await getEntry('profile', 'profile');
  if (!entry) throw new Error('profile.yaml entry missing');
  return entry.data;
}

export async function ogSpec(slug: OgSlug): Promise<OgSpec> {
  const d = await profileEntry();
  if (slug === 'home') {
    return {
      eyebrow: `Gen AI engineer · ${d.profile.location}`,
      title: d.profile.name,
      body: clip(d.profile.headline, 90),
      tags: ['Currently building', ...d.profile.currentlyBuilding.map((c) => c.label)],
    };
  }
  const p = d.projects.find((x) => x.slug === slug);
  if (!p) throw new Error(`unknown og slug ${slug}`);
  return { eyebrow: `Case study · ${p.stage}`, title: p.name, body: clip(p.problem, 150), tags: p.financial ? [...p.stack.slice(0, 2), DISCLAIMER] : p.stack.slice(0, 3) };
}

/** Absolute, content-hashed OG image URL: /og/<slug>.png?v=<hash of the PNG bytes>. */
export async function ogImageUrl(slug: OgSlug, site: URL | string): Promise<string> {
  const hash = ogHash(await renderOg(await ogSpec(slug)));
  return new URL(`/og/${slug}.png?v=${hash}`, site).href;
}

/** Person JSON-LD. Deliberately has no email or telephone (D5/D7). [MOCK] URLs are never emitted. */
export async function personJsonLd(site: URL | string, image: string) {
  const d = await profileEntry();
  const sameAs = Object.values(d.profile.links).map((l) => l.url).filter(external);
  return {
    '@context': 'https://schema.org',
    '@type': 'Person',
    name: d.profile.name,
    url: new URL('/', site).href,
    image,
    jobTitle: 'Gen AI Engineer',
    description: d.profile.headline,
    address: { '@type': 'PostalAddress', addressLocality: 'Toronto', addressCountry: 'CA' },
    ...(sameAs.length ? { sameAs } : {}),
  };
}

/** Safe for embedding in <script>: no raw "<" so "</script>" can never terminate the block. */
export const jsonLdString = (o: unknown) => JSON.stringify(o).replace(/</g, '\\u003c');
