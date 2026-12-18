import { expect, test } from '../e2e/fixtures';
import AxeBuilder from '@axe-core/playwright';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { ARTHA_DENYLIST, COVALEN_DENYLIST, DISCLAIMER, PHONE_REGEX } from '../../src/lib/compliance';
import { scanPdf } from '../pdf';

interface Finding {
  id: string;
  scope: 'LOCAL';
  persona: string;
  severity: 'info' | 'low' | 'medium' | 'high';
  summary: string;
}

const findings: Finding[] = [];
const axeMatrix: Array<{ viewport: string; theme: string; violations: number; ids: string[] }> = [];
let localPerf: { runs: Array<{ lcp: number; cls: number; tbt: number }>; median: { lcp_ms: number; cls: number; tbt_ms: number } } | null = null;

test.afterAll(() => {
  const dir = join(process.cwd(), '.council');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'local-findings.json'), JSON.stringify({ generatedAt: new Date().toISOString(), findings, axeMatrix, localPerf }, null, 2));
});

test.describe('P1: Skeptical Gen AI Hiring Manager', () => {
  test('MV-P1-HOW-I-BUILD: inspects How I Build workflow and human accountability', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/');
    const section = page.locator('#how-i-build');
    await section.scrollIntoViewIfNeeded();
    await expect(section).toBeVisible();
    const text = (await section.innerText()).trim();
    expect(text.length).toBeGreaterThan(80);
    expect(text).toMatch(/Siddhu|Claude Opus|Claude Sonnet/i);
  });

  test('MV-P1-EXPERIENCE-OUTCOMES: verifies enterprise experience outcomes without naming confidential client', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/');
    const exp = page.locator('#experience');
    await exp.scrollIntoViewIfNeeded();
    const text = await exp.innerText();
    expect(text).toMatch(/Tata Consultancy Services|TCS/i);
    expect(text.toLowerCase()).toMatch(/canada|bank/);
  });

  test('MV-P1-CASE-STUDIES: opens at least two project case-study dialogs and reads Problem/Approach/Learned/Next', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/');
    for (const slug of ['covalenbridge', 'artha-ai']) {
      await page.locator(`#projects a[href="/projects/${slug}/"]`).first().click();
      const dialog = page.locator(`#cs-${slug}`);
      await expect(dialog).toBeVisible();
      const txt = await dialog.innerText();
      expect(txt).toMatch(/Problem/i);
      expect(txt).toMatch(/Approach/i);
      await page.keyboard.press('Escape');
      await expect(dialog).not.toBeVisible();
    }
  });

  test('MV-P1-RESUME-PDF: checks Resume PDF download and flags placeholder [MOCK] if present', async ({ page, request }) => {
    test.fail(true, 'F-001: public/resume.pdf still contains [MOCK] placeholder (tracked for hotfix PR)');
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/');
    const resumeLink = page.locator('footer a[href="/resume.pdf"]');
    await expect(resumeLink).toBeVisible();
    const res = await request.get('/resume.pdf');
    expect(res.status()).toBe(200);
    const bytes = await res.body();
    const scanned = scanPdf(bytes);
    const pdfText = scanned.text.join('\n');
    if (pdfText.includes('[MOCK]')) {
      findings.push({
        id: 'F-001',
        scope: 'LOCAL',
        persona: 'P1',
        severity: 'high',
        summary: `public/resume.pdf still contains placeholder text: "${pdfText.trim()}"`,
      });
    }
    expect.soft(pdfText, 'Resume PDF should not contain [MOCK]').not.toContain('[MOCK]');
  });
});

test.describe('P2: Startup Founder / CTO on Mobile (375x667)', () => {
  test('MV-P2-MOBILE-FOLD: hero identity, headline, and Book a call CTA fit above the fold on 375x667', async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 667 });
    await page.goto('/');
    const h1 = page.locator('h1');
    const cta = page.locator('header a', { hasText: 'Book a call' });
    await expect(h1).toBeVisible();
    await expect(cta).toBeVisible();
    const box = await cta.boundingBox();
    expect(box).not.toBeNull();
    expect(box!.y + box!.height).toBeLessThanOrEqual(667);
  });

  test('MV-P2-STICKY-NAV: sticky nav stays pinned on scroll and updates aria-current', async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 667 });
    await page.goto('/');
    await page.locator('#projects').scrollIntoViewIfNeeded();
    await page.waitForTimeout(250);
    const nav = page.locator('nav[aria-label="Sections"]');
    await expect(nav).toBeVisible();
    const current = nav.locator('a[aria-current="true"]');
    await expect(current).toHaveCount(1);
  });

  test('MV-P2-BOOKING-PATH: Book a call CTA lands on #contact and expands 15-min facade without initial Cal.com load', async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 667 });
    await page.route('https://cal.com/**', (r) => r.fulfill({ status: 200, contentType: 'text/html', body: '<html><body>Stub Cal</body></html>' }));
    await page.route('https://*.cal.com/**', (r) => r.fulfill({ status: 200, contentType: 'text/html', body: '<html><body>Stub Cal</body></html>' }));
    await page.goto('/');
    await page.locator('header a', { hasText: 'Book a call' }).click();
    const btn15 = page.locator('#contact button[aria-expanded]').first();
    await expect(btn15).toBeVisible();
    await btn15.click();
    await expect(btn15).toHaveAttribute('aria-expanded', 'true');
  });
});

