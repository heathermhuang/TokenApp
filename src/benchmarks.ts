/**
 * Benchmark ingestion — Epoch AI "AI Benchmarking Hub".
 *
 * WHY EPOCH AND NOT THE OBVIOUS ALTERNATIVES (2026-08-05 sourcing review):
 *  • llm-stats.com — their live data is a COMMERCIAL product (Data API + MCP) and
 *    `/api/` is robots.txt-Disallow. Their open mirror IS CC BY 4.0, but it is
 *    dead: AchilleasDrakou/LLMStats last touched models/ on 2025-02-02 (newest
 *    OpenAI = o3), and the 359-star predecessor is explicitly DEPRECATED. Useful
 *    as a schema blueprint (this file's score shape is modelled on it), useless
 *    as a feed.
 *  • Vendor model cards — the primary source everyone aggregates, but vendors
 *    publish benchmarks as CHART IMAGES. Anthropic's Claude Opus 5 announcement
 *    states "more than doubles Opus 4.8" with no transcribable number, and the
 *    docs model table carries zero benchmark scores. Not machine-extractable.
 *  • Third-party SEO aggregators — contradict each other outright (same page set
 *    claimed both "96% SWE-bench" and "seven in ten" for one model). Unusable.
 *
 * Epoch RUNS its own evals rather than reprinting vendor claims, publishes a live
 * CSV, and licenses it CC BY. That is independently-run + machine-readable +
 * legally reusable, which none of the above manage together.
 *
 * Licence: CC BY. Attribution is REQUIRED and is rendered in the UI — see
 * ATTRIBUTION below. Do not remove it.
 * Note: some rows in Epoch's wider hub derive from Aider Polyglot / Terminal-Bench
 * (Apache-2.0). We surface only Epoch-run tasks (SURFACED below) to keep the
 * licence story single-sourced.
 */

import type { BenchmarkScore, BenchmarksPayload, Env, ModelBenchmarks } from './types';
import { KV_KEYS } from './types';

const EPOCH_CSV = 'https://epoch.ai/data/benchmarks.csv';

const ATTRIBUTION = {
  text: "Epoch AI, 'AI Benchmarking Hub'",
  url: 'https://epoch.ai/benchmarks',
  license: 'CC BY 4.0',
  licenseUrl: 'https://creativecommons.org/licenses/by/4.0/',
};

/**
 * The benchmarks we surface, in display order. Epoch publishes more, but these
 * are the ones with (a) meaningful coverage across the frontier and (b) a story
 * a pricing site can actually tell. `primary: true` marks the one used for the
 * headline quality column and the price/quality frontier — GPQA Diamond has the
 * broadest coverage in the feed by a wide margin (201 rows vs 33 for SWE-Bench).
 */
const SURFACED: { epochTask: string; id: string; label: string; blurb: string; primary?: boolean }[] = [
  { epochTask: 'GPQA diamond', id: 'gpqa_diamond', label: 'GPQA Diamond', blurb: 'Graduate-level science reasoning', primary: true },
  { epochTask: 'SWE-Bench verified', id: 'swe_bench_verified', label: 'SWE-bench Verified', blurb: 'Real GitHub issue resolution' },
  { epochTask: 'FrontierMath-Tiers-1-3-v2-Private', id: 'frontiermath_t13', label: 'FrontierMath T1–3', blurb: 'Research-level mathematics' },
  { epochTask: 'FrontierMath-Tier-4-v2-Private', id: 'frontiermath_t4', label: 'FrontierMath T4', blurb: 'Hardest research mathematics' },
  { epochTask: 'SimpleQA Verified', id: 'simpleqa_verified', label: 'SimpleQA Verified', blurb: 'Factual accuracy / hallucination' },
  { epochTask: 'OTIS Mock AIME 2024-2025', id: 'otis_mock_aime', label: 'OTIS Mock AIME', blurb: 'Competition mathematics' },
];

export const PRIMARY_BENCHMARK_ID = SURFACED.find((b) => b.primary)!.id;

/**
 * How many standard errors of the DIFFERENCE a benchmark gap must clear before
 * any page calls it a win. One value for the homepage leader strip
 * (`leadingBenchmark()` in template.ts) and the compare page (`benchWinner()` in
 * pages.ts), so the two can never disagree about whether a gap is real. Why 2,
 * not 1: see the comment above its use in template.ts.
 */
export const BENCH_LEAD_SIGMA = 2;

/**
 * Epoch display name → OpenRouter model id.
 *
 * EXPLICIT ONLY, deliberately. Fuzzy name matching is what burned a whole phase
 * in the July drift pass, and the failure mode here is worse than a miss: Epoch
 * lists "Muse Spark" (2026-04-08) while our catalogue carries "muse-spark-1.1" —
 * a DIFFERENT model. A fuzzy matcher would happily staple one's benchmarks onto
 * the other. Anything not in this table lands in `unmapped` and shows up in the
 * API response so it can be added in a data-only PR.
 */
