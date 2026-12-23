import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';

const TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice'];
const demo = (page: Page, slug: string) => page.locator(`#projects [data-demo="${slug}"]`);
const word = (page: Page, slug: string) => demo(page, slug).locator('[data-word]');
const text = (page: Page, slug: string) => demo(page, slug).locator('[data-say]');

test.describe('the four project demos', () => {
  test('CovalenBridge: one check without an answer is incomplete, never clear', async ({ page }) => {
    await page.goto('/');
    const plugs = demo(page, 'covalenbridge').getByRole('switch');
    await expect(plugs).toHaveCount(4);
    await expect(word(page, 'covalenbridge')).toHaveText('Incomplete');
    await plugs.nth(3).click();
    await expect(word(page, 'covalenbridge')).toHaveText('Clear');
    await expect(text(page, 'covalenbridge')).toContainText('A person still approves it');
    for (let i = 0; i < 4; i++) {
      await plugs.nth(i).click();
      await expect(word(page, 'covalenbridge')).toHaveText('Incomplete');
      await expect(text(page, 'covalenbridge')).toContainText('A person is told');
      await plugs.nth(i).click();
      await expect(word(page, 'covalenbridge')).toHaveText('Clear');
    }
  });

  test('Nirman: any change after the approval is refused, and the same amount matches again', async ({ page }) => {
    await page.goto('/');
    const d = demo(page, 'nirman');
    const approved = (await d.locator('.prints p').first().locator('span').textContent())!;
    expect(approved).toMatch(/^[0-9a-f]{8}$/);
    await expect(word(page, 'nirman')).toHaveText('Refused');
    await d.getByRole('button', { name: 'One dollar less' }).click();
    await expect(d.locator('[data-amount]')).toHaveText('$50');
    await expect(word(page, 'nirman')).toHaveText('It matches');
    await expect(d.locator('[data-code]')).toHaveText(approved);
    for (const [press, amount] of [['One dollar less', '$49'], ['One dollar more', '$50'], ['One dollar more', '$51']] as const) {
      await d.getByRole('button', { name: press }).click();
      await expect(d.locator('[data-amount]')).toHaveText(amount);
      await expect(word(page, 'nirman')).toHaveText(amount === '$50' ? 'It matches' : 'Refused');
    }
    await expect(d.locator('[data-code]')).not.toHaveText(approved);
  });

  test('Artha AI: always 14 random ideas, counted honestly, and labelled as random', async ({ page }) => {
    await page.goto('/');
    const d = demo(page, 'artha-ai');
    await expect(d).toContainText('Random numbers, not market data.');
    for (let i = 0; i < 25; i++) {
      await d.getByRole('button', { name: 'Draw again' }).click();
      const lucky = await d.locator('.idea.lucky').count();
      const through = await d.locator('.idea.through').count();
      await expect(d.locator('.idea')).toHaveCount(14);
      await expect(word(page, 'artha-ai')).toHaveText(through ? 'One got through' : lucky ? `${lucky} lucky, none pass` : 'None pass');
    }
    await expect(text(page, 'artha-ai')).toHaveText(/^(Luck beat the usual bar in \d+ of 25 draws|Luck fools even the raised bar in 1 of 20 draws)\.$/);
  });

  test('Niyat: the call that crosses the limit may finish, the next one is never sent', async ({ page }) => {
    await page.goto('/');
    const d = demo(page, 'niyat');
    const button = d.getByRole('button');
    await expect(word(page, 'niyat')).toHaveText('Refused');
    await button.click(); // a new month
    await expect(d.locator('[data-spent]')).toHaveText('$0.00');
    const spent = async () => Number((await d.locator('[data-spent]').textContent())!.slice(1));
    let before = 0;
    while ((await spent()) < 10) {
      before = await spent();
      await button.click();
      expect(await spent()).toBeGreaterThan(before);
    }
    await expect(word(page, 'niyat')).toHaveText('Over the line');
    const total = await spent();
    await button.click();
    await expect(word(page, 'niyat')).toHaveText('Refused');
    expect(await spent()).toBe(total); // the refused call cost nothing
    await expect(button).toHaveText('New month');
  });

  test('they work without the network: no press sends anything', async ({ page }) => {
    await page.goto('/', { waitUntil: 'networkidle' });
    const sent: string[] = [];
    await page.locator('#projects').scrollIntoViewIfNeeded();
    await page.waitForLoadState('networkidle');
    page.on('request', (r) => sent.push(r.url()));
    await demo(page, 'covalenbridge').getByRole('switch').first().click();
    await demo(page, 'nirman').getByRole('button').first().click();
    await demo(page, 'artha-ai').getByRole('button').click();
    await demo(page, 'niyat').getByRole('button').click();
    await expect(word(page, 'nirman')).toHaveText('It matches');
    expect(sent.filter((u) => !/\/_astro\/.*\.(webp|avif|jpg)$/.test(u))).toEqual([]); // photos further down may still load
  });

  test('each moves once when it comes into view, for at most 2 s, and stands still with reduced motion', async ({ page }) => {
    const moving = (sel: string) => page.locator(sel).evaluate((e) => e.getAnimations({ subtree: true }).filter((a) => a.playState === 'running').length);
    await page.goto('/');
    for (const sel of ['#projects [data-demo="artha-ai"]', '#how-i-build .flow']) {
      await page.locator(sel).scrollIntoViewIfNeeded();
      await page.locator(sel).evaluate((e) => e.scrollIntoView({ block: 'center', behavior: 'instant' }));
      await expect(page.locator(sel)).toHaveAttribute('data-seen');
      expect(await moving(sel)).toBeGreaterThan(0);
      await expect(page.locator(sel)).not.toHaveAttribute('data-seen', { timeout: 2600 });
      expect(await moving(sel)).toBe(0);
      await page.evaluate(() => scrollTo(0, 0));
      await page.locator(sel).evaluate((e) => e.scrollIntoView({ block: 'center', behavior: 'instant' }));
      await page.waitForTimeout(150);
      await expect(page.locator(sel)).not.toHaveAttribute('data-seen');
    }
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto('/');
    for (const slug of ['covalenbridge', 'nirman', 'artha-ai', 'niyat']) {
      await demo(page, slug).evaluate((e) => e.scrollIntoView({ block: 'center', behavior: 'instant' }));
      await page.waitForTimeout(60);
      expect(await moving(`#projects [data-demo="${slug}"]`)).toBe(0);
    }
  });

  test('keyboard: every control can be reached and used', async ({ page }) => {
    await page.goto('/');
    await demo(page, 'covalenbridge').getByRole('switch').nth(3).focus();
    await page.keyboard.press('Space');
    await expect(word(page, 'covalenbridge')).toHaveText('Clear');
    await demo(page, 'nirman').getByRole('button', { name: 'One dollar less' }).focus();
    await page.keyboard.press('Enter');
    await expect(word(page, 'nirman')).toHaveText('It matches');
    await page.keyboard.press('Tab');
    await expect(demo(page, 'nirman').getByRole('button', { name: 'One dollar more' })).toBeFocused();
  });

  for (const width of [320, 375, 768, 1440]) {
    test(`${width}px: no answer changes the height of a card`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      await page.goto('/');
      const heights = () => page.locator('#projects .preview').evaluateAll((els) => els.map((e) => Math.round(e.getBoundingClientRect().height)));
      const first = await heights();
      const plugs = demo(page, 'covalenbridge').getByRole('switch');
      for (const i of [3, 0, 1, 2, 3]) {
        await plugs.nth(i).click();
        expect(await heights()).toEqual(first);
      }
      for (const name of ['One dollar less', 'One dollar less', 'One dollar more']) {
        await demo(page, 'nirman').getByRole('button', { name }).click();
        expect(await heights()).toEqual(first);
      }
      for (let i = 0; i < 14; i++) {
        await demo(page, 'artha-ai').getByRole('button').click();
        await demo(page, 'niyat').getByRole('button').click();
        expect(await heights()).toEqual(first);
      }
    });
  }

  for (const theme of ['light', 'dark'] as const) {
    test(`axe: after a press in each (${theme})`, async ({ page }) => {
      await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' });
      await page.goto('/');
      await demo(page, 'covalenbridge').getByRole('switch').nth(3).click();
      await demo(page, 'nirman').getByRole('button').first().click();
      await demo(page, 'artha-ai').getByRole('button').click();
      await demo(page, 'niyat').getByRole('button').click();
      await expect(word(page, 'nirman')).toHaveText('It matches');
      expect((await new AxeBuilder({ page }).include('#projects').withTags(TAGS).analyze()).violations.map((v) => v.id)).toEqual([]);
    });
  }

  test.describe('without JavaScript', () => {
    test.use({ javaScriptEnabled: false });
    test('each one shows its refusal, and its controls are switched off', async ({ page }) => {
      await page.goto('/');
      await expect(word(page, 'covalenbridge')).toHaveText('Incomplete');
      await expect(word(page, 'nirman')).toHaveText('Refused');
      await expect(word(page, 'artha-ai')).toHaveText('1 lucky, none pass');
      await expect(word(page, 'niyat')).toHaveText('Refused');
      for (const c of await page.locator('#projects [data-demo] :is(input, button)').all()) await expect(c).toBeDisabled();
    });
  });
});
