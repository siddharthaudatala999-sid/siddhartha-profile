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

/** Decompression-bomb guards: one stream may inflate to 16 MB, and a whole PDF to 32 MB. Past either, the scan throws (fail closed). */
export const MAX_STREAM_BYTES = 16 * 1024 * 1024;
export const MAX_TOTAL_BYTES = 32 * 1024 * 1024;
export interface Budget {
  left: number;
}
const MAX_CMAP_ENTRIES = 200_000;

async function inflate(data: Uint8Array, budget: Budget): Promise<Uint8Array> {
  const reader = new Blob([data as BlobPart]).stream().pipeThrough(new DecompressionStream('deflate')).getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.length;
      budget.left -= value.length;
      if (size > MAX_STREAM_BYTES || budget.left < 0) throw new Error('PDF stream is too large once decompressed');
      chunks.push(value);
    }
  } catch (e) {
    await reader.cancel().catch(() => {});
    throw e;
  }
  const out = new Uint8Array(size);
  let at = 0;
  for (const c of chunks) {
    out.set(c, at);
    at += c.length;
  }
  return out;
}

async function decodeStream(dict: string, data: Uint8Array, budget: Budget): Promise<Uint8Array> {
  const filters = [...dict.matchAll(/\/Filter\s*(\[[^\]]*\]|\/\w+)/g)].flatMap((m) => [...m[1]!.matchAll(/\/(\w+)/g)].map((x) => x[1]!));
  let out = data;
  for (const f of filters) {
    if (f === 'FlateDecode' || f === 'Fl') out = await inflate(out, budget);
    else throw new Error(`unsupported PDF stream filter /${f}`);
  }
  return out;
}

const DICT_LOOKBACK = 16 * 1024;
function findStreams(s: string) {
  const found: Array<{ dict: string; start: number; bodyStart: number; bodyEnd: number; end: number }> = [];
  const re = /(?<!end)stream\r?\n/g;
  let m: RegExpExecArray | null;
  let prevEnd = 0;
  while ((m = re.exec(s))) {
    const bodyStart = m.index + m[0].length;
    const end = s.indexOf('endstream', bodyStart);
    if (end < 0) break;
    // The object's dictionary starts at its " obj" (or, failing that, the last "<<"), searched only in a bounded window
    // after the previous stream: an unbounded lookback made scanning quadratic, and the innermost "<<" of a nested
    // dictionary would cut off /Filter or /Subtype.
    const winStart = Math.max(prevEnd, m.index - DICT_LOOKBACK);
    const win = s.slice(winStart, m.index);
    const obj = win.lastIndexOf(' obj');
    const open = obj >= 0 ? obj : win.lastIndexOf('<<');
    const dict = open >= 0 ? win.slice(open) : win;
    let bodyEnd = end;
    if (s[bodyEnd - 1] === '\n') bodyEnd--;
    if (s[bodyEnd - 1] === '\r') bodyEnd--;
    prevEnd = end + 'endstream'.length;
    found.push({ dict, start: m.index, bodyStart, bodyEnd, end: prevEnd });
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
        for (let c = lo; c <= hi && c - lo < 65536 && map.size < MAX_CMAP_ENTRIES; c++) {
          const cp = parseInt(base, 16) + (c - lo);
          map.set(c, base.length <= 4 ? String.fromCodePoint(cp) : uni(cp.toString(16).padStart(base.length, '0')));
        }
      }
    }
  }
  return map;
}

// Alternatives are disjoint (a char is a backslash pair, a plain char, or one nested "(...)" level), so matching is linear:
// no catastrophic backtracking, and a legal "(a(b)c)" still matches instead of silently dropping the whole TJ.
const STR = String.raw`\((?:\\.|[^\\()]|\((?:\\.|[^\\()])*\))*\)|<[0-9a-fA-F\s]+>`;
const TJ_RE = new RegExp(String.raw`\[((?:${STR}|[^\]()<])*)\]\s*TJ|(${STR})\s*(?:Tj|'|")`, 'g');
const STR_RE = new RegExp(STR, 'g');

/** Text between BT and ET, found with indexOf so an unterminated "BT BT BT ..." cannot go quadratic. */
function* btBlocks(content: string): Generator<string> {
  let i = content.indexOf('BT');
  while (i >= 0) {
    const j = content.indexOf('ET', i + 2);
    if (j < 0) return;
    yield content.slice(i + 2, j);
    i = content.indexOf('BT', j + 2);
  }
}

