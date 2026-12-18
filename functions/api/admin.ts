// Cloudflare Pages Function: /api/admin - the built-in profile editor backend. No database, no third party
// besides GitHub (the repo is the database) and Cloudflare Access (identity).
//
// Modes
//   live     all of CF_ACCESS_TEAM_DOMAIN, CF_ACCESS_AUD, ADMIN_EMAIL, GITHUB_TOKEN, GITHUB_REPO are set.
//            Every request needs a valid Cf-Access-Jwt-Assertion (RS256, JWKS-verified, exp/nbf/aud/email).
//   preview  anything missing. GET returns the bundled profile; POST validates and answers 200 without
//            writing anywhere. Never a 500.
//
// Defense in depth, in order: method -> Origin (+ X-Requested-With on POST) -> Access JWT (live) -> body size ->
// JSON -> strict validation (schema + compliance, path allowlist, magic bytes, resume privacy scan) -> GitHub.
import { parse, stringify } from 'yaml';
import { resumeProblem } from '../../src/lib/pdf-scan';
import { imageRefIssues, validateProfile, type FieldIssue } from '../../src/lib/admin-validate';
import { PROFILE_YAML } from '../../src/lib/profile-snapshot.generated';

export interface Env {
  CF_ACCESS_TEAM_DOMAIN?: string;
  CF_ACCESS_AUD?: string;
  ADMIN_EMAIL?: string;
  GITHUB_TOKEN?: string;
  GITHUB_REPO?: string;
}

export interface Deps {
  fetch: typeof fetch;
  /** epoch milliseconds */
  now: () => number;
  /** JWKS cache, shared across requests in production, fresh per test. */
  jwksCache: Map<string, { keys: Jwk[]; at: number }>;
}

interface Jwk {
  kid?: string;
  kty?: string;
  alg?: string;
  n?: string;
  e?: string;
}

export const PREVIEW_MESSAGE = 'Preview mode: configure Cloudflare Access + GITHUB_TOKEN to save directly to GitHub.';
export const SAVED_MESSAGE = 'Saved to GitHub — Cloudflare Pages will publish in ~40s';
export const PROFILE_PATH = 'src/content/profile.yaml';
const MAX_BODY_BYTES = 8 * 1024 * 1024;
const MAX_IMAGE_BYTES = 4 * 1024 * 1024;
const MAX_PDF_BYTES = 5 * 1024 * 1024;
const JWKS_TTL_MS = 10 * 60 * 1000;
const BRANCH = 'main';

const SECURITY_HEADERS = {
  'content-type': 'application/json; charset=utf-8',
  'cache-control': 'no-store',
  'x-robots-tag': 'noindex, nofollow',
  'x-content-type-options': 'nosniff',
};
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: SECURITY_HEADERS });
const fail = (status: number, error: string, extra: Record<string, unknown> = {}) => json({ ok: false, error, ...extra }, status);

// ---------------------------------------------------------------- encoding helpers
const b64urlToBytes = (s: string) => {
  const pad = s.replace(/-/g, '+').replace(/_/g, '/');
  const bin = atob(pad + '='.repeat((4 - (pad.length % 4)) % 4));
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
};
export const bytesToB64 = (b: Uint8Array) => {
  let bin = '';
  for (let i = 0; i < b.length; i += 0x8000) bin += String.fromCharCode(...b.subarray(i, i + 0x8000));
  return btoa(bin);
};
const utf8 = (s: string) => new TextEncoder().encode(s);
const BASE64 = /^[A-Za-z0-9+/]*={0,2}$/;

// ---------------------------------------------------------------- Cloudflare Access JWT
type AuthResult = { ok: true; email: string } | { ok: false; status: 401 | 403; error: string };
const deny = (status: 401 | 403, error: string): AuthResult => ({ ok: false, status, error });

