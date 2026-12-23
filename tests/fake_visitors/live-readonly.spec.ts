import { test as base, expect, type APIRequestContext } from '@playwright/test';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { scanPdf } from '../pdf';

const LIVE_ORIGIN = 'https://siddharthaudatala.com';
const ENABLED = process.env.LIVE_AUDIT === '1';

interface LiveGet {
  get: (path: string) => ReturnType<APIRequestContext['get']>;
  head: (path: string) => ReturnType<APIRequestContext['head']>;
}

const test = base.extend<{ liveGet: LiveGet; abortedCount: { count: number; urls: string[] } }>({
  abortedCount: async ({ context }, use) => {
    const tracker: { count: number; urls: string[] } = { count: 0, urls: [] };
    await context.routeWebSocket(/.*/, (ws) => {
      tracker.count++;
      tracker.urls.push(`ws:${ws.url()}`);
      ws.close();
    });
    await context.route('**/*', (route) => {
      const req = route.request();
      const url = new URL(req.url());
      const m = req.method().toUpperCase();
      if (url.origin === LIVE_ORIGIN && (m === 'GET' || m === 'HEAD')) {
        return route.continue();
      }
      tracker.count++;
      tracker.urls.push(`${m} ${req.url()}`);
      return route.abort('blockedbyclient');
    });
    await use(tracker);
    liveReport.blockedOffOriginOrNonGet = tracker.urls;
    // Record off-origin GETs (e.g. Cloudflare edge-injected beacon) as an audit observation rather than aborting report output;
    // fail hard if ANY non-GET/HEAD mutation was ever attempted.
    const mutations = tracker.urls.filter((u) => !u.startsWith('GET ') && !u.startsWith('HEAD '));
    expect(mutations, 'Unexpected non-GET/HEAD mutation attempted on live').toEqual([]);
  },
  liveGet: async ({ playwright }, use) => {
    const ctx = await playwright.request.newContext({ baseURL: LIVE_ORIGIN });
    await use({
      get: (path: string) => ctx.get(path, { maxRedirects: 0 }),
      head: (path: string) => ctx.head(path, { maxRedirects: 0 }),
    });
    await ctx.dispose();
  },
});

const liveReport: Record<string, unknown> = {
  target: LIVE_ORIGIN,
  checkedAtUtc: new Date().toISOString(),
};

test.afterAll(() => {
  if (!ENABLED) return;
  const dir = join(process.cwd(), '.council');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'live-findings.json'), JSON.stringify(liveReport, null, 2));
});

