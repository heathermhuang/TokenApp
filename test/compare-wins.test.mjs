/**
 * The model compare page (/compare/a-vs-b, `getModelCompareHtml` in src/pages.ts)
 * must not call a benchmark gap a "win" unless it clears the same significance
 * gate as the homepage leader strip (`leadingBenchmark()` in src/template.ts).
 *
 * WHY THIS FILE EXISTS — found 2026-12-02 while specifying the Terminal-Bench
 * pilot: the page counted any `>` as a win. A 62.4% vs 62.3% difference fed the
 * "X leads on N of M shared benchmarks" lede, the green highlight, the "Choose X
 * if…" reasons, and the "Which is better?" FAQ, which also ships as FAQPage
 * JSON-LD. Same class as the GPQA #1 coin-flip the 2σ gate was built for.
 *
 * The fixtures are chosen to kill the specific wrong gates:
 *   - gap 0.09, stderrs 0.03 / 0.04 → combined 0.05 → 1.8σ: NO win. A 1σ gate,
 *     or one dividing by a single model's stderr (0.09 / 0.04 = 2.25σ), would
 *     award it.
 *   - gap 0.11 on the same errors → 2.2σ: a win.
 *   - a missing stderr on either side is unknown uncertainty, so never a win,
 *     however large the gap.
 *
 * Uses node:test — built in, no new dependency. Run: npm test
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { writeFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const dir = mkdtempSync(join(tmpdir(), 'compare-wins-test-'));

async function load(entry, name) {
  const out = await build({
    entryPoints: [entry],
    bundle: true, format: 'esm', platform: 'node', write: false, logLevel: 'silent',
  });
  const p = join(dir, name);
  writeFileSync(p, out.outputFiles[0].text);
  return import(pathToFileURL(p).href);
}

const { normalizeModel } = await load('src/fetchers.ts', 'fetchers.mjs');
const { getModelCompareHtml } = await load('src/pages.ts', 'pages.mjs');

// Identical prices and context so no non-benchmark row or verdict can differ.
const raw = (id, name) => ({
  id, name, created: 1_790_000_000, context_length: 128000,
  architecture: { modality: 'text->text', tokenizer: 'X', instruct_type: null },
  pricing: { prompt: '0.000001', completion: '0.000002' },
  top_provider: { context_length: 128000, max_completion_tokens: 4096, is_moderated: false },
  per_request_limits: null,
});

const A = normalizeModel(raw('acme/alpha', 'Acme: Alpha'));
const B = normalizeModel(raw('acme/beta', 'Acme: Beta'));

const score = (benchmarkId, label, value, stderr) => ({
  benchmark: label, benchmarkId, score: value, stderr,
  isSelfReported: false, variant: null, recordedAt: '2026-11-01',
  source: 'Epoch AI', sourceUrl: 'https://epoch.ai/benchmarks',
});

/** One benchmark ("GPQA Diamond"), A and B scored with the given errors. */
function page(as, ae, bs, be) {
  const benchmarks = {
    models: [
      { modelId: A.id, epochModel: 'Alpha', versions: [], scores: [score('gpqa_diamond', 'GPQA Diamond', as, ae)] },
      { modelId: B.id, epochModel: 'Beta', versions: [], scores: [score('gpqa_diamond', 'GPQA Diamond', bs, be)] },
    ],
    benchmarks: [{ id: 'gpqa_diamond', label: 'GPQA Diamond', blurb: 'x' }],
    unmapped: [], ambiguous: [],
    attribution: { text: 'Epoch AI', url: 'https://epoch.ai/benchmarks', license: 'CC BY 4.0', licenseUrl: 'https://creativecommons.org/licenses/by/4.0/' },
    fetchedAt: '2026-12-02T00:00:00Z',
  };
  return getModelCompareHtml({ a: A, b: B, all: [A, B], benchmarks });
}

/** The two score cells of the GPQA row, as { a, b } booleans: highlighted as a win? */
function rowWins(html) {
  const m = html.match(/<td class="stat-k">GPQA Diamond<\/td>\s*<td class="([^"]*)">[^<]*<\/td>\s*<td class="([^"]*)">/);
  assert.ok(m, 'GPQA row not found on the compare page');
  return { a: /\bwin\b/.test(m[1]), b: /\bwin\b/.test(m[2]) };
}

const lede = (html) => html.match(/<p class="lede">([^<]*)<\/p>/)[1];

test('a gap inside the error bars is not a win anywhere on the page (1.8σ)', () => {
  const html = page(0.69, 0.03, 0.60, 0.04);
  assert.deepEqual(rowWins(html), { a: false, b: false });
  assert.doesNotMatch(lede(html), /leads on/);
  assert.doesNotMatch(html, /Higher GPQA Diamond/);
  // The FAQ (and its JSON-LD copy) must not count it for either side.
  assert.doesNotMatch(html, /Alpha leads on 1/);
});

test('a near-identical score is not a win (62.4 vs 62.3)', () => {
  const html = page(0.624, 0.02, 0.623, 0.02);
  assert.deepEqual(rowWins(html), { a: false, b: false });
  assert.doesNotMatch(lede(html), /leads on/);
});

test('a gap that clears 2σ on the combined error IS a win (2.2σ)', () => {
  const html = page(0.71, 0.03, 0.60, 0.04);
  assert.deepEqual(rowWins(html), { a: true, b: false });
  assert.match(lede(html), /Alpha leads on 1 of 1 shared benchmarks/);
  assert.match(html, /Higher GPQA Diamond \(71\.0% vs 60\.0%\)/);
});

test('the win goes to whichever side is higher', () => {
  const html = page(0.40, 0.02, 0.80, 0.02);
  assert.deepEqual(rowWins(html), { a: false, b: true });
  assert.match(lede(html), /Beta leads on 1 of 1 shared benchmarks/);
});

test('a missing stderr on either side is never a win, however large the gap', () => {
  for (const [ae, be] of [[null, 0.02], [0.02, null], [null, null], [0, 0.02]]) {
    const html = page(0.95, ae, 0.20, be);
    assert.deepEqual(rowWins(html), { a: false, b: false }, `stderrs ${ae} / ${be}`);
    assert.doesNotMatch(lede(html), /leads on/, `stderrs ${ae} / ${be}`);
  }
});

test('the benchmark row is still shown when there is no winner', () => {
  const html = page(0.624, 0.02, 0.623, 0.02);
  assert.match(html, /<td class="num">62\.4%<\/td>/);
  assert.match(html, /<td class="num">62\.3%<\/td>/);
});
