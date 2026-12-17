import { createHash } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { ARTHA_DENYLIST, COVALEN_DENYLIST, DISCLAIMER, EMAIL_REGEX, PHONE_REGEX } from '../../src/lib/compliance';
import { dist, distFiles, read, root, TEXT_EXT } from '../helpers';

const files = distFiles();
const textFiles = files.filter((f) => TEXT_EXT.test(f));
const html = files.filter((f) => f.endsWith('.html'));
const rel = (f: string) => f.slice(dist.length);
const LD_OPEN = /<script\b[^>]*type="application\/ld\+json"[^>]*>/;
const LD_BLOCK = /<script\b[^>]*type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/g;
const jsonLd = (t: string) => [...t.matchAll(LD_BLOCK)].map((m) => m[1]!);
/** Remove <style> and executable <script> (keep JSON-LD) so phone scans see data blocks. */
const stripCode = (t: string) =>
  t.replace(/<style[\s\S]*?<\/style>/g, '').replace(/<script\b([^>]*)>[\s\S]*?<\/script>/g, (all, attrs: string) => (/ld\+json/.test(attrs) ? all : ''));
/** Inline executable scripts only (JSON-LD is an inert data block: no CSP hash, not JS). */
const inlineScripts = (t: string) =>
  [...t.matchAll(/<script(?![^>]*\bsrc=)([^>]*)>([\s\S]*?)<\/script>/g)].filter((m) => !/ld\+json/.test(m[1]!)).map((m) => m[2]!);

describe('dist/ compliance scan', () => {
  it('has pages', () => {
    expect(html.map(rel)).toEqual(expect.arrayContaining(['/index.html', '/404.html']));
  });

  it('contains no phone number in HTML/JSON-LD/sitemap/text', () => {
    // Markup attributes can hold digit runs (hashes); scan visible-ish text of document formats.
    const docs = textFiles.filter((f) => /\.(html|xml|json|txt|webmanifest)$/.test(f));
    // Executable scripts/styles are stripped (digit runs in hashes); JSON-LD blocks are data and ARE scanned.
    const hits = docs.filter((f) => PHONE_REGEX.test(stripCode(read(f))));
    expect(hits.map(rel)).toEqual([]);
  });

  it('leaks no raw email address anywhere in dist/', () => {
    const profile = parse(readFileSync(join(root, 'src/content/profile.yaml'), 'utf8')) as { profile: { emailAlias: string } };
    const alias = profile.profile.emailAlias;
    const hits = textFiles.filter((f) => {
      const t = read(f);
      return t.includes(alias) || t.includes('hello@') || EMAIL_REGEX.test(t) || t.includes('mailto:');
    });
    expect(hits.map(rel)).toEqual([]);
  });

  it('keeps Artha AI compliant: disclaimer present wherever Artha AI is named in a page', () => {
    for (const f of html.filter((h) => read(h).includes('Artha AI'))) {
      expect(read(f), rel(f)).toContain(DISCLAIMER);
    }
    const artha = join(dist, 'projects/artha-ai/index.html');
    if (files.includes(artha)) {
      expect(read(artha)).toContain(DISCLAIMER);
      expect(read(artha).replace(/<[^>]+>/g, ' ')).not.toMatch(ARTHA_DENYLIST);
    }
  });

  it('keeps CovalenBridge copy free of denied claims', () => {
    const cov = join(dist, 'projects/covalenbridge/index.html');
    if (files.includes(cov)) expect(read(cov).replace(/<[^>]+>/g, ' ')).not.toMatch(COVALEN_DENYLIST);
    // Homepage: only the CovalenBridge card text is relevant; verified at source level in unit tests.
  });
});

