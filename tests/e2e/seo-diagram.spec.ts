import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';

const THEMES = ['light', 'dark'] as const;
const TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice'];
const PICTURES = [['home.jpg', 'image/jpeg'], ['covalenbridge.png', 'image/png'], ['nirman.png', 'image/png'], ['artha-ai.png', 'image/png'], ['niyat.png', 'image/png']] as const;

const boxes = (page: Page, sel: string) => page.locator(sel).evaluateAll((els) => els.map((e) => {
  const r = e.getBoundingClientRect();
  return { x: r.x, y: r.y, w: r.width, h: r.height, sw: e.scrollWidth, cw: e.clientWidth };
}));

test.describe('How I build diagram', () => {
  for (const width of [320, 375]) {
    test(`${width}px: vertical architectural flow, no clipping, readable text`, async ({ page }) => {
      await page.setViewportSize({ width, height: 800 });
      await page.goto('/#how-i-build');
      const nodes = await boxes(page, '#how-i-build .flow-node');
      expect(nodes).toHaveLength(5);
      for (let i = 1; i < nodes.length; i++) {
        expect(nodes[i]!.y).toBeGreaterThan(nodes[i - 1]!.y + nodes[i - 1]!.h + 20); // a connector gap between rows
        expect(nodes[i]!.x).toBeCloseTo(nodes[0]!.x, 0); // single left-aligned column
        expect(nodes[i]!.w).toBeCloseTo(nodes[0]!.w, 0);
      }
      for (const n of nodes) {
        expect(n.sw).toBeLessThanOrEqual(n.cw);
        expect(n.x).toBeGreaterThanOrEqual(0);
        expect(n.x + n.w).toBeLessThanOrEqual(width);
      }
      const sizes = await page.locator('#how-i-build .flow-label, #how-i-build .flow-role, #how-i-build .loop-note').evaluateAll((els) => els.map((e) => parseFloat(getComputedStyle(e).fontSize)));
      expect(Math.min(...sizes)).toBeGreaterThanOrEqual(15); // real text at native size, never a shrunken image
      await expect(page.locator('#how-i-build img')).toHaveCount(5); // faces only, and they say nothing the text does not
      for (const alt of await page.locator('#how-i-build img').evaluateAll((els) => els.map((e) => e.getAttribute('alt')))) expect(alt).toBe('');
      const loop = await boxes(page, '#how-i-build .loop-step');
      for (let i = 1; i < loop.length; i++) expect(loop[i]!.y).toBeGreaterThan(loop[i - 1]!.y);
      const m = await page.evaluate(() => ({ s: document.documentElement.scrollWidth, c: document.documentElement.clientWidth }));
      expect(m.s).toBeLessThanOrEqual(m.c);
    });
  }

  test('1440px: five nodes in one row, joined by connectors; loop is a five-column strip', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/');
    const nodes = await boxes(page, '#how-i-build .flow-node');
    for (let i = 1; i < 5; i++) {
      expect(nodes[i]!.y).toBeCloseTo(nodes[0]!.y, 0);
      expect(nodes[i]!.x).toBeGreaterThan(nodes[i - 1]!.x + nodes[i - 1]!.w);
    }
    // Connectors intentionally overflow their node into the gap; the text itself must never clip.
    for (const t of await boxes(page, '#how-i-build .flow-label, #how-i-build .flow-role')) expect(t.sw).toBeLessThanOrEqual(t.cw);
    const conns = await boxes(page, '#how-i-build .conn');
    expect(conns).toHaveLength(4);
    conns.forEach((c, i) => {
      expect(c.x).toBeGreaterThanOrEqual(nodes[i]!.x + nodes[i]!.w - 1); // sits in the gap to the right of its node
      expect(c.x + c.w).toBeLessThanOrEqual(nodes[i + 1]!.x + 1);
    });
    const loop = await boxes(page, '#how-i-build .loop-step');
    for (let i = 1; i < 5; i++) expect(loop[i]!.y).toBeCloseTo(loop[0]!.y, 0);
  });

  test('768px: stacked rail, centred, no overflow', async ({ page }) => {
    await page.setViewportSize({ width: 768, height: 900 });
    await page.goto('/');
    const nodes = await boxes(page, '#how-i-build .flow-node');
    expect(nodes[1]!.y).toBeGreaterThan(nodes[0]!.y + nodes[0]!.h);
    const m = await page.evaluate(() => ({ s: document.documentElement.scrollWidth, c: document.documentElement.clientWidth }));
    expect(m.s).toBeLessThanOrEqual(m.c);
  });

  for (const theme of THEMES) {
    for (const width of [375, 1440]) {
      test(`${theme} ${width}px: connectors use theme tokens and 0 axe violations`, async ({ page }) => {
        await page.setViewportSize({ width, height: 900 });
        await page.emulateMedia({ colorScheme: theme });
        await page.goto('/');
        const line = await page.locator('#how-i-build .conn-line').first().evaluate((e) => getComputedStyle(e).backgroundColor);
        expect(line).toBe(theme === 'light' ? 'rgb(31, 90, 158)' : 'rgb(147, 189, 240)');
        const v = (await new AxeBuilder({ page }).include('#how-i-build').withTags(TAGS).analyze()).violations;
        expect(v.map((x) => x.id)).toEqual([]);
      });
    }
  }

  test('nav link reaches the section', async ({ page }) => {
    await page.goto('/');
    await page.getByRole('navigation', { name: 'Sections' }).getByRole('link', { name: 'How I Build' }).click();
    await expect(page.locator('#how-i-build h2')).toBeInViewport();
  });
});