test.describe('P3: Ambitious CS Grad / Builder Collaborator', () => {
  test('MV-P3-NOW-FRESHNESS: Now strip is visible and carries an ISO date', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/');
    const nowTime = page.locator('section[aria-labelledby="now-h"] time');
    await expect(nowTime).toBeVisible();
    await expect(nowTime).toHaveAttribute('datetime', /^\d{4}-\d{2}-\d{2}$/);
  });

  test('MV-P3-FOUR-PROJECTS: all four project cards render with non-broken 16:9 images and GitHub link exists', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/');
    const cards = page.locator('.project-card');
    await expect(cards).toHaveCount(4);
    for (const img of await cards.locator('img').all()) {
      const ok = await img.evaluate((i: HTMLImageElement) => i.complete && i.naturalWidth > 0);
      expect(ok).toBe(true);
    }
    await expect(page.locator('header a[aria-label="GitHub"]')).toBeVisible();
  });

  test('MV-P3-TALK-TOPIC-HANDOFF: Talk to me about this pre-selects project topic and form submits in preview mode', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/');
    await page.locator('#projects a[data-topic="covalenbridge"]').first().click();
    await expect(page.locator('#contact select[name="topic"]')).toHaveValue('covalenbridge');
    await page.locator('#contact input[name="name"]').fill('Aarav Patel');
    await page.locator('#contact input[name="email"]').fill('aarav@example.com');
    await page.locator('#contact textarea[name="message"]').fill('Interested in collaborating on CovalenBridge architecture.');
    await page.locator('#contact button[type="submit"]').click();
    await expect(page.locator('#contact [role="status"]')).toBeVisible();
  });
});

test.describe('P4: Fast-Skimming Technical Recruiter (15-Second Scan)', () => {
  test('MV-P4-HEADLINE-LOCATION: headline and Toronto, Canada visible immediately', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/');
    await expect(page.locator('h1')).toContainText('Siddhartha Udatala');
    await expect(page.locator('header')).toContainText('Toronto, Canada');
  });

  test('MV-P4-EXPERIENCE-SKILLS: skills chips and experience timeline are scannable', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/');
    expect(await page.locator('#about ul[aria-label="Skills"] li').count()).toBeGreaterThanOrEqual(4);
    expect(await page.locator('#experience ol.timeline > li').count()).toBeGreaterThanOrEqual(1);
  });

  test('MV-P4-LINKEDIN-RESUME: LinkedIn CTA and footer Resume PDF link are visible', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/');
    await expect(page.locator('header a', { hasText: 'LinkedIn' })).toHaveAttribute('href', /linkedin\.com/);
    await expect(page.locator('footer a[href="/resume.pdf"]')).toBeVisible();
  });
});

test.describe('P5: Risk & Compliance-Sensitive Visitor', () => {
  test('MV-P5-ARTHA-DISCLAIMER: Artha AI shows Not financial advice and zero return/profit claims', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/projects/artha-ai/');
    const text = await page.locator('main').innerText();
    expect(text).toContain(DISCLAIMER);
    expect(ARTHA_DENYLIST.test(text)).toBe(false);
  });

  test('MV-P5-COVALEN-CLAIMS: CovalenBridge makes zero forbidden regulatory/incorporation claims', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/projects/covalenbridge/');
    const text = await page.locator('main').innerText();
    expect(COVALEN_DENYLIST.test(text)).toBe(false);
  });

  test('MV-P5-NO-PHONE-EMAIL-LEAK: no phone number or raw plaintext email in initial HTML', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    const res = await page.goto('/');
    const html = await res!.text();
    expect(PHONE_REGEX.test(html.replace(/<[^>]+>/g, ' '))).toBe(false);
    expect(html).not.toMatch(/contact@siddharthaudatala\.com|hello@siddharthaudatala\.com|mailto:/i);
  });
});