describe('PR 3: projects and case-study routes', () => {
  const slugs = ['covalenbridge', 'nirman', 'artha-ai', 'niyat'];
  const home = read(join(dist, 'index.html'));

  it('prerenders all four /projects/<slug>/ routes with title and one h1', () => {
    for (const s of slugs) {
      const f = join(dist, `projects/${s}/index.html`);
      expect(files, s).toContain(f);
      const t = read(f);
      expect(t).toMatch(/<title>[^<]+case study[^<]*<\/title>/);
      expect(t.match(/<h1[\s>]/g)?.length).toBe(1);
      for (const h of ['Problem', 'Approach', 'What I learned', 'What’s next']) expect(t, `${s} ${h}`).toContain(h);
      expect(t).toContain('href="/#contact"');
      expect(t).toContain('Back to home');
    }
  });

  it('shows the Not financial advice disclaimer exactly on Artha AI (route, card, dialog)', () => {
    const count = (t: string) => t.split(`>${DISCLAIMER}<`).length - 1;
    expect(count(read(join(dist, 'projects/artha-ai/index.html')))).toBe(1);
    for (const s of slugs.filter((x) => x !== 'artha-ai')) expect(count(read(join(dist, `projects/${s}/index.html`)))).toBe(0);
    expect(count(home)).toBe(2); // card + pre-rendered dialog
  });

  it('homepage pre-renders 4 cards and 4 labelled dialogs', () => {
    expect(home.match(/class="project-card"/g)?.length).toBe(4);
    for (const s of slugs) {
      expect(home).toMatch(new RegExp(`<dialog[^>]*id="cs-${s}"[^>]*aria-labelledby="cs-${s}-h"`));
      expect(home).toMatch(new RegExp(`<h2[^>]*id="cs-${s}-h"[^>]*tabindex="-1"`));
      expect(home).toContain(`href="/projects/${s}/"`);
    }
  });

  it('keeps denylisted claims out of Artha/CovalenBridge pages and the homepage Artha card', () => {
    expect(read(join(dist, 'projects/covalenbridge/index.html')).replace(/<[^>]+>/g, ' ')).not.toMatch(COVALEN_DENYLIST);
    expect(read(join(dist, 'projects/artha-ai/index.html')).replace(/<[^>]+>/g, ' ')).not.toMatch(ARTHA_DENYLIST);
  });

  it('dialog is progressive enhancement: CSS carries layout, no inline styles', () => {
    const css = files.filter((f) => f.endsWith('.css')).map(read).join('');
    expect(css).toMatch(/90dvh/);
    expect(css).toMatch(/safe-area-inset-bottom/);
    expect(css).toMatch(/html:has\(dialog\[open\]\)/);
    expect(home).not.toMatch(/\sstyle=/);
  });
});

describe('resume.pdf', () => {
  const pdf = readFileSync(join(dist, 'resume.pdf'));
  const text = pdf.toString('latin1');
  it('is a valid small PDF', () => {
    expect(pdf.subarray(0, 8).toString('latin1')).toBe('%PDF-1.4');
    expect(text.trimEnd().endsWith('%%EOF')).toBe(true);
    expect(pdf.length).toBeLessThan(2048);
    expect(text).toMatch(/\/BaseFont \/Helvetica/);
  });
  it('xref offsets point at objects', () => {
    const start = Number(/startxref\n(\d+)/.exec(text)![1]);
    expect(text.slice(start, start + 4)).toBe('xref');
    const entries = [...text.slice(start).matchAll(/^(\d{10}) 00000 n $/gm)].map((m) => Number(m[1]));
    entries.forEach((off, i) => expect(text.slice(off).startsWith(`${i + 1} 0 obj`)).toBe(true));
  });
  it('has stripped metadata', () => {
    expect(text).not.toMatch(/\/(Info|Producer|Creator|Author|CreationDate|Metadata)\b/);
  });
  it('extracted text has the placeholder and no phone/email', () => {
    const extracted = [...text.matchAll(/\(([^)]*)\)\s*Tj/g)].map((m) => m[1]).join(' ');
    expect(extracted).toContain('[MOCK] Resume coming soon');
    expect(PHONE_REGEX.test(extracted)).toBe(false);
    expect(EMAIL_REGEX.test(extracted)).toBe(false);
  });
});

describe('JS budget & headers', () => {
  it('first-party JS (files + inline) is <= 10KB gzip', () => {
    const js = files.filter((f) => f.endsWith('.js')).map((f) => readFileSync(f));
    const inline = html.flatMap((f) => inlineScripts(read(f)).map((c) => Buffer.from(c)));
    const total = [...js, ...new Map(inline.map((b) => [b.toString(), b])).values()].reduce((n, b) => n + gzipSync(b).length, 0);
    expect(total).toBeLessThanOrEqual(10 * 1024);
  });

  it('theme script is the first child of <head>', () => {
    for (const f of html) expect(read(f), rel(f)).toMatch(/<head><script>/);
  });

  it('_headers CSP hashes match every inline script and has no unsafe-inline', async () => {
    const headers = read(join(dist, '_headers'));
    expect(headers).not.toMatch(/unsafe-inline|unsafe-eval/);
    for (const f of html) {
      for (const code of inlineScripts(read(f))) {
        const h = `'sha256-${createHash('sha256').update(code).digest('base64')}'`;
        expect(headers, rel(f)).toContain(h);
      }
      expect(read(f)).not.toMatch(/<style\b|\sstyle=/);
    }
    for (const h of ['Strict-Transport-Security', 'X-Content-Type-Options: nosniff', 'Referrer-Policy: strict-origin-when-cross-origin', 'Permissions-Policy']) {
      expect(headers).toContain(h);
    }
    expect(headers).toMatch(/https:\/\/:project\.pages\.dev\/\*\n\s+X-Robots-Tag: noindex/);
  });

  it('declares color-scheme and a preloaded font', () => {
    const t = read(join(dist, 'index.html'));
    expect(t).toContain('<meta name="color-scheme" content="light dark">');
    expect(t).toMatch(/rel="preload"[^>]*as="font"|as="font"[^>]*rel="preload"/);
  });
});

