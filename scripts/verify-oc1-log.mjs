#!/usr/bin/env node
// OC-1 Connector Isolation Verifier (fail-closed, allowlist-based).
// Usage: node scripts/verify-oc1-log.mjs <stream-json-log-path> <allowed-origin>
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

const [logPath, allowedOrigin] = process.argv.slice(2);
if (!logPath || !allowedOrigin) {
  console.error('Usage: node scripts/verify-oc1-log.mjs <log-path> <allowed-origin>');
  process.exit(2);
}

const raw = readFileSync(logPath, 'utf8');
const sha256 = createHash('sha256').update(raw).digest('hex');
const lines = raw.split(/\r?\n/).filter((l) => l.trim().length > 0);
const errors = [];

if (lines.length === 0) errors.push('Log is empty');

const events = [];
for (let i = 0; i < lines.length; i++) {
  try {
    events.push(JSON.parse(lines[i]));
  } catch {
    errors.push(`Line ${i + 1} is not valid JSON`);
  }
}

const inits = events.filter((e) => e.type === 'system' && e.subtype === 'init');
if (inits.length !== 1) errors.push(`Expected exactly 1 system/init event, found ${inits.length}`);

const ALLOW_TOOL = /^mcp__playwright__browser_/;
let apiKeySource = null;
let permissionMode = null;

if (inits.length === 1) {
  const init = inits[0];
  apiKeySource = init.apiKeySource ?? null;
  permissionMode = init.permissionMode ?? null;

  const servers = Array.isArray(init.mcp_servers) ? init.mcp_servers : [];
  const names = servers.map((s) => s.name);
  if (names.length !== 1 || names[0] !== 'playwright') {
    errors.push(`init.mcp_servers must be ["playwright"] only; got ${JSON.stringify(names)}`);
  } else if (servers[0].status !== 'connected') {
    errors.push(`playwright MCP server status is "${servers[0].status}", expected "connected"`);
  }

  const tools = Array.isArray(init.tools) ? init.tools : [];
  if (tools.length === 0) errors.push('init.tools is empty');
  if (!tools.includes('mcp__playwright__browser_navigate')) errors.push('Missing mcp__playwright__browser_navigate');
  if (!tools.includes('mcp__playwright__browser_snapshot')) errors.push('Missing mcp__playwright__browser_snapshot');
  for (const t of tools) {
    if (t === 'ToolSearch' || t.endsWith('browser_install')) {
      errors.push(`Forbidden tool present in init.tools: ${t}`);
    } else if (!ALLOW_TOOL.test(t)) {
      errors.push(`Out-of-allowlist tool in init.tools: ${t}`);
    }
  }
}

const toolCalls = [];
for (const e of events) {
  if (e.type !== 'assistant' || !Array.isArray(e.message?.content)) continue;
  for (const block of e.message.content) {
    if (block.type !== 'tool_use') continue;
    toolCalls.push(block.name);
    if (!ALLOW_TOOL.test(block.name) || block.name.endsWith('browser_install')) {
      errors.push(`Out-of-allowlist tool_use call: ${block.name}`);
    }
    if (block.name === 'mcp__playwright__browser_navigate' || block.name === 'mcp__playwright__browser_tabs') {
      const u = block.input?.url;
      if (typeof u === 'string' && u.length > 0) {
        try {
          const parsed = new URL(u);
          if (parsed.origin !== allowedOrigin) {
            errors.push(`Navigation outside allowed origin (${allowedOrigin}): ${u}`);
          }
        } catch {
          errors.push(`Invalid URL passed to ${block.name}: ${u}`);
        }
      }
    }
  }
}

const results = events.filter((e) => e.type === 'result');
if (results.length === 0) errors.push('Missing terminal result event (truncated log)');

const summary = {
  verdict: errors.length === 0 ? 'PASS' : 'FAIL',
  logPath,
  sha256,
  toolCallCount: toolCalls.length,
  apiKeySource,
  permissionMode,
  errors,
};
console.log(JSON.stringify(summary, null, 2));
process.exit(errors.length === 0 ? 0 : 1);
