import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { deflateSync } from 'node:zlib';
import { join } from 'node:path';
import { parse } from 'yaml';
import { bytesToB64, handle, PREVIEW_MESSAGE, SAVED_MESSAGE, type Deps, type Env } from '../../functions/api/admin';

const SELF = 'https://siddharthaudatala.com';
const PROFILE_YAML = readFileSync(join(process.cwd(), 'src/content/profile.yaml'), 'utf8');
const VALID_PROFILE = parse(PROFILE_YAML);
const VALID_SHA = 'a'.repeat(40);

const enc = (t: string) => new TextEncoder().encode(t);
const cat = (...parts: Array<number[] | Uint8Array>) => Uint8Array.from(parts.flatMap((p) => [...p]));
const be32 = (n: number) => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
const le32 = (n: number) => [n & 255, (n >>> 8) & 255, (n >>> 16) & 255, (n >>> 24) & 255];
const ascii = (t: string) => [...t].map((c) => c.charCodeAt(0));
/** Minimal well-formed files. CRCs are zero: the sanitizer re-serializes structure, it does not validate checksums. */
const pngChunk = (type: string, data: number[]) => [...be32(data.length), ...ascii(type), ...data, 0, 0, 0, 0];
const PNG_SIG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const IHDR = pngChunk('IHDR', [...be32(1), ...be32(1), 8, 0, 0, 0, 0]);
const IDAT = pngChunk('IDAT', [0x78, 0x9c, 0x63, 0x60, 0, 0, 0, 2, 0, 1]);
const PNG_BYTES = cat(PNG_SIG, IHDR, IDAT, pngChunk('IEND', []));

const VALID_PDF_BYTES = readFileSync(join(process.cwd(), 'public/resume.pdf'));

const LIVE_ENV: Env = {
  CF_ACCESS_TEAM_DOMAIN: 'siddhu.cloudflareaccess.com',
  CF_ACCESS_AUD: 'aud-123456',
  ADMIN_EMAIL: 'siddharthaudatala999@gmail.com',
  GITHUB_TOKEN: 'ghp_testtoken',
  GITHUB_REPO: 'siddharthaudatala999-sid/siddhartha-profile',
};

const b64url = (bytes: Uint8Array) =>
  bytesToB64(bytes).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const b64urlJson = (obj: unknown) => b64url(new TextEncoder().encode(JSON.stringify(obj)));

async function makeKeyAndSigner() {
  const kp = await crypto.subtle.generateKey(
    { name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' },
    true,
    ['sign', 'verify'],
  );
  const pub = await crypto.subtle.exportKey('jwk', kp.publicKey);
  const jwk = { ...pub, kid: 'kid-1', alg: 'RS256' };
  const sign = async (claims: Record<string, unknown>, header: Record<string, unknown> = { alg: 'RS256', kid: 'kid-1' }) => {
    const body = `${b64urlJson(header)}.${b64urlJson(claims)}`;
    const sig = new Uint8Array(await crypto.subtle.sign('RSASSA-PKCS1-v1_5', kp.privateKey, new TextEncoder().encode(body)));
    return `${body}.${b64url(sig)}`;
  };
  return { jwk, sign };
}

function makeDeps(opts: { jwks?: unknown[]; githubPut?: { status?: number; sha?: string }; githubGet?: Record<string, { sha: string; text: string } | null>; now?: number; puts?: Array<{ path: string; bytes: Uint8Array }> } = {}): Deps {
  return {
    now: () => opts.now ?? 1_800_000_000_000,
    jwksCache: new Map(),
    fetch: (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith('/cdn-cgi/access/certs')) {
        return new Response(JSON.stringify({ keys: opts.jwks ?? [] }), { status: 200 });
      }
      if (url.startsWith('https://api.github.com/repos/')) {
        if ((init?.method ?? 'GET') === 'PUT') {
          const sent = JSON.parse(String(init!.body)) as { content: string };
          opts.puts?.push({ path: decodeURIComponent(url.split('/contents/')[1]!), bytes: Uint8Array.from(atob(sent.content), (c) => c.charCodeAt(0)) });
          const st = opts.githubPut?.status ?? 200;
          if (st >= 400) return new Response(JSON.stringify({ message: 'err' }), { status: st });
          return new Response(
            JSON.stringify({ content: { sha: opts.githubPut?.sha ?? 'b'.repeat(40) }, commit: { html_url: 'https://github.com/c/1' } }),
            { status: 200 },
          );
        }
        const path = decodeURIComponent(url.split('/contents/')[1]!.split('?')[0]!);
        const rec = opts.githubGet?.[path];
        if (rec === null) return new Response('{}', { status: 404 });
        const text = rec?.text ?? PROFILE_YAML;
        const sha = rec?.sha ?? VALID_SHA;
        return new Response(JSON.stringify({ sha, content: bytesToB64(new TextEncoder().encode(text)) }), { status: 200 });
      }
      return new Response('not mocked', { status: 500 });
    }) as typeof fetch,
  };
}

