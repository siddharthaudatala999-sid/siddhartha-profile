import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';

const PAGES = ['/', '/404.html'];
const THEMES = ['light', 'dark'] as const;

async function trackErrors(page: Page) {
  const errors: string[] = [];
  page.on('console', (m) => m.type() === 'error' && errors.push(`console: ${m.text()}`));
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('requestfailed', (r) => errors.push(`requestfailed: ${r.url()}`));
  page.on('response', (r) => r.status() >= 400 && !r.url().endsWith('/404.html') && errors.push(`http ${r.status()}: ${r.url()}`));
  await page.addInitScript(() => {
    (window as unknown as { __csp: string[] }).__csp = [];
    document.addEventListener('securitypolicyviolation', (e) =>
      (window as unknown as { __csp: string[] }).__csp.push(`${e.violatedDirective} ${e.blockedURI}`),
    );
  });
  return errors;
}
const csp = (page: Page) => page.evaluate(() => (window as unknown as { __csp: string[] }).__csp);

for (const path of PAGES) {
  for (const theme of THEMES) {
    for (const reduced of [false, true]) {
      test(`axe: ${path} ${theme}${reduced ? ' reduced-motion' : ''}`, async ({ page }) => {
        const errors = await trackErrors(page);
        await page.emulateMedia({ colorScheme: theme, reducedMotion: reduced ? 'reduce' : 'no-preference' });
        await page.goto(path);
        await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
        const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice']).analyze();
        expect(results.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target).join(' | ')}`)).toEqual([]);
        expect(await csp(page)).toEqual([]);
        expect(errors).toEqual([]);
      });
    }
  }
}

test('CSP header is delivered and has no unsafe-inline', async ({ request }) => {
  const res = await request.get('/');
  const header = res.headers()['content-security-policy'] ?? '';
  expect(header).toContain("default-src 'none'");
  expect(header).not.toContain('unsafe-inline');
  expect(header).toMatch(/script-src 'self' 'sha256-/);
});

test('theme script is first in <head>', async ({ page }) => {
  await page.goto('/');
  expect(await page.evaluate(() => document.head.firstElementChild?.tagName)).toBe('SCRIPT');
});

test.describe('theme persistence and no-FOUC', () => {
  test('OS dark with no stored choice applies dark before first paint', async ({ page }) => {
    await page.emulateMedia({ colorScheme: 'dark' });
    await page.addInitScript(() => {
      document.addEventListener('DOMContentLoaded', () => {
        (window as unknown as { __atDcl: string }).__atDcl = document.documentElement.getAttribute('data-theme') ?? 'none';
      });
    });
    await page.goto('/');
    expect(await page.evaluate(() => (window as unknown as { __atDcl: string }).__atDcl)).toBe('dark');
    expect(await page.evaluate(() => getComputedStyle(document.body).backgroundColor)).toBe('rgb(9, 9, 11)');
  });

  test('stored light wins over OS dark (mismatch) with no flash', async ({ page }) => {
    await page.emulateMedia({ colorScheme: 'dark' });
    await page.addInitScript(() => localStorage.setItem('theme', 'light'));
    await page.goto('/');
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
    expect(await page.evaluate(() => getComputedStyle(document.body).backgroundColor)).toBe('rgb(255, 255, 255)');
  });

  test('toggle persists across reload', async ({ page }) => {
    await page.emulateMedia({ colorScheme: 'light' });
    await page.goto('/');
    const toggle = page.getByRole('button', { name: 'Theme' });
    await expect(toggle).toHaveAttribute('aria-pressed', 'false');
    await toggle.click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    await page.reload();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    await expect(page.getByRole('button', { name: 'Theme' })).toHaveAttribute('aria-pressed', 'true');
    await expect.poll(() => page.evaluate(() => localStorage.getItem('theme'))).toBe('dark');
  });

  test('dark primary button uses #09090B text', async ({ page }) => {
    await page.emulateMedia({ colorScheme: 'dark' });
    await page.goto('/');
    const c = await page.locator('.btn-primary').first().evaluate((el) => getComputedStyle(el).color);
    expect(c).toBe('rgb(9, 9, 11)');
  });
});

for (const width of [320, 375, 768, 1440]) {
  for (const path of PAGES) {
    test(`no horizontal overflow at ${width}px on ${path}`, async ({ page }) => {
      await page.setViewportSize({ width, height: 800 });
      await page.goto(path);
      const m = await page.evaluate(() => ({ s: document.documentElement.scrollWidth, c: document.documentElement.clientWidth, b: document.body.scrollWidth }));
      expect(m.s).toBeLessThanOrEqual(m.c);
      expect(m.b).toBeLessThanOrEqual(m.c);
    });
  }
}

test('zero third-party requests on initial load', async ({ page, baseURL }) => {
  const origin = new URL(baseURL!).origin;
  const foreign: string[] = [];
  page.on('request', (r) => {
    const u = r.url();
    if (!u.startsWith('data:') && !u.startsWith('blob:') && new URL(u).origin !== origin) foreign.push(u);
  });
  await page.goto('/', { waitUntil: 'networkidle' });
  expect(foreign).toEqual([]);
});

test('404 page returns 404 status', async ({ request }) => {
  expect((await request.get('/does-not-exist/')).status()).toBe(404);
});

test.describe('PR 2: header, nav and sections', () => {
  test('375x667: both CTAs, icon buttons and the sticky nav are above the fold', async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 667 });
    await page.goto('/');
    const banner = page.getByRole('banner'); // the footer repeats the social icons
    for (const loc of [
      banner.getByRole('link', { name: 'Book a call' }),
      banner.getByRole('link', { name: 'LinkedIn', exact: true }),
      banner.getByRole('link', { name: 'GitHub' }),
      banner.getByRole('link', { name: 'Email', exact: true }),
      page.getByRole('navigation', { name: 'Sections' }),
    ]) {
      await expect(loc).toBeInViewport({ ratio: 1 });
    }
  });

  test('cover image is eager with high fetch priority', async ({ page }) => {
    await page.goto('/');
    const cover = page.locator('header img').first();
    await expect(cover).toHaveAttribute('loading', 'eager');
    await expect(cover).toHaveAttribute('fetchpriority', 'high');
  });

  test('external links use rel="noopener noreferrer"', async ({ page }) => {
    await page.goto('/');
    const rels = await page.locator('#writing a').evaluateAll((as) => as.map((a) => a.getAttribute('rel')));
    expect(rels.length).toBeGreaterThan(0);
    for (const r of rels) expect(r).toBe('noopener noreferrer');
  });

  test('nav has 5 section links + Contact, no backdrop-filter, sticky', async ({ page }) => {
    await page.goto('/');
    const nav = page.getByRole('navigation', { name: 'Sections' });
    await expect(nav.locator('a')).toHaveText(['About', 'Projects', 'How I Build', 'Experience', 'Writing', 'Contact']);
    const css = await nav.evaluate((el) => ({ f: getComputedStyle(el).backdropFilter, p: getComputedStyle(el).position }));
    expect(css.f).toBe('none');
    expect(css.p).toBe('sticky');
    await page.evaluate(() => window.scrollTo(0, 1500));
    await expect(nav).toBeInViewport();
  });

  test('scrollspy sets aria-current="true" on exactly one link', async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 667 });
    await page.goto('/');
    const nav = page.getByRole('navigation', { name: 'Sections' });
    for (const id of ['experience', 'writing', 'about']) {
      await page.evaluate((i) => document.getElementById(i)!.scrollIntoView({ behavior: 'instant' }), id);
      await expect(nav.locator(`a[data-spy-link="${id}"]`)).toHaveAttribute('aria-current', 'true');
      await expect(nav.locator('[aria-current="true"]')).toHaveCount(1);
    }
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    await expect(nav.locator('a[data-spy-link="contact"]')).toHaveAttribute('aria-current', 'true');
    // The active link is scrolled into the visible part of the scroller.
    await page.evaluate(() => document.getElementById('writing')!.scrollIntoView({ behavior: 'instant' }));
    await expect(nav.locator('a[data-spy-link="writing"]')).toBeInViewport({ ratio: 1 });
  });

  test('nav anchors resolve to existing sections', async ({ page }) => {
    await page.goto('/');
    const hrefs = await page.locator('nav[aria-label="Sections"] a').evaluateAll((as) => as.map((a) => a.getAttribute('href')!));
    for (const h of hrefs) await expect(page.locator(h)).toHaveCount(1);
  });

  test('badge: single ≤4.5s cycle settles on the static summary', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await page.goto('/');
    const info = await page.evaluate(() => {
      const els = [...document.querySelectorAll('.badge-item, .badge-final')];
      const end = (e: Element) => {
        const s = getComputedStyle(e);
        return parseFloat(s.animationDelay) + parseFloat(s.animationDuration);
      };
      return { ends: els.map(end), iter: els.map((e) => getComputedStyle(e).animationIterationCount), fill: els.map((e) => getComputedStyle(e).animationFillMode) };
    });
    expect(Math.max(...info.ends)).toBeLessThanOrEqual(4.5);
    expect(new Set(info.iter)).toEqual(new Set(['1']));
    for (const f of info.fill) expect(['forwards', 'both']).toContain(f);
    await expect(page.locator('.badge-final')).toHaveCSS('visibility', 'visible', { timeout: 6000 });
    await expect(page.locator('.badge-final')).toHaveText(/Nirman\s*·\s*Artha AI\s*·\s*Niyat/);
    await expect(page.locator('.badge-anim')).toHaveAttribute('aria-hidden', 'true');
  });

  test('badge: static under prefers-reduced-motion, no layout shift, one line at 320px', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.setViewportSize({ width: 320, height: 640 });
    await page.goto('/');
    await expect(page.locator('.badge-final')).toHaveCSS('visibility', 'visible');
    await expect(page.locator('.badge-item').first()).toHaveCSS('animation-name', 'none');
    await expect(page.locator('.badge-final')).toHaveCSS('animation-name', 'none');
    const h = await page.locator('.badge').evaluate((el) => el.getBoundingClientRect().height);
    expect(h).toBe(30);
  });

  for (const theme of THEMES) {
    test(`axe (full page scrolled, ${theme}) incl. sticky nav`, async ({ page }) => {
      await page.emulateMedia({ colorScheme: theme });
      await page.setViewportSize({ width: 375, height: 667 });
      await page.goto('/');
      await page.evaluate(() => document.getElementById('experience')!.scrollIntoView({ behavior: 'instant' }));
      const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice']).analyze();
      expect(results.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target).join(' | ')}`)).toEqual([]);
    });
  }
});