function shown(content: string): Array<Array<{ lit?: string; hex?: string }>> {
  const tokens = (src: string) =>
    [...src.matchAll(STR_RE)].map((m) =>
      m[0].startsWith('(') ? { lit: unescapeLiteral(m[0].slice(1, -1)) } : { hex: m[0].slice(1, -1).replace(/\s+/g, '') },
    );
  const ops: Array<Array<{ lit?: string; hex?: string }>> = [];
  for (const bt of btBlocks(content)) {
    for (const m of bt.matchAll(TJ_RE)) ops.push(tokens(m[1] ?? m[2]!));
  }
  return ops;
}

const XML_ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", commat: '@', period: '.' };
/** XMP can hide "@" and digits behind character references. */
const decodeEntities = (t: string) =>
  t.replace(/&(?:#x([0-9a-fA-F]{1,6})|#(\d{1,7})|([a-z]+));/g, (all, hx: string | undefined, dec: string | undefined, name: string | undefined) => {
    const cp = hx ? parseInt(hx, 16) : dec ? parseInt(dec, 10) : NaN;
    if (!Number.isNaN(cp)) return cp <= 0x10ffff ? String.fromCodePoint(cp) : '';
    return XML_ENTITIES[name ?? ''] ?? all;
  });

/** Decodes every (literal) and <hex> string in non-stream PDF text, including UTF-16BE (FEFF) ones, so Info /Author, /Subject
 *  or hex /URI values cannot hide an address or number from the raw-byte scan. */
function decodedStrings(outside: string): string {
  const out: string[] = [];
  const add = (bytes: string) => {
    if (bytes.startsWith('\xfe\xff')) {
      let t = '';
      for (let i = 2; i + 1 < bytes.length; i += 2) t += String.fromCharCode((bytes.charCodeAt(i) << 8) | bytes.charCodeAt(i + 1));
      out.push(t);
    } else if (bytes.includes('\0')) out.push(bytes.replace(/\0/g, ''));
    else out.push(bytes);
  };
  for (const m of outside.matchAll(/\((?:\\.|[^\\()]){1,4000}\)/g)) add(unescapeLiteral(m[0].slice(1, -1)));
  for (const m of outside.matchAll(/<([0-9a-fA-F\s]{2,8000})>/g)) {
    const h = m[1]!.replace(/\s+/g, '');
    add(latin1(hexBytes(h.length % 2 ? h + '0' : h)));
  }
  return out.join('\n');
}

export async function scanPdfBytes(pdf: Uint8Array): Promise<PdfScan> {
  const raw = latin1(pdf);
  const contents: string[] = [];
  const cmaps: Cmap[] = [];
  const budget: Budget = { left: MAX_TOTAL_BYTES };
  let outside = '';
  let cursor = 0;
  for (const st of findStreams(raw)) {
    outside += raw.slice(cursor, st.start);
    cursor = st.end;
    const body = pdf.subarray(st.bodyStart, st.bodyEnd);
    if (/\/Type\s*\/ObjStm/.test(st.dict)) {
      outside += latin1(await decodeStream(st.dict, body, budget)); // dictionaries (Info, annotations) live here
      continue;
    }
    if (/\/Type\s*\/Metadata|\/Subtype\s*\/XML/.test(st.dict)) {
      outside += '\n' + decodeEntities(latin1(await decodeStream(st.dict, body, budget))) + '\n'; // XMP: author, contact email...
      continue;
    }
    // Only binary payloads are skipped. Form XObjects (repeated headers/footers) are ordinary content streams.
    if (/\/Type\s*\/XRef|\/Subtype\s*\/(Image|Type1C|CIDFontType0C|OpenType)|\/Length1\b/.test(st.dict)) continue;
    const text = latin1(await decodeStream(st.dict, body, budget));
    if (/begincmap/.test(text)) cmaps.push(parseCmap(text));
    else if (/\bBT\b/.test(text)) contents.push(text);
  }
  outside += raw.slice(cursor);
  outside = outside.replace(/^xref[\s\S]*?^trailer/gm, 'trailer').replace(/startxref\s+\d+/g, 'startxref');
  outside += '\n' + decodedStrings(outside);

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
