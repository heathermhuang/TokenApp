/**
 * The model page's cheaper-alternatives panel and its FAQ (`getModelHtml` in
 * src/pages.ts) must not claim a cheaper model is "as good".
 *
 * WHY THIS FILE EXISTS (QA 2026-12-08, second opinion from GPT-6.2 Astra): the
 * panel lists cheaper models whose reported score is >= this model's, which is
 * a fair, checkable filter. But the FAQ, which also ships as FAQPage JSON-LD,
 * asked "Is there a cheaper model as good as X?" and answered "Yes". A point
 * estimate inside the error bars of a saturated benchmark (MiniMax M3 90.9% vs
 * Opus 5.5 90.6% ±1.9 on GPQA) supports neither "as good" nor a statistical
 * tie; equivalence would need a tolerance nobody has justified. So the copy
 * states what was measured, and says what it does not show.
 *
 * It also reported the length of a list already capped at five as the number
 * of such models in the catalogue.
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

const dir = mkdtempSync(join(tmpdir(), 'cheaper-alternatives-test-'));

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
const { getModelHtml } = await load('src/pages.ts', 'pages.mjs');

const raw = (id, name, prompt, completion) => ({
  id, name, created: 1_790_000_000, context_length: 128000,
  architecture: { modality: 'text->text', tokenizer: 'X', instruct_type: null },
  pricing: { prompt, completion },
  top_provider: { context_length: 128000, max_completion_tokens: 4096, is_moderated: false },
  per_request_limits: null,
});

const score = (value, stderr) => ({
  benchmark: 'GPQA Diamond', benchmarkId: 'gpqa_diamond', score: value, stderr,
  isSelfReported: false, variant: null, recordedAt: '2026-11-01',
  source: 'Epoch AI', sourceUrl: 'https://epoch.ai/benchmarks',
});

// The reference: dear, 90.6% ±1.9. Seven cheaper models at 90.9% ±2.0 (more
// than the five-row cap), and one cheaper model that scores lower (excluded).
const ref = normalizeModel(raw('acme/ref', 'Acme: Ref', '0.000004', '0.00002'));
const cheap = Array.from({ length: 7 }, (_, i) =>
  normalizeModel(raw(`acme/cheap-${i}`, `Acme: Cheap ${i}`, String(0.0000001 * (i + 1)), String(0.0000004 * (i + 1)))));
const weaker = normalizeModel(raw('acme/weaker', 'Acme: Weaker', '0.0000001', '0.0000001'));

const benchmarks = {
  models: [
    { modelId: ref.id, epochModel: 'Ref', versions: [], scores: [score(0.906, 0.019)] },
    ...cheap.map((m, i) => ({ modelId: m.id, epochModel: `Cheap ${i}`, versions: [], scores: [score(0.909, 0.02)] })),
    { modelId: weaker.id, epochModel: 'Weaker', versions: [], scores: [score(0.5, 0.02)] },
  ],
  benchmarks: [{ id: 'gpqa_diamond', label: 'GPQA Diamond', blurb: 'x' }],
  unmapped: [], ambiguous: [],
  attribution: { text: 'Epoch AI', url: 'https://epoch.ai/benchmarks', license: 'CC BY 4.0', licenseUrl: 'https://creativecommons.org/licenses/by/4.0/' },
  fetchedAt: '2026-12-08T00:00:00Z',
};

const html = getModelHtml({ model: ref, all: [ref, ...cheap, weaker], benchmarks, subscriptions: [], endpoints: null });

test('nothing on the page calls a cheaper model "as good" or "at least as well"', () => {
  assert.doesNotMatch(html, /as good as/i);
  assert.doesNotMatch(html, /at least as (well|high)/i);
});

test('the panel still lists the cheaper same-or-higher scorers, capped at five rows', () => {
  assert.match(html, /same or higher GPQA Diamond score/);
  const rows = html.match(/href="\/compare\/[^"]*-vs-cheap-\d"/g) ?? [];
  assert.equal(rows.length, 5);
  assert.doesNotMatch(html, /-vs-weaker"/, 'a lower score is not an alternative');
});

test('the FAQ counts every qualifying model, not the five shown', () => {
  assert.match(html, /7 models in our catalogue cost less/);
});

test('the FAQ says what a same-or-higher score does not show', () => {
  assert.match(html, /not evidence that it performs as well/);
});