describe('PR 4: OG images', () => {
  const slugs = ['home', 'covalenbridge', 'nirman', 'artha-ai', 'niyat'];
  const MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

  it.each(slugs)('og/%s.png is a 1200x630 PNG under 300KB', (slug) => {
    const png = readFileSync(join(dist, `og/${slug}.png`));
    expect(png.subarray(0, 8).equals(MAGIC)).toBe(true);
    expect(png.subarray(12, 16).toString('latin1')).toBe('IHDR');
    expect(png.readUInt32BE(16)).toBe(1200);
    expect(png.readUInt32BE(20)).toBe(630);
    expect(png.length).toBeLessThan(300 * 1024);
  });

  it('emits exactly the five OG images', () => {
    expect(files.filter((f) => f.includes('/og/')).map(rel).sort()).toEqual(slugs.map((s) => `/og/${s}.png`).sort());
  });

  it('every page references its own content-hashed OG image (v = sha256 of the PNG bytes)', () => {
    const pages: [string, string][] = [['index.html', 'home'], ...slugs.slice(1).map((s): [string, string] => [`projects/${s}/index.html`, s])];
    for (const [page, slug] of pages) {
      const t = read(join(dist, page));
      const png = readFileSync(join(dist, `og/${slug}.png`));
      const v = createHash('sha256').update(png).digest('hex').slice(0, 10);
      const url = `https://siddharthaudatala.com/og/${slug}.png?v=${v}`;
      expect(t, page).toContain(`<meta property="og:image" content="${url}">`);
      expect(t, page).toContain(`<meta name="twitter:image" content="${url}">`);
    }
  });
});

describe('PR 4: SEO meta', () => {
  const pages: [string, string][] = [['index.html', '/'], ...['covalenbridge', 'nirman', 'artha-ai', 'niyat'].map((s): [string, string] => [`projects/${s}/index.html`, `/projects/${s}/`])];
  it.each(pages)('%s has canonical == final URL and full og/twitter tags', (page, path) => {
    const t = read(join(dist, page));
    const url = `https://siddharthaudatala.com${path}`;
    expect(t).toContain(`<link rel="canonical" href="${url}">`);
    expect(t).toContain(`<meta property="og:url" content="${url}">`);
    expect(t.match(/<link rel="canonical"/g)?.length).toBe(1);
    for (const needle of [
      '<meta property="og:title"', '<meta property="og:description"', '<meta property="og:type"', '<meta property="og:site_name"',
      '<meta property="og:image:width" content="1200">', '<meta property="og:image:height" content="630">',
      '<meta property="og:image:type" content="image/png">', '<meta name="twitter:card" content="summary_large_image">',
    ]) expect(t, needle).toContain(needle);
    expect(t).toMatch(/<meta property="og:image:alt" content="[^"]{5,}">/);
    expect(t).toMatch(/<meta name="description" content="[^"]+">/);
    expect(t).not.toContain('noindex');
    // zero redirects: canonical uses the trailing-slash form the directory output serves.
    expect(files).toContain(join(dist, page));
  });

  it('404 is noindex with no canonical/OG', () => {
    const t = read(join(dist, '404.html'));
    expect(t).toContain('<meta name="robots" content="noindex">');
    expect(t).not.toContain('rel="canonical"');
    expect(t).not.toContain('og:image');
  });

  it('sitemap.xml lists exactly the 5 indexable final URLs', () => {
    const xml = read(join(dist, 'sitemap.xml'));
    expect(xml).toMatch(/^<\?xml version="1.0" encoding="UTF-8"\?>/);
    expect([...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1])).toEqual(pages.map(([, p]) => `https://siddharthaudatala.com${p}`));
    expect(xml).not.toContain('404');
  });

  it('robots.txt allows crawling and points at the sitemap', () => {
    const txt = read(join(dist, 'robots.txt'));
    expect(txt).toContain('User-agent: *');
    expect(txt).toContain('Allow: /');
    expect(txt).toContain('Sitemap: https://siddharthaudatala.com/sitemap.xml');
    expect(txt).not.toMatch(/Disallow:\s*\/\s*$/m);
  });
});