const MODEL_MAP: Record<string, string> = {
  // Anthropic
  'Claude Opus 5': 'anthropic/claude-opus-5',
  'Claude Sonnet 5': 'anthropic/claude-sonnet-5',
  'Claude Fable 5': 'anthropic/claude-fable-5',
  'Claude Opus 4.8': 'anthropic/claude-opus-4.8',
  'Claude Opus 4.7': 'anthropic/claude-opus-4.7',
  'Claude Opus 4.6': 'anthropic/claude-opus-4.6',
  'Claude Opus 4.5': 'anthropic/claude-opus-4.5',
  'Claude Opus 4.1': 'anthropic/claude-opus-4.1',
  'Claude Opus 4': 'anthropic/claude-opus-4',
  'Claude Sonnet 4.6': 'anthropic/claude-sonnet-4.6',
  'Claude Sonnet 4.5': 'anthropic/claude-sonnet-4.5',
  'Claude Sonnet 4': 'anthropic/claude-sonnet-4',
  'Claude Haiku 4.5': 'anthropic/claude-haiku-4.5',
  'Claude 3 Haiku': 'anthropic/claude-3-haiku',
  // OpenAI
  'GPT-5.6 Sol': 'openai/gpt-5.6-sol',
  'GPT-5.6 Terra': 'openai/gpt-5.6-terra',
  'GPT-5.6 Luna': 'openai/gpt-5.6-luna',
  'GPT-5.5': 'openai/gpt-5.5',
  'GPT-5.5 Pro': 'openai/gpt-5.5-pro',
  'GPT-5.4': 'openai/gpt-5.4',
  'GPT-5.4 Pro': 'openai/gpt-5.4-pro',
  'GPT-5.4 Mini': 'openai/gpt-5.4-mini',
  'GPT-5.4 Nano': 'openai/gpt-5.4-nano',
  'GPT-5.3 Codex': 'openai/gpt-5.3-codex',
  'GPT-5.2': 'openai/gpt-5.2',
  'GPT-5.2 Pro': 'openai/gpt-5.2-pro',
  'GPT-5.1': 'openai/gpt-5.1',
  'GPT-5': 'openai/gpt-5',
  'GPT-5 Pro': 'openai/gpt-5-pro',
  'GPT-5 mini': 'openai/gpt-5-mini',
  'GPT-5 nano': 'openai/gpt-5-nano',
  'GPT-4 Turbo (Apr 2024)': 'openai/gpt-4-turbo',   // = gpt-4-turbo-2024-04-09, the GA snapshot
  'GPT-4.1': 'openai/gpt-4.1',
  'GPT-4.1 mini': 'openai/gpt-4.1-mini',
  'GPT-4.1 nano': 'openai/gpt-4.1-nano',
  'GPT-4o': 'openai/gpt-4o',
  'GPT-4o mini': 'openai/gpt-4o-mini',
  'GPT-3.5 Turbo': 'openai/gpt-3.5-turbo',
  'gpt-oss-20b': 'openai/gpt-oss-20b',
  'gpt-oss-120b': 'openai/gpt-oss-120b',
  o1: 'openai/o1',
  o3: 'openai/o3',
  'o3-mini': 'openai/o3-mini',
  'o4-mini': 'openai/o4-mini',
  // Google
  'Gemini 3.7 Flash': 'google/gemini-3.7-flash',   // both sides 2026-08-13; single base (_high effort)
  'Gemini 3.6 Flash': 'google/gemini-3.6-flash',
  'Gemini 3.5 Flash': 'google/gemini-3.5-flash',
  // Our catalogue carries only the preview of these two exact versions — there is
  // no GA entry to confuse them with, so the mapping is unambiguous.
  'Gemini 3.1 Pro': 'google/gemini-3.1-pro-preview',   // see VERSION_PIN — Epoch's rows also cover -customtools
  'Gemini 3 Flash': 'google/gemini-3-flash-preview',
  'Gemini 3.5 Flash-Lite': 'google/gemini-3.5-flash-lite',   // Epoch 2026-07-21 = catalogue 2026-07-21, no preview entry exists
  // Epoch's rows are dated 2026-03-03, which is the PREVIEW's creation date to
  // the day; GA `google/gemini-3.1-flash-lite` is 2026-05-07, two months later.
  // Mapping to GA would attribute preview scores to a different release.
  'Gemini 3.1 Flash-Lite': 'google/gemini-3.1-flash-lite-preview',
  'Gemini 2.5 Flash': 'google/gemini-2.5-flash',
  // Only the JUNE snapshot maps. Epoch's Mar (03-25 exp, 03-31 preview) and May
  // (05-06 preview) rows have no catalogue entry at those dates at all, so they
  // stay unmapped. June collides — GA 2025-06-17 and preview-06-05, both of
  // which we carry as separate models — which is exactly what VERSION_PIN is
  // for: the pin below accepts only the GA rows, so preview scores are never
  // attributed to GA (the Flash-Lite lesson, applied before it could bite).
  // The preview's rows are DROPPED, not re-routed: MODEL_MAP is keyed by Epoch
  // display name and Epoch publishes both under this one name, so there is no
  // key left to hang the preview on. google/gemini-2.5-pro-preview therefore
  // stays unscored, which is the honest outcome rather than a gap to fill.
  'Gemini 2.5 Pro (Jun 2025)': 'google/gemini-2.5-pro',
  'Gemma 4 31B IT': 'google/gemma-4-31b-it',
  'Gemma 3 27B': 'google/gemma-3-27b-it',
  'Gemma 2 27B': 'google/gemma-2-27b-it',
  // Moonshot
  'Kimi K3': 'moonshotai/kimi-k3',
  'Kimi K2.7 Code': 'moonshotai/kimi-k2.7-code',
  'Kimi K2.6': 'moonshotai/kimi-k2.6',
  'Kimi K2.5': 'moonshotai/kimi-k2.5',
  'Kimi K2 Thinking': 'moonshotai/kimi-k2-thinking',
  // xAI
  'Grok 4.5': 'x-ai/grok-4.5',
  // 'Grok 4.3 Beta' is NOT mapped: Epoch evaluated a beta dated 2026-04-17 while
  // our x-ai/grok-4.3 entry is dated 2026-04-30. Beta and GA may or may not be
  // the same weights, and we cannot tell from either feed — so no number.
  'Grok 4.20': 'x-ai/grok-4.20',
  'Grok 4.6': 'x-ai/grok-4.6',         // both sides 2026-08-12
  // DeepSeek
  'DeepSeek V4 Flash 0731': 'deepseek/deepseek-v4-flash-0731',
  'DeepSeek-V4-Pro': 'deepseek/deepseek-v4-pro',
  'DeepSeek-V3.2': 'deepseek/deepseek-v3.2',
  'DeepSeek-R1': 'deepseek/deepseek-r1',
  // The two dated snapshots below were previously listed as ambiguous, and that
  // was right for the target they were judged against: pointing them at the
  // MOVING ids (deepseek/deepseek-r1, .../deepseek-chat) would collide with the
  // undated names above and let `best` keep whichever score was higher. Routing
  // them to the DATED catalogue ids removes the collision entirely — each has a
  // single Epoch version whose release date matches `createdAt` exactly.
  'DeepSeek-R1 (May 2025)': 'deepseek/deepseek-r1-0528',        // DeepSeek-R1-0528, both 2025-05-28
  'DeepSeek-V3 (Mar 2025)': 'deepseek/deepseek-chat-v3-0324',   // DeepSeek-V3-0324, both 2025-03-24
  'DeepSeek-R1-Distill-Llama-70B': 'deepseek/deepseek-r1-distill-llama-70b',
  // Zhipu
  'GLM-5.2': 'z-ai/glm-5.2',
  'GLM-5.1': 'z-ai/glm-5.1',
  'GLM-5': 'z-ai/glm-5',
  'GLM-4.7': 'z-ai/glm-4.7',
  // Alibaba
  'Qwen3.7-Max': 'qwen/qwen3.7-max',
  'Qwen 3.6 Max (Preview)': 'qwen/qwen3.6-max-preview',
  'Qwen 3.6 Flash': 'qwen/qwen3.6-flash',
  'Qwen 3.6 Plus': 'qwen/qwen3.6-plus',
  'Qwen 3.8 Max': 'qwen/qwen3.8-max',
  'Qwen3.7-Plus': 'qwen/qwen3.7-plus',
  'Qwen3.7 Flash': 'qwen/qwen3.7-flash',
  'Qwen3.6 27B': 'qwen/qwen3.6-27b',
  // Epoch appends the hosted configuration to the display name; the model is the
  // same one. Each has a single base version (the `_none` sibling is an effort
  // variant that EFFORT_SUFFIX already strips), and both release dates match
  // `createdAt` to the day, so neither needs a pin.
  'Qwen 3.5 Flash (hosted 35B-A3B)': 'qwen/qwen3.5-flash-02-23',    // both 2026-02-25
  'Qwen 3.5 Plus (hosted 397B-A17B)': 'qwen/qwen3.5-plus-02-15',    // both 2026-02-16
  'Qwen 3.6 35B-A3B': 'qwen/qwen3.6-35b-a3b',
  'Qwen3.5 397B-A17B': 'qwen/qwen3.5-397b-a17b',
  'Qwen3-Max': 'qwen/qwen3-max',
  'Qwen3-235B-A22B': 'qwen/qwen3-235b-a22b',
  'Qwen2.5-72B': 'qwen/qwen-2.5-72b-instruct',   // NOT qwen2.5-vl-72b (vision variant)
  'Qwen Plus': 'qwen/qwen-plus',
  // MiniMax
  'MiniMax-M3': 'minimax/minimax-m3',
  // Meta
  'Llama 4 Maverick': 'meta-llama/llama-4-maverick',
  'Llama 4 Scout': 'meta-llama/llama-4-scout',
  'Llama 3.3 70B': 'meta-llama/llama-3.3-70b-instruct',
  // Base Meta releases only. Epoch's "Llama 3.1-405B" has no Meta entry in our
  // catalogue — only nousresearch/hermes-3-llama-3.1-405b, a third-party
  // fine-tune — so it stays unmapped rather than borrowing someone else's scores.
  'Llama 3.1-70B': 'meta-llama/llama-3.1-70b-instruct',
  'Llama 3.1-8B': 'meta-llama/llama-3.1-8b-instruct',
  // Mistral
  'Mistral Large': 'mistralai/mistral-large',
  'Mistral Large 2': 'mistralai/mistral-large-2407',   // 2407 IS Large 2; 2512 is Large *3*
  'Mistral Medium 3': 'mistralai/mistral-medium-3',
  'Mistral Small 3': 'mistralai/mistral-small-24b-instruct-2501',   // display name is literally "Mistral Small 3"
  'Mistral Small 3.1': 'mistralai/mistral-small-3.1-24b-instruct',
  'Mixtral 8x22B': 'mistralai/mixtral-8x22b-instruct',
  'Mistral NeMo': 'mistralai/mistral-nemo',
  // Microsoft
  'Phi-4': 'microsoft/phi-4',
  'WizardLM-2 8x22B': 'microsoft/wizardlm-2-8x22b',
  // Thinking Machines
  // Epoch 2026-07-15 against our 2026-07-17 — a two-day listing lag, not a
  // separate release: there is no other Inkling entry near that date, and
  // `inkling-small` is a different, smaller model with its own Epoch name (below).
  'Inkling': 'thinkingmachines/inkling',
  // Epoch dates BOTH 'Inkling' and 'Inkling-Small' at 2026-07-15 — one family
  // date, not a per-version one — so the 15-day gap to our 2026-07-30 listing
  // cannot discriminate here, in either direction. What carries the mapping
  // instead is that there is exactly ONE candidate on each side: a single Epoch
  // name ('Inkling-Small', one base after _xhigh is stripped) and a single
  // catalogue entry named "Inkling Small". No preview, no second size, nothing
  // to confuse it with. This is now the loosest date match in the map — if a
  // second Inkling Small release ever appears on either side, re-judge this first.
  'Inkling-Small': 'thinkingmachines/inkling-small',

  // ── 2026-11-25 data pass (unmapped 119). Every entry below was checked three
  //    ways: Epoch's `id_model_version` names this exact model, the catalogue id is
  //    the plain release (not -pro / -contributor / -image / a coder or VL variant),
  //    and the dates agree within a listing lag (gap in days noted where > 1).
  // Anthropic — Fable 5.2 and Opus 5.5 also carry a `-fallback` row, pinned away below.
  'Claude Fable 5.1': 'anthropic/claude-fable-5.1',
  'Claude Fable 5.2': 'anthropic/claude-fable-5.2',
  'Claude Opus 5.5': 'anthropic/claude-opus-5.5',
  'Claude Sonnet 5.5': 'anthropic/claude-sonnet-5.5',
  'Claude Haiku 5.5': 'anthropic/claude-haiku-5.5',
  // OpenAI — the base model each time, never its -pro sibling.
  'GPT-6 Astra': 'openai/gpt-6-astra',
  'GPT-6 Luna': 'openai/gpt-6-luna',
  'GPT-6 Sol': 'openai/gpt-6-sol',
  'GPT-6.1 Sol': 'openai/gpt-6.1-sol',
  'GPT-6.1 Terra': 'openai/gpt-6.1-terra',
  'GPT-6.2 Astra': 'openai/gpt-6.2-astra',
  // Google
  'Gemini 3.8 Flash': 'google/gemini-3.8-flash',
  'Gemini 4 Argon': 'google/gemini-4-argon',
  'Gemini 4 Carbon': 'google/gemini-4-carbon',
  'Gemini 4 Hydrogen': 'google/gemini-4-hydrogen',
  'Gemini 4 Neon': 'google/gemini-4-neon',
  'Gemma 3 4B': 'google/gemma-3-4b-it',
  'Gemma 3 12B': 'google/gemma-3-12b-it',
  'Gemma 4 26B A4B': 'google/gemma-4-26b-a4b-it',
  // DeepSeek — dated ids on both sides, so no moving alias (bucket 3 below).
  'DeepSeek V4 Pro 0813': 'deepseek/deepseek-v4-pro-0813',
  'DeepSeek V4.1 Flash': 'deepseek/deepseek-v4.1-flash',
  'DeepSeek V4.1 Flash 1017': 'deepseek/deepseek-v4.1-flash-1017',
  // Z.ai — Epoch 08-14 / 08-20 against our 08-18 / 08-26 listings.
  'GLM-5.3': 'z-ai/glm-5.3',
  'GLM-5.3-Flash': 'z-ai/glm-5.3-flash',
  // SpaceXAI / Moonshot / Mistral / NVIDIA
  'Grok 4.7': 'x-ai/grok-4.7',
  // Epoch's only version is `kimi-k3.1-pro-together` (run through Together, a third-
  // party host). Same open weights, same 2026-10-23 date — the K2.5 precedent.
  'Kimi K3.1 Pro': 'moonshotai/kimi-k3.1-pro',
  'Mistral Large 4': 'mistralai/mistral-large-4-0',   // pinned below: the -oss release is 10-29
  'Mistral Small 3.2': 'mistralai/mistral-small-3.2-24b-instruct',
  'Nemotron 3 Ultra': 'nvidia/nemotron-3-ultra-550b-a55b',
  // Meta — `muse-spark-1.3` is the plain model, not the -contributor listing.
  'Muse Ember': 'meta/muse-ember',
  'Muse Spark 1.3': 'meta/muse-spark-1.3',
  'Muse Spark Open': 'meta/muse-spark-open',
  'Muse Wonder': 'meta/muse-wonder',
  // Qwen
  'Qwen3-14B': 'qwen/qwen3-14b',
  'Qwen3-32B': 'qwen/qwen3-32b',
  'Qwen3-30B-A3B': 'qwen/qwen3-30b-a3b',
  'Qwen3-30B-A3B (Jul 2025)': 'qwen/qwen3-30b-a3b-instruct-2507',   // pinned below: the thinking-2507 sibling is not in our catalogue
  'Qwen3.5-35B-A3B': 'qwen/qwen3.5-35b-a3b',
  // 15 days (Epoch 02-24 open-weights date, our 03-10 listing): the Inkling-Small
  // rule — one candidate on each side, no second 9B anywhere. Re-judge if one appears.
  'Qwen3.5-9B': 'qwen/qwen3.5-9b',
  'Qwen3.8 Max (0902)': 'qwen/qwen3.8-max-0902',
  'Qwen4-Max': 'qwen/qwen4-max',

  // ── 2026-12-31 data pass (unmapped 99). Same three checks as the block above;
  //    dates agree to the day unless a gap is noted.
  'Claude Opus 5.6': 'anthropic/claude-opus-5.6',
  'Claude Sonnet 5.6': 'anthropic/claude-sonnet-5.6',
  'GPT-6.2 Sol': 'openai/gpt-6.2-sol',       // base, not -sol-pro
  'GPT-6.3 Astra': 'openai/gpt-6.3-astra',
  'Gemini Helium': 'google/gemini-helium',   // not ~google/gemini-helium-latest, a moving alias
  'Amazon Ergo': 'amazon/ergo-1.0',          // Epoch id is the bare `Ergo`; one Ergo on each side
  // 9 days (Epoch 11-23, our 12-02 listing), the widest Z.ai lag so far (5.3: 4,
  // 5.3-Flash: 6). One GLM-5.4 on each side; re-judge if a second appears.
  'GLM-5.4': 'z-ai/glm-5.4',
  'Inkling 2 Mini': 'thinkingmachines/inkling-2-mini',   // 1 day
  'Kimi K3.2 Flash': 'moonshotai/kimi-k3.2-flash',       // 3 days
  // Epoch says "Preview" and OpenRouter's name does not, but the catalogue entries
  // ARE the previews: their Hugging Face ids end in `-Preview`, and no GA entry exists.
  'Mistral 5 Flash Preview': 'mistralai/mistral-5-flash',
  'Mistral 5 Nano Preview': 'mistralai/mistral-5-nano',
  'Muse Ember 1.1': 'meta/muse-ember-1.1',
  // Not 'Muse Glimmer 1.5 INT4' (the GGUF quantization, bucket 2 below), and not
  // meta/muse-glimmer-30b, the August model.
  'Muse Glimmer 1.5': 'meta/muse-glimmer-1.5',
  'Qwen 3.8 27B': 'qwen/qwen3.8-27b',
  'Qwen4-35B-A3B': 'qwen/qwen4-35b-a3b',
  // Epoch's only version is `hy4-fp8-modal`: the released weights, self-hosted on
  // Modal at FP8. Epoch files it under the model's own name and the dates match
  // (11-04), so it maps on the Kimi K3.1 Pro precedent. Not hy4-flash or hy4.1-flash.
  'Tencent Hy4': 'tencent/hy4',
};

