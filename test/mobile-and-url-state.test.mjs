/**
 * Two QA findings from 2026-12-08 (docs/reviews/2026-12-08-qa-and-competitive-gaps.md).
 *
 * F9: search, filters and sort were not in the URL, so "cheapest vision models"
 * could not be shared or bookmarked, and `/?q=claude` was ignored. Search also had
 * no normalization: `gpt6` found nothing while `gpt-6` found 28.
 *
 * F7: at 390px the visible columns were Model, Released and Context, with every
 * price off-screen. On mobile, Released and Context now step aside.
 *
 * Every assertion runs the code the page actually SHIPS, cut from the rendered HTML.
 * Uses node:test. Run: npm test
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { writeFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const dir = mkdtempSync(join(tmpdir(), 'url-state-test-'));
const out = await build({
  entryPoints: ['src/template.ts'],
  bundle: true, format: 'esm', platform: 'node', write: false, logLevel: 'silent',
});
const p = join(dir, 'template.mjs');
writeFileSync(p, out.outputFiles[0].text);
const { getHtml } = await import(pathToFileURL(p).href);
const html = getHtml({ initialModels: '[]' });

// The whole search + URL block, as shipped.
const start = html.indexOf('function searchKey(');
const end = html.indexOf('// ── Filter & Sort', start);
assert.ok(start > 0 && end > start, 'search/URL block not found');
const block = html.slice(start, end);

const fresh = () => ({ search: '', cat: 'all', providers: new Set(), benchFilter: null, sortKey: 'createdAt', sortDir: -1, models: [] });
function load(state, href = 'https://token.app/') {
  const url = new URL(href);
  const location = { get pathname() { return url.pathname; }, get search() { return url.search; }, get hash() { return url.hash; } };
  const history = { replaceState: (_s, _t, next) => { const n = new URL(next, url); url.pathname = n.pathname; url.search = n.search; url.hash = n.hash; } };
  const els = { search: { value: '' } };
  const document = { getElementById: (id) => els[id], querySelectorAll: () => [] };
  const api = new Function('state', 'location', 'history', 'document', 'paintSortHeaders',
    block + '\nreturn { searchKey, matchesSearch, parseTableQuery, tableQuery, syncTableUrl, applyTableQuery };',
  )(state, location, history, document, () => {});
  return { ...api, url, els };
}

test('search ignores hyphens, spaces and underscores', () => {
  const { matchesSearch } = load(fresh());
  assert.equal(matchesSearch('gpt6', ['OpenAI: GPT-6 Luna']), true);
  assert.equal(matchesSearch('gpt 6', ['openai/gpt-6-luna']), true);
  assert.equal(matchesSearch('claude opus', ['Anthropic: Claude Opus 5.5']), true);
  assert.equal(matchesSearch('gpt7', ['OpenAI: GPT-6 Luna']), false);
  assert.equal(matchesSearch('  ', ['anything']), true, 'a blank query matches everything');
});

test('the URL round-trips every table filter', () => {
  const s = fresh();
  Object.assign(s, { search: 'claude', cat: 'vision', providers: new Set(['openai', 'anthropic']), benchFilter: 'gpqa_diamond', sortKey: 'blendedPer1M', sortDir: 1 });
  const { tableQuery, parseTableQuery } = load(s);
  const q = tableQuery('');
  assert.equal(q, '?q=claude&cat=vision&provider=anthropic,openai&bench=gpqa_diamond&sort=blended&dir=asc');
  assert.deepEqual(parseTableQuery(q), {
    search: 'claude', cat: 'vision', providers: ['anthropic', 'openai'], benchFilter: 'gpqa_diamond', sortKey: 'blendedPer1M', sortDir: 1,
  });
});

test('defaults stay out of the URL, and other params are kept', () => {
  const { tableQuery } = load(fresh());
  assert.equal(tableQuery(''), '');
  assert.equal(tableQuery('?b=123&q=old&sort=input'), '?b=123');
});

test('junk in the URL is ignored, never applied', () => {
  const { parseTableQuery } = load(fresh());
  assert.deepEqual(parseTableQuery('?cat=evil&sort=constructor&bench=<x>&provider=<b>,ok&q=%20'), { providers: ['ok'] });
  assert.deepEqual(parseTableQuery('?sort=__proto__'), {});
});

test('applying the URL sets state and the search box; unknown providers are dropped', () => {
  const s = fresh();
  s.models = [{ providerId: 'openai' }, { providerId: 'anthropic' }];
  const { applyTableQuery, els } = load(s, 'https://token.app/?q=gpt6&cat=reasoning&provider=openai,nope&sort=input&dir=desc#rankings');
  applyTableQuery();
  assert.equal(s.search, 'gpt6');
  assert.equal(els.search.value, 'gpt6');
  assert.equal(s.cat, 'reasoning');
  assert.deepEqual([...s.providers], ['openai']);
  assert.equal(s.sortKey, 'inputPer1M');
  assert.equal(s.sortDir, -1);
});

test('a render before the URL is read never overwrites it; after, it writes and keeps the hash', () => {
  const s = fresh();
  const env = load(s, 'https://token.app/?q=claude#rankings');
  env.syncTableUrl();
  assert.equal(env.url.search, '?q=claude', 'not read yet: left alone');
  env.applyTableQuery();
  s.sortKey = 'outputPer1M'; s.sortDir = 1;
  env.syncTableUrl();
  assert.equal(env.url.search, '?q=claude&sort=output&dir=asc');
  assert.equal(env.url.hash, '#rankings');
});

test('the page wires it: renderTable syncs, init applies, all three tables use matchesSearch', () => {
  assert.match(html, /function renderTable\(\) \{\n  syncTableUrl\(\);/);
  assert.equal((html.match(/applyTableQuery\(\);/g) ?? []).length, 2, 'both init paths');
  assert.equal((html.match(/matchesSearch\(q, \[/g) ?? []).length, 3);
  assert.doesNotMatch(html, /\.name\.toLowerCase\(\)\.includes\(q\)/);
});

test('on mobile, Released and Context step aside and the meta line shows', () => {
  const mobile = html.slice(html.indexOf('@media (max-width: 768px) {\n      /* Hero */'));
  assert.match(mobile, /#api-section tbody td:nth-child\(2\), #api-section tbody td:nth-child\(3\) \{ display: none; \}/);
  assert.match(mobile, /#api-section \.mobile-meta \{ display: flex;/);
  // Columns 2 and 3 must still be Released and Context, or the rule hides prices.
  assert.match(html, /<th scope="col" data-sort="name"[^\n]*\n\s*<th scope="col" data-sort="createdAt"[^\n]*\n\s*<th scope="col" data-sort="contextWindow"/);
  assert.match(html, /<\/td>\n      <td class="released">[^\n]*\n      <td class="ctx num">/);
});

