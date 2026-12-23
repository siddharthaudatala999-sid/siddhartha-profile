import { createHash } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parse, parseDocument, type Node } from 'yaml';
import { findMocks } from '../../scripts/mock-audit';
import { ARTHA_DENYLIST, COVALEN_DENYLIST, DISCLAIMER, EMAIL_REGEX, PHONE_REGEX } from '../../src/lib/compliance';
import { dist, distFiles, read, root, TEXT_EXT } from '../helpers';
import { scanPdf } from '../pdf';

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
  const scan = scanPdf(pdf); // handles uncompressed (placeholder) and /FlateDecode (real resume) streams
  const extracted = scan.text.join('\n');
  const placeholder = extracted.includes('[MOCK]');

  it('is a valid PDF (placeholder stays tiny; a real resume may be larger)', () => {
    expect(pdf.subarray(0, 5).toString('latin1')).toBe('%PDF-');
    expect(text).toMatch(/^%PDF-1\.[0-7]/);
    expect(text.trimEnd().endsWith('%%EOF')).toBe(true);
    expect(pdf.length).toBeLessThan(placeholder ? 2048 : 2 * 1024 * 1024);
  });
  it('xref offsets point at objects (classic xref tables)', () => {
    const start = Number(/startxref\r?\n(\d+)/.exec(text)![1]);
    if (text.slice(start, start + 4) !== 'xref') return; // xref streams (PDF 1.5+) carry no table to verify
    const entries = [...text.slice(start).matchAll(/^(\d{10}) \d{5} n ?\r?$/gm)].map((m) => Number(m[1]));
    expect(entries.length).toBeGreaterThan(0);
    entries.forEach((off) => expect(text.slice(off)).toMatch(/^\d+ 0 obj/));
  });
  it('placeholder: base-14 font and stripped metadata', () => {
    if (!placeholder) return;
    expect(text).toMatch(/\/BaseFont \/Helvetica/);
    expect(text).not.toMatch(/\/(Info|Producer|Creator|Author|CreationDate|Metadata)\b/);
  });
  it('extracts real text (an empty extraction would make the leak scan meaningless)', () => {
    expect(extracted.replace(/\s/g, '').length).toBeGreaterThan(10);
    if (placeholder) expect(extracted).toContain('[MOCK] Resume coming soon');
  });
  it('contains no phone number or email in extracted text, dictionaries, Info or link annotations', () => {
    for (const t of [...scan.text, scan.outside]) {
      expect(PHONE_REGEX.test(t)).toBe(false);
      expect(EMAIL_REGEX.test(t)).toBe(false);
      expect(t).not.toMatch(/mailto:|tel:/i);
    }
  });
});