/**
 * DELIBERATELY LEFT UNMAPPED — checked 2026-08-06 against the live catalogue, do
 * not "fix" these without re-checking. They fall into three buckets:
 *
 *  1. NOT IN OUR CATALOGUE AT ALL (~59 names). Retired before OpenRouter's current
 *     listing: Claude 2 / 3 Opus / 3.5 Sonnet / 3.7 Sonnet, GPT-4.5, o1-mini,
 *     o1-preview, Gemini 1.0–2.0, Grok 2 / 3, Llama 2-70B and Llama 3-*, Mixtral
 *     8x7B, Mistral 7B, Qwen1.5-* / Qwen2-72B / Qwen-Turbo / QWQ-Plus, Yi-*, DBRX,
 *     phi-3-medium, Tulu 3, Magistral Small 1.0. Nothing to join to.
 *
 *  2. NEAR-NEIGHBOUR TRAPS — a same-family entry exists but is a DIFFERENT model:
 *       'Muse Spark'      vs meta/muse-spark-1.2                (the original trap)
 *       'Ministral 3B/8B' vs mistralai/ministral-{3b,8b}-2512   → "Ministral 3", Dec 2025
 *       'DeepSeek-V3'     vs deepseek/deepseek-v3.1/v3.2
 *       'Grok 4'          vs x-ai/grok-4.3 / 4.5 / 4.20
 *       'Llama 3.1-405B'  vs nousresearch/hermes-3-... (third-party fine-tune)
 *       'Qwen2.5-32B'     vs qwen/qwen-2.5-coder-32b (coder variant)
 *       'Gemini 3 Pro'    vs google/gemini-3-pro-image / -image-preview — re-checked
 *                            2026-08-17: the catalogue carries ONLY the image variants,
 *                            there is no plain gemini-3-pro entry to map to
 *       'Gemma 2 9B'      vs google/gemma-2-27b-it (27B ≠ 9B; no 9B entry exists)
 *
 *     Added 2026-11-25:
 *       'Doubao Seed 2.1 Turbo' vs bytedance-seed/seed-2-1-turbo — Epoch's is the
 *                            CN Doubao snapshot `-260628` (06-23), our listing is 08-12:
 *                            seven weeks apart and a different channel. Not the same release
 *       'Doubao Seed 2.0 Lite (Apr 2026)' vs bytedance-seed/seed-2.0-lite (03-10) — the
 *                            April `-260428` snapshot, not the March listing
 *       'Qwen3-8B'        vs qwen/qwen3-vl-8b-instruct (VL variant; no plain 8B entry)
 *       'DeepSeek-V3'     vs deepseek/deepseek-chat — same 2024-12-26 date and name
 *                            ("DeepSeek V3"), but `deepseek-chat` is a MOVING alias that now
 *                            serves V3.2 (see VERSION_PIN). Bucket 3, not a match
 *       'AI Co-Mathematician' — a DeepMind research system, not a catalogue model
 *
 *     Added 2026-12-31:
 *       'Flint'           vs recursive/flint-v1.1:free — Epoch's is the 10-21 release
 *                            (plus its INT4 GGUF); ours is 1.1, listed 12-02
 *       'Gemma 4 31B IT QAT' vs google/gemma-4-31b-it — the QAT w4a16 quantization
 *                            (06-05), a separate artifact with its own Epoch name
 *       'Muse Glimmer 1.5 INT4' vs meta/muse-glimmer-1.5 — the GGUF quantization;
 *                            the full-precision model has its own Epoch name, mapped above
 *     Bucket 1 on the same pass (no catalogue entry): Doubao Seed 1.6 / 1.8 /
 *     2.0 Pro / 2.1 Pro / Evolving, Qwen3-1.7B, Qwen3-4B, Qwen3.5-4B.
 *
 *     'GPT-5.5 Instant' (Epoch 2026-05-05, base `gpt-5.5-instant`) belongs here too,
 *     and is the sharpest case: there is no openai/gpt-5.5-instant in the catalogue,
 *     and the tempting target — openai/gpt-5.5 — is ALREADY mapped from 'GPT-5.5'.
 *     Pointing both Epoch names at one id is not a near-miss but a collision, and
 *     `best` would keep whichever score was higher per benchmark: the chimera bug.
 *
 *  3. AMBIGUOUS SNAPSHOTS — a dated Epoch name whose only obvious target is a
 *     MOVING catalogue alias, so two Epoch rows would collide on one id and
 *     `best` would silently keep the higher score:
 *     'GPT-4 (Mar 2023)' + 'GPT-4 (Jun 2023)' → openai/gpt-4;
 *     'GPT-4 Turbo (Nov 2023)' → two releases (2023-11-06, 2024-01-25) and our
 *       gpt-4-turbo-preview is the January one, so name and target disagree;
 *     'Gemini 2.5 Pro (Mar/May 2025)' → Epoch's 03-25/03-31/05-06 rows have no
 *       catalogue entry at those dates (the JUNE snapshot now maps, with a pin);
 *     'Claude 3.5 Sonnet (October 2024)' → not in the catalogue;
 *     'Qwen3-235B-A22B (Jul 2025)' → Epoch lists ONE model under two id spellings
 *       ('Qwen/Qwen3-235B-A22B-Thinking-2507' and the same without the vendor
 *       prefix). versionBase() does not normalise the prefix, so they read as a
 *       collision, and pinning either would silently keep only half the scores.
 *
 *     Resolved since (2026-08-13): a dated Epoch name is fine when the catalogue
 *     has a DATED id to match it, because there is then no moving alias to
 *     collide with — see 'DeepSeek-R1 (May 2025)' and 'DeepSeek-V3 (Mar 2025)'.
 *     The rule is about the target being a moving alias, not about the name
 *     carrying a date.
 */

