import { describe, expect, it } from 'vitest';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse } from 'yaml';
import { CONFIDENTIAL_BANK_DENYLIST, deriveDevice, personaSchema } from './persona-schema';

const ROOT = process.cwd();
const PERSONAS_DIR = join(ROOT, 'tests/fake_visitors/personas');
const FILES = readdirSync(PERSONAS_DIR)
  .filter((f) => f.endsWith('.yaml'))
  .sort();

describe('fake-visitor personas: schema, traceability & confidentiality', () => {
  it('loads all 6 versioned persona YAML files and validates strictly', () => {
    expect(FILES.length).toBe(6);
    const ids = new Set<string>();
    for (const f of FILES) {
      const parsed = personaSchema.parse(parse(readFileSync(join(PERSONAS_DIR, f), 'utf8')));
      expect(ids.has(parsed.id), `duplicate id ${parsed.id}`).toBe(false);
      ids.add(parsed.id);
      expect(['mobile', 'desktop', 'both']).toContain(deriveDevice(parsed.viewports));
    }
    expect([...ids].sort()).toEqual(['P1', 'P2', 'P3', 'P4', 'P5', 'P6']);
  });

  it('every must_verify_assertions ID resolves to a real Playwright test title', () => {
    const specs = [
      readFileSync(join(ROOT, 'tests/fake_visitors/journeys.spec.ts'), 'utf8'),
      readFileSync(join(ROOT, 'tests/fake_visitors/live-readonly.spec.ts'), 'utf8'),
    ].join('\n');
    for (const f of FILES) {
      const p = personaSchema.parse(parse(readFileSync(join(PERSONAS_DIR, f), 'utf8')));
      for (const mv of p.must_verify_assertions) {
        expect(specs, `${f} -> ${mv}`).toContain(mv);
      }
    }
  });

  it('contains zero confidential bank names in tests/fake_visitors/** and docs/reports/**', () => {
    const dirs = [join(ROOT, 'tests/fake_visitors'), join(ROOT, 'docs/reports')];
    const scan = (dir: string): string[] => {
      if (!existsSync(dir)) return [];
      const out: string[] = [];
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const full = join(dir, entry.name);
        if (entry.isDirectory()) out.push(...scan(full));
        else if (!entry.name.endsWith('persona-schema.ts') && !entry.name.endsWith('personas.test.ts')) out.push(full);
      }
      return out;
    };
    for (const file of dirs.flatMap(scan)) {
      const text = readFileSync(file, 'utf8');
      expect(CONFIDENTIAL_BANK_DENYLIST.test(text), `Confidential bank term found in ${file}`).toBe(false);
    }
  });

  it('static read-only guard: live-readonly.spec.ts has zero interactive mutation calls', () => {
    const src = readFileSync(join(ROOT, 'tests/fake_visitors/live-readonly.spec.ts'), 'utf8');
    // Strip the single intentional canary self-test block that verifies context.route aborts POSTs
    const stripped = src.replace(/\/\* CANARY_START \*\/[\s\S]*?\/\* CANARY_END \*\//g, '');
    const forbidden = [
      '.click(',
      '.fill(',
      '.press(',
      '.check(',
      '.selectOption(',
      '.setInputFiles(',
      '.post(',
      '.put(',
      '.patch(',
      '.delete(',
      '.fetch(',
      'method:',
    ];
    for (const token of forbidden) {
      expect(stripped, `Forbidden mutation token "${token}" in live-readonly.spec.ts`).not.toContain(token);
    }
  });
});