describe('JS budget & headers', () => {
  it('first-party public JS (files + inline, excluding /admin/) is <= 10KB gzip', () => {
    const publicHtml = html.filter((f) => !rel(f).startsWith('/admin/'));
    const referencedJs = new Set<string>();
    // A script counts with everything it imports: shared code lands in a file of its own that no page names.
    const count = (p: string) => {
      if (!files.includes(p) || referencedJs.has(p)) return;
      referencedJs.add(p);
      for (const m of read(p).matchAll(/["']\.\/([^"']+\.js)["']/g)) count(join(p, '..', m[1]!));
    };
    for (const f of publicHtml) {
      for (const m of read(f).matchAll(/<script[^>]+src="([^"]+\.js)"/g)) count(join(dist, m[1]!.replace(/^\//, '')));
    }
    const js = [...referencedJs].map((f) => readFileSync(f));
    const inline = publicHtml.flatMap((f) => inlineScripts(read(f)).map((c) => Buffer.from(c)));
    const total = [...js, ...new Map(inline.map((b) => [b.toString(), b])).values()].reduce((n, b) => n + gzipSync(b).length, 0);
    expect(total).toBeLessThanOrEqual(10 * 1024);
  });

  it('built-in /admin/ is noindex, nofollow, no-store, and unlinked from public pages', () => {
    const adminHtml = read(join(dist, 'admin/index.html'));
    expect(adminHtml).toContain('<meta name="robots" content="noindex, nofollow">');
    const headers = read(join(dist, '_headers'));
    expect(headers).toMatch(/\/admin\/\*\n\s+X-Robots-Tag: noindex, nofollow\n\s+Cache-Control: no-store/);
    for (const f of html.filter((x) => !rel(x).startsWith('/admin/'))) {
      expect(read(f), rel(f)).not.toContain('/admin');
    }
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
    // Regression guard (F-003): duplicate path patterns in Cloudflare _headers overwrite earlier blocks.
    const patterns = headers
      .split('\n')
      .map((l) => l.trimEnd())
      .filter((l) => l.length > 0 && !l.startsWith('#') && !/^\s/.test(l));
    expect(new Set(patterns).size, 'Duplicate path rule in dist/_headers').toBe(patterns.length);
  });

  it('is hidden from search engines exactly while a placeholder is left (D12)', () => {
    const everywhere = /^\/\*\n((?:[ \t]+.*\n)+)/m.exec(read(join(dist, '_headers')))![1]!;
    const left = findMocks(parseDocument(readFileSync(join(root, 'src/content/profile.yaml'), 'utf8')).contents as Node).length > 0
      || readFileSync(join(root, 'public/resume.pdf')).includes('[MOCK]');
    expect(/X-Robots-Tag: noindex/.test(everywhere)).toBe(left);
  });

  it('declares color-scheme and a preloaded font', () => {
    const t = read(join(dist, 'index.html'));
    expect(t).toContain('<meta name="color-scheme" content="light dark">');
    expect(t).toMatch(/rel="preload"[^>]*as="font"|as="font"[^>]*rel="preload"/);
  });
});

