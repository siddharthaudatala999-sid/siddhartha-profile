import { describe, expect, it, vi } from 'vitest';
import { buildMime, handle, onRequest, type Deps, type Env } from '../../functions/api/contact';
import { PROJECT_SLUGS } from '../../src/lib/schema';
import { TOPIC_VALUES } from '../../src/lib/contact-schema';

const URL_ = 'https://siddharthaudatala.com/api/contact';
const valid = { name: 'Ada Lovelace', email: 'ada@example.com', topic: 'nirman', message: 'Hello, I would like to talk about Nirman.' };

const post = (body: unknown, headers: Record<string, string> = {}) =>
  new Request(URL_, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: typeof body === 'string' ? body : JSON.stringify(body) });

function setup(over: { turnstile?: boolean; resend?: boolean } = {}) {
  const sent: Array<{ from: string; to: string; raw: string }> = [];
  class FakeEmailMessage {
    constructor(public from: string, public to: string, public raw: string) {}
  }
  const fetchMock = vi.fn(async (url: string | URL | Request, _init?: RequestInit) => {
    const u = String(url);
    if (u.includes('siteverify')) return new Response(JSON.stringify({ success: over.turnstile ?? true }));
    if (u.includes('resend.com')) return new Response('{}', { status: 200 });
    return new Response('?', { status: 500 });
  });
  const deps: Deps = { fetch: fetchMock as unknown as typeof fetch, loadEmailMessage: async () => FakeEmailMessage };
  const binding = { send: vi.fn(async (m: unknown) => void sent.push(m as FakeEmailMessage)) };
  const env: Env = { TURNSTILE_SECRET_KEY: 'secret', CONTACT_TO: 'inbox@example.net', SEND_EMAIL: binding };
  return { deps, env, sent, binding, fetchMock };
}

const body = async (r: Response) => (await r.json()) as Record<string, unknown>;

