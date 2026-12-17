// Anti-scrape contact form (D6). The form ships `hidden` and is revealed here, so without JS nobody
// POSTs it by accident. Turnstile is loaded lazily and only when the build is in live mode.
const form = document.querySelector<HTMLFormElement>('#contact-form');

interface Turnstile {
  render(el: HTMLElement, opts: Record<string, unknown>): string;
  reset(id?: string): void;
}

if (form) {
  form.hidden = false;
  const status = form.querySelector<HTMLElement>('[data-status]')!;
  const submit = form.querySelector<HTMLButtonElement>('[data-submit]')!;
  const ts = form.querySelector<HTMLElement>('[data-ts]');
  let token = '';
  let widget: string | undefined;
  let loading = false;

  const say = (text: string, kind: 'ok' | 'error' | '' = '') => {
    status.textContent = text;
    status.dataset.kind = kind;
  };

  function loadTurnstile() {
    if (!ts || loading) return;
    loading = true;
    const s = document.createElement('script');
    s.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
    s.async = true;
    s.onload = () => {
      widget = (window as unknown as { turnstile: Turnstile }).turnstile.render(ts, {
        sitekey: ts.dataset.sitekey,
        appearance: 'interaction-only',
        callback: (t: string) => (token = t),
        'expired-callback': () => (token = ''),
        'error-callback': () => (token = ''),
      });
    };
    document.head.append(s);
  }

  if (ts) {
    form.addEventListener('focusin', loadTurnstile, { once: true });
    new IntersectionObserver((entries, io) => {
      if (entries.some((e) => e.isIntersecting)) {
        loadTurnstile();
        io.disconnect();
      }
    }).observe(form);
  }

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (ts && !token) {
      loadTurnstile();
      return say('Still verifying you are human. Try again in a moment.', 'error');
    }
    const fd = new FormData(form);
    submit.disabled = true;
    form.setAttribute('aria-busy', 'true');
    say('Sending…');
    try {
      const res = await fetch('/api/contact', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ ...Object.fromEntries(fd), token: token || undefined }),
      });
      const data = (await res.json().catch(() => null)) as { ok?: boolean; mode?: string; error?: string } | null;
      if (data?.ok && data.mode === 'preview') {
        say('Preview mode: the form works, but email delivery is not connected yet, so nothing was sent.', 'ok');
      } else if (data?.ok) {
        say('Thanks. Your message is on its way and I will reply soon.', 'ok');
        form.reset();
      } else if (data?.error === 'verification') {
        say('Verification failed. Please try again.', 'error');
      } else {
        say('That did not go through. Please check the fields, or use the email button above.', 'error');
      }
    } catch {
      say('Could not reach the server. Please try again, or use the email button above.', 'error');
    } finally {
      submit.disabled = false;
      form.removeAttribute('aria-busy');
      if (ts && widget !== undefined) {
        token = '';
        (window as unknown as { turnstile: Turnstile }).turnstile.reset(widget);
      }
    }
  });
}
