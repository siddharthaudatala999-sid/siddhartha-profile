// Web-API port of tests/pdf.ts (no node:zlib, no Buffer) so the admin Pages Function and the
// admin UI can scan a resume for phone numbers / emails before anything is committed.
// Supports: uncompressed and /FlateDecode streams, literal + hex strings in Tj / TJ / ' / ",
// and CID fonts through /ToUnicode CMaps. Anything else throws: an unreadable resume is rejected
// (fail closed) instead of "passing" with nothing extracted.
import { EMAIL_REGEX, PHONE_REGEX } from './compliance';

export interface PdfScan {
  text: string[];
  outside: string;
}

const latin1 = (b: Uint8Array) => {
  let s = '';
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000));
  return s;
};

async function inflate(data: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([data as BlobPart]).stream().pipeThrough(new DecompressionStream('deflate'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

async function decodeStream(dict: string, data: Uint8Array): Promise<Uint8Array> {
  const filters = [...dict.matchAll(/\/Filter\s*(\[[^\]]*\]|\/\w+)/g)].flatMap((m) => [...m[1]!.matchAll(/\/(\w+)/g)].map((x) => x[1]!));
  let out = data;
  for (const f of filters) {
    if (f === 'FlateDecode' || f === 'Fl') out = await inflate(out);
    else throw new Error(`unsupported PDF stream filter /${f}`);
  }
  return out;
}

function findStreams(s: string) {
  const found: Array<{ dict: string; start: number; bodyStart: number; bodyEnd: number; end: number }> = [];
  const re = /(?<!end)stream\r?\n/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(s))) {
    const bodyStart = m.index + m[0].length;
    const end = s.indexOf('endstream', bodyStart);
    if (end < 0) break;
    const dictStart = s.lastIndexOf('<<', m.index);
    const objStart = s.lastIndexOf(' obj', m.index);
    const dict = s.slice(Math.max(dictStart, objStart > 0 ? objStart : 0), m.index);
    let bodyEnd = end;
    if (s[bodyEnd - 1] === '\n') bodyEnd--;
    if (s[bodyEnd - 1] === '\r') bodyEnd--;
    found.push({ dict, start: m.index, bodyStart, bodyEnd, end: end + 'endstream'.length });
    re.lastIndex = end;
  }
  return found;
}

function unescapeLiteral(s: string) {
  return s.replace(/\\([nrtbf()\\]|[0-7]{1,3}|\r?\n)/g, (_m, c: string) => {
    if (/^[0-7]+$/.test(c)) return String.fromCharCode(parseInt(c, 8));
    if (c === 'n') return '\n';
    if (c === 'r') return '\r';
    if (c === 't') return '\t';
    if (c === 'b') return '\b';
    if (c === 'f') return '\f';
    return c.startsWith('\n') || c.startsWith('\r') ? '' : c;
  });
}

const hexBytes = (h: string) => Uint8Array.from(h.match(/../g) ?? [], (x) => parseInt(x, 16));
type Cmap = Map<number, string>;
function parseCmap(src: string): Cmap {
  const map: Cmap = new Map();
  const uni = (hex: string) => {
    const b = hexBytes(hex.length % 4 ? '0' + hex : hex);
    if (b.length % 2) return '';
    let out = '';
    for (let i = 0; i < b.length; i += 2) out += String.fromCharCode((b[i]! << 8) | b[i + 1]!);
    return out;
  };
  for (const blk of src.matchAll(/beginbfchar([\s\S]*?)endbfchar/g)) {
    for (const m of blk[1]!.matchAll(/<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>/g)) map.set(parseInt(m[1]!, 16), uni(m[2]!));
  }
  for (const blk of src.matchAll(/beginbfrange([\s\S]*?)endbfrange/g)) {
    for (const m of blk[1]!.matchAll(/<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>\s*(<[0-9a-fA-F]+>|\[[^\]]*\])/g)) {
      const lo = parseInt(m[1]!, 16);
      const hi = parseInt(m[2]!, 16);
      if (m[3]!.startsWith('[')) [...m[3]!.matchAll(/<([0-9a-fA-F]+)>/g)].forEach((x, i) => map.set(lo + i, uni(x[1]!)));
      else {
        const base = m[3]!.slice(1, -1);
        for (let c = lo; c <= hi && c - lo < 65536; c++) {
          const cp = parseInt(base, 16) + (c - lo);
          map.set(c, base.length <= 4 ? String.fromCodePoint(cp) : uni(cp.toString(16).padStart(base.length, '0')));
        }
      }
    }
  }
  return map;
}

