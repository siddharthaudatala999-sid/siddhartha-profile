import { getEntry } from 'astro:content';
import { DISCLAIMER } from './compliance';
import { external } from './format';
import { ogFile, ogHash, renderOg, type OgSlug, type OgSpec } from './og';

export async function profileEntry() {
  const entry = await getEntry('profile', 'profile');
  if (!entry) throw new Error('profile.yaml entry missing');
  return entry.data;
}

export async function ogSpec(slug: OgSlug): Promise<OgSpec> {
  const d = await profileEntry();
  const { profile } = d;
  if (slug === 'home') {
    return {
      kind: 'ring',
      name: profile.name,
      role: profile.hero?.role ?? profile.location,
      line: profile.hero?.line ?? profile.headline,
      foot: 'siddharthaudatala.com',
    };
  }
  const p = d.projects.find((x) => x.slug === slug);
  if (!p) throw new Error(`unknown og slug ${slug}`);
  const site = `${profile.name}, siddharthaudatala.com`;
  return { kind: 'card', name: p.name, role: p.stage, line: p.refuses ?? p.name, foot: p.financial ? `${DISCLAIMER}. ${site}` : site };
}

/** Absolute, content-hashed share image URL: /og/<file>?v=<hash of the bytes>. */
export async function ogImageUrl(slug: OgSlug, site: URL | string): Promise<string> {
  const hash = ogHash(await renderOg(await ogSpec(slug)));
  return new URL(`/og/${ogFile(slug)}?v=${hash}`, site).href;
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
