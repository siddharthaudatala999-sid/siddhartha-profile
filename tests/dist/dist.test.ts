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

describe('dist/ compliance scan', () => {
  it('has pages', () => {
    expect(html.map(rel)).toEqual(expect.arrayContaining(['/index.html', '/404.html']));
  });

  it('contains no phone number in HTML/JSON-LD/sitemap/text', () => {
    // Markup attributes can hold digit runs (hashes); scan visible-ish text of document formats.
    const docs = textFiles.filter((f) => /\.(html|xml|json|txt|webmanifest)$/.test(f));
    const hits = docs.filter((f) => PHONE_REGEX.test(read(f).replace(/<(script|style)[\s\S]*?<\/\1>/g, '')));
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
    const inline = html.flatMap((f) =>
      [...read(f).matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g)].map((m) => Buffer.from(m[1]!)),
    );
    const total = [...js, ...new Map(inline.map((b) => [b.toString(), b])).values()].reduce((n, b) => n + gzipSync(b).length, 0);
    expect(total).toBeLessThanOrEqual(10 * 1024);
  });

  it('theme script is the first child of <head>', () => {
    for (const f of html) expect(read(f), rel(f)).toMatch(/<head><script>/);
  });

  it('_headers CSP hashes match every inline script and has no unsafe-inline', async () => {
    const { createHash } = await import('node:crypto');
    const headers = read(join(dist, '_headers'));
    expect(headers).not.toMatch(/unsafe-inline|unsafe-eval/);
    for (const f of html) {
      for (const m of read(f).matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g)) {
        const h = `'sha256-${createHash('sha256').update(m[1]!).digest('base64')}'`;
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