test.describe('OG, SEO and analytics in the browser', () => {
  for (const [file, type] of PICTURES) {
    test(`/og/${file} serves a 1200x630 image under 300KB`, async ({ request, page }) => {
      const res = await request.get(`/og/${file}`);
      expect(res.status()).toBe(200);
      expect(res.headers()['content-type']).toBe(type);
      const body = await res.body();
      expect(body.length).toBeLessThan(300 * 1024);
      const dims = await page.evaluate(async (src) => {
        const img = new Image();
        img.src = src;
        await img.decode();
        return [img.naturalWidth, img.naturalHeight];
      }, `data:${type};base64,${body.toString('base64')}`);
      expect(dims).toEqual([1200, 630]);
    });
  }

  test('home meta resolves: canonical + og:image fetch with zero redirects', async ({ page, request }) => {
    await page.goto('/');
    const canonical = await page.locator('link[rel=canonical]').getAttribute('href');
    expect(canonical).toBe('https://siddharthaudatala.com/');
    const og = new URL((await page.locator('meta[property="og:image"]').getAttribute('content'))!);
    const res = await request.get(`${og.pathname}${og.search}`, { maxRedirects: 0 });
    expect(res.status()).toBe(200);
    for (const p of ['/', '/projects/niyat/', '/sitemap.xml', '/robots.txt']) expect((await request.get(p, { maxRedirects: 0 })).status()).toBe(200);
  });

  test('JSON-LD parses and the page makes no third-party request (analytics no-op)', async ({ page, baseURL }) => {
    const foreign: string[] = [];
    page.on('request', (r) => !r.url().startsWith('data:') && new URL(r.url()).origin !== new URL(baseURL!).origin && foreign.push(r.url()));
    await page.goto('/', { waitUntil: 'networkidle' });
    const ld = await page.locator('script[type="application/ld+json"]').evaluateAll((els) => els.map((e) => JSON.parse(e.textContent!)));
    expect(ld).toHaveLength(1);
    expect(JSON.stringify(ld)).not.toMatch(/"(email|telephone)"|mailto:|[\w.+-]+@[\w-]+\.[a-z]{2,}/i);
    expect(foreign).toEqual([]);
  });

  for (const theme of THEMES) {
    test(`project route axe + no CSP violations (${theme})`, async ({ page }) => {
      const csp: string[] = [];
      page.on('console', (m) => m.type() === 'error' && csp.push(m.text()));
      await page.emulateMedia({ colorScheme: theme });
      await page.goto('/projects/artha-ai/');
      expect((await new AxeBuilder({ page }).withTags(TAGS).analyze()).violations.map((v) => v.id)).toEqual([]);
      expect(csp).toEqual([]);
    });
  }
});
