import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';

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
