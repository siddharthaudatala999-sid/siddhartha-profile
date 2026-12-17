import { inflateSync } from 'node:zlib';

/**
 * Minimal PDF text extraction for leak scanning (phone / email). No dependencies.
 * Supports: uncompressed streams, /FlateDecode streams, literal and hex strings in Tj / TJ / ' / ",
 * and CID-keyed fonts through /ToUnicode CMaps (bfchar + bfrange). Anything else throws, so an
 * unsupported resume fails the test loudly instead of extracting nothing and "passing".
 */
export interface PdfScan {
  /** Decoded text of every content stream; one variant per ToUnicode CMap when hex strings are present. */
  text: string[];
  /** The PDF with every stream body removed (dictionaries, Info, annotations such as /URI (mailto:...)). */
  outside: string;
}

const latin1 = (b: Buffer) => b.toString('latin1');

function decodeStream(dict: string, data: Buffer): Buffer {
  const filters = [...dict.matchAll(/\/Filter\s*(\[[^\]]*\]|\/\w+)/g)].flatMap((m) => [...m[1]!.matchAll(/\/(\w+)/g)].map((x) => x[1]!));
  let out = data;
  for (const f of filters) {
    if (f === 'FlateDecode' || f === 'Fl') out = inflateSync(out);
    else throw new Error(`unsupported PDF stream filter /${f}`);
  }
  return out;
}

function* streams(pdf: Buffer): Generator<{ dict: string; body: Buffer; start: number; end: number }> {
  const s = latin1(pdf);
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
    yield { dict, body: pdf.subarray(bodyStart, bodyEnd), start: m.index, end: end + 'endstream'.length };
    re.lastIndex = end;
  }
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

type Cmap = Map<number, string>;
function parseCmap(src: string): Cmap {
  const map: Cmap = new Map();
  const uni = (hex: string) => {
    const b = Buffer.from(hex.length % 4 ? '0' + hex : hex, 'hex');
    return b.length % 2 ? '' : Buffer.from(b).swap16().toString('utf16le');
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
/** One entry per text-showing operation (Tj, ', ", TJ). A TJ array is one entry: kerning gaps must not split a number. */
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

export function scanPdf(pdf: Buffer): PdfScan {
  const contents: string[] = [];
  const cmaps: Cmap[] = [];
  let outside = '';
  let cursor = 0;
  const raw = latin1(pdf);
  for (const st of streams(pdf)) {
    outside += raw.slice(cursor, st.start);
    cursor = st.end;
    if (/\/Type\s*\/(XRef|ObjStm|XObject|Metadata)|\/Subtype\s*\/(Image|XML|Type1C|CIDFontType0C|OpenType)|\/Length1\b/.test(st.dict)) {
      if (/\/Type\s*\/ObjStm/.test(st.dict)) outside += latin1(decodeStream(st.dict, st.body)); // dictionaries live here
      continue;
    }
    const text = latin1(decodeStream(st.dict, st.body));
    if (/begincmap/.test(text)) cmaps.push(parseCmap(text));
    else if (/\bBT\b/.test(text)) contents.push(text);
  }
  outside += raw.slice(cursor);
  // Cross-reference tables and offsets are digit runs by construction, not content.
  outside = outside.replace(/^xref[\s\S]*?^trailer/gm, 'trailer').replace(/startxref\s+\d+/g, 'startxref');

  const variants: string[] = [];
  const decode = (cmap: Cmap | null) =>
    contents
      .flatMap((c) => shown(c))
      .map((op) =>
        op
          .map((t) => {
            if (t.lit !== undefined) return t.lit;
            const h = t.hex!;
            if (!cmap) return Buffer.from(h.length % 2 ? h + '0' : h, 'hex').toString('latin1');
            const w = [...cmap.keys()].some((k) => k > 255) || h.length % 4 === 0 ? 4 : 2;
            return (h.match(new RegExp(`.{1,${w}}`, 'g')) ?? []).map((c) => cmap.get(parseInt(c, 16)) ?? '').join('');
          })
          .join(''),
      )
      .join(' ');
  variants.push(decode(null));
  for (const c of cmaps) variants.push(decode(c));
  return { text: variants, outside };
}
