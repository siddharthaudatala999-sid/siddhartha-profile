// Private Cloudflare Email Routing mailer Worker (workers_dev: false — reachable ONLY via Pages Service Binding).
// Accepts POST /send with JSON { from, to, raw } and delivers strictly to the verified destination_address
// configured in wrangler.jsonc via Cloudflare Email Routing ($0, zero third-party vendors).
import { EmailMessage } from 'cloudflare:email';

interface SendEmailBinding {
  send(message: unknown): Promise<void>;
}

interface Env {
  SEND_EMAIL: SendEmailBinding;
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json; charset=utf-8' } });

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    if (request.method !== 'POST' || new URL(request.url).pathname !== '/send') {
      return json({ ok: false, error: 'not-found' }, 404);
    }
    let payload: { from?: unknown; to?: unknown; raw?: unknown };
    try {
      payload = (await request.json()) as { from?: unknown; to?: unknown; raw?: unknown };
    } catch {
      return json({ ok: false, error: 'invalid-json' }, 400);
    }
    if (
      typeof payload.from !== 'string' ||
      typeof payload.to !== 'string' ||
      typeof payload.raw !== 'string' ||
      !payload.from ||
      !payload.to ||
      !payload.raw
    ) {
      return json({ ok: false, error: 'invalid-payload' }, 400);
    }
    try {
      await env.SEND_EMAIL.send(new EmailMessage(payload.from, payload.to, payload.raw));
      return json({ ok: true }, 200);
    } catch (err) {
      console.error('mailer: send_email failed', err instanceof Error ? err.message : 'unknown');
      return json({ ok: false, error: 'delivery' }, 502);
    }
  },
};
