# Add Terminal-Bench 4.1 as a second benchmark source, alongside Epoch

**Status**: proposal, not started. Blocked on two open questions (reuse basis, data endpoint).
**Filed**: 2026-12-02
**Origin**: user proposed replacing part of our benchmark data with [Mei](https://github.com/git-aarvin/mei) (Models Engineering Index). A review of that proposal (Claude, then a second opinion from GPT-6.2 Astra via Codex) concluded: **add, don't replace**, and source from the official board, not from Mei.

## Problem

We have no current coding signal. Epoch is our only benchmark source, and its coding series has gone stale while its maths series saturate.

Measured 2026-12-02 from `https://token.app/api/benchmarks` (149 mapped models):

| Benchmark (Epoch) | Models | Latest run | Models >= 0.95 |
|---|---|---|---|
| GPQA Diamond (headline Quality) | 139 | 2026-11-20 | 9 |
| SWE-bench Verified | 28 | **2026-06-25** | 0 |
| FrontierMath T1-3 | 94 | 2026-11-30 | 1 |
| FrontierMath T4 | 76 | 2026-11-30 | 7 |
| OTIS Mock AIME | 139 | 2026-11-20 | 49 |

SWE-bench Verified has no score for any model released after June. That covers every model a buyer is currently choosing between.

## Decision record: what was rejected and why

Keep this section. It stops a later pass from redoing the analysis.

- **Replace SWE-bench Verified and OTIS AIME. Rejected.** Both still carry information. SWE-bench is the only coding history we have for 28 models. OTIS separates the 90 models below 0.95; it is saturated only at the top. Removing them shrinks coverage to add 20 models.
- **Adopt Mei's composite index as Quality or as a ranking. Rejected.**
  - It has no error bars, so it cannot pass the 2σ gate (CLAUDE.md, "Never claim a #1").
  - It is relative: adding or removing a model moves every score.
  - It weights all benchmarks equally, and it fills gaps by model fitting, so a model run on few benchmarks gets a full-confidence-looking score. That is the fake-7D class of bug.
- **Ingest from Mei's `source/jsonc/*.jsonc`. Rejected as the data source, kept for discovery.** Mei is one maintainer, 33 stars, created 2026-11-06 and updated by hand. More importantly, its rows strip what we need:
  - **Version.** Mei's DeepSeek row says `V4.1 1017`. Our catalogue has both `deepseek/deepseek-v4.1-flash` and `deepseek/deepseek-v4.1-flash-1017`. A name-only join picks one by luck.
  - **Harness and effort.** Every Terminal-Bench score is a (model, agent, effort) triple: Opus 5.5 is Claude Code at max effort, Gemini 4 Carbon is Antigravity CLI at high. Mei keeps only the model.
  - **Uncertainty.** Terminal-Bench publishes a 95% CI per row. Mei drops it.
  - **Licence.** Mei's 0BSD covers Mei's code. It cannot relicense third-party scores, and Mei itself says the data is "attributed to" each publisher.
- **Add FrontierSWE as well. Deferred.** All 11 models in Mei's FrontierSWE file are among Terminal-Bench's 20, so it adds no coverage in a pilot. Proximal's [licence](https://github.com/Proximal-Labs/frontier-swe-v2#license) addresses task content and harnesses. Its terms for redistributing leaderboard results have not been checked.

## Source: Terminal-Bench 4.1

- **Publisher**: Laude Institute / Stanford / Harbor. Board at <https://www.tbench.ai/leaderboard>. Code at <https://github.com/harbor-framework/terminal-bench> (Apache-2.0).
- **Per row**: model (with effort in parentheses), agent (harness), resolution rate ± 95% CI, model release date, total tokens, total cost.
- **Who runs it**: for 4.0, `leaderboard/SUBMIT.md` says community submissions are closed and only maintainer-run results are added. 4.1 status is **unverified**. This decides `isSelfReported`.
- **Run configs**: `leaderboard/runs/tb-4-0-0-*.json` record the agent, `model_name` (e.g. `anthropic/claude-opus-5`), agent version, `reasoning_effort` and `n_attempts: 5`. Only 4.0 configs are in the repo today. No 4.1 files exist yet.
- **Results**: rows are published to the Harbor Hub leaderboard (`leaderboard.yaml`: `package: terminal-bench/terminal-bench`, `visibility: public`). Whether the Hub exposes a public read API is **unverified**. The tbench.ai page itself has no JSON, CSV or API link.

Spot check, 2026-12-02 (board vs Mei; scores agree):

| Model | Agent, effort | Rate ± 95% CI | Release | Catalogue id |
|---|---|---|---|---|
| Claude Fable 5.2 | Claude Code, max | 65.8% ± 2.8 | 2026-11-09 | `anthropic/claude-fable-5.2` |
| Claude Opus 5.5 | Claude Code, max | 65.8% ± 3.1 | 2026-09-22 | `anthropic/claude-opus-5.5` |
| Gemini 4 Carbon | Antigravity CLI, high | 64.5% ± 3.2 | 2026-10-28 | `google/gemini-4-carbon` |
| GPT-6.2 Astra | Codex, max | 62.1% ± 2.3 | 2026-11-17 | `openai/gpt-6.2-astra` (not `-pro`) |
| GPT-6.2 Sol | Codex, max | 61.5% ± 2.8 | 2026-11-17 | `openai/gpt-6.2-sol` (not `-pro`) |
| DeepSeek V4.1 Flash 1017 | Claude Code, max | 38.5% ± 3.8 | 2026-10-17 | `deepseek/deepseek-v4.1-flash-1017` (not the undated id) |

Note the top of the board. Fable 5.2 and Opus 5.5 are tied at 65.8, and the CIs of the top seven overlap. That is exactly the case the 2σ gate exists for.

## Open questions (resolve before any code)

1. **Reuse basis.** Neither tbench.ai nor the repo grants a right to republish leaderboard results. Its footer only asks that benchmark data stay out of training corpora. Apache-2.0 covers the harness and tasks. Options:
   - (a) ask the maintainers;
   - (b) treat per-model scores as attributed factual data, cited per row with a link back;
   - (c) don't ship.

   This is the user's call, not an engineering one. It covers the API as well as the page: `/api/benchmarks` redistributes the data.
2. **Data endpoint.** Is there a public Harbor Hub read API for the `4-1-0` leaderboard? If not, the only source is scraping tbench.ai. That is fragile, because any redesign breaks it silently, as happened with OpenRouter /rankings. It also needs its own robots and terms check.
3. **Who ran the 4.1 rows.** If maintainer-run only, `isSelfReported: false` is honest. If any are vendor-submitted, the flag must be per row.

## Design (once 1–3 are answered)

The guiding rule is that Epoch's path stays untouched. The new source is additive and isolated.

### Data

- **Separate KV key** (`benchmarks:terminal-bench`), written by its own non-fatal fetch in `refreshAllData`. Same contract as Epoch: an empty or failed fetch leaves KV unchanged, and the payload carries its own `fetchedAt`.
  - *Why*: `fetchers.ts:851-856` overwrites `KV_KEYS.BENCHMARKS` whenever the Epoch fetch returns any models. Folding a second source into that one value means a good Epoch fetch could publish over a failed Terminal-Bench fetch, wiping its last good data.
- **Merged at read time** in `readBenchmarks()`. The merge appends Terminal-Bench scores to matching `ModelBenchmarks` entries and adds models that only Terminal-Bench covers.
- **Explicit-only `TB_MODEL_MAP`**, keyed on the board's full model label including any date suffix (`DeepSeek V4.1 Flash 1017`). Same rules as `MODEL_MAP`:
  - no fuzzy matching;
  - **compare release dates before mapping**;
  - unmapped labels go in `unmapped[]`.
- **One row per (model, agent, effort).** If a model ever appears under several agents, do not merge them or pick the best. Keep the row the board ranks highest and record the others in an audit list, the way `versions[]` does today.

### Type changes (`src/types.ts`)

`BenchmarkScore` gains optional fields, so Epoch rows are unaffected:

```ts
agent?: string;         // harness, e.g. "Claude Code"
ci95?: number;          // half-width of the published 95% CI, as a 0–1 fraction
benchmarkVersion?: string; // "4.1"
```

- `variant` holds the effort (`"max"`). `recordedAt` holds the run date if the source publishes one, and stays null otherwise. Never fill it with the model release date, Mei's commit date or our fetch date.
- **Do not put `ci95` into `stderr`.** `ci95 / 1.96` is a standard error only if the interval is a normal approximation, which Terminal-Bench does not state. Until it is confirmed, `stderr` stays null for these rows.
- `BenchmarksPayload.attribution` (single object) becomes an `attributions` map keyed by `source`. The pages read the credit line from the scores actually shown.

### Rendering

These rules apply to the pilot. Terminal-Bench is **descriptive only**:

- **Model page benchmark table** (`pages.ts:457`, `template.ts:2885`) shows the row with its agent and effort: "65.8% ± 3.1 · Claude Code, max · Terminal-Bench 4.1 (Laude Institute)".
- **Leader strip** (`leadingBenchmark()`, `template.ts:3046`): Terminal-Bench is **excluded**. With `stderr` null, the gate already rejects it, because the gate requires both models to publish a stderr. Keep it excluded explicitly anyway, so a later `stderr` backfill doesn't silently enrol it.
- **Compare page** (`pages.ts:952-956`): Terminal-Bench rows may appear in the table but are **excluded from the win count** and from the "X leads on N of M" verdict. A 62.4 vs 62.3 gap is not a win.
- **Citation**:
  - `pages.ts:551` and `pages.ts:1053` currently credit **every** score to Epoch under CC BY, and `pages.ts:1053` says "independently run". With a second source, both lines are false.
  - Render one credit per source present, and say "independently run" only for sources where that is true.
  - The `template.ts:3351` client citation needs the same change.
- **Quality column** stays GPQA Diamond. Unchanged.

### Out of scope, filed separately

- **Pre-existing: the compare page counts any `>` as a win for Epoch scores too** (`pages.ts:955-956`). Epoch publishes stderr, so these could be gated today. This is the same class of bug as the leader strip before the 2σ gate was added. It deserves its own small PR, independent of this pilot.
- Any further Mei-listed benchmark (Vals AI, Scale, Cursor, …). Each needs its own reuse check and data endpoint. Use Mei's list to find candidates, never as the data source.

## Tests (`npm test`)

Stubs must derive behaviour from their input, not hardcode the answer (CLAUDE.md).

- Mapping: `DeepSeek V4.1 Flash 1017` maps to `-1017`, never to the undated id. An unknown label goes to `unmapped[]`.
- Merge: a Terminal-Bench fetch failure leaves the previous Terminal-Bench KV in place while Epoch updates, and the reverse.
- Gate: a Terminal-Bench row never wins `leadingBenchmark()`, even with a large gap.
- Compare: Terminal-Bench rows are excluded from `aWins`/`bWins`.
- Citation: a page showing only Epoch scores says Epoch/CC BY. A page showing both credits both. Nothing credits Terminal-Bench to Epoch.

## Done when

- Open questions 1–3 have written answers in this file.
- `/api/benchmarks` carries Terminal-Bench rows with `agent`, `variant`, `ci95` and a `source`/`sourceUrl` per row, and its `attributions` lists both sources.
- On prod, the Fable 5.2 and DeepSeek V4.1 Flash 1017 model pages show their Terminal-Bench row with agent and effort. The Fable 5.2 vs Opus 5.5 compare page does not count Terminal-Bench as a win for either.
- Deploy, then wait for propagation, then refresh, then verify, per CLAUDE.md. The probe is the new `attributions` key in `/api/benchmarks`, which only the new code emits.