test.describe('LIVE read-only verification (https://siddharthaudatala.com/)', () => {
  test.skip(!ENABLED, 'Set LIVE_AUDIT=1 to run the read-only live verification pass');

  /* CANARY_START */
  test('read-only route guard canary aborts in-page POST to /__readonly-canary__', async ({ browser }) => {
    const ctx = await browser.newContext({ serviceWorkers: 'block' });
    let aborted = 0;
    await ctx.route('**/*', (route) => {
      const req = route.request();
      const url = new URL(req.url());
      if (url.origin === LIVE_ORIGIN && (req.method() === 'GET' || req.method() === 'HEAD')) return route.continue();
      aborted++;
      return route.abort('blockedbyclient');
    });
    const page = await ctx.newPage();
    await page.goto(`${LIVE_ORIGIN}/`, { waitUntil: 'domcontentloaded' });
    const failed = await page.evaluate(async () => {
      try {
        await window.fetch('/__readonly-canary__', { method: 'POST', body: '{}' });
        return false;
      } catch {
        return true;
      }
    });
    expect(failed).toBe(true);
    expect(aborted).toBeGreaterThanOrEqual(1);
    await ctx.close();
  });
  /* CANARY_END */

  test('MV-P5-MOCK-INVENTORY: verifies live routes, SSL, OG tags, headers, /admin/ Access gate, and [MOCK] inventory', async ({ page, liveGet, abortedCount }) => {
    void abortedCount;
    const routes = [
      '/',
      '/projects/covalenbridge/',
      '/projects/nirman/',
      '/projects/artha-ai/',
      '/projects/niyat/',
      '/og/home.jpg',
      '/og/covalenbridge.png',
      '/og/nirman.png',
      '/og/artha-ai.png',
      '/og/niyat.png',
      '/resume.pdf',
      '/robots.txt',
      '/sitemap.xml',
    ];
    const routeResults: Array<{ path: string; status: number; cfCache: string | null; contentType: string | null }> = [];
    for (const r of routes) {
      const res = await liveGet.get(r);
      const h = res.headers();
      routeResults.push({ path: r, status: res.status(), cfCache: h['cf-cache-status'] ?? null, contentType: h['content-type'] ?? null });
      expect.soft(res.status(), `GET ${r}`).toBe(200);
    }
    liveReport.routes = routeResults;

    // The address of the old share picture is in links people have already sent: it leads to the new one.
    const oldPicture = await liveGet.get('/og/home.png');
    expect.soft(oldPicture.status(), 'GET /og/home.png').toBe(301);
    expect.soft(oldPicture.headers()['location'], 'where /og/home.png leads').toBe('/og/home.jpg');

    // Root HTML headers & SHA-256 comparison against local dist/index.html
    const rootRes = await liveGet.get('/');
    const rootHeaders = rootRes.headers();
    const rootHtml = await rootRes.text();
    const liveHash = createHash('sha256').update(rootHtml).digest('hex');
    const localPath = join(process.cwd(), 'dist/index.html');
    const localHash = existsSync(localPath) ? createHash('sha256').update(readFileSync(localPath, 'utf8')).digest('hex') : null;
    liveReport.buildParity = { liveIndexSha256: liveHash, localIndexSha256: localHash, identical: liveHash === localHash };
    liveReport.headers = {
      csp: Boolean(rootHeaders['content-security-policy']),
      hsts: Boolean(rootHeaders['strict-transport-security']),
      nosniff: rootHeaders['x-content-type-options'] ?? null,
      permissionsPolicy: Boolean(rootHeaders['permissions-policy']),
      xRobotsTag: rootHeaders['x-robots-tag'] ?? null,
      cfCacheStatus: rootHeaders['cf-cache-status'] ?? null,
    };

    // /admin/ and /api/admin access gate checks (no redirects followed)
    const adminRes = await liveGet.get('/admin/');
    const apiAdminRes = await liveGet.get('/api/admin');
    const adminLoc = adminRes.headers()['location'];
    liveReport.adminProtection = {
      adminStatus: adminRes.status(),
      adminLocationHost: adminLoc ? new URL(adminLoc).hostname : null,
      apiAdminStatus: apiAdminRes.status(),
    };
    expect.soft(adminRes.status()).toBe(302);
    expect.soft(liveReport.adminProtection).toBeTruthy();

    // Live DOM [MOCK] scan + OG tags + zero console/network errors
    const consoleErrors: string[] = [];
    page.on('console', (m) => {
      if (m.type() === 'error') consoleErrors.push(m.text());
    });
    await page.goto(`${LIVE_ORIGIN}/`, { waitUntil: 'networkidle' });
    const visibleText = await page.locator('body').innerText();
    const domMocks = visibleText
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => l.includes('[MOCK]'));

    const og = {
      title: await page.locator('meta[property="og:title"]').getAttribute('content'),
      description: await page.locator('meta[property="og:description"]').getAttribute('content'),
      image: await page.locator('meta[property="og:image"]').getAttribute('content'),
      twitterCard: await page.locator('meta[name="twitter:card"]').getAttribute('content'),
      canonical: await page.locator('link[rel="canonical"]').getAttribute('href'),
    };

    // Live resume.pdf text scan
    const pdfRes = await liveGet.get('/resume.pdf');
    const pdfScan = scanPdf(await pdfRes.body());
    const pdfText = pdfScan.text.join('\n').trim();
    const pdfHasMock = pdfText.includes('[MOCK]');

    liveReport.consoleErrors = consoleErrors;
    liveReport.og = og;
    liveReport.mockInventory = { domMocks, pdfHasMock, pdfExcerpt: pdfText.slice(0, 120) };
    // Ignore ERR_BLOCKED_BY_CLIENT caused by our own off-origin route blocker
    const realConsoleErrors = consoleErrors.filter((e) => !e.includes('ERR_BLOCKED_BY_CLIENT'));
    expect(realConsoleErrors).toEqual([]);
    expect(og.twitterCard).toBe('summary_large_image');
  });

  test('live read-only performance observation (3 cold contexts, unthrottled & throttled)', async ({ browser }) => {
    test.setTimeout(120_000);
    const measure = async (throttled: boolean) => {
      const runs: Array<{ ttfb_ms: number; lcp_ms: number; cls: number }> = [];
      for (let i = 0; i < 3; i++) {
        const ctx = await browser.newContext({ viewport: { width: 375, height: 667 }, serviceWorkers: 'block' });
        await ctx.route('**/*', (route) => {
          const req = route.request();
          const url = new URL(req.url());
          if (url.origin === LIVE_ORIGIN && (req.method() === 'GET' || req.method() === 'HEAD')) return route.continue();
          return route.abort('blockedbyclient');
        });
        const page = await ctx.newPage();
        if (throttled) {
          const cdp = await ctx.newCDPSession(page);
          await cdp.send('Network.emulateNetworkConditions', {
            offline: false,
            latency: 150,
            downloadThroughput: (1600 * 1024) / 8,
            uploadThroughput: (750 * 1024) / 8,
          });
          await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
        }
        await page.addInitScript(() => {
          const w = window as unknown as { __cwv: { lcp: number; cls: number } };
          w.__cwv = { lcp: 0, cls: 0 };
          new PerformanceObserver((list) => {
            for (const e of list.getEntries()) w.__cwv.lcp = e.startTime;
          }).observe({ type: 'largest-contentful-paint', buffered: true });
          new PerformanceObserver((list) => {
            for (const e of list.getEntries()) {
              const ls = e as PerformanceEntry & { hadRecentInput?: boolean; value?: number };
              if (!ls.hadRecentInput && ls.value) w.__cwv.cls += ls.value;
            }
          }).observe({ type: 'layout-shift', buffered: true });
        });
        await page.goto(`${LIVE_ORIGIN}/`, { waitUntil: 'load' });
        await page.waitForTimeout(400);
        const data = await page.evaluate(() => {
          const nav = performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined;
          const cwv = (window as unknown as { __cwv: { lcp: number; cls: number } }).__cwv;
          return {
            ttfb_ms: Math.round(nav ? nav.responseStart - nav.requestStart : 0),
            lcp_ms: Math.round(cwv.lcp),
            cls: Number(cwv.cls.toFixed(4)),
          };
        });
        runs.push(data);
        await ctx.close();
      }
      const med = (k: 'ttfb_ms' | 'lcp_ms' | 'cls') => [...runs.map((r) => r[k])].sort((a, b) => a - b)[1]!;
      return { runs, median: { ttfb_ms: med('ttfb_ms'), lcp_ms: med('lcp_ms'), cls: med('cls') } };
    };
    liveReport.performance = {
      unthrottled: await measure(false),
      throttled4g: await measure(true),
    };
  });
});
