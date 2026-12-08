# QA + competitive gap report: token.app

- **Date**: 2026-12-08 (UTC). **Target**: https://token.app (prod `b6f177fa`, main `e0cf330`). **Mode**: Full, report-only (/qa-only), no fixes.
- **Driver**: gstack headless Chromium (`$B`), 1440x900 desktop + 390x844 mobile, light and dark. Plus `curl` route checks and one read-only D1 query.
- **Competitors**: artificialanalysis.ai, openrouter.ai, pricepertoken.com, llm-prices.com, llm-stats.com, models.dev, helicone.ai/llm-cost. Surveyed by text extraction (WebFetch), **not** in a real browser: their interactive widgets, mobile and dark mode are unverified.
- Screenshots were kept locally only (`.gstack/qa-reports/`, gitignored).

## Charters

| Feature | Expected | Result |
|---|---|---|
| Home table: search, sort, filters, provider pills | Find and rank models correctly | 4 bugs (F5, F6, F9, F13) |
| Price vs Quality chart, leader strip | Honest, gated claims | OK |
| Rankings: usage chart, LLM leaderboard, task treemap, apps 24H/7D/30D | Readable, linked, correct periods | 3 bugs (F3, F4, F10); period toggles OK; 30D category gate works as designed |
| Subscriptions | Current plans, monthly vs annual | OK on prices; stale model copy (F2) |
| Model page `/model/claude-opus-5.5` | Pricing, hosts, benchmarks, alternatives | 2 bugs (F1, F2) |
| Compare `/compare/a-vs-b` | Gated wins, related pairs | Wins gated OK; F11 |
| Provider, About, API, OpenAPI, sitemap | 200 | All 200 |
| Unknown slugs | Clear not-found | F12 (soft 404) |
| Image/Video/Audio/Embeddings tabs | Per-unit prices | OK; minor formatting (P3) |
| Mobile | Prices visible | F7 |
| Dark mode | Legible | OK |
| Console errors | None | None on any page |
| Performance | Fast | TTFB 374 ms, load 849 ms, 157 KB HTML, 16k DOM nodes |

## Findings: what to fix

### P1: credibility (the site's own rules are broken)

**F1. "Cheaper models that score at least as well" is not significance-gated.** `/model/claude-opus-5.5` lists MiniMax M3 (90.9%) and GLM 5.3 (90.9%) as at least as good as Opus 5.5 (90.6% ±1.9) on GPQA Diamond, which is saturated. The FAQ then says "Yes, 5 models … cost less … and score at least as high", cheapest $0.065. That is the same coin-flip claim #91 removed from compare pages, and it is in indexed FAQ copy. Fix: apply `benchWinner`'s 2σ gate, or reword to "statistically tied or better" and drop the FAQ "Yes".

**F2. "Subscriptions that include Claude Opus 5.5" shows only `Claude Code · from —/mo`.** The price renders as a dash, and Claude Pro/Max are missing because the Claude.ai entry's copy still names "Opus 5, Sonnet 5, and Fable 5.1" (API side is 5.5 / 5.5 / 5.2). Fix the `—/mo` render and refresh model names in `subscriptions.ts` (then deploy, propagate, refresh).

**F3. Rankings show raw slugs and dead ends.** LLM leaderboard, market-share legend and task-treemap lists read `deepseek-v4.1-flash`, `glm-5.3-flash`, `claude-opus-5.5`. None of the rows link to `/model/…`. Every other surface uses display names. Fix: map through the catalogue name and link the row.

**F4. Token-usage chart ends in a partial week.** The last bar (week of Dec 7) holds one day and looks like usage crashed ~90% . Fix: drop or hatch/label the in-progress bucket.

### P2: usability

**F5. Sorting Input or Output ascending puts "Varies" (Auto Router, Auto Code, Pareto Latest) at the top.** Someone sorting for cheapest sees routers first. Sink non-numeric prices in both directions.

**F6. Two identical "Meta" provider pills** (`data-provider="meta"` 10 and `"meta-llama"` 7). Merge, or label them apart.

**F7. Mobile table hides prices.** At 390px the visible columns are Model, Released, Context; Input/Output/Blended are off-screen behind a horizontal scroll, and names truncate . Put price first on mobile or use a card layout.

**F8. Column headers do not stick** on a 470-row table; scrolled down, the six numeric columns are indistinguishable (`scrolled-header.png`).

**F9. Search, filters and sort are not in the URL.** `/?q=claude` is ignored and typing doesn't update the URL, so "cheapest vision models" can't be shared or bookmarked. Search also has no normalization: `gpt6` returns 0, `gpt-6` returns 28.

**F10. Market-share legend is hard to read.** Claude Opus 5.5 and Kimi K3.1 Pro are both purple; GLM, GPT-6 Luna and MiniMax are near-identical magentas. At 1Y every delta equals the share (▲36.8pp for 36.8%), which says nothing.