export const teamHost = (raw: string) => raw.trim().replace(/^https?:\/\//i, '').replace(/\/+$/, '').toLowerCase();

async function loadJwks(host: string, deps: Deps, force: boolean): Promise<Jwk[]> {
  const cached = deps.jwksCache.get(host);
  if (cached && !force && deps.now() - cached.at < JWKS_TTL_MS) return cached.keys;
  const res = await deps.fetch(`https://${host}/cdn-cgi/access/certs`, { headers: { accept: 'application/json' } });
  if (!res.ok) throw new Error(`jwks ${res.status}`);
  const body = (await res.json()) as { keys?: Jwk[] };
  const keys = Array.isArray(body.keys) ? body.keys : [];
  deps.jwksCache.set(host, { keys, at: deps.now() });
  return keys;
}

export async function verifyAccessJwt(token: string | null, env: Env, deps: Deps): Promise<AuthResult> {
  if (!token) return deny(401, 'missing-access-token');
  const parts = token.split('.');
  if (parts.length !== 3 || parts.some((p) => !/^[A-Za-z0-9_-]+$/.test(p))) return deny(401, 'malformed-access-token');
  let header: { alg?: string; kid?: string };
  let claims: { exp?: unknown; nbf?: unknown; aud?: unknown; email?: unknown; iss?: unknown };
  try {
    header = JSON.parse(new TextDecoder().decode(b64urlToBytes(parts[0]!)));
    claims = JSON.parse(new TextDecoder().decode(b64urlToBytes(parts[1]!)));
  } catch {
    return deny(401, 'malformed-access-token');
  }
  if (header.alg !== 'RS256' || typeof header.kid !== 'string') return deny(401, 'unsupported-token-algorithm');

  const host = teamHost(env.CF_ACCESS_TEAM_DOMAIN ?? '');
  let jwk: Jwk | undefined;
  try {
    jwk = (await loadJwks(host, deps, false)).find((k) => k.kid === header.kid);
    if (!jwk) jwk = (await loadJwks(host, deps, true)).find((k) => k.kid === header.kid); // key rotation
  } catch {
    return deny(401, 'access-keys-unavailable');
  }
  if (!jwk || jwk.kty !== 'RSA' || !jwk.n || !jwk.e) return deny(401, 'unknown-signing-key');

  try {
    const key = await crypto.subtle.importKey('jwk', { kty: 'RSA', n: jwk.n, e: jwk.e, alg: 'RS256', ext: true }, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
    const valid = await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, b64urlToBytes(parts[2]!), utf8(`${parts[0]}.${parts[1]}`));
    if (!valid) return deny(401, 'bad-token-signature');
  } catch {
    return deny(401, 'bad-token-signature');
  }

  const nowSec = Math.floor(deps.now() / 1000);
  if (typeof claims.exp !== 'number' || claims.exp <= nowSec) return deny(401, 'token-expired');
  if (claims.nbf !== undefined && (typeof claims.nbf !== 'number' || claims.nbf > nowSec)) return deny(401, 'token-not-yet-valid');
  if (claims.iss !== undefined && claims.iss !== `https://${host}`) return deny(403, 'wrong-issuer');
  const aud = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
  if (!aud.includes(env.CF_ACCESS_AUD)) return deny(403, 'wrong-audience');
  const email = typeof claims.email === 'string' ? claims.email.trim().toLowerCase() : '';
  if (!email || email !== (env.ADMIN_EMAIL ?? '').trim().toLowerCase()) return deny(403, 'not-the-admin');
  return { ok: true, email };
}

// ---------------------------------------------------------------- asset validation
const IMAGE_PATH = /^src\/assets\/images\/[a-z0-9]+(?:-[a-z0-9]+)*\.(png|jpe?g|webp|svg)$/;
const RESUME_PATH = 'public/resume.pdf';

const startsWith = (b: Uint8Array, sig: number[], at = 0) => sig.every((x, i) => b[at + i] === x);
const ascii = (b: Uint8Array, from: number, to: number) => String.fromCharCode(...b.subarray(from, to));

export function sniffImage(bytes: Uint8Array): 'png' | 'jpg' | 'webp' | 'svg' | null {
  if (startsWith(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return 'png';
  if (startsWith(bytes, [0xff, 0xd8, 0xff])) return 'jpg';
  if (ascii(bytes, 0, 4) === 'RIFF' && ascii(bytes, 8, 12) === 'WEBP') return 'webp';
  const head = new TextDecoder().decode(bytes.subarray(0, 4096)).replace(/^﻿/, '');
  if (/^\s*(?:<\?xml[^>]*>\s*)?(?:<!--[\s\S]*?-->\s*)*(?:<!DOCTYPE svg[^>]*>\s*)?<svg[\s>]/i.test(head)) return 'svg';
  return null;
}

/** SVG is markup: reject anything executable or that reaches off-site. */
export function svgProblem(bytes: Uint8Array): string | null {
  const t = new TextDecoder().decode(bytes);
  if (/<script|<foreignObject|<iframe|<embed|<object|\son[a-z]+\s*=|javascript:|data:text\/html|<!ENTITY/i.test(t)) return 'SVG contains scripts, event handlers or embedded content. Export a plain SVG.';
  if (/(?:xlink:)?href\s*=\s*["']\s*(?!#|data:image\/(?:png|jpe?g|webp);)/i.test(t)) return 'SVG references external resources. Export a self-contained SVG.';
  return null;
}

type AssetOk = { ok: true; path: string; bytes: Uint8Array; kind: 'image' | 'pdf' };
type AssetErr = { ok: false; status: number; error: string; message: string };

export async function validateAsset(path: unknown, contentBase64: unknown): Promise<AssetOk | AssetErr> {
  const bad = (error: string, message: string, status = 400): AssetErr => ({ ok: false, status, error, message });
  if (typeof path !== 'string' || typeof contentBase64 !== 'string') return bad('bad-request', 'path and contentBase64 are required.');
  const img = IMAGE_PATH.exec(path);
  const isResume = path === RESUME_PATH;
  if (!img && !isResume) return bad('path-not-allowed', 'Only src/assets/images/<name>.(png|jpg|jpeg|webp|svg) and public/resume.pdf can be uploaded.', 403);
  if (!BASE64.test(contentBase64) || contentBase64.length % 4 === 1) return bad('bad-base64', 'Upload is not valid base64.');
  const max = isResume ? MAX_PDF_BYTES : MAX_IMAGE_BYTES;
  if (Math.floor((contentBase64.length * 3) / 4) > max + 3) return bad('too-large', `File is larger than ${max / 1024 / 1024}MB.`, 413);
  let bytes: Uint8Array;
  try {
    bytes = Uint8Array.from(atob(contentBase64), (c) => c.charCodeAt(0));
  } catch {
    return bad('bad-base64', 'Upload is not valid base64.');
  }
  if (bytes.length === 0) return bad('empty-file', 'File is empty.');
  if (bytes.length > max) return bad('too-large', `File is larger than ${max / 1024 / 1024}MB.`, 413);

  if (isResume) {
    if (ascii(bytes, 0, 5) !== '%PDF-') return bad('bad-magic-bytes', 'File is not a PDF.', 415);
    const problem = await resumeProblem(bytes);
    if (problem) return bad('resume-rejected', problem, 422);
    return { ok: true, path, bytes, kind: 'pdf' };
  }
  const kind = sniffImage(bytes);
  const want = img![1] === 'jpeg' ? 'jpg' : img![1];
  if (!kind || kind !== want) return bad('bad-magic-bytes', 'File contents do not match the file extension (PNG, JPEG, WebP or SVG expected).', 415);
  if (kind === 'svg') {
    const problem = svgProblem(bytes);
    if (problem) return bad('svg-rejected', problem, 422);
  }
  return { ok: true, path, bytes, kind: 'image' };
}

// ---------------------------------------------------------------- profile <-> YAML
/** Leading `#` block of the existing file (the editing guide), so saves never strip it. */
export const leadingComments = (yamlText: string) => /^(?:#.*\r?\n)+/.exec(yamlText)?.[0] ?? '';

function prune(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(prune);
  if (v && typeof v === 'object') {
    return Object.fromEntries(
      Object.entries(v)
        .filter(([k, x]) => !(k === 'hidden' && x === false) && x !== undefined)
        .map(([k, x]) => [k, prune(x)]),
    );
  }
  return v;
}

export function serializeProfile(data: unknown, header = ''): string {
  const body = stringify(prune(data), { defaultStringType: 'QUOTE_DOUBLE', defaultKeyType: 'PLAIN', lineWidth: 0, minContentWidth: 0 });
  return (header ? header.replace(/\s*$/, '\n\n') : '') + body;
}

// ---------------------------------------------------------------- GitHub Contents API
interface GhFile {
  sha: string;
  text: string;
}

class GithubError extends Error {
  constructor(public status: number) {
    super(`github ${status}`);
  }
}

function gh(env: Env, deps: Deps) {
  const base = `https://api.github.com/repos/${env.GITHUB_REPO}/contents/`;
  const headers = {
    authorization: `Bearer ${env.GITHUB_TOKEN}`,
    accept: 'application/vnd.github+json',
    'x-github-api-version': '2022-11-28',
    'user-agent': 'siddharthaudatala-com-admin',
  };
  const url = (path: string) => base + path.split('/').map(encodeURIComponent).join('/');
  return {
    /** null when the file does not exist. */
    async get(path: string): Promise<GhFile | null> {
      const res = await deps.fetch(`${url(path)}?ref=${BRANCH}`, { headers });
      if (res.status === 404) return null;
      if (!res.ok) throw new GithubError(res.status);
      const j = (await res.json()) as { sha: string; content?: string; encoding?: string };
      const content = j.content ? new TextDecoder().decode(Uint8Array.from(atob(j.content.replace(/\s/g, '')), (c) => c.charCodeAt(0))) : '';
      return { sha: j.sha, text: content };
    },
    async put(path: string, message: string, content: Uint8Array, sha: string | undefined) {
      const res = await deps.fetch(url(path), {
        method: 'PUT',
        headers: { ...headers, 'content-type': 'application/json' },
        body: JSON.stringify({ message, content: bytesToB64(content), branch: BRANCH, ...(sha ? { sha } : {}) }),
      });
      if (!res.ok) throw new GithubError(res.status);
      const j = (await res.json()) as { content?: { sha?: string }; commit?: { html_url?: string } };
      return { sha: j.content?.sha ?? '', commitUrl: j.commit?.html_url ?? null };
    },
  };
}

const githubFailure = (e: unknown) => {
  if (e instanceof GithubError && (e.status === 409 || e.status === 422)) {
    return fail(409, 'conflict', { message: 'The file changed on GitHub since you loaded it. Reload to get the latest version, then re-apply your edit.' });
  }
  console.error('admin: github request failed', e instanceof Error ? e.message : 'unknown'); // status only, never tokens or content
  return fail(502, 'github', { message: 'GitHub rejected the request. Check GITHUB_TOKEN permissions (Contents: read & write) and GITHUB_REPO.' });
};

// ---------------------------------------------------------------- handler
export const isLive = (env: Env) =>
  Boolean(env.CF_ACCESS_TEAM_DOMAIN?.trim() && env.CF_ACCESS_AUD?.trim() && env.ADMIN_EMAIL?.trim() && env.GITHUB_TOKEN?.trim() && env.GITHUB_REPO?.trim());

const REPO = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;

export async function handle(request: Request, env: Env, deps: Deps): Promise<Response> {
  if (request.method !== 'GET' && request.method !== 'POST') return json({ ok: false, error: 'method' }, 405);

  // CSRF: same-origin only. Browsers may omit Origin on same-origin GET; a POST must always carry a matching one.
  const origin = request.headers.get('origin');
  const self = new URL(request.url).origin;
  if (origin !== null ? origin !== self : request.method === 'POST') return fail(403, 'bad-origin');
  if (request.method === 'POST' && request.headers.get('x-requested-with') !== 'fetch') return fail(403, 'csrf');

  const live = isLive(env);
  if (live) {
    if (!REPO.test(env.GITHUB_REPO!.trim())) return fail(500, 'misconfigured', { message: 'GITHUB_REPO must look like owner/repo.' });
    const auth = await verifyAccessJwt(request.headers.get('cf-access-jwt-assertion'), env, deps);
    if (!auth.ok) return fail(auth.status, auth.error);
  }
  const github = live ? gh({ ...env, GITHUB_REPO: env.GITHUB_REPO!.trim(), GITHUB_TOKEN: env.GITHUB_TOKEN!.trim() }, deps) : null;

  if (request.method === 'GET') {
    if (!github) return json({ mode: 'preview', message: PREVIEW_MESSAGE, profile: parse(PROFILE_YAML) });
    try {
      const file = await github.get(PROFILE_PATH);
      if (!file) return fail(502, 'github', { message: `${PROFILE_PATH} was not found on ${BRANCH}.` });
      return json({ mode: 'live', profile: parse(file.text), sha: file.sha });
    } catch (e) {
      return githubFailure(e);
    }
  }

  const lenHeader = Number(request.headers.get('content-length') ?? 0);
  if (lenHeader > MAX_BODY_BYTES) return fail(413, 'too-large');
  const raw = await request.text();
  if (raw.length > MAX_BODY_BYTES) return fail(413, 'too-large');
  let body: { action?: unknown; profile?: unknown; sha?: unknown; path?: unknown; contentBase64?: unknown };
  try {
    body = JSON.parse(raw);
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw new Error('shape');
  } catch {
    return fail(400, 'bad-json');
  }

  if (body.action === 'save_profile') {
    const v = validateProfile(body.profile);
    const issues: FieldIssue[] = v.ok ? imageRefIssues(v.data) : v.issues;
    if (!v.ok || issues.length) return fail(400, 'invalid-profile', { errors: issues });
    if (!github) return json({ mode: 'preview', ok: true, message: PREVIEW_MESSAGE });
    if (typeof body.sha !== 'string' || !/^[0-9a-f]{40}$/.test(body.sha)) return fail(400, 'missing-sha', { message: 'Reload the editor: the file version (sha) is missing.' });
    try {
      // Never publish a profile that references an image that is not in the repo (it would break the Astro build).
      const refs = new Set([v.data.profile.avatar, v.data.profile.cover, ...v.data.projects.map((p) => p.previewImage)]);
      const missing: FieldIssue[] = [];
      for (const ref of refs) {
        if (!(await github.get(ref.replace('../assets/', 'src/assets/')))) {
          missing.push({ path: ref === v.data.profile.avatar ? 'profile.avatar' : ref === v.data.profile.cover ? 'profile.cover' : `projects.${v.data.projects.findIndex((p) => p.previewImage === ref)}.previewImage`, message: 'That image is not in the repository. Upload it first.' });
        }
      }
      if (missing.length) return fail(400, 'invalid-profile', { errors: missing });
      const current = await github.get(PROFILE_PATH);
      const out = await github.put(PROFILE_PATH, 'admin: update profile content', utf8(serializeProfile(v.data, leadingComments(current?.text ?? ''))), body.sha);
      return json({ mode: 'live', ok: true, message: SAVED_MESSAGE, sha: out.sha, commitUrl: out.commitUrl });
    } catch (e) {
      return githubFailure(e);
    }
  }

  if (body.action === 'upload_asset') {
    const a = await validateAsset(body.path, body.contentBase64);
    if (!a.ok) return fail(a.status, a.error, { message: a.message });
    const ref = a.kind === 'image' ? a.path.replace('src/assets/', '../assets/') : null;
    if (!github) return json({ mode: 'preview', ok: true, message: PREVIEW_MESSAGE, path: a.path, ref });
    try {
      const existing = await github.get(a.path); // replacing a file needs its current sha
      const out = await github.put(a.path, `admin: upload ${a.path}`, a.bytes, existing?.sha);
      return json({ mode: 'live', ok: true, message: SAVED_MESSAGE, path: a.path, ref, commitUrl: out.commitUrl });
    } catch (e) {
      return githubFailure(e);
    }
  }

  return fail(400, 'unknown-action');
}

interface PagesContext {
  request: Request;
  env: Env;
}
const jwksCache: Deps['jwksCache'] = new Map();
const runtimeDeps: Deps = { fetch: (...args) => fetch(...args), now: () => Date.now(), jwksCache };

export const onRequest = ({ request, env }: PagesContext) => handle(request, env, runtimeDeps);