describe('POST /api/contact', () => {
  it('honeypot: silent 200 that looks like success, nothing verified or sent', async () => {
    const s = setup();
    const r = await handle(post({ ...valid, company_url: 'http://spam.example' }), s.env, s.deps);
    expect(r.status).toBe(200);
    expect(await body(r)).toEqual({ ok: true, mode: 'live' });
    expect(s.fetchMock).not.toHaveBeenCalled();
    expect(s.binding.send).not.toHaveBeenCalled();
  });

  it('honeypot wins even over otherwise invalid input', async () => {
    const r = await handle(post({ company_url: 'x' }), {}, setup().deps);
    expect(r.status).toBe(200);
  });

  it('rejects invalid input with 400 and per-field errors', async () => {
    const s = setup();
    for (const bad of [
      { ...valid, email: 'nope' },
      { ...valid, name: '' },
      { ...valid, message: 'short' },
      { ...valid, topic: 'bogus' },
      { ...valid, name: 'a'.repeat(101) },
      { ...valid, name: 'Eve\r\nBcc: victim@example.com' },
    ]) {
      const r = await handle(post(bad), s.env, s.deps);
      expect(r.status).toBe(400);
      const b = await body(r);
      expect(b.ok).toBe(false);
      expect(Object.keys(b.errors as object).length).toBeGreaterThan(0);
    }
    expect(s.binding.send).not.toHaveBeenCalled();
  });

  it('malformed JSON / non-object -> 400, oversize -> 413, wrong method -> 405, cross-origin -> 403', async () => {
    const s = setup();
    expect((await handle(post('{nope'), s.env, s.deps)).status).toBe(400);
    expect((await handle(post('[]'), s.env, s.deps)).status).toBe(400);
    expect((await handle(post({ ...valid, message: 'x'.repeat(20000) }), s.env, s.deps)).status).toBe(413);
    expect((await handle(new Request(URL_), s.env, s.deps)).status).toBe(405);
    expect((await handle(post(valid, { origin: 'https://evil.example' }), s.env, s.deps)).status).toBe(403);
    expect((await handle(post(valid, { origin: 'https://siddharthaudatala.com' }), {}, s.deps)).status).toBe(200);
  });

  it.each([
    ['no secrets at all', {}],
    ['no Turnstile secret', { CONTACT_TO: 'a@b.co', RESEND_API_KEY: 'k' }],
    ['no transport', { TURNSTILE_SECRET_KEY: 's', CONTACT_TO: 'a@b.co' }],
    ['no destination', { TURNSTILE_SECRET_KEY: 's', RESEND_API_KEY: 'k' }],
    ['blank values', { TURNSTILE_SECRET_KEY: ' ', CONTACT_TO: ' ', RESEND_API_KEY: ' ' }],
  ] as [string, Env][])('preview mode (%s): 200 { mode: preview }, never 500, nothing sent', async (_n, env) => {
    const s = setup();
    const r = await handle(post(valid), env, s.deps);
    expect(r.status).toBe(200);
    expect(await body(r)).toEqual({ ok: true, mode: 'preview' });
    expect(s.fetchMock).not.toHaveBeenCalled();
  });

  it('preview also works through the real exported handler with an empty env', async () => {
    const r = await onRequest({ request: post(valid), env: {} });
    expect(r.status).toBe(200);
    expect(await body(r)).toEqual({ ok: true, mode: 'preview' });
    expect((await onRequest({ request: new Request(URL_, { method: 'GET' }), env: {} })).status).toBe(405);
  });

  it('live: verifies Turnstile server-side, then sends via Email Routing with From + Reply-To', async () => {
    const s = setup();
    const r = await handle(post({ ...valid, token: 'tok' }, { 'cf-connecting-ip': '203.0.113.9' }), s.env, s.deps);
    expect(r.status).toBe(200);
    expect(await body(r)).toEqual({ ok: true, mode: 'live' });
    const [, init] = s.fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    const form = init.body as URLSearchParams;
    expect(form.get('secret')).toBe('secret');
    expect(form.get('response')).toBe('tok');
    expect(form.get('remoteip')).toBe('203.0.113.9');
    expect(s.sent).toHaveLength(1);
    const m = s.sent[0]!;
    expect(m.from).toBe('contact@siddharthaudatala.com');
    expect(m.to).toBe('inbox@example.net');
    expect(m.raw).toContain('From: siddharthaudatala.com <contact@siddharthaudatala.com>\r\n');
    expect(m.raw).toContain('Reply-To: Ada Lovelace <ada@example.com>\r\n');
    expect(m.raw).toMatch(/\r\nMessage-ID: <[^>]+@siddharthaudatala\.com>\r\n/);
    const payload = m.raw.split('\r\n\r\n')[1]!.replace(/\r\n/g, '');
    expect(Buffer.from(payload, 'base64').toString('utf8')).toContain(valid.message);
  });

  it('live: missing or rejected Turnstile token -> 400 verification, nothing sent', async () => {
    const s = setup({ turnstile: false });
    const bad = await handle(post({ ...valid, token: 'tok' }), s.env, s.deps);
    expect(bad.status).toBe(400);
    expect(await body(bad)).toEqual({ ok: false, error: 'verification' });
    const none = await handle(post(valid), setup().env, setup().deps);
    expect(none.status).toBe(400);
    expect(s.binding.send).not.toHaveBeenCalled();
  });

  it('falls back to Resend when the binding is absent or throws', async () => {
    for (const mode of ['absent', 'throws'] as const) {
      const s = setup();
      const env: Env = { ...s.env, RESEND_API_KEY: 'rk' };
      if (mode === 'absent') delete env.SEND_EMAIL;
      else s.binding.send.mockRejectedValueOnce(new Error('boom'));
      const r = await handle(post({ ...valid, token: 't' }), env, s.deps);
      expect(r.status, mode).toBe(200);
      const call = s.fetchMock.mock.calls.find((c) => String(c[0]).includes('resend.com'))!;
      const init = call[1] as unknown as RequestInit;
      expect((init.headers as Record<string, string>).authorization).toBe('Bearer rk');
      const sent = JSON.parse(init.body as string);
      expect(sent).toMatchObject({ from: 'siddharthaudatala.com <contact@siddharthaudatala.com>', to: ['inbox@example.net'], reply_to: 'ada@example.com' });
    }
  });

  it('delivery failure is a 502, not a 500, and leaks no detail', async () => {
    const s = setup();
    s.binding.send.mockRejectedValue(new Error('smtp secret detail'));
    const r = await handle(post({ ...valid, token: 't' }), s.env, s.deps);
    expect(r.status).toBe(502);
    expect(await body(r)).toEqual({ ok: false, error: 'delivery' });
  });

  it('logs delivery failures without PII', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const s = setup();
    s.binding.send.mockRejectedValue(new Error('boom'));
    await handle(post({ ...valid, token: 't' }), s.env, s.deps);
    expect(spy).toHaveBeenCalledTimes(1);
    const logged = JSON.stringify(spy.mock.calls);
    expect(logged).toContain('boom');
    expect(logged).not.toContain(valid.email);
    expect(logged).not.toContain(valid.name);
    spy.mockRestore();
  });

  it('delivers via MAILER Service Binding (Cloudflare Email Routing companion Worker) without SEND_EMAIL or Resend', async () => {
    const s = setup();
    let captured: { from: string; to: string; raw: string } | null = null;
    const mailer = {
      fetch: vi.fn(async (req: Request) => {
        captured = (await req.json()) as { from: string; to: string; raw: string };
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      }),
    };
    const r = await handle(
      post({ ...valid, token: 't' }),
      { TURNSTILE_SECRET_KEY: 'sec', CONTACT_TO: 'owner@example.com', MAILER: mailer },
      s.deps,
    );
    expect(r.status).toBe(200);
    expect(await body(r)).toEqual({ ok: true, mode: 'live' });
    expect(mailer.fetch).toHaveBeenCalledTimes(1);
    expect(captured).not.toBeNull();
    expect(captured!.from).toBe('contact@siddharthaudatala.com');
    expect(captured!.to).toBe('owner@example.com');
    expect(captured!.raw).toContain('Reply-To: Ada Lovelace <ada@example.com>');
  });

  it('returns 502 if MAILER Service Binding fails and no fallback is configured', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const s = setup();
    const mailer = { fetch: vi.fn(async () => new Response('err', { status: 502 })) };
    const r = await handle(
      post({ ...valid, token: 't' }),
      { TURNSTILE_SECRET_KEY: 'sec', CONTACT_TO: 'owner@example.com', MAILER: mailer },
      s.deps,
    );
    expect(r.status).toBe(502);
    expect(await body(r)).toEqual({ ok: false, error: 'delivery' });
    spy.mockRestore();
  });
});