describe('PR 4: JSON-LD hygiene', () => {
  const blocks = html.flatMap((f) => jsonLd(read(f)).map((b) => ({ f: rel(f), b })));
  const walkJson = (v: unknown, visit: (k: string, val: unknown) => void) => {
    if (Array.isArray(v)) v.forEach((x) => walkJson(x, visit));
    else if (v && typeof v === 'object') for (const [k, val] of Object.entries(v)) { visit(k, val); walkJson(val, visit); }
  };

  it('homepage has exactly one valid Person block; no other page has JSON-LD', () => {
    expect(blocks.map((b) => b.f)).toEqual(['/index.html']);
    const data = JSON.parse(blocks[0]!.b);
    expect(data['@context']).toBe('https://schema.org');
    expect(data['@type']).toBe('Person');
    expect(data.name).toBe('Siddhartha Udatala');
    expect(data.url).toBe('https://siddharthaudatala.com/');
    expect(data.image).toMatch(/^https:\/\/siddharthaudatala\.com\/og\/home\.png\?v=[0-9a-f]{10}$/);
  });

  it('has no email/telephone keys, no phone/email/mailto/tel values', () => {
    expect(blocks.length).toBeGreaterThan(0);
    for (const { b } of blocks) {
      walkJson(JSON.parse(b), (k, v) => {
        expect(k.toLowerCase()).not.toMatch(/^(email|telephone|faxnumber|contactpoint)$/);
        if (typeof v === 'string') {
          expect(v).not.toMatch(EMAIL_REGEX);
          expect(PHONE_REGEX.test(v)).toBe(false);
          expect(v).not.toMatch(/^(mailto|tel):/i);
        }
      });
      expect(b).not.toMatch(/hello@|mailto:|tel:/i);
      expect(PHONE_REGEX.test(b)).toBe(false);
    }
  });

  it('JSON-LD is part of the scans: a phone planted in a block would be caught', () => {
    const planted = '<html><script type="application/ld+json">{"x":"+1 (416) 555-0199"}</script><script>var a=1</script></html>';
    expect(LD_OPEN.test(planted)).toBe(true);
    expect(PHONE_REGEX.test(stripCode(planted))).toBe(true);
    expect(stripCode('<script>var a="+1 (416) 555-0199"</script>')).toBe('');
  });
});

describe('PR 4: analytics is a no-op without a token', () => {
  it('no beacon, no third-party hosts in HTML or CSP (default build)', () => {
    if (process.env.PUBLIC_CF_ANALYTICS_TOKEN) return; // token builds are covered by the CSP assertions below
    for (const f of html) expect(read(f), rel(f)).not.toMatch(/cloudflareinsights|data-cf-beacon/);
    expect(read(join(dist, '_headers'))).not.toContain('cloudflareinsights');
  });
  it('with a token: beacon is a same-document external script and the CSP allows exactly its hosts', () => {
    if (!process.env.PUBLIC_CF_ANALYTICS_TOKEN) return;
    const headers = read(join(dist, '_headers'));
    expect(headers).toContain('script-src \'self\'');
    expect(headers).toMatch(/script-src[^;]*https:\/\/static\.cloudflareinsights\.com/);
    expect(headers).toMatch(/connect-src 'self' https:\/\/cloudflareinsights\.com/);
    expect(read(join(dist, 'index.html'))).toContain('src="https://static.cloudflareinsights.com/beacon.min.js"');
  });
});

describe('PR 4: How I build diagram markup', () => {
  const t = read(join(dist, 'index.html'));
  const section = /<section id="how-i-build"[\s\S]*?<\/section>/.exec(t)![0];
  it('has the five team nodes in order and the five loop steps as semantic lists', () => {
    expect([...section.matchAll(/<p class="flow-label">([^<]+)</g)].map((m) => m[1])).toEqual(['Siddhu', 'Neon / Niyat', 'Claude Opus', 'Claude Sonnet', 'Cheaper models']);
    expect([...section.matchAll(/<\/span>([A-Z][a-z]+)<\/p><p class="loop-note"/g)].map((m) => m[1])).toEqual(['Debate', 'Consensus', 'Build', 'Review', 'Merge']);
    expect(section.match(/<ol class="flow/g)?.length).toBe(1);
  });
  it('connectors are decorative inline SVG (aria-hidden, token-coloured, no <img>)', () => {
    expect(section.match(/<svg class="conn"[^>]*aria-hidden="true"/g)?.length).toBe(4);
    expect(section).not.toMatch(/<img|<image|fill="#|stroke="#/);
  });
});