// ── Model VERSION disambiguation ──────────────────────────────────────────────

/**
 * Epoch's `Model` column is NOT a unique key. `id_model_version` is, and the two
 * disagree in two very different ways:
 *
 *  a) EFFORT / CONTEXT VARIANTS of one model — `gpt-5.4-2026-03-05_{low,high,xhigh}`,
 *     `claude-opus-4-6_{32K,64K,max}`. Merging these is DELIBERATE: we keep the
 *     best score and record which variant produced it (see `variant` below).
 *
 *  b) GENUINELY DIFFERENT MODELS sharing a display name — `mistral-large-2407`
 *     vs `-2411` (two releases four months apart), `gemini-3.1-pro-preview` vs
 *     `-customtools` (a different harness, and a SEPARATE model in our own
 *     catalogue). Merging these is a BUG: `best` keeps the highest score per
 *     benchmark, so the record ends up with one snapshot's GPQA welded to
 *     another's SWE-bench — a model that never existed. Same class as the
 *     fake-7D bug: a number that looks authoritative and is not real.
 *
 * `versionBase()` strips (a) so only (b) survives as a difference.
 */
const EFFORT_SUFFIX = /_(?:none|minimal|low|medium|high|xhigh|max|promax|\d+K)$/;

function versionBase(v: string): string {
  // Trim FIRST. Without it a whitespace-only version normalizes to itself,
  // which is truthy, so an unidentifiable row sails through both gates.
  return (v || '').trim().replace(EFFORT_SUFFIX, '');
}