const STR = String.raw`\((?:\\.|[^\\()])*\)|<[0-9a-fA-F\s]+>`;
function shown(content: string): Array<Array<{ lit?: string; hex?: string }>> {
  const tokens = (src: string) =>
    [...src.matchAll(new RegExp(STR, 'g'))].map((m) =>
      m[0].startsWith('(') ? { lit: unescapeLiteral(m[0].slice(1, -1)) } : { hex: m[0].slice(1, -1).replace(/\s+/g, '') },
    );
  const ops: Array<Array<{ lit?: string; hex?: string }>> = [];
  for (const bt of content.matchAll(/BT([\s\S]*?)ET/g)) {
    for (const m of bt[1]!.matchAll(new RegExp(String.raw`\[((?:${STR}|[^\]])*)\]\s*TJ|(${STR})\s*(?:Tj|'|")`, 'g'))) {
      ops.push(tokens(m[1] ?? m[2]!));
    }
  }
  return ops;
}

export async function scanPdfBytes(pdf: Uint8Array): Promise<PdfScan> {
  const raw = latin1(pdf);
  const contents: string[] = [];
  const cmaps: Cmap[] = [];
  let outside = '';
  let cursor = 0;
  for (const st of findStreams(raw)) {
    outside += raw.slice(cursor, st.start);
    cursor = st.end;
    const body = pdf.subarray(st.bodyStart, st.bodyEnd);
    if (/\/Type\s*\/(XRef|ObjStm|XObject|Metadata)|\/Subtype\s*\/(Image|XML|Type1C|CIDFontType0C|OpenType)|\/Length1\b/.test(st.dict)) {
      if (/\/Type\s*\/ObjStm/.test(st.dict)) outside += latin1(await decodeStream(st.dict, body));
      continue;
    }
    const text = latin1(await decodeStream(st.dict, body));
    if (/begincmap/.test(text)) cmaps.push(parseCmap(text));
    else if (/\bBT\b/.test(text)) contents.push(text);
  }
  outside += raw.slice(cursor);
  outside = outside.replace(/^xref[\s\S]*?^trailer/gm, 'trailer').replace(/startxref\s+\d+/g, 'startxref');

  const decode = (cmap: Cmap | null) =>
    contents
      .flatMap((c) => shown(c))
      .map((op) =>
        op
          .map((t) => {
            if (t.lit !== undefined) return t.lit;
            const h = t.hex!;
            if (!cmap) return latin1(hexBytes(h.length % 2 ? h + '0' : h));
            const w = [...cmap.keys()].some((k) => k > 255) || h.length % 4 === 0 ? 4 : 2;
            return (h.match(new RegExp(`.{1,${w}}`, 'g')) ?? []).map((c) => cmap.get(parseInt(c, 16)) ?? '').join('');
          })
          .join(''),
      )
      .join(' ');
  return { text: [decode(null), ...cmaps.map((c) => decode(c))], outside };
}

/** Why a resume must not be published, or null when it is clean. Fails closed on anything unreadable. */
export async function resumeProblem(pdf: Uint8Array): Promise<string | null> {
  let scan: PdfScan;
  try {
    scan = await scanPdfBytes(pdf);
  } catch {
    return 'This PDF could not be read for the privacy scan (unsupported compression or damaged file). Export it again as a standard PDF.';
  }
  if (scan.text.join('').replace(/\s/g, '').length <= 10) {
    return 'No readable text was found in this PDF, so it cannot be scanned for phone numbers. Export a text-based PDF (not a scan or image).';
  }
  for (const t of [...scan.text, scan.outside]) {
    if (PHONE_REGEX.test(t)) return 'This PDF appears to contain a phone number. Phone numbers are never published: remove it and export again.';
    if (EMAIL_REGEX.test(t) || /mailto:|tel:/i.test(t)) return 'This PDF appears to contain an email address or mailto/tel link. Remove it and export again.';
  }
  return null;
}