const req = (method: 'GET' | 'POST' | 'DELETE', opts: { origin?: string | null; xrw?: string | null; jwt?: string; body?: unknown } = {}) => {
  const headers = new Headers();
  if (opts.origin !== null) headers.set('origin', opts.origin ?? SELF);
  if (method === 'POST' && opts.xrw !== null) headers.set('x-requested-with', opts.xrw ?? 'fetch');
  if (opts.jwt) headers.set('cf-access-jwt-assertion', opts.jwt);
  if (opts.body !== undefined) headers.set('content-type', 'application/json');
  const init: RequestInit = { method, headers };
  if (opts.body !== undefined) init.body = JSON.stringify(opts.body);
  return new Request(`${SELF}/api/admin`, init);
};

describe('functions/api/admin.ts', () => {
  it('rejects non-GET/POST with 405, bad origin with 403, missing CSRF header with 403', async () => {
    const deps = makeDeps();
    expect((await handle(req('DELETE'), {}, deps)).status).toBe(405);
    expect((await handle(req('POST', { origin: 'https://evil.example', body: {} }), {}, deps)).status).toBe(403);
    expect((await handle(req('POST', { origin: null, body: {} }), {}, deps)).status).toBe(403);
    expect((await handle(req('POST', { xrw: null, body: {} }), {}, deps)).status).toBe(403);
  });

  it('preview mode: GET returns bundled profile, POST validates without writing', async () => {
    const deps = makeDeps();
    const g = await handle(req('GET'), {}, deps);
    expect(g.status).toBe(200);
    const gj = (await g.json()) as { mode: string; profile: { profile: { name: string } } };
    expect(gj.mode).toBe('preview');
    expect(gj.profile.profile.name).toBe('Siddhartha Udatala');

    const p = await handle(req('POST', { body: { action: 'save_profile', profile: VALID_PROFILE } }), {}, deps);
    expect(p.status).toBe(200);
    expect(await p.json()).toEqual({ mode: 'preview', ok: true, message: PREVIEW_MESSAGE });
  });

  it('live mode: enforces Cloudflare Access RS256 JWT (missing, expired, wrong aud, wrong email)', async () => {
    const { jwk, sign } = await makeKeyAndSigner();
    const nowSec = 1_800_000_000;
    const deps = makeDeps({ jwks: [jwk], now: nowSec * 1000 });

    expect((await handle(req('GET'), LIVE_ENV, deps)).status).toBe(401);

    const expired = await sign({ exp: nowSec - 10, aud: ['aud-123456'], email: LIVE_ENV.ADMIN_EMAIL, iss: 'https://siddhu.cloudflareaccess.com' });
    expect((await handle(req('GET', { jwt: expired }), LIVE_ENV, deps)).status).toBe(401);

    const wrongAud = await sign({ exp: nowSec + 300, aud: ['other'], email: LIVE_ENV.ADMIN_EMAIL, iss: 'https://siddhu.cloudflareaccess.com' });
    expect((await handle(req('GET', { jwt: wrongAud }), LIVE_ENV, deps)).status).toBe(403);

    const wrongEmail = await sign({ exp: nowSec + 300, aud: ['aud-123456'], email: 'attacker@evil.com', iss: 'https://siddhu.cloudflareaccess.com' });
    expect((await handle(req('GET', { jwt: wrongEmail }), LIVE_ENV, deps)).status).toBe(403);

    const valid = await sign({ exp: nowSec + 300, aud: ['aud-123456'], email: 'SIDDHARTHAUDATALA999@gmail.com', iss: 'https://siddhu.cloudflareaccess.com' });
    const ok = await handle(req('GET', { jwt: valid }), LIVE_ENV, deps);
    expect(ok.status).toBe(200);
    expect(((await ok.json()) as { mode: string }).mode).toBe('live');
  });

  it('live mode: valid JWT saves profile to GitHub and rejects phone numbers / CovalenBridge denylist', async () => {
    const { jwk, sign } = await makeKeyAndSigner();
    const nowSec = 1_800_000_000;
    const deps = makeDeps({ jwks: [jwk], now: nowSec * 1000 });
    const jwt = await sign({ exp: nowSec + 300, aud: ['aud-123456'], email: LIVE_ENV.ADMIN_EMAIL, iss: 'https://siddhu.cloudflareaccess.com' });

    const saved = await handle(req('POST', { jwt, body: { action: 'save_profile', profile: VALID_PROFILE, sha: VALID_SHA } }), LIVE_ENV, deps);
    expect(saved.status).toBe(200);
    expect(((await saved.json()) as { message: string }).message).toBe(SAVED_MESSAGE);

    const withPhone = structuredClone(VALID_PROFILE);
    withPhone.profile.headline = 'Call me at +1 416-555-0199';
    expect((await handle(req('POST', { jwt, body: { action: 'save_profile', profile: withPhone, sha: VALID_SHA } }), LIVE_ENV, deps)).status).toBe(400);

    const badCovalen = structuredClone(VALID_PROFILE);
    badCovalen.projects[0].built = 'FDA certified clinical tool';
    expect((await handle(req('POST', { jwt, body: { action: 'save_profile', profile: badCovalen, sha: VALID_SHA } }), LIVE_ENV, deps)).status).toBe(400);
  });

  it('upload_asset (preview): rejects path traversal and mismatched magic bytes, accepts a valid PNG and PDF', async () => {
    const deps = makeDeps();
    expect((await handle(req('POST', { body: { action: 'upload_asset', path: '../secrets.txt', contentBase64: bytesToB64(PNG_BYTES) } }), {}, deps)).status).toBe(403);
    expect((await handle(req('POST', { body: { action: 'upload_asset', path: 'src/assets/images/avatar.png', contentBase64: bytesToB64(enc('not-a-png')) } }), {}, deps)).status).toBe(415);
    const okPng = await handle(req('POST', { body: { action: 'upload_asset', path: 'src/assets/images/avatar.png', contentBase64: bytesToB64(PNG_BYTES) } }), {}, deps);
    expect(okPng.status).toBe(200);
    const okPdf = await handle(req('POST', { body: { action: 'upload_asset', path: 'public/resume.pdf', contentBase64: bytesToB64(VALID_PDF_BYTES) } }), {}, deps);
    expect(okPdf.status).toBe(200);
  });
});

