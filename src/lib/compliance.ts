// Shared hard-copy guardrails (D5). Used by the content schema at build time,
// by scripts/mock-audit.ts, and by tests/dist/*.test.ts against the built output.

export const DISCLAIMER = 'Not financial advice';

/** North-American style and international phone numbers. Deliberately broad. */
export const PHONE_REGEX = new RegExp(
  [
    // NANP-style, optional country code
    String.raw`(?<![\d.])(?:\+?\d{1,3}[\s.-]?)?(?:\(\d{3}\)|\d{3})[\s.-]?\d{3}[\s.-]?\d{4}(?!\d)`,
    // International: "+" country code followed by 2-4 digit groups (e.g. +91 98765 43210, +44 20 7946 0958)
    String.raw`(?<![\w.])\+\d{1,3}(?:[\s.-]?\(?\d{1,5}\)?){2,5}(?!\d)`,
  ].join('|'),
);

export const EMAIL_REGEX = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/;

export const ARTHA_DENYLIST = /guarantee|risk-free|\d+%\s*returns?|profit/i;

export const COVALEN_DENYLIST =
  /incorporat|\bInc\b|\bLtd\b|certif|FDA|ISO\s?\d|HIPAA|SOC ?2|clinical|lab-?validated|patent/i;

export const LIMITS = {
  headline: 90,
  nowLines: 3,
} as const;

export interface Violation {
  path: string;
  rule: string;
  detail: string;
}

/** Flatten every string in a value, with a dotted path. */
export function collectStrings(value: unknown, path = ''): Array<{ path: string; value: string }> {
  if (typeof value === 'string') return [{ path, value }];
  if (Array.isArray(value)) return value.flatMap((v, i) => collectStrings(v, `${path}[${i}]`));
  if (value && typeof value === 'object') {
    return Object.entries(value).flatMap(([k, v]) => collectStrings(v, path ? `${path}.${k}` : k));
  }
  return [];
}

interface ProfileLike {
  profile?: { headline?: string };
  now?: { lines?: unknown[] };
  projects?: Array<{ slug: string; financial?: boolean }>;
  [k: string]: unknown;
}

/** Validate a parsed profile object. Returns every violation (empty array = compliant). */
export function checkProfile(profile: ProfileLike): Violation[] {
  const out: Violation[] = [];

  for (const { path, value } of collectStrings(profile)) {
    // emailAlias is the only place an email may exist in source; it must never reach dist/.
    if (PHONE_REGEX.test(value)) out.push({ path, rule: 'no-phone', detail: value });
  }

  const headline = profile.profile?.headline ?? '';
  if (headline.length > LIMITS.headline) {
    out.push({ path: 'profile.headline', rule: 'length', detail: `${headline.length} > ${LIMITS.headline}` });
  }
  const nowLines = profile.now?.lines ?? [];
  if (nowLines.length > LIMITS.nowLines) {
    out.push({ path: 'now.lines', rule: 'length', detail: `${nowLines.length} > ${LIMITS.nowLines}` });
  }

  (profile.projects ?? []).forEach((project, i) => {
    const base = `projects[${i}]`;
    if (project.slug === 'artha-ai') {
      if (project.financial !== true) {
        out.push({ path: `${base}.financial`, rule: 'artha-financial', detail: 'must be true' });
      }
      for (const s of collectStrings(project, base)) {
        if (ARTHA_DENYLIST.test(s.value)) out.push({ path: s.path, rule: 'artha-denylist', detail: s.value });
      }
    }
    if (project.slug === 'covalenbridge') {
      for (const s of collectStrings(project, base)) {
        if (COVALEN_DENYLIST.test(s.value)) out.push({ path: s.path, rule: 'covalen-denylist', detail: s.value });
      }
    }
  });

  return out;
}

export function isMock(value: string): boolean {
  return value.includes('[MOCK]');
}
