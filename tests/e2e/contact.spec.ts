import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';
import { readFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { parse } from 'yaml';

const ALIAS = (parse(readFileSync(new URL('../../src/content/profile.yaml', import.meta.url), 'utf8')) as { profile: { emailAlias: string } }).profile.emailAlias;
const THEMES = ['light', 'dark'] as const;
const TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice'];
const violations = async (page: Page) =>
  (await new AxeBuilder({ page }).withTags(TAGS).analyze()).violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target).join(' | ')}`);

const card = (page: Page, id: '15' | '30') => page.locator(`button[data-book="${id}"]`);
const panel = (page: Page, id: '15' | '30') => page.locator(`#book-${id}`);
const headerMail = (page: Page) => page.getByRole('banner').getByRole('link', { name: 'Email', exact: true });
const footerMail = (page: Page) => page.getByRole('contentinfo').getByRole('link', { name: 'Email', exact: true });

const calConfigured = (page: Page) => page.locator('[data-cal-src]').count().then((n) => n > 0);
const turnstileLive = (page: Page) => page.locator('[data-sitekey]').count().then((n) => n > 0);
const TURNSTILE = 'https://challenges.cloudflare.com/';
/** Requests to other origins, minus Turnstile (loaded lazily by design once the form is reached in live mode). */
function foreignRequests(page: Page, origin: string) {
  const out: string[] = [];
  page.on('request', (r) => {
    const u = r.url();
    if (/^(data|blob):/.test(u) || new URL(u).origin === origin || u.startsWith(TURNSTILE)) return;
    out.push(u);
  });
  return out;
}

function watch(page: Page) {
  const problems: string[] = [];
  page.on('console', (m) => m.type() === 'error' && problems.push(`console: ${m.text()}`));
  page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
  page.on('response', (r) => r.status() >= 400 && problems.push(`http ${r.status()}: ${r.url()}`));
  void page.addInitScript(() => {
    (window as unknown as { __csp: string[] }).__csp = [];
    document.addEventListener('securitypolicyviolation', (e) => (window as unknown as { __csp: string[] }).__csp.push(`${e.violatedDirective} ${e.blockedURI}`));
  });
  return { problems, csp: () => page.evaluate(() => (window as unknown as { __csp: string[] }).__csp) };
}

test.describe('booking facade', () => {
  test('is 0KB on load: collapsed buttons, no iframe, no Cal.com request, even after scrolling to Contact', async ({ page, baseURL }) => {
    const foreign = foreignRequests(page, new URL(baseURL!).origin);
    await page.goto('/', { waitUntil: 'networkidle' });
    await page.locator('#contact').scrollIntoViewIfNeeded();
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    await page.waitForTimeout(300);
    for (const id of ['15', '30'] as const) {
      await expect(card(page, id)).toHaveAttribute('aria-expanded', 'false');
      await expect(card(page, id)).toHaveAttribute('aria-controls', `book-${id}`);
      await expect(panel(page, id)).toBeHidden();
    }
    await expect(page.locator('iframe')).toHaveCount(0);
    expect(foreign).toEqual([]); // never cal.com (nor anything else) until a card is clicked
  });

  test('click expands inline (aria-expanded): placeholder when unconfigured, plain titled iframe when configured; same-tab link', async ({ page }) => {
    const { problems, csp } = watch(page);
    await page.goto('/');
    const configured = await calConfigured(page);
    await card(page, '15').click();
    await expect(card(page, '15')).toHaveAttribute('aria-expanded', 'true');
    await expect(panel(page, '15')).toBeVisible();
    const link = panel(page, '15').getByRole('link', { name: /Open in Cal\.com/ });
    expect(await link.getAttribute('target')).toBeNull();
    if (configured) {
      await expect(page.locator('iframe')).toHaveCount(1);
      const frame = panel(page, '15').locator('iframe');
      await expect(frame).toHaveAttribute('title', /Book a 15-minute intro on Cal\.com/);
      expect(await frame.getAttribute('src')).toMatch(/^https:\/\/cal\.com\/[^?]+\/15min\?embed=true&theme=(light|dark)$/);
      await expect(link).toHaveAttribute('href', /^https:\/\/cal\.com\/[^?]+\/15min$/);
      await expect(page.locator('script[src*="embed"]')).toHaveCount(0);
    } else {
      await expect(panel(page, '15')).toContainText('Scheduling is not connected yet');
      await expect(link).toHaveAttribute('href', 'https://cal.com/');
      await expect(page.locator('iframe')).toHaveCount(0);
    }

    // Accordion: opening the other one closes the first; clicking an open one collapses it.
    await card(page, '30').click();
    await expect(card(page, '15')).toHaveAttribute('aria-expanded', 'false');
    await expect(panel(page, '15')).toBeHidden();
    await expect(panel(page, '30')).toBeVisible();
    await card(page, '30').click();
    await expect(panel(page, '30')).toBeHidden();
    expect(await csp()).toEqual([]);
    expect(problems).toEqual([]);
  });

  test('keyboard: Enter toggles', async ({ page }) => {
    await page.goto('/');
    await card(page, '30').focus();
    await page.keyboard.press('Enter');
    await expect(card(page, '30')).toHaveAttribute('aria-expanded', 'true');
    await page.keyboard.press('Enter');
    await expect(card(page, '30')).toHaveAttribute('aria-expanded', 'false');
  });

  test('configured handle: click mounts a plain titled iframe with ?embed=true (simulated build config)', async ({ page }) => {
    await page.goto('/');
    test.skip(await calConfigured(page), 'covered by the real configured build');
    await page.evaluate(() => {
      const p = document.getElementById('book-15')!;
      p.dataset.calSrc = 'https://cal.com/someone/15min?embed=true';
      p.querySelector('.book-ph')!.outerHTML = '<div class="book-slot" data-slot></div>';
    });
    await expect(page.locator('iframe')).toHaveCount(0);
    await card(page, '15').click();
    const frame = page.locator('#book-15 iframe');
    await expect(frame).toHaveCount(1);
    await expect(frame).toHaveAttribute('title', /Book a 15-minute intro on Cal\.com/);
    expect(await frame.getAttribute('src')).toMatch(/^https:\/\/cal\.com\/someone\/15min\?embed=true&theme=(light|dark)$/);
    // Collapsing and re-opening reuses the frame (no double mount).
    await card(page, '15').click();
    await card(page, '15').click();
    await expect(frame).toHaveCount(1);
    await expect(page.locator('script[src*="embed"]')).toHaveCount(0);
  });
});