// ------------------------------------------------------------------------------------------------------------------
// PR 6 security regressions. Payloads are the PoCs in .council/pr6-pocs/.
// ------------------------------------------------------------------------------------------------------------------
const NOW_SEC = 1_800_000_000;
async function liveCtx(extra: Parameters<typeof makeDeps>[0] = {}) {
  const { jwk, sign } = await makeKeyAndSigner();
  const deps = makeDeps({ jwks: [jwk], now: NOW_SEC * 1000, ...extra });
  const jwt = await sign({ exp: NOW_SEC + 300, aud: ['aud-123456'], email: LIVE_ENV.ADMIN_EMAIL, iss: 'https://siddhu.cloudflareaccess.com' });
  const upload = (path: string, bytes: Uint8Array) => handle(req('POST', { jwt, body: { action: 'upload_asset', path, contentBase64: bytesToB64(bytes) } }), LIVE_ENV, deps);
  return { deps, jwt, upload };
}
const previewUpload = (path: string, bytes: Uint8Array) => handle(req('POST', { body: { action: 'upload_asset', path, contentBase64: bytesToB64(bytes) } }), {}, makeDeps());
const pdfDoc = (...objs: string[]) => enc('%PDF-1.4\n' + objs.join('\n') + '\n%%EOF');
const streamObj = (n: number, dict: string, body: string) => `${n} 0 obj\n<< ${dict} /Length ${body.length} >>\nstream\n${body}\nendstream\nendobj`;

