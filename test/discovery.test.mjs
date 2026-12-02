/**
 * Agent discovery (src/discovery.ts, wired in src/index.ts): the homepage Link
 * header, the RFC 9727 API catalog, the OpenAPI spec, and robots.txt Content
 * Signals. Bundled with esbuild and driven through app.fetch. No network.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { readFileSync, writeFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const dir = mkdtempSync(join(tmpdir(), 'discovery-'));
const out = await build({
  entryPoints: ['src/index.ts'],
  bundle: true, format: 'esm', platform: 'node', write: false, logLevel: 'silent',
  external: ['cloudflare:*'],
});
const p = join(dir, 'index.mjs');
writeFileSync(p, out.outputFiles[0].text);
const warn = console.warn; console.warn = () => {};
const { default: worker } = await import(pathToFileURL(p).href);
console.warn = warn;

const stmt = { bind: () => stmt, all: async () => ({ results: [] }), first: async () => null, run: async () => ({}), raw: async () => [] };
const env = {
  TOKEN_APP_KV: { get: async (k) => (k === 'models:all' ? '[]' : null), put: async () => {} },
  RANKINGS_DB: { prepare: () => stmt },
};
const call = (path, init) =>
  worker.fetch(new Request(`https://token.app${path}`, init), env, { waitUntil() {}, passThroughOnException() {} });

// Parse an RFC 8288 Link header into { rel: target } (one target per rel here).
function links(header) {
  const map = {};
  for (const m of (header || '').matchAll(/<([^>]*)>\s*;([^,]*)/g)) {
    const rel = m[2].match(/rel="([^"]+)"/)?.[1];
    if (rel) map[rel] = m[1];
  }
  return map;
}

test('the homepage Link header points agents at the catalog, spec and docs', async () => {
  const res = await call('/');
  assert.equal(res.status, 200);
  const l = links(res.headers.get('link'));
  assert.equal(l['api-catalog'], '/.well-known/api-catalog');
  assert.equal(l['service-desc'], '/openapi.json');
  assert.match(l['service-doc'], /^https:\/\/github\.com\/.+#api$/);
  assert.equal(l.sitemap, '/sitemap.xml', 'the existing sitemap link must survive');
});

test('/.well-known/api-catalog is an RFC 9727 linkset, and HEAD advertises it', async () => {
  const res = await call('/.well-known/api-catalog');
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-type'), /^application\/linkset\+json/);
  assert.equal(res.headers.get('access-control-allow-origin'), '*');
  const body = await res.json();
  assert.ok(Array.isArray(body.linkset) && body.linkset.length > 0);
  for (const entry of body.linkset) {
    assert.match(entry.anchor, /^https:\/\/token\.app\//);
    assert.ok(entry['service-desc']?.[0]?.href, 'each entry names its spec');
  }

  const head = await call('/.well-known/api-catalog', { method: 'HEAD' });
  assert.equal(head.status, 200);
  assert.equal(links(head.headers.get('link'))['api-catalog'], '/.well-known/api-catalog');
});

test('the catalog\'s service-desc resolves to the OpenAPI spec this worker serves', async () => {
  const catalog = await (await call('/.well-known/api-catalog')).json();
  const href = new URL(catalog.linkset[0]['service-desc'][0].href);
  assert.equal(href.origin, 'https://token.app');
  const res = await call(href.pathname);
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('access-control-allow-origin'), '*');
  const spec = await res.json();
  assert.match(spec.openapi, /^3\.1\./);
});

test('OpenAPI paths match the public GET /api routes exactly', async () => {
  // Derived from the source, not a hand-kept list: a new route without a spec
  // entry (or a spec entry for a removed route) fails here.
  const src = readFileSync('src/index.ts', 'utf8');
  const routes = new Set(
    [...src.matchAll(/app\.get\(\s*'(\/api\/[^']+)'/g)].map((m) => m[1])
  );
  assert.ok(routes.size >= 9, `expected the public API routes, found ${[...routes]}`);
  assert.ok(!src.match(/app\.get\(\s*'\/api\/refresh'/), '/api/refresh is POST-only and admin');

  const spec = await (await call('/openapi.json')).json();
  assert.deepEqual(new Set(Object.keys(spec.paths)), routes);
  for (const [path, ops] of Object.entries(spec.paths)) {
    assert.deepEqual(Object.keys(ops), ['get'], `${path} documents only GET`);
  }
});

test('robots.txt declares Content Signals inside the wildcard group', async () => {
  const txt = await (await call('/robots.txt')).text();
  const group = txt.split(/\n\s*\n/).find((g) => /^User-agent: \*$/m.test(g));
  assert.ok(group, 'User-agent: * group not found');
  assert.match(group, /^Content-Signal: search=yes, ai-input=yes, ai-train=yes$/m);
});