test.describe('topic pre-selection', () => {
  const topic = (page: Page) => page.locator('#contact-topic');

  test('project card "Talk to me" pre-selects the topic and lands on #contact', async ({ page }) => {
    await page.goto('/');
    await expect(topic(page)).toHaveValue('general');
    await page.locator('#projects a[data-topic="covalenbridge"]').click();
    await expect(page).toHaveURL(/#contact$/);
    await expect(topic(page)).toHaveValue('covalenbridge');
    await page.locator('#projects a[data-topic="artha-ai"]').click();
    await expect(topic(page)).toHaveValue('artha-ai');
  });

  test('"Follow along" (LinkedIn) cards never touch the topic', async ({ page }) => {
    await page.goto('/');
    const follow = page.locator('#projects a[data-topic][target="_blank"]');
    // [MOCK] LinkedIn urls fall back to #contact, so only assert the invariant that external links are not hijacked.
    for (const a of await follow.all()) expect(await a.getAttribute('href')).toMatch(/^https?:/);
    await expect(topic(page)).toHaveValue('general');
  });

  test('case-study dialog CTA closes the dialog, lands on #contact with the topic set', async ({ page }) => {
    await page.goto('/');
    await page.locator('a[data-open="covalenbridge"]').click();
    await page.locator('dialog[open] a[data-topic="covalenbridge"]').click();
    await expect(page.locator('dialog[open]')).toHaveCount(0);
    await expect(page).toHaveURL(/#contact$/);
    await expect(topic(page)).toHaveValue('covalenbridge');
  });

  test('/projects/<slug>/ CTA carries the topic to the homepage form once', async ({ page }) => {
    await page.goto('/projects/niyat/');
    await page.getByRole('link', { name: /Talk to me|Get in touch/ }).click();
    await expect(page).toHaveURL(/\/#contact$/);
    await expect(topic(page)).toHaveValue('niyat');
    await page.reload();
    await expect(topic(page)).toHaveValue('general');
  });
});

test.describe('contact form (preview mode, real Pages Function with no secrets)', () => {
  test('hidden honeypot is invisible and untabbable; form is revealed by JS', async ({ page }) => {
    await page.goto('/');
    await expect(page.locator('#contact-form')).toBeVisible();
    const hp = page.locator('input[name="company_url"]');
    await expect(hp).toHaveAttribute('tabindex', '-1');
    await expect(hp).toHaveAttribute('autocomplete', 'off');
    const box = await page.locator('.hp').evaluate((e) => e.getBoundingClientRect().width);
    expect(box).toBeLessThanOrEqual(1);
    // Tab through the form: focus never lands on the honeypot.
    await page.locator('#cf-name').focus();
    for (let i = 0; i < 6; i++) {
      await page.keyboard.press('Tab');
      expect(await page.evaluate(() => (document.activeElement as HTMLInputElement).name)).not.toBe('company_url');
    }
  });

  test('submits as preview: 200 {mode:preview}, honest status message, no third-party requests (Turnstile only in live mode)', async ({ page, baseURL }) => {
    const { problems, csp } = watch(page);
    const foreign = foreignRequests(page, new URL(baseURL!).origin);
    await page.goto('/');
    const live = await turnstileLive(page);
    await page.locator('#projects a[data-topic="covalenbridge"]').click();
    await page.locator('#cf-name').fill('Ada Lovelace');
    await page.locator('#cf-email').fill('ada@example.com');
    await page.locator('#cf-message').fill('Hello! I would love to talk about CovalenBridge.');
    const [req, res] = await Promise.all([
      page.waitForRequest('**/api/contact'),
      page.waitForResponse('**/api/contact'),
      page.getByRole('button', { name: 'Send message' }).click(),
    ]);
    expect(req.postDataJSON()).toMatchObject({ name: 'Ada Lovelace', email: 'ada@example.com', topic: 'covalenbridge', company_url: '', ...(live ? { token: 'stub-token' } : {}) });
    expect(res.status()).toBe(200);
    expect(await res.json()).toEqual({ ok: true, mode: 'preview' });
    await expect(page.locator('[data-status]')).toContainText('Preview mode');
    await expect(page.getByRole('button', { name: 'Send message' })).toBeEnabled();
    expect(foreign).toEqual([]);
    expect(await csp()).toEqual([]);
    expect(problems).toEqual([]);
  });

  test('native validation blocks an empty submit (nothing is sent)', async ({ page }) => {
    let calls = 0;
    page.on('request', (r) => r.url().endsWith('/api/contact') && calls++);
    await page.goto('/');
    await page.getByRole('button', { name: 'Send message' }).click();
    expect(calls).toBe(0);
    expect(await page.locator('#cf-name').evaluate((e: HTMLInputElement) => e.validity.valueMissing)).toBe(true);
  });

  test('API contract: honeypot -> silent 200, invalid -> 400, GET -> 405, cross-origin -> 403', async ({ request }) => {
    const ok = { name: 'Ada', email: 'ada@example.com', topic: 'general', message: 'Hello there, friend.' };
    const bot = await request.post('/api/contact', { data: { ...ok, company_url: 'http://spam' } });
    expect(bot.status()).toBe(200);
    expect(await bot.json()).toEqual({ ok: true, mode: 'live' });
    expect((await request.post('/api/contact', { data: { ...ok, email: 'nope' } })).status()).toBe(400);
    expect((await request.get('/api/contact')).status()).toBe(405);
    expect((await request.post('/api/contact', { data: ok, headers: { origin: 'https://evil.example' } })).status()).toBe(403);
  });
});

test.describe('email popover', () => {
  test.use({ permissions: ['clipboard-read', 'clipboard-write'] });

  test('header: reveal -> Open Mail (JS-assembled mailto) + Copy with aria-live "Copied"; Escape closes and returns focus', async ({ page }) => {
    await page.goto('/');
    const trigger = headerMail(page);
    await expect(trigger).toHaveAttribute('href', '#contact'); // no-JS fallback is still the anchor
    await expect(trigger).toHaveAttribute('aria-expanded', 'false');
    const pop = page.locator('#mail-header');
    await expect(pop).toBeHidden();
    expect(await page.content()).not.toContain(ALIAS); // not in the DOM before the tap

    const before = await page.evaluate(() => ({ h: document.documentElement.scrollHeight, y: document.querySelector('.site-nav')!.getBoundingClientRect().top }));
    await trigger.click();
    await expect(trigger).toHaveAttribute('aria-expanded', 'true');
    await expect(pop).toBeVisible();
    await expect(page).not.toHaveURL(/#contact/); // click was intercepted, no navigation
    await expect(pop.getByRole('link', { name: 'Open Mail' })).toHaveAttribute('href', `mailto:${ALIAS}`);
    await expect(pop.getByRole('link', { name: 'Open Mail' })).toBeFocused();
    const live = pop.locator('[aria-live="polite"]');
    await expect(live).toHaveText('');
    await pop.getByRole('button', { name: 'Copy' }).click();
    await expect(live).toHaveText('Copied');
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(ALIAS);
    await expect(live).toHaveText('', { timeout: 4000 });

    // Non-shifting: the popover floats, nothing else moves and the page does not grow.
    const after = await page.evaluate(() => ({ h: document.documentElement.scrollHeight, y: document.querySelector('.site-nav')!.getBoundingClientRect().top }));
    expect(after).toEqual(before);

    await page.keyboard.press('Escape');
    await expect(pop).toBeHidden();
    await expect(trigger).toBeFocused();
    await expect(trigger).toHaveAttribute('aria-expanded', 'false');
  });

  test('outside click closes; opening the footer one closes the header one', async ({ page }) => {
    await page.goto('/');
    await headerMail(page).click();
    await expect(page.locator('#mail-header')).toBeVisible();
    await page.getByRole('heading', { level: 1 }).click();
    await expect(page.locator('#mail-header')).toBeHidden();
    await headerMail(page).click();
    await footerMail(page).click();
    await expect(page.locator('#mail-header')).toBeHidden();
    await expect(page.locator('#mail-footer')).toBeVisible();
  });

  test('footer popover opens upward, stays in the viewport and causes no horizontal overflow at 320/375/768/1440', async ({ page }) => {
    for (const width of [320, 375, 768, 1440]) {
      await page.setViewportSize({ width, height: 700 });
      await page.goto('/');
      await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
      const h0 = await page.evaluate(() => document.documentElement.scrollHeight);
      await footerMail(page).click();
      const pop = page.locator('#mail-footer');
      await expect(pop).toBeVisible();
      const r = await pop.evaluate((e) => e.getBoundingClientRect().toJSON());
      const t = await footerMail(page).evaluate((e) => e.getBoundingClientRect().top);
      expect(r.bottom, `${width}px opens above the icon`).toBeLessThanOrEqual(t);
      expect(r.left, `${width}px left`).toBeGreaterThanOrEqual(0);
      expect(r.right, `${width}px right`).toBeLessThanOrEqual(width);
      expect(await page.evaluate(() => [document.documentElement.scrollWidth, document.documentElement.clientWidth])).toEqual([width, width]);
      expect(await page.evaluate(() => document.documentElement.scrollHeight)).toBe(h0);
    }
  });

  test('header popover has no horizontal overflow at 320px', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 640 });
    await page.goto('/');
    await headerMail(page).click();
    const r = await page.locator('#mail-header').evaluate((e) => e.getBoundingClientRect().toJSON());
    expect(r.left).toBeGreaterThanOrEqual(0);
    expect(r.right).toBeLessThanOrEqual(320);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
  });
});

test.describe('footer', () => {
  test('LinkedIn, GitHub, Email icons and a working Resume PDF link; no phone number', async ({ page, request }) => {
    await page.goto('/');
    const f = page.getByRole('contentinfo');
    await expect(f.getByRole('link', { name: 'LinkedIn' })).toBeVisible();
    await expect(f.getByRole('link', { name: 'GitHub' })).toBeVisible();
    await expect(footerMail(page)).toBeVisible();
    const resume = f.getByRole('link', { name: 'Resume (PDF)' });
    await expect(resume).toHaveAttribute('href', '/resume.pdf');
    const res = await request.get('/resume.pdf');
    expect(res.status()).toBe(200);
    expect(res.headers()['content-type']).toBe('application/pdf');
    expect(await f.innerText()).not.toMatch(/\d{3}[\s.-]?\d{3}[\s.-]?\d{4}|\+\d/);
    await expect(f.locator('a[href^="tel:"]')).toHaveCount(0);
  });

  test('is present on project routes too (Email fallback goes to /#contact)', async ({ page }) => {
    await page.goto('/projects/nirman/');
    await expect(footerMail(page)).toHaveAttribute('href', '/#contact');
    await footerMail(page).click();
    await expect(page.locator('#mail-footer')).toBeVisible();
  });
});

test.describe('budgets', () => {
  test('first-party JS <= 10KB gzip over the wire and zero third-party requests on initial load (incl. Contact + Footer)', async ({ page, baseURL }) => {
    const origin = new URL(baseURL!).origin;
    const foreign: string[] = [];
    const scripts: Promise<number>[] = [];
    page.on('request', (r) => !/^(data|blob):/.test(r.url()) && new URL(r.url()).origin !== origin && foreign.push(r.url()));
    page.on('response', (r) => {
      if (r.request().resourceType() === 'script') scripts.push(r.body().then((b) => gzipSync(b).length));
    });
    await page.goto('/', { waitUntil: 'networkidle' });
    const inline = await page.evaluate(() => [...document.scripts].filter((s) => !s.src && s.type !== 'application/ld+json').map((s) => s.textContent ?? ''));
    const total = (await Promise.all(scripts)).reduce((a, b) => a + b, 0) + inline.reduce((n, c) => n + gzipSync(Buffer.from(c)).length, 0);
    expect(total).toBeGreaterThan(0);
    expect(total).toBeLessThanOrEqual(10 * 1024);
    expect(foreign).toEqual([]);
  });
});

test.describe('axe across new states', () => {
  for (const theme of THEMES) {
    for (const width of [375, 1280]) {
      test(`${theme} ${width}px: contact section, booking open, form status, popovers`, async ({ page }) => {
        const { problems, csp } = watch(page);
        await page.setViewportSize({ width, height: 800 });
        await page.emulateMedia({ colorScheme: theme });
        await page.goto('/');
        await expect(page.locator('html')).toHaveAttribute('data-theme', theme);

        expect(await violations(page), 'initial').toEqual([]);

        await card(page, '15').click();
        expect(await violations(page), 'booking 15 open').toEqual([]);
        await card(page, '30').click();
        expect(await violations(page), 'booking 30 open').toEqual([]);

        await page.locator('#cf-name').fill('Ada Lovelace');
        await page.locator('#cf-email').fill('ada@example.com');
        await page.locator('#cf-message').fill('Hello! A message long enough to submit.');
        await page.getByRole('button', { name: 'Send message' }).click();
        await expect(page.locator('[data-status]')).toContainText('Preview mode');
        expect(await violations(page), 'form preview status').toEqual([]);

        await page.evaluate(() => window.scrollTo(0, 0));
        await headerMail(page).click();
        await expect(page.locator('#mail-header')).toBeVisible();
        expect(await violations(page), 'header popover').toEqual([]);

        await footerMail(page).click();
        await expect(page.locator('#mail-footer')).toBeVisible();
        expect(await violations(page), 'footer popover').toEqual([]);

        expect(await csp()).toEqual([]);
        expect(problems).toEqual([]);
      });
    }
  }

  test('reduced motion: booking + popover still work', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto('/');
    await card(page, '15').click();
    await expect(panel(page, '15')).toBeVisible();
    await headerMail(page).click();
    await expect(page.locator('#mail-header')).toBeVisible();
    expect(await violations(page)).toEqual([]);
  });
});