describe('P1-2: SVG uploads are rejected outright (PoC b)', () => {
  const svgs: Record<string, string> = {
    nsScript: '<svg xmlns="http://www.w3.org/2000/svg" xmlns:s="http://www.w3.org/2000/svg"><s:script>alert(document.domain)</s:script></svg>',
    xhtmlScriptSrc: '<svg xmlns="http://www.w3.org/2000/svg"><h:script xmlns:h="http://www.w3.org/1999/xhtml" src="/_astro/x.js"></h:script></svg>',
    entityJsAnimate: '<svg xmlns="http://www.w3.org/2000/svg"><a><animate attributeName="href" values="&#x6A;avascript:alert(1)"/><text y="20">x</text></a></svg>',
    xmlStylesheet: '<?xml-stylesheet type="text/xsl" href="#x"?><svg xmlns="http://www.w3.org/2000/svg"></svg>',
    cssExternal: '<svg xmlns="http://www.w3.org/2000/svg"><style>@import url(https://evil.example/t.css);</style></svg>',
    plainScript: '<svg><script>alert(1)</script></svg>',
    harmless: '<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1"><rect width="1" height="1"/></svg>',
  };
  for (const [name, svg] of Object.entries(svgs)) {
    it(`${name}: 415 as .svg, and 415 when disguised as .png/.jpg/.webp, in preview and live mode`, async () => {
      const live = await liveCtx();
      for (const ext of ['svg', 'SVG', 'png', 'jpg', 'jpeg', 'webp']) {
        const path = `src/assets/images/avatar.${ext}`;
        expect((await previewUpload(path, enc(svg))).status, `preview ${path}`).toBe(415);
        expect((await live.upload(path, enc(svg))).status, `live ${path}`).toBe(415);
      }
    });
  }

  it('nothing is ever written to GitHub for an SVG', async () => {
    const puts: Array<{ path: string; bytes: Uint8Array }> = [];
    const live = await liveCtx({ puts });
    await live.upload('src/assets/images/avatar.svg', enc(svgs.harmless!));
    expect(puts).toHaveLength(0);
  });

  it('the editor UI only offers PNG, JPEG and WebP', () => {
    const ui = readFileSync(join(process.cwd(), 'src/scripts/admin.ts'), 'utf8');
    expect(ui).toContain("accept: '.png,.jpg,.jpeg,.webp'");
    expect(ui).not.toMatch(/accept: '[^']*svg/);
    expect(ui).not.toMatch(/\.\(png\|jpe\?g\|webp\|svg\)/);
  });

  it('existing static SVG refs in profile.yaml stay valid', async () => {
    const live = await liveCtx();
    const res = await handle(req('POST', { jwt: live.jwt, body: { action: 'save_profile', profile: VALID_PROFILE, sha: VALID_SHA } }), LIVE_ENV, live.deps);
    expect(res.status).toBe(200);
  });
});

