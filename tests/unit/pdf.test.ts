import { deflateSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { scanPdf } from '../pdf';
import { MAX_STREAM_BYTES, resumeProblem, scanPdfBytes } from '../../src/lib/pdf-scan';
import { EMAIL_REGEX, PHONE_REGEX } from '../../src/lib/compliance';

/** Builds a tiny PDF whose single content stream is `content`, optionally Flate-compressed. */
function pdf(content: string, opts: { flate?: boolean; extraObjs?: string[]; info?: string } = {}) {
  const body = opts.flate ? deflateSync(Buffer.from(content, 'latin1')) : Buffer.from(content, 'latin1');
  const filter = opts.flate ? ' /Filter /FlateDecode' : '';
  const parts: Buffer[] = [Buffer.from('%PDF-1.7\n1 0 obj\n<< /Type /Catalog >>\nendobj\n', 'latin1')];
  parts.push(Buffer.from(`2 0 obj\n<< /Length ${body.length}${filter} >>\nstream\n`, 'latin1'), body, Buffer.from('\nendstream\nendobj\n', 'latin1'));
  for (const o of opts.extraObjs ?? []) parts.push(Buffer.from(o, 'latin1'));
  if (opts.info) parts.push(Buffer.from(opts.info, 'latin1'));
  parts.push(Buffer.from('trailer\n<< /Root 1 0 R >>\n%%EOF\n', 'latin1'));
  return Buffer.concat(parts);
}
const textOf = (b: Buffer) => scanPdf(b).text.join('\n');

describe('scanPdf', () => {
  const content = 'BT /F1 12 Tf 72 700 Td (Hello \\(world\\) \\101) Tj ET';

  it('reads uncompressed streams', () => {
    expect(textOf(pdf(content))).toContain('Hello (world) A');
  });

  it('reads compressed /FlateDecode streams identically', () => {
    const flate = pdf(content, { flate: true });
    expect(flate.toString('latin1')).toContain('/FlateDecode');
    expect(flate.toString('latin1')).not.toContain('Hello');
    expect(textOf(flate)).toContain('Hello (world) A');
  });

  it('catches a phone number or email inside a compressed stream (raw bytes alone would miss it)', () => {
    const leaky = pdf('BT (Call me: +1 416 555 0199 or ada@example.com) Tj ET', { flate: true });
    const t = textOf(leaky);
    expect(PHONE_REGEX.test(t)).toBe(true);
    expect(EMAIL_REGEX.test(t)).toBe(true);
    expect(PHONE_REGEX.test(leaky.toString('latin1'))).toBe(false);
  });

  it('joins TJ arrays across kerning gaps so a split number is still found', () => {
    const t = textOf(pdf('BT [(416) -20 (-555) 30 (-0199)] TJ ET', { flate: true }));
    expect(t).toContain('416-555-0199');
    expect(PHONE_REGEX.test(t)).toBe(true);
  });

  it('decodes hex strings through a ToUnicode CMap (CID fonts)', () => {
    const cmap = 'begincmap\n2 beginbfchar\n<0001> <0034>\n<0002> <0031>\nendbfchar\n1 beginbfrange\n<0003> <0005> <0036>\nendbfrange\nendcmap';
    const cm = deflateSync(Buffer.from(cmap, 'latin1'));
    const withCmap = Buffer.concat([
      pdf('BT <00010002000300040005> Tj ET', { flate: true }),
      Buffer.from(`3 0 obj\n<< /Length ${cm.length} /Filter /FlateDecode >>\nstream\n`, 'latin1'),
      cm,
      Buffer.from('\nendstream\nendobj\n', 'latin1'),
    ]);
    expect(scanPdf(withCmap).text.some((t) => t.includes('41678'))).toBe(true);
  });

  it('exposes non-stream text (annotations, Info) separately', () => {
    const p = pdf(content, { info: '9 0 obj\n<< /A << /URI (mailto:ada@example.com) >> >>\nendobj\n' });
    expect(EMAIL_REGEX.test(scanPdf(p).outside)).toBe(true);
    expect(scanPdf(p).outside).not.toContain('Hello');
  });

  it('refuses filters it cannot decode instead of silently extracting nothing', () => {
    const odd = Buffer.from('%PDF-1.7\n2 0 obj\n<< /Length 4 /Filter /ASCII85Decode >>\nstream\n87cUR\nendstream\nendobj\n%%EOF\n', 'latin1');
    expect(() => scanPdf(odd)).toThrow(/unsupported PDF stream filter/);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// PR 6 security regressions (P1-1, P1-3). Payloads come from .council/pr6-pocs/. Every case runs against BOTH scanners:
// tests/pdf.ts (node:zlib, gates dist/resume.pdf in CI) and src/lib/pdf-scan.ts (Web APIs, gates /admin uploads).
// ---------------------------------------------------------------------------------------------------------------------
const enc = (t: string) => new TextEncoder().encode(t);
const obj = (n: number, dict: string, body: string | Buffer) => {
  const b = typeof body === 'string' ? Buffer.from(body, 'latin1') : body;
  return Buffer.concat([Buffer.from(`${n} 0 obj\n<< ${dict} /Length ${b.length} >>\nstream\n`, 'latin1'), b, Buffer.from('\nendstream\nendobj\n', 'latin1')]);
};
const doc = (...parts: Array<string | Buffer>) => Buffer.concat([Buffer.from('%PDF-1.4\n'), ...parts.map((p) => (typeof p === 'string' ? Buffer.from(p, 'latin1') : p)), Buffer.from('%%EOF\n')]);
const PAGE = obj(4, '', 'BT /F1 12 Tf (Siddhartha Udatala Resume Toronto) Tj ET q /Fm1 Do Q');
const FORM_DICT = '/Type /XObject /Subtype /Form /BBox [0 0 600 800]';

/** Both scanners, so the node copy and the Worker copy cannot drift apart. */
async function both(pdfBytes: Buffer) {
  const node = scanPdf(pdfBytes);
  const web = await scanPdfBytes(new Uint8Array(pdfBytes));
  return { node, web, problem: await resumeProblem(new Uint8Array(pdfBytes)) };
}
const PHONE_MSG = /phone number/;
const EMAIL_MSG = /email address/;

describe('P1-1: Form XObjects and metadata are scanned (PoC c)', () => {
  it('rejects a phone number inside a /Subtype /Form XObject; the same text in page content is rejected too', async () => {
    const form = obj(5, FORM_DICT, 'BT /F1 12 Tf (Call +1 416-555-0199) Tj ET');
    const r = await both(doc(PAGE, form));
    expect(PHONE_REGEX.test(r.node.text.join('\n'))).toBe(true);
    expect(PHONE_REGEX.test(r.web.text.join('\n'))).toBe(true);
    expect(r.problem).toMatch(PHONE_MSG);
    expect(await resumeProblem(enc(doc(obj(4, '', 'BT (Call +1 416-555-0199) Tj ET')).toString('latin1')))).toMatch(PHONE_MSG);
  });

  it('still finds the Form when its dictionary has a nested /Resources dict before /Subtype, and when it is compressed', async () => {
    const dict = '/Type /XObject /Resources << /Font << /F1 9 0 R >> >> /Subtype /Form /Filter /FlateDecode /BBox [0 0 1 1]';
    const form = obj(5, dict, deflateSync(Buffer.from('BT (Call +1 416-555-0199) Tj ET')));
    expect((await both(doc(PAGE, form))).problem).toMatch(PHONE_MSG);
  });

  it('rejects an email in uncompressed XMP /Metadata, including one hidden behind character references', async () => {
    for (const email of ['ada@example.com', 'ada&#64;example.com', 'ada&#x40;example&#46;com']) {
      const xmp = obj(6, '/Type /Metadata /Subtype /XML', `<x:xmpmeta><rdf:li>${email}</rdf:li></x:xmpmeta>`);
      const r = await both(doc(PAGE, obj(5, FORM_DICT, 'BT (Header) Tj ET'), xmp));
      expect(EMAIL_REGEX.test(r.node.outside), email).toBe(true);
      expect(r.problem, email).toMatch(EMAIL_MSG);
    }
  });

  it('rejects a compressed XMP stream', async () => {
    const xmp = obj(6, '/Type /Metadata /Subtype /XML /Filter /FlateDecode', deflateSync(Buffer.from('<dc:creator>ada@example.com</dc:creator>')));
    expect((await both(doc(PAGE, xmp))).problem).toMatch(EMAIL_MSG);
  });

  it('rejects an email or phone in the Info dictionary written as a hex string, UTF-16BE hex, or octal-escaped UTF-16BE literal', async () => {
    const hex = (t: string) => Buffer.from(t, 'latin1').toString('hex');
    const utf16 = (t: string) => 'FEFF' + [...t].map((c) => c.charCodeAt(0).toString(16).padStart(4, '0')).join('');
    const octal = '(\\376\\377' + [...'ada@example.com'].map((c) => '\\000' + c).join('') + ')';
    const infos: Array<[string, string]> = [
      ['hex email', `<</Author <${hex('ada@example.com')}>>>`],
      ['utf16 hex email', `<</Author <${utf16('ada@example.com')}>>>`],
      ['octal utf16 literal email', `<</Author ${octal}>>`],
      ['utf16 hex phone', `<</Subject <${utf16('Call +1 416-555-0199')}>>>`],
      ['hex tel URI', `<</A <</URI <${hex('tel:+14165550199')}>>>>>`],
    ];
    for (const [name, info] of infos) {
      const r = await both(doc(PAGE, `9 0 obj\n${info}\nendobj\n`));
      expect(r.problem, name).not.toBeNull();
      expect(r.node.outside, name).toBe(r.web.outside);
    }
  });

  it('does not reject a clean resume: benign XMP (uuids, dates), image streams, an /ID and a UTF-16 title', async () => {
    const xmp = obj(6, '/Type /Metadata /Subtype /XML', '<x:xmpmeta xmp:CreateDate="2026-12-17T10:00:00-05:00" xmpMM:InstanceID="uuid:3f2a1b6c-9d4e-4f50-8a71-123456789abc"/>');
    const img = obj(7, '/Type /XObject /Subtype /Image /Width 1 /Height 1', Buffer.from('call +1 416-555-0199 pixels', 'latin1'));
    const info = `9 0 obj\n<</Title <FEFF00520065007300750 06D0065>/Producer (Typst 0.12)/CreationDate (D:20261217100000-05'00')>>\nendobj\ntrailer\n<</ID [<0A1B2C3D4E5F0A1B2C3D4E5F0A1B2C3D><0A1B2C3D4E5F0A1B2C3D4E5F0A1B2C3D>]>>\n`;
    const r = await both(doc(PAGE, obj(5, FORM_DICT, 'BT (Education) Tj ET'), xmp, img, info));
    expect(r.problem).toBeNull();
  });

  it('reads a TJ array containing a balanced nested literal instead of silently dropping it', async () => {
    const page = obj(4, '', 'BT [(Call) -20 (x \\(y\\)) 30 (a(b)c)] TJ ET');
    const r = await both(doc(page));
    expect(r.node.text.join('')).toContain('a(b)c');
    expect(r.web.text.join('')).toContain('a(b)c');
  });
});

describe('P1-3: the scanner cannot be exhausted (PoCs d, e, i)', () => {
  const fast = async (n: number) => {
    const body = 'BT [' + '(a)'.repeat(n) + '] ET BT [' + '(a)'.repeat(n) + '] TJ ET'; // PoC (no TJ: regex must fail fast) + a real TJ
    const p = doc(obj(4, '', body));
    const t0 = performance.now();
    scanPdf(p);
    const nodeMs = performance.now() - t0;
    const t1 = performance.now();
    await scanPdfBytes(new Uint8Array(p));
    return { nodeMs, webMs: performance.now() - t1 };
  };

  it('TJ regex is linear: 40 tokens (was ~hours) and 5000 tokens finish well under 50 ms / 250 ms', async () => {
    const small = await fast(40);
    expect(small.nodeMs).toBeLessThan(50);
    expect(small.webMs).toBeLessThan(50);
    const big = await fast(5000);
    expect(big.nodeMs).toBeLessThan(250);
    expect(big.webMs).toBeLessThan(250);
  });

  it('findStreams is linear when streams have no "<<" / " obj" before them (PoC i; was 11 s at ~740 KB)', async () => {
    const p = Buffer.from('%PDF-1.4\n' + 'stream\nx\nendstream\n'.repeat(40_000), 'latin1');
    const t0 = performance.now();
    await scanPdfBytes(new Uint8Array(p));
    scanPdf(p);
    expect(performance.now() - t0).toBeLessThan(1500);
  });

  it('an unterminated run of BT markers is linear', async () => {
    const p = doc(obj(4, '', 'BT '.repeat(300_000)));
    const t0 = performance.now();
    await scanPdfBytes(new Uint8Array(p));
    scanPdf(p);
    expect(performance.now() - t0).toBeLessThan(1500);
  });

  it('a single stream that inflates past the cap fails closed in both scanners (PoC e, 48 MB of zeros as ~48 KB)', async () => {
    const zeros = deflateSync(Buffer.alloc(MAX_STREAM_BYTES * 3));
    expect(zeros.length).toBeLessThan(100_000);
    const bomb = doc(obj(4, '/Filter /FlateDecode', zeros));
    expect(() => scanPdf(bomb)).toThrow();
    await expect(scanPdfBytes(new Uint8Array(bomb))).rejects.toThrow(/too large/);
    expect(await resumeProblem(new Uint8Array(bomb))).toMatch(/could not be read/);
  });

  it('many streams that are each under the cap but exceed the total budget fail closed', async () => {
    const z = deflateSync(Buffer.alloc(MAX_STREAM_BYTES - 1024));
    const bomb = doc(...[4, 5, 6].map((n) => obj(n, '/Filter /FlateDecode', z)));
    expect(() => scanPdf(bomb)).toThrow();
    expect(await resumeProblem(new Uint8Array(bomb))).toMatch(/could not be read/);
  });

  it('a legitimate compressed resume well under the caps still scans', async () => {
    const page = obj(4, '/Filter /FlateDecode', deflateSync(Buffer.from('BT (Siddhartha Udatala Resume Toronto) Tj ET' + ' % pad'.repeat(100_000))));
    expect((await both(doc(page))).problem).toBeNull();
  });
});
