import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';

const SLUGS = ['covalenbridge', 'nirman', 'artha-ai', 'niyat'] as const;
const NAMES = { covalenbridge: 'CovalenBridge', nirman: 'Nirman', 'artha-ai': 'Artha AI', niyat: 'Niyat' } as const;
const THEMES = ['light', 'dark'] as const;
const TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice'];

const violations = async (page: Page) =>
  (await new AxeBuilder({ page }).withTags(TAGS).analyze()).violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target).join(' | ')}`);
const dialog = (page: Page, slug: string) => page.locator(`dialog[data-project="${slug}"]`);
const opener = (page: Page, slug: string) => page.locator(`a[data-open="${slug}"]`);

test.describe('projects grid', () => {
  test('desktop: 2x2 grid between equal margins, 4 cards in order', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/');
    const cards = page.locator('#projects .project-card');
    await expect(cards).toHaveCount(4);
    await expect(cards.locator('h3')).toHaveText(['CovalenBridge', 'Nirman', 'Artha AI', 'Niyat']);
    const b = await cards.evaluateAll((els) => els.map((e) => e.getBoundingClientRect()));
    expect(b[0]!.y).toBeCloseTo(b[1]!.y, 0);
    expect(b[2]!.y).toBeCloseTo(b[3]!.y, 0);
    expect(b[2]!.y).toBeGreaterThan(b[0]!.y + 100);
    expect(b[1]!.x).toBeGreaterThan(b[0]!.x + 100);
    const title = await page.locator('#projects-h').evaluate((e) => e.getBoundingClientRect().x);
    expect(b[0]!.x).toBeCloseTo(title, 0); // the cards start under the heading
    expect(1440 - b[1]!.right).toBeCloseTo(b[0]!.x, 0);
    expect(b[0]!.x).toBeGreaterThanOrEqual(32);
  });

  test('mobile: single column', async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 800 });
    await page.goto('/');
    const b = await page.locator('#projects .project-card').evaluateAll((els) => els.map((e) => e.getBoundingClientRect()));
    for (const r of b) expect(r.x).toBeCloseTo(b[0]!.x, 0);
    expect(b[1]!.y).toBeGreaterThan(b[0]!.y);
  });

  test('each card: its own working demo, stage, one sentence, what is built and where it stands, stack, actions', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/');
    for (const slug of SLUGS) {
      const card = page.locator('#projects .project-card').filter({ has: page.getByRole('heading', { name: NAMES[slug] }) });
      await expect(card.locator(`.preview [data-demo="${slug}"]`)).toBeVisible();
      await expect(card.locator('.stage')).toHaveText(/(Stage: )?(POC|Beta|Live)/);
      for (const part of ['.card-line', '.card-built', '.card-now']) await expect(card.locator(part)).toHaveText(/\S.{20,}/);
      expect(await card.locator('ul[aria-label$="stack"] li').count()).toBeGreaterThan(0);
      await expect(card.getByRole('link', { name: /Read case study/ })).toHaveAttribute('href', `/projects/${slug}/`);
      await expect(card.getByRole('link', { name: /Talk to me about this|Follow along/ })).toHaveCount(1);
    }
    // Demos in one row are equally high, so the texts under them start on one line.
    const h = await page.locator('#projects .preview').evaluateAll((els) => els.map((e) => e.getBoundingClientRect().height));
    expect(h[0]!).toBeCloseTo(h[1]!, 0);
    expect(h[2]!).toBeCloseTo(h[3]!, 0);
  });

  test('the demos cause no layout shift (CLS = 0 for the projects section)', async ({ page }) => {
    await page.goto('/');
    await page.evaluate(() => document.getElementById('projects')!.scrollIntoView({ behavior: 'instant' }));
    await page.waitForLoadState('networkidle');
    const cls = await page.evaluate(
      () =>
        new Promise<number>((resolve) => {
          let v = 0;
          new PerformanceObserver((l) => l.getEntries().forEach((e) => !(e as unknown as { hadRecentInput: boolean }).hadRecentInput && (v += (e as unknown as { value: number }).value))).observe({ type: 'layout-shift', buffered: true });
          setTimeout(() => resolve(v), 300);
        }),
    );
    expect(cls).toBe(0);
  });

  test('only Artha AI shows the disclaimer on its card; metric highlight only where set', async ({ page }) => {
    await page.goto('/');
    const disc = page.locator('#projects .project-card [data-disclaimer]');
    await expect(disc).toHaveCount(1);
    await expect(disc).toHaveText('Not financial advice');
    await expect(page.locator('#projects .project-card').filter({ has: page.locator('[data-disclaimer]') })).toContainText('Artha AI');
    const metricCount = await page.locator('#projects .metric').count();
    expect(metricCount).toBeLessThanOrEqual(4);
  });
});

test.describe('case-study dialog', () => {
  test.describe('no JS', () => {
    test.use({ javaScriptEnabled: false });
    test('link navigates to the route (progressive enhancement)', async ({ page }) => {
      await page.goto('/');
      await opener(page, 'nirman').click();
      await expect(page).toHaveURL(/\/projects\/nirman\/$/);
      await expect(page.getByRole('heading', { level: 1, name: 'Nirman' })).toBeVisible();
    });
  });

  test('content is pre-rendered; closed dialogs are hidden', async ({ page }) => {
    await page.goto('/');
    for (const slug of SLUGS) {
      expect(await dialog(page, slug).evaluate((d: HTMLDialogElement) => d.open)).toBe(false);
      await expect(dialog(page, slug).locator('h2')).toHaveAttribute('tabindex', '-1');
      await expect(dialog(page, slug)).toHaveAttribute('aria-labelledby', `cs-${slug}-h`);
    }
    expect(await page.locator('dialog [data-disclaimer]').count()).toBe(1);
  });

  test('open: modal, focus on title, URL #slug, scroll locked', async ({ page }) => {
    await page.goto('/');
    await opener(page, 'nirman').click();
    const d = dialog(page, 'nirman');
    await expect(d).toBeVisible();
    await expect(page).toHaveURL(/#nirman$/);
    await expect(d.getByRole('heading', { level: 2, name: 'Nirman' })).toBeFocused();
    await expect(page.locator('html')).toHaveCSS('overflow', 'hidden');
    await expect(page.getByRole('dialog', { name: 'Nirman' })).toBeVisible();
    await expect(d.locator('h3')).toHaveText(['Problem', 'Approach', 'What I learned', 'What’s next']);
  });

  test('Escape closes, URL restored, focus returns to the opener', async ({ page }) => {
    await page.goto('/');
    await opener(page, 'niyat').click();
    await expect(dialog(page, 'niyat')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(dialog(page, 'niyat')).toBeHidden();
    await expect(opener(page, 'niyat')).toBeFocused();
    await expect(page).not.toHaveURL(/#niyat/);
    await expect(page.locator('html')).not.toHaveCSS('overflow', 'hidden');
  });

  test('close button closes and returns focus', async ({ page }) => {
    await page.goto('/');
    await opener(page, 'covalenbridge').click();
    await page.getByRole('button', { name: 'Close case study' }).click();
    await expect(dialog(page, 'covalenbridge')).toBeHidden();
    await expect(opener(page, 'covalenbridge')).toBeFocused();
  });

  test('backdrop click closes; clicking inside does not', async ({ page }) => {
    await page.setViewportSize({ width: 1024, height: 800 });
    await page.goto('/');
    await opener(page, 'nirman').click();
    const d = dialog(page, 'nirman');
    await d.getByRole('heading', { level: 2 }).click();
    await expect(d).toBeVisible();
    await page.mouse.click(5, 5);
    await expect(d).toBeHidden();
    await expect(opener(page, 'nirman')).toBeFocused();
  });

  test('browser Back closes it; Forward reopens; focus returns', async ({ page }) => {
    await page.goto('/');
    await opener(page, 'artha-ai').click();
    await expect(dialog(page, 'artha-ai')).toBeVisible();
    await page.goBack();
    await expect(dialog(page, 'artha-ai')).toBeHidden();
    await expect(page).not.toHaveURL(/#artha-ai/);
    await expect(opener(page, 'artha-ai')).toBeFocused();
    await page.goForward();
    await expect(dialog(page, 'artha-ai')).toBeVisible();
    await expect(page).toHaveURL(/#artha-ai$/);
  });

  test('closing with Escape does not leave a stale history entry', async ({ page }) => {
    await page.goto('/');
    const before = await page.evaluate(() => history.length);
    await opener(page, 'nirman').click();
    await page.keyboard.press('Escape');
    await expect(dialog(page, 'nirman')).toBeHidden();
    await expect(page).not.toHaveURL(/#nirman/);
    // Back leaves the site entry, never reopens the dialog.
    expect(await page.evaluate(() => history.length)).toBe(before + 1);
    await page.goBack();
    await expect(dialog(page, 'nirman')).toBeHidden();
  });

  test('deep link /#slug opens the dialog on load; closing leaves a clean URL', async ({ page }) => {
    await page.goto('/#artha-ai');
    await expect(dialog(page, 'artha-ai')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(dialog(page, 'artha-ai')).toBeHidden();
    await expect(page).not.toHaveURL(/#/);
    await expect(opener(page, 'artha-ai')).toBeFocused();
  });

  test('Contact CTA inside the dialog closes it and lands on #contact', async ({ page }) => {
    await page.goto('/');
    await opener(page, 'nirman').click();
    await dialog(page, 'nirman').getByRole('link', { name: /Talk to me|Get in touch/ }).click();
    await expect(dialog(page, 'nirman')).toBeHidden();
    await expect(page).toHaveURL(/#contact$/);
    await expect(page.locator('#contact')).toBeInViewport();
  });

  test('focus is trapped in the open dialog', async ({ page }) => {
    await page.goto('/');
    await opener(page, 'nirman').click();
    for (let i = 0; i < 8; i++) {
      await page.keyboard.press('Tab');
      // Native modal dialogs may hand focus to browser chrome (body), never to inert page content.
      expect(await page.evaluate(() => document.activeElement === document.body || !!document.activeElement?.closest('dialog[open]'))).toBe(true);
    }
  });

  test('Artha disclaimer visible in its dialog, absent from others', async ({ page }) => {
    await page.goto('/');
    await opener(page, 'artha-ai').click();
    await expect(dialog(page, 'artha-ai').getByText('Not financial advice')).toBeVisible();
    for (const s of SLUGS.filter((x) => x !== 'artha-ai')) await expect(dialog(page, s).getByText('Not financial advice')).toHaveCount(0);
  });

  test('mobile: bottom sheet with safe-area padding, max 90dvh, sticky close button', async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 667 });
    await page.goto('/');
    await opener(page, 'nirman').click();
    const d = dialog(page, 'nirman');
    const r = await d.evaluate((e) => ({ ...e.getBoundingClientRect().toJSON(), css: getComputedStyle(e).maxHeight, pb: getComputedStyle(e).paddingBottom }));
    expect(r.bottom).toBeCloseTo(667, 0);
    expect(r.width).toBeCloseTo(375, 0);
    expect(r.height).toBeLessThanOrEqual(667 * 0.9 + 1);
    expect(parseFloat(r.css)).toBeCloseTo(667 * 0.9, 1);
    // Content is taller than the sheet: scroll it, the close button stays pinned.
    await d.evaluate((e) => (e.scrollTop = 9999));
    await expect(page.getByRole('button', { name: 'Close case study' })).toBeInViewport({ ratio: 1 });
    expect(await d.evaluate((e) => e.scrollTop)).toBeGreaterThanOrEqual(0);
  });

  test('desktop: centered card', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/');
    await opener(page, 'nirman').click();
    const r = await dialog(page, 'nirman').evaluate((e) => e.getBoundingClientRect().toJSON());
    expect(r.width).toBeLessThanOrEqual(640);
    expect(r.left + r.width / 2).toBeCloseTo(640, 0);
    expect(r.top + r.height / 2).toBeCloseTo(400, 0);
  });

  for (const theme of THEMES) {
    for (const slug of ['nirman', 'artha-ai'] as const) {
      test(`axe: open dialog ${slug} (${theme}) on mobile and desktop`, async ({ page }) => {
        await page.emulateMedia({ colorScheme: theme });
        for (const size of [{ width: 375, height: 667 }, { width: 1280, height: 800 }]) {
          await page.setViewportSize(size);
          await page.goto('/');
          await opener(page, slug).click();
          await expect(dialog(page, slug)).toBeVisible();
          expect(await violations(page)).toEqual([]);
        }
      });
    }
    test(`axe: homepage with projects grid (${theme})`, async ({ page }) => {
      await page.emulateMedia({ colorScheme: theme });
      await page.goto('/');
      await page.evaluate(() => document.getElementById('projects')!.scrollIntoView({ behavior: 'instant' }));
      expect(await violations(page)).toEqual([]);
    });
  }
});

test.describe('/projects/<slug>/ routes', () => {
  for (const slug of SLUGS) {
    test(`${slug}: direct navigation, shared CaseStudy content, back link and Contact CTA`, async ({ page, request }) => {
      expect((await request.get(`/projects/${slug}/`)).status()).toBe(200);
      await page.goto(`/projects/${slug}/`);
      await expect(page).toHaveTitle(new RegExp(`^${NAMES[slug]} case study`));
      await expect(page.getByRole('heading', { level: 1, name: NAMES[slug] })).toBeVisible();
      await expect(page.locator('main h2')).toHaveText(['Problem', 'Approach', 'What I learned', 'What’s next']);
      await expect(page.getByRole('link', { name: '← Back to home' })).toHaveAttribute('href', '/');
      await expect(page.getByRole('link', { name: /Talk to me|Get in touch/ })).toHaveAttribute('href', '/#contact');
      const disc = page.getByText('Not financial advice');
      await expect(disc).toHaveCount(slug === 'artha-ai' ? 1 : 0);
      if (slug === 'artha-ai') await expect(disc).toBeVisible();
    });

    for (const theme of THEMES) {
      test(`axe: /projects/${slug}/ (${theme})`, async ({ page }) => {
        await page.emulateMedia({ colorScheme: theme });
        await page.goto(`/projects/${slug}/`);
        await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
        expect(await violations(page)).toEqual([]);
      });
    }
  }

  test('back link returns to the homepage', async ({ page }) => {
    await page.goto('/projects/niyat/');
    await page.getByRole('link', { name: '← Back to home' }).click();
    await expect(page).toHaveURL(/\/$/);
    await expect(page.getByRole('heading', { level: 1, name: 'Siddhartha Udatala' })).toBeVisible();
  });

  test('each route carries the same working demo as its card', async ({ page }) => {
    for (const slug of SLUGS) {
      await page.goto(`/projects/${slug}/`);
      const demo = page.locator(`main [data-demo="${slug}"]`);
      await expect(demo).toBeVisible();
      await expect(demo.locator('input, button').first()).toBeEnabled();
    }
  });

  test('no horizontal overflow at 320 on a route and with the dialog open', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 640 });
    await page.goto('/projects/artha-ai/');
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
    await page.goto('/');
    await opener(page, 'artha-ai').click();
    expect(await dialog(page, 'artha-ai').evaluate((e) => e.scrollWidth <= e.clientWidth)).toBe(true);
  });
});