describe('P1-1 / P1-3: resume scan through /api/admin', () => {
  const page = streamObj(4, '', 'BT /F1 12 Tf (Siddhartha Udatala Resume Toronto) Tj ET q /Fm1 Do Q');
  const form = (text: string) => streamObj(5, '/Type /XObject /Subtype /Form /BBox [0 0 600 800]', `BT /F1 12 Tf (${text}) Tj ET`);

  it('live: a phone number in page content is rejected with 422', async () => {
    const live = await liveCtx();
    const r = await live.upload('public/resume.pdf', pdfDoc(streamObj(1, '', 'BT /F1 12 Tf (Call +1 416-555-0199) Tj ET')));
    expect(r.status).toBe(422);
    expect(((await r.json()) as { message: string }).message).toMatch(/phone number/);
  });

  it('live: a phone number in a Form XObject is rejected with 422 (PoC c)', async () => {
    const live = await liveCtx();
    expect((await live.upload('public/resume.pdf', pdfDoc(page, form('Call +1 416-555-0199')))).status).toBe(422);
  });

  it('live: an email in XMP metadata or in a hex UTF-16 Info /Author is rejected with 422', async () => {
    const live = await liveCtx();
    const xmp = streamObj(6, '/Type /Metadata /Subtype /XML', '<dc:creator>ada@example.com</dc:creator>');
    expect((await live.upload('public/resume.pdf', pdfDoc(page, form('Header'), xmp))).status).toBe(422);
    const author = 'FEFF' + [...'ada@example.com'].map((c) => c.charCodeAt(0).toString(16).padStart(4, '0')).join('');
    expect((await live.upload('public/resume.pdf', pdfDoc(page, form('Header'), `9 0 obj\n<< /Author <${author}> >>\nendobj`))).status).toBe(422);
  });

  it('live: a clean resume (including a real Form XObject) and the shipped public/resume.pdf are accepted and committed', async () => {
    const puts: Array<{ path: string; bytes: Uint8Array }> = [];
    const live = await liveCtx({ puts });
    expect((await live.upload('public/resume.pdf', pdfDoc(page, form('Education')))).status).toBe(200);
    expect((await live.upload('public/resume.pdf', VALID_PDF_BYTES)).status).toBe(200);
    expect(puts.map((p) => p.path)).toEqual(['public/resume.pdf', 'public/resume.pdf']);
  });

  it('live: the ReDoS payload (PoC d, 40 tokens, no TJ operator) fails fast as unreadable; with a TJ it scans and is accepted, both in well under a second', async () => {
    const live = await liveCtx();
    const poc = 'BT [' + '(a)'.repeat(40) + '] ET'; // before the fix this hung for hours; CPU limits are the only thing that stopped it
    const t = performance.now();
    const r = await live.upload('public/resume.pdf', pdfDoc(streamObj(4, '', poc)));
    // The scan is linear now (50 ms budget asserted in pdf.test.ts); the handler also verifies an RSA signature, so allow headroom here.
    expect(performance.now() - t).toBeLessThan(500);
    expect(r.status).toBe(422);
    expect(((await r.json()) as { message: string }).message).toMatch(/No readable text/);
    const t2 = performance.now();
    expect((await live.upload('public/resume.pdf', pdfDoc(streamObj(4, '', poc + ' BT [' + '(a)'.repeat(40) + '] TJ ET')))).status).toBe(200);
    expect(performance.now() - t2).toBeLessThan(500);
  });

  it('live: a decompression bomb (PoC e, 48 MB of zeros as ~48 KB) is rejected with 422 "could not be read"', async () => {
    const live = await liveCtx();
    const z = deflateSync(Buffer.alloc(48 * 1024 * 1024));
    const head = enc(`%PDF-1.4\n4 0 obj\n<< /Filter /FlateDecode /Length ${z.length} >>\nstream\n`);
    const bomb = cat(head, z, enc('\nendstream\nendobj\n%%EOF'));
    const r = await live.upload('public/resume.pdf', bomb);
    expect(r.status).toBe(422);
    expect(((await r.json()) as { message: string }).message).toMatch(/could not be read/);
  });

  it('preview (unauthenticated) mode never runs the PDF scan: ReDoS, bomb and quadratic payloads return 200 preview instantly', async () => {
    const payloads: Uint8Array[] = [
      pdfDoc(streamObj(4, '', 'BT [' + '(a)'.repeat(5000) + '] ET')),
      cat(enc('%PDF-1.4\n4 0 obj\n<< /Filter /FlateDecode >>\nstream\n'), deflateSync(Buffer.alloc(48 * 1024 * 1024)), enc('\nendstream\nendobj\n%%EOF')),
      enc('%PDF-1.4\n' + 'stream\nx\nendstream\n'.repeat(40_000)),
      pdfDoc(streamObj(1, '', 'BT (Call +1 416-555-0199) Tj ET')), // not scanned here, and nothing is written anywhere in preview
    ];
    for (const p of payloads) {
      const t = performance.now();
      const r = await previewUpload('public/resume.pdf', p);
      expect(performance.now() - t).toBeLessThan(200);
      expect(r.status).toBe(200);
      expect(((await r.json()) as { mode: string }).mode).toBe('preview');
    }
  });

  it('preview mode still enforces path, base64, size and %PDF magic', async () => {
    expect((await previewUpload('public/resume.pdf', enc('not a pdf'))).status).toBe(415);
    expect((await previewUpload('public/other.pdf', enc('%PDF-1.4'))).status).toBe(403);
    const r = await handle(req('POST', { body: { action: 'upload_asset', path: 'public/resume.pdf', contentBase64: '***' } }), {}, makeDeps());
    expect(r.status).toBe(400);
  });
});

