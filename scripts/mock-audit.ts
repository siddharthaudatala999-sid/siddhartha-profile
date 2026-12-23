// Lists every [MOCK] field path in src/content/profile.yaml.
//   pnpm mock:audit            -> report, exit 0
//   pnpm mock:audit --strict   -> exit 1 if any [MOCK] remain (unless ALLOW_MOCK=1, which then forces noindex)
import { existsSync, readFileSync } from 'node:fs';
import { parseDocument, isScalar, isMap, isSeq, Scalar, type Node } from 'yaml';

const file = new URL('../src/content/profile.yaml', import.meta.url);
const doc = parseDocument(readFileSync(file, 'utf8'));
const strict = process.argv.includes('--strict');

export interface MockHit {
  path: string;
  type: string | undefined;
}

export function findMocks(node: Node | null | undefined, path = ''): MockHit[] {
  if (isScalar(node)) {
    return typeof node.value === 'string' && node.value.includes('[MOCK]')
      ? [{ path, type: node.type }]
      : [];
  }
  if (isMap(node)) {
    return node.items.flatMap((pair) =>
      findMocks(pair.value as Node, path ? `${path}.${String((pair.key as Scalar).value)}` : String((pair.key as Scalar).value)),
    );
  }
  if (isSeq(node)) return node.items.flatMap((item, i) => findMocks(item as Node, `${path}[${i}]`));
  return [];
}

const hits = findMocks(doc.contents as Node);

// resume.pdf is shipped verbatim; a [MOCK] placeholder inside it must also block production.
const pdf = new URL('../public/resume.pdf', import.meta.url);
if (existsSync(pdf) && readFileSync(pdf).toString('latin1').includes('[MOCK]')) {
  hits.push({ path: 'public/resume.pdf', type: undefined });
}
console.log(`[MOCK] fields: ${hits.length}`);
for (const h of hits) console.log(`  ${h.path}`);

if (strict && hits.length > 0) {
  if (process.env.ALLOW_MOCK === '1') {
    console.warn('ALLOW_MOCK=1: allowing [MOCK] content. The build MUST ship X-Robots-Tag: noindex (postbuild enforces this).');
  } else {
    console.error(`mock:audit --strict failed: ${hits.length} [MOCK] field(s) remain.`);
    process.exit(1);
  }
}
