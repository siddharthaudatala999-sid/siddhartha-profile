// Server-side metadata stripping for admin image uploads. The repo is public, so an EXIF/GPS block committed once is
// published for good. Each stripper re-serializes the file from an allowlist of structural segments/chunks (anything
// that can carry text, location, camera or provenance data is dropped), cuts off trailing data after the end marker
// (JPEG MPF secondary images, appended blobs), and returns null for malformed input so the caller rejects it.
// Pixel data is copied verbatim: no re-encoding, no quality loss.

export type RasterKind = 'png' | 'jpg' | 'webp';

const u16 = (b: Uint8Array, i: number) => (b[i]! << 8) | b[i + 1]!;
const u32 = (b: Uint8Array, i: number) => ((b[i]! << 24) | (b[i + 1]! << 16) | (b[i + 2]! << 8) | b[i + 3]!) >>> 0;
const u32le = (b: Uint8Array, i: number) => ((b[i + 3]! << 24) | (b[i + 2]! << 16) | (b[i + 1]! << 8) | b[i]!) >>> 0;
const tag = (b: Uint8Array, i: number, n = 4) => String.fromCharCode(...b.subarray(i, i + n));
const concat = (parts: Uint8Array[]) => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
};

// ---------------------------------------------------------------- JPEG
const JPEG_SOF = new Set([0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf]);

/** APP segments worth keeping: JFIF header, ICC colour profile, Adobe colour transform. Exif, XMP, IPTC/Photoshop (APP13),
 *  MPF, C2PA (APP11), comments and every other APPn are dropped. */
function keepSegment(marker: number, seg: Uint8Array): boolean {
  if (marker === 0xfe) return false;
  if (marker < 0xe0 || marker > 0xef) return true;
  const body = 4; // marker(2) + length(2)
  if (marker === 0xe0) return tag(seg, body, 5) === 'JFIF\0';
  if (marker === 0xe2) return tag(seg, body, 12) === 'ICC_PROFILE\0';
  if (marker === 0xee) return tag(seg, body, 5) === 'Adobe';
  return false;
}

export function stripJpeg(b: Uint8Array): Uint8Array | null {
  if (b.length < 4 || b[0] !== 0xff || b[1] !== 0xd8) return null;
  const out: Uint8Array[] = [b.subarray(0, 2)];
  let i = 2;
  let sawFrame = false;
  let sawScan = false;
  for (;;) {
    if (i + 1 >= b.length || b[i] !== 0xff) return null;
    while (b[i + 1] === 0xff) i++; // fill bytes
    if (i + 1 >= b.length) return null;
    const marker = b[i + 1]!;
    if (marker === 0xd9) {
      if (!sawFrame || !sawScan) return null;
      out.push(b.subarray(i, i + 2)); // EOI: everything after it (MPF images, appended blobs) is discarded
      return concat(out);
    }
    if (marker === 0x00 || marker === 0xd8 || (marker >= 0xd0 && marker <= 0xd7)) return null;
    if (marker === 0x01) {
      out.push(b.subarray(i, i + 2));
      i += 2;
      continue;
    }
    if (i + 4 > b.length) return null;
    const len = u16(b, i + 2);
    if (len < 2 || i + 2 + len > b.length) return null;
    const seg = b.subarray(i, i + 2 + len);
    if (JPEG_SOF.has(marker)) {
      if (len < 8 || u16(b, i + 5) === 0 || u16(b, i + 7) === 0) return null; // height, width
      sawFrame = true;
    }
    if (keepSegment(marker, seg)) out.push(seg);
    i += 2 + len;
    if (marker === 0xda) {
      sawScan = true;
      const from = i; // entropy-coded data: FF00 stuffing, RSTn and FF fill bytes are data, any other marker ends the scan
      while (i < b.length) {
        if (b[i] !== 0xff) i++;
        else if (i + 1 < b.length && (b[i + 1] === 0 || (b[i + 1]! >= 0xd0 && b[i + 1]! <= 0xd7))) i += 2;
        else if (b[i + 1] === 0xff) i++;
        else break;
      }
      if (i >= b.length) return null;
      out.push(b.subarray(from, i));
    }
  }
}

// ---------------------------------------------------------------- PNG
const PNG_SIG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
/** Structural and rendering chunks only. eXIf, tEXt, iTXt, zTXt, tIME, caBX (C2PA) and unknown private chunks are dropped. */
const PNG_KEEP = new Set(['IHDR', 'PLTE', 'IDAT', 'IEND', 'tRNS', 'gAMA', 'cHRM', 'sRGB', 'iCCP', 'sBIT', 'pHYs', 'bKGD', 'hIST', 'cICP', 'mDCV', 'cLLI', 'acTL', 'fcTL', 'fdAT']);

export function stripPng(b: Uint8Array): Uint8Array | null {
  if (b.length < 8 + 25 || PNG_SIG.some((x, i) => b[i] !== x)) return null;
  const out: Uint8Array[] = [b.subarray(0, 8)];
  let i = 8;
  let first = true;
  let sawIdat = false;
  while (i + 12 <= b.length) {
    const len = u32(b, i);
    if (len > 0x7fffffff || i + 12 + len > b.length) return null;
    const type = tag(b, i + 4);
    if (first) {
      if (type !== 'IHDR' || len !== 13 || u32(b, i + 8) === 0 || u32(b, i + 12) === 0) return null;
      first = false;
    }
    if (type === 'IDAT') sawIdat = true;
    if (PNG_KEEP.has(type)) out.push(b.subarray(i, i + 12 + len));
    i += 12 + len;
    if (type === 'IEND') return sawIdat ? concat(out) : null; // trailing bytes after IEND are discarded
  }
  return null;
}

// ---------------------------------------------------------------- WebP (RIFF)
const WEBP_KEEP = new Set(['VP8 ', 'VP8L', 'VP8X', 'ALPH', 'ANIM', 'ANMF', 'ICCP']);

export function stripWebp(b: Uint8Array): Uint8Array | null {
  if (b.length < 20 || tag(b, 0) !== 'RIFF' || tag(b, 8) !== 'WEBP') return null;
  const end = u32le(b, 4) + 8;
  if (end > b.length || end < 20) return null;
  const chunks: Uint8Array[] = [];
  let sawImage = false;
  let i = 12;
  while (i + 8 <= end) {
    const type = tag(b, i);
    const len = u32le(b, i + 4);
    const total = 8 + len + (len & 1);
    if (i + 8 + len > end) return null;
    if (i + total > end && len & 1) return null;
    if (WEBP_KEEP.has(type)) {
      const chunk = b.slice(i, Math.min(i + total, end));
      if (type === 'VP8X') {
        if (len < 10) return null;
        chunk[8] = chunk[8]! & ~0x0c; // clear the EXIF (0x08) and XMP (0x04) presence flags
      }
      if (type === 'VP8 ' || type === 'VP8L' || type === 'ANMF') sawImage = true;
      chunks.push(chunk);
    }
    i += total;
  }
  if (!sawImage) return null;
  const body = concat(chunks);
  const head = new Uint8Array(12);
  head.set([0x52, 0x49, 0x46, 0x46], 0);
  new DataView(head.buffer).setUint32(4, body.length + 4, true);
  head.set([0x57, 0x45, 0x42, 0x50], 8);
  return concat([head, body]);
}

/** The upload with all metadata removed, or null when the file is not a well-formed image of that kind. */
export function stripImageMetadata(kind: RasterKind, bytes: Uint8Array): Uint8Array | null {
  return kind === 'png' ? stripPng(bytes) : kind === 'jpg' ? stripJpeg(bytes) : stripWebp(bytes);
}
