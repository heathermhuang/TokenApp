/**
 * isReasoning comes from OpenRouter's own `reasoning` object, not the model name.
 * The name guess ("think", "r1", " o3") flagged 12 of 474 models and none of the 28
 * GPT-6 models. "Reasoning" means the model thinks by DEFAULT: reasoning is mandatory
 * or switched on unless the caller turns it off. A hybrid whose thinking is opt-in
 * (Claude Opus 4.8, DeepSeek V3.2) is not flagged, and a missing object is not a guess.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { writeFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const dir = mkdtempSync(join(tmpdir(), 'reasoning-'));
const out = await build({ entryPoints: ['src/fetchers.ts'], bundle: true, format: 'esm', platform: 'node', write: false, logLevel: 'silent' });
writeFileSync(join(dir, 'fetchers.mjs'), out.outputFiles[0].text);
const { normalizeModel } = await import(pathToFileURL(join(dir, 'fetchers.mjs')).href);

const raw = (id, name, reasoning) => ({
  id, name, created: 1, context_length: 128_000, description: '',
  architecture: { modality: 'text->text' },
  pricing: { prompt: '0.000001', completion: '0.000002' },
  top_provider: { context_length: 128_000, max_completion_tokens: null, is_moderated: false },
  ...(reasoning !== undefined ? { reasoning } : {}),
});
const flag = (id, name, reasoning) => normalizeModel(raw(id, name, reasoning)).isReasoning;

test('mandatory reasoning is flagged, whatever the name says', () => {
  // GPT-6 Astra: no "think"/"o3"/"r1" anywhere in its name.
  assert.equal(flag('openai/gpt-6-astra', 'OpenAI: GPT-6 Astra', { mandatory: true, default_enabled: true }), true);
  // OpenRouter sometimes leaves default_enabled null when reasoning is mandatory.
  assert.equal(flag('z-ai/glm-5.4', 'Z.ai: GLM 5.4', { mandatory: true, default_enabled: null }), true);
});

test('optional reasoning that is on by default is flagged', () => {
  assert.equal(flag('openai/gpt-6-sol', 'OpenAI: GPT-6 Sol', { mandatory: false, default_enabled: true }), true);
});

test('opt-in hybrids are not flagged', () => {
  assert.equal(flag('anthropic/claude-opus-4.8', 'Anthropic: Claude Opus 4.8', { mandatory: false, default_enabled: false }), false);
  // benchmarks.ts VERSION_PIN relies on this one staying false.
  assert.equal(flag('deepseek/deepseek-v3.2', 'DeepSeek: DeepSeek V3.2', { mandatory: false, default_enabled: null }), false);
});

test('the name no longer decides: no reasoning object means not flagged', () => {
  assert.equal(flag('deepseek/deepseek-r1', 'DeepSeek: R1 Thinking Reasoner', undefined), false);
  assert.equal(flag('openai/o3', 'OpenAI: o3', null), false);
});