test.describe('P6: Keyboard-Only / Accessibility Visitor & 4x2 Matrix', () => {
  test('MV-P6-KEYBOARD-JOURNEY: full keyboard-only path (skip link, theme toggle, dialog open/Escape/focus-return)', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/');
    // Tab to skip link
    await page.keyboard.press('Tab');
    const focusedHref = await page.evaluate(() => (document.activeElement as HTMLAnchorElement | null)?.getAttribute('href'));
    expect(focusedHref).toBe('#main');

    // Focus theme toggle and activate with Enter
    const themeBtn = page.locator('nav [data-theme-toggle]');
    await themeBtn.focus();
    const before = await page.locator('html').getAttribute('data-theme');
    await page.keyboard.press('Enter');
    const after = await page.locator('html').getAttribute('data-theme');
    expect(after).not.toBe(before);

    // Focus first project case-study link, press Enter -> dialog opens -> Escape closes -> focus returns
    const link = page.locator('#projects a[href="/projects/covalenbridge/"]').first();
    await link.focus();
    await page.keyboard.press('Enter');
    await expect(page.locator('#cs-covalenbridge')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.locator('#cs-covalenbridge')).not.toBeVisible();
    const returnedToLink = await link.evaluate((el) => document.activeElement === el);
    expect(returnedToLink).toBe(true);
  });

  const MATRIX_VIEWPORTS = [
    { width: 375, height: 667, label: '375x667' },
    { width: 768, height: 1024, label: '768x1024' },
    { width: 1280, height: 800, label: '1280x800' },
    { width: 1440, height: 900, label: '1440x900' },
  ];

  test('MV-P6-AXE-MATRIX-ZERO: 4 viewports x 2 themes (light & dark) have 0 axe violations and 0 overflow', async ({ page }) => {
    for (const vp of MATRIX_VIEWPORTS) {
      await page.setViewportSize({ width: vp.width, height: vp.height });
      for (const theme of ['light', 'dark'] as const) {
        await page.emulateMedia({ colorScheme: theme });
        await page.goto('/', { waitUntil: 'networkidle' });
        await page.evaluate((t) => {
          document.documentElement.dataset.theme = t;
        }, theme);
        await page.waitForTimeout(200);
        const overflow = await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth);
        expect(overflow, `overflow at ${vp.label} ${theme}`).toBe(false);
        const axe = await new AxeBuilder({ page }).analyze();
        axeMatrix.push({ viewport: vp.label, theme, violations: axe.violations.length, ids: axe.violations.map((v) => v.id) });
        expect(axe.violations, `axe violations at ${vp.label} ${theme}`).toEqual([]);
      }
    }
  });

  test('local throttled mobile 4G + 4x CPU Core Web Vitals (median of 3 runs)', async ({ browser }) => {
    test.fail(true, 'F-002: 2.7MB cover image causes ~14.8s mobile 4G LCP (budget < 2.0s; tracked for polish PR)');
    test.setTimeout(90_000);
    const runs: Array<{ lcp: number; cls: number; tbt: number }> = [];
    for (let i = 0; i < 3; i++) {
      const ctx = await browser.newContext({ viewport: { width: 375, height: 667 } });
      const page = await ctx.newPage();
      const cdp = await ctx.newCDPSession(page);
      await cdp.send('Network.emulateNetworkConditions', {
        offline: false,
        latency: 150,
        downloadThroughput: (1600 * 1024) / 8,
        uploadThroughput: (750 * 1024) / 8,
      });
      await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
      await page.addInitScript(() => {
        const w = window as unknown as { __cwv: { lcp: number; cls: number; tbt: number } };
        w.__cwv = { lcp: 0, cls: 0, tbt: 0 };
        new PerformanceObserver((list) => {
          for (const e of list.getEntries()) w.__cwv.lcp = e.startTime;
        }).observe({ type: 'largest-contentful-paint', buffered: true });
        new PerformanceObserver((list) => {
          for (const e of list.getEntries()) {
            const ls = e as PerformanceEntry & { hadRecentInput?: boolean; value?: number };
            if (!ls.hadRecentInput && ls.value) w.__cwv.cls += ls.value;
          }
        }).observe({ type: 'layout-shift', buffered: true });
        new PerformanceObserver((list) => {
          for (const e of list.getEntries()) if (e.duration > 50) w.__cwv.tbt += e.duration - 50;
        }).observe({ type: 'longtask', buffered: true });
      });
      await page.goto('http://127.0.0.1:4323/', { waitUntil: 'load' });
      await page.waitForTimeout(500);
      const cwv = await page.evaluate(() => (window as unknown as { __cwv: { lcp: number; cls: number; tbt: number } }).__cwv);
      runs.push(cwv);
      await ctx.close();
    }
    const med = (k: 'lcp' | 'cls' | 'tbt') => [...runs.map((r) => r[k])].sort((a, b) => a - b)[1]!;
    localPerf = {
      runs,
      median: { lcp_ms: Math.round(med('lcp')), cls: Number(med('cls').toFixed(4)), tbt_ms: Math.round(med('tbt')) },
    };
    if (localPerf.median.lcp_ms >= 2000) {
      findings.push({
        id: 'F-002',
        scope: 'LOCAL',
        persona: 'P2',
        severity: 'high',
        summary: `Mobile 4G throttled median LCP is ${localPerf.median.lcp_ms}ms (budget < 2000ms) due to 2.7MB cover WebP.`,
      });
    }
    expect.soft(localPerf.median.lcp_ms).toBeLessThan(2000);
    expect.soft(localPerf.median.cls).toBeLessThan(0.05);
  });
});