/**
 * Epoch model name → the ONE base version we accept, for names whose rows span
 * more than one. Explicit, like MODEL_MAP — a name with several base versions
 * and no pin here is DROPPED and reported in `ambiguous`, never merged.
 *
 * Each choice below is deliberate:
 *  • dated aliases pin to the NEWEST snapshot, because that is what OpenRouter's
 *    undated id (`openai/gpt-4o`) actually serves today;
 *  • 'Gemini 3.1 Pro' pins to the plain preview — the -customtools rows are a
 *    different OpenRouter model (google/gemini-3.1-pro-preview-customtools), so
 *    its SWE-bench score is not ours to attribute here;
 *  • 'Mistral Large 2' pins to 2407, matching our mistralai/mistral-large-2407;
 *  • 'DeepSeek-V3.2' pins to deepseek-chat because our deepseek/deepseek-v3.2
 *    carries isReasoning:false — deepseek-reasoner is the thinking mode.
 */
const VERSION_PIN: Record<string, string> = {
  'GPT-4o': 'gpt-4o-2024-11-20',
  'GPT-3.5 Turbo': 'gpt-3.5-turbo-0125',
  'Gemini 2.5 Flash': 'gemini-2.5-flash-preview-05-20',
  'Gemini 3.1 Pro': 'gemini-3.1-pro-preview',
  'Mistral Large 2': 'mistral-large-2407',
  'DeepSeek-V3.2': 'deepseek-chat',
  'Kimi K2.5': 'kimi-k2.5',            // vs fireworks/kimi-k2p5 — same weights, third-party host
  'GPT-5.5': 'gpt-5.5',                // vs gpt-5.5-pre-release
  'GPT-5.5 Pro': 'gpt-5.5-pro',        // vs gpt-5.5-pro-pre-release
  // GA, not the 06-05 preview. We carry both as separate models, so preview rows
  // must not land on GA's page; they are dropped rather than re-routed (see the
  // MODEL_MAP note — one Epoch name cannot address two catalogue ids).
  'Gemini 2.5 Pro (Jun 2025)': 'gemini-2.5-pro',
  // NOT the -fallback row: Epoch's own note calls it "not a separately released
  // model" — Fable 5 with its 21 content-filter refusals answered by OLDER Anthropic
  // models (Opus 4.8 ×20, Opus 4.6 ×1). That 93.9% is a system, not Fable 5.
  'Claude Fable 5': 'claude-fable-5',
  // Same reason, same fallback system on the two newer Anthropic models (2026-11-25).
  'Claude Fable 5.2': 'claude-fable-5-2',
  'Claude Opus 5.5': 'claude-opus-5-5',
  // `mistral-large-4-0-oss` (2026-10-29) is the later open-weights release, a different
  // snapshot from the 10-06 API model our catalogue lists.
  'Mistral Large 4': 'mistral-large-4-0',
  // Two models share this Epoch name; only the instruct one is in our catalogue.
  'Qwen3-30B-A3B (Jul 2025)': 'qwen3-30b-a3b-instruct-2507',
  // Same weights evaluated twice: 2025 runs (mistral-small-2501/-2503, task v1.0.0)
  // and 2026-08-30 re-runs under Epoch's current ids and task v1.1.6. Pin the
  // re-runs: Small 3's matches our catalogue date (2025-01-30; the old id says
  // 01-25). The only thing lost is MATH level 5, which the site does not show.
  'Mistral Small 3': 'mistral-small-3-2501',
  'Mistral Small 3.1': 'mistral-small-3.1-2503',
  // One set of weights run twice: `gemma-4-31b-it_minimal` (2026-08, GPQA and OTIS
  // at minimal effort) and `gemma-4-31B-it-self-hosted` (2026-12, the full suite).
  // The self-hosted id is the catalogue's own Hugging Face id, google/gemma-4-31B-it,
  // and it scores higher on both shared benchmarks, so pinning it drops nothing
  // that an effort merge would have kept.
  'Gemma 4 31B IT': 'gemma-4-31B-it-self-hosted',
};

