import { execFileSync } from 'node:child_process';

// The admin function imports a generated (gitignored) profile snapshot; make plain `vitest run` work too.
export default function setup() {
  execFileSync('node', ['scripts/gen-admin-snapshot.mjs'], { stdio: 'inherit' });
}
