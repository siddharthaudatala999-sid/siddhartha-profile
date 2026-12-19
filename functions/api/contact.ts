// Cloudflare Pages Function: POST /api/contact (D6).
//
// Behaviour contract
//   honeypot filled            -> 200 { ok: true, mode: 'live' }  (silent: bots learn nothing)
//   invalid input              -> 400 { ok: false, errors }
//   secrets / binding missing  -> 200 { ok: true, mode: 'preview' }  (never a 500)
//   Turnstile rejected         -> 400 { ok: false, error: 'verification' }
//   delivered                  -> 200 { ok: true, mode: 'live' }
//   delivery failed            -> 502 { ok: false, error: 'delivery' }
//
// Configuration (Pages project settings, none of it is committed):
//   TURNSTILE_SECRET_KEY  secret, server-side Turnstile verification. Dev/preview: 1x0000000000000000000000000000000AA
//   CONTACT_TO            verified Email Routing destination (must match workers/mailer/wrangler.jsonc)
//   MAILER                Service Binding to workers/mailer (Production only, preferred $0 Cloudflare-only transport)
//   SEND_EMAIL            direct send_email binding (if run on Workers directly)
//   RESEND_API_KEY        optional fallback transport (Resend free tier)
// Mail is always From: contact@siddharthaudatala.com with Reply-To: the visitor.
import { contactSchema, HONEYPOT, TOPICS } from '../../src/lib/contact-schema';

export const FROM_ADDRESS = 'contact@siddharthaudatala.com';
const FROM_NAME = 'siddharthaudatala.com';
const MAX_BODY_BYTES = 16 * 1024;
const SITEVERIFY = 'https://challenges.cloudflare.com/turnstile/v0/siteverify';

interface SendEmailBinding {
  send(message: unknown): Promise<void>;
}

interface MailerServiceBinding {
  fetch(request: Request): Promise<Response>;
}

export interface Env {
  TURNSTILE_SECRET_KEY?: string;
  CONTACT_TO?: string;
  MAILER?: MailerServiceBinding;
  SEND_EMAIL?: SendEmailBinding;
  RESEND_API_KEY?: string;
}

type EmailMessageCtor = new (from: string, to: string, raw: string) => unknown;

export interface Deps {
  fetch: typeof fetch;
  /** Resolves Cloudflare's EmailMessage class (`cloudflare:email`); injected so tests never need the runtime module. */
  loadEmailMessage: () => Promise<EmailMessageCtor>;
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  });

const clean = (s: string) => s.replace(/[\r\n\u0000-\u001f\u007f]+/g, ' ').trim();
const b64 = (s: string) => {
  let bin = '';
  for (const byte of new TextEncoder().encode(s)) bin += String.fromCharCode(byte);
  return btoa(bin);
};
const wrap76 = (s: string) => s.replace(/(.{76})/g, '$1\r\n');

export function topicLabel(value: string) {
  return TOPICS.find((t) => t.value === value)?.label ?? value;
}

