// Minimal static server for dist/ that applies dist/_headers (path rules only),
// so e2e runs under the real CSP. Mirrors Cloudflare Pages: /x/ -> /x/index.html, 404.html on miss.
import { createServer } from 'node:http';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { extname, join, normalize } from 'node:path';

const dist = new URL('../../dist/', import.meta.url).pathname;
const port = Number(process.env.PORT ?? 4322);
if (!existsSync(join(dist, '_headers'))) {
  console.error('dist/ missing or incomplete - run `pnpm build` first');
  process.exit(1);
}

const rules = [];
let cur = null;
for (const line of readFileSync(join(dist, '_headers'), 'utf8').split('\n')) {
  if (!line.trim() || line.startsWith('#')) continue;
  if (/^\s/.test(line)) {
    const i = line.indexOf(':');
    cur?.headers.push([line.slice(0, i).trim(), line.slice(i + 1).trim()]);
  } else {
    cur = { pattern: line.trim(), headers: [] };
    // Host-scoped rules (non-production noindex) don't apply to localhost.
    if (cur.pattern.startsWith('/')) rules.push(cur);
  }
}
const matches = (p, path) => (p.endsWith('/*') ? path.startsWith(p.slice(0, -1)) : p === path);
const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.pdf': 'application/pdf', '.png': 'image/png', '.jpg': 'image/jpeg', '.ttf': 'font/ttf', '.avif': 'image/avif', '.webp': 'image/webp', '.txt': 'text/plain', '.xml': 'application/xml', '.json': 'application/json' };

// The real Pages Functions run here with an empty env (no secrets/binding) = the production "preview" path.
const { onRequest } = await import('../../functions/api/contact.ts');
const { onRequest: onAdminRequest } = await import('../../functions/api/admin.ts');

createServer(async (req, res) => {
  const path = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  if (path === '/api/contact' || path === '/api/admin') {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const body = ['GET', 'HEAD'].includes(req.method) ? undefined : Buffer.concat(chunks);
    const origin = `http://${req.headers.host}`;
    const handler = path === '/api/admin' ? onAdminRequest : onRequest;
    const r = await handler({ request: new Request(origin + path, { method: req.method, headers: req.headers, body }), env: {} });
    res.writeHead(r.status, Object.fromEntries(r.headers)).end(Buffer.from(await r.arrayBuffer()));
    return;
  }
  let file = normalize(join(dist, path));
  let status = 200;
  if (!file.startsWith(dist)) { res.writeHead(403).end(); return; }
  if (existsSync(file) && statSync(file).isDirectory()) file = join(file, 'index.html');
  if (!existsSync(file)) { file = join(dist, '404.html'); status = 404; }
  const headers = { 'Content-Type': types[extname(file)] ?? 'application/octet-stream' };
  for (const r of rules) if (matches(r.pattern, path)) for (const [k, v] of r.headers) headers[k] = v;
  res.writeHead(status, headers).end(readFileSync(file));
}).listen(port, '127.0.0.1', () => console.log(`serving dist on http://127.0.0.1:${port}`));