describe('PR 4: OG images', () => {
  // The homepage picture holds a photo, so it is a JPEG; the project cards are PNG.
  const slugs = ['covalenbridge', 'nirman', 'artha-ai', 'niyat'];
  const pictures = ['home.jpg', ...slugs.map((s) => `${s}.png`)];
  const MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

  it.each(slugs)('og/%s.png is a 1200x630 PNG under 300KB', (slug) => {
    const png = readFileSync(join(dist, `og/${slug}.png`));
    expect(png.subarray(0, 8).equals(MAGIC)).toBe(true);
    expect(png.subarray(12, 16).toString('latin1')).toBe('IHDR');
    expect(png.readUInt32BE(16)).toBe(1200);
    expect(png.readUInt32BE(20)).toBe(630);
    expect(png.length).toBeLessThan(300 * 1024);
  });

  it('og/home.jpg is a 1200x630 JPEG under 300KB', () => {
    const jpg = readFileSync(join(dist, 'og/home.jpg'));
    expect(jpg.subarray(0, 3).toString('hex')).toBe('ffd8ff');
    // The size stands in the frame header (SOF0 or SOF2), after a length and a bit depth.
    let at = 2;
    while (jpg[at + 1] !== 0xc0 && jpg[at + 1] !== 0xc2) at += 2 + jpg.readUInt16BE(at + 2);
    expect([jpg.readUInt16BE(at + 7), jpg.readUInt16BE(at + 5)]).toEqual([1200, 630]);
    expect(jpg.length).toBeLessThan(300 * 1024);
    expect(jpg.includes('Exif')).toBe(false); // no camera or place data from the photo
  });

  it('emits exactly the five OG images', () => {
    expect(files.filter((f) => f.includes('/og/')).map(rel).sort()).toEqual(pictures.map((p) => `/og/${p}`).sort());
  });

  it('the address of the old share picture leads to the new one, and no redirect hides a file', () => {
    const rules = read(join(dist, '_redirects')).split('\n').filter((l) => l.trim() && !l.startsWith('#')).map((l) => l.trim().split(/\s+/));
    expect(rules).toContainEqual(['/og/home.png', '/og/home.jpg', '301']);
    for (const [from, to] of rules) {
      expect(existsSync(join(dist, from!)), `${from} is a file, the redirect would hide it`).toBe(false);
      expect(existsSync(join(dist, to!)), `${to} is not in the build`).toBe(true);
    }
  });

  it('every page references its own content-hashed OG image (v = sha256 of the image bytes)', () => {
    const pages: [string, string][] = [['index.html', 'home.jpg'], ...slugs.map((s): [string, string] => [`projects/${s}/index.html`, `${s}.png`])];
    for (const [page, picture] of pages) {
      const t = read(join(dist, page));
      const v = createHash('sha256').update(readFileSync(join(dist, 'og', picture))).digest('hex').slice(0, 10);
      const url = `https://siddharthaudatala.com/og/${picture}?v=${v}`;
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
      `<meta property="og:image:type" content="image/${path === '/' ? 'jpeg' : 'png'}">`, '<meta name="twitter:card" content="summary_large_image">',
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
    expect(data.image).toMatch(/^https:\/\/siddharthaudatala\.com\/og\/home\.jpg\?v=[0-9a-f]{10}$/);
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
    expect([...section.matchAll(/<p class="flow-label">([^<]+)</g)].map((m) => m[1])).toEqual(['Siddhu (me)', 'Neon', 'Claude Opus', 'Claude Sonnet', 'Cheaper models']);
    expect([...section.matchAll(/<p class="loop-label">([^<]+)<\/p>/g)].map((m) => m[1])).toEqual(['Debate', 'Consensus', 'Build', 'Review', 'Go live']);
    expect(section.match(/<ol class="flow/g)?.length).toBe(1);
  });
  it('connectors and faces are decoration: hidden or with an empty alt text, and coloured by tokens', () => {
    expect(section.match(/<span class="conn" aria-hidden="true"/g)?.length).toBe(4);
    const faces = section.match(/<img[^>]*>/g) ?? [];
    expect(faces.length).toBe(5);
    for (const img of faces) expect(img).toMatch(/\salt(=""|\s|>)/);
    expect(section).not.toMatch(/<image|fill="#|stroke="#/);
  });
});

describe('PR 5: contact, booking facade, email popover, footer', () => {
  const t = read(join(dist, 'index.html'));
  const contact = /<section id="contact"[\s\S]*?<\/section>/.exec(t)![0];
  const cal = /cal\.com/;

  it('booking cards are buttons with aria-expanded=false and aria-controls pointing at hidden panels', () => {
    const buttons = [...contact.matchAll(/<button[^>]*data-book="(\d+)"[^>]*>/g)];
    expect(buttons.map((b) => b[1])).toEqual(['15', '30']);
    for (const [tag, id] of buttons) {
      expect(tag).toContain('aria-expanded="false"');
      expect(tag).toContain(`aria-controls="book-${id}"`);
      expect(contact).toMatch(new RegExp(`<div id="book-${id}"[^>]*\\shidden`));
    }
  });

  it('is a 0KB facade: no iframe, no cal.com script/embed, no Cal embed.js reference anywhere in dist', () => {
    expect(t).not.toMatch(/<iframe/i);
    for (const f of textFiles) expect(read(f), rel(f)).not.toMatch(/embed\.js|app\.cal\.com/);
    const headers = read(join(dist, '_headers'));
    if (/data-cal-src=/.test(contact)) {
      // Configured: iframe is mounted by JS on click only; the build allows exactly Cal.com framing.
      expect([...contact.matchAll(/data-cal-src="(https:\/\/cal\.com\/[^"]+\?embed=true)"/g)].length).toBe(2);
      expect(headers).toMatch(/frame-src [^;]*https:\/\/cal\.com https:\/\/\*\.cal\.com/);
      expect(contact).not.toContain('Scheduling is not connected yet');
    } else {
      // Unconfigured/[MOCK]: placeholder + generic same-tab link, and no CSP allowance for framing.
      expect(contact).toContain('Scheduling is not connected yet');
      expect([...contact.matchAll(/<a[^>]*href="(https:\/\/cal\.com\/)"[^>]*>Open in Cal\.com/g)].length).toBe(2);
      if (!process.env.PUBLIC_TURNSTILE_SITEKEY) expect(headers).toContain("frame-src 'none'");
    }
    expect(contact).not.toMatch(/Open in Cal\.com[^<]*<[^>]*target=|<a[^>]*target=[^>]*>Open in Cal\.com/); // same tab
  });

  it('booking.ts never mounts on intersection and never loads embed.js', () => {
    const src = readFileSync(join(root, 'src/scripts/booking.ts'), 'utf8');
    expect(src).not.toMatch(/IntersectionObserver|mouseenter|pointerenter|focusin/);
    expect(src).toMatch(/createElement\('iframe'\)/);
    expect(src).not.toMatch(/embed\.js|createElement\('script'\)/);
    expect(cal.test(src)).toBe(false); // the origin is build-time data, not hard-coded in JS
  });

  it('form: labelled fields, topic select, aria-hidden honeypot, hidden until JS, no Turnstile unless configured', () => {
    expect(contact).toMatch(/<form id="contact-form"[^>]*\shidden/);
    for (const label of ['Name', 'Email', 'Topic', 'Message']) expect(contact).toMatch(new RegExp(`<label for="[^"]+">${label}</label>`));
    expect(contact.match(/<option value="/g)?.length).toBe(6);
    expect(contact).toMatch(/<div class="hp" aria-hidden="true">[\s\S]*name="company_url"[^>]*tabindex="-1"[^>]*autocomplete="off"/);
    if (!process.env.PUBLIC_TURNSTILE_SITEKEY) {
      expect(contact).not.toContain('data-sitekey');
      expect(t).not.toContain('challenges.cloudflare.com');
    }
  });

  it('every public page has a footer with LinkedIn, GitHub, Email and /resume.pdf, and no tel: link', () => {
    for (const f of html.filter((x) => !rel(x).startsWith('/admin/'))) {
      const page = read(f);
      const footer = /<footer[\s\S]*?<\/footer>/.exec(page)?.[0] ?? '';
      expect(footer, rel(f)).toMatch(/aria-label="LinkedIn"/);
      expect(footer, rel(f)).toMatch(/aria-label="GitHub"/);
      expect(footer, rel(f)).toMatch(/<a[^>]*href="\/#contact"[^>]*aria-label="Email"/);
      expect(footer, rel(f)).toMatch(/<a[^>]*href="\/resume\.pdf"[^>]*>Resume \(PDF\)<\/a>/);
      expect(page).not.toMatch(/href="tel:/);
    }
  });

  it('email popover: no-JS #contact fallback links, address only as split fragments, no raw email or mailto', () => {
    const header = /<header[\s\S]*?<\/header>/.exec(t)![0];
    expect(header).toMatch(/<a[^>]*href="#contact"[^>]*aria-label="Email"[^>]*data-mail-trigger="mail-header"/);
    expect(t).toMatch(/id="mail-header"[^>]*data-u="[^"@]+" data-d="[^"@.]+" data-t="[^"@.]+"[^>]*hidden/);
    expect(t).toMatch(/aria-live="polite" data-mail-status/);
    expect(t).not.toMatch(/mailto:/);
    expect(t).not.toMatch(EMAIL_REGEX);
  });

  it('CSP: only self by default, frame-src none, no third-party hosts', () => {
    const headers = read(join(dist, '_headers'));
    if (!process.env.PUBLIC_TURNSTILE_SITEKEY) expect(headers).not.toContain('challenges.cloudflare.com');
    expect(headers).toMatch(/connect-src 'self'/);
    expect(headers).toMatch(/form-action 'self'/);
  });

  it('the Pages Function is not part of the static output', () => {
    expect(files.filter((f) => f.includes('/api/') || f.includes('functions')).map(rel)).toEqual([]);
  });
});
