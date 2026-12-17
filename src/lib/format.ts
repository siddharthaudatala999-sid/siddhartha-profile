// Deterministic (UTC, en-CA) date formatting so builds are reproducible everywhere.
const month = new Intl.DateTimeFormat('en-US', { month: 'short', year: 'numeric', timeZone: 'UTC' });
const day = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });

export const formatMonth = (ym: string) => month.format(new Date(`${ym}-01T00:00:00Z`));
export const formatDay = (ymd: string) => day.format(new Date(`${ymd}T00:00:00Z`));

/** [MOCK] URLs must never become live hrefs; they fall back to the in-page contact anchor. */
export const external = (url: string) => !url.includes('[MOCK]');