/** RFC 5322 display-name: quoted-string when it holds specials, RFC 2047 encoded-word when non-ASCII. */
export function formatDisplayName(name: string) {
  if (!/^[\x00-\x7f]*$/.test(name)) return `=?UTF-8?B?${b64(name)}?=`;
  if (/[:;@(),<>"\\.[\]]/.test(name)) return `"${name.replace(/[\\"]/g, '\\$&')}"`;
  return name;
}

export function buildMime(opts: { to: string; name: string; email: string; topic: string; message: string; now?: Date; id?: string }) {
  const name = clean(opts.name);
  const replyName = formatDisplayName(name);
  const subject = `[siddharthaudatala.com] ${topicLabel(opts.topic)}: ${name}`;
  const lines = [
    `From: ${FROM_NAME} <${FROM_ADDRESS}>`,
    `To: ${clean(opts.to)}`,
    `Reply-To: ${replyName} <${clean(opts.email)}>`,
    `Subject: =?UTF-8?B?${b64(subject)}?=`,
    `Date: ${(opts.now ?? new Date()).toUTCString()}`,
    `Message-ID: <${opts.id ?? crypto.randomUUID()}@siddharthaudatala.com>`,
    'MIME-Version: 1.0',
    'Content-Type: text/plain; charset=UTF-8',
    'Content-Transfer-Encoding: base64',
    '',
    wrap76(b64(`${opts.message}\n\n--\nFrom: ${name} <${clean(opts.email)}>\nTopic: ${topicLabel(opts.topic)}\n`)),
  ];
  return lines.join('\r\n');
}

async function verifyTurnstile(secret: string, token: string, ip: string | null, f: typeof fetch) {
  const body = new URLSearchParams({ secret, response: token });
  if (ip) body.set('remoteip', ip);
  const res = await f(SITEVERIFY, { method: 'POST', body });
  if (!res.ok) return false;
  const data = (await res.json()) as { success?: boolean };
  return data.success === true;
}

export async function handle(request: Request, env: Env, deps: Deps): Promise<Response> {
  if (request.method !== 'POST') return json({ ok: false, error: 'method' }, 405);

  // Same-origin only: a browser form on another site must not be able to use this endpoint.
  const origin = request.headers.get('origin');
  if (origin && origin !== new URL(request.url).origin) return json({ ok: false, error: 'origin' }, 403);

  const text = await request.text();
  if (new TextEncoder().encode(text).length > MAX_BODY_BYTES) return json({ ok: false, error: 'too-large' }, 413);

  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return json({ ok: false, error: 'invalid' }, 400);
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return json({ ok: false, error: 'invalid' }, 400);
  const fields = raw as Record<string, unknown>;

  if (typeof fields[HONEYPOT] === 'string' && fields[HONEYPOT].length > 0) return json({ ok: true, mode: 'live' });

  const parsed = contactSchema.safeParse(fields);
  if (!parsed.success) {
    const errors: Record<string, string> = {};
    for (const issue of parsed.error.issues) errors[String(issue.path[0] ?? 'form')] ??= issue.message;
    return json({ ok: false, errors }, 400);
  }
  const input = parsed.data;

  const secret = env.TURNSTILE_SECRET_KEY?.trim();
  const to = env.CONTACT_TO?.trim();
  const resendKey = env.RESEND_API_KEY?.trim();
  if (!secret || !to || (!env.MAILER && !env.SEND_EMAIL && !resendKey)) return json({ ok: true, mode: 'preview' });

  try {
    if (!input.token || !(await verifyTurnstile(secret, input.token, request.headers.get('cf-connecting-ip'), deps.fetch))) {
      return json({ ok: false, error: 'verification' }, 400);
    }

    const mail = { to, name: input.name, email: input.email, topic: input.topic, message: input.message };
    if (env.MAILER) {
      try {
        const res = await env.MAILER.fetch(
          new Request('https://mailer.internal/send', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ from: FROM_ADDRESS, to, raw: buildMime(mail) }),
          }),
        );
        if (!res.ok) throw new Error(`mailer ${res.status}`);
        return json({ ok: true, mode: 'live' });
      } catch (err) {
        if (!env.SEND_EMAIL && !resendKey) throw err;
      }
    }
    if (env.SEND_EMAIL) {
      try {
        const EmailMessage = await deps.loadEmailMessage();
        await env.SEND_EMAIL.send(new EmailMessage(FROM_ADDRESS, to, buildMime(mail)));
        return json({ ok: true, mode: 'live' });
      } catch (err) {
        if (!resendKey) throw err;
      }
    }
    const res = await deps.fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { authorization: `Bearer ${resendKey}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        from: `${FROM_NAME} <${FROM_ADDRESS}>`,
        to: [to],
        reply_to: input.email,
        subject: `[siddharthaudatala.com] ${topicLabel(input.topic)}: ${clean(input.name)}`,
        text: `${input.message}\n\n--\nFrom: ${clean(input.name)} <${input.email}>\nTopic: ${topicLabel(input.topic)}\n`,
      }),
    });
    if (!res.ok) throw new Error(`resend ${res.status}`);
    return json({ ok: true, mode: 'live' });
  } catch (err) {
    // Non-PII: error class/message only (never visitor name, email or message).
    console.error('contact: delivery failed', err instanceof Error ? `${err.name}: ${err.message}` : 'unknown');
    return json({ ok: false, error: 'delivery' }, 502);
  }
}

interface PagesContext {
  request: Request;
  env: Env;
}

// `cloudflare:email` only exists inside the Workers runtime, so it is imported lazily (never at module load).
const runtimeDeps: Deps = {
  fetch: (...args) => fetch(...args),
  loadEmailMessage: async () => (await import('cloudflare:email')).EmailMessage,
};

export const onRequestPost = ({ request, env }: PagesContext) => handle(request, env, runtimeDeps);
export const onRequest = ({ request, env }: PagesContext) => handle(request, env, runtimeDeps); // non-POST -> 405
