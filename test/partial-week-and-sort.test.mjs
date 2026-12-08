/**
 * Two QA findings from 2026-12-08 (docs/reviews/2026-12-08-qa-and-competitive-gaps.md).
 *
 * F4, "Token Usage Over Time": OpenRouter buckets usage by week start and includes
 * the week in progress. Fetched on Dec 8, the Dec 7 bar held one day (15T against
 * 82T the week before) and read as a 90% crash. The chart now drops a bucket whose
 * seven days had not ended when the data was fetched. Anchored on fetchedAt, never
 * the viewer's clock (the readSeries lesson in CLAUDE.md).
 *
 * F5, model table: routers carry a -1 price sentinel and render "Varies". Sorted
 * ascending, they came first, so "cheapest" led with Auto Router. They now sink
 * with the missing prices in both directions. The same sentinel won the green
 * Input/Output highlight on compare pages; it now wins nothing.
 *
 * The table and chart tests evaluate the functions the page actually SHIPS,
 * extracted from the rendered HTML. Uses node:test. Run: npm test
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { writeFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const dir = mkdtempSync(join(tmpdir(), 'partial-week-test-'));
async function load(entry, name) {
  const out = await build({
    entryPoints: [entry],
    bundle: true, format: 'esm', platform: 'node', write: false, logLevel: 'silent',
  });
  const p = join(dir, name);
  writeFileSync(p, out.outputFiles[0].text);
  return import(pathToFileURL(p).href);
}
const { getHtml } = await load('src/template.ts', 'template.mjs');
const { normalizeModel } = await load('src/fetchers.ts', 'fetchers.mjs');
const { getModelCompareHtml } = await load('src/pages.ts', 'pages.mjs');

const html = getHtml({ initialModels: '[]' });
const fn = (name) => html.match(new RegExp(`function ${name}\\([^)]*\\) \\{[\\s\\S]*?\\n\\}`))[0];

const dropPartialWeek = new Function(fn('dropPartialWeek') + '\nreturn dropPartialWeek;')();

const series = (dates, fetchedAt) => ({
  weeks: dates.length, fetchedAt,
  entities: [
    { key: 'others', label: 'Others', latestPct: 60, points: dates.map((date, i) => ({ date, pct: 50 + i * 5, tokens: 100 })) },
    { key: 'a/m', label: 'm', latestPct: 40, points: dates.map((date, i) => ({ date, pct: 50 - i * 5, tokens: 100 })) },
  ],
});

test('a week fetched one day in is dropped, and the legend reads the last full week', () => {
  const s = dropPartialWeek(series(['2026-11-23', '2026-11-30', '2026-12-07'], '2026-12-08T07:00:21.583Z'));
  assert.deepEqual(s.entities[0].points.map((x) => x.date), ['2026-11-23', '2026-11-30']);
  assert.deepEqual(s.entities[1].points.map((x) => x.date), ['2026-11-23', '2026-11-30']);
  assert.equal(s.entities[0].latestPct, 55);
  assert.equal(s.entities[1].latestPct, 45);
});

test('a week whose seven days have ended is kept, even fetched a second later', () => {
  const dates = ['2026-11-30', '2026-12-07'];
  assert.equal(dropPartialWeek(series(dates, '2026-12-14T00:00:00.000Z')).entities[0].points.length, 2);
  assert.equal(dropPartialWeek(series(dates, '2026-12-13T23:59:59.000Z')).entities[0].points.length, 1);
});

test('the viewer clock does not matter: old data stays whole', () => {
  // Fetched after the last week ended; viewed months later it is still complete.
  const s = series(['2026-06-01', '2026-06-08'], '2026-06-15T01:00:00Z');
  assert.equal(dropPartialWeek(s), s);
});

test('a series without fetchedAt is left untouched', () => {
  const s = series(['2026-11-30', '2026-12-07'], undefined);
  assert.equal(dropPartialWeek(s), s);
  assert.deepEqual(dropPartialWeek({ entities: [] }), { entities: [] });
});

test('the chart renders through dropPartialWeek', () => {
  assert.match(html, /windowSlice\(dropPartialWeek\(full\), state\.msWindow\)/);
  assert.match(html, /complete weeks only/);
});

// The table's own filter+sort, run against a state the test controls.
const state = { models: [], search: '', cat: 'all', providers: new Set(), benchFilter: null, benchIndex: {}, sortKey: 'inputPer1M', sortDir: 1 };
const filterModels = new Function('state', fn('filterModels') + '\nreturn filterModels;')(state);

const row = (id, inputPer1M) => ({ id, name: id, provider: 'x', providerId: 'x', inputPer1M });
state.models = [row('router', -1_000_000), row('dear', 15), row('cheap', 0.1), row('unpriced', null), row('mid', 3)];

test('"Varies" (negative sentinel) sinks in both sort directions', () => {
  state.sortDir = 1;
  assert.deepEqual(filterModels().map((m) => m.id), ['cheap', 'mid', 'dear', 'router', 'unpriced']);
  state.sortDir = -1;
  assert.deepEqual(filterModels().map((m) => m.id), ['dear', 'mid', 'cheap', 'router', 'unpriced']);
});

test('a zero price still sorts as the cheapest', () => {
  state.models = [row('a', 1), row('free', 0), row('router', -1)];
  state.sortDir = 1;
  assert.deepEqual(filterModels().map((m) => m.id), ['free', 'a', 'router']);
});

test('on a compare page, "Varies" wins no price row and real prices still do', () => {
  const raw = (id, name, prompt, completion) => ({
    id, name, created: 1_790_000_000, context_length: 128000,
    architecture: { modality: 'text->text', tokenizer: 'X', instruct_type: null },
    pricing: { prompt, completion },
    top_provider: { context_length: 128000, max_completion_tokens: 4096, is_moderated: false },
    per_request_limits: null,
  });
  const router = normalizeModel(raw('acme/router', 'Acme: Router', '-1', '-1'));
  const real = normalizeModel(raw('acme/real', 'Acme: Real', '0.000003', '0.000015'));
  const cheap = normalizeModel(raw('acme/cheap', 'Acme: Cheap', '0.000001', '0.000002'));
  const priceRows = (h) => (h.match(/<tr><td class="stat-k">(Input|Output|Blended) \$\/1M<\/td>.*?<\/tr>/g) ?? []).join('');
  const vs = priceRows(getModelCompareHtml({ a: router, b: real, all: [router, real], benchmarks: null }));
  assert.equal(vs.match(/<td class="stat-k">/g).length, 3);
  assert.doesNotMatch(vs, / win"/);
  const ok = priceRows(getModelCompareHtml({ a: cheap, b: real, all: [cheap, real], benchmarks: null }));
  assert.equal(ok.match(/ win"/g).length, 3);
});
