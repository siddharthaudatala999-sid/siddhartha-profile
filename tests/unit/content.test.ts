import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { isScalar, parse, parseDocument, visit, type Node } from 'yaml';
import { checkProfile, PHONE_REGEX, DISCLAIMER } from '../../src/lib/compliance';
import { plainProfileSchema } from '../../src/lib/schema';
import { findMocks } from '../../scripts/mock-audit';
import { root } from '../helpers';

const yamlPath = join(root, 'src/content/profile.yaml');
const source = readFileSync(yamlPath, 'utf8');
const data: unknown = parse(source);

describe('profile.yaml', () => {
  it('passes the strict schema', () => {
    expect(plainProfileSchema.safeParse(data).success).toBe(true);
  });
  it('rejects unknown keys (.strict)', () => {
    const bad = { ...(data as object), extra: 1 };
    expect(plainProfileSchema.safeParse(bad).success).toBe(false);
  });
  it('has zero compliance violations', () => {
    expect(checkProfile(data as never)).toEqual([]);
  });
  it('starts with the 5-line editing guide', () => {
    const head = source.split('\n').slice(0, 6);
    expect(head[0]).toMatch(/^# EDITING GUIDE/);
    expect(head.slice(1, 6).every((l) => l.startsWith('# '))).toBe(true);
  });
  it('quotes every [MOCK] string (double-quoted or block scalar)', () => {
    const doc = parseDocument(source);
    const bad: string[] = [];
    visit(doc, {
      Scalar(_k, node) {
        if (typeof node.value === 'string' && node.value.includes('[MOCK]')) {
          if (!['QUOTE_DOUBLE', 'BLOCK_FOLDED', 'BLOCK_LITERAL'].includes(String(node.type))) bad.push(node.value);
        }
      },
    });
    expect(bad).toEqual([]);
    expect(isScalar(doc.contents)).toBe(false);
  });
  it('mock-audit finds mocks and detects them by path', () => {
    const sample = 'profile:\n  headline: "[MOCK] placeholder"\n  name: "Real"\nitems:\n  - "[MOCK] one"\n';
    const hits = findMocks(parseDocument(sample).contents as Node);
    expect(hits.map((h) => h.path)).toEqual(['profile.headline', 'items[0]']);
  });
});

describe('compliance rules', () => {
  const base = () => structuredClone(data) as { projects: Array<Record<string, unknown>>; profile: Record<string, unknown> };
  it('blocks phone numbers', () => {
    for (const s of ['416-555-0199', '(416) 555 0199', '+1 416 555 0199', '4165550199',
      '+91 98765 43210', '+91-98765-43210', '+44 20 7946 0958', '+44 7700 900123']) {
      expect(PHONE_REGEX.test(s), s).toBe(true);
    }
    for (const s of ['2026-12-17', 'Updated 2026-12-17', 'Built 2019 to 2024', 'C++ 2026']) {
      expect(PHONE_REGEX.test(s), s).toBe(false);
    }
  });
  it('blocks a phone anywhere in profile', () => {
    const d = base();
    d.profile.headline = 'Call 416-555-0199';
    expect(checkProfile(d as never).some((v) => v.rule === 'no-phone')).toBe(true);
  });
  it('requires financial:true for artha-ai and enforces its denylist', () => {
    const d = base();
    const artha = d.projects.find((p) => p.slug === 'artha-ai')!;
    artha.financial = false;
    expect(checkProfile(d as never).some((v) => v.rule === 'artha-financial')).toBe(true);
    artha.financial = true;
    artha.result = 'Guaranteed 20% returns, risk-free profit';
    expect(checkProfile(d as never).filter((v) => v.rule === 'artha-denylist').length).toBeGreaterThan(0);
  });
  it('enforces the CovalenBridge denylist', () => {
    for (const w of ['HIPAA compliant', 'FDA cleared', 'ISO 9001', 'Acme Inc', 'patent pending', 'SOC 2']) {
      const d = base();
      d.projects.find((p) => p.slug === 'covalenbridge')!.built = w;
      expect(checkProfile(d as never).some((v) => v.rule === 'covalen-denylist'), w).toBe(true);
    }
  });
  it('exports the hard-coded disclaimer', () => {
    expect(DISCLAIMER).toBe('Not financial advice');
  });
  it('enforces length budgets', () => {
    const d = base();
    d.profile.headline = 'x'.repeat(91);
    expect(checkProfile(d as never).some((v) => v.rule === 'length')).toBe(true);
  });
});