// Codex on #97: with SSR models but no SSR benchmarks, renderBenchChips ran before
// the fetch, found no coverage anywhere, and cleared a valid `bench=` from the URL.
const fnSrc = (name) => html.match(new RegExp(`function ${name}\\([^)]*\\) \\{[\\s\\S]*?\\n\\}`))[0];
function benchEnv(state, fetchResult) {
  const calls = { primary: [], table: 0 };
  const els = { 'bench-filters': { style: {} }, 'bench-select': { innerHTML: '' }, 'pareto-section': { style: {} } };
  const deps = {
    document: { getElementById: (id) => els[id] },
    availableBenchmarks: () => (state.benchmarks ? [{ b: { id: 'gpqa_diamond', label: 'GPQA', blurb: 'x' }, n: 139 }] : []),
    setBenchPrimary: (id) => calls.primary.push(id),
    escape: (x) => String(x),
    indexBenchmarks: (d) => { state.benchmarks = d; },
    renderTable: () => { calls.table++; }, renderPareto: () => {}, renderSuperlatives: () => {},
    fetch: async () => { if (!fetchResult) throw new Error('offline'); return { json: async () => fetchResult }; },
  };
  const api = new Function('state', ...Object.keys(deps),
    fnSrc('renderBenchChips') + '\nasync ' + fnSrc('loadBenchmarks') + '\nreturn { renderBenchChips, loadBenchmarks };',
  )(state, ...Object.values(deps));
  return { ...api, calls };
}

test('a bench filter from the URL survives until the benchmark data arrives, then is validated', async () => {
  const s = { benchmarks: null, benchFilter: 'gpqa_diamond' };
  const env = benchEnv(s, { models: [] });
  env.renderBenchChips();                       // init, before the fetch
  assert.equal(s.benchFilter, 'gpqa_diamond');
  await env.loadBenchmarks();
  assert.equal(s.benchFilter, 'gpqa_diamond');
  assert.deepEqual(env.calls.primary, ['gpqa_diamond']);
});

test('once the data is in, a benchmark without coverage is dropped', async () => {
  const s = { benchmarks: null, benchFilter: 'made_up' };
  const env = benchEnv(s, { models: [] });
  await env.loadBenchmarks();
  assert.equal(s.benchFilter, null);
});

test('if the benchmark fetch fails, the filter is dropped rather than leaving an empty table', async () => {
  const s = { benchmarks: null, benchFilter: 'gpqa_diamond' };
  const env = benchEnv(s, null);
  await env.loadBenchmarks();
  assert.equal(s.benchFilter, null);
  assert.equal(env.calls.table, 1, 'the table re-renders without the filter');
});
