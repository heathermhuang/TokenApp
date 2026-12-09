import { MONO_LOGO_SLUGS, LOGO_ASSET_VERSION, PROVIDER_LOGOS } from './logos';
import { PROVIDERS, PROVIDER_ALIASES } from './providers';

import { FONT_PRELOAD, FONT_FACE_CSS } from './typeface';
import { siteNav, SITE_NAV_CSS } from './site-nav';
import { IMAGE_ASSET_VERSION } from './assets';
import { BENCH_LEAD_SIGMA } from './benchmarks';

export function getHtml(params: {
  initialModels?: string;
  initialSubscriptions?: string;
  initialRankings?: string;
  initialBenchmarks?: string;
  initialVideos?: string;
  initialMedia?: string;
  lastUpdated?: string | null;
}): string {
  const { lastUpdated = null } = params;

  // Which vendored marks are flat black and need inverting on the dark theme. Comes
  // from the generated asset module so the list cannot drift from the assets.
  const monoLogoSlugsLiteral = JSON.stringify(MONO_LOGO_SLUGS);
  const markLogoSlugsLiteral = JSON.stringify(Object.keys(PROVIDER_LOGOS).sort());
  const logoAssetVersionLiteral = JSON.stringify(LOGO_ASSET_VERSION);

  // Provider slug -> display name, for the client-side renderers.
  //
  // Derived from PROVIDERS at render time rather than hand-written, because a second
  // copy of ~45 vendor names is a copy that drifts: the xAI/SpaceXAI rename already
  // proved it, landing in providers.ts while five client renderers kept showing the
  // old label or a raw id prefix.
  //
  // Aliases are FOLDED IN here rather than resolved on the client. A retired slug and
  // its current one both map to the same display name, so the client is a plain lookup
  // with no alias logic to keep in sync. This is what covers the window after a vendor
  // rename where KV still holds the OLD providerId for up to 4h of edge cache -- the
  // stale id resolves to the NEW name instead of falling through to a raw slug.
  const providerNamesLiteral = JSON.stringify((() => {
    const names: Record<string, string> = {};
    for (const [slug, meta] of Object.entries(PROVIDERS)) names[slug] = meta.displayName;
    for (const [from, to] of Object.entries(PROVIDER_ALIASES)) {
      const target = PROVIDERS[to];
      if (target) names[from] = target.displayName;
    }
    return names;
  })());

  // Escape backticks and ${ in JSON data to avoid breaking the template literal
  function safeLiteral(s: string): string {
    return s.replace(/`/g, '\\`').replace(/\$\{/g, '\\${');
  }
  const initialModels = safeLiteral(params.initialModels ?? '[]');
  const initialSubscriptions = safeLiteral(params.initialSubscriptions ?? '[]');
  const initialRankings = safeLiteral(params.initialRankings ?? 'null');
  const initialBenchmarks = safeLiteral(params.initialBenchmarks ?? 'null');
  const initialVideos = safeLiteral(params.initialVideos ?? '[]');
  const initialMedia = safeLiteral(params.initialMedia ?? 'null');

  // Compute counts server-side for accurate meta tags and hero description
  const parsedModels = JSON.parse(params.initialModels ?? '[]') as Array<{
    providerId: string;
    id: string;
    name: string;
    inputPer1M?: number | null;
    outputPer1M?: number | null;
    contextWindow?: number | null;
    createdAt?: number | null;
    isDeprecated?: boolean;
    isFree?: boolean;
    provider?: string;
    outputModalities?: string[];
    timeWindows?: { inputPer1M: number | null }[] | null;
  }>;
  const modelCount = parsedModels.length;
  const providerCount = new Set(parsedModels.map(m => m.providerId)).size;

  function fmtPriceSsr(n: number | null | undefined): string {
    if (n === null || n === undefined) return 'varies';
    if (n === 0) return '$0.00';
    if (n < 0.01) return '<$0.01';
    if (n < 1) return '$' + n.toFixed(3);
    if (n < 10) return '$' + n.toFixed(2);
    return '$' + n.toFixed(1);
  }

  // ── Homepage FAQ ──────────────────────────────────────────────────────────────
  // Every model the FAQ names is picked from the catalogue, never by id. Hard-coded
  // ids fail silently: claude-3-5-sonnet (never in the catalogue) answered "varies",
  // and openai/gpt-4o, deepseek-chat and "Gemini 1.5 Pro" kept the FAQ describing
  // 2024 until 2026-11. A pick that finds nothing drops its question. One list feeds
  // both the visible <details> and the FAQPage JSON-LD, which had drifted apart.
  type FaqModel = (typeof parsedModels)[number];
  const listed = (m: FaqModel) =>
    !m.isDeprecated && !m.id.startsWith('~') && !m.id.endsWith(':free') && !/batch/i.test(m.id + ' ' + m.name);
  const textOnly = (m: FaqModel) => (m.outputModalities ?? ['text']).every(o => o === 'text');
  const priced = (m: FaqModel) =>
    m.inputPer1M != null && m.inputPer1M > 0 && m.outputPer1M != null && m.outputPer1M >= 0;
  const newest = (ms: FaqModel[]) => ms.sort((a, b) => (b.createdAt ?? 0) - (a.createdAt ?? 0))[0];
  const shortName = (m: FaqModel) => m.name.replace(/^[^:]+: /, '');
  const fmtCtxSsr = (n: number) =>
    n >= 1_000_000 ? +(n / 1_000_000).toFixed(2) + 'M' : Math.round(n / 1000) + 'K';
  const andList = (xs: string[]) =>
    xs.length < 3 ? xs.join(' and ') : xs.slice(0, -1).join(', ') + ' and ' + xs[xs.length - 1];

  // "Newest", not "flagship": the newest OpenAI release is not always the priciest
  // tier (GPT-6.1 Terra Pro shipped at half Sol Pro's price), and newest is a claim
  // the data can back.
  const openai = newest(parsedModels.filter(m =>
    m.id.startsWith('openai/') && listed(m) && textOnly(m) && priced(m) &&
    !/mini|nano|oss|codex|search|deep-research/i.test(m.id)));
  const deepseek = newest(parsedModels.filter(m =>
    m.id.startsWith('deepseek/') && listed(m) && textOnly(m) && priced(m)));
  const claudeSonnet = newest(parsedModels.filter(m =>
    m.id.startsWith('anthropic/') && /sonnet/i.test(m.name) && listed(m) && m.inputPer1M != null));
  // Routers (openrouter/auto, typesafe/jev-router) carry the -1 price sentinel and
  // a 2M "context" that is just their largest backend's; they are not models.
  const longest = parsedModels
    .filter(m => listed(m) && m.providerId !== 'openrouter' && (m.inputPer1M ?? 0) >= 0 && m.contextWindow)
    .sort((a, b) => (b.contextWindow ?? 0) - (a.contextWindow ?? 0))
    .slice(0, 3);
  const freeModels = parsedModels.filter(m => m.isFree && !m.isDeprecated && m.providerId !== 'openrouter');
  const freeProviders = Object.entries(
    freeModels.reduce<Record<string, number>>((acc, m) => {
      const p = m.provider || m.providerId;
      acc[p] = (acc[p] ?? 0) + 1;
      return acc;
    }, {}),
  ).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([p]) => p);

  const blend3to1 = (m: FaqModel) => (m.inputPer1M ?? 0) * 0.75 + (m.outputPer1M ?? 0) * 0.25;
  const timesCheaper = (r: number) => (r >= 10 ? String(Math.round(r)) : r.toFixed(1)) + '×';
  function deepseekVerdict(ds: FaqModel, oa: FaqModel): string {
    const r = blend3to1(oa) / blend3to1(ds);
    if (r >= 1.5) return ` At a 3:1 input-to-output mix, that makes DeepSeek about ${timesCheaper(r)} cheaper.`;
    if (r <= 1 / 1.5) return ` At a 3:1 input-to-output mix, that makes OpenAI's model about ${timesCheaper(1 / r)} cheaper.`;
    return ' At a 3:1 input-to-output mix, the two cost about the same.';
  }

  // A time-windowed model has no single price, and its headline can be the PEAK
  // (DeepSeek V4.1 Flash 1017 is half price most of the week). Direction-neutral.
  const timeNote = (m: FaqModel) => {
    const ins = (m.timeWindows ?? []).map(w => w.inputPer1M).filter((p): p is number => p != null);
    if (!ins.length || m.inputPer1M == null) return '';
    const lo = Math.min(m.inputPer1M, ...ins), hi = Math.max(m.inputPer1M, ...ins);
    return ` ${shortName(m)}'s price changes by time of day, from ${fmtPriceSsr(lo)} to ${fmtPriceSsr(hi)} per 1M input tokens; the figure above is its standard rate.`;
  };

  const faqs: { q: string; a: string }[] = [];
  if (openai) faqs.push({
    q: `How much does ${shortName(openai)} cost per 1M tokens?`,
    a: `${shortName(openai)}, OpenAI's newest model, costs ${fmtPriceSsr(openai.inputPer1M)} per 1M input tokens and ${fmtPriceSsr(openai.outputPer1M)} per 1M output tokens${openai.contextWindow ? `, with a ${fmtCtxSsr(openai.contextWindow)}-token context window` : ''}. These prices are sourced from OpenRouter and updated hourly. Always verify with OpenAI's official pricing page before billing decisions.${timeNote(openai)}`,
  });
  if (claudeSonnet) faqs.push({
    q: `How much does ${shortName(claudeSonnet)} cost per 1M tokens?`,
    a: `${shortName(claudeSonnet)}, Anthropic's newest Sonnet, costs ${fmtPriceSsr(claudeSonnet.inputPer1M)} per 1M input tokens and ${fmtPriceSsr(claudeSonnet.outputPer1M)} per 1M output tokens${claudeSonnet.contextWindow ? `, with a ${fmtCtxSsr(claudeSonnet.contextWindow)}-token context window` : ''}.${timeNote(claudeSonnet)}`,
  });
  faqs.push({
    q: 'What is a token in AI models?',
    a: 'A token is a chunk of text processed by an AI language model. In English, roughly 1 token equals 4 characters or 0.75 words. AI APIs charge separately for input tokens (your prompt) and output tokens (the model\'s response). Prices are quoted per 1 million tokens ($/1M). A typical ChatGPT-length exchange uses 300–500 tokens total.',
  });
  if (deepseek && openai) faqs.push({
    q: 'How does DeepSeek compare in price to OpenAI?',
    a: `${shortName(deepseek)}, DeepSeek's newest model, costs ${fmtPriceSsr(deepseek.inputPer1M)} per 1M input tokens and ${fmtPriceSsr(deepseek.outputPer1M)} per 1M output tokens. ${shortName(openai)}, OpenAI's newest, costs ${fmtPriceSsr(openai.inputPer1M)} and ${fmtPriceSsr(openai.outputPer1M)}.${deepseekVerdict(deepseek, openai)}${timeNote(deepseek)}${timeNote(openai)}`,
  });
  if (freeModels.length) faqs.push({
    q: 'What is the cheapest AI API available?',
    a: `${freeModels.length} model${freeModels.length === 1 ? ' is' : 's are'} free to call right now ($0 per token), from providers including ${andList(freeProviders)}. Use the "Free" filter tab in the table above to see them all. Free tiers come and go, so check token.app for the latest pricing.`,
  });
  // Video is priced per second, not per token. The range is at 720p, the resolution
  // most video models list; a price with no named resolution stays out of it (Veo
  // 3.1's unnamed rate is its 1080p one). The clip figure counts only models that
  // offer an 8-second clip — the cheapest 720p model today maxes out at 5, and a max
  // of 10 is not enough either (Wan 2.6 offers 5 or 10 only).
  const parsedVideos = JSON.parse(params.initialVideos ?? '[]') as Array<{
    name: string; provider: string; perSecond: Record<string, number>; durations?: number[];
  }>;
  const at720 = parsedVideos
    .filter(v => v.perSecond?.['720p'] != null)
    .sort((a, b) => a.perSecond['720p'] - b.perSecond['720p']);
  const clipCapable = at720.filter(v => (v.durations ?? []).includes(8));
  const fmtVideo = (n: number) => '$' + (n < 0.1 ? n.toFixed(3) : n.toFixed(2));
  if (at720.length >= 2) {
    const lo = at720[0], hi = at720[at720.length - 1];
    const clip = clipCapable.length >= 2
      ? ` An 8-second 720p clip costs from ${fmtVideo(8 * clipCapable[0].perSecond['720p'])} (${clipCapable[0].name}) to ${fmtVideo(8 * clipCapable[clipCapable.length - 1].perSecond['720p'])} (${clipCapable[clipCapable.length - 1].name}).`
      : '';
    faqs.push({
      q: 'How much does AI video generation cost?',
      a: `Video models are priced per second of video, not per token. At 720p without audio, the ${at720.length} video models with a published 720p rate run from ${fmtVideo(lo.perSecond['720p'])} per second (${lo.name}, ${lo.provider}) to ${fmtVideo(hi.perSecond['720p'])} per second (${hi.name}, ${hi.provider}).${clip} Some models charge extra for audio; the Video tab compares every model by resolution.`,
    });
  }
  faqs.push({
    q: 'How often are token prices updated?',
    a: 'token.app refreshes pricing data every hour by automatically fetching from OpenRouter and official provider pricing pages. The "Updated" timestamp at the top of the table shows when data was last refreshed. Prices can change without notice — always confirm critical pricing with the official provider.',
  }, {
    q: 'What is the difference between input and output token pricing?',
    a: 'Input tokens are the text you send to the model (your prompt, context, examples). Output tokens are the text the model generates in response. Output tokens typically cost 3–5× more than input tokens because generating text requires more compute than reading it. When optimising costs, reducing your prompt length and caching repeated context can significantly lower your bill.',
  });
  if (longest.length) faqs.push({
    q: 'Which AI model has the largest context window?',
    a: `The largest context windows on token.app right now belong to ${andList(longest.map(m => `${shortName(m)} (${fmtCtxSsr(m.contextWindow!)} tokens)`))}. Larger context windows allow processing longer documents, conversations, and codebases in a single request.`,
  });
  faqs.push({
    q: 'Which AI models and agents are most popular right now?',
    a: 'The Rankings tab shows real-time usage leaderboards for AI models and agents, sourced from OpenRouter. You can filter by time period — 24H (daily), 7D (weekly), or 30D (monthly) — to see which models are trending and which AI-powered apps and agents are consuming the most tokens. Rankings update hourly.',
  });

  // Model names come from OpenRouter, so they are escaped for each place they land.
  const escFaq = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const faqItemsHtml = faqs.map(f => `    <details class="faq-item">
      <summary>${escFaq(f.q)}</summary>
      <p>${escFaq(f.a)}</p>
    </details>`).join('\n');
  const faqJsonLd = JSON.stringify({
    '@context': 'https://schema.org',
    '@type': 'FAQPage',
    mainEntity: faqs.map(f => ({ '@type': 'Question', name: f.q, acceptedAnswer: { '@type': 'Answer', text: f.a } })),
  }, null, 2).replace(/</g, '\\u003c');

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>token.app — AI Token &amp; Subscription Pricing</title>
  <meta name="description" content="Real-time AI model token pricing, subscription costs, and usage rankings. Compare ${modelCount}+ models from ${providerCount}+ providers including OpenAI, Anthropic, Google, Meta, and more. See which models and AI agents are trending by daily, weekly, and monthly usage." />
  <meta property="og:title" content="token.app — AI Pricing Tracker" />
  <meta property="og:description" content="Real-time token pricing and usage rankings for ${modelCount}+ AI models. Compare costs, context windows, subscriptions, and see trending models and agents by 24H/7D/30D usage." />
  <meta property="og:type" content="website" />
  <meta property="og:url" content="https://token.app/" />
  <meta property="og:site_name" content="token.app" />
  <meta property="og:image" content="https://token.app/og.png?v=3" />
  <meta property="og:image:width" content="1200" />
  <meta property="og:image:height" content="630" />
  <meta name="twitter:card" content="summary_large_image" />
  <meta name="twitter:title" content="token.app — AI Pricing Tracker" />
  <meta name="twitter:description" content="Real-time token pricing and usage rankings for ${modelCount}+ AI models. Compare costs, context windows, subscriptions, and see trending models and agents by 24H/7D/30D usage." />
  <meta name="twitter:image" content="https://token.app/og.png?v=3" />
  <meta name="author" content="Measurable AI" />
  <link rel="canonical" href="https://token.app/" />
  <link rel="icon" href="data:image/svg+xml,<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 100 100'><text y='.9em' font-size='90'>🔷</text></svg>" />
  <script>(function(){var t=localStorage.getItem('theme')||(window.matchMedia('(prefers-color-scheme: light)').matches?'light':'dark');document.documentElement.setAttribute('data-theme',t);})();</script>
  <script type="application/ld+json">
  {
    "@context": "https://schema.org",
    "@type": "Dataset",
    "name": "AI Model Token Pricing Dataset",
    "description": "Real-time token pricing for ${modelCount}+ AI language models from ${providerCount}+ providers including OpenAI, Anthropic, Google, Meta, Mistral, and DeepSeek. Updated hourly.",
    "url": "https://token.app/",
    "creator": {
      "@type": "Organization",
      "name": "Measurable AI",
      "url": "https://measurable.ai/"
    },
    "license": "https://measurable.ai/en-US/termsOfUse",
    "keywords": ["AI pricing", "LLM tokens", "API cost", "language models", "GPT", "Claude", "Gemini", "token pricing", "AI model rankings", "AI usage leaderboard", "most popular AI models", "AI agent rankings"],
    "measurementTechnique": "Automated hourly fetching from provider APIs and OpenRouter",
    "variableMeasured": ["input token price", "output token price", "context window", "model availability", "token usage volume", "request volume"]
  }
  </script>
  <script type="application/ld+json">
  ${faqJsonLd}
  </script>
  <!-- Google tag (gtag.js) -->
  <script async src="https://www.googletagmanager.com/gtag/js?id=G-Z59RHGWMWD"></script>
  <script>
    window.dataLayer = window.dataLayer || [];
    function gtag(){dataLayer.push(arguments);}
    gtag('js', new Date());
    var tokenAnalyticsChoice = null;
    try { tokenAnalyticsChoice = localStorage.getItem('cookie_consent'); } catch (_) {}
    window.tokenAnalyticsAllowed = ['token.app', 'www.token.app', 'token-app.measurable.workers.dev'].includes(location.hostname) && tokenAnalyticsChoice !== 'declined' && navigator.doNotTrack !== '1' && navigator.globalPrivacyControl !== true;
    window['ga-disable-G-Z59RHGWMWD'] = !window.tokenAnalyticsAllowed;
    gtag('consent', 'default', { analytics_storage: window.tokenAnalyticsAllowed ? 'granted' : 'denied', ad_storage: 'denied', ad_user_data: 'denied', ad_personalization: 'denied' });
    gtag('config', 'G-Z59RHGWMWD', { allow_google_signals: false, allow_ad_personalization_signals: false, page_location: location.origin + location.pathname, page_referrer: '' });
  </script>
  ${FONT_PRELOAD}
  <style>
${FONT_FACE_CSS}
    *, *::before, *::after { box-sizing: border-box; margin: 0; padding: 0; }

    :root {
      color-scheme: dark;
      --bg: #0a0a0a;
      --surface: #111111;
      --surface2: #191919;
      --border: #1f1f1f;
      --border2: #2e2e2e;
      --text: #ededed;
      --text2: #a1a1a1;
      --text3: #8b8b8b;
      --accent: #ffb224; --on-accent: #0a0a0a;
      --accent-dim: rgba(255,178,36,0.14);
      --green: #3dd68c;
      --yellow: #eab308;
      --orange: #f97316;
      --red: #ef4444;
      --radius: 8px;
      --radius-sm: 5px;
      --nav-bg: rgba(10,10,10,0.85);
      --shadow-sm: 0 1px 3px rgba(0,0,0,0.3);
      --shadow-md: 0 4px 16px rgba(0,0,0,0.4);
    }

    html[data-theme="light"] {
      color-scheme: light;
      --bg: #fafafa;
      --surface: #ffffff;
      --surface2: #f2f2f2;
      --border: #e6e6e6;
      --border2: #d1d1d1;
      --text: #171717;
      --text2: #454545;
      --text3: #666666;
      --accent: #b45309; --on-accent: #ffffff;
      --accent-dim: rgba(180,83,9,0.1);
      --green: #15803d;
      --yellow: #a16207;
      --orange: #c2410c;
      --red: #b91c1c;
      --nav-bg: rgba(250,250,250,0.88);
      --shadow-sm: 0 1px 3px rgba(0,0,0,0.08);
      --shadow-md: 0 4px 16px rgba(0,0,0,0.12);
    }

    html { scroll-behavior: smooth; }

    button, input, select, textarea { font-family: inherit; }

    body {
      font-family: var(--font);
      background: var(--bg);
      color: var(--text);
      font-size: 14px;
      line-height: 1.5;
      min-height: 100vh;
      font-variant-numeric: tabular-nums;
      -webkit-font-smoothing: antialiased;
      -moz-osx-font-smoothing: grayscale;
    }

${SITE_NAV_CSS}

    /* Smooth theme transition */
    html { transition: background 0.2s, color 0.2s; }
    body, nav, .hero, table, .sub-card, .modal-content, .consent-bar, footer {
      transition: background-color 0.2s, border-color 0.2s, color 0.2s;
    }

    /* ── Hero ─────────────────────────────────────────────────────────────── */
    .hero {
      padding: 56px 24px 0;
      max-width: 1200px;
      margin: 0 auto;
    }

    .hero h1 {
      font-size: clamp(34px, 4.6vw, 56px);
      font-weight: 600;
      letter-spacing: -0.04em;
      line-height: 1.04;
      color: var(--text);
      text-wrap: balance;
    }

    .hero h1 span { color: var(--text3); white-space: nowrap; }

    .hero p {
      margin-top: 14px;
      font-size: 16px;
      line-height: 1.5;
      color: var(--text2);
      max-width: 620px;
    }

    /* ── Superlative strip ────────────────────────────────────────────────── */
    /* One ruled strip, a column per pick, each led by its one number. --sup-n is
       set by renderSuperlatives(), so three to five picks always share one row. */
    .superlatives {
      display: grid;
      grid-template-columns: repeat(var(--sup-n, 3), minmax(0, 1fr));
      margin-top: 40px;
      border-top: 1px solid var(--border);
      border-bottom: 1px solid var(--border);
    }
    .sup {
      display: block;
      padding: 20px 24px 22px;
      color: inherit;
      text-decoration: none;
    }
    .sup:first-child { padding-left: 0; }
    .sup + .sup { border-left: 1px solid var(--border); }
    body[data-view]:not([data-view="api"]) .superlatives { display: none; }
    .sup:hover .sup-v { text-decoration: underline; text-underline-offset: 3px; }
    .sup:focus-visible { outline: 2px solid var(--accent); outline-offset: -2px; }
    .sup-k { display: block; font-family: var(--mono); font-size: 12px; font-weight: 500; color: var(--accent); }
    .sup-big {
      display: block; margin-top: 10px;
      font-family: var(--mono); font-size: 30px; font-weight: 500;
      letter-spacing: -0.03em; line-height: 1; color: var(--text);
    }
    .sup-big.is-price { color: var(--green); }
    .sup-v { display: block; margin-top: 10px; font-size: 14px; font-weight: 600; color: var(--text); line-height: 1.3; }
    .sup-m { display: block; margin-top: 2px; font-size: 13px; color: var(--text2); }
    @media (max-width: 768px) {
      .superlatives { grid-template-columns: 1fr 1fr; margin-top: 28px; }
      .sup { padding: 16px 16px 18px; }
      .sup:nth-child(odd) { padding-left: 0; border-left: 0; }
      .sup:nth-child(even) { border-left: 1px solid var(--border); }
      .sup:nth-child(n+3) { border-top: 1px solid var(--border); }
      .sup:last-child:nth-child(odd) { grid-column: 1 / -1; }
      .sup-big { font-size: 24px; }
    }

    /* ── Controls ─────────────────────────────────────────────────────────── */
    .controls {
      max-width: 1200px;
      margin: 0 auto;
      padding: 32px 24px 16px;
    }

    /* ── Quality column ─────────────────────────────────────────────────── */
    .q-score { display:flex; align-items:center; gap:8px; font-variant-numeric:tabular-nums; }
    .q-bar {
      position:relative; display:block; width:46px; height:5px; flex:none;
      background:var(--surface2); border-radius:3px; overflow:hidden;
    }
    .q-fill { position:absolute; inset:0 auto 0 0; background:var(--accent); border-radius:3px; }
    .q-num { font-size:12px; color:var(--text); }
    .q-none { color:var(--text3); }

    /* ── Price vs quality scatter ───────────────────────────────────────── */
    .pareto-shell { padding-bottom: 24px; }
    .pareto-header {
      display:flex; align-items:flex-start; justify-content:space-between;
      gap:12px; flex-wrap:wrap;
    }
    /* Six benchmark labels overflow the card on a phone — scroll the toggle
       rather than letting it push past the panel edge. */
    #pareto-bench-toggle { max-width:100%; overflow-x:auto; flex-wrap:nowrap; }
    #pareto-bench-toggle .period-btn { white-space:nowrap; }
    @media (max-width: 700px) {
      .pareto-header { flex-direction:column; align-items:stretch; }
    }
    .pareto-wrap { position:relative; width:100%; overflow-x:auto; overflow-y:hidden; padding:8px 12px 0; box-sizing:border-box; }
    .pareto-svg { display:block; width:100%; min-width:520px; height:auto; }
    .pareto-axis { stroke:var(--border); stroke-width:1; }
    .pareto-grid { stroke:var(--border); stroke-width:1; stroke-dasharray:2 4; opacity:0.55; }
    .pareto-tick { fill:var(--text3); font-size:10px; }
    .pareto-axis-label { fill:var(--text2); font-size:11px; font-weight:500; }
    .pareto-frontier { fill:none; stroke:var(--green); stroke-width:1.5; stroke-dasharray:4 3; opacity:0.75; }
    /* Outline every dot: several provider colours are near-white and disappear
       against the light-theme surface without it. */
    .pareto-dot { cursor:pointer; transition:r 0.12s ease; stroke:var(--border2); stroke-width:0.75; }
    .pareto-dot:hover { r:7; }
    .pareto-dot.on-frontier { stroke:var(--green); stroke-width:2; }
    .pareto-label { fill:var(--text2); font-size:9.5px; pointer-events:none; }
    .pareto-tip {
      position:absolute; pointer-events:none; opacity:0; transition:opacity 0.1s ease;
      background:var(--surface2); border:1px solid var(--border2); border-radius:var(--radius-sm);
      padding:8px 10px; font-size:12px; color:var(--text); box-shadow:var(--shadow-md); z-index:5; max-width:250px;
    }
    .pareto-tip.show { opacity:1; }
    .pareto-tip .pt-name { font-weight:600; margin-bottom:3px; }
    .pareto-tip .pt-row { color:var(--text2); font-size:11px; }
    .pareto-tip .pt-best { color:var(--green); font-size:11px; margin-top:4px; }
    .pareto-credit { padding:10px 16px 14px; font-size:11px; color:var(--text3); line-height:1.5; }
    .pareto-credit a { color:var(--text2); }

    /* One toolbar: search, the type filter, then providers and the benchmark. */
    .toolbar {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 10px;
    }
    .toolbar-end { display: flex; align-items: center; gap: 10px; margin-left: auto; }

    .filter-row {
      display: flex;
      gap: 6px;
      flex-wrap: wrap;
      align-items: center;
    }
    .provider-row { margin-top: 12px; }
    .provider-row[hidden] { display: none; }

    .search-wrap {
      position: relative;
      flex: 0 1 240px;
      min-width: 180px;
    }

    .search-icon {
      position: absolute;
      left: 11px; top: 50%;
      transform: translateY(-50%);
      color: var(--text3);
      pointer-events: none;
    }

    #search {
      width: 100%;
      height: 34px;
      padding: 0 12px 0 32px;
      background: var(--surface);
      border: 1px solid var(--border2);
      border-radius: 8px;
      color: var(--text);
      font-size: 13px;
      outline: none;
      transition: border-color 0.15s;
    }

    #search:focus { border-color: var(--accent); }
    #search::placeholder { color: var(--text3); }

    .tool-btn, .tool-select select {
      height: 34px;
      padding: 0 12px;
      background: var(--surface);
      border: 1px solid var(--border2);
      border-radius: 8px;
      color: var(--text);
      font-size: 13px;
      font-weight: 500;
      cursor: pointer;
      transition: border-color 0.15s, color 0.15s;
    }
    .tool-btn { display: inline-flex; align-items: center; gap: 8px; white-space: nowrap; }
    .tool-btn:hover, .tool-select select:hover { border-color: var(--text3); }
    .tool-btn.active { border-color: var(--accent); color: var(--accent); }
    .tool-btn:focus-visible, .tool-select select:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
    .tool-select { position: relative; display: inline-flex; }
    .tool-select select { appearance: none; -webkit-appearance: none; padding-right: 32px; }
    .tool-select::after, .caret {
      content: '';
      width: 6px; height: 6px;
      border-right: 1.5px solid var(--text3);
      border-bottom: 1.5px solid var(--text3);
      transform: translateY(-2px) rotate(45deg);
    }
    .caret { display: inline-block; }
    .tool-select::after { position: absolute; right: 13px; top: 13px; pointer-events: none; }
    .tool-btn[aria-expanded="true"] .caret { transform: translateY(1px) rotate(225deg); }

    .filter-group {
      display: flex;
      gap: 5px;
      flex-wrap: wrap;
    }

    .filter-pill {
      height: 30px;
      padding: 0 11px;
      background: var(--surface);
      border: 1px solid var(--border2);
      border-radius: 999px;
      color: var(--text2);
      font-size: 13px;
      cursor: pointer;
      transition: all 0.15s;
      white-space: nowrap;
      user-select: none;
      display: inline-flex;
      align-items: center;
      gap: 6px;
    }

    .filter-pill:hover { border-color: var(--text3); color: var(--text); }

    .filter-pill.active {
      background: var(--accent-dim);
      border-color: var(--accent);
      color: var(--accent);
    }

    /* ── Category Tabs ─────────────────────────────────────────────────────── */
    .cat-tabs {
      display: flex;
      gap: 6px;
      flex-wrap: wrap;
    }

    .cat-tab {
      padding: 5px 12px;
      background: var(--surface);
      border: 1px solid var(--border2);
      border-radius: 6px;
      color: var(--text2);
      font-size: 13px;
      font-weight: 500;
      white-space: nowrap;
      cursor: pointer;
      transition: color 0.15s, background-color 0.15s, border-color 0.15s;
    }

    .cat-tab:hover { color: var(--text); }
    .cat-tab.active { background: var(--text); border-color: var(--text); color: var(--bg); }
    .cat-tab:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }

    /* Segmented: one well, the chosen segment lifted out of it. Scrolls inside
       itself rather than wrapping, so it stays one control at every width. */
    .cat-tabs.seg {
      gap: 2px;
      padding: 3px;
      background: var(--surface2);
      border-radius: 8px;
      flex-wrap: nowrap;
      overflow-x: auto;
      scrollbar-width: none;
      min-width: 0;
    }
    .cat-tabs.seg::-webkit-scrollbar { display: none; }
    .seg .cat-tab { border: 0; background: none; padding: 4px 11px; border-radius: 5px; }
    .seg .cat-tab:hover { color: var(--text); }
    .seg .cat-tab.active { background: var(--text); color: var(--bg); }

    .filter-label {
      font-size: 12px;
      font-weight: 600;
      color: var(--text3);
    }

    /* ── Table ─────────────────────────────────────────────────────────────── */
    .table-wrap {
      max-width: 1200px;
      margin: 0 auto;
      padding: 0 24px 48px;
    }

    .unit-note { color: var(--text3); opacity: 0.75; }

    /* The pricing table is the ONE section that outgrew the 1200px page container
       once the Cached column made it ten wide (#47): 1219px of columns in a 1152px
       content box. On desktop nothing clipped it, so the overflow widened the WHOLE
       PAGE and every section scrolled sideways, with Modalities entirely past the
       right edge. Three parts, all scoped to #api-section — .table-wrap also wraps
       the pareto chart and market-share, which fit and must stay aligned:

       1. overflow-x: auto, so at any width a too-wide table scrolls INSIDE itself and
          the page never does. Safe because the thead is not sticky (only the nav is).
       2. 10px instead of 12px horizontal cell padding on desktop: 40px across ten
          columns. Inside min-width: 769px because these ID selectors would otherwise
          outrank the mobile block's own 8px padding.
       3. From 1232px, let the section grow past 1200px — capped at 1296px rather than
          full-bleed, so the break-out reads as deliberate, not as a different page. */
    #api-section { overflow-x: auto; }
    @media (min-width: 769px) {
      #api-section tbody td,
      #api-section thead th:not([data-sort]),
      #api-section thead th .th-sort { padding-left: 10px; padding-right: 10px; }
    }

    /* Model type (Language | Video). Video is priced per second, not per token, so
       on the Video tab the token table, its filters, the price/quality chart and the
       picks step aside rather than share a column with a different unit. Driven by
       body[data-mtype] so switchView() and renderPareto() need not know about it. */
    .type-row { margin-bottom: 10px; }
    /* Capped at the row so five types scroll inside the control on a phone
       instead of widening the page. */
    .type-row .cat-tabs.seg, #media-subtabs { display: inline-flex; flex: 0 0 auto; max-width: 100%; }
    .type-count { color: var(--text3); margin-left: 2px; }
    #video-section, #media-section { display: none; overflow-x: auto; }
    body[data-mtype="video"]:not([data-view]) #video-section,
    body[data-mtype="video"][data-view="api"] #video-section { display: block; }
    /* Image, Audio and Embeddings share one table (#media-section). */
    body:is([data-mtype="image"], [data-mtype="audio"], [data-mtype="embeddings"]):not([data-view]) #media-section,
    body:is([data-mtype="image"], [data-mtype="audio"], [data-mtype="embeddings"])[data-view="api"] #media-section { display: block; }
    body[data-mtype]:not([data-mtype="language"]) #api-section,
    body[data-mtype]:not([data-mtype="language"]) #pareto-section,
    body[data-mtype]:not([data-mtype="language"]) .superlatives,
    body[data-mtype]:not([data-mtype="language"]) #cat-tabs,
    body[data-mtype]:not([data-mtype="language"]) .toolbar-end,
    body[data-mtype]:not([data-mtype="language"]) #provider-filters { display: none !important; }
    #video-section .table-meta, #media-section .table-meta { flex-wrap: wrap; gap: 4px 12px; }
    #video-section .other-rates, #media-section .other-rates { color: var(--text3); font-size: 12px; }
    #video-section .other-rates { white-space: nowrap; }
    #media-section .other-rates { min-width: 180px; }
    #media-subtabs { margin: 0 0 10px; }
    #media-subtabs[hidden] { display: none; }

    .table-meta {
      display: flex;
      justify-content: space-between;
      align-items: center;
      padding: 8px 0 10px;
      font-size: 12px;
      color: var(--text3);
    }

    .table-meta strong { color: var(--text2); }

    table {
      width: 100%;
      border-collapse: collapse;
      font-size: 13px;
    }

    thead th {
      text-align: left;
      padding: 10px 12px;
      font-size: 12px;
      font-weight: 500;
      color: var(--text3);
      border-bottom: 1px solid var(--border2);
      white-space: nowrap;
      user-select: none;
      transition: color 0.15s;
    }

    /* Sortable headers put a real <button> inside the th: the th carries aria-sort
       (which belongs on the cell), the button carries the activation. Sorting used to
       be a click handler on the th itself, which no keyboard can reach. The button
       takes over the cell's padding so the whole header stays a hit target. */
    thead th[data-sort] { padding: 0; }
    thead th .th-sort {
      display: block;
      width: 100%;
      padding: 10px 12px;
      font: inherit;
      color: inherit;
      letter-spacing: inherit;
      text-transform: inherit;
      background: none;
      border: 0;
      text-align: left;
      white-space: nowrap;
      cursor: pointer;
    }
    thead th .th-sort:focus-visible { outline: 2px solid var(--accent); outline-offset: -2px; }

    thead th:hover { color: var(--text2); }
    thead th.sorted { color: var(--accent); }

    thead th .sort-icon { margin-left: 4px; opacity: 0.5; }
    thead th.sorted .sort-icon { opacity: 1; }

    tbody tr {
      border-bottom: 1px solid var(--border);
      transition: background 0.1s;
    }

    tbody tr:hover { background: var(--surface); }

    tbody td {
      padding: 10px 12px;
      vertical-align: middle;
      line-height: 1.35;
    }
    td.num, th.num, thead th.num .th-sort { text-align: right; }

    td.model-cell {
      min-width: 200px;
      max-width: 280px;
    }

    .model-name {
      font-weight: 600;
      color: var(--text);
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
      max-width: 260px;
      display: block;
    }

    .model-provider {
      font-size: 12px;
      color: var(--text3);
      margin-top: 1px;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
      max-width: 260px;
      display: block;
    }

    /* The provider's mark, on a tile so flat and coloured marks sit at one weight. */
    .logo-tile {
      flex: none;
      width: 24px; height: 24px;
      display: grid; place-items: center;
      border-radius: 6px;
      background: var(--surface2);
    }
    .logo-tile .provider-logo { width: 14px; height: 14px; }
    .logo-tile:has(.provider-logo--initial) { background: none; }
    .logo-tile .provider-logo--initial { width: 100%; height: 100%; border-radius: 6px; }

    /* Mobile-only compact meta row (context + capability badges) */
    .mobile-meta {
      display: none;
    }

    .provider-chip {
      display: inline-flex;
      align-items: center;
      padding: 3px 8px;
      border-radius: 4px;
      font-size: 11px;
      font-weight: 500;
      white-space: nowrap;
    }

    .cache-dagger { color: var(--text3); font-size: 0.85em; margin-left: 2px; vertical-align: super; }

    .ctx {
      font-family: var(--mono);
      font-size: 13px;
      color: var(--text);
    }

    .released { color: var(--text3); white-space: nowrap; }

    /* Figures in mono. Only cheap reads in colour; a heat scale across every cell
       turned the table into noise, and the sort already answers "most expensive". */
    .price {
      font-family: var(--mono);
      font-size: 13px;
      font-weight: 400;
      white-space: nowrap;
      color: var(--text);
    }
    .price-blended { font-weight: 600; }

    .price-free { color: var(--green); }
    .price-cheap { color: var(--green); }
    .price-mid, .price-high, .price-expensive { color: var(--text); }

    html[data-theme="light"] .price-cheap { color: #16a34a; }

    /* Capability tags: one quiet outline for all of them. Colour is kept for the two
       that change a decision — free, and deprecated. */
    .badge {
      display: inline-flex;
      align-items: center;
      padding: 1px 6px;
      border: 1px solid var(--border2);
      border-radius: 4px;
      font-size: 11px;
      font-weight: 500;
      line-height: 16px;
      color: var(--text2);
      white-space: nowrap;
    }
    .badge-free { color: var(--green); border-color: color-mix(in srgb, var(--green) 40%, transparent); }
    .badge-deprecated { color: var(--text3); font-style: italic; }

    /* ── Provider logos ─────────────────────────────────────────────────── */
    .provider-chip { display: inline-flex; align-items: center; gap: 5px; }
    .provider-logo {
      width: 13px; height: 13px;
      border-radius: 3px;
      flex-shrink: 0;
      object-fit: contain;
    }
    .filter-pill .provider-logo { width: 12px; height: 12px; }
    /* Marks whose brand is monochrome (OpenAI, Anthropic, xAI, …) ship as flat black
       so they read on the light theme. Invert for dark. This cannot be done with
       currentColor: an SVG loaded through <img> is its own document and inherits
       nothing from ours. */
    html[data-theme="dark"] .provider-logo--mono { filter: invert(1); }
    /* …except on the treemap, where the mark sits on its own white chip and black is
       already the correct ink in both themes. */
    html[data-theme="dark"] .tm-tile .provider-logo--mono { filter: none; }

    /* ── Clickable links ────────────────────────────────────────────────── */
    a.model-link { text-decoration: none; color: inherit; }
    a.model-link:hover .model-name { color: var(--accent); text-decoration: underline; text-underline-offset: 2px; }

    /* The model name is the primary link and goes to OUR /model/{slug} page —
       339 of those pages existed for a week reachable only from the 4 superlative
       cards, because this cell linked straight off-site. The vendor/HF link is
       still one click away, demoted to the icon. */
    .model-cell-head { display: flex; align-items: center; gap: 12px; min-width: 0; }
    .model-cell-head .model-link { min-width: 0; flex: 1 1 auto; }
    a.model-out {
      flex: 0 0 auto;
      display: inline-flex;
      align-items: center;
      color: var(--text3);
      opacity: 0;
      transition: opacity 0.12s ease, color 0.12s ease;
    }
    a.model-out svg { width: 11px; height: 11px; display: block; }
    tr.model-row:hover a.model-out, a.model-out:focus-visible { opacity: 1; }
    a.model-out:hover { color: var(--accent); }
    /* Touch devices get no hover, so never hide it there. */
    @media (hover: none) { a.model-out { opacity: 0.55; } }
    a.provider-link { text-decoration: none; }
    a.provider-link:hover .provider-chip { opacity: 0.82; }
    a.provider-link:hover .sub-provider-chip { opacity: 0.82; }

    /* ── CNY price row ───────────────────────────────────────────────────── */
    .tier-cn-price {
      font-size: 10px;
      color: var(--text3);
      margin-top: 2px;
      letter-spacing: 0.2px;
    }

    /* ── Deprecated row ─────────────────────────────────────────────────── */
    tr.row-deprecated td { opacity: 0.45; }
    tr.row-deprecated .model-name { text-decoration: line-through; text-decoration-color: #64748b; }

    .modality-icons { display: flex; gap: 4px; flex-wrap: nowrap; }

    .empty-state {
      text-align: center;
      padding: 64px 24px;
      color: var(--text3);
    }

    .empty-state h3 { font-size: 16px; color: var(--text2); margin-bottom: 8px; }

    /* ── Subscription Cards ────────────────────────────────────────────────── */
    #subs-section {
      max-width: 1200px;
      margin: 0 auto;
      padding: 0 24px 48px;
    }

    .subs-grid {
      display: grid;
      grid-template-columns: 1fr;
      gap: 14px;
    }

    .sub-card {
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: var(--radius);
      overflow: hidden;
      transition: border-color 0.2s;
    }

    .sub-card:hover { border-color: var(--border2); }

    .sub-header {
      padding: 16px 20px 12px;
      border-bottom: 1px solid var(--border);
    }

    .sub-title-row {
      display: flex;
      align-items: center;
      justify-content: space-between;
      margin-bottom: 4px;
    }

    .sub-name {
      font-size: 15px;
      font-weight: 700;
      color: var(--text);
    }

    .sub-provider-chip {
      font-size: 11px;
      font-weight: 500;
      padding: 2px 8px;
      border-radius: 4px;
      display: inline-flex;
      align-items: center;
      gap: 4px;
    }
    .sub-provider-chip .provider-logo { width: 12px; height: 12px; }

    .sub-desc {
      font-size: 12px;
      color: var(--text2);
      line-height: 1.4;
    }

    .tiers-row {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(165px, 1fr));
      gap: 10px;
      padding: 18px 20px 20px;
    }

    .tier {
      background: var(--surface2);
      border: 1px solid var(--border);
      border-radius: 6px;
      padding: 14px 14px 12px;
    }

    .tier.highlight {
      background: var(--accent-dim);
      border-color: var(--accent);
    }

    .tier-name {
      font-size: 11px;
      font-weight: 600;
      text-transform: uppercase;
      letter-spacing: 0.5px;
      color: var(--text3);
      margin-bottom: 4px;
    }

    .tier-price {
      font-size: 18px;
      font-weight: 800;
      letter-spacing: -0.5px;
      color: var(--text);
    }

    .tier-price .cents {
      font-size: 12px;
      font-weight: 600;
      vertical-align: super;
    }

    .tier-price .period {
      font-size: 11px;
      font-weight: 400;
      color: var(--text3);
      letter-spacing: 0;
    }

    .tier-annual {
      font-size: 10px;
      color: var(--green);
      margin-top: 1px;
    }

    .tier-badge {
      display: inline-block;
      background: var(--accent);
      color: var(--on-accent);
      font-size: 9px;
      font-weight: 700;
      padding: 2px 7px;
      border-radius: 4px;
      text-transform: uppercase;
      letter-spacing: 0.5px;
      white-space: nowrap;
      margin-bottom: 7px;
    }

    .tier-features {
      margin-top: 8px;
      display: flex;
      flex-direction: column;
      gap: 3px;
    }

    .tier-feature {
      font-size: 11px;
      color: var(--text2);
      display: flex;
      gap: 5px;
      align-items: flex-start;
    }

    .tier-feature::before {
      content: '·';
      color: var(--text3);
      flex-shrink: 0;
    }

    .sub-footer {
      padding: 10px 16px;
      border-top: 1px solid var(--border);
      display: flex;
      justify-content: space-between;
      align-items: center;
    }

    .sub-verified {
      font-size: 11px;
      color: var(--text3);
      white-space: nowrap;
    }

    .sub-link {
      font-size: 11px;
      color: var(--accent);
      text-decoration: none;
      opacity: 0.8;
    }

    .sub-link:hover { opacity: 1; text-decoration: underline; }

    /* ── Rankings / Leaderboards ───────────────────────────────────────────── */
    #rankings-section {
      max-width: 1200px;
      margin: 0 auto;
      padding: 0 24px 48px;
    }

    .rankings-grid {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 20px;
    }

    @media (max-width: 768px) {
      .rankings-grid { grid-template-columns: 1fr; }
    }

    .leaderboard {
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: var(--radius);
      overflow: hidden;
    }

    .leaderboard-header {
      padding: 16px 20px 12px;
      border-bottom: 1px solid var(--border);
    }

    .leaderboard-title {
      font-size: 14px;
      font-weight: 700;
      color: var(--text);
      margin-bottom: 2px;
    }

    .leaderboard-subtitle {
      font-size: 11px;
      color: var(--text3);
    }

    .leaderboard-list {
      list-style: none;
    }

    /* Vertical stack: every rankings card is full-width, stacked with a gap. */
    #rankings-section > .leaderboard,
    #rankings-section > .market-share { margin-bottom: 20px; }

    /* Two-column leaderboard (ranks 1–5 | 6–10) — OpenRouter parity. Column flow
       keeps source order so the gold/silver/bronze nth-child rank colours and the
       per-rank numbering stay correct. */
    .leaderboard-list.two-col {
      display: grid;
      grid-auto-flow: column;
      grid-template-columns: 1fr 1fr;
      grid-template-rows: repeat(5, auto);
    }
    .leaderboard-list.two-col .lb-item:nth-child(5) { border-bottom: none; }
    .leaderboard-list.two-col .lb-item:nth-child(n+6) { border-left: 1px solid var(--border); }
    @media (max-width: 700px) {
      .leaderboard-list.two-col { grid-auto-flow: row; grid-template-columns: 1fr; }
      .leaderboard-list.two-col .lb-item:nth-child(5) { border-bottom: 1px solid var(--border); }
      .leaderboard-list.two-col .lb-item:nth-child(n+6) { border-left: none; }
      .leaderboard-list.two-col .lb-item:last-child { border-bottom: none; }
    }

    /* ── Top models by task — treemap ──────────────────────────────────────── */
    .task-spend-body { padding: 12px 16px 16px; }
    .task-treemap {
      position: relative;
      width: 100%;
      height: 360px;
      border-radius: 8px;
      overflow: hidden;
      background: var(--surface2);
    }
    /* Narrow screens: the same ~30 tiles squeeze into a third of the width, so a
       fixed 360px collapses most tiles to unreadable slivers. Go tall/portrait
       (OpenRouter does the same) to give every tile room for icon + label. */
    @media (max-width: 700px) { .task-treemap { height: 560px; } }
    @media (max-width: 430px) { .task-treemap { height: 600px; } }
    .task-treemap .ms-empty {
      position: absolute; inset: 0;
      display: flex; align-items: center; justify-content: center;
    }
    .tm-tile {
      position: absolute;
      box-sizing: border-box;
      border: 1.5px solid var(--surface);
      padding: 5px 7px;
      overflow: hidden;
      cursor: pointer;
      color: #fff;
      text-align: left;
      font-family: inherit;
      display: flex;
      flex-direction: column;
      gap: 1px;
      transition: filter 0.1s ease;
    }
    .tm-tile:hover { filter: brightness(1.1); }
    .tm-tile.selected { box-shadow: inset 0 0 0 2px var(--text), 0 0 0 1px var(--text); z-index: 2; }
    .tm-tile:focus-visible { outline: 2px solid #fff; outline-offset: -3px; }
    /* Only while toggling Spend↔Tokens: tiles morph to their new size/colour
       instead of snapping. Scoped to .tm-animate so resize re-renders stay instant. */
    .task-treemap.tm-animate .tm-tile {
      transition: left .42s cubic-bezier(.4,0,.2,1), top .42s cubic-bezier(.4,0,.2,1),
                  width .42s cubic-bezier(.4,0,.2,1), height .42s cubic-bezier(.4,0,.2,1),
                  background-color .42s ease, filter .1s ease;
    }
    @media (prefers-reduced-motion: reduce) {
      .task-treemap.tm-animate .tm-tile { transition: none; }
    }
    /* Top model's provider icon, sat in a white chip so any logo reads on the
       coloured tile (mirrors OpenRouter's per-tile provider mark). */
    .tm-tile .provider-logo {
      width: 16px; height: 16px; border-radius: 4px;
      background: #fff; padding: 1.5px; box-sizing: border-box;
      box-shadow: 0 1px 2px rgba(0,0,0,0.25); margin-bottom: 1px;
    }
    .tm-label {
      font-size: 11.5px; font-weight: 650; line-height: 1.15;
      text-shadow: 0 1px 2px rgba(0,0,0,0.35);
      overflow: hidden; text-overflow: ellipsis;
      display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical;
    }
    .tm-sub { font-size: 10px; font-weight: 500; opacity: 0.92; text-shadow: 0 1px 2px rgba(0,0,0,0.35); }
    .task-legend {
      display: flex; flex-wrap: wrap; gap: 8px 18px;
      padding: 12px 2px 2px; font-size: 12px; color: var(--text2);
    }
    .task-legend .tm-dot {
      display: inline-block; width: 10px; height: 10px;
      border-radius: 3px; margin-right: 6px; vertical-align: -1px;
    }
    .task-legend b { color: var(--text); font-variant-numeric: tabular-nums; }
    .task-models-head { padding: 18px 2px 6px; font-size: 14px; font-weight: 700; color: var(--text); }
    .task-models-head .tm-share { color: var(--text3); font-weight: 500; font-size: 12px; }
    .task-model-list {
      border: 1px solid var(--border); border-radius: var(--radius); overflow: hidden;
    }
    .task-model-list .lb-item { padding: 8px 14px; }
    .task-model-list .lb-share {
      font-size: 13px; font-weight: 600; color: var(--accent);
      font-variant-numeric: tabular-nums;
    }

    .lb-item {
      display: flex;
      align-items: center;
      gap: 12px;
      padding: 10px 20px;
      border-bottom: 1px solid var(--border);
      transition: background 0.1s;
    }

    .lb-item:last-child { border-bottom: none; }
    .lb-item:hover { background: var(--surface2); }

    .lb-rank {
      font-size: 13px;
      font-weight: 700;
      color: var(--text3);
      width: 24px;
      text-align: center;
      flex-shrink: 0;
    }

    .lb-item:nth-child(1) .lb-rank { color: #fbbf24; }
    .lb-item:nth-child(2) .lb-rank { color: #94a3b8; }
    .lb-item:nth-child(3) .lb-rank { color: #cd7f32; }

    .lb-icon {
      width: 20px;
      height: 20px;
      border-radius: 4px;
      flex-shrink: 0;
    }
    .lb-icon-wrap { position: relative; width: 20px; height: 20px; flex-shrink: 0; }
    .lb-icon-tile {
      position: absolute; inset: 0; display: flex; align-items: center; justify-content: center;
      border-radius: 4px; background: var(--surface2); color: var(--text2);
      font-size: 11px; font-weight: 600; line-height: 1;
    }
    .lb-icon-wrap .lb-icon { position: relative; z-index: 1; display: block; }

    .lb-info {
      flex: 1;
      min-width: 0;
    }

    .lb-name {
      font-size: 13px;
      font-weight: 600;
      color: var(--text);
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .lb-model-link { color: inherit; text-decoration: none; }
    .lb-model-link:hover { text-decoration: underline; }

    .lb-category {
      font-size: 10px;
      color: var(--text3);
    }

    .lb-stats {
      text-align: right;
      flex-shrink: 0;
    }

    .lb-tokens {
      font-size: 13px;
      font-weight: 600;
      color: var(--accent);
      font-variant-numeric: tabular-nums;
    }

    .lb-reqs {
      font-size: 10px;
      color: var(--text3);
      font-variant-numeric: tabular-nums;
    }

    .lb-spark { vertical-align: middle; display: inline-block; }
    .lb-delta {
      font-size: 11px;
      font-weight: 600;
      margin-left: 6px;
      font-variant-numeric: tabular-nums;
    }
    .lb-delta.up { color: var(--green); }
    .lb-delta.down { color: var(--red); }

    .rankings-asof {
      display: flex;
      align-items: center;
      gap: 10px;
      flex-wrap: wrap;
      margin-bottom: 14px;
      font-size: 12px;
      color: var(--text3);
    }
    .asof-input {
      background: var(--surface2);
      color: var(--text);
      border: 1px solid var(--border);
      border-radius: var(--radius-sm);
      padding: 3px 6px;
      font-size: 12px;
      font-family: inherit;
    }
    #asof-note { font-size: 12px; color: var(--text3); }

    .rankings-source {
      text-align: center;
      font-size: 11px;
      color: var(--text3);
      margin-top: 12px;
    }

    .rankings-source a { color: var(--accent); text-decoration: none; }
    .rankings-source a:hover { text-decoration: underline; }

    .period-toggle {
      display: inline-flex;
      gap: 4px;
      padding: 3px;
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: 8px;
    }

    .period-btn {
      padding: 4px 12px;
      border: none;
      border-radius: 6px;
      background: transparent;
      color: var(--text3);
      font-size: 12px;
      font-weight: 600;
      cursor: pointer;
      transition: all 0.15s;
    }

    .period-btn:hover { color: var(--text); }
    .period-btn.active { background: var(--accent-dim); color: var(--accent); }

    /* ── Market share + category tabs ──────────────────────────────────────── */
    .market-share { margin-bottom: 24px; }
    .market-share-head { display:flex; align-items:center; justify-content:space-between; gap:8px; flex-wrap:wrap; margin-bottom:8px; }
    #market-share-body { position:relative; }
    .ms-chart { width:100%; height:auto; display:block; border-radius:8px; }
    .ms-chart .ms-hit { cursor:crosshair; }
    .ms-axis { fill:var(--text3); font-size:10px; }
    .ms-legend { display:flex; flex-wrap:wrap; gap:12px; margin-top:10px; font-size:12px; color:var(--text2); }
    .ms-legend-item { display:inline-flex; align-items:center; gap:5px; }
    .ms-swatch { width:10px; height:10px; border-radius:2px; display:inline-block; flex:none; }
    .ms-empty { padding:32px; text-align:center; color:var(--text3); }
    .ms-tip { position:absolute; pointer-events:none; opacity:0; transition:opacity .1s; background:var(--surface2); border:1px solid var(--border2); border-radius:8px; padding:8px 10px; font-size:12px; color:var(--text); z-index:5; min-width:150px; box-shadow:0 4px 16px rgba(0,0,0,.3); }
    .ms-tip-date { font-weight:600; margin-bottom:4px; }
    .ms-tip-row { display:flex; align-items:center; gap:8px; justify-content:space-between; white-space:nowrap; }
    /* Rankings category tabs reuse the .cat-tab pill styling (see :540); only the
       container needs its own rule. Buttons use [data-rankcat] to stay clear of
       the global [data-cat] active-toggle on the API model tabs. */
    .category-tabs { display:flex; flex-wrap:wrap; gap:6px; margin:4px 0 12px; }

    /* ── Loading ───────────────────────────────────────────────────────────── */
    .loading {
      display: flex;
      align-items: center;
      justify-content: center;
      padding: 80px 24px;
      gap: 10px;
      color: var(--text3);
    }

    .spinner {
      width: 18px; height: 18px;
      border: 2px solid var(--border);
      border-top-color: var(--accent);
      border-radius: 50%;
      animation: spin 0.7s linear infinite;
    }

    @keyframes spin { to { transform: rotate(360deg); } }

    /* ── About Data Section ───────────────────────────────────────────────── */
    .about-data {
      max-width: 860px;
      margin: 0 auto 12px;
      padding: 20px 24px;
      border-top: 1px solid var(--border);
    }

    .about-data h2 {
      font-size: 13px;
      font-weight: 600;
      color: var(--text2);
      text-transform: uppercase;
      letter-spacing: 0.06em;
      margin-bottom: 10px;
    }

    .about-data p {
      font-size: 13px;
      color: var(--text3);
      line-height: 1.65;
      margin-bottom: 8px;
    }

    .about-data p:last-child { margin-bottom: 0; }

    /* ── FAQ Section ──────────────────────────────────────────────────────── */
    .faq-section {
      max-width: 860px;
      margin: 0 auto 8px;
      padding: 20px 24px;
      border-top: 1px solid var(--border);
    }

    .faq-section h2 {
      font-size: 13px;
      font-weight: 600;
      color: var(--text2);
      text-transform: uppercase;
      letter-spacing: 0.06em;
      margin-bottom: 14px;
    }

    .faq-list {
      display: flex;
      flex-direction: column;
      gap: 6px;
    }

    .faq-item {
      border: 1px solid var(--border);
      border-radius: var(--radius-sm);
      overflow: hidden;
    }

    .faq-item summary {
      padding: 12px 16px;
      cursor: pointer;
      font-size: 13px;
      font-weight: 500;
      color: var(--text2);
      list-style: none;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      user-select: none;
    }

    .faq-item summary::-webkit-details-marker { display: none; }

    .faq-item summary::after {
      content: '+';
      color: var(--text3);
      font-size: 16px;
      font-weight: 400;
      flex-shrink: 0;
      transition: transform 0.15s;
    }

    .faq-item[open] summary::after { content: '−'; }

    .faq-item summary:hover { color: var(--text); background: var(--surface2); }

    .faq-item p {
      padding: 0 16px 14px;
      font-size: 13px;
      color: var(--text3);
      line-height: 1.65;
    }

    /* ── sr-only ──────────────────────────────────────────────────────────── */
    .sr-only {
      position: absolute;
      width: 1px; height: 1px;
      padding: 0; margin: -1px;
      overflow: hidden;
      clip: rect(0,0,0,0);
      white-space: nowrap;
      border: 0;
    }

    /* ── Skip link ────────────────────────────────────────────────────────── */
    /* Hidden until focused, then pinned over the sticky nav. Moved rather than
       display:none'd, so it stays in the tab order — the whole point is that it is
       the first thing a keyboard reaches. */
    .skip-link {
      position: absolute;
      left: 8px;
      top: -60px;
      z-index: 200;
      padding: 9px 14px;
      border-radius: 8px;
      background: var(--accent);
      color: var(--on-accent);
      font-size: 13px;
      font-weight: 600;
      text-decoration: none;
      transition: top 0.15s ease;
    }
    .skip-link:focus { top: 8px; }
    @media (prefers-reduced-motion: reduce) { .skip-link { transition: none; } }
    #main-content:focus { outline: none; }

    /* ── Footer ───────────────────────────────────────────────────────────── */
    footer {
      border-top: 1px solid var(--border);
      padding: 20px 24px;
      text-align: center;
      font-size: 12px;
      color: var(--text3);
    }

    footer a { color: var(--text3); text-decoration: none; }
    footer a:hover { color: var(--text2); }

    .footer-powered {
      margin-top: 10px;
      font-size: 11px;
      color: var(--text3);
    }

    .footer-powered a { color: var(--text2); }
    .footer-powered a:hover { color: var(--text); }

    /* ── Consent Bar ───────────────────────────────────────────────────────── */
    .consent-bar {
      position: fixed;
      bottom: 0; left: 0; right: 0;
      z-index: 200;
      background: var(--surface);
      border-top: 1px solid var(--border2);
      padding: 14px 24px;
      display: none;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      flex-wrap: wrap;
      box-shadow: 0 -4px 24px rgba(0,0,0,0.35);
    }

    .consent-text {
      font-size: 13px;
      color: var(--text2);
      flex: 1;
      min-width: 200px;
      line-height: 1.5;
    }

    .consent-text a { color: var(--accent); text-decoration: none; }
    .consent-text a:hover { text-decoration: underline; }

    .consent-actions { display: flex; gap: 8px; flex-shrink: 0; }

    .consent-btn {
      padding: 7px 16px;
      border-radius: var(--radius-sm);
      font-size: 13px;
      font-weight: 500;
      cursor: pointer;
      border: 1px solid var(--border2);
      transition: all 0.15s;
      white-space: nowrap;
    }

    .consent-btn-accept { background: var(--accent); border-color: var(--accent); color: var(--on-accent); }
    .consent-btn-accept:hover { background: #4f52e5; }
    .consent-btn-decline { background: transparent; color: var(--text2); }
    .consent-btn-decline:hover { background: var(--surface2); color: var(--text); }

    /* ── Modal ─────────────────────────────────────────────────────────────── */
    .modal-overlay {
      position: fixed;
      inset: 0;
      background: rgba(0,0,0,0.7);
      z-index: 300;
      display: flex;
      align-items: center;
      justify-content: center;
      padding: 24px;
      opacity: 0;
      pointer-events: none;
      transition: opacity 0.2s;
    }

    .modal-overlay.open { opacity: 1; pointer-events: all; }

    .modal-content {
      background: var(--surface);
      border: 1px solid var(--border2);
      border-radius: 12px;
      width: 100%;
      max-width: 640px;
      max-height: 80vh;
      display: flex;
      flex-direction: column;
      overflow: hidden;
    }

    .modal-header {
      display: flex;
      align-items: center;
      justify-content: space-between;
      padding: 18px 24px 14px;
      border-bottom: 1px solid var(--border);
      flex-shrink: 0;
    }

    .modal-header h2 { font-size: 17px; font-weight: 700; color: var(--text); }

    .modal-close {
      background: none;
      border: none;
      color: var(--text3);
      font-size: 16px;
      cursor: pointer;
      padding: 4px 8px;
      border-radius: var(--radius-sm);
      transition: color 0.15s;
      line-height: 1;
    }

    .modal-close:hover { color: var(--text); }

    .modal-body {
      padding: 24px;
      overflow-y: auto;
      font-size: 13px;
      line-height: 1.7;
      color: var(--text2);
    }

    .modal-body h3 { font-size: 13px; font-weight: 600; color: var(--text); margin: 16px 0 5px; }
    .modal-body h3:first-child { margin-top: 0; }
    .modal-body p { margin-bottom: 10px; }
    .modal-body a { color: var(--accent); }

    /* ── Responsive ───────────────────────────────────────────────────────── */
    @media (max-width: 900px) {
      /* The toolbar's end group drops to its own row before anything squeezes. */
      .toolbar-end { margin-left: 0; }
    }

    @media (max-width: 768px) {
      /* Hero */
      .hero { padding: 28px 16px 0; }
      .hero h1 { font-size: 32px; }
      .hero p { font-size: 15px; }

      /* Controls: search full width, then the type filter, then providers and benchmark */
      .controls { padding: 24px 16px 10px; }
      .toolbar { gap: 8px; }
      .search-wrap { flex: 1 1 100%; }
      #search { font-size: 16px; }
      .cat-tabs.seg { flex: 1 1 100%; }
      .toolbar-end { flex: 1 1 100%; }
      .toolbar-end > * { flex: 1 1 0; }
      .tool-btn { justify-content: space-between; }
      .tool-select select { width: 100%; }

      /* Table: the model column stays put while the figures scroll beside it */
      .table-wrap { padding: 0 0 32px; overflow-x: auto; -webkit-overflow-scrolling: touch; }
      /* Only the table runs edge to edge; the chart card and the table's meta line
         keep the page's 16px gutter. */
      .pareto-shell { padding: 0 16px 24px; overflow-x: visible; }
      #api-section .table-meta, #video-section .table-meta, #media-section .table-meta { padding-left: 16px; padding-right: 16px; }
      #media-subtabs { margin-left: 16px; }
      #api-section tbody td:first-child,
      #api-section thead th:first-child .th-sort,
      #video-section tbody td:first-child,
      #video-section thead th:first-child .th-sort,
      #media-section tbody td:first-child,
      #media-section thead th:first-child .th-sort { padding-left: 16px; }
      #api-section td.model-cell, #api-section thead th:first-child,
      #video-section td.model-cell, #video-section thead th:first-child,
      #media-section td.model-cell, #media-section thead th:first-child {
        position: sticky; left: 0; z-index: 1;
        background: var(--bg);
        min-width: 0; max-width: 46vw;
        box-shadow: 1px 0 0 var(--border);
      }
      #api-section tbody tr:hover td.model-cell,
      #video-section tbody tr:hover td.model-cell,
      #media-section tbody tr:hover td.model-cell { background: var(--surface); }
      .model-name, .model-provider { max-width: calc(46vw - 56px); }
      /* Prices first (QA F7): Released and Context step aside so Input, Output and
         Blended sit next to the model name. Context and the capability badges move
         under the name on the mobile-meta line. */
      #api-section thead th:nth-child(2), #api-section thead th:nth-child(3),
      #api-section tbody td:nth-child(2), #api-section tbody td:nth-child(3) { display: none; }
      #api-section .mobile-meta { display: flex; flex-wrap: wrap; gap: 4px; margin-top: 4px; padding-left: 32px; }
      .ctx-tag { font-family: var(--mono); font-size: 11px; color: var(--text3); }
      /* Names wrap rather than truncate: "Qwen4 35B A3B" and "Qwen4 35B A3…" were indistinguishable. */
      #api-section .model-name { white-space: normal; overflow-wrap: anywhere; }
      table { min-width: 720px; table-layout: auto; }
      table th, table td { padding: 8px; }
      /* Sortable headers delegate their padding to the inner button, so the tighter
         mobile cell padding has to follow it there or the header columns stay at the
         desktop width while the body cells shrink. */
      table thead th[data-sort], table thead th[data-vsort] { padding: 0; }
      table thead th .th-sort { padding: 8px; }
      .model-name { font-size: 13px; }
      .model-cell-head { gap: 10px; }
      .logo-tile { width: 22px; height: 22px; }
      .price, .ctx { font-size: 12px; }

      /* Subscriptions: tiers wrap to 2-up, never horizontal-scroll */
      #subs-section { padding: 0 16px 32px; }
      .tiers-row { grid-template-columns: 1fr 1fr; gap: 8px; padding: 14px 14px 16px; }
      .tier { min-width: 0; padding: 12px 12px 10px; }
      /* Fewer features per tier + tighter spacing → shorter scroll on phones */
      .tier-features { margin-top: 6px; gap: 2px; }
      .tier-feature:nth-child(n+4) { display: none; }
    }

    @media (max-width: 460px) {
      .tiers-row { grid-template-columns: 1fr; }
    }
  </style>
</head>
<body>

<a class="skip-link" href="#main-content">Skip to content</a>

<!-- ── Nav ──────────────────────────────────────────────────────────────────── -->
<nav>
  <a href="/" class="nav-brand">
    <span class="diamond">◈</span>
    <span>token.app</span>
  </a>
  <div class="nav-links">
    <button type="button" class="nav-link main-tab active" data-view="api" aria-pressed="true">Models</button>
    <button type="button" class="nav-link main-tab" data-view="subscriptions" aria-pressed="false">Subscriptions</button>
    <button type="button" class="nav-link main-tab" data-view="rankings" aria-pressed="false">Rankings</button>
    <a href="/about" class="nav-link">About</a>
  </div>
  <div class="nav-meta">
    <div class="updated-badge">
      <div class="pulse"></div>
      <span>Updated <span id="nav-updated">checking…</span></span>
    </div>
  <button class="theme-btn" onclick="toggleTheme()" title="Toggle light/dark theme" aria-label="Toggle light/dark theme">
    <!-- Moon (shown in dark mode) -->
    <svg class="icon-moon" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
      <path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/>
    </svg>
    <!-- Sun (shown in light mode) -->
    <svg class="icon-sun" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
      <circle cx="12" cy="12" r="5"/>
      <line x1="12" y1="1" x2="12" y2="3"/><line x1="12" y1="21" x2="12" y2="23"/>
      <line x1="4.22" y1="4.22" x2="5.64" y2="5.64"/><line x1="18.36" y1="18.36" x2="19.78" y2="19.78"/>
      <line x1="1" y1="12" x2="3" y2="12"/><line x1="21" y1="12" x2="23" y2="12"/>
      <line x1="4.22" y1="19.78" x2="5.64" y2="18.36"/><line x1="18.36" y1="5.64" x2="19.78" y2="4.22"/>
    </svg>
  </button>
  </div>
</nav>

<!-- The page had no main landmark at all, so there was nothing for a skip link to
     target and nothing for a screen reader to jump to past ~1,390 interactive
     elements. tabindex="-1" is what makes the skip actually move focus rather than
     only scrolling. -->
<main id="main-content" tabindex="-1">

<!-- ── Hero ─────────────────────────────────────────────────────────────────── -->
<section class="hero">
  <h1>AI model pricing, <span>side by side</span></h1>
  <p>Live per-token prices for <span id="stat-desc-models">—</span> models from <span id="stat-desc-providers">—</span> providers, next to benchmarks Epoch AI runs itself.</p>
  <!-- Superlative strip (llm-stats pattern, re-pointed at value rather than raw
       capability). Hidden until benchmarks load, since three of the five cards
       need a score to be honest. -->
  <div class="superlatives" id="superlatives" hidden></div>
</section>

<!-- ── Controls ─────────────────────────────────────────────────────────────── -->
<div class="controls">
  <div id="api-controls">
    <div class="type-row" id="type-row" hidden>
      <div class="cat-tabs seg" id="type-tabs" role="group" aria-label="Model type">
        <button type="button" class="cat-tab active" data-mtype="language" aria-pressed="true">Language <span class="type-count" id="type-count-language"></span></button>
        <button type="button" class="cat-tab" data-mtype="image" aria-pressed="false">Image <span class="type-count" id="type-count-image"></span></button>
        <button type="button" class="cat-tab" data-mtype="video" aria-pressed="false">Video <span class="type-count" id="type-count-video"></span></button>
        <button type="button" class="cat-tab" data-mtype="audio" aria-pressed="false">Audio <span class="type-count" id="type-count-audio"></span></button>
        <button type="button" class="cat-tab" data-mtype="embeddings" aria-pressed="false">Embeddings <span class="type-count" id="type-count-embeddings"></span></button>
      </div>
    </div>
    <div class="toolbar">
      <div class="search-wrap">
        <svg class="search-icon" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>
        <input type="search" id="search" placeholder="Search models…" autocomplete="off" aria-label="Search models" />
      </div>
      <div class="cat-tabs seg" id="cat-tabs">
        <button class="cat-tab active" data-cat="all">All</button>
        <button class="cat-tab" data-cat="text">Text</button>
        <button class="cat-tab" data-cat="vision">Vision</button>
        <button class="cat-tab" data-cat="audio">Audio</button>
        <button class="cat-tab" data-cat="reasoning">Reasoning</button>
        <button class="cat-tab" data-cat="free">Free</button>
        <button class="cat-tab" data-cat="batch">Batch</button>
        <button class="cat-tab" data-cat="opensource">Open Source</button>
        <button class="cat-tab" data-cat="deprecated">Deprecated</button>
      </div>
      <div class="toolbar-end">
        <button type="button" class="tool-btn" id="provider-toggle" aria-expanded="false" aria-controls="provider-filters">Providers <span class="caret" aria-hidden="true"></span></button>
        <!-- Benchmark filter. Its options are injected, not authored: which evals are
             worth offering depends on how many models Epoch has actually scored, which
             we only know once /api/benchmarks lands. Hidden until then, and hidden for
             good if nothing clears the coverage floor. -->
        <label class="tool-select" id="bench-filters" style="display:none;">
          <span class="sr-only">Benchmark filter</span>
          <select id="bench-select"></select>
        </label>
      </div>
    </div>
    <div class="filter-row provider-row" id="provider-filters" hidden>
      <!-- provider pills injected by JS -->
    </div>
  </div>

  <div id="subs-controls" style="display:none;">
    <div class="filter-row">
      <div class="cat-tabs seg">
        <button class="cat-tab active" data-subcat="all">All</button>
        <button class="cat-tab" data-subcat="chat">Chat AI</button>
        <button class="cat-tab" data-subcat="coding">Coding</button>
        <button class="cat-tab" data-subcat="search">Search</button>
        <button class="cat-tab" data-subcat="media">Media</button>
      </div>
    </div>
  </div>
</div>

<!-- ── Price vs quality frontier ──────────────────────────────────────────────
     The chart llm-stats can't draw: they rank by score and treat price as a
     column. We hold the deepest price data, so we plot the trade-off directly
     and mark the Pareto frontier — everything above-and-left of it is strictly
     a worse deal than something on it.
     Sits ABOVE the table on purpose: below 338 rows it is ~28,000px down and
     effectively invisible. -->
<!-- .table-wrap supplies the page container width/gutters — .market-share does NOT
     (it is a bare wrapper; the rankings tab provides that layout itself). -->
<div class="table-wrap pareto-shell" id="pareto-section" style="display:none;">
  <div class="leaderboard">
    <div class="leaderboard-header pareto-header">
      <div>
        <div class="leaderboard-title">Price vs Quality</div>
        <div class="leaderboard-subtitle" id="pareto-sub">Blended cost per 1M tokens against independently-run benchmark score</div>
      </div>
      <div class="period-toggle" id="pareto-bench-toggle"><!-- injected --></div>
    </div>
    <div id="pareto-body">
      <div class="ms-empty">Loading benchmarks…</div>
    </div>
    <div class="pareto-credit" id="pareto-credit"></div>
  </div>
</div>

<!-- ── API Pricing Table ─────────────────────────────────────────────────────── -->
<h2 class="sr-only">API Pricing</h2>
<div class="table-wrap" id="api-section">
  <div class="table-meta">
    <span><strong id="filtered-count">—</strong> models shown <span class="unit-note">· prices in USD per 1M tokens</span></span>
    <span id="table-updated"></span>
  </div>
  <table>
    <thead>
      <tr>
        <th scope="col" data-sort="name" aria-sort="none"><button type="button" class="th-sort">Model <span class="sort-icon" aria-hidden="true">↕</span></button></th>
        <th scope="col" data-sort="createdAt" class="sorted" aria-sort="descending"><button type="button" class="th-sort">Released <span class="sort-icon" aria-hidden="true">↓</span></button></th>
        <th scope="col" data-sort="contextWindow" class="num" aria-sort="none"><button type="button" class="th-sort" title="Context window">Context <span class="sort-icon" aria-hidden="true">↕</span></button></th>
        <th scope="col" data-sort="inputPer1M" class="num" aria-sort="none"><button type="button" class="th-sort" title="Uncached input, USD per 1M tokens">Input <span class="sort-icon" aria-hidden="true">↕</span></button></th>
        <th scope="col" data-sort="outputPer1M" class="num" aria-sort="none"><button type="button" class="th-sort" title="Output, USD per 1M tokens">Output <span class="sort-icon" aria-hidden="true">↕</span></button></th>
        <th scope="col" data-sort="blendedPer1M" class="num" aria-sort="none"><button type="button" class="th-sort" title="Blended cost in USD per 1M tokens at a 3:1 input:output mix — one number to sort real spend by">Blended <span class="sort-icon" aria-hidden="true">↕</span></button></th>
        <th scope="col" data-sort="cacheReadPer1M" class="num" aria-sort="none"><button type="button" class="th-sort" title="Price per 1M cached input tokens. Deliberately NOT folded into Blended: that would need a cache hit rate we would be inventing. A dagger marks a model whose cache WRITE costs more than its uncached prompt.">Cached <span class="sort-icon" aria-hidden="true">↕</span></button></th>
        <th scope="col" data-sort="quality" id="quality-col-head" aria-sort="none"><button type="button" class="th-sort" title="Independently-run benchmark score (Epoch AI)">Quality <span class="sort-icon" aria-hidden="true">↕</span></button></th>
        <th scope="col">Modalities</th>
      </tr>
    </thead>
    <tbody id="models-tbody">
      <tr><td colspan="9"><div class="loading"><div class="spinner"></div> Loading models…</div></td></tr>
    </tbody>
  </table>
</div>

<!-- ── Video Pricing Table ─────────────────────────────────────────────────────
     Per second of generated video, from OpenRouter's /api/v1/videos/models
     (src/videos.ts). A resolution OpenRouter did not name never lands in the 720p
     or 1080p column; it shows under "Other rates" as "res. not stated". -->
<h2 class="sr-only">Video Generation Pricing</h2>
<div class="table-wrap" id="video-section">
  <div class="table-meta">
    <span><strong id="video-count">—</strong> video models shown <span class="unit-note">· USD per second of video, without audio</span></span>
    <span>Rates from <a href="https://openrouter.ai/models?output_modalities=video" target="_blank" rel="noopener">OpenRouter</a></span>
  </div>
  <table>
    <thead>
      <tr>
        <th scope="col" data-vsort="name" aria-sort="none"><button type="button" class="th-sort">Model <span class="sort-icon" aria-hidden="true">↕</span></button></th>
        <th scope="col" data-vsort="createdAt" aria-sort="none"><button type="button" class="th-sort">Released <span class="sort-icon" aria-hidden="true">↕</span></button></th>
        <th scope="col" data-vsort="p720" class="num sorted" aria-sort="ascending"><button type="button" class="th-sort" title="USD per second at 720p, without audio">720p <span class="sort-icon" aria-hidden="true">↑</span></button></th>
        <th scope="col" data-vsort="p1080" class="num" aria-sort="none"><button type="button" class="th-sort" title="USD per second at 1080p, without audio">1080p <span class="sort-icon" aria-hidden="true">↕</span></button></th>
        <th scope="col">Other rates</th>
        <th scope="col" title="Extra USD per second to add audio, where it is priced separately">Audio</th>
        <th scope="col" data-vsort="maxDuration" class="num" aria-sort="none"><button type="button" class="th-sort" title="Longest clip one request can make">Max length <span class="sort-icon" aria-hidden="true">↕</span></button></th>
        <th scope="col" data-vsort="clip" class="num" aria-sort="none"><button type="button" class="th-sort" title="8 seconds at 720p without audio: the 720p rate × 8. Blank when the model cannot make an 8-second clip.">8s clip <span class="sort-icon" aria-hidden="true">↕</span></button></th>
      </tr>
    </thead>
    <tbody id="videos-tbody"></tbody>
  </table>
</div>

<!-- ── Image / Audio / Embeddings Table ─────────────────────────────────────────
     One table, re-headed per type by renderMediaTable(): each type (and each audio
     or embedding kind, via the sub-tabs) is priced in its own unit, so no column
     ever holds two units. Data from src/media.ts. -->
<h2 class="sr-only">Image, Audio and Embedding Model Pricing</h2>
<div class="table-wrap" id="media-section">
  <div class="cat-tabs seg" id="media-subtabs" role="group" aria-label="Kind" hidden></div>
  <div class="table-meta">
    <span><strong id="media-count">—</strong> <span id="media-noun">models</span> shown <span class="unit-note" id="media-unit"></span></span>
    <span>Rates from <a id="media-source" href="https://openrouter.ai/models" target="_blank" rel="noopener">OpenRouter</a></span>
  </div>
  <table>
    <thead id="media-thead"></thead>
    <tbody id="media-tbody"></tbody>
  </table>
</div>

<!-- ── Subscriptions ─────────────────────────────────────────────────────────── -->
<h2 class="sr-only">AI Subscription Plans</h2>
<div id="subs-section" style="display:none;">
  <div class="subs-grid" id="subs-grid">
    <!-- Injected by JS -->
  </div>
</div>

<!-- ── Rankings ──────────────────────────────────────────────────────────────── -->
<h2 class="sr-only">Usage Rankings</h2>
<div id="rankings-section" style="display:none;">
  <div class="rankings-asof">
    <label class="asof-label">View as of <input type="date" id="asof-input" class="asof-input"></label>
    <button id="asof-reset" class="period-btn" hidden>Latest</button>
    <span id="asof-note"></span>
  </div>
  <div class="market-share" id="market-share-section">
    <div class="market-share-head">
      <div>
        <div class="leaderboard-title">Token Usage Over Time</div>
        <div class="leaderboard-subtitle">Weekly token volume on OpenRouter, complete weeks only · source: OpenRouter</div>
      </div>
      <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap">
        <div class="period-toggle" id="ms-window-toggle">
          <button class="period-btn" data-window="30">30D</button>
          <button class="period-btn" data-window="90">90D</button>
          <button class="period-btn active" data-window="365">1Y</button>
        </div>
        <div class="period-toggle" id="ms-scale-toggle">
          <button class="period-btn active" data-scale="linear">Linear</button>
          <button class="period-btn" data-scale="log">Log</button>
        </div>
      </div>
    </div>
    <div id="market-share-body">
      <div class="ms-empty">Loading market share…</div>
    </div>
  </div>
  <!-- LLM leaderboard — full-width, two columns (1–5 | 6–10), OpenRouter parity -->
  <div class="leaderboard lb-llm">
    <div class="leaderboard-header">
      <div class="leaderboard-title">LLM Leaderboard</div>
      <div class="leaderboard-subtitle">Most-used models by weekly token volume on OpenRouter</div>
    </div>
    <ol class="leaderboard-list two-col" id="model-leaderboard">
      <li style="padding:40px;text-align:center;color:var(--text3)">Loading rankings…</li>
    </ol>
  </div>

  <!-- Top models by task — interactive treemap (OpenRouter parity) -->
  <div class="leaderboard" id="task-spend-section">
    <div class="leaderboard-header" style="display:flex;align-items:flex-start;justify-content:space-between;gap:8px;flex-wrap:wrap">
      <div>
        <div class="leaderboard-title">Top Models by Task</div>
        <div class="leaderboard-subtitle" id="task-spend-sub">Share of OpenRouter spend by task over the last 30 days · click a tile to see its top models</div>
      </div>
      <div class="period-toggle" id="task-metric-toggle" hidden>
        <button class="period-btn active" data-metric="spend">Spend</button>
        <button class="period-btn" data-metric="tokens">Tokens</button>
      </div>
    </div>
    <div class="task-spend-body">
      <div class="task-treemap" id="task-treemap">
        <div class="ms-empty">Loading task breakdown…</div>
      </div>
      <div class="task-legend" id="task-legend"></div>
      <div class="task-models-head" id="task-models-head"></div>
      <ol class="leaderboard-list two-col task-model-list" id="task-models"></ol>
    </div>
  </div>

  <!-- Apps / agents leaderboard — full width -->
  <div class="leaderboard">
    <div class="leaderboard-header">
      <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap">
        <div class="leaderboard-title">Agent Usage Leaderboard</div>
        <div class="period-toggle" id="period-toggle">
          <button class="period-btn active" data-period="day">24H</button>
          <button class="period-btn" data-period="week">7D</button>
          <button class="period-btn" data-period="month">30D</button>
        </div>
      </div>
      <div class="leaderboard-subtitle" id="app-leaderboard-subtitle">Top apps and agents by daily token volume on OpenRouter</div>
      <div class="category-tabs" id="category-tabs"></div>
    </div>
    <ol class="leaderboard-list" id="app-leaderboard">
      <li style="padding:40px;text-align:center;color:var(--text3)">Loading rankings…</li>
    </ol>
  </div>
  <p class="rankings-source">Data sourced from <a href="https://openrouter.ai/rankings" target="_blank" rel="noopener">OpenRouter Rankings</a> · Updated hourly</p>
</div>

<!-- ── FAQ ────────────────────────────────────────────────────────────────────── -->
<section class="faq-section" id="faq">
  <h2>Frequently Asked Questions</h2>
  <div class="faq-list">
${faqItemsHtml}
  </div>
</section>

<!-- ── About the Data ────────────────────────────────────────────────────────── -->
<section class="about-data" id="about-data">
  <h2>About This Data</h2>
  <p>
    token.app tracks real-time token pricing, subscription costs, and usage rankings across the AI ecosystem.
    We aggregate pricing data and usage leaderboards from <a href="https://openrouter.ai" target="_blank" rel="noopener">OpenRouter</a>
    and official provider pricing pages, refreshing every hour so you always see current rates.
    Coverage spans ${modelCount}+ models from ${providerCount}+ providers — including frontier labs like OpenAI,
    Anthropic, Google DeepMind, Meta AI, Mistral, DeepSeek, xAI, Qwen, NVIDIA, and Cohere,
    as well as dozens of fine-tuned and open-weight variants.
  </p>
  <p>
    Every row in the pricing table shows the model's input cost and output cost per 1 million tokens,
    its context window size, and the modality types it supports (text, vision, audio, reasoning).
    The Rankings tab shows model and agent usage leaderboards with daily, weekly, and monthly token volume,
    so you can see which AI models and applications are trending right now.
    Prices reflect the listed API rate; enterprise or volume discounts may differ.
    For the most accurate billing information always check the provider's official pricing page.
    Data is provided by <a href="https://measurable.ai" target="_blank" rel="noopener">Measurable AI</a>
    and is intended for research and comparison purposes.
  </p>
</section>

</main>

<!-- ── Footer ───────────────────────────────────────────────────────────────── -->
<footer>
  <p><a href="/about">About</a></p>
  <p style="margin-top: 8px;">Data sourced from <a href="https://openrouter.ai">OpenRouter</a> and provider pricing pages. Prices shown for reference — always verify with official sources.</p>
  <p style="margin-top: 6px;">Built on <a href="https://workers.cloudflare.com">Cloudflare Workers</a> · Updates every hour</p>
  <p class="footer-powered">
    Powered by <a href="https://measurable.ai" target="_blank" rel="noopener">Measurable AI</a>
    &nbsp;·&nbsp;
    <a href="https://measurable.ai/en-US/termsOfUse" target="_blank" rel="noopener">Terms of Use</a>
    &nbsp;·&nbsp;
    <a href="https://measurable.ai/en-US/privacyPolicy" target="_blank" rel="noopener">Privacy Policy</a>
  </p>
</footer>

<!-- ── Consent Bar ───────────────────────────────────────────────────────────── -->
<div class="consent-bar" id="consent-bar">
  <p class="consent-text">
    We use cookies and analytics to understand how token.app is used. See our
    <a href="https://measurable.ai/en-US/privacyPolicy" target="_blank" rel="noopener">Privacy Policy</a> and
    <a href="https://measurable.ai/en-US/termsOfUse" target="_blank" rel="noopener">Terms of Use</a>.
  </p>
  <div class="consent-actions">
    <button class="consent-btn consent-btn-decline" onclick="setConsent('declined')">Decline</button>
    <button class="consent-btn consent-btn-accept" onclick="setConsent('accepted')">Accept</button>
  </div>
</div>

<!-- ── Legal Modals ──────────────────────────────────────────────────────────── -->
<div class="modal-overlay" id="modal-overlay" onclick="closeModal()">
  <div class="modal-content" onclick="event.stopPropagation()">
    <div class="modal-header">
      <h2 id="modal-title"></h2>
      <button class="modal-close" onclick="closeModal()">✕</button>
    </div>
    <div class="modal-body" id="modal-body"></div>
  </div>
</div>

<script>
// ── State ─────────────────────────────────────────────────────────────────────
const state = {
  models: [],
  subscriptions: [],
  rankings: null,
  rankingsByPeriod: { day: null, week: null, month: null },  // cache per period
  rankingsLoading: false,
  rankingsPeriod: 'day',  // 'day' | 'week' | 'month'
  asOf: null,        // ISO8601 when viewing a historical snapshot, else null (latest)
  msWindow: 365,       // share-chart window in days (30 | 90 | 365)
  msScale: 'linear',   // share-chart y-axis: 'linear' | 'log'
  shareSeries: null,   // cached { author: ShareSeries, model: ShareSeries }
  taskSpend: null,     // cached TaskSpend (top-models-by-task treemap)
  selectedTask: null,  // tag of the treemap tile whose models are shown
  taskMetric: 'spend', // 'spend' | 'tokens' — which half of the payload to show
  category: null,    // active rankings category slug, null = global "All"
  categories: [],    // [{slug,label,group}] from /api/rankings/categories
  view: 'api',       // 'api' | 'subscriptions' | 'rankings'
  cat: 'all',
  subCat: 'all',
  providers: new Set(),
  search: '',
  sortKey: 'createdAt',
  sortDir: -1,       // 1 = asc, -1 = desc (newest first by default)
  benchmarks: null,  // BenchmarksPayload from Epoch AI (CC BY)
  benchIndex: {},    // modelId -> { benchmarkId: BenchmarkScore }
  benchPrimary: 'gpqa_diamond', // benchmark driving the Quality column + chart
  benchFilter: null, // benchmarkId → show only models scored on it; null = all
  videos: [],          // VideoModel[] (src/videos.ts), SSR-embedded
  media: { images: [], audio: [], embeddings: [] }, // src/media.ts, SSR-embedded
  // 'language' | 'image' | 'video' | 'audio' | 'embeddings' — which table the Models view shows
  modelType: 'language',
  vSortKey: 'p720',
  vSortDir: 1,
  mediaKind: { audio: 'speech', embeddings: 'embedding' }, // sub-tab per type
  mSortKey: 'price',
  mSortDir: 1,
};

// ── Derived pricing/quality fields ─────────────────────────────────────────────
// Attached onto each model object so the existing sort (which reads m[sortKey])
// picks them up for free. Recomputed whenever the primary benchmark changes.

// Blended $/1M at a 3:1 input:output mix. Two price columns can't be sorted
// against each other — real spend is a mix, so collapse it to one number.
// 3:1 matches the ratio llm-stats uses on its comparison pages.
var BLEND_IN = 0.75, BLEND_OUT = 0.25;
function blendedPrice(m) {
  if (m.inputPer1M === null || m.inputPer1M === undefined) return null;
  if (m.outputPer1M === null || m.outputPer1M === undefined) return null;
  if (m.inputPer1M < 0 || m.outputPer1M < 0) return null; // sentinel rows (openrouter/auto)
  return m.inputPer1M * BLEND_IN + m.outputPer1M * BLEND_OUT;
}

function attachDerived() {
  for (var i = 0; i < state.models.length; i++) {
    var m = state.models[i];
    m.blendedPer1M = blendedPrice(m);
    var row = state.benchIndex[m.id];
    var s = row ? row[state.benchPrimary] : null;
    m.quality = s ? s.score * 100 : null;
    m.qualityScore = s || null;
  }
}

// Benchmarks with enough scored models to be worth putting on screen, with the
// count. ONE definition, shared by the chart's toggle and the filter chips, so the
// two controls cannot drift into offering different sets of evals. Coverage is
// counted rather than assumed: Epoch runs GPQA on ~70 of our models and SWE-bench
// on ~27, and a chip that filters the table down to three rows is a dead end.
var BENCH_MIN_COVERAGE = 5;
function availableBenchmarks() {
  if (!state.benchmarks || !state.benchmarks.benchmarks) return [];
  return state.benchmarks.benchmarks.map(function (b) {
    var n = 0;
    for (var id in state.benchIndex) if (state.benchIndex[id][b.id]) n++;
    return { b: b, n: n };
  }).filter(function (x) { return x.n >= BENCH_MIN_COVERAGE; });
}

// The only place benchPrimary moves. The Quality column, the frontier chart and
// the chips all read it, so routing every change through here is what stops the
// header naming one eval while the cells show another.
function setBenchPrimary(id) {
  if (!id || state.benchPrimary === id) return;
  state.benchPrimary = id;
  attachDerived();
  // The tooltip lives on the header's button, not the th — that is the element the
  // pointer and the focus ring both land on. Keep this the only writer of it.
  var head = document.getElementById('quality-col-head');
  var headBtn = head && head.querySelector('.th-sort');
  if (headBtn && state.benchmarks) {
    var b = state.benchmarks.benchmarks.find(function (x) { return x.id === id; });
    if (b) headBtn.title = b.label + ' — ' + b.blurb + ' (independently run by Epoch AI)';
  }
}

function indexBenchmarks(payload) {
  state.benchmarks = payload;
  var idx = {};
  var list = (payload && payload.models) || [];
  for (var i = 0; i < list.length; i++) {
    var row = {};
    for (var j = 0; j < list[i].scores.length; j++) row[list[i].scores[j].benchmarkId] = list[i].scores[j];
    idx[list[i].modelId] = row;
  }
  state.benchIndex = idx;
  attachDerived();
}

// ── Utilities ──────────────────────────────────────────────────────────────────
function fmtCtx(n) {
  if (!n) return '—';
  if (n >= 1_000_000) return (n / 1_000_000).toFixed(n % 1_000_000 === 0 ? 0 : 1) + 'M';
  if (n >= 1000) return Math.round(n / 1000) + 'K';
  return String(n);
}

function fmtPrice(n) {
  if (n === null || n === undefined) return '—';
  if (n < 0) return 'Varies';   // router sentinel (-1/token): price depends on the routed model
  if (n === 0) return '$0.00';
  if (n < 0.01) return '<$0.01';
  if (n < 1) return '$' + n.toFixed(3);
  if (n < 10) return '$' + n.toFixed(2);
  return '$' + n.toFixed(1);
}

function priceClass(n, field) {
  if (n === null || n === undefined || n < 0) return '';
  if (n === 0) return 'price-free';
  const threshold = field === 'input' ? [0.5, 3, 15] : [2, 12, 50];
  if (n < threshold[0]) return 'price-cheap';
  if (n < threshold[1]) return 'price-mid';
  if (n < threshold[2]) return 'price-high';
  return 'price-expensive';
}

function fmtDate(ts) {
  if (!ts) return '—';
  return new Date(ts * 1000).toLocaleDateString('en-US', { year: 'numeric', month: 'short' });
}

function fmtUpdated(iso) {
  if (!iso) return 'unknown';
  const d = new Date(iso);
  const diff = Date.now() - d.getTime();
  const mins = Math.floor(diff / 60000);
  if (mins < 1) return 'just now';
  if (mins < 60) return mins + 'm ago';
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return hrs + 'h ago';
  return d.toLocaleDateString();
}

function escape(s) {
  return String(s ?? '').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
}

function isLightTheme() {
  return document.documentElement.getAttribute('data-theme') === 'light';
}
function isKnownProvider(id) {
  return Object.prototype.hasOwnProperty.call(PROVIDER_STYLE_DARK, id);
}
var PROVIDER_STYLE_DARK = {
    openai:       { color: '#10b981', bg: 'rgba(16,185,129,0.12)' },
    anthropic:    { color: '#f97316', bg: 'rgba(249,115,22,0.12)' },
    google:       { color: '#60a5fa', bg: 'rgba(96,165,250,0.12)' },
    'meta-llama': { color: '#818cf8', bg: 'rgba(129,140,248,0.12)' },
    mistralai:    { color: '#fb923c', bg: 'rgba(251,146,60,0.12)' },
    deepseek:     { color: '#38bdf8', bg: 'rgba(56,189,248,0.12)' },
    // Both slugs: spacexai is the canonical providerId, but /api/models is edge-cached
    // up to 4h and un-busted, so clients keep receiving x-ai for hours after a refresh.
    'x-ai':       { color: '#e2e8f0', bg: 'rgba(226,232,240,0.10)' },
    spacexai:     { color: '#e2e8f0', bg: 'rgba(226,232,240,0.10)' },
    cohere:       { color: '#4ade80', bg: 'rgba(74,222,128,0.12)' },
    perplexityai: { color: '#a78bfa', bg: 'rgba(167,139,250,0.12)' },
    cursor:       { color: '#60a5fa', bg: 'rgba(96,165,250,0.12)' },
    windsurf:     { color: '#38bdf8', bg: 'rgba(56,189,248,0.12)' },
    midjourney:   { color: '#c084fc', bg: 'rgba(192,132,252,0.12)' },
    replit:       { color: '#ff6b47', bg: 'rgba(255,107,71,0.12)' },
    lovable:      { color: '#f472b6', bg: 'rgba(244,114,182,0.12)' },
    vercel:       { color: '#2dd4bf', bg: 'rgba(45,212,191,0.12)' },
    suno:         { color: '#fd429c', bg: 'rgba(253,66,156,0.12)' },
    elevenlabs:   { color: '#f0653f', bg: 'rgba(240,101,63,0.12)' },
    kling:        { color: '#6def4e', bg: 'rgba(109,239,78,0.12)' },
    runway:       { color: '#8b85fc', bg: 'rgba(139,133,252,0.14)' },
    manus:        { color: '#e2e8f0', bg: 'rgba(226,232,240,0.10)' },
    microsoft:    { color: '#60a5fa', bg: 'rgba(0,120,212,0.12)' },
    baidu:        { color: '#3b82f6', bg: 'rgba(59,130,246,0.12)' },
    bytedance:    { color: '#f43f5e', bg: 'rgba(244,63,94,0.12)' },
    'bytedance-seed': { color: '#f43f5e', bg: 'rgba(244,63,94,0.12)' },
    minimax:      { color: '#a78bfa', bg: 'rgba(167,139,250,0.12)' },
    moonshotai:   { color: '#e2e8f0', bg: 'rgba(226,232,240,0.10)' },
    tencent:      { color: '#1eff7a', bg: 'rgba(30,255,122,0.10)' },
    xiaomi:       { color: '#f97316', bg: 'rgba(249,115,22,0.12)' },
    stepfun:      { color: '#fbbf24', bg: 'rgba(251,191,36,0.12)' },
    alibaba:      { color: '#fb923c', bg: 'rgba(251,146,60,0.12)' },
    kwaipilot:    { color: '#fb923c', bg: 'rgba(251,146,60,0.12)' },
    meituan:      { color: '#fbbf24', bg: 'rgba(251,191,36,0.12)' },
    qwen:         { color: '#fbbf24', bg: 'rgba(251,191,36,0.12)' },
    'z-ai':       { color: '#818cf8', bg: 'rgba(129,140,248,0.12)' },
    zhipuai:      { color: '#818cf8', bg: 'rgba(129,140,248,0.12)' },
    allenai:      { color: '#60a5fa', bg: 'rgba(96,165,250,0.12)' },
    'ibm-granite':{ color: '#3b82f6', bg: 'rgba(59,130,246,0.12)' },
    openrouter:   { color: '#94a3b8', bg: 'rgba(148,163,184,0.12)' },
    nvidia:       { color: '#76b900', bg: 'rgba(118,185,0,0.12)' },
  };
  var PROVIDER_STYLE_LIGHT = {
    openai:       { color: '#059669', bg: 'rgba(5,150,105,0.08)' },
    anthropic:    { color: '#c2410c', bg: 'rgba(194,65,12,0.08)' },
    google:       { color: '#2563eb', bg: 'rgba(37,99,235,0.08)' },
    'meta-llama': { color: '#4f46e5', bg: 'rgba(79,70,229,0.08)' },
    mistralai:    { color: '#c2410c', bg: 'rgba(194,65,12,0.08)' },
    deepseek:     { color: '#0284c7', bg: 'rgba(2,132,199,0.08)' },
    'x-ai':       { color: '#475569', bg: 'rgba(71,85,105,0.08)' },
    spacexai:     { color: '#475569', bg: 'rgba(71,85,105,0.08)' },
    cohere:       { color: '#15803d', bg: 'rgba(21,128,61,0.08)' },
    perplexityai: { color: '#7c3aed', bg: 'rgba(124,58,237,0.08)' },
    cursor:       { color: '#2563eb', bg: 'rgba(37,99,235,0.08)' },
    windsurf:     { color: '#0284c7', bg: 'rgba(2,132,199,0.08)' },
    midjourney:   { color: '#7c3aed', bg: 'rgba(124,58,237,0.08)' },
    replit:       { color: '#c2410c', bg: 'rgba(194,65,12,0.08)' },
    lovable:      { color: '#be185d', bg: 'rgba(190,24,93,0.08)' },
    vercel:       { color: '#0f766e', bg: 'rgba(15,118,110,0.08)' },
    suno:         { color: '#db2777', bg: 'rgba(219,39,119,0.08)' },
    elevenlabs:   { color: '#c2410c', bg: 'rgba(194,65,12,0.08)' },
    kling:        { color: '#15803d', bg: 'rgba(21,128,61,0.08)' },
    runway:       { color: '#4338ca', bg: 'rgba(67,56,202,0.08)' },
    manus:        { color: '#475569', bg: 'rgba(71,85,105,0.08)' },
    microsoft:    { color: '#1d4ed8', bg: 'rgba(29,78,216,0.08)' },
    baidu:        { color: '#1d4ed8', bg: 'rgba(29,78,216,0.08)' },
    bytedance:    { color: '#be123c', bg: 'rgba(190,18,60,0.08)' },
    'bytedance-seed': { color: '#be123c', bg: 'rgba(190,18,60,0.08)' },
    minimax:      { color: '#7c3aed', bg: 'rgba(124,58,237,0.08)' },
    moonshotai:   { color: '#475569', bg: 'rgba(71,85,105,0.08)' },
    tencent:      { color: '#15803d', bg: 'rgba(21,128,61,0.08)' },
    xiaomi:       { color: '#c2410c', bg: 'rgba(194,65,12,0.08)' },
    stepfun:      { color: '#a16207', bg: 'rgba(161,98,7,0.08)' },
    alibaba:      { color: '#c2410c', bg: 'rgba(194,65,12,0.08)' },
    kwaipilot:    { color: '#c2410c', bg: 'rgba(194,65,12,0.08)' },
    meituan:      { color: '#a16207', bg: 'rgba(161,98,7,0.08)' },
    qwen:         { color: '#a16207', bg: 'rgba(161,98,7,0.08)' },
    'z-ai':       { color: '#4f46e5', bg: 'rgba(79,70,229,0.08)' },
    zhipuai:      { color: '#4f46e5', bg: 'rgba(79,70,229,0.08)' },
    allenai:      { color: '#2563eb', bg: 'rgba(37,99,235,0.08)' },
    'ibm-granite':{ color: '#1d4ed8', bg: 'rgba(29,78,216,0.08)' },
    openrouter:   { color: '#475569', bg: 'rgba(71,85,105,0.08)' },
    nvidia:       { color: '#4d7c0f', bg: 'rgba(77,124,15,0.08)' },
  };
// A map's OWN value for key, else undefined. A bare map[key] reaches
// Object.prototype, so an upstream slug like "constructor" returns a function.
function ownGet(map, key) {
  return Object.prototype.hasOwnProperty.call(map, key) ? map[key] : undefined;
}

function getProviderStyle(providerId) {
  var map = isLightTheme() ? PROVIDER_STYLE_LIGHT : PROVIDER_STYLE_DARK;
  var fallback = isLightTheme()
    ? { color: '#475569', bg: 'rgba(71,85,105,0.08)' }
    : { color: '#94a3b8', bg: 'rgba(148,163,184,0.12)' };
  return ownGet(map, providerId) || fallback;
}

// Provider slug -> display name, interpolated from PROVIDERS in providers.ts so this
// cannot drift from the server. Retired slugs are folded in at render time, so this
// stays a plain lookup with no alias logic to maintain here.
var PROVIDER_NAMES = ${providerNamesLiteral};

// Resolve a provider id to the name a human should read. Two kinds of caller:
//
//  - the table chip, the filter pills and the pareto tooltip DO have a baked name
//    (m.provider, written by getProvider() at normalization) and pass it as the
//    fallback. The map wins over it on purpose: KV plus a 4h un-busted edge cache
//    keep serving the pre-rename name for hours, while this map is compiled into
//    every SSR render and is therefore never stale.
//
//  - the rankings leaderboard and the task-spend list have NO baked name, only a raw
//    model-id prefix (openrouter-json.ts derives it as slug.split('/')[0]), so they
//    pass the id alone. Those two printed "by x-ai" / "by meta-llama" / "by z-ai" for
//    every provider and always had.
//
// Normalization mirrors canonicalProviderId in providers.ts; the alias step does not
// need mirroring because the aliases are already folded into PROVIDER_NAMES. The
// prettified last resort mirrors getProvider()'s own fallback, so a provider missing
// from PROVIDERS reads the same here as it does server-side.
function providerLabel(id, fallbackName) {
  // Note the DOUBLED backslash: this whole file is one template literal, so a lone
  // backslash-s is an unknown escape and is silently dropped, shipping /s+/g -- a
  // regex matching the LETTER s. That turned some-new-vendor into ' ome new vendor'.
  var slug = String(id == null ? '' : id).toLowerCase().replace(/^~/, '').replace(/\\s+/g, '-');
  // Own-property check, not a bare index: a bare lookup reaches Object.prototype,
  // so a slug of 'constructor' or '__proto__' returns a truthy FUNCTION and gets
  // rendered as the label, bypassing both fallbacks below. Same guard chartSlot uses.
  var known = Object.prototype.hasOwnProperty.call(PROVIDER_NAMES, slug)
    ? PROVIDER_NAMES[slug]
    : null;
  if (known) return known;
  if (fallbackName) return fallbackName;
  if (!slug) return '';
  return slug.replace(/-/g, ' ').replace(/^./, function (c) { return c.toUpperCase(); });
}

// The rankings surfaces key models two ways: the leaderboard and the share chart by
// model id, the task-spend list by OpenRouter's dated permaslug. Resolve a key to a
// catalogue model through what OpenRouter itself publishes, the id or the model's
// canonicalSlug, and never by name similarity: a near-miss would credit one model's
// usage to another (the MODEL_MAP rule). Variant ids (:batch, :free, :tee) share their
// base model's canonicalSlug, so they are left out of that index and the base wins; a
// slug two base models share resolves to nothing. null means "keep the raw label".
var rankIndex = null, rankIndexFor = null;
function rankedModel(key) {
  if (!key) return null;
  if (rankIndexFor !== state.models) {
    var byId = Object.create(null), byCanon = Object.create(null);
    (state.models || []).forEach(function (m) {
      byId[m.id] = m;
      if (!m.canonicalSlug || m.id.indexOf(':') !== -1) return;
      (byCanon[m.canonicalSlug] = byCanon[m.canonicalSlug] || []).push(m);
    });
    rankIndex = { byId: byId, byCanon: byCanon };
    rankIndexFor = state.models;
  }
  var k = String(key);
  if (rankIndex.byId[k]) return rankIndex.byId[k];
  var c = rankIndex.byCanon[k];
  return c && c.length === 1 ? c[0] : null;
}

// A ranking row's name: the catalogue display name linked to its model page when the
// key resolves, otherwise the raw label as before, unlinked.
function rankedName(key, rawLabel) {
  var m = rankedModel(key);
  if (!m) return escape(rawLabel);
  return '<a href="/model/' + encodeURIComponent(m.slug || m.id) + '" class="lb-model-link">' +
    escape(m.name.replace(/^[^:]+: /, '')) + '</a>';
}

// Provider slugs whose vendored mark is a flat-black glyph and therefore needs
// inverting on the dark theme. Generated alongside the assets themselves so the two
// cannot drift — see scripts/build-provider-logos.mjs.
const MONO_LOGO_SLUGS = new Set(${monoLogoSlugsLiteral});
// Slugs with a real brand mark. Everything else is served a generated letter tile.
const MARK_LOGO_SLUGS = new Set(${markLogoSlugsLiteral});
const LOGO_ASSET_VERSION = ${logoAssetVersionLiteral};

// ── Provider AI product pages (for provider chip links) ─────────────────────
const PROVIDER_URLS = {
  // Major Western — link to AI product / API / models page
  openai:               'https://platform.openai.com/docs/models',
  anthropic:            'https://www.anthropic.com/claude',
  google:               'https://aistudio.google.com/',
  'meta-llama':         'https://ai.meta.com/models/',
  mistralai:            'https://mistral.ai/technology/',
  deepseek:             'https://www.deepseek.com/',
  // Both slugs - see the dark-theme map above for why the retired key stays.
  'x-ai':               'https://x.ai/grok',
  spacexai:             'https://x.ai/grok',
  cohere:               'https://cohere.com/models',
  perplexityai:         'https://www.perplexity.ai/',
  perplexity:           'https://www.perplexity.ai/',
  nvidia:               'https://build.nvidia.com/models',
  amazon:               'https://docs.aws.amazon.com/bedrock/latest/userguide/models-supported.html',
  microsoft:            'https://ai.azure.com/explore/models',
  inflection:           'https://inflection.ai/',
  writer:               'https://writer.com/',
  '01-ai':              'https://01.ai/',
  // Coding tools
  cursor:               'https://cursor.com/',
  windsurf:             'https://devin.ai/',
  codeium:              'https://devin.ai/',
  // Media / creative
  midjourney:           'https://www.midjourney.com/',
  suno:                 'https://suno.com/',
  elevenlabs:           'https://elevenlabs.io/',
  kling:                'https://kling.ai/',
  runway:               'https://runway.com/',
  // App builders / agents
  replit:               'https://replit.com/',
  lovable:              'https://lovable.dev/',
  vercel:               'https://v0.app/',
  manus:                'https://manus.im/',
  // Chinese — link to the actual AI chat/platform product
  qwen:                 'https://tongyi.aliyun.com/',
  alibaba:              'https://tongyi.aliyun.com/',
  baidu:                'https://yiyan.baidu.com/',
  bytedance:            'https://www.doubao.com/',
  'bytedance-seed':     'https://www.doubao.com/',
  minimax:              'https://minimax.io/platform',
  moonshotai:           'https://kimi.ai/',
  tencent:              'https://hunyuan.tencent.com/',
  xiaomi:               'https://mimo.xiaomi.com/',       // MiMo AI model page
  stepfun:              'https://stepfun.com/',
  zhipuai:              'https://chatglm.cn/',
  'z-ai':               'https://chatglm.cn/',
  kwaipilot:            'https://kwaipilot.kuaishou.com/',
  meituan:              'https://www.meituan.com/',
  // Research & open-source
  allenai:              'https://allenai.org/papers',
  eleutherai:           'https://www.eleuther.ai/',
  nousresearch:         'https://nousresearch.com/',
  ibm:                  'https://www.ibm.com/products/watsonx-ai',
  'ibm-granite':        'https://www.ibm.com/granite',
  // API / infra / community
  openrouter:           'https://openrouter.ai/models',
  ai21:                 'https://www.ai21.com/jamba',
  'arcee-ai':           'https://arcee.ai/',
  upstage:              'https://upstage.ai/',
  liquid:               'https://liquid.ai/',
  inception:            'https://inceptionlabs.ai/',
  'prime-intellect':    'https://primeintellect.ai/',
  essentialai:          'https://essential.ai/',
  switchpoint:          'https://switchpoint.ai/',
  'aion-labs':          'https://aionlabs.ai/',
  cognitivecomputations:'https://cognitivecomputations.com/',
  deepcogito:           'https://deepcogito.com/',
  mancer:               'https://mancer.tech/',
  morph:                'https://morph.so/',
  tngtech:              'https://www.tngtech.com/',
  'anthracite-org':     'https://anthracite.org/',
  relace:               'https://relace.ai/',
  'nex-agi':            'https://nexagi.com/',
};

// ── Model page URLs (link to the provider's own model/docs page) ─────────────
// Providers with per-model doc pages: use a template function.
// All others: link to provider's models listing or docs page.
const MODEL_PAGE_URLS = {
  openai:               null,  // handled per-model below
  anthropic:            'https://docs.anthropic.com/en/docs/about-claude/models/overview',
  google:               'https://ai.google.dev/gemini-api/docs/models',
  'meta-llama':         'https://ai.meta.com/models/',
  mistralai:            'https://mistral.ai/technology/',
  deepseek:             'https://huggingface.co/deepseek-ai',
  'x-ai':               'https://x.ai/grok',
  spacexai:             'https://x.ai/grok',
  cohere:               'https://cohere.com/models',
  perplexityai:         'https://docs.perplexity.ai/models/model-cards',
  perplexity:           'https://docs.perplexity.ai/models/model-cards',
  nvidia:               'https://build.nvidia.com/models',
  amazon:               'https://docs.aws.amazon.com/bedrock/latest/userguide/models-supported.html',
  microsoft:            'https://ai.azure.com/explore/models',
  qwen:                 'https://qwenlm.github.io/',
  alibaba:              'https://qwenlm.github.io/',
  baidu:                'https://yiyan.baidu.com/',
  bytedance:            'https://www.doubao.com/',
  'bytedance-seed':     'https://www.doubao.com/',
  minimax:              'https://minimax.io/platform',
  moonshotai:           'https://kimi.ai/',
  tencent:              'https://hunyuan.tencent.com/',
  xiaomi:               'https://mimo.xiaomi.com/',
  stepfun:              'https://stepfun.com/',
  zhipuai:              'https://chatglm.cn/',
  'z-ai':               'https://chatglm.cn/',
  ai21:                 'https://www.ai21.com/jamba',
  'arcee-ai':           'https://arcee.ai/',
  upstage:              'https://upstage.ai/',
  allenai:              'https://allenai.org/papers',
  nousresearch:         'https://nousresearch.com/',
  eleutherai:           'https://www.eleuther.ai/',
  'ibm-granite':        'https://www.ibm.com/granite',
  ibm:                  'https://www.ibm.com/products/watsonx-ai',
  liquid:               'https://liquid.ai/',
  inception:            'https://inceptionlabs.ai/',
  writer:               'https://writer.com/',
  inflection:           'https://inflection.ai/',
  morph:                'https://morph.so/',
  deepcogito:           'https://deepcogito.com/',
};

function getProviderUrl(providerId) {
  return ownGet(PROVIDER_URLS, providerId) ?? null;
}

function safeUrl(url) {
  // Reject anything that isn't https:// — guards against javascript: or data: injection
  // from supply-chain-compromised upstream data (e.g. OpenRouter API poisoning).
  // NOTE: a prefix check does NOT make the value safe to interpolate raw into an
  // href — a poisoned huggingFaceId carrying a double-quote plus a tag still
  // starts with https:// and breaks out of the attribute. Every caller must also
  // escape() at the attribute boundary.
  return (url && String(url).indexOf('https://') === 0) ? url : null;
}

// Off-site indicator on the model cell. Inline so it needs no network request and
// inherits currentColor in both themes.
var OUT_ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
  '<path d="M9 4h11v11"/><path d="M20 4L7.5 16.5"/><path d="M16 20H4V8"/></svg>';

// NOTE: this returns the VENDOR/Hugging Face URL, not our own page. Our
// /model/{slug} page is linked from the model name; this feeds the small
// external-link icon beside it.
function getModelUrl(m) {
  var url;
  // Prefer Hugging Face model card when OpenRouter advertises one — canonical for
  // open-weight families (DeepSeek, Qwen, Llama, Mistral, etc.) and always 200s.
  if (m.huggingFaceId) {
    url = 'https://huggingface.co/' + m.huggingFaceId;
  } else if (m.providerId === 'openai') {
    url = 'https://platform.openai.com/docs/models/' + m.slug;
  } else if (m.providerId === 'nvidia') {
    url = 'https://build.nvidia.com/' + m.id;
  } else {
    url = ownGet(MODEL_PAGE_URLS, m.providerId) || ownGet(PROVIDER_URLS, m.providerId) || 'https://openrouter.ai/' + m.id;
  }
  return safeUrl(url) || ('https://openrouter.ai/' + m.id);
}

// Provider marks are served from our own origin — see the /logo/:file route in
// index.ts for why, and for what a slug we have no mark for resolves to. The route
// answers for every provider, so there is no null case and no broken-image fallback.
// The ?v= token is what makes the route's year-long immutable TTL honest: the path is
// keyed by provider, not by content, so without it a changed mark — or a provider
// graduating from an initial tile to a real logo — would stay stale in a returning
// visitor's cache for a year.
function getProviderLogo(providerId) {
  return '/logo/' + encodeURIComponent(canonicalLogoSlug(providerId)) + '.svg?v=' + LOGO_ASSET_VERSION;
}
function canonicalLogoSlug(providerId) {
  return String(providerId || '').toLowerCase().replace(/^~/, '').replace(/\\s+/g, '-');
}

// App/agent icon: the app's own advertised favicon, else a letter-tile. The tile
// sits behind the <img>; a broken image removes itself and reveals the tile, which
// is the common case — OpenRouter advertises a faviconUrl for only ~4 of 20 apps and
// most of those point at a page rather than an image. The Google favicon proxy used
// to fill that gap; it was the last thing on the page calling Google, so it is gone
// and the tile now carries those rows.
function appIconHtml(a) {
  var letter = escape((((a.title || '?').trim().charAt(0)) || '?').toUpperCase());
  var tile = '<span class="lb-icon-tile">' + letter + '</span>';
  var src = safeUrl(a.faviconUrl);
  if (!src) return '<span class="lb-icon-wrap">' + tile + '</span>';
  return '<span class="lb-icon-wrap">' + tile +
    '<img class="lb-icon" src="' + escape(src) + '" alt="" loading="lazy" onerror="this.remove()"></span>';
}
function providerLogoImg(providerId) {
  // Mono marks are flat black so they read on the light theme and on the treemap's
  // white chip; CSS inverts them for the dark theme. currentColor cannot do this
  // job — it does not inherit into an SVG loaded through <img>.
  const slug = canonicalLogoSlug(providerId);
  const mono = MONO_LOGO_SLUGS.has(slug) ? ' provider-logo--mono' : '';
  // A letter tile is already a tile, so it fills the slot rather than shrinking inside another.
  const initial = MARK_LOGO_SLUGS.has(slug) ? '' : ' provider-logo--initial';
  return \`<img src="\${escape(getProviderLogo(providerId))}" class="provider-logo\${mono}\${initial}" alt="" width="13" height="13" loading="lazy">\`;
}

// Benchmark filter chips. Each one narrows the table to the models Epoch has
// actually scored on that eval, and makes it the Quality column — filtering by
// SWE-bench while the column still showed GPQA would leave every surviving row
// looking blank.
function renderBenchChips() {
  var row = document.getElementById('bench-filters');
  var host = document.getElementById('bench-select');
  if (!row || !host) return;
  var avail = availableBenchmarks();
  // A benchmark from the URL that has no coverage would empty the table: drop it.
  // Only once the data is in: before then nothing has coverage, and a valid link
  // would be cleared (and written out of the URL) before the fetch could confirm it.
  if (state.benchmarks) {
    if (state.benchFilter && !avail.some(function (x) { return x.b.id === state.benchFilter; })) state.benchFilter = null;
    if (state.benchFilter) setBenchPrimary(state.benchFilter);
  }
  if (!avail.length) { row.style.display = 'none'; return; }
  row.style.display = '';

  // The coverage count stays on every option: Epoch runs some evals on 70 models and
  // some on a dozen, and that gap decides whether a filter is useful.
  var html = '<option value=""' + (state.benchFilter ? '' : ' selected') + '>All benchmarks</option>';
  html += avail.map(function (x) {
    return '<option value="' + escape(x.b.id) + '"' + (state.benchFilter === x.b.id ? ' selected' : '') +
      ' title="' + escape(x.b.blurb) + ' Independently run by Epoch AI.">' +
      escape(x.b.label) + ' (' + x.n + ')</option>';
  }).join('');
  host.innerHTML = html;
}

// Search ignores hyphens, spaces and underscores, so "gpt6" finds "GPT-6".
function searchKey(s) { return String(s || '').toLowerCase().replace(/[-_ ]+/g, ''); }
function matchesSearch(q, fields) {
  var k = searchKey(q);
  if (!k) return true;
  for (var i = 0; i < fields.length; i++) if (searchKey(fields[i]).includes(k)) return true;
  return false;
}

// ── Table state in the URL ─────────────────────────────────────────────────────
// Search, type, providers, benchmark and sort live in the query string so a view
// like "cheapest vision models" can be shared or bookmarked (QA F9):
//   /?q=claude&cat=vision&provider=anthropic,openai&bench=gpqa_diamond&sort=blended&dir=asc
// Defaults are left out, other params are kept, and the hash stays the view's.
var URL_SORTS = { name: 'name', released: 'createdAt', context: 'contextWindow', input: 'inputPer1M',
  output: 'outputPer1M', blended: 'blendedPer1M', cached: 'cacheReadPer1M', quality: 'quality' };
var URL_CATS = ['text', 'vision', 'audio', 'reasoning', 'free', 'batch', 'opensource', 'deprecated'];
var URL_KEYS = ['q', 'cat', 'provider', 'bench', 'sort', 'dir'];
var tableUrlReady = false;   // until the URL is read, a render must not overwrite it

function parseTableQuery(search) {
  var p = new URLSearchParams(search), out = {};
  var q = (p.get('q') || '').slice(0, 100);
  if (q.trim()) out.search = q;
  if (URL_CATS.indexOf(p.get('cat')) !== -1) out.cat = p.get('cat');
  var prov = (p.get('provider') || '').split(',').filter(function (x) { return /^[a-z0-9][a-z0-9._-]*$/.test(x); });
  if (prov.length) out.providers = prov;
  var bench = p.get('bench');
  if (bench && /^[a-z0-9_]+$/.test(bench)) out.benchFilter = bench;
  var sort = p.get('sort');
  if (sort && Object.prototype.hasOwnProperty.call(URL_SORTS, sort)) {
    out.sortKey = URL_SORTS[sort];
    out.sortDir = p.get('dir') === 'desc' ? -1 : 1;
  }
  return out;
}

function tableQuery(search) {
  var p = new URLSearchParams(search);
  URL_KEYS.forEach(function (k) { p.delete(k); });
  var q = state.search.trim();
  if (q) p.set('q', q);
  if (state.cat !== 'all') p.set('cat', state.cat);
  if (state.providers.size) p.set('provider', Array.from(state.providers).sort().join(','));
  if (state.benchFilter) p.set('bench', state.benchFilter);
  if (state.sortKey !== 'createdAt' || state.sortDir !== -1) {
    for (var k in URL_SORTS) if (URL_SORTS[k] === state.sortKey) p.set('sort', k);
    p.set('dir', state.sortDir === 1 ? 'asc' : 'desc');
  }
  var s = p.toString().replace(/%2C/g, ',');
  return s ? '?' + s : '';
}

function syncTableUrl() {
  if (!tableUrlReady) return;
  var next = location.pathname + tableQuery(location.search) + location.hash;
  if (next !== location.pathname + location.search + location.hash) history.replaceState(null, '', next);
}

// Called once the catalogue is in state, before the first table render.
function applyTableQuery() {
  var u = parseTableQuery(location.search);
  if (u.search) { state.search = u.search; document.getElementById('search').value = u.search; }
  if (u.cat) {
    state.cat = u.cat;
    document.querySelectorAll('[data-cat]').forEach(function (t) { t.classList.toggle('active', t.dataset.cat === u.cat); });
  }
  if (u.providers) {
    // A provider the catalogue does not carry would empty the table with no pill to clear it.
    var known = new Set(state.models.map(function (m) { return m.providerId; }));
    state.providers = new Set(u.providers.filter(function (x) { return known.has(x); }));
  }
  if (u.benchFilter) state.benchFilter = u.benchFilter;   // validated in renderBenchChips
  if (u.sortKey) { state.sortKey = u.sortKey; state.sortDir = u.sortDir; paintSortHeaders(); }
  tableUrlReady = true;
}

// ── Filter & Sort ─────────────────────────────────────────────────────────────
function filterModels() {
  let list = state.models;
  const q = state.search.toLowerCase().trim();

  if (q) {
    list = list.filter(m => matchesSearch(q, [m.name, m.provider, m.id]));
  }

  if (state.cat !== 'all') {
    list = list.filter(m => {
      switch (state.cat) {
        case 'text':       return m.outputModalities?.includes('text') && !m.isVision;
        case 'vision':     return m.isVision;
        case 'audio':      return m.inputModalities?.includes('audio') || m.outputModalities?.includes('audio');
        case 'reasoning':  return m.isReasoning;
        case 'free':       return m.isFree;
        case 'batch':      return isBatchModel(m);
        case 'opensource': return m.isOpenSource;
        case 'deprecated': return m.isDeprecated;
        default: return true;
      }
    });
  }

  if (state.providers.size > 0) {
    list = list.filter(m => state.providers.has(m.providerId));
  }

  // Benchmark filter: keep only models carrying a verified score on the chosen
  // eval. Unscored models are removed rather than sorted last — an absent score
  // is not a low score, and the point of the chip is to compare like with like.
  if (state.benchFilter) {
    list = list.filter(m => {
      const row = state.benchIndex[m.id];
      return !!(row && row[state.benchFilter]);
    });
  }

  // Sort
  const key = state.sortKey;
  list = [...list].sort((a, b) => {
    let av = a[key], bv = b[key];
    // A negative price is the router sentinel ("Varies"), not the cheapest row:
    // sink it with the missing values in both directions.
    if (typeof av === 'number' && av < 0) av = null;
    if (typeof bv === 'number' && bv < 0) bv = null;
    if (av === null || av === undefined) av = state.sortDir === 1 ? Infinity : -Infinity;
    if (bv === null || bv === undefined) bv = state.sortDir === 1 ? Infinity : -Infinity;
    if (typeof av === 'string') return av.localeCompare(bv) * state.sortDir;
    return (av - bv) * state.sortDir;
  });

  return list;
}

function filterSubs() {
  if (state.subCat === 'all') return state.subscriptions;
  return state.subscriptions.filter(s => s.category === state.subCat);
}

// ── Render Table ──────────────────────────────────────────────────────────────
function renderTable() {
  syncTableUrl();
  const tbody = document.getElementById('models-tbody');
  const list = filterModels();
  document.getElementById('filtered-count').textContent = list.length.toLocaleString();

  if (list.length === 0) {
    tbody.innerHTML = '<tr><td colspan="9"><div class="empty-state"><h3>No models found</h3><p>Try adjusting your filters or search query.</p></div></td></tr>';
    return;
  }

  tbody.innerHTML = list.map(m => {
    const modIcons = buildModIcons(m);
    const inPClass = priceClass(m.inputPer1M, 'input');
    const outPClass = priceClass(m.outputPer1M, 'output');
    const depClass = m.isDeprecated ? ' row-deprecated' : '';
    const logoImg = providerLogoImg(m.providerId);
    const modelUrl = getModelUrl(m);

    const ctxTag = m.contextWindow ? \`<span class="ctx-tag">\${fmtCtx(m.contextWindow)}</span>\` : '';
    const mobileBadges = buildMobileMeta(m);
    const mobileMeta = (ctxTag || mobileBadges) ? \`<div class="mobile-meta">\${ctxTag}\${mobileBadges}</div>\` : '';

    return \`<tr class="model-row\${depClass}">
      <td class="model-cell">
        <div class="model-cell-head">
          <span class="logo-tile" aria-hidden="true">\${logoImg}</span>
          <a href="/model/\${encodeURIComponent(m.slug || m.id)}" class="model-link">
            <span class="model-name">\${escape(shortModelName(m))}</span>
            <span class="model-provider">\${escape(providerLabel(m.providerId, m.provider))}</span>
          </a>
          <a href="\${escape(modelUrl)}" target="_blank" rel="noopener" class="model-out" title="Open \${escape(m.name)} on the vendor's site" aria-label="Open \${escape(m.name)} on the vendor's site">\${OUT_ICON}</a>
        </div>
        \${mobileMeta}
      </td>
      <td class="released">\${fmtDate(m.createdAt)}</td>
      <td class="ctx num">\${fmtCtx(m.contextWindow)}</td>
      <td class="num"><span class="price \${inPClass}">\${fmtPrice(m.inputPer1M)}</span>\${priceMark(m)}</td>
      <td class="num"><span class="price \${outPClass}">\${fmtPrice(m.outputPer1M)}</span>\${priceMark(m)}</td>
      <td class="num"><span class="price price-blended \${priceClass(m.blendedPer1M, 'input')}">\${fmtPrice(m.blendedPer1M)}</span></td>
      <td class="num">\${cachedCell(m)}</td>
      <td>\${qualityCell(m)}</td>
      <td><div class="modality-icons">\${modIcons}</div></td>
    </tr>\`;
  }).join('');
}

// Cached-input cell. Two things this must not do, both of which were tempting.
// It must not print $0.00 when the model publishes no cache price: a third of the
// catalogue publishes none, and "free" would sort ahead of every real price (the
// same class of fabrication as the fake-7D bug). And it must not sell a cheap
// cache READ without the write alongside it, because the write is not always a
// discount — Anthropic charges $5.00/1M to write Opus 5.5's cache against $4.00
// to send the prompt uncached, so a cache that is written once and read once
// LOSES money. The dagger marks exactly that case; the tooltip carries the sums.
function fmtPriceFine(n) {
  if (n === null || n === undefined) return '—';
  if (n === 0) return '$0.00';
  if (n < 0.01) return '$' + n.toFixed(4);
  return fmtPrice(n);
}

// Price variation from pricing.overrides, for the price cell's tooltip. A time
// window can be dearer OR cheaper than the headline (DeepSeek V4.1 Flash 1017's
// headline is its PEAK), so the direction comes from the numbers, never the label.
function priceVariation(m) {
  var parts = [];
  var w = m.timeWindows, base = m.inputPer1M;
  if (w && w.length && base !== null && base !== undefined) {
    var lo = base, hi = base;
    for (var i = 0; i < w.length; i++) {
      var p = w[i].inputPer1M;
      if (p === null || p === undefined) continue;
      if (p < lo) lo = p;
      if (p > hi) hi = p;
    }
    var s = 'Price changes by time of day (UTC)';
    if (lo < base) s += ': as low as ' + fmtPrice(lo) + ' input';
    if (hi > base) s += (lo < base ? ', ' : ': ') + 'up to ' + fmtPrice(hi) + ' input';
    parts.push(s + '. Schedule on the model page');
  }
  var t = m.longContext;
  if (t && t.length) {
    parts.push(t.map(function (x) {
      return 'Re-prices above ' + fmtCtx(x.minPromptTokens) + ' prompt tokens: ' +
        fmtPrice(x.inputPer1M) + ' in / ' + fmtPrice(x.outputPer1M) + ' out';
    }).join('; '));
  }
  return parts.join('. ');
}
function priceMark(m) {
  var v = priceVariation(m);
  return v ? '<span class="cache-dagger" title="' + escape(v) + '">‡</span>' : '';
}

function cachedCell(m) {
  var read = m.cacheReadPer1M;
  var write = m.cacheWritePer1M;
  var write1h = m.cacheWrite1hPer1M;
  var prompt = m.inputPer1M;
  var havePrompt = prompt !== null && prompt !== undefined;
  var haveWrite = write !== null && write !== undefined;

  // No READ price is still the em dash — there is no comparable number to sort by —
  // but a published WRITE price must not vanish with it. Three models (all Qwen)
  // publish a write and no read, and one of them prices the write ABOVE its prompt,
  // which is exactly the case the dagger exists to warn about.
  if (read === null || read === undefined) {
    var noRead = 'This model publishes no cached-read price';
    if (haveWrite) noRead += ' · cache write ' + fmtPriceFine(write) + '/1M';
    if (write1h !== null && write1h !== undefined) noRead += ' · cache write ' + fmtPriceFine(write1h) + '/1M (1 hour TTL)';
    return '<span class="q-none" title="' + escape(noRead) + '">—</span>';
  }

  var parts = ['Cached read ' + fmtPriceFine(read) + '/1M'];
  // Only claim a saving that exists. Five models price the cached read EXACTLY at
  // their prompt price, where the old "1.0x cheaper" was simply false.
  if (havePrompt && prompt > 0 && read > 0) {
    if (read >= prompt) {
      parts.push('no cheaper than the ' + fmtPriceFine(prompt) + ' uncached prompt, so a cache hit saves nothing');
    } else if (prompt / read < 1.05) {
      // "1.0x cheaper" reads as "not cheaper at all" and buries the real figure. Six
      // models sit here (z-ai/glm-5.3-flash, deepseek-v4-pro-0813 and four -latest
      // aliases) saving 1.3%-4.3%, which toFixed(1) flattened to 1.0x. Below 5% the
      // percentage is the honest unit; 5% matches the hosts panel's own
      // "all priced within ~5% of each other" threshold.
      parts.push('only ' + Math.round((1 - read / prompt) * 100) + '% cheaper than the ' +
                 fmtPriceFine(prompt) + ' uncached prompt');
    } else {
      parts.push((prompt / read).toFixed(1) + 'x cheaper than the ' + fmtPriceFine(prompt) + ' uncached prompt');
    }
  }
  if (haveWrite) parts.push('Cache write ' + fmtPriceFine(write) + '/1M (5 min TTL)');
  if (write1h !== null && write1h !== undefined) {
    parts.push('Cache write ' + fmtPriceFine(write1h) + '/1M (1 hour TTL)');
  }

  var dearWrite = haveWrite && havePrompt && write > prompt;
  if (dearWrite) {
    var note = 'WRITE COSTS MORE THAN THE UNCACHED PROMPT';
    // Payback counts READS AFTER the write, and the write request itself replaces an
    // uncached send, so that send must be credited: break even where
    //   write + R*read = (R+1)*prompt  ->  R = (write - prompt) / (prompt - read).
    // Charging the write without the credit (the first version shipped
    // write/(prompt-read)) overstates the threshold by ~5x — it reported 1.3 reads for
    // Opus 5.5 where the true figure is 0.26, i.e. the first reuse already pays.
    // Guarded on prompt > read strictly: five models price read == prompt, which makes
    // the denominator zero and printed Infinity.
    if (prompt > read) {
      var reads = Math.max(1, Math.ceil((write - prompt) / (prompt - read)));
      note += ' — it pays back after ' + reads + (reads === 1 ? ' reuse' : ' reuses') + ' of the same prefix';
    } else {
      note += ' and a cache hit is no cheaper than the prompt, so caching never pays here';
    }
    parts.push(note);
  }
  return '<span class="price ' + priceClass(read, 'input') + '" title="' + escape(parts.join(' · ')) + '">' +
    fmtPriceFine(read) + (dearWrite ? '<span class="cache-dagger" aria-hidden="true">†</span>' : '') + '</span>';
}

// Quality cell. Renders NOTHING when we have no verified score — an em dash that
// could read as "scored zero" is worse than an honest blank, and every number
// carries its citation in the title attribute.
function qualityCell(m) {
  var s = m.qualityScore;
  if (!s) return '<span class="q-none" title="No independently-run score published for this model">—</span>';
  var pct = (s.score * 100).toFixed(1);
  var err = s.stderr ? ' ±' + (s.stderr * 100).toFixed(1) : '';
  var tip = s.benchmark + ': ' + pct + '%' + err +
    (s.variant ? ' (' + s.variant + ' effort)' : '') +
    (s.recordedAt ? ' · run ' + s.recordedAt : '') +
    ' · ' + s.source + (s.isSelfReported ? ' (self-reported)' : ' (independently run)');
  return '<span class="q-score" title="' + escape(tip) + '">' +
    '<span class="q-bar"><span class="q-fill" style="width:' + Math.max(2, Math.min(100, s.score * 100)) + '%"></span></span>' +
    '<span class="q-num">' + pct + '</span></span>';
}

// A :batch twin is the same model sold through an async batch API at a lower
// price. Keyed on the id suffix, never the name: "Batch Writer" is not a batch twin.
function isBatchModel(m) {
  return typeof m.id === 'string' && m.id.endsWith(':batch');
}
function batchBadge(m) {
  return isBatchModel(m) ? '<span class="badge" title="Batch API: the same model at a lower price, with results returned async (not in real time)">Batch</span>' : '';
}

function buildModIcons(m) {
  const badges = [];
  // Status: only the exception is tagged
  if (m.isDeprecated) badges.push('<span class="badge badge-deprecated">Deprecated</span>');
  // Modalities
  const hasText = m.outputModalities?.includes('text');
  const hasImageOut = m.outputModalities?.includes('image');
  const hasVideoOut = m.outputModalities?.includes('video');
  const hasAudio = m.inputModalities?.includes('audio') || m.outputModalities?.includes('audio');
  if (hasText)     badges.push('<span class="badge badge-text">Text</span>');
  if (m.isVision)  badges.push('<span class="badge badge-vision">Vision</span>');
  if (hasImageOut) badges.push('<span class="badge badge-image-gen">Image</span>');
  if (hasVideoOut) badges.push('<span class="badge badge-video">Video</span>');
  if (hasAudio)    badges.push('<span class="badge badge-audio">Audio</span>');
  if (m.isReasoning) badges.push('<span class="badge badge-reasoning">Reasoning</span>');
  if (m.isFree)    badges.push('<span class="badge badge-free">Free</span>');
  if (isBatchModel(m)) badges.push(batchBadge(m));
  return badges.join('');
}

function buildMobileMeta(m) {
  const b = [];
  if (m.isFree)    b.push('<span class="badge badge-free">Free</span>');
  if (isBatchModel(m)) b.push(batchBadge(m));
  if (m.isVision)  b.push('<span class="badge badge-vision">Vision</span>');
  if (m.isReasoning) b.push('<span class="badge badge-reasoning">Reasoning</span>');
  if (m.outputModalities?.includes('image')) b.push('<span class="badge badge-image-gen">Image</span>');
  if (m.outputModalities?.includes('video')) b.push('<span class="badge badge-video">Video</span>');
  if (m.inputModalities?.includes('audio') || m.outputModalities?.includes('audio')) b.push('<span class="badge badge-audio">Audio</span>');
  if (m.isDeprecated) b.push('<span class="badge badge-deprecated">Deprecated</span>');
  return b.join('');
}

// ── Render Provider Filters ────────────────────────────────────────────────────
function renderProviderFilters() {
  const providerCounts = {};
  for (const m of state.models) {
    providerCounts[m.providerId] = (providerCounts[m.providerId] || { name: m.provider, count: 0 });
    providerCounts[m.providerId].count++;
  }

  const sorted = Object.entries(providerCounts)
    .sort((a, b) => b[1].count - a[1].count)
    .slice(0, 12);

  const container = document.getElementById('provider-filters');
  container.innerHTML = sorted.map(([pid, info]) => {
    const ps = getProviderStyle(pid);
    const active = state.providers.has(pid) ? ' active' : '';
    const logo = providerLogoImg(pid);
    return \`<button class="filter-pill\${active}" data-provider="\${escape(pid)}"
      style="\${active ? 'background:' + ps.bg + ';border-color:' + ps.color + ';color:' + ps.color : ''}"
    >\${logo}\${escape(providerLabel(pid, info.name))} <span style="opacity:0.5">\${info.count}</span></button>\`;
  }).join('');

  container.querySelectorAll('[data-provider]').forEach(btn => {
    btn.addEventListener('click', () => {
      const pid = btn.dataset.provider;
      if (state.providers.has(pid)) {
        state.providers.delete(pid);
        btn.classList.remove('active');
        btn.removeAttribute('style');
      } else {
        state.providers.add(pid);
        const ps = getProviderStyle(pid);
        btn.classList.add('active');
        btn.style.cssText = \`background:\${ps.bg};border-color:\${ps.color};color:\${ps.color}\`;
      }
      updateProviderToggle();
      renderTable();
    });
  });
  updateProviderToggle();
}

function updateProviderToggle() {
  var btn = document.getElementById('provider-toggle');
  if (!btn) return;
  var n = state.providers.size;
  btn.classList.toggle('active', n > 0);
  btn.firstChild.textContent = n ? 'Providers · ' + n + ' ' : 'Providers ';
}

// ── Render Subscriptions ───────────────────────────────────────────────────────
function fmtVerified(iso) {
  const m = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
  const p = String(iso).split('-');
  return (m[+p[1] - 1] || '') + ' ' + p[0];
}

// Per-benchmark leader, with the gap to #2 measured in standard errors.
// sigma < 1 means the leader is inside its own error bar — a statistical tie,
// not a winner. Several of the benchmarks we surface are saturated at the top
// (GPQA Diamond, OTIS Mock AIME), so this has to be checked, not assumed.
// (No backticks in this block: it lives inside the page template literal.)
function benchLeader(benchId) {
  var rows = [];
  for (var i = 0; i < state.models.length; i++) {
    var m = state.models[i];
    if (m.isDeprecated) continue;
    var s = state.benchIndex[m.id] && state.benchIndex[m.id][benchId];
    if (s) rows.push({ m: m, score: s.score, stderr: s.stderr || 0 });
  }
  if (rows.length < 2) return null;
  rows.sort(function (a, b) { return b.score - a.score; });
  var gap = rows[0].score - rows[1].score;
  // Standard error of the DIFFERENCE, not of the leader. Dividing by one model's
  // stderr answers "how far is #1 from its own mean", which is not the question —
  // both scores are measurements with error, so the comparison combines them in
  // quadrature. The old form overstated separation by up to √2 and made the "1σ"
  // gate behave like ~0.7σ. Measured against live data on 2026-08-12, no
  // benchmark changed sides, but FrontierMath T4 read 0.94 where the honest
  // figure is 0.62 — one good run from being crowned on noise, which is the exact
  // failure this gate exists to prevent.
  // BOTH sides must publish a usable stderr. Combining in quadrature treats a
  // missing one as exactly zero — perfect certainty — so a model with no
  // published error could be crowned on the strength of its RUNNER-UP's error
  // bar alone (null vs 0.01 across a 0.02 gap reads as 2σ). 3 of 337 Epoch scores
  // currently carry no usable stderr, so this is reachable, not theoretical.
  // Unknown uncertainty means unproven, which is a tie.
  var e1 = rows[0].stderr, e2 = rows[1].stderr;
  var err = (e1 > 0 && e2 > 0) ? Math.sqrt(e1 * e1 + e2 * e2) : 0;
  return {
    m: rows[0].m,
    score: rows[0].score,
    runnerUp: rows[1].m,
    gap: gap,
    sigma: err > 0 ? gap / err : 0,
  };
}

// The surfaced benchmark that best separates its leader. Returns null when none
// of them do — in which case the strip simply omits the card.
// How separated a leader must be before the strip will call it best at anything.
//
// Raised from 1σ once the card started saying "most factually accurate" out loud.
// 1σ is ~68% for a SINGLE comparison, and this is not one: it takes the largest
// gap across six benchmarks and reports that, so the winner is selected precisely
// for looking good — the multiple-comparisons problem, which inflates the false
// positive rate well past the nominal figure. A plain-English superlative has to
// be backed by more than the weakest threshold that produced it.
//
// Costs nothing on current data (SimpleQA leads at 2.9σ) and the card simply
// disappears if nothing qualifies, which is the designed behaviour, not a gap.
var BENCH_LEAD_SIGMA = ${BENCH_LEAD_SIGMA};

function leadingBenchmark() {
  if (!state.benchmarks) return null;
  var best = null;
  for (var i = 0; i < state.benchmarks.benchmarks.length; i++) {
    var b = state.benchmarks.benchmarks[i];
    var l = benchLeader(b.id);
    if (!l || l.sigma < BENCH_LEAD_SIGMA) continue;   // inside the error bars → no claim
    if (!best || l.sigma > best.sigma) { best = l; best.label = b.label; best.id = b.id; }
  }
  return best;
}

// What each benchmark actually tells a buyer. Epoch's own one-line blurbs are
// descriptions of the eval ("Factual accuracy / hallucination"); these are the
// same fact stated as the thing a reader is choosing between. Keyed by id, not
// label, so a rename upstream falls back rather than silently mislabelling.
var BENCH_OUTCOME = {
  simpleqa_verified: 'most factually accurate',
  swe_bench_verified: 'best at real code fixes',
  gpqa_diamond: 'best at science reasoning',
  frontiermath_t13: 'best at research maths',
  frontiermath_t4: 'best at the hardest maths',
  otis_mock_aime: 'best at competition maths',
};

// ── Superlative strip ─────────────────────────────────────────────────────────
// llm-stats' hero pattern, re-pointed. Theirs answers "what's strongest";
// ours answers "what's the best deal", which is the only version we can claim
// honestly and the only one that uses both of our axes.
function renderSuperlatives() {
  var el = document.getElementById('superlatives');
  if (!el) return;
  var pts = paretoPoints();          // priced + scored + not deprecated
  if (pts.length < 3) { el.hidden = true; return; }

  var live = state.models.filter(function (m) { return !m.isDeprecated; });
  var cards = [];
  // One model per strip. Without this, "best value" and "cheapest ≥85%" both
  // resolve to the same model whenever the value leader is also the cheapest
  // capable one — which is exactly what the current data does.
  var used = {};
  // big: the card's one number. price: true when that number is a price, which is
  // the only case it takes the cheap-price colour.
  function add(key, m, big, price, meta, title) {
    if (!m || used[m.slug]) return;
    used[m.slug] = 1;
    cards.push({ k: key, name: m.name, big: big, price: price, meta: meta, slug: m.slug, title: title || '' });
  }
  var primaryLabel = (state.benchmarks.benchmarks.find(function (b) { return b.id === state.benchPrimary; }) || {}).label || '';

  // Best value: highest score per dollar among models scoring in the top half.
  // Restricting to the top half stops a cheap-but-weak model winning on ratio
  // alone — "value" has to mean usable quality, not just a small denominator.
  var scores = pts.map(function (p) { return p.score; }).sort(function (a, b) { return a - b; });
  var median = scores[Math.floor(scores.length / 2)];
  var capable = pts.filter(function (p) { return p.score >= median; });
  if (capable.length) {
    var best = capable.reduce(function (x, y) { return (y.score / y.price) > (x.score / x.price) ? y : x; });
    add('best value', best.m, fmtPrice(best.price), true, 'per 1M blended · ' + best.score.toFixed(1) + '% ' + primaryLabel);
  }

  // Top score — but ONLY from a benchmark whose leader is actually separated from
  // the pack. GPQA Diamond is saturated (top 10 models within one stderr of each
  // other), so ranking on it hands "#1" to whoever won a coin flip: a 0.5pp lead
  // with ±1.6pp error bars. Claiming that is the same error as the fake-7D bug —
  // presenting noise as a result. We pick the benchmark with the largest lead
  // measured in standard errors, and if nothing clears 1σ we show no card at all.
  // The other four cards name a user OUTCOME — best value, best open weights,
  // cheapest ≥85%, largest context. This one named an artifact ("top score ·
  // SimpleQA Verified"), which is the one card a visitor cannot act on: almost
  // nobody knows what SimpleQA measures, so "77.3%" floats free of any meaning.
  // The benchmark's own subject IS the useful claim, so lead with it and keep
  // the benchmark named in the meta line, because a site that cites everything
  // must not start asserting "most factually accurate" from nowhere.
  //
  // Unknown ids fall back to the old wording rather than inventing a phrase for
  // a benchmark nobody here has read — Epoch adds evals, and a wrong plain-English
  // gloss is worse than a dry one.
  var lead = leadingBenchmark();
  if (lead) {
    // Own-property check: a plain object inherits constructor, toString and
    // friends, so a benchmark id colliding with one would resolve to a FUNCTION
    // and get stringified into the card instead of taking the fallback.
    var outcome = Object.prototype.hasOwnProperty.call(BENCH_OUTCOME, lead.id)
      ? BENCH_OUTCOME[lead.id]
      : ('top score · ' + lead.label);
    // The margin is the point of the 1σ gate, and it is invisible on the card
    // unless we say it. Hover carries the full claim: who is second, by how much,
    // and how many error bars clear — so the superlative is checkable, not asserted.
    var why = 'Leads ' + lead.label + ' by ' + (lead.gap * 100).toFixed(1) + 'pp over ' +
      shortModelName(lead.runnerUp) + ' — ' + lead.sigma.toFixed(1) +
      '× the combined error bars. A benchmark is only used here when its leader clears ' +
      BENCH_LEAD_SIGMA + '×; where the top models overlap, we show no winner at all.';
    add(outcome, lead.m, (lead.score * 100).toFixed(1) + '%', false,
        lead.label + ' · ' + fmtPrice(blendedPrice(lead.m)) + ' per 1M',
        why);
  }

  // Highest-scoring OPEN-WEIGHTS model. Deliberately the best, not the cheapest:
  // labelling the cheapest one "best open weights" reads as a quality claim and
  // would have surfaced a 29.9% model under that heading.
  var oss = pts.filter(function (p) { return p.m.isOpenSource; });
  if (oss.length) {
    var bestOss = oss.reduce(function (x, y) { return y.score > x.score ? y : x; });
    add('best open weights', bestOss.m, bestOss.score.toFixed(1) + '%', false, primaryLabel + ' · ' + fmtPrice(bestOss.price) + ' per 1M');
  }

  // Cheapest model that still clears 85% — "the cheapest thing you can ship on".
  var strong = pts.filter(function (p) { return p.score >= 85; });
  if (strong.length) {
    var cheapStrong = strong.reduce(function (x, y) { return y.price < x.price ? y : x; });
    add('cheapest ≥85%', cheapStrong.m, fmtPrice(cheapStrong.price), true, 'per 1M blended · ' + cheapStrong.score.toFixed(1) + '% ' + primaryLabel);
  }

  // Largest context among priced models.
  var ctx = live.filter(function (m) { return m.contextWindow && blendedPrice(m) !== null; });
  if (ctx.length) {
    var big = ctx.reduce(function (x, y) { return y.contextWindow > x.contextWindow ? y : x; });
    add('largest context', big, fmtCtx(big.contextWindow), false, 'tokens · ' + fmtPrice(blendedPrice(big)) + ' per 1M');
  }

  el.innerHTML = cards.slice(0, 5).map(function (c) {
    return '<a class="sup" href="/model/' + encodeURIComponent(c.slug) + '"' +
      (c.title ? ' title="' + escape(c.title) + '"' : '') + '>' +
      '<span class="sup-k">' + escape(c.k.charAt(0).toUpperCase() + c.k.slice(1)) + '</span>' +
      '<span class="sup-big' + (c.price ? ' is-price' : '') + '">' + escape(c.big) + '</span>' +
      '<span class="sup-v">' + escape(shortModelName({ name: c.name })) + '</span>' +
      '<span class="sup-m">' + escape(c.meta) + '</span></a>';
  }).join('');
  el.style.setProperty('--sup-n', String(Math.min(cards.length, 5)));
  el.hidden = cards.length === 0;
}

// ── Price vs Quality frontier ─────────────────────────────────────────────────
// Log-x (blended $/1M) against benchmark score. The dashed green step line is the
// Pareto frontier: at every price point it is the best score money buys. A dot
// above-and-left of the line is dominated — something cheaper scores higher.

// OpenRouter names models "Provider: Model" ("DeepSeek: DeepSeek V4 Flash 0731").
// On the chart the dot already carries the provider colour, so the prefix is pure
// noise — and it is what makes the frontier labels overlap.
function shortModelName(m) {
  var n = m.name || m.slug || m.id;
  var i = n.indexOf(': ');
  return i > 0 ? n.slice(i + 2) : n;
}

function paretoPoints() {
  var out = [];
  for (var i = 0; i < state.models.length; i++) {
    var m = state.models[i];
    var s = state.benchIndex[m.id] && state.benchIndex[m.id][state.benchPrimary];
    // Free models are excluded, not hidden by accident: log(0) has no home on
    // this axis and "free" is a different value proposition (use the Free filter).
    if (!s || !m.blendedPer1M || m.blendedPer1M <= 0) continue;
    if (m.isDeprecated) continue;
    out.push({ m: m, price: m.blendedPer1M, score: s.score * 100, s: s });
  }
  return out.sort(function (a, b) { return a.price - b.price; });
}

function paretoFrontier(pts) {
  // pts already price-ascending. Keep a point when nothing cheaper scores as high.
  var front = [], best = -Infinity;
  for (var i = 0; i < pts.length; i++) {
    if (pts[i].score > best) { front.push(pts[i]); best = pts[i].score; }
  }
  return front;
}

function renderPareto() {
  var sect = document.getElementById('pareto-section');
  var body = document.getElementById('pareto-body');
  if (!sect || !body) return;

  if (!state.benchmarks || !state.benchmarks.models || !state.benchmarks.models.length) {
    sect.style.display = 'none';
    return;
  }
  sect.style.display = '';

  // Benchmark toggle — only offer benchmarks that actually have coverage, so a
  // sparsely-run eval can't present as an empty chart.
  var toggle = document.getElementById('pareto-bench-toggle');
  var avail = availableBenchmarks().map(function (x) { return x.b; });
  if (avail.length && toggle) {
    toggle.innerHTML = avail.map(function (b) {
      return '<button class="period-btn' + (b.id === state.benchPrimary ? ' active' : '') +
        '" data-bench="' + b.id + '" title="' + escape(b.blurb) + '">' + escape(b.label) + '</button>';
    }).join('');
  }

  var pts = paretoPoints();
  if (pts.length < 3) {
    body.innerHTML = '<div class="ms-empty">Not enough scored models with published pricing for this benchmark yet.</div>';
    renderParetoCredit(0);
    return;
  }

  var front = paretoFrontier(pts);
  var onFront = new Set(front.map(function (p) { return p.m.id; }));

  var W = 880, H = 420, PAD_L = 52, PAD_R = 18, PAD_T = 18, PAD_B = 46;
  var plotW = W - PAD_L - PAD_R, plotH = H - PAD_T - PAD_B;

  var minP = pts[0].price, maxP = pts[pts.length - 1].price;
  var lo = Math.log10(minP), hi = Math.log10(maxP);
  if (hi - lo < 0.5) { lo -= 0.25; hi += 0.25; }  // avoid a degenerate axis
  var scores = pts.map(function (p) { return p.score; });
  var minS = Math.min.apply(null, scores), maxS = Math.max.apply(null, scores);
  var padS = Math.max(2, (maxS - minS) * 0.12);
  var sLo = Math.max(0, minS - padS), sHi = Math.min(100, maxS + padS);

  var x = function (p) { return PAD_L + ((Math.log10(p) - lo) / (hi - lo)) * plotW; };
  var y = function (s) { return PAD_T + plotH - ((s - sLo) / (sHi - sLo)) * plotH; };

  var svg = '<svg class="pareto-svg" viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="Price versus benchmark score scatter plot">';

  // Y grid + ticks
  var ySteps = 5;
  for (var i = 0; i <= ySteps; i++) {
    var sv = sLo + ((sHi - sLo) * i) / ySteps;
    var yy = y(sv);
    svg += '<line class="pareto-grid" x1="' + PAD_L + '" y1="' + yy.toFixed(1) + '" x2="' + (W - PAD_R) + '" y2="' + yy.toFixed(1) + '"/>';
    svg += '<text class="pareto-tick" x="' + (PAD_L - 8) + '" y="' + (yy + 3.5).toFixed(1) + '" text-anchor="end">' + sv.toFixed(0) + '%</text>';
  }

  // X ticks at decade boundaries ($0.01, $0.1, $1, $10, $100)
  for (var d = Math.floor(lo); d <= Math.ceil(hi); d++) {
    var pv = Math.pow(10, d);
    if (Math.log10(pv) < lo - 0.001 || Math.log10(pv) > hi + 0.001) continue;
    var xx = x(pv);
    svg += '<line class="pareto-grid" x1="' + xx.toFixed(1) + '" y1="' + PAD_T + '" x2="' + xx.toFixed(1) + '" y2="' + (PAD_T + plotH) + '"/>';
    svg += '<text class="pareto-tick" x="' + xx.toFixed(1) + '" y="' + (PAD_T + plotH + 16) + '" text-anchor="middle">' + fmtPrice(pv) + '</text>';
  }

  // Axes
  svg += '<line class="pareto-axis" x1="' + PAD_L + '" y1="' + (PAD_T + plotH) + '" x2="' + (W - PAD_R) + '" y2="' + (PAD_T + plotH) + '"/>';
  svg += '<line class="pareto-axis" x1="' + PAD_L + '" y1="' + PAD_T + '" x2="' + PAD_L + '" y2="' + (PAD_T + plotH) + '"/>';
  svg += '<text class="pareto-axis-label" x="' + (PAD_L + plotW / 2) + '" y="' + (H - 8) + '" text-anchor="middle">Blended cost per 1M tokens (3:1 in:out, log scale)</text>';
  svg += '<text class="pareto-axis-label" transform="translate(13,' + (PAD_T + plotH / 2) + ') rotate(-90)" text-anchor="middle">' +
    escape((state.benchmarks.benchmarks.find(function (b) { return b.id === state.benchPrimary; }) || {}).label || 'Score') + ' score</text>';

  // Frontier step line — horizontal to the next price, then up to its score.
  if (front.length > 1) {
    var dPath = 'M ' + x(front[0].price).toFixed(1) + ' ' + y(front[0].score).toFixed(1);
    for (var f = 1; f < front.length; f++) {
      dPath += ' L ' + x(front[f].price).toFixed(1) + ' ' + y(front[f - 1].score).toFixed(1);
      dPath += ' L ' + x(front[f].price).toFixed(1) + ' ' + y(front[f].score).toFixed(1);
    }
    svg += '<path class="pareto-frontier" d="' + dPath + '"/>';
  }

  // Dots
  for (var k = 0; k < pts.length; k++) {
    var p = pts[k];
    var ps = getProviderStyle(p.m.providerId);
    var f2 = onFront.has(p.m.id);
    svg += '<circle class="pareto-dot' + (f2 ? ' on-frontier' : '') + '" data-i="' + k + '" cx="' + x(p.price).toFixed(1) +
      '" cy="' + y(p.score).toFixed(1) + '" r="' + (f2 ? 5.5 : 4) + '" fill="' + ps.color + '" fill-opacity="' + (f2 ? '1' : '0.55') + '"/>';
  }

  // Label frontier models only — labelling all 70 is unreadable. Even with 8 the
  // labels collide when frontier points cluster, so alternate above/below to give
  // neighbours ~24px of vertical separation, and drop the redundant "Provider: "
  // prefix (the dot is already provider-coloured).
  for (var l = 0; l < front.length; l++) {
    var fp = front[l];
    var fx = x(fp.price), fy = y(fp.score);
    var above = l % 2 === 0;
    var ly = above ? fy - 11 : fy + 16;
    // Keep labels inside the plot box rather than clipping at the edges.
    if (ly < PAD_T + 8) ly = fy + 16;
    if (ly > PAD_T + plotH - 4) ly = fy - 11;
    var anchor = 'middle', lx = fx;
    if (fx < PAD_L + 46) { anchor = 'start'; lx = PAD_L + 2; }
    else if (fx > W - PAD_R - 46) { anchor = 'end'; lx = W - PAD_R - 2; }
    svg += '<text class="pareto-label" x="' + lx.toFixed(1) + '" y="' + ly.toFixed(1) +
      '" text-anchor="' + anchor + '">' + escape(shortModelName(fp.m)) + '</text>';
  }

  svg += '</svg>';

  body.innerHTML = '<div class="pareto-wrap">' + svg + '<div class="pareto-tip" id="pareto-tip"></div></div>';
  attachParetoHover(pts, onFront);
  renderParetoCredit(pts.length);

  var sub = document.getElementById('pareto-sub');
  if (sub) {
    var txt = pts.length + ' priced models with an independently-run score · ' +
      front.length + ' on the frontier · dashed line = best score available at each price';
    // Saturation warning. On a saturated benchmark the whole top of the frontier
    // is one statistical tie, and the chart's vertical axis reads as precision it
    // does not have. Say so rather than letting the picture over-claim.
    var l = benchLeader(state.benchPrimary);
    if (l && l.sigma < 1) {
      txt += ' · ⚠ scores at the top are within their error bars — treat the leaders as tied and choose on price';
    }
    sub.textContent = txt;
  }
}

function renderParetoCredit(n) {
  var el = document.getElementById('pareto-credit');
  if (!el || !state.benchmarks) return;
  var a = state.benchmarks.attribution;
  var when = state.benchmarks.fetchedAt ? state.benchmarks.fetchedAt.slice(0, 10) : '';
  // CC BY obliges us to credit the source and link the licence. It also happens
  // to be the honest thing to show: these are independently-run evals, not
  // vendor self-reports, and that distinction is the whole value of the column.
  el.innerHTML = 'Benchmark scores independently run and published by <a href="' + a.url +
    '" target="_blank" rel="noopener">' + escape(a.text) + '</a>, used under <a href="' + a.licenseUrl +
    '" target="_blank" rel="noopener">' + escape(a.license) + '</a>' + (when ? ' · synced ' + when : '') +
    '. Prices from OpenRouter. Models without a published score are not plotted.';
}

function attachParetoHover(pts, onFront) {
  var tip = document.getElementById('pareto-tip');
  var wrap = tip && tip.parentElement;
  if (!tip || !wrap) return;
  wrap.addEventListener('mousemove', function (e) {
    var dot = e.target.closest ? e.target.closest('.pareto-dot') : null;
    if (!dot) { tip.classList.remove('show'); return; }
    var p = pts[parseInt(dot.dataset.i, 10)];
    if (!p) { tip.classList.remove('show'); return; }
    var err = p.s.stderr ? ' ±' + (p.s.stderr * 100).toFixed(1) : '';
    tip.innerHTML = '<div class="pt-name">' + escape(p.m.name) + '</div>' +
      '<div class="pt-row">' + escape(providerLabel(p.m.providerId, p.m.provider)) + ' · ' + fmtPrice(p.price) + '/1M blended</div>' +
      '<div class="pt-row">' + escape(p.s.benchmark) + ' ' + (p.score).toFixed(1) + '%' + err + '</div>' +
      '<div class="pt-row">in ' + fmtPrice(p.m.inputPer1M) + ' · out ' + fmtPrice(p.m.outputPer1M) + '</div>' +
      (onFront.has(p.m.id) ? '<div class="pt-best">On the price/quality frontier</div>' : '');
    var r = wrap.getBoundingClientRect();
    var lx = e.clientX - r.left + 14, ly = e.clientY - r.top + 14;
    if (lx > r.width - 200) lx = e.clientX - r.left - 200;
    tip.style.left = lx + 'px';
    tip.style.top = ly + 'px';
    tip.classList.add('show');
  });
  wrap.addEventListener('mouseleave', function () { tip.classList.remove('show'); });
}

async function loadBenchmarks() {
  if (state.benchmarks) { renderBenchChips(); renderPareto(); renderSuperlatives(); return; }
  try {
    // Slow-moving (Epoch re-runs daily at most) → no cache bust, same policy as
    // /api/subscriptions. See the caching block atop index.ts.
    var res = await fetch('/api/benchmarks');
    var data = await res.json();
    if (data && !data.error && data.models) {
      indexBenchmarks(data);
      renderBenchChips();
      renderTable();
      renderPareto();
      renderSuperlatives();
      return;
    }
  } catch (e) { /* fall through */ }
  var sect = document.getElementById('pareto-section');
  if (sect && !state.benchmarks) sect.style.display = 'none';
  // A benchmark filter from the URL cannot be honoured without the data, and
  // would leave the table empty: drop it.
  if (!state.benchmarks && state.benchFilter) { state.benchFilter = null; renderTable(); }
}

// Price line plus annual line for one tier. Annual follows the tier's STATED
// billing (open item 12), not a comparison of the two prices.
function tierPriceHtml(t) {
  var price;
  if (t.annualBilling === 'annual-only' && t.monthlyPrice === null && t.annualMonthlyPrice) {
    price = '<span class="tier-price">$' + t.annualMonthlyPrice + '<span class="period">/mo</span></span>';
  } else if (t.monthlyPrice === null) {
    price = t.cnMonthlyPrice != null
      ? '<span class="tier-price">¥' + t.cnMonthlyPrice + '<span class="period">/mo</span></span>'
      : '<span class="tier-price">Contact</span>';
  } else if (t.monthlyPrice === 0) {
    price = '<span class="tier-price" style="color:var(--green)">Free</span>';
  } else {
    price = '<span class="tier-price">$' + t.monthlyPrice + '<span class="period">/mo</span></span>';
  }
  var annual = '';
  if (t.annualBilling === 'discounted') annual = '<div class="tier-annual">$' + t.annualMonthlyPrice + '/mo billed annually</div>';
  else if (t.annualBilling === 'annual-only') annual = '<div class="tier-annual">billed annually only</div>';
  return price + annual;
}

function renderSubscriptions() {
  const grid = document.getElementById('subs-grid');
  const list = filterSubs();

  if (list.length === 0) {
    grid.innerHTML = '<div style="color:var(--text3);padding:40px;text-align:center">No subscriptions in this category.</div>';
    return;
  }

  grid.innerHTML = list.map(sub => {
    const ps = getProviderStyle(sub.providerId);
    const tiersHtml = sub.tiers.map(t => {
      const cnPriceHtml = t.cnMonthlyPrice != null && typeof t.monthlyPrice === 'number' && t.monthlyPrice > 0
        ? \`<div class="tier-cn-price">🇨🇳 ¥\${t.cnMonthlyPrice}/mo\${t.cnAnnualMonthlyPrice && t.cnAnnualMonthlyPrice < t.cnMonthlyPrice ? ' · ¥' + t.cnAnnualMonthlyPrice + ' annual' : ''}</div>\`
        : '';

      const badgeHtml = t.badge ? \`<div class="tier-badge">\${escape(t.badge)}</div>\` : '';
      const feats = t.features.slice(0, 5).map(f => \`<div class="tier-feature">\${escape(f)}</div>\`).join('');
      const perSeat = t.perSeat ? '<div style="font-size:10px;color:var(--text3);margin-top:2px">per seat</div>' : '';

      return \`<div class="tier\${t.highlight ? ' highlight' : ''}">
        \${badgeHtml}
        <div class="tier-name">\${escape(t.name)}</div>
        \${tierPriceHtml(t)}
        \${perSeat}
        \${cnPriceHtml}
        <div class="tier-features">\${feats}</div>
      </div>\`;
    }).join('');

    const logoImg = providerLogoImg(sub.providerId);
    const providerUrl = getProviderUrl(sub.providerId);
    const providerChipHtml = \`<span class="sub-provider-chip" style="background:\${ps.bg};color:\${ps.color}">\${logoImg}\${escape(sub.provider)}</span>\`;
    return \`<div class="sub-card">
      <div class="sub-header">
        <div class="sub-title-row">
          <span class="sub-name">\${escape(sub.name)}</span>
          \${providerUrl
            ? \`<a href="\${providerUrl}" target="_blank" rel="noopener" class="provider-link">\${providerChipHtml}</a>\`
            : providerChipHtml}
        </div>
        <p class="sub-desc">\${escape(sub.description)}</p>
      </div>
      <div class="tiers-row">\${tiersHtml}</div>
      <div class="sub-footer">
        \${sub.lastVerified ? \`<span class="sub-verified" title="Prices last checked against the provider page on \${escape(sub.lastVerified)}">✓ Verified \${fmtVerified(sub.lastVerified)}</span>\` : '<span></span>'}
        <a href="\${escape(sub.url)}" target="_blank" rel="noopener" class="sub-link">View pricing →</a>
      </div>
    </div>\`;
  }).join('');
}

// ── Render Rankings ───────────────────────────────────────────────────────────
function fmtTokens(n) {
  if (!n || n === 0) return '0';
  if (n >= 1e12) return (n / 1e12).toFixed(1) + 'T';
  if (n >= 1e9) return (n / 1e9).toFixed(1) + 'B';
  if (n >= 1e6) return (n / 1e6).toFixed(1) + 'M';
  if (n >= 1e3) return (n / 1e3).toFixed(1) + 'K';
  return String(n);
}

function fmtReqs(n) {
  if (!n || n === 0) return '';
  if (n >= 1e6) return (n / 1e6).toFixed(1) + 'M reqs';
  if (n >= 1e3) return (n / 1e3).toFixed(1) + 'K reqs';
  return n.toLocaleString() + ' reqs';
}

function reqsHtml(n) {
  var s = fmtReqs(n);
  return s ? '<div class="lb-reqs">' + s + '</div>' : '';
}

// Inline trend sparkline: normalize the series into a 64x18 box. Short series
// (< 2 points) render nothing — never a flat fake line.
function sparklineSvg(points) {
  if (!points || points.length < 2) return '';
  var w = 64, h = 18, n = points.length;
  var min = Math.min.apply(null, points), max = Math.max.apply(null, points);
  var span = (max - min) || 1;
  var pts = points.map(function(v, i) {
    var x = (i / (n - 1)) * (w - 2) + 1;
    var y = h - 1 - ((v - min) / span) * (h - 2);
    return x.toFixed(1) + ',' + y.toFixed(1);
  }).join(' ');
  return '<svg class="lb-spark" width="' + w + '" height="' + h + '" viewBox="0 0 ' + w + ' ' + h +
    '" aria-hidden="true"><polyline points="' + pts + '" fill="none" stroke="var(--text2)"' +
    ' stroke-width="1.5" stroke-linejoin="round" stroke-linecap="round"/></svg>';
}

// Trend badge: rank move (up arrow 3 / down arrow 2) + token % change. Empty
// when delta is null (insufficient history) — honesty over a fabricated number.
function deltaBadge(d) {
  if (!d) return '';
  var parts = [];
  if (typeof d.rankChange === 'number' && d.rankChange !== 0) {
    var upR = d.rankChange > 0;
    parts.push('<span class="lb-delta ' + (upR ? 'up' : 'down') + '">' +
      (upR ? '▲' : '▼') + Math.abs(d.rankChange) + '</span>');
  }
  if (typeof d.pctChange === 'number') {
    var upP = d.pctChange >= 0;
    parts.push('<span class="lb-delta ' + (upP ? 'up' : 'down') + '">' +
      (upP ? '+' : '') + Math.round(d.pctChange * 100) + '%</span>');
  }
  return parts.join('');
}

// ── Token-share band colors ─────────────────────────────────────────────────
// One source of truth for band, legend, and tooltip swatches so they never
// drift. Theme is read live (same as getProviderStyle), so a theme toggle
// recolors on the next render. Color follows the ENTITY, never its rank —
// filtering / window changes never repaint a band.
function hashCode(s) {
  var h = 0;
  for (var i = 0; i < s.length; i++) { h = (h * 31 + s.charCodeAt(i)) | 0; }
  return h;
}
// Neutral reserved for "Others" + the unnamed aggregate — never a real entity.
// "Others" base band — OpenRouter's signature pink (sampled from their Top
// Models chart, #fc68b4). Dark theme uses a hair-deeper pink so it doesn't
// vibrate against the dark surface while still reading as the same hue.
function othersColor() { return isLightTheme() ? '#fc68b4' : '#e86bab'; }
// Harmonized categorical chart palette — one saturation/lightness band so the
// stacked chart reads as a single family. Color follows the ENTITY (stable per
// slug), never rank, so toggling periods never repaints. Decoupled from the
// brand chips (PROVIDER_STYLE_*), which stay raw-brand on their tinted bgs.
var CHART_PALETTE_DARK  = ['#3987e5', '#1fa97e', '#9085e9', '#d3982f', '#d55181', '#e0703a', '#e06666', '#46b06a', '#7d8ba6'];
var CHART_PALETTE_LIGHT = ['#2a78d6', '#14906a', '#6257c8', '#b3791a', '#be3f6c', '#c5551f', '#cf4444', '#2f8a4f', '#5d6b8a'];
// Curated, brand-sympathetic slot per provider so common co-occurring brands
// stay distinct and roughly on-brand; unknown authors hash INTO the palette
// (never a random hue, never a collision with the neutral). Slots index both
// palette arrays above.
var CHART_SLOT = {
  deepseek: 0, 'meta-llama': 0, microsoft: 0, baidu: 0, 'ibm-granite': 0, allenai: 0,
  openai: 1, cohere: 1, windsurf: 1,
  google: 2, perplexityai: 2, cursor: 2,
  xiaomi: 3, qwen: 3, stepfun: 3, meituan: 3,
  minimax: 4, zhipuai: 4,
  anthropic: 5, mistralai: 5, alibaba: 5, kwaipilot: 5,
  'z-ai': 6, bytedance: 6, 'bytedance-seed': 6,
  tencent: 7, nvidia: 7,
  openrouter: 8, 'x-ai': 8, spacexai: 8, moonshotai: 8,
};
function chartPalette() { return isLightTheme() ? CHART_PALETTE_LIGHT : CHART_PALETTE_DARK; }
function chartSlot(slug) {
  // Inputs are already slugs; collapse any stray spaces with a literal-space
  // regex — a backslash class like backslash-s gets eaten by the template literal
  // silently mangles slugs containing "s" (deepseek → deep-eek).
  var id = slug.toLowerCase().replace(/ +/g, '-');
  return Object.prototype.hasOwnProperty.call(CHART_SLOT, id)
    ? CHART_SLOT[id]
    : Math.abs(hashCode(id)) % CHART_PALETTE_DARK.length;
}
// Canonical chart color for an author/provider slug.
function chartColor(slug) {
  if (!slug || slug.toLowerCase() === 'others') return othersColor();
  return chartPalette()[chartSlot(slug)];
}
// Chart/legend color for a market-share entity. Author entities are plain slugs
// → curated brand palette. Model entities are "provider/model" keys → a distinct
// hue per model, so same-brand siblings (Sonnet vs Haiku) don't collide — the way
// OpenRouter colors each model separately. "Others" is always the grey band.
function entityColor(e) {
  var key = e && e.key ? e.key : '';
  if (!key || key.toLowerCase() === 'others') return othersColor();
  if (key.indexOf('/') >= 0) return modelHue(key);
  return chartColor(key);
}
// Distinct, theme-tuned color per model key — a pure hash of the key → hue, so a
// model keeps its color across window/scale toggles. S/L picked so ~15 stacked
// segments stay legible on either theme.
function modelHue(key) {
  var h = Math.abs(hashCode(key.toLowerCase())) % 360;
  return isLightTheme() ? 'hsl(' + h + ', 62%, 45%)' : 'hsl(' + h + ', 60%, 60%)';
}
// (modelTint/mixHex removed — they only served the old per-model tooltip tint
// in attachShareHover, which the stacked-bar chart replaced.)

// Week date → "Jun 22" (UTC, so it matches the bucket date exactly).
function shortDate(iso) {
  var d = new Date(iso + 'T00:00:00Z');
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
}

// OpenRouter buckets usage by week start (UTC) and includes the week in progress:
// fetched a day in, that bar holds one day and reads as a ~90% crash. A week is
// complete once its seven days end at or before the fetch, so only the last
// bucket can be partial. Anchored on fetchedAt, never the viewer's clock.
function dropPartialWeek(series) {
  var ents = (series && series.entities) || [];
  var pts = ents.length ? ents[0].points || [] : [];
  var at = Date.parse(series && series.fetchedAt);
  var last = pts.length ? Date.parse(pts[pts.length - 1].date + 'T00:00:00Z') : NaN;
  if (isNaN(at) || isNaN(last) || last + 7 * 864e5 <= at) return series;
  return {
    weeks: series.weeks, fetchedAt: series.fetchedAt,
    entities: ents.map(function (e) {
      var p = (e.points || []).slice(0, -1);
      return { key: e.key, label: e.label, latestPct: p.length ? p[p.length - 1].pct : 0, points: p };
    }),
  };
}

function shareChartAria(series) {
  var top = (series.entities || []).filter(function (e) { return e.key !== 'others'; }).slice(0, 4);
  return 'Weekly token volume by model, stacked bars. Hover for the per-model volume that week. Latest: ' + top.map(function (e) {
    return legendName(e) + ' ' + Math.round(e.latestPct) + '%';
  }).join(', ') + '.';
}

// Stacked-bar weekly token-volume chart (OpenRouter-style): one column per week,
// segments stacked by entity, on a nice-rounded absolute-token y-axis (auto-fit
// to the largest weekly total). Hover overlay + crosshair are wired by
// attachBarHover(); the tooltip lists each entity's token volume that week.
function shareChartSvg(series, scale) {
  var ents = (series && series.entities) || [];
  if (ents.length === 0) return '<div class="ms-empty">Market share data unavailable.</div>';
  var pts0 = ents[0].points || [];
  var n = pts0.length;
  if (n < 2) return '<div class="ms-empty">Not enough history yet.</div>';
  var W = 760, H = 260, mL = 42, mR = 8, mT = 8, mB = 22;
  var pw = W - mL - mR, ph = H - mT - mB;
  var tokAt = function (e, i) { var p = e.points[i]; return (p && p.tokens) || 0; };
  // Per-week totals → linear-axis ceiling and log-axis floor (smallest positive).
  var totals = [], maxTotal = 0, minPos = Infinity;
  for (var i = 0; i < n; i++) {
    var s = 0; for (var k = 0; k < ents.length; k++) s += tokAt(ents[k], i);
    totals.push(s);
    if (s > maxTotal) maxTotal = s;
    if (s > 0 && s < minPos) minPos = s;
  }
  if (maxTotal <= 0) return '<div class="ms-empty">Not enough history yet.</div>';
  var isLog = scale === 'log';
  var barSlot = pw / n, barW = Math.max(2, barSlot * 0.72), baseY = mT + ph;
  var grid = '', yScale;
  if (isLog) {
    // Log y-axis: decade gridlines from the smallest positive week to the max.
    // Each bar's TOP sits at log(weekly total); the segments below fill the bar
    // in proportion to each model's share that week (linear stacking on a log
    // total would misplace boundaries, so we scale the bar then split it).
    var hiE = Math.ceil(Math.log10(maxTotal));
    var loE = Math.floor(Math.log10(minPos === Infinity ? maxTotal : minPos));
    if (loE > hiE - 1) loE = hiE - 1;   // always span ≥1 decade
    if (loE < hiE - 5) loE = hiE - 5;   // cap span so bars aren't hair-thin
    var span = hiE - loE;
    yScale = function (v) {
      if (v <= 0) return baseY;
      var f = (Math.log10(v) - loE) / span;
      return mT + (1 - Math.max(0, Math.min(1, f))) * ph;
    };
    for (var e2 = loE; e2 <= hiE; e2++) {
      var gv = Math.pow(10, e2), gy = yScale(gv);
      grid += '<line x1="' + mL + '" y1="' + gy.toFixed(1) + '" x2="' + (W - mR) + '" y2="' + gy.toFixed(1) +
        '" stroke="var(--border)" stroke-width="1"/>' +
        '<text x="' + (mL - 6) + '" y="' + (gy + 3).toFixed(1) + '" text-anchor="end" class="ms-axis">' + fmtTokens(gv).replace('.0', '') + '</text>';
    }
  } else {
    // Linear y-axis: nice round ceiling + step (~4 gridlines).
    var sr = maxTotal / 4, pw10 = Math.pow(10, Math.floor(Math.log10(sr))), fr = sr / pw10;
    var step = (fr <= 1 ? 1 : fr <= 2 ? 2 : fr <= 2.5 ? 2.5 : fr <= 5 ? 5 : 10) * pw10;
    var yMax = Math.ceil(maxTotal / step) * step;
    yScale = function (v) { return mT + (1 - v / yMax) * ph; };
    for (var g = 0; g <= yMax + 0.001; g += step) {
      grid += '<line x1="' + mL + '" y1="' + yScale(g).toFixed(1) + '" x2="' + (W - mR) + '" y2="' + yScale(g).toFixed(1) +
        '" stroke="var(--border)" stroke-width="1"/>' +
        '<text x="' + (mL - 6) + '" y="' + (yScale(g) + 3).toFixed(1) + '" text-anchor="end" class="ms-axis">' + fmtTokens(g).replace('.0', '') + '</text>';
    }
  }
  var bars = '';
  for (var bi = 0; bi < n; bi++) {
    var cx = mL + (bi + 0.5) * barSlot, bx = cx - barW / 2, tot = totals[bi];
    if (tot <= 0) continue;
    if (isLog) {
      var topY = yScale(tot), barH = baseY - topY, acc = 0;
      for (var be = 0; be < ents.length; be++) {
        var tk = tokAt(ents[be], bi);
        if (tk <= 0) continue;
        var h0 = barH * (acc / tot), h1 = barH * ((acc + tk) / tot);
        bars += '<rect x="' + bx.toFixed(1) + '" y="' + (baseY - h1).toFixed(1) + '" width="' + barW.toFixed(1) +
          '" height="' + Math.max(0.5, h1 - h0).toFixed(1) + '" fill="' + entityColor(ents[be]) + '"/>';
        acc += tk;
      }
    } else {
      var cum = 0;
      for (var be2 = 0; be2 < ents.length; be2++) {
        var tok = tokAt(ents[be2], bi);
        if (tok <= 0) continue;
        var y0 = yScale(cum), y1 = yScale(cum + tok);
        bars += '<rect x="' + bx.toFixed(1) + '" y="' + y1.toFixed(1) + '" width="' + barW.toFixed(1) +
          '" height="' + Math.max(0.5, y0 - y1).toFixed(1) + '" fill="' + entityColor(ents[be2]) + '"/>';
        cum += tok;
      }
    }
  }
  var nLab = Math.min(6, n), xlab = '';
  for (var t = 0; t < nLab; t++) {
    var li = nLab > 1 ? Math.round(t * (n - 1) / (nLab - 1)) : n - 1;
    xlab += '<text x="' + (mL + (li + 0.5) * barSlot).toFixed(1) + '" y="' + (H - 6) + '" text-anchor="middle" class="ms-axis">' +
      shortDate(pts0[li].date) + '</text>';
  }
  return '<svg class="ms-chart" viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="' + escape(shareChartAria(series)) + '">' +
    grid + bars +
    '<line class="ms-crosshair" x1="0" y1="' + mT + '" x2="0" y2="' + (mT + ph) + '" stroke="var(--text3)" stroke-width="1" style="display:none"/>' +
    '<rect class="ms-hit" x="' + mL + '" y="' + mT + '" width="' + pw + '" height="' + ph + '" fill="transparent"/>' +
    xlab + '</svg>';
}

// Stacked-bar hover: snap to the nearest weekly column, list each model's token
// volume that week (sorted desc). Geometry mirrors shareChartSvg (mL=42 + n
// even slots) so the crosshair lands on the column center.
function attachBarHover(series) {
  var body = document.getElementById('market-share-body');
  var svg = body && body.querySelector('.ms-chart');
  var hit = svg && svg.querySelector('.ms-hit');
  var cross = svg && svg.querySelector('.ms-crosshair');
  var tip = document.getElementById('ms-tip');
  if (!svg || !hit || !cross || !tip) return;
  var ents = series.entities, n = ents[0].points.length;
  var vb = svg.viewBox.baseVal, mL = 42, pw = vb.width - mL - 8, barSlot = pw / n;
  hit.addEventListener('mousemove', function (ev) {
    var r = svg.getBoundingClientRect();
    var sx = (ev.clientX - r.left) / r.width * vb.width;
    var i = Math.max(0, Math.min(n - 1, Math.floor((sx - mL) / barSlot)));
    var cx = mL + (i + 0.5) * barSlot;
    cross.setAttribute('x1', cx); cross.setAttribute('x2', cx); cross.style.display = '';
    var date = ents[0].points[i].date;
    var rows = ents.map(function (e) {
      var p = e.points[i];
      return { label: legendName(e), tokens: (p && p.tokens) || 0, key: e.key };
    }).filter(function (rr) { return rr.tokens > 0; })
      .sort(function (a, b) { return b.tokens - a.tokens; })
      .slice(0, 12);
    tip.innerHTML = '<div class="ms-tip-date">' + shortDate(date) + '</div>' +
      rows.map(function (rr) {
        return '<div class="ms-tip-row"><span><i class="ms-swatch" style="background:' + entityColor({ key: rr.key }) +
          '"></i>' + escape(rr.label) + '</span><b>' + fmtTokens(rr.tokens) + '</b></div>';
      }).join('');
    tip.style.opacity = '1';
    var left = (cx / vb.width) * r.width + 12;
    if (left + 170 > r.width) left -= 194;
    tip.style.left = Math.max(0, left) + 'px';
    tip.style.top = '8px';
  });
  hit.addEventListener('mouseleave', function () { tip.style.opacity = '0'; cross.style.display = 'none'; });
}

// Legend: entity swatch + latest share % + change across the visible window
// (Δ from the first to the last point in the slice). The model display set is the
// union of every week's top-N (can be 40+), so the legend shows only the current
// top entities by latest share — Others always last; stacking order is unchanged.
// Display name for a share-chart entity; 'others' and unresolved keys keep their label.
function legendName(e) {
  var m = e.key === 'others' ? null : rankedModel(e.key);
  return m ? m.name.replace(/^[^:]+: /, '') : e.label;
}

function marketShareLegend(series) {
  var all = series.entities || [];
  var others = null, named = [];
  for (var i = 0; i < all.length; i++) {
    if (all[i].key === 'others') others = all[i]; else named.push(all[i]);
  }
  // Only the latest week's actual models (others fold the rest); the union set is
  // 60+ over the year, so models at 0% this week would just be noise.
  named = named.filter(function (e) { return (e.latestPct || 0) > 0; });
  named.sort(function (a, b) { return (b.latestPct || 0) - (a.latestPct || 0); });
  var show = named.slice(0, 14);
  if (others) show.push(others);
  return show.map(function (e) {
    var pts = e.points || [];
    var last = pts.length ? (pts[pts.length - 1].pct || 0) : 0;
    var first = pts.length ? (pts[0].pct || 0) : last;
    var d = Math.round((last - first) * 10) / 10;
    var dh = d === 0 ? '' : ' <span class="lb-delta ' + (d > 0 ? 'up' : 'down') + '">' +
      (d > 0 ? '▲' : '▼') + Math.abs(d) + 'pp</span>';
    return '<span class="ms-legend-item"><i class="ms-swatch" style="background:' + entityColor(e) + '"></i>' +
      escape(legendName(e)) + ' <b>' + (Math.round(last * 10) / 10) + '%</b>' + dh + '</span>';
  }).join('');
}

function renderRankings() {
  if (!state.rankings) return;

  var modelList = document.getElementById('model-leaderboard');
  var appList = document.getElementById('app-leaderboard');

  var models = state.rankings.topModels || [];
  var appsData = state.rankings.topApps || {};
  // Support both old format (array) and new format (record by period). Note:
  // [] is truthy in JS, so appsData[period] || appsData.day would stick on
  // an empty array — pick via length instead. For non-day periods we
  // intentionally do NOT fall back to .day data: showing daily totals under
  // a "7D"/"30D" label is the bug we're fixing.
  var apps;
  if (Array.isArray(appsData)) {
    apps = appsData;
  } else {
    var byPeriod = appsData[state.rankingsPeriod];
    if (byPeriod && byPeriod.length > 0) {
      apps = byPeriod;
    } else if (state.rankingsPeriod === 'day') {
      apps = appsData.day || [];
    } else {
      apps = [];
    }
  }

  if (models.length > 0) {
    modelList.innerHTML = models.slice(0, 10).map(function(m, i) {
      var slug = m.modelSlug || '';
      var parts = slug.split('/');
      var provider = parts[0] || '';
      var modelName = parts.slice(1).join('/') || slug;
      // provider here is a RAW model-id prefix, so it goes through providerLabel()
      // rather than being printed verbatim. The logo already resolved correctly via
      // the alias'd logo map; only the text was raw.
      var logoImg = providerLogoImg(provider);
      return '<li class="lb-item">' +
        '<span class="lb-rank">' + (i + 1) + '</span>' +
        '<div class="lb-info">' +
          '<div class="lb-name">' + rankedName(slug, modelName) + '</div>' +
          '<div class="lb-category">' + logoImg + ' by ' + escape(providerLabel(provider)) + '</div>' +
        '</div>' +
        '<div class="lb-stats">' +
          sparklineSvg(m.sparkline) +
          '<div class="lb-tokens">' + fmtTokens(m.totalTokens) + deltaBadge(m.delta) + '</div>' +
          reqsHtml(m.totalRequests) +
        '</div>' +
      '</li>';
    }).join('');
  } else {
    modelList.innerHTML = '<li style="padding:40px;text-align:center;color:var(--text3)">No model rankings available yet.</li>';
  }

  if (apps.length > 0) {
    appList.innerHTML = apps.slice(0, 15).map(function(a, i) {
      var cats = (a.categories || []).join(', ').replace(/-/g, ' ');
      var icon = appIconHtml(a);
      var link = a.originUrl ? '<a href="' + escape(a.originUrl) + '" target="_blank" rel="noopener" style="color:inherit;text-decoration:none">' + escape(a.title) + '</a>' : escape(a.title);
      return '<li class="lb-item">' +
        '<span class="lb-rank">' + (i + 1) + '</span>' +
        icon +
        '<div class="lb-info">' +
          '<div class="lb-name">' + link + '</div>' +
          '<div class="lb-category">' + escape(cats) + '</div>' +
        '</div>' +
        '<div class="lb-stats">' +
          sparklineSvg(a.sparkline) +
          '<div class="lb-tokens">' + fmtTokens(a.totalTokens) + deltaBadge(a.delta) + '</div>' +
          reqsHtml(a.totalRequests) +
        '</div>' +
      '</li>';
    }).join('');
  } else {
    appList.innerHTML = '<li style="padding:40px;text-align:center;color:var(--text3)">' + emptyAppsMessage() + '</li>';
  }
}

// Honest empty-state copy for the apps leaderboard. For week/month with
// insufficient history (the server gates the aggregation behind real days of
// data), we tell the user exactly how many days are collected and how many
// more are needed instead of fabricating a "7D" total from 1 day of data.
function emptyAppsMessage() {
  var period = state.rankingsPeriod;
  if (period === 'day') return 'No app rankings available yet.';
  var r = state.rankings || {};
  var collected = typeof r.appsHistoryDays === 'number' ? r.appsHistoryDays : null;
  var required = typeof r.appsHistoryRequired === 'number'
    ? r.appsHistoryRequired
    : (period === 'week' ? 7 : 30);
  var label = period === 'week' ? '7-day' : '30-day';
  if (collected === null) {
    return label.charAt(0).toUpperCase() + label.slice(1) + ' history is still building.';
  }
  var remaining = Math.max(0, required - collected);
  if (remaining === 0) {
    return 'No ' + label + ' app data yet.';
  }
  return collected + '/' + required + ' days of history collected. ' +
    label.charAt(0).toUpperCase() + label.slice(1) +
    ' rankings unlock once ' + remaining + ' more daily snapshot' +
    (remaining === 1 ? '' : 's') + ' accumulate (hourly cron, ~1/day).';
}

// ── Stats ──────────────────────────────────────────────────────────────────────
function updateStats() {
  const providers = new Set(state.models.map(m => m.providerId));
  document.getElementById('stat-desc-models').textContent = state.models.length.toLocaleString();
  document.getElementById('stat-desc-providers').textContent = providers.size;
}

// ── Sort Headers ───────────────────────────────────────────────────────────────
function bindSortHeaders() {
  document.querySelectorAll('#api-section thead th[data-sort]').forEach(th => {
    th.addEventListener('click', () => {
      const key = th.dataset.sort;
      if (state.sortKey === key) {
        state.sortDir *= -1;
      } else {
        state.sortKey = key;
        state.sortDir = 1;
      }
      paintSortHeaders();
      renderTable();
    });
  });
}

function paintSortHeaders() {
  document.querySelectorAll('#api-section thead th').forEach(t => {
    t.classList.remove('sorted');
    // Only sortable columns carry aria-sort at all — putting "none" on a plain
    // header would announce it as sortable when it is not.
    if (t.hasAttribute('data-sort')) t.setAttribute('aria-sort', 'none');
    const icon = t.querySelector('.sort-icon');
    if (icon) icon.textContent = '↕';
  });
  const th = document.querySelector('#api-section thead th[data-sort="' + state.sortKey + '"]');
  if (!th) return;
  th.classList.add('sorted');
  // The arrow is aria-hidden, so aria-sort is the ONLY thing that tells a screen
  // reader which column is sorted and which way. Keep it in step with the icon.
  th.setAttribute('aria-sort', state.sortDir === 1 ? 'ascending' : 'descending');
  const icon = th.querySelector('.sort-icon');
  if (icon) icon.textContent = state.sortDir === 1 ? '↑' : '↓';
}

// ── Video models ───────────────────────────────────────────────────────────────
// Priced per second of output (src/videos.ts), so they get their own table rather
// than a row in the per-token one. perSecond is keyed by resolution; "default" is a
// price OpenRouter published without naming the resolution.
var VIDEO_OTHER_RES = ['480p', '768p', '2K', '4K'];

function fmtPerSec(n) {
  if (n === null || n === undefined) return '—';
  return '$' + (n < 0.1 ? n.toFixed(3) : n.toFixed(2));
}

// 8 seconds at 720p — the comparison people actually make — but only for a model
// that offers 8 seconds. A max of 10 is not enough: Wan 2.6 offers 5 or 10 only.
function videoClip(v) {
  var p = v.perSecond['720p'];
  if (p === undefined || !(v.durations || []).includes(8)) return null;
  return p * 8;
}

function videoSortValue(v, key) {
  if (key === 'name') return v.name.toLowerCase();
  if (key === 'p720') return v.perSecond['720p'];
  if (key === 'p1080') return v.perSecond['1080p'];
  if (key === 'clip') return videoClip(v);
  return v[key];
}

var VIDEO_RES_ORDER = ['480p', '720p', '768p', '1080p', '2K', '4K', 'default'];

// The audio extra varies by resolution (Veo 3.1 Fast: +$0.02/s at 720p, +$0.05/s
// at 4K). One figure fits the cell, so when they differ it names the resolution
// it is for, and the title carries the rest.
function videoAudioCell(v) {
  var a = v.audioPerSecond || {};
  var keys = VIDEO_RES_ORDER.filter(function (r) { return a[r] !== undefined; });
  // As in Other rates, an unnamed resolution adds nothing beside named ones.
  if (keys.length > 1) keys = keys.filter(function (r) { return r !== 'default'; });
  if (keys.length === 0) {
    if (v.generatesAudio === true) return 'Included';
    if (v.generatesAudio === false) return 'None';
    return '<span class="muted">—</span>';
  }
  var fmt = function (n) { return n > 0 ? '+' + fmtPerSec(n) + '/s' : 'Included'; };
  if (keys.every(function (r) { return a[r] === a[keys[0]]; })) return fmt(a[keys[0]]);
  var shown = keys.indexOf('720p') >= 0 ? '720p' : keys[0];
  var all = keys.map(function (r) { return r + ' ' + fmt(a[r]); }).join(', ');
  return '<span title="' + escape('Audio: ' + all) + '">' + escape(fmt(a[shown]) + ' at ' + shown) + '</span>';
}

function videoOtherRates(v) {
  var parts = [];
  VIDEO_OTHER_RES.forEach(function (r) {
    if (v.perSecond[r] !== undefined) parts.push(r + ' ' + fmtPerSec(v.perSecond[r]));
  });
  // An unnamed resolution adds nothing next to a named 720p/1080p price, and
  // could be either of them; alone, it is the only rate there is.
  if (v.perSecond['default'] !== undefined && v.perSecond['720p'] === undefined && v.perSecond['1080p'] === undefined) {
    parts.push(fmtPerSec(v.perSecond['default']) + ' res. not stated');
  }
  if (v.otherUnit) parts.push(fmtPerSec(v.otherUnit.price) + ' per ' + v.otherUnit.unit);
  return parts.length ? escape(parts.join(' · ')) : '<span class="muted">—</span>';
}

function renderVideoTable() {
  var tbody = document.getElementById('videos-tbody');
  if (!tbody) return;
  var q = state.search.trim().toLowerCase();
  var list = state.videos.filter(function (v) {
    return matchesSearch(q, [v.name, v.provider, v.id]);
  });
  var key = state.vSortKey, dir = state.vSortDir;
  list.sort(function (a, b) {
    var x = videoSortValue(a, key), y = videoSortValue(b, key);
    // Unpriced rows sink in both directions: a missing price is not the cheapest.
    var xm = x === null || x === undefined, ym = y === null || y === undefined;
    if (xm || ym) return xm === ym ? 0 : (xm ? 1 : -1);
    return (x < y ? -1 : x > y ? 1 : 0) * dir;
  });
  document.getElementById('video-count').textContent = list.length.toLocaleString();
  if (list.length === 0) {
    tbody.innerHTML = '<tr><td colspan="8"><div class="empty-state"><h3>No video models found</h3><p>Try a different search.</p></div></td></tr>';
    return;
  }
  tbody.innerHTML = list.map(function (v) {
    var url = 'https://openrouter.ai/' + v.id;
    var p720 = v.perSecond['720p'], p1080 = v.perSecond['1080p'];
    return '<tr class="model-row">' +
      '<td class="model-cell"><div class="model-cell-head">' +
        '<span class="logo-tile" aria-hidden="true">' + providerLogoImg(v.providerId) + '</span>' +
        '<a href="' + escape(url) + '" target="_blank" rel="noopener" class="model-link" title="Open ' + escape(v.name) + ' on OpenRouter">' +
          '<span class="model-name">' + escape(v.name) + '</span>' +
          '<span class="model-provider">' + escape(providerLabel(v.providerId, v.provider)) + '</span>' +
        '</a></div></td>' +
      '<td class="released">' + fmtDate(v.createdAt) + '</td>' +
      '<td class="num"><span class="price">' + fmtPerSec(p720) + '</span></td>' +
      '<td class="num"><span class="price">' + fmtPerSec(p1080) + '</span></td>' +
      '<td class="other-rates">' + videoOtherRates(v) + '</td>' +
      '<td>' + videoAudioCell(v) + '</td>' +
      '<td class="num">' + (v.maxDuration ? v.maxDuration + 's' : '<span class="muted">—</span>') + '</td>' +
      '<td class="num"><span class="price">' + fmtPerSec(videoClip(v)) + '</span></td>' +
    '</tr>';
  }).join('');
}

function bindVideoSortHeaders() {
  var heads = document.querySelectorAll('#video-section thead th[data-vsort]');
  heads.forEach(function (th) {
    th.addEventListener('click', function () {
      var key = th.dataset.vsort;
      if (state.vSortKey === key) state.vSortDir *= -1;
      else { state.vSortKey = key; state.vSortDir = 1; }
      heads.forEach(function (t) {
        t.classList.remove('sorted');
        t.setAttribute('aria-sort', 'none');
        var i = t.querySelector('.sort-icon');
        if (i) i.textContent = '↕';
      });
      th.classList.add('sorted');
      th.setAttribute('aria-sort', state.vSortDir === 1 ? 'ascending' : 'descending');
      var icon = th.querySelector('.sort-icon');
      if (icon) icon.textContent = state.vSortDir === 1 ? '↑' : '↓';
      renderVideoTable();
    });
  });
}

// ── Image, audio and embedding models ──────────────────────────────────────────
// One table for all three (src/media.ts). Each view prices in ONE unit, so the
// audio and embedding kinds get sub-tabs rather than a shared price column:
// sorting dollars per hour of audio against dollars per million characters
// would rank nothing.
var MEDIA_VIEWS = {
  image: { list: 'images', noun: 'image models', price: 'Per image', unit: 'USD per image at the model’s standard size', extra: 'image', source: 'image' },
  speech: { list: 'audio', noun: 'speech models', price: 'Per 1M chars', unit: 'USD per 1M characters of text spoken', extra: 'rates', source: 'speech' },
  transcription: { list: 'audio', noun: 'transcription models', price: 'Per hour', unit: 'USD per hour of audio transcribed', extra: 'rates', source: 'transcription' },
  music: { list: 'audio', noun: 'music models', price: 'Per song', unit: 'USD per generated song', extra: 'rates', source: 'audio' },
  embedding: { list: 'embeddings', noun: 'embedding models', price: 'Per 1M tokens', unit: 'USD per 1M input tokens', extra: 'context', source: 'embeddings' },
  classifier: { list: 'embeddings', noun: 'classifiers', price: 'Per 1M tokens', unit: 'USD per 1M input tokens; output is free', extra: 'context', source: 'decisions' },
  rerank: { list: 'embeddings', noun: 'rerankers', price: 'Price', unit: 'OpenRouter publishes a rerank price only for the free ones', extra: 'context', source: 'rerank' },
};
var MEDIA_KINDS = {
  audio: [['speech', 'Speech'], ['transcription', 'Transcription'], ['music', 'Music']],
  embeddings: [['embedding', 'Embeddings'], ['classifier', 'Classifiers'], ['rerank', 'Rerank']],
};

function mediaViewKey() {
  var t = state.modelType;
  return t === 'image' ? 'image' : state.mediaKind[t];
}

function mediaRows(viewKey) {
  var view = MEDIA_VIEWS[viewKey];
  var list = state.media[view.list] || [];
  return viewKey === 'image' ? list : list.filter(function (m) { return m.kind === viewKey; });
}

function fmtMediaPrice(n) {
  if (n === null || n === undefined) return '—';
  if (n === 0) return 'Free';
  return '$' + (n >= 0.1 ? n.toFixed(2) : String(Number(n.toFixed(4))));
}

// Rates in any other unit, as published — never converted into the headline one.
function mediaOtherRates(m) {
  var parts = (m.otherRates || []).map(function (r) {
    return (r.label ? r.label + ' ' : '') + fmtMediaPrice(r.price) + '/' + r.unit;
  });
  return parts.length ? escape(parts.join(' · ')) : '<span class="muted">—</span>';
}

function mediaSortValue(m, key) {
  if (key === 'name') return m.name.toLowerCase();
  if (key === 'price') return m.perImage !== undefined ? m.perImage : m.price;
  return m[key];
}

function mediaHeadCell(key, label, cls, title) {
  var sorted = state.mSortKey === key;
  var icon = sorted ? (state.mSortDir === 1 ? '↑' : '↓') : '↕';
  return '<th scope="col" data-msort="' + key + '"' + (cls || sorted ? ' class="' + [cls, sorted ? 'sorted' : ''].filter(Boolean).join(' ') + '"' : '') +
    ' aria-sort="' + (sorted ? (state.mSortDir === 1 ? 'ascending' : 'descending') : 'none') + '">' +
    '<button type="button" class="th-sort"' + (title ? ' title="' + escape(title) + '"' : '') + '>' + label + ' <span class="sort-icon" aria-hidden="true">' + icon + '</span></button></th>';
}

function renderMediaTable() {
  var tbody = document.getElementById('media-tbody');
  if (!tbody) return;
  var viewKey = mediaViewKey();
  var view = MEDIA_VIEWS[viewKey];
  if (!view) return;

  var sub = document.getElementById('media-subtabs');
  var kinds = MEDIA_KINDS[state.modelType];
  sub.hidden = !kinds;
  sub.innerHTML = kinds ? kinds.map(function (k) {
    var n = mediaRows(k[0]).length;
    if (n === 0) return '';
    var on = k[0] === viewKey;
    return '<button type="button" class="cat-tab' + (on ? ' active' : '') + '" data-mkind="' + k[0] + '" aria-pressed="' + on + '">' + k[1] + ' <span class="type-count">' + n.toLocaleString() + '</span></button>';
  }).join('') : '';

  var extraHead = view.extra === 'image'
    ? '<th scope="col">Other rates</th><th scope="col" title="Whether the model also takes an input image to edit">Input</th>'
    : view.extra === 'rates'
      ? '<th scope="col">Other rates</th>'
      : mediaHeadCell('contextLength', 'Context', 'num', 'Longest input, in tokens');
  document.getElementById('media-thead').innerHTML = '<tr>' +
    mediaHeadCell('name', 'Model') +
    mediaHeadCell('createdAt', 'Released') +
    mediaHeadCell('price', view.price, 'num', view.unit) +
    extraHead + '</tr>';
  document.getElementById('media-noun').textContent = view.noun;
  document.getElementById('media-unit').textContent = '· ' + view.unit;
  document.getElementById('media-source').href = 'https://openrouter.ai/models?output_modalities=' + view.source;

  var q = state.search.trim().toLowerCase();
  var list = mediaRows(viewKey).filter(function (m) {
    return matchesSearch(q, [m.name, m.provider, m.id]);
  });
  var key = state.mSortKey, dir = state.mSortDir;
  list.sort(function (a, b) {
    var x = mediaSortValue(a, key), y = mediaSortValue(b, key);
    // Unpriced rows sink in both directions: a missing price is not the cheapest.
    var xm = x === null || x === undefined, ym = y === null || y === undefined;
    if (xm || ym) return xm === ym ? 0 : (xm ? 1 : -1);
    return (x < y ? -1 : x > y ? 1 : 0) * dir;
  });
  document.getElementById('media-count').textContent = list.length.toLocaleString();
  var cols = view.extra === 'image' ? 5 : 4;
  if (list.length === 0) {
    tbody.innerHTML = '<tr><td colspan="' + cols + '"><div class="empty-state"><h3>No models found</h3><p>Try a different search.</p></div></td></tr>';
    return;
  }
  tbody.innerHTML = list.map(function (m) {
    var url = 'https://openrouter.ai/' + m.id;
    var price = m.perImage !== undefined ? m.perImage : m.price;
    var extra = view.extra === 'image'
      ? '<td class="other-rates">' + mediaOtherRates(m) + '</td><td>' + (m.edits ? 'Text or image' : 'Text') + '</td>'
      : view.extra === 'rates'
        ? '<td class="other-rates">' + mediaOtherRates(m) + '</td>'
        : '<td class="num">' + (m.contextLength ? fmtCtx(m.contextLength) : '<span class="muted">—</span>') + '</td>';
    return '<tr class="model-row">' +
      '<td class="model-cell"><div class="model-cell-head">' +
        '<span class="logo-tile" aria-hidden="true">' + providerLogoImg(m.providerId) + '</span>' +
        '<a href="' + escape(url) + '" target="_blank" rel="noopener" class="model-link" title="Open ' + escape(m.name) + ' on OpenRouter">' +
          '<span class="model-name">' + escape(m.name) + '</span>' +
          '<span class="model-provider">' + escape(providerLabel(m.providerId, m.provider)) + '</span>' +
        '</a></div></td>' +
      '<td class="released">' + fmtDate(m.createdAt) + '</td>' +
      '<td class="num"><span class="price">' + fmtMediaPrice(price) + '</span></td>' +
      extra +
    '</tr>';
  }).join('');
}

function bindMediaTable() {
  var section = document.getElementById('media-section');
  section.addEventListener('click', function (e) {
    var kindBtn = e.target.closest('[data-mkind]');
    if (kindBtn) {
      state.mediaKind[state.modelType] = kindBtn.dataset.mkind;
      renderMediaTable();
      return;
    }
    var th = e.target.closest('th[data-msort]');
    if (!th) return;
    var key = th.dataset.msort;
    if (state.mSortKey === key) state.mSortDir *= -1;
    else { state.mSortKey = key; state.mSortDir = 1; }
    renderMediaTable();
  });
}

var MODEL_TYPES = ['language', 'image', 'video', 'audio', 'embeddings'];

function modelTypeCount(type) {
  if (type === 'language') return state.models.length;
  if (type === 'video') return state.videos.length;
  return (state.media[type === 'image' ? 'images' : type] || []).length;
}

// The switch only appears once there is something to switch to, and a type
// with no models (its fetch has not run yet) has no tab.
function renderTypeTabs() {
  var any = false;
  MODEL_TYPES.forEach(function (t) {
    var n = modelTypeCount(t);
    var el = document.getElementById('type-count-' + t);
    el.textContent = n ? n.toLocaleString() : '';
    if (t !== 'language') {
      el.parentElement.hidden = n === 0;
      if (n > 0) any = true;
    }
  });
  document.getElementById('type-row').hidden = !any;
}

function setModelType(type) {
  if (MODEL_TYPES.indexOf(type) < 0 || (type !== 'language' && modelTypeCount(type) === 0)) type = 'language';
  state.modelType = type;
  document.body.dataset.mtype = type;
  document.querySelectorAll('#type-tabs [data-mtype]').forEach(function (b) {
    var on = b.dataset.mtype === type;
    b.classList.toggle('active', on);
    b.setAttribute('aria-pressed', on ? 'true' : 'false');
  });
  if (type === 'video') renderVideoTable();
  else if (type !== 'language') renderMediaTable();
}

// Shareable as /#video, /#image, /#audio, /#embeddings; the language table is the bare URL.
function modelTypeHash() {
  return state.modelType === 'language' ? location.pathname + location.search : '#' + state.modelType;
}

// ── View Switch ────────────────────────────────────────────────────────────────
function switchView(view) {
  state.view = view;
  // The picks are about models, so they follow the Models view like the chart does.
  document.body.dataset.view = view;
  var apiSection = document.getElementById('api-section');
  var subsSection = document.getElementById('subs-section');
  var rankingsSection = document.getElementById('rankings-section');
  var apiControls = document.getElementById('api-controls');
  var subsControls = document.getElementById('subs-controls');

  document.querySelectorAll('.main-tab').forEach(t => {
    const on = t.dataset.view === view;
    t.classList.toggle('active', on);
    t.setAttribute('aria-pressed', on ? 'true' : 'false');
  });

  var paretoSection = document.getElementById('pareto-section');

  apiSection.style.display = 'none';
  subsSection.style.display = 'none';
  rankingsSection.style.display = 'none';
  apiControls.style.display = 'none';
  subsControls.style.display = 'none';
  // The frontier chart lives under the API table, so it has to follow the tab.
  // renderPareto() re-decides its own visibility from the data on the way back.
  if (paretoSection) paretoSection.style.display = 'none';

  if (view === 'api') {
    apiSection.style.display = '';
    apiControls.style.display = '';
    renderPareto();
  } else if (view === 'subscriptions') {
    subsSection.style.display = '';
    subsControls.style.display = '';
    renderSubscriptions();
  } else if (view === 'rankings') {
    rankingsSection.style.display = '';
    renderRankings();
  }
}

// ── Consent ────────────────────────────────────────────────────────────────────
function setConsent(choice) {
  try { localStorage.setItem('cookie_consent', choice); } catch (_) {}
  window.tokenAnalyticsAllowed = ['token.app', 'www.token.app', 'token-app.measurable.workers.dev'].includes(location.hostname) && choice === 'accepted' && navigator.doNotTrack !== '1' && navigator.globalPrivacyControl !== true;
  window['ga-disable-G-Z59RHGWMWD'] = !window.tokenAnalyticsAllowed;
  if (window.gtag) gtag('consent', 'update', { analytics_storage: window.tokenAnalyticsAllowed ? 'granted' : 'denied' });
  const bar = document.getElementById('consent-bar');
  bar.style.display = 'none';
  document.body.style.paddingBottom = '';
}

function initConsent(force) {
  if (!force) return;
  const bar = document.getElementById('consent-bar');
  bar.style.display = 'flex';
  const sync = () => { document.body.style.paddingBottom = bar.offsetHeight + 'px'; };
  sync();
  window.addEventListener('resize', sync);
}

// ── Legal Modals ───────────────────────────────────────────────────────────────
const TERMS_HTML = \`
<h3>1. Acceptance of Terms</h3>
<p>By accessing token.app, you agree to these Terms of Use. If you do not agree, please do not use this service.</p>
<h3>2. Service Description</h3>
<p>token.app is a free tool that aggregates and displays AI model pricing information from public sources including OpenRouter and provider websites. It is provided for informational purposes only.</p>
<h3>3. Accuracy of Information</h3>
<p>Prices displayed are sourced from third-party APIs and may not reflect current or accurate pricing. Always verify pricing directly with the relevant AI provider before making purchasing decisions. We make no warranties about the accuracy, completeness, or timeliness of the information shown.</p>
<h3>4. Intellectual Property</h3>
<p>The token.app interface, design, and code are owned by Measurable AI. Pricing data is sourced from third-party providers and subject to their respective terms.</p>
<h3>5. Limitation of Liability</h3>
<p>token.app and Measurable AI are not liable for any decisions made based on information displayed on this site. Use of this service is at your own risk.</p>
<h3>6. Changes to Service</h3>
<p>We reserve the right to modify, suspend, or discontinue the service at any time without notice.</p>
<h3>7. Contact</h3>
<p>For questions, contact us at <a href="mailto:heathermhuang@gmail.com">heathermhuang@gmail.com</a>.</p>
\`;

const PRIVACY_HTML = \`
<h3>What We Collect</h3>
<p>We automatically use Google Analytics (GA4) to measure limited public site usage — pages visited, session duration, and general geographic region. Advertising signals and personalization are disabled.</p>
<h3>Cookies</h3>
<p>Google Analytics uses cookies to distinguish visitors and track sessions. Page statistics start automatically without an initial opt-in prompt. Existing explicit declines and browser privacy signals remain effective. <button onclick="initConsent(true)">Analytics settings</button></p>
<h3>Third-Party Services</h3>
<p>Pricing data is fetched from <a href="https://openrouter.ai" target="_blank" rel="noopener">OpenRouter's public API</a>. Analytics data is governed by <a href="https://policies.google.com/privacy" target="_blank" rel="noopener">Google's Privacy Policy</a>.</p>
<h3>Data Retention</h3>
<p>Analytics data is retained in Google Analytics for 14 months. We do not store any personal data on our own servers.</p>
<h3>Your Rights</h3>
<p>You may turn off analytics using Analytics settings above. You can also opt out globally using the <a href="https://tools.google.com/dlpage/gaoptout" target="_blank" rel="noopener">Google Analytics Opt-out Browser Add-on</a>.</p>
<h3>Contact</h3>
<p>For privacy inquiries, contact <a href="mailto:heathermhuang@gmail.com">heathermhuang@gmail.com</a>.</p>
\`;

function openModal(type) {
  const overlay = document.getElementById('modal-overlay');
  document.getElementById('modal-title').textContent = type === 'terms' ? 'Terms of Use' : 'Privacy Policy';
  document.getElementById('modal-body').innerHTML = type === 'terms' ? TERMS_HTML : PRIVACY_HTML;
  overlay.classList.add('open');
  document.body.style.overflow = 'hidden';
}

function closeModal() {
  document.getElementById('modal-overlay').classList.remove('open');
  document.body.style.overflow = '';
}

document.addEventListener('keydown', e => { if (e.key === 'Escape') closeModal(); });

// Append a 10-min time-bucket cache-bust key to an /api/* URL. Cloudflare's edge
// holds /api/* for up to 4h (a zone Cache Rule overrides our max-age), so the
// freshness-sensitive fetches bust per 10-min window — the edge still caches
// within a window, but data never stalls for hours. Handles bare paths (?b=) and
// paths already carrying a query string (&b=). See the caching policy in CLAUDE.md.
// Declared at script top level so both init() and the DOMContentLoaded handler reach it.
function withBust(url) {
  return url + (url.includes('?') ? '&' : '?') + 'b=' + Math.floor(Date.now() / 600000);
}

// ── Init ───────────────────────────────────────────────────────────────────────
async function init() {
  // Use server-injected initial data if available
  var initialModels = ${initialModels};
  var initialSubs = ${initialSubscriptions};
  var initialRankings = ${initialRankings};
  var initialBenchmarks = ${initialBenchmarks};
  state.videos = ${initialVideos};
  var initialMedia = ${initialMedia};
  if (initialMedia) state.media = initialMedia;
  var lastUpdated = ${lastUpdated ? JSON.stringify(lastUpdated) : 'null'};

  if (initialModels && initialModels.length > 0) {
    state.models = initialModels;
    state.subscriptions = initialSubs;
    state.rankings = initialRankings;
    if (initialRankings) state.rankingsByPeriod.day = initialRankings;
    if (initialBenchmarks) indexBenchmarks(initialBenchmarks); else attachDerived();
    applyTableQuery();
    updateStats();
    renderProviderFilters();
    renderBenchChips();   // SSR-embedded benchmarks skip loadBenchmarks() entirely
    renderTable();
    renderPareto();
    renderSuperlatives();
    renderTypeTabs();
    if (!initialBenchmarks) loadBenchmarks();
    if (lastUpdated) {
      var upd = fmtUpdated(lastUpdated);
      document.getElementById('nav-updated').textContent = upd;
      document.getElementById('table-updated').textContent = 'Last updated: ' + upd;
    }
  } else {
    // Fetch from API
    try {
      var [modelsRes, subsRes, rankingsRes] = await Promise.all([
        fetch('/api/models'),
        fetch('/api/subscriptions'),
        fetch(withBust('/api/rankings')),
      ]);
      var { models, lastUpdated: lu } = await modelsRes.json();
      var subs = await subsRes.json();
      state.models = models;
      state.subscriptions = subs;
      try {
        var rankingsData = await rankingsRes.json();
        if (!rankingsData.error) {
          state.rankings = rankingsData;
          state.rankingsByPeriod.day = rankingsData;
        }
      } catch(e) {}
      attachDerived();
      applyTableQuery();
      updateStats();
      renderProviderFilters();
      renderTable();
      renderTypeTabs();
      // A view opened from the URL hash rendered before this data arrived; draw it again.
      if (state.view === 'subscriptions') renderSubscriptions();
      else if (state.view === 'rankings') renderRankings();
      loadBenchmarks();
      if (lu) {
        var upd2 = fmtUpdated(lu);
        document.getElementById('nav-updated').textContent = upd2;
        document.getElementById('table-updated').textContent = 'Last updated: ' + upd2;
      }
    } catch (err) {
      document.getElementById('models-tbody').innerHTML =
        '<tr><td colspan="9"><div class="empty-state"><h3>Failed to load data</h3><p>' + err.message + '</p></div></td></tr>';
    }
  }
}

// ── Theme ──────────────────────────────────────────────────────────────────────
function toggleTheme() {
  var current = document.documentElement.getAttribute('data-theme');
  var next = current === 'light' ? 'dark' : 'light';
  document.documentElement.setAttribute('data-theme', next);
  localStorage.setItem('theme', next);
  // Re-render to pick up theme-aware provider chip colors
  if (state.view === 'api') renderTable();
  else if (state.view === 'subscriptions') renderSubscriptions();
  else if (state.view === 'rankings') renderRankings();
}

// ── Event Bindings ─────────────────────────────────────────────────────────────
document.addEventListener('DOMContentLoaded', () => {
  init();
  bindSortHeaders();
  bindVideoSortHeaders();
  bindMediaTable();
  initConsent();

  // Main view tabs
  // The other pages link to /#subscriptions and /#rankings, and a view's URL is
  // shareable, so the hash and the view follow each other.
  function openView(view) {
    switchView(view);
    if (view === 'rankings') ensureRankingsAux();
  }
  document.querySelectorAll('.main-tab').forEach(tab => {
    tab.addEventListener('click', () => {
      openView(tab.dataset.view);
      history.replaceState(null, '', tab.dataset.view === 'api' ? modelTypeHash() : '#' + tab.dataset.view);
    });
  });

  // Language | Image | Video | Audio | Embeddings. Shareable as /#video etc., like /#rankings.
  document.getElementById('type-tabs').addEventListener('click', e => {
    const btn = e.target.closest('[data-mtype]');
    if (!btn) return;
    setModelType(btn.dataset.mtype);
    history.replaceState(null, '', modelTypeHash());
  });


  var providerToggle = document.getElementById('provider-toggle');
  providerToggle.addEventListener('click', () => {
    var panel = document.getElementById('provider-filters');
    panel.hidden = !panel.hidden;
    providerToggle.setAttribute('aria-expanded', panel.hidden ? 'false' : 'true');
  });

  // Category tabs
  document.getElementById('cat-tabs').addEventListener('click', e => {
    const btn = e.target.closest('[data-cat]');
    if (!btn) return;
    state.cat = btn.dataset.cat;
    document.querySelectorAll('[data-cat]').forEach(t => t.classList.remove('active'));
    btn.classList.add('active');
    renderTable();
  });

  // Price/quality frontier — benchmark selector. Delegated because the buttons
  // are injected by renderPareto() once we know which benchmarks have coverage.
  var paretoToggle = document.getElementById('pareto-bench-toggle');
  if (paretoToggle) {
    paretoToggle.addEventListener('click', e => {
      const btn = e.target.closest('[data-bench]');
      if (!btn || btn.dataset.bench === state.benchPrimary) return;
      setBenchPrimary(btn.dataset.bench);   // Quality column follows the chart
      // If the table is filtered to a benchmark, that filter follows too —
      // otherwise the chart would show one eval while the rows were chosen by
      // another, and the visible row count would stop matching the chip.
      if (state.benchFilter) state.benchFilter = state.benchPrimary;
      renderBenchChips();
      renderTable();
      renderPareto();
      renderSuperlatives();
    });
  }

  // Benchmark filter. Its options are injected once we know which evals have coverage.
  var benchSelect = document.getElementById('bench-select');
  if (benchSelect) {
    benchSelect.addEventListener('change', () => {
      const id = benchSelect.value || null;
      if (id === state.benchFilter) return;
      state.benchFilter = id;
      if (id) setBenchPrimary(id);
      renderBenchChips();
      renderTable();
      renderPareto();
      renderSuperlatives();
    });
  }

  // Subscription category tabs
  document.querySelectorAll('[data-subcat]').forEach(btn => {
    btn.addEventListener('click', () => {
      state.subCat = btn.dataset.subcat;
      document.querySelectorAll('[data-subcat]').forEach(t => t.classList.remove('active'));
      btn.classList.add('active');
      renderSubscriptions();
    });
  });

  var PERIOD_LABELS = { day: 'daily', week: 'weekly', month: 'monthly' };

  // Build the rankings API URL for a period, carrying the "as of" snapshot
  // when the user is viewing history.
  function buildRankingsUrl(period) {
    var u = '/api/rankings?period=' + encodeURIComponent(period);
    if (state.asOf) u += '&asOf=' + encodeURIComponent(state.asOf);
    if (state.category) u += '&category=' + encodeURIComponent(state.category);
    return u;
  }

  // Reflect the active snapshot time under the boards (cleared for "latest").
  function updateAsOfNote() {
    var note = document.getElementById('asof-note');
    if (!note) return;
    if (state.asOf && state.rankings && state.rankings.fetchedAt) {
      var d = new Date(state.rankings.fetchedAt);
      note.textContent = 'Showing snapshot from ' + d.toLocaleDateString() + ' ' +
        d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    } else {
      note.textContent = '';
    }
  }

  // Load (or serve cached) rankings for a period, then render. Shared by the
  // period toggle and the as-of picker. The per-period cache is invalidated
  // whenever asOf changes, so a cache hit here is always asOf-consistent. The
  // model leaderboard is weekly-only, so the period toggle effectively scopes
  // the apps list; models re-render unchanged.
  async function loadRankingsPeriod(period) {
    document.getElementById('app-leaderboard-subtitle').textContent =
      'Top apps and agents by ' + PERIOD_LABELS[period] + ' token volume on OpenRouter';

    var cached = state.rankingsByPeriod[period];
    if (cached) {
      state.rankings = cached;
      renderRankings();
      updateAsOfNote();
      return;
    }

    var appList = document.getElementById('app-leaderboard');
    if (appList) {
      appList.innerHTML = '<li style="padding:40px;text-align:center;color:var(--text3)">Loading ' + PERIOD_LABELS[period] + ' apps…</li>';
    }

    try {
      var res = await fetch(withBust(buildRankingsUrl(period)));
      var data = await res.json();
      if (data && !data.error) {
        state.rankingsByPeriod[period] = data;
        state.rankings = data;
        // renderRankings handles both populated and empty states (including
        // the "X/Y days of history collected" message when the server gates
        // the aggregation behind real days of data).
        renderRankings();
        updateAsOfNote();
      } else if (appList) {
        appList.innerHTML = '<li style="padding:40px;text-align:center;color:var(--text3)">No ' + PERIOD_LABELS[period] + ' rankings yet.</li>';
      }
    } catch (err) {
      if (appList) {
        appList.innerHTML = '<li style="padding:40px;text-align:center;color:var(--text3)">Failed to load ' + PERIOD_LABELS[period] + ' rankings.</li>';
      }
    }
  }

  // Rankings period toggle — fetches per-period data on demand (cached).
  document.getElementById('period-toggle').addEventListener('click', function(e) {
    var btn = e.target.closest('[data-period]');
    if (!btn) return;
    var period = btn.dataset.period;
    state.rankingsPeriod = period;
    document.querySelectorAll('#period-toggle .period-btn').forEach(function(b) { b.classList.remove('active'); });
    btn.classList.add('active');
    loadRankingsPeriod(period);
  });

  // ── Token Share Over Time ──────────────────────────────────────────────────
  // Full author+model weekly series (52w) fetched once; window + author/model
  // toggles slice and re-render client-side (no refetch).
  function windowSlice(series, days) {
    var weeks = Math.max(2, Math.round(days / 7));
    return {
      weeks: series.weeks,
      entities: (series.entities || []).map(function (e) {
        return { key: e.key, label: e.label, latestPct: e.latestPct, points: (e.points || []).slice(-weeks) };
      }),
    };
  }
  function renderMarketShare() {
    var body = document.getElementById('market-share-body');
    if (!body) return;
    if (!state.shareSeries) { body.innerHTML = '<div class="ms-empty">Market share data unavailable.</div>'; return; }
    // Prefer the per-model series (OpenRouter-style distinct model segments);
    // fall back to the author/brand series if the model series is missing.
    var full = state.shareSeries.model;
    if (!full || !full.entities || !full.entities.length) full = state.shareSeries.author;
    if (!full || !full.entities || !full.entities.length) {
      body.innerHTML = '<div class="ms-empty">Market share data unavailable.</div>'; return;
    }
    var sliced = windowSlice(dropPartialWeek(full), state.msWindow);
    body.innerHTML = shareChartSvg(sliced, state.msScale) +
      '<div class="ms-legend">' + marketShareLegend(sliced) + '</div>' +
      '<div class="ms-tip" id="ms-tip"></div>';
    // Stacked-bar hover: per-model token volume for the hovered week.
    attachBarHover(sliced);
  }

  async function loadMarketShare() {
    var body = document.getElementById('market-share-body');
    try {
      var res = await fetch(withBust('/api/market-share'));
      var data = await res.json();
      if (data && !data.error && data.author) { state.shareSeries = data; renderMarketShare(); return; }
    } catch (err) { /* fall through to the failure state below */ }
    if (body && !state.shareSeries) {
      body.innerHTML = '<div class="ms-empty">Market share could not be loaded right now. It refreshes hourly, so check back shortly.</div>';
    }
  }

  document.getElementById('ms-window-toggle').addEventListener('click', function (e) {
    var btn = e.target.closest('[data-window]');
    if (!btn) return;
    state.msWindow = parseInt(btn.dataset.window, 10);
    document.querySelectorAll('#ms-window-toggle .period-btn').forEach(function (b) { b.classList.remove('active'); });
    btn.classList.add('active');
    renderMarketShare();
  });

  document.getElementById('ms-scale-toggle').addEventListener('click', function (e) {
    var btn = e.target.closest('[data-scale]');
    if (!btn) return;
    state.msScale = btn.dataset.scale;
    document.querySelectorAll('#ms-scale-toggle .period-btn').forEach(function (b) { b.classList.remove('active'); });
    btn.classList.add('active');
    renderMarketShare();
  });

  // ── Top models by task (treemap) ───────────────────────────────────────────
  // OpenRouter-style squarified treemap: one tile per task, sized by its share
  // of total spend, coloured by macro-category (palette sampled from OpenRouter)
  // and nested so each category's tasks cluster. Clicking a tile shows that
  // task's top models in the two-column list below.
  // Sampled from OpenRouter's treemap legend (2026-11-26), in its order.
  var TASK_CAT_BASE = { software: '#3cb371', data: '#0088fe', information: '#ff8042', writing: '#db7093', assistance: '#7b68ee', creative: '#da70d6', media: '#4682b4', retrieval: '#6b8e23' };
  var TASK_CAT_ORDER = ['software', 'data', 'information', 'writing', 'assistance', 'creative', 'media', 'retrieval'];

  // Spend is top-level; tokens (when present) is the parallel half. The toggle
  // flips which one the treemap, legend and per-task model list read from.
  function activeTaskMetric() {
    var ts = state.taskSpend;
    if (!ts) return { categories: [], tasks: [] };
    if (state.taskMetric === 'tokens' && ts.tokens) return ts.tokens;
    return { categories: ts.categories || [], tasks: ts.tasks || [] };
  }
  function taskMetricNoun() { return state.taskMetric === 'tokens' ? 'tokens' : 'spend'; }
  function updateTaskMetricCopy() {
    var sub = document.getElementById('task-spend-sub');
    if (sub) sub.textContent = 'Share of OpenRouter ' + taskMetricNoun() +
      ' by task over the last 30 days · click a tile to see its top models';
  }

  function tmShade(hex, f) {
    var n = parseInt(hex.slice(1), 16);
    var r = Math.min(255, Math.round(((n >> 16) & 255) * f));
    var g = Math.min(255, Math.round(((n >> 8) & 255) * f));
    var b = Math.min(255, Math.round((n & 255) * f));
    return 'rgb(' + r + ',' + g + ',' + b + ')';
  }

  // Squarified treemap (Bruls/Huizing/van Wijk): fill [X,Y,W,H] with rows along
  // the shorter side, growing each row while it improves the worst aspect ratio.
  function tmSquarify(items, X, Y, W, H) {
    var out = [];
    var total = 0; items.forEach(function (it) { total += it.value; });
    if (total <= 0 || W <= 0 || H <= 0) return out;
    var scale = (W * H) / total;
    var data = items.map(function (it) { return { it: it, area: it.value * scale }; });
    function worst(sum, mn, mx, side) {
      var side2 = side * side, s2 = sum * sum;
      return Math.max((side2 * mx) / s2, s2 / (side2 * mn));
    }
    var x = X, y = Y, w = W, h = H, i = 0, n = data.length;
    while (i < n) {
      var side = Math.min(w, h);
      var row = [data[i]], sum = data[i].area, mn = data[i].area, mx = data[i].area, j = i + 1;
      while (j < n) {
        var a = data[j].area, nmn = Math.min(mn, a), nmx = Math.max(mx, a);
        if (worst(sum + a, nmn, nmx, side) <= worst(sum, mn, mx, side)) {
          row.push(data[j]); sum += a; mn = nmn; mx = nmx; j++;
        } else break;
      }
      if (w >= h) {
        var colW = sum / h, ty = y;
        for (var k = 0; k < row.length; k++) {
          var th = (k === row.length - 1) ? (y + h - ty) : row[k].area / colW;
          out.push({ it: row[k].it, x: x, y: ty, w: colW, h: th }); ty += th;
        }
        x += colW; w -= colW;
      } else {
        var rowH = sum / w, tx = x;
        for (var k2 = 0; k2 < row.length; k2++) {
          var tw = (k2 === row.length - 1) ? (x + w - tx) : row[k2].area / rowH;
          out.push({ it: row[k2].it, x: tx, y: y, w: tw, h: rowH }); tx += tw;
        }
        y += rowH; h -= rowH;
      }
      i = j;
    }
    return out;
  }

  // Top-level CATEGORY placement. OpenRouter's desktop treemap isn't a plain
  // squarify of the four macro-categories — the big ones (General, Agent) are
  // full-height columns and the two smallest (Code, Data) SHARE the final column,
  // stacked (bigger on top), instead of Data becoming a full-height sliver.
  // Replicate that on wide layouts; keep squarify on narrow/tall (mobile) where
  // columns would be too thin and the squarified portrait already reads well.
  function tmLayoutCategories(items, W, H) {
    if (items.length < 3 || W < H * 1.4) return tmSquarify(items, 0, 0, W, H);
    var total = 0; items.forEach(function (c) { total += c.value; });
    if (total <= 0) return [];
    var out = [], x = 0;
    // All but the last two get a full-height column, width ∝ share.
    for (var i = 0; i < items.length - 2; i++) {
      var cw = W * items[i].value / total;
      out.push({ it: items[i], x: x, y: 0, w: cw, h: H }); x += cw;
    }
    // Final column: the last two stacked, bigger on top (OR's Code over Data).
    var pair = items.slice(-2).sort(function (a, b) { return b.value - a.value; });
    var remW = Math.max(0, W - x), denom = pair[0].value + pair[1].value || 1;
    var h1 = H * pair[0].value / denom;
    out.push({ it: pair[0], x: x, y: 0, w: remW, h: h1 });
    out.push({ it: pair[1], x: x, y: h1, w: remW, h: H - h1 });
    return out;
  }

  function renderTaskTreemap() {
    var host = document.getElementById('task-treemap');
    if (!host) return;
    var ts = state.taskSpend;
    var metric = activeTaskMetric();
    if (!ts || !metric.tasks || !metric.tasks.length) {
      host.innerHTML = '<div class="ms-empty">Task breakdown unavailable.</div>'; return;
    }
    var W = host.clientWidth, H = host.clientHeight;
    if (!W || !H) {  // tab just opened, not laid out yet — retry next frame (capped)
      renderTaskTreemap._t = (renderTaskTreemap._t || 0) + 1;
      if (renderTaskTreemap._t < 30) requestAnimationFrame(renderTaskTreemap);
      return;
    }
    renderTaskTreemap._t = 0;
    // Group tasks by category; squarify categories, then squarify each one's tasks.
    var byCat = {};
    metric.tasks.forEach(function (t) { (byCat[t.macroCategory] = byCat[t.macroCategory] || []).push(t); });
    var cats = TASK_CAT_ORDER.filter(function (k) { return byCat[k]; })
      .concat(Object.keys(byCat).filter(function (k) { return TASK_CAT_ORDER.indexOf(k) < 0; }));
    var catItems = cats.map(function (k) {
      var sum = 0; byCat[k].forEach(function (t) { sum += t.share; });
      return { value: sum, key: k };
    });
    var computed = [];
    tmLayoutCategories(catItems, W, H).forEach(function (cr) {
      var key = cr.it.key, tasks = byCat[key].slice().sort(function (a, b) { return b.share - a.share; });
      var maxShare = tasks[0] ? tasks[0].share : 1;
      tmSquarify(tasks.map(function (t) { return { value: t.share, t: t }; }), cr.x, cr.y, cr.w, cr.h).forEach(function (ir) {
        var t = ir.it.t;
        var f = 0.82 + 0.18 * (t.share / (maxShare || 1));   // bigger share → brighter
        var bg = tmShade(ownGet(TASK_CAT_BASE, key) || '#888888', f);
        var pct = (t.share * 100).toFixed(1);
        // Top model's provider icon (OpenRouter shows one per tile). Stacks above
        // the label; on tiles too short for both, only the icon survives so we
        // never render colliding truncated text.
        var top = (t.models && t.models[0]) ? t.models[0] : null;
        var icon = top ? providerLogoImg(top.provider) : '';
        var showIcon = !!icon && ir.w > 24 && ir.h > 22;
        var showLabel = ir.w > 50 && ir.h > (showIcon ? 40 : 26);
        var showPct = ir.w > 58 && ir.h > (showIcon ? 62 : 44);
        computed.push({
          tag: t.tag, x: ir.x, y: ir.y, w: ir.w, h: ir.h, bg: bg,
          title: t.label + ' — ' + pct + '% of ' + taskMetricNoun() + (top ? ' · top: ' + top.label : ''),
          html: (showIcon ? icon : '') +
            (showLabel ? '<span class="tm-label">' + escape(t.label) + '</span>' : '') +
            (showPct ? '<span class="tm-sub">' + pct + '%</span>' : '')
        });
      });
    });
    reconcileTreemapTiles(host, computed);
    renderTaskLegend();
  }

  // Update-or-create tiles keyed by data-tag instead of rebuilding innerHTML, so a
  // CSS transition (.tm-animate) can animate them morphing to new sizes/colours
  // when the metric toggles. Same-tag tiles move in place; vanished tags are removed.
  function reconcileTreemapTiles(host, tiles) {
    var ph = host.querySelector('.ms-empty'); if (ph) ph.remove();
    var existing = {};
    host.querySelectorAll('.tm-tile').forEach(function (el) { existing[el.getAttribute('data-tag')] = el; });
    var seen = {};
    tiles.forEach(function (t) {
      seen[t.tag] = 1;
      var el = existing[t.tag];
      if (!el) {
        el = document.createElement('button');
        el.type = 'button';   // inside no form today, but a bare <button> submits by default
        el.setAttribute('data-tag', t.tag);
        host.appendChild(el);
      }
      el.className = 'tm-tile' + (state.selectedTask === t.tag ? ' selected' : '');
      el.style.left = t.x.toFixed(1) + 'px';
      el.style.top = t.y.toFixed(1) + 'px';
      el.style.width = t.w.toFixed(1) + 'px';
      el.style.height = t.h.toFixed(1) + 'px';
      el.style.background = t.bg;
      el.title = t.title;
      // A tile too small for its label renders as the provider mark alone — an
      // <img alt="">, which leaves the button with no accessible name at all. title
      // is only a last-resort name source and is never exposed on touch, so name the
      // button outright with the same text the tooltip carries.
      el.setAttribute('aria-label', t.title);
      el.setAttribute('aria-pressed', state.selectedTask === t.tag ? 'true' : 'false');
      el.innerHTML = t.html;
    });
    Object.keys(existing).forEach(function (tag) { if (!seen[tag]) existing[tag].remove(); });
  }

  function renderTaskLegend() {
    var host = document.getElementById('task-legend');
    if (!host || !state.taskSpend) return;
    host.innerHTML = (activeTaskMetric().categories || []).slice()
      .sort(function (a, b) { return b.share - a.share; })
      .map(function (c) {
        return '<span><i class="tm-dot" style="background:' + (ownGet(TASK_CAT_BASE, c.key) || '#888888') + '"></i>' +
          escape(c.label) + ' <b>' + (c.share * 100).toFixed(1) + '%</b></span>';
      }).join('');
  }

  function renderTaskModels() {
    var head = document.getElementById('task-models-head'), list = document.getElementById('task-models');
    if (!head || !list || !state.taskSpend) return;
    var task = null, tasks = activeTaskMetric().tasks;
    for (var i = 0; i < tasks.length; i++) { if (tasks[i].tag === state.selectedTask) { task = tasks[i]; break; } }
    if (!task) { head.innerHTML = ''; list.innerHTML = ''; return; }
    head.innerHTML = escape(task.label) + ' <span class="tm-share">— ' + (task.share * 100).toFixed(1) + '% of all ' + taskMetricNoun() + '</span>';
    list.innerHTML = (task.models || []).slice(0, 10).map(function (m, i) {
      var d = m.deltaPp || 0;
      var dd = Math.abs(d) < 0.05 ? '' : ' <span class="lb-delta ' + (d > 0 ? 'up' : 'down') + '">' +
        (d > 0 ? '▲' : '▼') + Math.abs(d).toFixed(1) + 'pp</span>';
      return '<li class="lb-item">' +
        '<span class="lb-rank">' + (i + 1) + '</span>' +
        '<div class="lb-info">' +
          '<div class="lb-name">' + rankedName(m.slug, m.label) + '</div>' +
          '<div class="lb-category">' + providerLogoImg(m.provider) + ' by ' + escape(providerLabel(m.provider)) + '</div>' +
        '</div>' +
        '<div class="lb-stats"><span class="lb-share">' + (m.share * 100).toFixed(1) + '%</span>' + dd + '</div>' +
      '</li>';
    }).join('');
  }

  function selectTask(tag) {
    state.selectedTask = tag;
    var host = document.getElementById('task-treemap');
    if (host) host.querySelectorAll('.tm-tile').forEach(function (el) {
      var on = el.getAttribute('data-tag') === tag;
      el.classList.toggle('selected', on);
      el.setAttribute('aria-pressed', on ? 'true' : 'false');  // must track .selected
    });
    renderTaskModels();
  }

  (function () {
    var host = document.getElementById('task-treemap');
    if (host) host.addEventListener('click', function (e) {
      var btn = e.target.closest('[data-tag]');
      if (btn) selectTask(btn.getAttribute('data-tag'));
    });
  })();

  (function () {
    var tg = document.getElementById('task-metric-toggle');
    if (!tg) return;
    tg.addEventListener('click', function (e) {
      var btn = e.target.closest('[data-metric]');
      if (!btn) return;
      if (state.taskMetric === btn.dataset.metric) return;  // no-op re-click
      state.taskMetric = btn.dataset.metric;
      tg.querySelectorAll('.period-btn').forEach(function (b) { b.classList.remove('active'); });
      btn.classList.add('active');
      updateTaskMetricCopy();
      var host = document.getElementById('task-treemap');
      if (host) {                 // animate tiles morphing to the new metric's sizes
        host.classList.add('tm-animate');
        clearTimeout(host._tmAnim);
        host._tmAnim = setTimeout(function () { host.classList.remove('tm-animate'); }, 480);
      }
      renderTaskTreemap();
      renderTaskModels();
    });
  })();

  var _tmRAF = null;
  window.addEventListener('resize', function () {
    if (!state.taskSpend) return;
    if (_tmRAF) cancelAnimationFrame(_tmRAF);
    _tmRAF = requestAnimationFrame(renderTaskTreemap);
  });

  async function loadTaskSpend() {
    try {
      // Bucketed cache-bust: Cloudflare's edge can hold /api/task-spend for hours,
      // which would keep a stale (pre-tokens) snapshot — and the Spend/Tokens
      // toggle hidden — long after the cron refreshes KV. A 10-min bucket key still
      // lets the edge cache within each window but never stalls data for hours.
      var res = await fetch(withBust('/api/task-spend'));
      var data = await res.json();
      if (data && !data.error && data.tasks && data.tasks.length) {
        state.taskSpend = data;
        if (!state.selectedTask) state.selectedTask = data.tasks[0].tag;  // default: largest task
        // Only offer the Spend/Tokens toggle when the tokens half is present
        // (older KV blobs predate it → stay spend-only, no dead toggle).
        var mt = document.getElementById('task-metric-toggle');
        if (mt) mt.hidden = !(data.tokens && data.tokens.tasks && data.tokens.tasks.length);
        updateTaskMetricCopy();
        renderTaskTreemap();
        renderTaskModels();
        return;
      }
    } catch (err) { /* fall through to the failure state */ }
    var host = document.getElementById('task-treemap');
    if (host && !state.taskSpend) {
      host.innerHTML = '<div class="ms-empty">Task breakdown could not be loaded right now. It refreshes hourly, so check back shortly.</div>';
    }
  }

  // ── Category tabs on the apps board ────────────────────────────────────────
  function renderCategoryTabs() {
    var host = document.getElementById('category-tabs');
    if (!host) return;
    var tabs = [{ slug: null, label: 'All' }].concat(state.categories);
    host.innerHTML = tabs.map(function (t) {
      var active = (state.category || null) === (t.slug || null) ? ' active' : '';
      return '<button class="cat-tab' + active + '" data-rankcat="' + (t.slug || '') + '">' + escape(t.label) + '</button>';
    }).join('');
  }

  async function loadCategories() {
    try {
      var res = await fetch('/api/rankings/categories');
      var data = await res.json();
      if (data && data.categories) { state.categories = data.categories; renderCategoryTabs(); }
    } catch (err) { /* no tabs if the call fails */ }
  }

  document.getElementById('category-tabs').addEventListener('click', function (e) {
    var btn = e.target.closest('[data-rankcat]');
    if (!btn) return;
    state.category = btn.dataset.rankcat || null;
    // The per-period cache keys on period only — invalidate on category change
    // (same rule as asOf) or a category view would serve stale global data.
    state.rankingsByPeriod = { day: null, week: null, month: null };
    renderCategoryTabs();
    loadRankingsPeriod(state.rankingsPeriod);
  });

  // Market share + category list are global (period/asOf-independent); load once,
  // lazily, the first time the Rankings tab is opened.
  var rankingsAuxLoaded = false;
  function ensureRankingsAux() {
    if (rankingsAuxLoaded) return;
    rankingsAuxLoaded = true;
    loadMarketShare();
    loadCategories();
    loadTaskSpend();
  }

  // "View as of" — re-anchor every board to a past snapshot. Clearing the
  // per-period cache is REQUIRED: it keys on period only, so without this a
  // historical view would be served stale "latest" data (or vice versa).
  (function () {
    var input = document.getElementById('asof-input');
    var reset = document.getElementById('asof-reset');
    if (!input) return;
    input.max = new Date().toISOString().slice(0, 10);

    input.addEventListener('change', function () {
      state.asOf = input.value ? input.value + 'T23:59:59Z' : null;
      state.rankingsByPeriod = { day: null, week: null, month: null };
      if (reset) reset.hidden = !state.asOf;
      loadRankingsPeriod(state.rankingsPeriod);
    });

    if (reset) {
      reset.addEventListener('click', function () {
        state.asOf = null;
        input.value = '';
        reset.hidden = true;
        state.rankingsByPeriod = { day: null, week: null, month: null };
        loadRankingsPeriod(state.rankingsPeriod);
      });
    }
  })();

  // Search
  let searchTimer;
  document.getElementById('search').addEventListener('input', e => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => {
      state.search = e.target.value;
      renderTable();
      if (state.modelType === 'video') renderVideoTable();
      else if (state.modelType !== 'language') renderMediaTable();
    }, 150);
  });

  // Last, once everything the views read is set up.
  var hashView = location.hash.slice(1);
  if (hashView === 'subscriptions' || hashView === 'rankings') openView(hashView);
  else if (MODEL_TYPES.indexOf(hashView) > 0) setModelType(hashView);
});
</script>
</body>
</html>`;
}

// ── Provider page descriptions ────────────────────────────────────────────────

// Company facts only. Model names go stale within months (this block still named
// GPT-4o, Gemini 1.5 and Claude 3.5 Sonnet as flagships in late 2026), so the models
// a page mentions come from the catalogue at render time instead; see
// newestModelNames() in getProviderHtml.
const PROVIDER_META: Record<string, { name: string; about: string }> = {
  openai: {
    name: 'OpenAI',
    about: `OpenAI is the San Francisco AI lab behind the GPT models and ChatGPT. Its API lineup runs from small, low-cost models to large reasoning models, and it is one of the most widely integrated AI providers in production software.`,
  },
  anthropic: {
    name: 'Anthropic',
    about: `Anthropic is the San Francisco AI company behind the Claude models, built with a strong emphasis on safety and reliability. Its lineup is tiered, from fast, low-cost Haiku models up to its most capable ones for hard reasoning and long-document work.`,
  },
  google: {
    name: 'Google',
    about: `Google DeepMind builds the Gemini family of multimodal models, available through Google AI Studio and Vertex AI. Gemini models handle text, images, audio and video, and several carry very long context windows.`,
  },
  'meta-llama': {
    name: 'Meta Llama',
    about: `Meta's Llama models are open-weight, which is why so many providers host them, often at very low cost and sometimes free through OpenRouter.`,
  },
  mistralai: {
    name: 'Mistral AI',
    about: `Mistral AI is a Paris-based company known for efficient open-weight models alongside its commercial ones, and for Le Chat, its consumer assistant. Its models are a common choice where European data residency matters.`,
  },
  deepseek: {
    name: 'DeepSeek',
    about: `DeepSeek is a Chinese AI lab whose open-weight models have been among the lowest-priced capable models on the market. They are widely hosted through OpenRouter and other providers.`,
  },
  // Keyed on the canonical slug. `index.ts` canonicalizes before calling, so there is no
  // 'x-ai' entry here — unlike the client-side maps above, this one is only ever reached
  // with a resolved id. The company now titles its own pages "SpaceXAI" and OpenRouter
  // labels all six models "SpaceXAI: …", but the Grok product name is unchanged, so the
  // heading keeps it: nobody searches for the holding company.
  spacexai: {
    name: 'SpaceXAI (Grok)',
    about: `SpaceXAI, formerly xAI, is Elon Musk's AI company, best known for the Grok models. Grok is available through the company's own API and through X Premium subscriptions, with an emphasis on real-time information and integration with X.`,
  },
  qwen: {
    name: 'Qwen (Alibaba)',
    about: `Qwen is Alibaba Cloud's family of large language models. Many are open-weight, the range runs from small models to large mixture-of-experts ones with variants for coding, maths and vision, and many are available at very low cost through OpenRouter.`,
  },
  nvidia: {
    name: 'NVIDIA',
    about: `NVIDIA serves models through NVIDIA NIM and publishes its own Nemotron models, many fine-tuned from open-weight bases and optimised for NVIDIA hardware.`,
  },
  cohere: {
    name: 'Cohere',
    about: `Cohere is a Toronto-based company focused on enterprise language models, particularly for retrieval-augmented generation, with its Command models alongside embedding and reranking models.`,
  },
};

// ── Provider page HTML ────────────────────────────────────────────────────────

export function getProviderHtml(params: {
  providerId: string;
  models: Array<{
    id: string;
    slug: string;
    name: string;
    provider: string;
    providerId: string;
    inputPer1M: number | null;
    outputPer1M: number | null;
    contextWindow: number | null;
    inputModalities: string[];
    outputModalities: string[];
    isFree: boolean;
    isVision: boolean;
    isReasoning: boolean;
    isOpenSource: boolean;
    isDeprecated: boolean;
    createdAt: number | null;
  }>;
}): string {
  const { providerId, models } = params;
  const company = PROVIDER_META[providerId] ?? {
    name: providerId,
    about: `${providerId} offers AI language models available via API.`,
  };
  // The three newest live models, named as the table names them. Batch and free
  // twins are the same model at another price, so they don't take a slot.
  const newestModelNames = models
    .filter((m) => {
      const n = (m.name + ' ' + m.id).toLowerCase();
      return !m.isDeprecated && !['(batch)', '(free)', ':batch', ':free'].some((t) => n.includes(t));
    })
    .sort((a, b) => (b.createdAt ?? 0) - (a.createdAt ?? 0))
    .slice(0, 3)
    .map((m) => m.name.replace(/^[^:]+: /, ''));
  const newestList = newestModelNames.length > 1
    ? newestModelNames.slice(0, -1).join(', ') + ' and ' + newestModelNames[newestModelNames.length - 1]
    : newestModelNames[0] ?? '';
  const meta = {
    ...company,
    description: `Live API token pricing for every ${company.name} model on OpenRouter${newestList ? `, newest first: ${newestList}` : ''}. Compare input and output costs and context windows.`,
  };

  function fmtCtx(n: number | null): string {
    if (!n) return '—';
    if (n >= 1_000_000) return (n / 1_000_000).toFixed(n % 1_000_000 === 0 ? 0 : 1) + 'M';
    if (n >= 1000) return Math.round(n / 1000) + 'K';
    return String(n);
  }

  function fmtP(n: number | null | undefined): string {
    if (n === null || n === undefined) return '—';
    if (n < 0) return 'Varies';   // router sentinel (-1/token)
    if (n === 0) return 'Free';
    if (n < 0.01) return '<$0.01';
    if (n < 1) return '$' + n.toFixed(3);
    if (n < 10) return '$' + n.toFixed(2);
    return '$' + n.toFixed(1);
  }

  function fmtDate(ts: number | null): string {
    if (!ts) return '—';
    return new Date(ts * 1000).toLocaleDateString('en-US', { year: 'numeric', month: 'short' });
  }

  function escape(s: string): string {
    return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  const activeModels = models.filter(m => !m.isDeprecated);
  const modelCount = activeModels.length;

  const rows = models.map(m => {
    const mods: string[] = [];
    if (m.inputModalities.includes('image') || m.isVision) mods.push('Vision');
    if (m.inputModalities.includes('audio') || m.outputModalities.includes('audio')) mods.push('Audio');
    if (m.isReasoning) mods.push('Reasoning');
    if (m.isFree) mods.push('Free');
    if (m.isOpenSource) mods.push('Open Source');
    if (m.isDeprecated) mods.push('Deprecated');

    return `<tr${m.isDeprecated ? ' class="deprecated-row"' : ''}>
      <td><a href="/model/${encodeURIComponent(m.slug || m.id)}" class="model-name-link"><span class="model-name">${escape(m.name.replace(/^[^:]+: /, ''))}</span></a></td>
      <td class="dim">${fmtDate(m.createdAt)}</td>
      <td class="num">${fmtCtx(m.contextWindow)}</td>
      <td class="num ${m.inputPer1M === 0 ? 'price-free' : !m.inputPer1M || m.inputPer1M < 0 ? '' : m.inputPer1M < 0.5 ? 'price-cheap' : m.inputPer1M < 3 ? 'price-mid' : ''}">${fmtP(m.inputPer1M)}</td>
      <td class="num ${m.outputPer1M === 0 ? 'price-free' : !m.outputPer1M || m.outputPer1M < 0 ? '' : m.outputPer1M < 2 ? 'price-cheap' : m.outputPer1M < 12 ? 'price-mid' : ''}">${fmtP(m.outputPer1M)}</td>
      <td class="dim">${mods.join(', ') || 'Text'}</td>
    </tr>`;
  }).join('\n');

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escape(meta.name)} API Pricing — token.app</title>
  <meta name="description" content="${escape(meta.description)}" />
  <meta name="author" content="Measurable AI" />
  <meta property="og:title" content="${escape(meta.name)} API Pricing — token.app" />
  <meta property="og:description" content="${escape(meta.description)}" />
  <meta property="og:type" content="website" />
  <meta property="og:url" content="https://token.app/${encodeURIComponent(providerId)}" />
  <meta property="og:site_name" content="token.app" />
  <meta property="og:image" content="https://token.app/og.png?v=3" />
  <meta property="og:image:width" content="1200" />
  <meta property="og:image:height" content="630" />
  <meta name="twitter:card" content="summary_large_image" />
  <meta name="twitter:image" content="https://token.app/og.png?v=3" />
  <link rel="canonical" href="https://token.app/${encodeURIComponent(providerId)}" />
  <link rel="icon" href="data:image/svg+xml,<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 100 100'><text y='.9em' font-size='90'>🔷</text></svg>" />
  <script type="application/ld+json">
  {
    "@context": "https://schema.org",
    "@type": "Dataset",
    "name": "${escape(meta.name)} AI Model Token Pricing",
    "description": "${escape(meta.description)}",
    "url": "https://token.app/${encodeURIComponent(providerId)}",
    "creator": {
      "@type": "Organization",
      "name": "Measurable AI",
      "url": "https://measurable.ai/"
    }
  }
  </script>
  <script>(function(){var t=localStorage.getItem('theme')||(window.matchMedia('(prefers-color-scheme: light)').matches?'light':'dark');document.documentElement.setAttribute('data-theme',t);})();</script>
  ${FONT_PRELOAD}
  <style>
${FONT_FACE_CSS}
    *, *::before, *::after { box-sizing: border-box; margin: 0; padding: 0; }
    :root {
      color-scheme: dark;
      --bg: #0a0a0a; --surface: #111111; --surface2: #191919;
      --border: #1f1f1f; --border2: #2e2e2e;
      --text: #ededed; --text2: #a1a1a1; --text3: #8b8b8b;
      --accent: #ffb224; --on-accent: #0a0a0a; --accent-dim: rgba(255,178,36,0.14);
      --green: #3dd68c; --radius: 8px; --radius-sm: 5px;
      --nav-bg: rgba(10,10,10,0.85);
    }
    html[data-theme="light"] {
      color-scheme: light;
      --bg: #fafafa; --surface: #ffffff; --surface2: #f2f2f2;
      --border: #e6e6e6; --border2: #d1d1d1;
      --text: #171717; --text2: #454545; --text3: #666666;
      --accent: #b45309; --on-accent: #ffffff; --accent-dim: rgba(180,83,9,0.1);
      --green: #15803d; --nav-bg: rgba(250,250,250,0.88);
    }
    body { font-family: var(--font); background: var(--bg); color: var(--text); font-size: 14px; line-height: 1.5; min-height: 100vh; }
${SITE_NAV_CSS}
    main { max-width: 1200px; margin: 0 auto; padding: 32px 24px 64px; }
    h1 { font-size: 34px; font-weight: 600; letter-spacing: -0.035em; line-height: 1.1; margin-bottom: 12px; }
    .provider-desc { color: var(--text2); font-size: 14px; line-height: 1.6; max-width: 680px; margin-bottom: 8px; }
    .provider-count { font-size: 12px; color: var(--text3); margin-bottom: 24px; }
    .about-block { background: var(--surface); border: 1px solid var(--border); border-radius: var(--radius); padding: 16px 20px; margin-bottom: 24px; font-size: 13px; color: var(--text2); line-height: 1.7; }
    .about-block h2 { font-size: 12px; font-weight: 600; color: var(--text3); margin-bottom: 8px; }
    /* The table scrolls inside itself on a phone; the page never does. */
    .tbl-wrap { overflow-x: auto; }
    table { width: 100%; border-collapse: collapse; font-size: 13px; }
    thead th { text-align: left; padding: 10px 12px; border-bottom: 1px solid var(--border2); font-size: 12px; font-weight: 500; color: var(--text3); white-space: nowrap; }
    tbody tr { border-bottom: 1px solid var(--border); }
    tbody tr:hover { background: var(--surface2); }
    tbody td { padding: 10px 12px; }
    .model-name { font-weight: 600; color: var(--text); }
    a.model-name-link { text-decoration: none; }
    a.model-name-link:hover .model-name { color: var(--accent); text-decoration: underline; text-underline-offset: 2px; }
    .price-free, .price-cheap { color: var(--green); }
    .price-mid { color: var(--text); }
    .num { font-family: var(--mono); font-size: 13px; white-space: nowrap; }
    .dim { color: var(--text3); }
    .deprecated-row { opacity: 0.5; }
    footer { border-top: 1px solid var(--border); padding: 20px 24px; text-align: center; font-size: 12px; color: var(--text3); }
    footer a { color: var(--text3); text-decoration: none; }
    footer a:hover { color: var(--text2); }
    @media (max-width: 600px) { main { padding: 20px 16px 40px; } table { font-size: 12px; } }
  </style>
</head>
<body>
${siteNav(null)}
<main>
  <h1>${escape(meta.name)} API Pricing</h1>
  <p class="provider-desc">${escape(meta.description)}</p>
  <p class="provider-count">${modelCount} active models · Data updated hourly</p>

  <div class="about-block">
    <h2>About ${escape(meta.name)}</h2>
    <p>${escape(meta.about)}</p>
  </div>

  <div class="tbl-wrap">
  <table>
    <thead>
      <tr>
        <th>Model</th>
        <th>Released</th>
        <th>Context</th>
        <th>Input $/1M</th>
        <th>Output $/1M</th>
        <th>Modalities</th>
      </tr>
    </thead>
    <tbody>
      ${rows || '<tr><td colspan="6" style="padding:40px;text-align:center;color:var(--text3);">No models found</td></tr>'}
    </tbody>
  </table>
  </div>
</main>
<footer>
  <p>Data sourced from <a href="https://openrouter.ai">OpenRouter</a> and provider pricing pages. Always verify with official sources.</p>
  <p style="margin-top:6px;">Powered by <a href="https://measurable.ai" target="_blank" rel="noopener">Measurable AI</a> · <a href="/">Back to token.app</a></p>
</footer>
</body>
</html>`;
}

// ── About page HTML ───────────────────────────────────────────────────────────

export function getAboutHtml(): string {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>About — token.app</title>
  <meta name="description" content="About token.app — AI token and subscription pricing tracker built by Measurable AI. Learn about our methodology, data sources, and update frequency." />
  <meta name="author" content="Measurable AI" />
  <meta property="og:title" content="About token.app" />
  <meta property="og:description" content="About token.app — AI token and subscription pricing tracker built by Measurable AI." />
  <meta property="og:type" content="website" />
  <meta property="og:url" content="https://token.app/about" />
  <meta property="og:site_name" content="token.app" />
  <meta property="og:image" content="https://token.app/og.png?v=3" />
  <meta property="og:image:width" content="1200" />
  <meta property="og:image:height" content="630" />
  <link rel="canonical" href="https://token.app/about" />
  <link rel="icon" href="data:image/svg+xml,<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 100 100'><text y='.9em' font-size='90'>🔷</text></svg>" />
  <script type="application/ld+json">
  {
    "@context": "https://schema.org",
    "@type": "AboutPage",
    "name": "About token.app",
    "url": "https://token.app/about",
    "description": "About token.app — AI token and subscription pricing tracker.",
    "creator": {
      "@type": "Organization",
      "name": "Measurable AI",
      "url": "https://measurable.ai/"
    }
  }
  </script>
  <script>(function(){var t=localStorage.getItem('theme')||(window.matchMedia('(prefers-color-scheme: light)').matches?'light':'dark');document.documentElement.setAttribute('data-theme',t);})();</script>
  ${FONT_PRELOAD}
  <style>
${FONT_FACE_CSS}
    *, *::before, *::after { box-sizing: border-box; margin: 0; padding: 0; }
    :root {
      color-scheme: dark;
      --bg: #0a0a0a; --surface: #111111; --surface2: #191919;
      --border: #1f1f1f; --text: #ededed; --text2: #a1a1a1; --text3: #8b8b8b;
      --accent: #ffb224; --on-accent: #0a0a0a; --radius: 8px; --nav-bg: rgba(10,10,10,0.85);
    }
    html[data-theme="light"] {
      color-scheme: light;
      --bg: #fafafa; --surface: #ffffff; --surface2: #f2f2f2;
      --border: #e6e6e6; --text: #171717; --text2: #454545; --text3: #666666;
      --accent: #b45309; --on-accent: #ffffff; --nav-bg: rgba(250,250,250,0.88);
    }
    body { font-family: var(--font); background: var(--bg); color: var(--text); font-size: 15px; line-height: 1.65; min-height: 100vh; }
${SITE_NAV_CSS}
    main { max-width: 720px; margin: 0 auto; padding: 56px 24px 80px; }
    h1 { font-size: 40px; font-weight: 600; letter-spacing: -0.035em; line-height: 1.1; margin-bottom: 10px; }
    .subtitle { font-size: 17px; color: var(--text2); margin-bottom: 36px; }
    /* The figure is drawn on the page's own ground, one still per theme, so it sits
       in the page with no frame around it. */
    /* -32px: the figure's own 32px inset lands its cards on the text column. */
    .about-figure { margin: 0 -32px 8px; }
    .about-figure img { display: block; width: 100%; height: auto; }
    .about-figure .fig-light { display: none; }
    html[data-theme="light"] .about-figure .fig-dark { display: none; }
    html[data-theme="light"] .about-figure .fig-light { display: block; }
    .about-figure figcaption { padding: 0 32px; font-size: 13px; line-height: 1.55; color: var(--text3); }
    h2 { font-size: 16px; font-weight: 600; margin: 32px 0 12px; color: var(--text); }
    p { color: var(--text2); margin-bottom: 14px; }
    p:last-child { margin-bottom: 0; }
    a { color: var(--accent); text-decoration: none; }
    a:hover { text-decoration: underline; }
    .provider-list { display: flex; flex-wrap: wrap; gap: 8px; margin: 16px 0; }
    .provider-pill { background: var(--surface2); border: 1px solid var(--border); border-radius: 20px; padding: 4px 14px; font-size: 12px; color: var(--text2); text-decoration: none; }
    .provider-pill:hover { border-color: var(--accent); color: var(--accent); text-decoration: none; }
    footer { border-top: 1px solid var(--border); padding: 20px 24px; text-align: center; font-size: 12px; color: var(--text3); }
    footer a { color: var(--text3); text-decoration: none; }
    footer a:hover { color: var(--text2); }
    @media (max-width: 600px) {
      main { padding: 32px 16px 60px; }
      h1 { font-size: 32px; }
      /* At phone width the figure's type would shrink below reading size; the caption
         carries the same story in words. */
      .about-figure img { display: none !important; }
      .about-figure { margin: 0 0 8px; }
      .about-figure figcaption { padding: 0; }
    }
  </style>
</head>
<body>
${siteNav('about')}
<main>
  <h1>About token.app</h1>
  <p class="subtitle">AI token and subscription pricing tracker, built by Measurable AI.</p>

  <figure class="about-figure">
    <img class="fig-dark" src="/img/about-dark.png?v=${IMAGE_ASSET_VERSION}" width="720" height="300" loading="lazy" alt="" />
    <img class="fig-light" src="/img/about-light.png?v=${IMAGE_ASSET_VERSION}" width="720" height="300" loading="lazy" alt="" />
    <figcaption>OpenRouter publishes each price per token; Epoch AI publishes the scores it runs itself. token.app turns the prices into dollars per million tokens, adds a blended price at a 3:1 input-to-output mix, and puts the score beside them.</figcaption>
  </figure>

  <h2>What is token.app?</h2>
  <p>
    token.app is a real-time pricing tracker for AI language model APIs and subscriptions.
    We aggregate token pricing data from <a href="https://openrouter.ai" target="_blank" rel="noopener">OpenRouter</a>
    and official provider pricing pages, making it easy to compare costs across the rapidly growing
    AI provider landscape. It covers every model OpenRouter lists and updates every hour.
  </p>

  <h2>Data Sources &amp; Methodology</h2>
  <p>
    Pricing data is sourced primarily from the <a href="https://openrouter.ai/api/v1/models" target="_blank" rel="noopener">OpenRouter Models API</a>,
    which aggregates publicly listed prices from the major AI providers. We supplement this with
    direct pricing data from provider pages for subscription products (ChatGPT, Claude.ai, Gemini Advanced, etc.).
  </p>
  <p>
    Our Cloudflare Worker fetches and normalizes the raw data every hour, extracting:
    input token price ($/1M tokens), output token price ($/1M tokens), context window size,
    model release date, and supported input/output modalities (text, vision, audio, reasoning).
    All prices are in US dollars unless otherwise noted.
  </p>
  <p>
    Benchmark scores come from <a href="https://epoch.ai/benchmarks" target="_blank" rel="noopener">Epoch AI's Benchmarking Hub</a>:
    evaluations Epoch runs itself rather than figures vendors report about their own models, used under CC BY 4.0.
  </p>
  <p>
    <strong>Important:</strong> Prices shown are for reference only. AI providers can change pricing
    at any time. Always verify current pricing with the official provider before making billing decisions.
  </p>

  <h2>Provider Coverage</h2>
  <p>We track models from the following providers, with dedicated pages for each:</p>
  <div class="provider-list">
    <a href="/openai" class="provider-pill">OpenAI</a>
    <a href="/anthropic" class="provider-pill">Anthropic</a>
    <a href="/google" class="provider-pill">Google</a>
    <a href="/meta-llama" class="provider-pill">Meta Llama</a>
    <a href="/mistralai" class="provider-pill">Mistral AI</a>
    <a href="/deepseek" class="provider-pill">DeepSeek</a>
    <a href="/spacexai" class="provider-pill">SpaceXAI / Grok</a>
    <a href="/qwen" class="provider-pill">Qwen</a>
    <a href="/nvidia" class="provider-pill">NVIDIA</a>
    <a href="/cohere" class="provider-pill">Cohere</a>
  </div>
  <p>And many more — see the <a href="/">full model table</a> for complete coverage.</p>

  <h2>About Measurable AI</h2>
  <p>
    token.app is built and maintained by <a href="https://measurable.ai" target="_blank" rel="noopener">Measurable AI</a>,
    a data and AI company focused on making AI infrastructure costs transparent and understandable.
    The site runs on <a href="https://workers.cloudflare.com" target="_blank" rel="noopener">Cloudflare Workers</a>
    with data stored in Cloudflare KV, making it fast and globally distributed.
  </p>
  <p>
    We built token.app because AI token pricing is genuinely confusing — providers use different
    units, price structures, and update their rates frequently. Our goal is a single, always-current
    reference that developers and product teams can rely on when estimating API costs.
  </p>
  <p>
    Provider logos are served from token.app itself rather than a third-party favicon service, so
    browsing this site does not report which AI providers you looked at to anyone else. The brand
    marks come from <a href="https://github.com/lobehub/lobe-icons" target="_blank" rel="noopener">Lobe
    Icons</a> (MIT). Company names and logos are trademarks of their respective owners and are shown
    to identify whose pricing each row reports.
  </p>

  <h2>Contact &amp; Legal</h2>
  <p>
    For questions or data corrections, please reach out via <a href="https://measurable.ai" target="_blank" rel="noopener">measurable.ai</a>.
    Use of this site is subject to our <a href="https://measurable.ai/en-US/termsOfUse" target="_blank" rel="noopener">Terms of Use</a>
    and <a href="https://measurable.ai/en-US/privacyPolicy" target="_blank" rel="noopener">Privacy Policy</a>.
  </p>
</main>
<footer>
  <p>Built on <a href="https://workers.cloudflare.com">Cloudflare Workers</a> · Powered by <a href="https://measurable.ai" target="_blank" rel="noopener">Measurable AI</a></p>
  <p style="margin-top:6px;"><a href="/">← Back to token.app</a> · <a href="https://measurable.ai/en-US/termsOfUse" target="_blank" rel="noopener">Terms</a> · <a href="https://measurable.ai/en-US/privacyPolicy" target="_blank" rel="noopener">Privacy</a></p>
</footer>
</body>
</html>`;
}
