/**
 * Two QA findings from 2026-12-08 (docs/reviews/2026-12-08-qa-and-competitive-gaps.md).
 *
 * F3, rankings: the LLM leaderboard, the market-share legend and the task-spend list
 * printed raw OpenRouter keys ("claude-opus-5.5", "deepseek-v4.1-flash") and none of
 * the rows linked to a model page. They now resolve the key to a catalogue model by
 * the id, or by OpenRouter's own canonical_slug (the task list's dated permaslug), and
 * NEVER by name similarity: `anthropic/claude-4.7-opus` must not be bridged to
 * `anthropic/claude-opus-4.7` by guesswork (the MODEL_MAP rule in CLAUDE.md).
 *
 * F2, model page: "Subscriptions that include X" printed "from —/mo" for a plan with
 * no published monthly price (Claude Code is bundled into Claude's plans).
 *
 * The rankings assertions evaluate the functions the page actually SHIPS, extracted
 * from the rendered HTML, so they also catch an escape eaten by the template literal.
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

const dir = mkdtempSync(join(tmpdir(), 'rank-names-test-'));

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
const { getModelHtml } = await load('src/pages.ts', 'pages.mjs');

const html = getHtml({ initialModels: '[]' });
const fn = (name) => html.match(new RegExp(`function ${name}\\([^)]*\\) \\{[\\s\\S]*?\\n\\}`))[0];

// The shipped resolver, run against a `state` the test controls.
const state = { models: [] };
const { rankedModel, rankedName } = new Function('state',
  'var rankIndex = null, rankIndexFor = null;\n' +
  fn('escape') + '\n' + fn('rankedModel') + '\n' + fn('rankedName') +
  '\nreturn { rankedModel: rankedModel, rankedName: rankedName };')(state);

const model = (id, name, canonicalSlug) => ({ id, slug: id.split('/').slice(1).join('/'), name, canonicalSlug });

state.models = [
  model('anthropic/claude-opus-5.5', 'Anthropic: Claude Opus 5.5', 'anthropic/claude-opus-5.5-20260921'),
  // A variant shares its base model's canonical slug; it must not win the lookup.
  model('anthropic/claude-opus-5.5:batch', 'Anthropic: Claude Opus 5.5 (batch)', 'anthropic/claude-opus-5.5-20260921'),
  // The catalogue id differs from OpenRouter's historical permaslug spelling.
  model('anthropic/claude-opus-4.7', 'Anthropic: Claude Opus 4.7', 'anthropic/claude-4.7-opus-20260416'),
  // Two base models declaring the same canonical slug: ambiguous, resolves to nothing.
  model('acme/twin-a', 'Acme: Twin A', 'acme/twin-20261101'),
  model('acme/twin-b', 'Acme: Twin B', 'acme/twin-20261101'),
  // KV written before canonicalSlug existed.
  model('deepseek/deepseek-v4.1-flash', 'DeepSeek: DeepSeek V4.1 Flash', undefined),
];

test('a leaderboard key (the model id) resolves to the catalogue name and links its page', () => {
  assert.equal(rankedName('anthropic/claude-opus-5.5', 'claude-opus-5.5'),
    '<a href="/model/claude-opus-5.5" class="lb-model-link">Claude Opus 5.5</a>');
  assert.equal(rankedModel('deepseek/deepseek-v4.1-flash').id, 'deepseek/deepseek-v4.1-flash');
});

test('a dated permaslug resolves through canonicalSlug to the BASE model, not a variant', () => {
  assert.equal(rankedModel('anthropic/claude-opus-5.5-20260921').id, 'anthropic/claude-opus-5.5');
  assert.equal(rankedModel('anthropic/claude-4.7-opus-20260416').id, 'anthropic/claude-opus-4.7');
});

test('no near-miss bridging: an undated permaslug that is not an id stays unresolved', () => {
  assert.equal(rankedModel('anthropic/claude-4.7-opus'), null);
  assert.equal(rankedModel('anthropic/claude-opus-5.5-20991231'), null, 'a different date is a different permaslug');
});

test('a canonical slug two base models share resolves to nothing', () => {
  assert.equal(rankedModel('acme/twin-20261101'), null);
});

test('an unresolved key keeps its raw label, escaped and unlinked', () => {
  assert.equal(rankedName('openai/whisper-1', 'whisper-<1>'), 'whisper-&lt;1&gt;');
  assert.equal(rankedModel('constructor'), null, 'must not reach Object.prototype');
  assert.equal(rankedModel('__proto__'), null);
  assert.equal(rankedModel(''), null);
});

test('the index follows state.models when the catalogue is replaced', () => {
  const before = state.models;
  state.models = [model('acme/new', 'Acme: New', 'acme/new-20261201')];
  try {
    assert.equal(rankedModel('acme/new-20261201').id, 'acme/new');
    assert.equal(rankedModel('anthropic/claude-opus-5.5'), null);
  } finally {
    state.models = before;
  }
});

test('all three rankings surfaces go through the resolver', () => {
  assert.match(html, /'<div class="lb-name">' \+ rankedName\(slug, modelName\)/, 'LLM leaderboard');
  assert.match(html, /'<div class="lb-name">' \+ rankedName\(m\.slug, m\.label\)/, 'task-spend list');
  assert.match(html, /escape\(legendName\(e\)\) \+ ' <b>'/, 'market-share legend');
  assert.doesNotMatch(html, /'<div class="lb-name">' \+ escape\((modelName|m\.label)\)/);
});

test('normalizeModel carries OpenRouter canonical_slug', () => {
  const m = normalizeModel({
    id: 'anthropic/claude-opus-5.5', canonical_slug: 'anthropic/claude-opus-5.5-20260921',
    name: 'Anthropic: Claude Opus 5.5', created: 1_790_000_000, context_length: 1000000,
    architecture: { modality: 'text->text', tokenizer: 'Claude', instruct_type: null },
    pricing: { prompt: '0.000004', completion: '0.00002' },
    top_provider: { context_length: 1000000, max_completion_tokens: 64000, is_moderated: false },
    per_request_limits: null,
  });
  assert.equal(m.canonicalSlug, 'anthropic/claude-opus-5.5-20260921');
});

test('the model page never prints "—/mo" for a plan with no published monthly price', () => {
  const m = normalizeModel({
    id: 'acme/m', name: 'Acme: M', created: 1_790_000_000, context_length: 128000,
    architecture: { modality: 'text->text', tokenizer: 'X', instruct_type: null },
    pricing: { prompt: '0.000001', completion: '0.000002' },
    top_provider: { context_length: 128000, max_completion_tokens: 4096, is_moderated: false },
    per_request_limits: null,
  });
  const tier = (monthlyPrice) => ({ name: 't', monthlyPrice, annualMonthlyPrice: null, annualBilling: 'unpublished', perSeat: false, features: [], highlight: false });
  const sub = (id, name, tiers) => ({ id, name, provider: 'Acme', providerId: 'acme', description: '', tiers, url: 'https://example.com/' + id, category: 'coding', underlyingModels: ['acme/m'] });
  const page = getModelHtml({
    model: m, all: [m], benchmarks: null, endpoints: null,
    subscriptions: [
      sub('bundled', 'Bundled Tool', [tier(null)]),
      sub('paid', 'Paid Chat', [tier(0), tier(20), tier(100)]),
    ],
  });
  assert.doesNotMatch(page, /—\/mo/);
  assert.match(page, /Bundled Tool <span class="muted">· no standalone price<\/span>/);
  assert.match(page, /Paid Chat <span class="muted">· from \$20\/mo<\/span>/);
});
