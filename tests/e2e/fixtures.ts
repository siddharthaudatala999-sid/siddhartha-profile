import { test as base, expect } from '@playwright/test';

/**
 * Every spec imports `test` from here. Third parties are stubbed so a configured build (real Cal handle /
 * Turnstile sitekey) is tested deterministically: no real network, and axe never scans Cal's own DOM.
 * In the default build nothing ever requests these hosts, which the zero-third-party tests assert.
 */
export const test = base.extend<{ stubThirdParty: void }>({
  stubThirdParty: [
    async ({ page }, use) => {
      const frame = '<!doctype html><html lang="en"><head><title>Booking</title></head><body><p>Booking stub</p></body></html>';
      await page.route(/^https:\/\/([^/]+\.)?cal\.com\//, (r) => r.fulfill({ contentType: 'text/html', body: frame }));
      await page.route('https://challenges.cloudflare.com/**', (r) =>
        r.fulfill({ contentType: 'text/javascript', body: "window.turnstile={render:function(_e,o){setTimeout(function(){o.callback('stub-token')},10);return 'w1'},reset:function(){}}" }),
      );
      await use();
    },
    { auto: true },
  ],
});
export { expect };
