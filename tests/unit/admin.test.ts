import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse } from 'yaml';
import { bytesToB64, handle, PREVIEW_MESSAGE, SAVED_MESSAGE, type Deps, type Env } from '../../functions/api/admin';

const SELF = 'https://siddharthaudatala.com';
const PROFILE_YAML = readFileSync(join(process.cwd(), 'src/content/profile.yaml'), 'utf8');
const VALID_PROFILE = parse(PROFILE_YAML);
const VALID_SHA = 'a'.repeat(40);
const PNG_BYTES = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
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

function makeDeps(opts: { jwks?: unknown[]; githubPut?: { status?: number; sha?: string }; githubGet?: Record<string, { sha: string; text: string } | null>; now?: number } = {}): Deps {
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

  it('upload_asset: rejects path traversal, mismatched magic bytes, SVG scripts, and resume PDF with phone number', async () => {
    const deps = makeDeps();
    expect((await handle(req('POST', { body: { action: 'upload_asset', path: '../secrets.txt', contentBase64: bytesToB64(PNG_BYTES) } }), {}, deps)).status).toBe(403);
    expect((await handle(req('POST', { body: { action: 'upload_asset', path: 'src/assets/images/avatar.png', contentBase64: bytesToB64(new TextEncoder().encode('not-a-png')) } }), {}, deps)).status).toBe(415);
    expect(
      (
        await handle(
          req('POST', {
            body: {
              action: 'upload_asset',
              path: 'src/assets/images/avatar.svg',
              contentBase64: bytesToB64(new TextEncoder().encode('<svg><script>alert(1)</script></svg>')),
            },
          }),
          {},
          deps,
        )
      ).status,
    ).toBe(422);

    const okPng = await handle(req('POST', { body: { action: 'upload_asset', path: 'src/assets/images/avatar.png', contentBase64: bytesToB64(PNG_BYTES) } }), {}, deps);
    expect(okPng.status).toBe(200);

    const okPdf = await handle(req('POST', { body: { action: 'upload_asset', path: 'public/resume.pdf', contentBase64: bytesToB64(VALID_PDF_BYTES) } }), {}, deps);
    expect(okPdf.status).toBe(200);

    const pdfWithPhone = new TextEncoder().encode('%PDF-1.4\n1 0 obj\n<< /Length 36 >>\nstream\nBT /F1 12 Tf (Call +1 416-555-0199) Tj ET\nendstream\nendobj\n%%EOF');
    const badPdf = await handle(req('POST', { body: { action: 'upload_asset', path: 'public/resume.pdf', contentBase64: bytesToB64(pdfWithPhone) } }), {}, deps);
    expect(badPdf.status).toBe(422);
  });
});