describe('buildMime', () => {
  it('cannot be header-injected through name/email', () => {
    const raw = buildMime({ to: 'a@b.co\r\nBcc: x@y.z', name: 'Eve\r\nBcc: v@x.y', email: 'e@x.co', topic: 'general', message: 'hi there friend' });
    const head = raw.split('\r\n\r\n')[0]!.split('\r\n');
    expect(head.filter((l) => /^bcc:/i.test(l))).toEqual([]);
    expect(head.find((l) => l.startsWith('Reply-To:'))).toBe('Reply-To: "Eve Bcc: v@x.y" <e@x.co>');
  });
  it('quotes and escapes RFC 5322 specials in Reply-To display names', () => {
    const reply = (name: string) =>
      buildMime({ to: 'a@b.co', name, email: 'j@x.co', topic: 'general', message: 'hi there friend' })
        .split('\r\n')
        .find((l) => l.startsWith('Reply-To:'));
    expect(reply('John Smith: CTO')).toBe('Reply-To: "John Smith: CTO" <j@x.co>');
    expect(reply('Smith, John (Acme) <x>')).toBe('Reply-To: "Smith, John (Acme) <x>" <j@x.co>');
    expect(reply('Dr. J; "Jay" \\ Smith')).toBe('Reply-To: "Dr. J; \\"Jay\\" \\\\ Smith" <j@x.co>');
    expect(reply('John Smith')).toBe('Reply-To: John Smith <j@x.co>');
  });
  it('encodes non-ASCII subjects (RFC 2047) and bodies as UTF-8 base64', () => {
    const raw = buildMime({ to: 'a@b.co', name: 'Zoë', email: 'z@x.co', topic: 'general', message: 'héllo wörld ✓ long enough' });
    expect(raw).toMatch(/Subject: =\?UTF-8\?B\?[A-Za-z0-9+/=]+\?=/);
    expect(/[^\x00-\x7f]/.test(raw)).toBe(false);
  });
});

describe('topics', () => {
  it('cover every project slug', () => {
    for (const s of PROJECT_SLUGS) expect(TOPIC_VALUES).toContain(s);
  });
});