// Live mode = a build made with PUBLIC_TURNSTILE_SITEKEY; decided from the DOM, skipped in the default build.
test.describe('live mode: lazy Turnstile', () => {
  test('nothing loads until the form is focused (or scrolled into view); token is then sent with the message', async ({ page }) => {
    const hits: string[] = [];
    page.on('request', (r) => r.url().startsWith(TURNSTILE) && hits.push(r.url()));
    const { problems, csp } = watch(page);
    await page.goto('/', { waitUntil: 'networkidle' });
    test.skip(!(await turnstileLive(page)), 'needs a live-mode build');
    expect(hits).toEqual([]); // form is below the fold: no intersection, no focus -> no request
    await expect(page.locator('script[src*="challenges"]')).toHaveCount(0);

    await page.locator('#cf-name').focus();
    await expect.poll(() => hits.length).toBe(1);
    expect(hits[0]).toContain('/turnstile/v0/api.js');

    await page.locator('#cf-name').fill('Ada Lovelace');
    await page.locator('#cf-email').fill('ada@example.com');
    await page.locator('#cf-message').fill('Hello! A message long enough to submit.');
    const req = page.waitForRequest('**/api/contact');
    await page.getByRole('button', { name: 'Send message' }).click();
    expect((await req).postDataJSON()).toMatchObject({ token: 'stub-token' });
    await expect(page.locator('[data-status]')).toContainText('Preview mode');
    expect(await csp()).toEqual([]);
    expect(problems).toEqual([]);
  });

  test('scrolling the form into view also triggers the load (intersection)', async ({ page }) => {
    const hits: string[] = [];
    page.on('request', (r) => r.url().startsWith(TURNSTILE) && hits.push(r.url()));
    await page.goto('/');
    test.skip(!(await turnstileLive(page)), 'needs a live-mode build');
    expect(hits).toEqual([]);
    await page.locator('#contact-form').scrollIntoViewIfNeeded();
    await expect.poll(() => hits.length).toBe(1);
  });
});