// ── CSV parsing ───────────────────────────────────────────────────────────────

/**
 * RFC-4180 CSV reader. Hand-rolled because Epoch's export embeds newlines AND
 * commas inside quoted fields (the "Training compute notes" column runs to
 * multiple paragraphs) — a naive split on \n yields 6541 fragments for 1107
 * actual records.
 */
function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];

    if (quoted) {
      if (ch === '"') {
        if (text[i + 1] === '"') { field += '"'; i++; }  // escaped quote
        else quoted = false;
      } else {
        field += ch;
      }
      continue;
    }

    if (ch === '"') { quoted = true; }
    else if (ch === ',') { row.push(field); field = ''; }
    else if (ch === '\r') { /* swallow — \n handles the break */ }
    else if (ch === '\n') { row.push(field); rows.push(row); row = []; field = ''; }
    else { field += ch; }
  }
  // Trailing record with no newline terminator.
  if (field !== '' || row.length > 0) { row.push(field); rows.push(row); }

  return rows;
}

/**
 * Is this row's score usable? Shared by both passes so they can never disagree
 * about which rows count — a row that votes in the collision check but cannot
 * produce a score (or vice versa) is how a junk row suppresses a good model.
 */
function parseScore(row: string[], iBest: number, iMean: number): number | null {
  const raw = row[iBest] || (iMean >= 0 ? row[iMean] : '');
  const score = Number.parseFloat(raw);
  return Number.isFinite(score) && score >= 0 && score <= 1 ? score : null;
}

