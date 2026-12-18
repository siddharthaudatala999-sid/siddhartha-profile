import { expect, test } from './fixtures';
import AxeBuilder from '@axe-core/playwright';

test.describe('PR 6: built-in /admin/ profile editor', () => {
  test('loads in preview mode with noindex meta, 0 console/CSP errors, and saves cleanly', async ({ page }) => {
    const res = await page.goto('/admin/');
    expect(res?.status()).toBe(200);
    expect(res?.headers()['x-robots-tag']).toContain('noindex');

    await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', 'noindex, nofollow');
    await expect(page.locator('[data-chip]')).toContainText('Preview mode');

    // Edit headline and save
    const headline = page.getByLabel(/Headline/i);
    await expect(headline).toBeVisible();
    await headline.fill('Gen AI engineer shipping production systems');
    await expect(page.locator('[data-chip]')).toContainText('unsaved');

    await page.locator('[data-save]').click();
    await expect(page.locator('#banner')).toContainText('Preview mode');

    // Switch tabs to Projects and verify Temporarily hide checkbox exists
    await page.getByRole('tab', { name: /Projects/i }).click();
    await expect(page.getByLabel(/Temporarily hide/i).first()).toBeVisible();
  });

  test('passes axe-core with 0 violations in light and dark mode', async ({ page }) => {
    await page.emulateMedia({ colorScheme: 'light' });
    await page.goto('/admin/');
    await expect(page.locator('[data-save]')).toBeEnabled();
    const light = await new AxeBuilder({ page }).analyze();
    expect(light.violations).toEqual([]);

    await page.locator('[data-theme-toggle]').click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    await page.waitForTimeout(200); // allow 150ms .btn background-color transition to settle
    const dark = await new AxeBuilder({ page }).analyze();
    expect(dark.violations).toEqual([]);
  });
});