describe('P1-4: image metadata is stripped before anything is committed (PoC f)', () => {
  const GPS_MARKERS = ['Exif', 'GPS', 'Photoshop 3.0', '8BIM', 'ns.adobe.com/xap', 'SECRET-LOCATION', '43.6532N', 'MPF', 'Canon', 'caBX', 'c2pa'];
  const exifTiff = [...ascii('Exif'), 0, 0, 0x4d, 0x4d, 0, 0x2a, 0, 0, 0, 8, 0, 1, 0x88, 0x25, 0, 4, 0, 0, 0, 1, 0, 0, 0, 0x1a, ...ascii('GPS 43.6532N SECRET-LOCATION Canon'), 0, 0, 0, 0];
  const seg = (marker: number, body: number[]) => [0xff, marker, (body.length + 2) >> 8, (body.length + 2) & 255, ...body];
  const SCAN = [0x00, 0xff, 0x00, 0x12, 0xff, 0xd0, 0x34, 0xff]; // FF00 stuffing, RSTn and a trailing FF fill byte (before EOI) must survive
  const jpeg = (...extra: number[][]) =>
    cat([0xff, 0xd8], ...extra, seg(0xdb, new Array(65).fill(1)), seg(0xc0, [8, 0, 1, 0, 1, 1, 1, 0x11, 0]), seg(0xda, [1, 1, 0, 0, 0x3f, 0]), SCAN, [0xff, 0xd9]);
  const JFIF = seg(0xe0, [...ascii('JFIF'), 0, 1, 1, 0, 0, 1, 0, 1, 0, 0]);
  const ICC = seg(0xe2, [...ascii('ICC_PROFILE'), 0, 1, 1, ...ascii('icc-bytes')]);
  const contains = (hay: Uint8Array, needle: string) => Buffer.from(hay).includes(Buffer.from(needle, 'latin1'));
  const committed = async (path: string, bytes: Uint8Array) => {
    const puts: Array<{ path: string; bytes: Uint8Array }> = [];
    const live = await liveCtx({ puts });
    const r = await live.upload(path, bytes);
    return { status: r.status, body: (await r.json()) as { error?: string }, put: puts[0]?.bytes };
  };
  const expectClean = (bytes: Uint8Array | undefined) => {
    expect(bytes).toBeDefined();
    for (const m of GPS_MARKERS) expect(contains(bytes!, m), m).toBe(false);
  };

  it('JPEG: removes APP1 Exif/GPS, APP13 Photoshop/IPTC, COM, XMP, MPF and C2PA segments, and the MPF image after EOI', async () => {
    const dirty = jpeg(
      JFIF,
      seg(0xe1, exifTiff),
      seg(0xe1, ascii('http://ns.adobe.com/xap/1.0/\0<x:xmpmeta>SECRET-LOCATION</x:xmpmeta>')),
      seg(0xed, [...ascii('Photoshop 3.0'), 0, ...ascii('8BIM'), 4, 4, 0, 0, ...ascii('SECRET-LOCATION')]),
      seg(0xfe, ascii('SECRET-LOCATION comment')),
      seg(0xe2, [...ascii('MPF'), 0, ...ascii('Canon')]),
      seg(0xeb, ascii('c2pa SECRET-LOCATION')),
      ICC,
    );
    const withTrailer = cat(dirty, [0xff, 0xd8], seg(0xe1, exifTiff), [0xff, 0xd9], ascii('GPS 43.6532N'));
    for (const input of [dirty, withTrailer]) {
      expect(contains(input, 'GPS'), 'fixture really contains GPS').toBe(true);
      const r = await committed('src/assets/images/avatar.jpg', input);
      expect(r.status).toBe(200);
      expectClean(r.put);
      expect(contains(r.put!, 'JFIF')).toBe(true);
      expect(contains(r.put!, 'ICC_PROFILE')).toBe(true);
      expect(Array.from(r.put!.slice(0, 2))).toEqual([0xff, 0xd8]);
      expect(Array.from(r.put!.slice(-2))).toEqual([0xff, 0xd9]);
      expect(r.put!.length).toBe(jpeg(JFIF, ICC).length); // exactly the structural bytes survive
      expect(Buffer.from(r.put!).includes(Buffer.from(SCAN))).toBe(true); // entropy data untouched
    }
  });

  it('JPEG: the PoC (f) Exif/GPS APP1-only file is no longer committed verbatim (it has no image data, so it is rejected)', async () => {
    const exif = [0x45, 0x78, 0x69, 0x66, 0, 0, 0x4d, 0x4d, 0, 0x2a, 0, 0, 0, 8, 0, 1, 0x88, 0x25, 0, 4, 0, 0, 0, 1, 0, 0, 0, 0x1a, 0, 0, 0, 0];
    const poc = new Uint8Array([0xff, 0xd8, 0xff, 0xe1, 0, exif.length + 2, ...exif, 0xff, 0xd9]);
    const puts: Array<{ path: string; bytes: Uint8Array }> = [];
    const live = await liveCtx({ puts });
    expect((await live.upload('src/assets/images/avatar.jpg', poc)).status).toBe(422);
    expect(puts).toHaveLength(0);
  });

  it('PNG: removes eXIf, tEXt, iTXt, zTXt, tIME and C2PA chunks and anything after IEND; keeps pixels and colour data', async () => {
    const dirty = cat(
      PNG_SIG,
      IHDR,
      pngChunk('eXIf', exifTiff),
      pngChunk('tEXt', ascii('Comment\0SECRET-LOCATION')),
      pngChunk('iTXt', ascii('XML:com.adobe.xmp\0\0\0\0\0ns.adobe.com/xap SECRET-LOCATION')),
      pngChunk('zTXt', ascii('Title\0\0SECRET-LOCATION')),
      pngChunk('tIME', [7, 0xea, 12, 17, 1, 2, 3]),
      pngChunk('caBX', ascii('c2pa SECRET-LOCATION')),
      pngChunk('gAMA', [0, 1, 0x86, 0xa0]),
      pngChunk('iCCP', [...ascii('icc'), 0, 0, 1, 2, 3]),
      IDAT,
      pngChunk('IEND', []),
      ascii('GPS 43.6532N appended'),
    );
    expect(contains(dirty, 'eXIf')).toBe(true);
    const r = await committed('src/assets/images/cover.png', dirty);
    expect(r.status).toBe(200);
    expectClean(r.put);
    for (const t of ['tEXt', 'iTXt', 'zTXt', 'tIME']) expect(contains(r.put!, t), t).toBe(false);
    expect(r.put).toEqual(cat(PNG_SIG, IHDR, pngChunk('gAMA', [0, 1, 0x86, 0xa0]), pngChunk('iCCP', [...ascii('icc'), 0, 0, 1, 2, 3]), IDAT, pngChunk('IEND', [])));
  });

  it('WebP: removes EXIF and XMP chunks, clears the VP8X flags, and rewrites the RIFF size', async () => {
    const chunk = (type: string, data: number[]) => [...ascii(type), ...le32(data.length), ...data, ...(data.length % 2 ? [0] : [])];
    const vp8 = chunk('VP8 ', [1, 2, 3, 4, 5, 6, 7, 8, 9]); // odd length: exercises padding
    const vp8x = (flags: number) => chunk('VP8X', [flags, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
    const riff = (...chunks: number[][]) => {
      const body = cat(ascii('WEBP'), ...chunks);
      return cat(ascii('RIFF'), le32(body.length), body);
    };
    const dirty = cat(riff(vp8x(0x2c), chunk('ICCP', [1, 2, 3, 4]), vp8, chunk('EXIF', exifTiff), chunk('XMP ', ascii('ns.adobe.com/xap SECRET-LOCATION GPS'))), ascii('GPS 43.6532N appended'));
    expect(contains(dirty, 'EXIF')).toBe(true);
    const r = await committed('src/assets/images/avatar.webp', dirty);
    expect(r.status).toBe(200);
    expectClean(r.put);
    expect(contains(r.put!, 'EXIF')).toBe(false);
    expect(contains(r.put!, 'XMP ')).toBe(false);
    expect(r.put).toEqual(riff(vp8x(0x20), chunk('ICCP', [1, 2, 3, 4]), vp8)); // ICC flag kept; EXIF (0x08) and XMP (0x04) cleared
    expect(new DataView(r.put!.buffer, r.put!.byteOffset).getUint32(4, true)).toBe(r.put!.length - 8);
  });

  it('a clean image passes through byte-for-byte', async () => {
    const r = await committed('src/assets/images/avatar.png', PNG_BYTES);
    expect(r.put).toEqual(PNG_BYTES);
    const j = jpeg(JFIF);
    expect((await committed('src/assets/images/avatar.jpg', j)).put).toEqual(j);
  });

  it('malformed images are rejected with 422 and never committed (truncated, bad lengths, zero size, no pixel data)', async () => {
    const bad: Array<[string, Uint8Array]> = [
      ['src/assets/images/a.png', PNG_BYTES.slice(0, 20)],
      ['src/assets/images/a.png', cat(PNG_SIG, [0, 0, 0, 0])],
      ['src/assets/images/a.png', cat(PNG_SIG, pngChunk('IHDR', [...be32(0), ...be32(1), 8, 0, 0, 0, 0]), IDAT, pngChunk('IEND', []))],
      ['src/assets/images/a.png', cat(PNG_SIG, IHDR, pngChunk('IEND', []))],
      ['src/assets/images/a.jpg', cat([0xff, 0xd8, 0xff, 0xe1, 0xff, 0xff, 1, 2, 3])],
      ['src/assets/images/a.jpg', jpeg().slice(0, -2)],
      ['src/assets/images/a.webp', cat(ascii('RIFF'), le32(500), ascii('WEBP'), ascii('VP8 '), le32(4), [1, 2, 3, 4])],
      ['src/assets/images/a.webp', cat(ascii('RIFF'), le32(12), ascii('WEBP'), ascii('EXIF'), le32(0))],
    ];
    for (const [path, bytes] of bad) {
      const r = await committed(path, bytes);
      expect(r.status, `${path} ${bytes.length}`).toBe(422);
      expect(r.put).toBeUndefined();
    }
  });

  it('preview mode returns the same validation result (images are cheap to check) but writes nothing', async () => {
    expect((await previewUpload('src/assets/images/a.jpg', cat([0xff, 0xd8, 0xff, 0xe1, 0xff, 0xff, 1]))).status).toBe(422);
    expect((await previewUpload('src/assets/images/a.png', PNG_BYTES)).status).toBe(200);
  });
});
