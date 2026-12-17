import { deflateSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { scanPdf } from '../pdf';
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
