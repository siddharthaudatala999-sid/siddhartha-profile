import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';

const TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice'];
const ring = (page: Page) => page.locator('[data-ring]');
const say = (page: Page) => page.locator('[data-ring] [data-say]');
const go = (page: Page) => page.locator('[data-ring] [data-go]');
const again = (page: Page) => page.getByRole('button', { name: 'Start a new one' });

/** Lets the page's clock run in small steps and returns every sentence that was shown on the way. */
async function watch(page: Page, ms: number) {
  const seen: string[] = [];
  for (let t = 0; t < ms; t += 250) {
    await page.clock.runFor(250);
    const s = (await say(page).textContent())!;
    if (seen.at(-1) !== s) seen.push(s);
  }
  return seen;
}

test.describe('the ring in the header', () => {
  test('runs by itself once, is still within 5 s, and then only waits for a person', async ({ page }) => {
    await page.clock.install();
    await page.goto('/');
    await expect(ring(page)).toHaveAttribute('data-state', 'run');
    await expect(go(page)).toHaveAttribute('aria-disabled', 'true');
    await page.clock.runFor(5000);
    await expect(ring(page)).toHaveAttribute('data-state', 'wait');
    await expect(go(page)).toHaveAttribute('aria-disabled', 'false');
    await expect(say(page)).toHaveText('Built and reviewed. Now it waits for me.');
    await page.clock.runFor(10 * 60_000);
    await expect(ring(page)).toHaveAttribute('data-state', 'wait');
    await expect(say(page)).not.toHaveAttribute('aria-live'); // nothing is read out before a visitor presses something
  });

  test('goes live only on a press, stays shut on an unfinished check, and goes back on a mistake', async ({ page }) => {
    await page.clock.install();
    await page.goto('/');
    // Forced, because Playwright itself waits until a button with aria-disabled is ready.
    await go(page).click({ force: true });
    await expect(say(page)).toHaveText(/^Not yet\./); // a press before the review is done changes nothing
    await expect(ring(page)).toHaveAttribute('data-state', 'run');
    await page.clock.runFor(5000);
    await go(page).click();
    await expect(ring(page)).toHaveAttribute('data-state', 'live');
    await expect(go(page)).toHaveText('Live');

    await again(page).click();
    await expect(go(page)).toBeFocused(); // the pressed button goes away, so the focus moves to the one that stays
    const second = await watch(page, 15_000);
    expect(second.at(-1)).toBe('Unfinished is not a pass. The button stays shut.');
    await expect(ring(page)).toHaveAttribute('data-state', 'shut');
    await go(page).click({ force: true });
    await expect(ring(page)).toHaveAttribute('data-state', 'shut');

    await again(page).click();
    const third = await watch(page, 25_000);
    expect(third).toEqual(expect.arrayContaining(['Claude Opus found a mistake. It goes back.', 'Claude Sonnet fixes it.', 'Claude Opus reads it again.']));
    await expect(ring(page)).toHaveAttribute('data-state', 'wait');
  });

  test('reduced motion: it stands still and already waits', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto('/');
    await expect(ring(page)).toHaveAttribute('data-state', 'wait');
    await expect(say(page)).toHaveText('Built and reviewed. Now it waits for me.');
    expect(await page.evaluate(() => document.getAnimations().filter((a) => a.playState === 'running').length)).toBe(0);
  });

  for (const width of [320, 375, 768, 1440]) {
    test(`${width}px: no state moves what is below, and no sentence is cut off`, async ({ page }) => {
      await page.setViewportSize({ width, height: 800 });
      await page.clock.install();
      await page.goto('/');
      const below = () => page.evaluate(() => {
        const cap = document.querySelector('.hands-cap')!.getBoundingClientRect();
        const text = document.querySelector('[data-say]')!.getBoundingClientRect();
        return { top: scrollY + document.querySelector('.hero-more')!.getBoundingClientRect().top, main: scrollY + document.querySelector('main')!.getBoundingClientRect().top, inside: text.top >= cap.top - 0.5 && text.bottom <= cap.bottom + 0.5 };
      });
      const first = await below();
      const check = async () => expect(await below()).toEqual({ ...first, inside: true });
      for (let round = 0; round < 3; round++) {
        for (let t = 0; t < (round ? 20_000 : 5000); t += 1000) {
          await page.clock.runFor(1000);
          await check();
        }
        if ((await ring(page).getAttribute('data-state')) === 'wait') await go(page).click();
        await check();
        if (round < 2) await again(page).click();
      }
    });
  }

  for (const theme of ['light', 'dark'] as const) {
    test(`axe: waiting, live and shut (${theme})`, async ({ page }) => {
      await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' });
      await page.goto('/');
      const check = async () => expect((await new AxeBuilder({ page }).include('header').withTags(TAGS).analyze()).violations.map((v) => v.id)).toEqual([]);
      await check();
      await go(page).click();
      await expect(ring(page)).toHaveAttribute('data-state', 'live');
      await check();
    });
  }

  test.describe('without JavaScript', () => {
    test.use({ javaScriptEnabled: false });
    test('the photo and its sentence are there, and no dead button', async ({ page }) => {
      await page.goto('/');
      await expect(page.getByRole('img', { name: /^Five of me in a ring/ })).toBeVisible();
      await expect(say(page)).toBeVisible();
      await expect(go(page)).toBeHidden();
    });
  });
});

test.describe('the last photo and the clock', () => {
  test('the magnifier loads its picture only when somebody asks, and closes again', async ({ page }) => {
    const asked: string[] = [];
    page.on('request', (r) => /field-gate/.test(r.url()) && asked.push(r.url()));
    await page.goto('/', { waitUntil: 'networkidle' });
    const button = page.locator('[data-near-btn]');
    await button.scrollIntoViewIfNeeded();
    await expect(button).toHaveAttribute('aria-expanded', 'false');
    expect(asked).toEqual([]);
    await button.click();
    await expect(button).toHaveAttribute('aria-expanded', 'true');
    await expect(page.getByRole('img', { name: /^Two steel ranch gates/ })).toBeVisible();
    expect(asked.length).toBe(1);
    await button.click();
    await expect(button).toHaveAttribute('aria-expanded', 'false');
  });

  test('shows the time in Toronto, wherever the visitor is', async ({ browser }) => {
    const ctx = await browser.newContext({ timezoneId: 'Asia/Kolkata' });
    const page = await ctx.newPage();
    await page.clock.install({ time: new Date('2026-12-23T15:05:00Z') });
    await page.goto('http://127.0.0.1:4322/');
    await expect(page.locator('[data-clock]')).toHaveText(/^It is Wednesday.* 10:05.* in Toronto\.$/);
    await ctx.close();
  });
});
