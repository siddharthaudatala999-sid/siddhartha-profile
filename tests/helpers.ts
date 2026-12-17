import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

export const root = new URL('../', import.meta.url).pathname;
export const dist = join(root, 'dist');

export function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? walk(p) : [p];
  });
}

export function distFiles(): string[] {
  if (!existsSync(dist)) throw new Error('dist/ missing - run `pnpm build` first');
  return walk(dist);
}

export const TEXT_EXT = /\.(html|xml|json|txt|js|css|svg|webmanifest|map)$/;
export const read = (f: string) => readFileSync(f, 'utf8');