**F11. Compare page "Related comparisons" are the newest models, not peers.** Opus 5.5 vs GPT-6.2 Astra suggests "vs Tinsel Alpha", "vs Flint 1.1 (free)". The model page already picks good peers (Gemini 4 Neon, Qwen4 Max); reuse that. Also: the reversed pair URL is self-canonical (duplicate content), and the compare table drops the ‡ markers that the home table shows for Astra.

**F12. Unknown `/model/x` and `/compare/x-vs-y` 302 to the home page** with no message. Return a 404 page with search.

**F13. First click on Quality sorts worst-first** (Gemma 3 4B at 23.2%). Default Quality and Released to descending.

### P3: polish / data
- Image prices mix precisions (`$0.01`, `$0.0184`, `$0.007`).
- Video row "mischief 1" from provider "TBC".
- DeepSeek V4.1 Flash 1017 (batch) input $0.035 is higher than the standard $0.020. Probably the time-window headline, but users will read it as batch being dearer. Verify.
- Context shows `1.0M` and `1M` side by side for different exact values.
- Hero and filters repeat above Subscriptions and Rankings, pushing their content below the fold.

## Competitive gaps: where we're way behind

Corrected against what token.app already has (the survey listed cached-price column, open-source filter, reasoning filter, non-text tabs and freshness as gaps; we have all of them).

| # | Gap | Who has it | Effort |
|---|---|---|---|
| G1 | **Cost calculator**: type input/cached/output tokens (or requests/day), get $ per model, sortable, shareable | llm-prices.com, Helicone; AA's "Cost per Task" | Small: client-side, data already here |
| G2 | **Speed: tokens/s, time-to-first-token, latency** | Artificial Analysis, llm-stats | Large: OpenRouter's latency fields are null, needs our own probes or a licensed source |
| G3 | **Quality coverage**: only 118 of 470 models have any score; SWE-bench covers 28. Competitors show composite intelligence, coding and agentic indexes on most rows | AA, llm-stats, pricepertoken | Medium-large; Terminal-Bench pilot (#90) is a start |
| G4 | **Multi-model compare (pick 3+ from the table)**; ours is pairs only and can't be started from the table | llm-stats, llm-prices | Small-medium |
| G5 | **Capability filters**: tool calling, structured output, web search, PDF input, caching | pricepertoken (with counts), models.dev | Small: OpenRouter `supported_parameters` already carries most |
| G6 | **Image/video quality** (arena Elo); we show price only | AA, llm-stats | Medium (licensing) |
| G7 | **MCP server** for agents; we have JSON API + OpenAPI only | pricepertoken, llm-stats | Small-medium |
| G8 | **New-release feed / newsletter / price-change alerts** | pricepertoken, llm-stats | Medium |

## Where we're ahead (none of the seven showed these)
Consumer subscription comparison, per-host price/uptime table, long-context and time-of-day pricing tiers, significance-gated benchmark claims, OpenRouter usage leaderboard + task-spend treemap + apps leaderboard, "View as of" history.

## Limits
- Competitor pages read as text only; their interactive tools, mobile and dark mode are unverified.
- One model page and one compare page probed in depth; F1/F2 likely repeat across pages (not swept).
- Audio and Embeddings tabs and the "View as of" picker were not exercised.
- No test framework gap: `npm test` exists (node:test).

## Second opinion: GPT-6.2 Astra (Codex consult, same day, source-only review at `e0cf330`)
- Confirmed F1, F2, F3, F5, F6, F8, F9, F11, F12, F13 from source; F4 and F7 need layout/data to verify.
- **F1 fix**: neither the 2σ gate nor "statistically tied" wording supports "as good"; non-inferiority needs a justified tolerance. Shipped its wording: "same or higher reported score", honest count, caveat (#93).
- **F2 is a data fix in `underlyingModels`, not description copy.** Also: "from" takes the cheapest tier across ALL tiers with no check that tier includes the model.
- **F10**: an unlisted model in an older week is assigned 0, so its share may be buried in Others and the "+Npp" delta is unsupported.
- **Missed by QA, now fixed**: "View as of" 7D/30D app totals trailed from now under a past timestamp (#93, midnight edge #94).
- **Missed by QA, still open**: compare page highlights the negative "Varies" sentinel as the cheaper rate; missing text-model prices would become $0/Free (none live today); slow double date change can race; homepage FAQ says the period toggle changes model rankings (it doesn't); compare labels a missing HF id "Proprietary".
- **Gaps, its order**: workload calculator (bigger than "small" once cache, long-context and time windows are honest) → evidenced capability filters (the tool-use heuristic at `fetchers.ts:172` is too loose to expose) → dated price-change history. Cut near-term: speed/TTFT, arena Elo, MCP.