function hasUsableScore(row: string[], iBest: number, iMean: number): boolean {
  return parseScore(row, iBest, iMean) !== null;
}

// ── Fetch + normalize ─────────────────────────────────────────────────────────

export async function fetchBenchmarks(): Promise<BenchmarksPayload> {
  const res = await fetch(EPOCH_CSV, {
    headers: { 'User-Agent': 'token.app/1.0 (+https://token.app)' },
    cf: { cacheTtl: 1800, cacheEverything: true },
  });
  if (!res.ok) throw new Error(`Epoch CSV ${res.status}`);

  const rows = parseCsv(await res.text());
  if (rows.length < 2) throw new Error('Epoch CSV: no data rows');

  const header = rows[0];
  const col = (name: string) => header.indexOf(name);
  const iTask = col('original_task_name');
  const iTaskFallback = col('task');
  const iModel = col('Model');
  const iUnique = col('Unique display name');
  const iBest = col('best_score');
  const iMean = col('mean_score');
  const iStderr = col('stderr');
  const iStarted = col('started_at');
  const iVersion = col('id_model_version');

  if (iModel < 0 || iBest < 0) throw new Error('Epoch CSV: unexpected schema (missing Model/best_score)');
  // REQUIRED, not optional. Without it two different snapshots sharing a display
  // name are indistinguishable and the join silently re-creates the chimeras this
  // whole section exists to prevent. Throwing is the safe failure: refreshAllData
  // catches benchmark errors non-fatally, so KV keeps its last good payload and
  // `benchmarksError` surfaces the schema change instead of poisoning the data.
  if (iVersion < 0) throw new Error('Epoch CSV: unexpected schema (missing id_model_version)');

  const taskById = new Map(SURFACED.map((b) => [b.epochTask, b]));

  // PASS 1 — which base model versions does each mapped name span? Has to run
  // before any score is kept: whether a row is usable depends on rows that may
  // appear later in the file.
  const versionsByName = new Map<string, Set<string>>();
  for (let r = 1; r < rows.length; r++) {
    const row = rows[r];
    if (row.length <= iModel) continue;
    const taskName = (iTask >= 0 ? row[iTask] : '') || (iTaskFallback >= 0 ? row[iTaskFallback] : '');
    if (!taskById.has(taskName)) continue;
    const epochModel = row[iModel]?.trim();
    if (!epochModel || !MODEL_MAP[epochModel]) continue;
    // A row that carries no usable score is not evidence of anything. Letting it
    // vote here means one junk row under a second version manufactures a
    // collision and suppresses a model that had a perfectly good score — failing
    // closed in the wrong direction. Same predicate as the scoring pass.
    if (!hasUsableScore(row, iBest, iMean)) continue;
    const base = versionBase(row[iVersion]);
    // A blank version is skipped HERE and rejected again in the scoring pass.
    // Skipping in only one pass is the fail-open bug: pass 1 would ignore the row
    // while pass 2 happily accepted it, letting an unidentifiable row through the
    // very gate it should never clear.
    if (!base) continue;
    let set = versionsByName.get(epochModel);
    if (!set) { set = new Set(); versionsByName.set(epochModel, set); }
    set.add(base);
  }

  const ambiguous: { model: string; versions: string[] }[] = [];
  const acceptedVersion = new Map<string, string>();

  // A PINNED name is gated on its pin ALWAYS — not merely when several versions
  // happen to appear in today's export. Gating only on a live collision leaves a
  // silent hole: if Epoch drops the older snapshot, `Mistral Large 2` stops
  // colliding and its 2411 rows would sail in under the 2407 id. If the pinned
  // version is gone, the name is dropped, not re-pointed.
  for (const [name, pin] of Object.entries(VERSION_PIN)) {
    if (!MODEL_MAP[name]) continue;
    const set = versionsByName.get(name);
    if (!set) continue;                     // name absent from this export — nothing to gate
    if (set.has(pin)) acceptedVersion.set(name, pin);
    else ambiguous.push({ model: name, versions: [...set].sort() });
  }

  // UNPINNED names are gated only when they actually collide — that is the
  // signal a pin is now needed, and it surfaces in `ambiguous` for the next PR.
  for (const [name, set] of versionsByName) {
    if (set.size <= 1 || VERSION_PIN[name]) continue;
    ambiguous.push({ model: name, versions: [...set].sort() });
  }

  const dropped = new Set(ambiguous.map((a) => a.model));

  // (modelId, benchmarkId) → best row seen. Epoch runs several effort variants
  // per model ("Claude Opus 5 (max)"); we keep the highest score and record which
  // variant produced it, so the number is never quietly averaged across configs.
  const best = new Map<string, BenchmarkScore & { _model: string; _epoch: string }>();
  // modelId → every raw id_model_version that contributed, winners and losers.
  const versionsSeen = new Map<string, Set<string>>();
  const unmapped = new Set<string>();

  for (let r = 1; r < rows.length; r++) {
    const row = rows[r];
    if (row.length <= iModel) continue;

    const taskName = (iTask >= 0 ? row[iTask] : '') || (iTaskFallback >= 0 ? row[iTaskFallback] : '');
    const meta = taskById.get(taskName);
    if (!meta) continue;

    const epochModel = row[iModel]?.trim();
    if (!epochModel) continue;

    const modelId = MODEL_MAP[epochModel];
    if (!modelId) { unmapped.add(epochModel); continue; }

    // Version gate — see versionBase / VERSION_PIN above.
    if (dropped.has(epochModel)) continue;
    const rawVersion = row[iVersion] || '';
    const rowBase = versionBase(rawVersion);
    if (!rowBase) continue;                   // unidentifiable row — never scores
    const pinned = acceptedVersion.get(epochModel);
    if (pinned && rowBase !== pinned) continue;

    // Score is validated BEFORE the version is recorded, so `versions[]` only
    // ever lists ids that actually contributed a number.
    const score = parseScore(row, iBest, iMean);
    if (score === null) continue;

    // Record EVERY raw version that clears the gate, not just the ones that go
    // on to win their benchmark. Recording only winners defeats the purpose:
    // if two genuinely different models collapsed to one base, the loser is
    // exactly the evidence of the bad merge, and it would be the row dropped.
    let seen = versionsSeen.get(modelId);
    if (!seen) { seen = new Set(); versionsSeen.set(modelId, seen); }
    seen.add(rawVersion.trim());

    const stderrRaw = iStderr >= 0 ? Number.parseFloat(row[iStderr]) : NaN;
    const unique = iUnique >= 0 ? row[iUnique] : '';
    // "Claude Opus 5 (max)" → "max"
    const variantMatch = unique && unique !== epochModel ? /\(([^)]+)\)\s*$/.exec(unique) : null;
    const started = iStarted >= 0 ? row[iStarted] : '';

    const key = `${modelId}\u0000${meta.id}`;
    const prev = best.get(key);
    if (prev && prev.score >= score) continue;

    best.set(key, {
      _model: modelId,
      _epoch: epochModel,
      benchmark: meta.label,
      benchmarkId: meta.id,
      score,
      stderr: Number.isFinite(stderrRaw) ? stderrRaw : null,
      isSelfReported: false,   // Epoch runs these itself — that is the point
      variant: variantMatch ? variantMatch[1] : null,
      recordedAt: started ? started.slice(0, 10) : null,
      source: 'Epoch AI',
      sourceUrl: ATTRIBUTION.url,
    });
  }

  const byModel = new Map<string, ModelBenchmarks>();
  const order = new Map(SURFACED.map((b, i) => [b.id, i]));
  for (const entry of best.values()) {
    const { _model, _epoch, ...score } = entry;
    let m = byModel.get(_model);
    if (!m) { m = { modelId: _model, epochModel: _epoch, scores: [], versions: [] }; byModel.set(_model, m); }
    m.scores.push(score);
  }
  for (const m of byModel.values()) {
    m.scores.sort((a, b) => (order.get(a.benchmarkId) ?? 99) - (order.get(b.benchmarkId) ?? 99));
    m.versions = [...(versionsSeen.get(m.modelId) ?? [])].sort();
  }

  return {
    models: [...byModel.values()].sort((a, b) => a.modelId.localeCompare(b.modelId)),
    benchmarks: SURFACED.map(({ id, label, blurb }) => ({ id, label, blurb })),
    unmapped: [...unmapped].sort(),
    ambiguous: ambiguous.sort((a, b) => a.model.localeCompare(b.model)),
    attribution: ATTRIBUTION,
    fetchedAt: new Date().toISOString(),
  };
}

// ── KV read ───────────────────────────────────────────────────────────────────

export async function readBenchmarks(env: Env): Promise<BenchmarksPayload | null> {
  const raw = await env.TOKEN_APP_KV.get(KV_KEYS.BENCHMARKS);
  if (!raw) return null;
  try {
    return JSON.parse(raw) as BenchmarksPayload;
  } catch {
    return null;
  }
}
