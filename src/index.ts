import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { cache } from 'hono/cache';
import type { Env, Subscription } from './types';
import { KV_KEYS } from './types';
import { getModels, getSubscriptions, getRankings, refreshAllData, readModelUsage } from './fetchers';
import { readBenchmarks } from './benchmarks';
import { readVideos } from './videos';
import { readMedia } from './media';
import { getModelHtml, getSubCompareHtml, getModelCompareHtml } from './pages';
import { PROVIDER_PAGE_SLUGS, PROVIDER_SLUG_REDIRECTS, canonicalProviderId } from './providers';
import { logoSvg } from './logos';
import { fontBytes, imageBytes } from './assets';
import { getModelEndpoints } from './endpoints';
import { APP_CATEGORIES, CATEGORY_SLUGS, CATEGORY_LABELS } from './categories';
import { getHtml, getProviderHtml, getAboutHtml } from './template';
import { API_CATALOG, API_DOCS_URL, OPENAPI } from './discovery';

const app = new Hono<{ Bindings: Env }>();

// Security headers on all responses
app.use('*', async (c, next) => {
  await next();
  c.res.headers.set('X-Content-Type-Options', 'nosniff');
  c.res.headers.set('X-Frame-Options', 'SAMEORIGIN');
  c.res.headers.set('Referrer-Policy', 'strict-origin-when-cross-origin');
});

// Link header (RFC 8288) — advertise the sitemap to crawlers and the API to agents.
const API_CATALOG_LINK = '</.well-known/api-catalog>; rel="api-catalog"';
const LINK_HEADER = [
  '</sitemap.xml>; rel="sitemap"; type="application/xml"',
  API_CATALOG_LINK,
  '</openapi.json>; rel="service-desc"; type="application/openapi+json"',
  `<${API_DOCS_URL}>; rel="service-doc"; type="text/html"`,
].join(', ');

app.use('*', async (c, next) => {
  await next();
  // Only set Link on successful HTML/text responses; avoid noise on JSON API.
  const ct = c.res.headers.get('content-type') || '';
  if (ct.startsWith('text/')) {
    c.res.headers.set('Link', LINK_HEADER);
  }
});

// CORS for API endpoints — public data, open to all origins
// Intent: this is a public pricing API. Restrict if that changes.
app.use('/api/*', cors({ origin: '*' }));
app.use('/openapi.json', cors({ origin: '*' }));
app.use('/.well-known/api-catalog', cors({ origin: '*' }));

// ── API discovery (RFC 9727 catalog + OpenAPI) — see discovery.ts ────────────

app.get('/.well-known/api-catalog', (c) =>
  c.body(JSON.stringify(API_CATALOG), 200, {
    'Content-Type': 'application/linkset+json; profile="https://www.rfc-editor.org/info/rfc9727"',
    // RFC 9727 §2: the catalog advertises itself, so a HEAD is enough to find it.
    Link: API_CATALOG_LINK,
    'Cache-Control': 'public, max-age=86400',
  })
);

app.get('/openapi.json', (c) =>
  c.json(OPENAPI, 200, { 'Cache-Control': 'public, max-age=86400' })
);

// ── API Routes ────────────────────────────────────────────────────────────────

// Caching policy (source of truth; mirrored in CLAUDE.md):
//   • A Cloudflare *zone* Cache Rule overrides the edge TTL on /api/* to
//     max-age=14400 (4h) — it WINS over the max-age values set below (which stay
//     at the intended ~cron cadence). Verify with: curl -sI <origin>/api/rankings
//   • Freshness-sensitive fetches (/api/rankings, /api/market-share,
//     /api/task-spend) are therefore cache-busted client-side with a 10-min time
//     bucket — see withBust() in template.ts. "Slow" endpoints (/api/models,
//     /api/subscriptions, /api/rankings/categories, /api/videos, /api/media) change rarely, so the 4h edge
//     cache is fine and they are left un-busted.
//   • The SSR page "/" is NOT edge-cached (re-rendered per request from KV/D1),
//     so the leaderboard + apps board are already fresh to within ~1 cron cycle.
app.get(
  '/api/models',
  cache({ cacheName: 'token-app-models', cacheControl: 'max-age=300, stale-while-revalidate=3600' }),
  async (c) => {
    try {
      const { models, lastUpdated } = await getModels(c.env);
      return c.json({ models, lastUpdated, count: models.length });
    } catch (err) {
      console.error('Failed to get models:', err);
      return c.json({ error: 'Failed to load models', message: String(err) }, 500);
    }
  }
);

app.get(
  '/api/subscriptions',
  cache({ cacheName: 'token-app-subs', cacheControl: 'max-age=3600, stale-while-revalidate=86400' }),
  async (c) => {
    try {
      const subs = await getSubscriptions(c.env);
      return c.json(subs);
    } catch (err) {
      console.error('Failed to get subscriptions:', err);
      return c.json({ error: 'Failed to load subscriptions' }, 500);
    }
  }
);

app.get(
  '/api/rankings',
  cache({ cacheName: 'token-app-rankings', cacheControl: 'max-age=3600, stale-while-revalidate=86400' }),
  async (c) => {
    try {
      const periodRaw = c.req.query('period');
      const period: 'day' | 'week' | 'month' =
        periodRaw === 'week' || periodRaw === 'month' ? periodRaw : 'day';
      // "View as of" — only accept a parseable date; ignore garbage rather than 500.
      const asOfRaw = c.req.query('asOf');
      const asOf = asOfRaw && !isNaN(Date.parse(asOfRaw)) ? new Date(asOfRaw).toISOString() : undefined;
      const categoryRaw = c.req.query('category');
      const category = categoryRaw && CATEGORY_SLUGS.has(categoryRaw) ? categoryRaw : undefined;
      const rankings = await getRankings(c.env, period, asOf, category);
      if (!rankings) {
        return c.json({ error: 'Rankings data not yet available' }, 404);
      }
      return c.json({ ...rankings, period, category });
    } catch (err) {
      console.error('Failed to get rankings:', err);
      return c.json({ error: 'Failed to load rankings' }, 500);
    }
  }
);

app.get(
  '/api/market-share',
  cache({ cacheName: 'token-app-market-share', cacheControl: 'max-age=3600, stale-while-revalidate=86400' }),
  async (c) => {
    try {
      // The full author+model weekly series (52 weeks) is written to KV by the
      // cron. The client fetches once and slices/toggles entirely client-side.
      const raw = await c.env.TOKEN_APP_KV.get(KV_KEYS.SHARE_SERIES);
      if (!raw) return c.json({ error: 'Market share not yet available' }, 404);
      return c.body(raw, 200, { 'Content-Type': 'application/json' });
    } catch (err) {
      console.error('Failed to get market share:', err);
      return c.json({ error: 'Failed to load market share' }, 500);
    }
  }
);

app.get(
  '/api/task-spend',
  cache({ cacheName: 'token-app-task-spend', cacheControl: 'max-age=3600, stale-while-revalidate=86400' }),
  async (c) => {
    try {
      // The "top models by task" treemap snapshot (spend half, ~30 tasks) is
      // written to KV by the cron. The client fetches once and renders + toggles
      // selection entirely client-side (same pattern as /api/market-share).
      const raw = await c.env.TOKEN_APP_KV.get(KV_KEYS.TASK_SPEND);
      if (!raw) return c.json({ error: 'Task spend not yet available' }, 404);
      return c.body(raw, 200, { 'Content-Type': 'application/json' });
    } catch (err) {
      console.error('Failed to get task spend:', err);
      return c.json({ error: 'Failed to load task spend' }, 500);
    }
  }
);

app.get(
  '/api/videos',
  cache({ cacheName: 'token-app-videos', cacheControl: 'max-age=3600, stale-while-revalidate=86400' }),
  async (c) => {
    try {
      // Video models with per-second prices (src/videos.ts), written to KV by the
      // cron. The homepage embeds the same payload, so nothing on the page
      // fetches this: it is here for parity with /api/models.
      const raw = await c.env.TOKEN_APP_KV.get(KV_KEYS.VIDEOS);
      if (!raw) return c.json({ error: 'Video models not yet available' }, 404);
      return c.body(raw, 200, { 'Content-Type': 'application/json' });
    } catch (err) {
      console.error('Failed to get video models:', err);
      return c.json({ error: 'Failed to load video models' }, 500);
    }
  }
);

app.get(
  '/api/media',
  cache({ cacheName: 'token-app-media', cacheControl: 'max-age=3600, stale-while-revalidate=86400' }),
  async (c) => {
    try {
      // Image, audio and embedding models (src/media.ts). Embedded in the
      // homepage like /api/videos; here for parity with /api/models.
      const raw = await c.env.TOKEN_APP_KV.get(KV_KEYS.MEDIA);
      if (!raw) return c.json({ error: 'Media models not yet available' }, 404);
      return c.body(raw, 200, { 'Content-Type': 'application/json' });
    } catch (err) {
      console.error('Failed to get media models:', err);
      return c.json({ error: 'Failed to load media models' }, 500);
    }
  }
);

app.get(
  '/api/benchmarks',
  cache({ cacheName: 'token-app-benchmarks', cacheControl: 'max-age=3600, stale-while-revalidate=86400' }),
  async (c) => {
    try {
      // Epoch AI (CC BY) benchmark scores, written to KV by the cron. Slow-moving
      // (Epoch re-runs daily at most), so the 4h edge cache is fine and this stays
      // OFF the client-side bust list — same policy as /api/subscriptions.
      const raw = await c.env.TOKEN_APP_KV.get(KV_KEYS.BENCHMARKS);
      if (!raw) return c.json({ error: 'Benchmarks not yet available' }, 404);
      return c.body(raw, 200, { 'Content-Type': 'application/json' });
    } catch (err) {
      console.error('Failed to get benchmarks:', err);
      return c.json({ error: 'Failed to load benchmarks' }, 500);
    }
  }
);

app.get(
  '/api/rankings/categories',
  cache({ cacheName: 'token-app-categories', cacheControl: 'max-age=3600, stale-while-revalidate=86400' }),
  async (c) => {
    try {
      // Only surface categories that actually have scraped data, so tabs light
      // up as the daily scrape fills them. Labels come from the seed (stable
      // display names) — fall back to the seed label per slug.
      const res = await c.env.RANKINGS_DB
        .prepare("SELECT DISTINCT category FROM rankings_snapshots WHERE kind = 'app' AND category IS NOT NULL")
        .all<{ category: string }>();
      const present = new Set((res.results ?? []).map((r) => r.category));
      const categories = APP_CATEGORIES
        .filter((cat) => present.has(cat.slug))
        .map((cat) => ({ slug: cat.slug, group: cat.group, label: CATEGORY_LABELS.get(cat.slug) || cat.label }));
      return c.json({ categories });
    } catch (err) {
      console.error('Failed to get categories:', err);
      return c.json({ categories: [] });
    }
  }
);

// Admin trigger to force-refresh (simple token auth)
app.post('/api/refresh', async (c) => {
  const authHeader = c.req.header('Authorization');
  const expectedToken = c.env.REFRESH_SECRET;
  if (!expectedToken) {
    return c.json({ error: 'REFRESH_SECRET env var not configured' }, 500);
  }
  if (authHeader !== `Bearer ${expectedToken}`) {
    return c.json({ error: 'Unauthorized' }, 401, {
      'WWW-Authenticate': 'Bearer realm="token.app"',
    });
  }
  // Refresh models + rankings + market-share and await the result (~45-60s, under
  // the ~100s HTTP edge timeout). Categories are intentionally NOT scraped here:
  // that once-per-day job runs ~2-3 min and only fits the cron's 15-min budget.
  // Backgrounding it with HTTP ctx.waitUntil() does NOT work — Cloudflare cancels
  // waitUntil 30s after the response, silently truncating the scrape. The hourly
  // cron owns categories; this endpoint forces a fast models/rankings refresh.
  try {
    const result = await refreshAllData(c.env);
    return c.json({ ok: true, ...result });
  } catch (err) {
    return c.json({ error: String(err) }, 500);
  }
});

// ── SEO / Static Assets ───────────────────────────────────────────────────────

app.get('/robots.txt', (c) => {
  const txt = [
    '# token.app — AI Token & Subscription Pricing Tracker',
    '# https://token.app/',
    '',
    '# Allow all crawlers including AI training and browsing bots',
    '# Content Signals (https://contentsignals.org/) state the same policy for',
    '# search, AI answers (ai-input) and model training (ai-train).',
    'User-agent: *',
    'Content-Signal: search=yes, ai-input=yes, ai-train=yes',
    'Allow: /',
    '',
    '# Major AI crawler explicit allowances',
    'User-agent: GPTBot',
    'Allow: /',
    '',
    'User-agent: ChatGPT-User',
    'Allow: /',
    '',
    'User-agent: OAI-SearchBot',
    'Allow: /',
    '',
    'User-agent: anthropic-ai',
    'Allow: /',
    '',
    'User-agent: ClaudeBot',
    'Allow: /',
    '',
    'User-agent: Claude-Web',
    'Allow: /',
    '',
    'User-agent: PerplexityBot',
    'Allow: /',
    '',
    'User-agent: Google-Extended',
    'Allow: /',
    '',
    'User-agent: Gemini-Web',
    'Allow: /',
    '',
    'User-agent: Bytespider',
    'Allow: /',
    '',
    'User-agent: cohere-ai',
    'Allow: /',
    '',
    'User-agent: Applebot-Extended',
    'Allow: /',
    '',
    'User-agent: YouBot',
    'Allow: /',
    '',
    'User-agent: Diffbot',
    'Allow: /',
    '',
    'Sitemap: https://token.app/sitemap.xml',
  ].join('\n');
  return c.text(txt, 200, { 'Content-Type': 'text/plain; charset=utf-8' });
});

// Single source of truth in providers.ts — pages.ts reads the same list to
// decide whether a model's breadcrumb should link to its provider page.
const PROVIDER_SLUGS = PROVIDER_PAGE_SLUGS;

app.get('/sitemap.xml', async (c) => {
  const u = (loc: string, freq: string, pri: string) =>
    `  <url>\n    <loc>${loc}</loc>\n    <changefreq>${freq}</changefreq>\n    <priority>${pri}</priority>\n  </url>`;

  const urls: string[] = [
    u('https://token.app/', 'hourly', '1.0'),
    u('https://token.app/about', 'monthly', '0.6'),
    ...PROVIDER_SLUGS.map((slug) => u(`https://token.app/${slug}`, 'daily', '0.8')),
  ];

  // Programmatic pages. Emitting them is the entire point of building them —
  // an unlisted /compare page is a page that does not exist to a crawler.
  // Bounded deliberately (see the caps below) to keep the sitemap under the
  // 50k-URL / 50MB limits and to avoid asking crawlers to spider 338² pairs.
  try {
    const [{ models }, subs] = await Promise.all([getModels(c.env), getSubscriptions(c.env)]);
    const live = models.filter((m) => !m.isDeprecated);

    for (const m of live) {
      urls.push(u(`https://token.app/model/${encodeURIComponent(m.slug)}`, 'weekly', '0.7'));
    }

    // Every subscription pair WITHIN a category (28 subs → ~150 pairs). These are
    // the high-intent queries and the ones nobody else answers with structured data.
    for (let i = 0; i < subs.length; i++) {
      for (let j = i + 1; j < subs.length; j++) {
        if (subs[i].category !== subs[j].category) continue;
        urls.push(u(`https://token.app/compare/${encodeURIComponent(subs[i].id)}-vs-${encodeURIComponent(subs[j].id)}`, 'weekly', '0.9'));
      }
    }

    // Model pairs: cap to the 40 most recent, cross-provider only. All-pairs on
    // 338 models is 57k URLs of mostly-worthless combinations (two deprecated
    // 2023 models nobody compares); the recency+cross-provider filter keeps the
    // set to the comparisons people actually search for.
    const recent = [...live]
      .filter((m) => m.inputPer1M !== null && (m.inputPer1M ?? 0) >= 0)
      .sort((a, b) => (b.createdAt ?? 0) - (a.createdAt ?? 0))
      .slice(0, 40);
    for (let i = 0; i < recent.length; i++) {
      for (let j = i + 1; j < recent.length; j++) {
        // Canonical on both sides: a mixed snapshot would otherwise pair a model
        // labelled with a retired slug against the same vendor's renamed sibling.
        if (canonicalProviderId(recent[i].providerId) === canonicalProviderId(recent[j].providerId)) continue;
        urls.push(u(`https://token.app/compare/${encodeURIComponent(recent[i].slug)}-vs-${encodeURIComponent(recent[j].slug)}`, 'weekly', '0.6'));
      }
    }
  } catch (err) {
    // A KV hiccup must not 500 the sitemap — serve the static core instead.
    console.error('Sitemap dynamic section failed (serving core):', err);
  }

  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls.join('\n')}
</urlset>`;
  return c.body(xml, 200, {
    'Content-Type': 'application/xml; charset=utf-8',
    'Cache-Control': 'public, max-age=86400',
  });
});

app.get('/og.svg', (c) => {
  const svg = `<svg width="1200" height="630" viewBox="0 0 1200 630" xmlns="http://www.w3.org/2000/svg">
  <rect width="1200" height="630" fill="#0c0c0e"/>
  <rect x="0" y="0" width="1200" height="4" fill="#6366f1"/>
  <!-- Grid lines -->
  <line x1="0" y1="120" x2="1200" y2="120" stroke="#27272f" stroke-width="1"/>
  <line x1="0" y1="510" x2="1200" y2="510" stroke="#27272f" stroke-width="1"/>
  <!-- Logo mark -->
  <text x="80" y="185" font-family="-apple-system,BlinkMacSystemFont,Segoe UI,sans-serif" font-size="64" fill="#6366f1">◈</text>
  <!-- Title -->
  <text x="160" y="185" font-family="-apple-system,BlinkMacSystemFont,Segoe UI,sans-serif" font-size="56" font-weight="700" fill="#f0f0f4">token.app</text>
  <!-- Tagline -->
  <text x="80" y="270" font-family="-apple-system,BlinkMacSystemFont,Segoe UI,sans-serif" font-size="28" fill="#9090a0">AI Token &amp; Subscription Pricing Tracker</text>
  <!-- Divider -->
  <rect x="80" y="320" width="1040" height="1" fill="#27272f"/>
  <!-- Stats row -->
  <g transform="translate(80,370)">
    <text x="0" y="0" font-family="-apple-system,BlinkMacSystemFont,Segoe UI,sans-serif" font-size="48" font-weight="700" fill="#f0f0f4">350+</text>
    <text x="0" y="40" font-family="-apple-system,BlinkMacSystemFont,Segoe UI,sans-serif" font-size="18" fill="#9090a0">Models tracked</text>
  </g>
  <g transform="translate(380,370)">
    <text x="0" y="0" font-family="-apple-system,BlinkMacSystemFont,Segoe UI,sans-serif" font-size="48" font-weight="700" fill="#f0f0f4">55+</text>
    <text x="0" y="40" font-family="-apple-system,BlinkMacSystemFont,Segoe UI,sans-serif" font-size="18" fill="#9090a0">Providers</text>
  </g>
  <g transform="translate(620,370)">
    <text x="0" y="0" font-family="-apple-system,BlinkMacSystemFont,Segoe UI,sans-serif" font-size="48" font-weight="700" fill="#22c55e">27+</text>
    <text x="0" y="40" font-family="-apple-system,BlinkMacSystemFont,Segoe UI,sans-serif" font-size="18" fill="#9090a0">Free models</text>
  </g>
  <g transform="translate(860,370)">
    <text x="0" y="0" font-family="-apple-system,BlinkMacSystemFont,Segoe UI,sans-serif" font-size="48" font-weight="700" fill="#6366f1">16+</text>
    <text x="0" y="40" font-family="-apple-system,BlinkMacSystemFont,Segoe UI,sans-serif" font-size="18" fill="#9090a0">Subscriptions</text>
  </g>
  <!-- Bottom tagline -->
  <text x="80" y="585" font-family="-apple-system,BlinkMacSystemFont,Segoe UI,sans-serif" font-size="20" fill="#606070">Real-time pricing · OpenAI · Anthropic · Google · Meta · DeepSeek · xAI · and more</text>
</svg>`;
  return c.body(svg, 200, {
    'Content-Type': 'image/svg+xml',
    'Cache-Control': 'public, max-age=86400',
  });
});




// ── OG PNG ───────────────────────────────────────────────────────────────────

const OG_PNG_B64 = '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oEOHDvRfocsrAAAAqJvmdMmokAaFK0XFNLjiqVqkQVbz2tHF68ruXtTo145SuYmykLSFMqR08Hqe56lKlpeXJ7ZQQUzaK4yjF198UZoGKb1QAU2aBgkFHmka3LBhgzQNssq+ZyhVSltmzJjh6hW/+eYbaYeib731lnQq1Ujbtm3L3CopKXnvvfc+++yz77777mdcX58AABAASURBVI8//qC3IE2D5Pfff5c+bd++vZu1bd++XbbxlA+pZittGTt2rKvFP/zwQzENssqC7ZNPPimdgT6C0aNHMwAAAACAFq05BcLbJhm6RKmpviekQXvLRYZu0bVIg4KHZ3u3Cax6499vLDuYaL55gldcmJI1jr59+0qrcBT/vv32W9k8VC6TXXJJ1TNXK5w/f/51110nbXnssceWLl0qm022BvEaVKndu3dLn7pJUOvXr5c+zcjIkI1X4T6/kbVr177xxhvPPfccbe2999771VdfSadSuVJ63Sw7e+7flb///lvWtanFYvnpp5+kLa66riErVqyQtVDclXUu6mZxAAAAAICWoTkNO/Hir8XRwcq3b/JLz7eu2meklpd+LY4KUl47xsvzlZSU2y5+LTetMlJqVOzHBwPahalmv5qbkFm7wR48J+ueJCcnx+mFiKdOnXKzlCguLk7WvwstKAtCTtdw55133nTTTbJ5ZHeQygYzlEpPT5e1UDmuXbt24lMqqbHa8PX1pcTV8yzH/kKlKdqReHuhVHx8vPSpq65KKUk6XoBKTp48OXDgQPGptO9WAAAAAIAWqTkFQp7nbvvEPlzejw8GXvG/PMqE1HLHpwVUKLpurEeZUEiDW46Z2dk0OLyLVmxpJLKo45isnLY7HSWCVfYlI2uh0hyFPenteQLZ8BWejGYRFBSkVCqdDoRYUlIia3E1or17FEGvuuqqqVOnUhp0003oOTkNhLJ96OfnRy9BlUPZbFTeLCsrc1yc2qVP3XS7CgAAAADQMjSzYSeETPjrljLKhJP6aIWWOxcWfL3+3OHEaRqk2mCjpkFW2d2L9KljohPI0pFsKffmz5/ftWtXWaNjEDonjuMoRLFGQ/W31atXv/jii8OGDXNMg7XqwcXpyByygqfNZnMabl19BLLFa/URAAAAAAA0R82pQihwWiekTEh1wuvHuawTukqDW483+kG/rGzl6lpQWbusWiWTmZn5119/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ublFRkbadE2dE9F6nIZNFUKb0iMREZFeL+p2vDOsYQevwOqF2WnpFw6d2fK9KOGjwInIpVWpB9Ojqmb9wFqB8BrfuxKT0zo11KZ05Fy0YnDDhg21Li8016pVK0FERGQdd0/fxv2eqd3uNp/gmm7unt5BNSKa92x+22uefjYcTSYiqnqqVIXwuuuus35gB6kQIg0iE6reWsamQPj444/7+Pjk5ORkZWXl5uZmZ2fLf0+dOmXHh2TYy9atW1W7+/v7jx49+osvvhClQRrs1q2bICIisk712M6h9dubdAyMjI1s1ffCjp8EEZGrqlKBsH379p6enoWFhaUO6ebmdtNNN6n2OnLkiLi2Tp48qRoIu3fv/ssvvwgrhIaGPvfcc6qPrxgxYoQDBsJz587t37+/devW5r3Gjh07Y8aMUu8P9PTTTwsiInIi/h4+gxvg//mrzulT88U1V6vtYPXubQbE7/6lpKgSZomIyBFUqVNG/fz8OnfubM2Q/fv317pH5aZNm8S1tXTpUtXuAwcOtLJIeOONN6qmwaKior179wqHtGTJEtXuwcHBzz//vMW3il69evXs2VMQEZHz0AV6+d7dGP+5hfqIa87Dt5p3YHXVXjqdm18YL0onItdVpQKhsLpwNG7cONXumZmZu3fvFtfWsmXLCgoKzLt7eHhozacJREfV7ocPH87NzRUOCTFY6x6qo0aN+vbbbxHvVftinUyfPl0QERFZrTA3o6RQswaYl3FJEBG5qip1yii0adNm6NChP//8s4VhhgwZonW14datW6/9kx6uXr26YcOGW2+91bzXnXfeOW/evKNHj1p4+2233davXz/VXr///rtwVElJSZMnT37yySdV+6KEW79+/RkzZhw4cCAuLq6kpATFUmy122+/XXVFWfDKK69oFVo/+eSTkydPCiIiqup0Qp+ReDy4rsrdyHLTEopyrwoiIldV1QIhfPTRR9nZ2atWrVLt++CDD7766qta70X6EpUB01XNOaiSIdw+/vjj69atU30jMtJ7772n2gvVzu+++044sM8//7x3795NmzZV7dusWbOPP/4YL7A18/LywsLCRJl07doVo1LtNXPmTAZCIiIXcWbzjOvu/MDN01vZUa8vObVxiiAicmFV7ZRR8PT0/Pbbb5ElGjZsqOzYunXriRMnvv76625u6kv9xx9/rF+/XlQGTPe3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8sgjCGnz5s375ptvbErRqhD88PnCntasWTOTXsiHxtf4ZC1atAh72qlTpwQREREJoXPzCAiIdHf3yspMLCriYVNyXM59yiiqFmh2Iyp06tRJZ8UZ60FBQUOHDp0/fz7egtqasBM3NzfEDBS+7rzzTpM0qIRqEtr6q1evVs081kNF6Ndff12+fPmIESMsp0Fo167d559//ueffw4YMEBUPCScFStWYMa00iCgyvTmm2/u2LGjV69eJr0QKlTfMnDgQGE1TBpFWtVev/32mygT7DYogr344oulpkEJZbSxY8euWbMG2Ri7h7AThFKsIoQ9rTQooYL3zDPP4OgDDlKIcsDM79q1C8dHzNOgCXyyRo8evWnTpu+++86OnywiIiInVbN2u363T+nZ78Pufd4ZMOy7Zq3utPe5O0R248SBEG10tO+bNGkibIeK4vr161FkE+WGBPj111/ff//9Vrb70ab//vvv77vvPlEmN910E8p97du3t+ldYWFhqBc999xzoiJh/JMnT0ZNyZqBsR6mTZuG6pOyI+q3V6+q3GkAMUxZj7IMq0h1Hk6cOHH48GFhu/fffx91XcywsBGi6f/+9z/spchLotwiIiKQBjt06GDl8Ehx2FXKtpPjQAP2asy86unTFvTu3Xvp0qVWxmYicin6zILcucfxX0mqna+eIHI0jZvffkOXpz09/z1qH9tscMeuT7u5ewkix+OsgRAlI1T5ylN7QfN6xowZNWvWFOXg7e2NkaienWgBipmvv/669QnH6KGHHpo1a1ZwcLAokyeeeGL69Ol+fn6iAiDaYfw2vcXDwwPVS2U2zs/PR5xQHdj6ImG/fv1Uu5etPPj222+jrivKAXXsqVOnYmFFOdStWxdl4UaNGtn0roCAAER01cspLUCBEdOyqSqrVL9+fRQne/ToIYiIlLKL8ubG4T99annPZidyZF7egQ0b9zM/c61mnfYRNa8TRI7HKQNheHj4e++9V/4z8ZAJZ86cqXpjDys9/vjjWmcnWubl5YUsZNNbbrvttldffdXd3V2UQ58+fTASYW/I1SijCdvh6xKJq2XLlsYuCxcuVB3SynyCgu0tt9yi2qsMgRDFxgceeECUW+fOnct87SETqswAABAASURBVKKEwx9RUVHCdvXq1XvhhResHx57JirYZThaoYS64rfffhsdHS2IiIhcTHhECy8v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Xe7zzz8vtRm6ceNG1UBo671GU1JSDhw40KZNG/NeyCfWnIA6btw4a5rpwhAI33zzTfPHD9x6662oMe7YsaPUMSCAyZWGxnqGAZrs+Pevv/566623hJ1ERUWNHDkSecnyYDfddJPWg87XrVun9a5FixaZB0Jvb+8xY8Zcd9115sOX8/GDwpA2hw0bZt49Ly/PciAUht0D4Vb1RE2bTvUUhserFBYWqt4nCbvQjz/+WOoJqKoPcjSH8SxduvTBBx807/Xaa6+NGDGi1DEgOa9du1Zer5iTk5PxD+xskyZNwudFEJFr0yflpA1YKoiIHEOLSO+72oTUCvIoLNbHXy2ctjM1IcNFj2g72SmjWk+YqFatWp8+fURp9Hq9anetm/tbsH79etXuqAuhAW35GQMoPY0aNUpYJzU19ffff1ft9e6775b6KEVUeFCwkq/d3d1DQkKio6ORn1E4unDhgrArZA/LgQeZ4dlnn9Xqizih1SsuLk510z/xxBPmHbE1y38LVq09DYFW64441igoKLBp+KysLK2KIoqNjz32mOW3o85pzfmiklaK7ty582233SZKg3BuvHsNDnZgLcXGxqIM3qJAnzUnAAAQAElEQVRFCxx6EEREREQO45bYgJdurtEwzMvX0y3Ix71phM+7fSMREYVLcrJAiGCQmZmp2mvixImW0wiimtZ1bklJScJGxmcemOvVq9ecOXOQUVX7oho5b948RCNhtfnz56t2R4P7q6++snAPyeDg4Llz56oOgJypNdoyq169+oIFC7TKrWFhYZiiallVGM60PHz4sNC2cOFC846qwXvTpk3lv//q3r17VbtjilOnTrX8aBOsh+bNm6v2KsOeZqEg+dxzz73xxhtaT7/o1q0bSnPCasjAx44dU+2FSjIq0hbeO3z48GeeeUa114wZM2yNwUREREQVJyLA4562Ie5u/2lBIRmO7RDm7W7tQ8WqEicLhMXFxTNnzlTthdoXYljv3r1V+/r6+n788cdad3zZt2+fsBGazr/88otW344dO6LegplRPoEdZZPx48ejeGXrGaorV67Uyp/9+/dHrRKFIJNbjCC3jBgxYsmSJapnVMIPP/xQEU+Hi4qKwqxOmDBBeU9XbBqsCqwurZmBt99+W1iEZbGykFv+80XhwIEDe/bsUe2FTIu1h8KXat+IiIjZs2drJcb9+/cLG/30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RERELoqBkIiIiIiIyEUxEBIREREREbkoBkIiIiIiIiIXxUBIRERERETkohgIiYiIiIiIXBQDIRERERERkYtiICQiIiIiInJRDIREREREREQuioGQiIiIiIjIRTEQEhERERERuSgGQiIiIiIiIhfFQEhEREREROSiGAiJiIiIiIhcFAMhERERERGRi2IgJCIiIiIiclEMhERERERERC6KgZCIiIiIiMhFMRASERERERG5KAZCIiIiIiIiF8VASERERERE5KIYCImIiIiIiFwUAyEREREREZGLYiAkIiIiIiJyUQyERERERERELoqBkIiIiIiIyEUxEBIREREREbkoBkIiIiIiIiIXxUBIRERERETkohgIiYiIiIiIXBQDIRERERERkYtiICQiIiIiInJRDIREREREREQuioGQiIiIiIjIRTEQEhERERERuSgGQiIiIiIiIhfFQEhEREREROSiGAiJiIiIiIhcFAMhERERERGRi2IgJCIiIiIiclEMhERERERERC6KgZCIiIiIiMhFMRASERERERG5KAZCIiIiIiIiF8VASERERERE5KIYCImIiIiIiFwUAyEREREREZGLYiAkIiIiIiJyUQyERERERERELoqBkIiIiIiIyEX9HwAAAP//wTiCCwAAAAZJREFUAwBDBXuwPqJN5wAAAABJRU5ErkJggg==';

app.get('/og.png', (c) => {
  // Decode base64 to binary
  const binaryStr = atob(OG_PNG_B64);
  const bytes = new Uint8Array(binaryStr.length);
  for (let i = 0; i < binaryStr.length; i++) {
    bytes[i] = binaryStr.charCodeAt(i);
  }
  return c.body(bytes, 200, {
    'Content-Type': 'image/png',
    'Cache-Control': 'public, max-age=2592000',
  });
});

// ── Provider logos ────────────────────────────────────────────────────────────
// Self-hosted so no visitor request reaches google.com/s2/favicons. Every provider
// resolves: a vendored brand mark if we have one, otherwise a generated initial
// tile, so a new provider is never a broken image and never needs a deploy.
//
// Cached `immutable` because the URL is content-addressed by provider, not by
// version — a mark that changes ships under the same path, which is fine at this
// cadence (brands do not rebrand weekly) and is why the TTL is a year rather than
// permanent. `default-src 'none'` is belt-and-braces: these are vendored, script-free
// files, and an <img>-loaded SVG cannot execute script anyway.
app.get('/font/:file', (c) => {
  const bytes = fontBytes(c.req.param('file'));
  if (!bytes) return c.notFound();
  return c.body(bytes, 200, {
    'Content-Type': 'font/woff2',
    'Cache-Control': 'public, max-age=31536000, immutable',
  });
});

app.get('/img/:file', (c) => {
  const bytes = imageBytes(c.req.param('file'));
  if (!bytes) return c.notFound();
  return c.body(bytes, 200, {
    'Content-Type': 'image/png',
    'Cache-Control': 'public, max-age=31536000, immutable',
  });
});

app.get('/logo/:file', (c) => {
  const file = c.req.param('file');
  if (!file.endsWith('.svg')) return c.notFound();
  const svg = logoSvg(file.slice(0, -4));
  if (!svg) return c.notFound();
  return c.body(svg, 200, {
    'Content-Type': 'image/svg+xml; charset=utf-8',
    'Cache-Control': 'public, max-age=31536000, immutable',
    'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'",
  });
});

// ── About page ────────────────────────────────────────────────────────────────

app.get('/about', (c) => {
  return c.html(getAboutHtml(), 200, {
    'Cache-Control': 'public, max-age=3600',
  });
});

// ── Provider pages ────────────────────────────────────────────────────────────

async function handleProviderPage(c: any, providerId: string) {
  try {
    const { models } = await getModels(c.env);
    // Compare CANONICAL ids on both sides. KV holds normalized models written by the
    // previous deploy, so between a rename shipping and the next refresh a model's
    // stored providerId is still the retired spelling; a raw `===` would render an
    // empty provider page for the whole vendor and nothing would report an error.
    const want = canonicalProviderId(providerId);
    const filtered = models.filter((m: any) => canonicalProviderId(m.providerId) === want);
    const html = getProviderHtml({ providerId: want, models: filtered });
    return c.html(html, 200, {
      'Cache-Control': 'public, max-age=300, stale-while-revalidate=3600',
    });
  } catch (err) {
    console.error('Provider page failed:', err);
    return c.redirect('/', 302);
  }
}

for (const slug of PROVIDER_SLUGS) {
  app.get(`/${slug}`, (c) => handleProviderPage(c, slug));
}

// Retired provider slugs keep resolving. `/x-ai` is in the live sitemap and carries
// inbound links, so it 301s to the current page rather than 404ing or being quietly
// dropped — the slug is OpenRouter's namespace, not something we get to revoke.
for (const [from, to] of Object.entries(PROVIDER_SLUG_REDIRECTS)) {
  app.get(`/${from}`, (c) => c.redirect(`/${to}`, 301));
}

// ── Model detail + comparison pages ──────────────────────────────────────────
// SSR, cached at the edge for an hour. These are the programmatic SEO surface:
// llm-stats' equivalent "X vs Y" pages are its main organic engine, and the
// SUBSCRIPTION half of ours is uncontested — they are API-only and cannot answer
// "ChatGPT Plus vs Claude Pro" at all.

app.get('/model/:slug', async (c) => {
  try {
    const slug = c.req.param('slug');
    const [{ models }, benchmarks, subs] = await Promise.all([
      getModels(c.env),
      readBenchmarks(c.env),
      getSubscriptions(c.env),
    ]);
    const model = models.find((m) => m.slug === slug);
    if (!model) return c.redirect('/', 302);
    // Per-host prices are fetched lazily (read-through KV, 6h TTL) because we
    // can't afford 338 endpoint calls per cron. getModelEndpoints() already
    // swallows its own failures and returns null → the panel is simply omitted,
    // so a slow upstream can't block the page.
    // Usage history comes from our own accumulated D1 snapshots. Like the
    // endpoints call it swallows its own failures and returns null → the panel is
    // omitted, so neither a D1 blip nor a model that has never charted can break
    // the page. Both are independent of each other, so they run together.
    const [endpoints, usage] = await Promise.all([
      getModelEndpoints(c.env, model.id),
      readModelUsage(c.env, model.id),
    ]);
    return c.html(getModelHtml({ model, all: models, benchmarks, subscriptions: subs, endpoints, usage }), 200, {
      'Cache-Control': 'public, max-age=3600, stale-while-revalidate=86400',
    });
  } catch (err) {
    console.error('Model page failed:', err);
    return c.redirect('/', 302);
  }
});

/**
 * Split "a-vs-b" into its two halves.
 *
 * Naively splitting on the FIRST "-vs-" is wrong: model slugs are hyphen-heavy
 * and nothing stops one containing the literal substring. So try every split
 * point and accept the first where BOTH halves resolve — resolution is the
 * disambiguator, not string position.
 */
function splitPair<T>(pair: string, resolve: (s: string) => T | undefined): [T, T] | null {
  const SEP = '-vs-';
  let i = pair.indexOf(SEP);
  while (i !== -1) {
    const a = resolve(pair.slice(0, i));
    const b = resolve(pair.slice(i + SEP.length));
    if (a && b) return [a, b];
    i = pair.indexOf(SEP, i + 1);
  }
  return null;
}

app.get('/compare/:pair', async (c) => {
  try {
    const pair = c.req.param('pair');
    const [{ models }, subs, benchmarks] = await Promise.all([
      getModels(c.env),
      getSubscriptions(c.env),
      readBenchmarks(c.env),
    ]);

    // Subscriptions first: their ids are the higher-intent, higher-volume queries
    // ("chatgpt-vs-claude-ai"). Verified today: zero overlap between the 28
    // subscription ids and all 338 model slugs, so precedence is not lossy.
    const subPair = splitPair(pair, (s) => subs.find((x: Subscription) => x.id === s));
    if (subPair) {
      return c.html(getSubCompareHtml({ a: subPair[0], b: subPair[1], all: subs }), 200, {
        'Cache-Control': 'public, max-age=3600, stale-while-revalidate=86400',
      });
    }

    const modelPair = splitPair(pair, (s) => models.find((x) => x.slug === s));
    if (modelPair) {
      return c.html(getModelCompareHtml({ a: modelPair[0], b: modelPair[1], all: models, benchmarks }), 200, {
        'Cache-Control': 'public, max-age=3600, stale-while-revalidate=86400',
      });
    }

    return c.redirect('/', 302);
  } catch (err) {
    console.error('Compare page failed:', err);
    return c.redirect('/', 302);
  }
});

// ── HTML App ─────────────────────────────────────────────────────────────────

app.get('/', async (c) => {
  try {
    // Server-side render with initial data (avoids client-side waterfall)
    const [{ models, lastUpdated }, subs, rankings, benchmarks, videos, media] = await Promise.all([
      getModels(c.env),
      getSubscriptions(c.env),
      getRankings(c.env),
      readBenchmarks(c.env),
      readVideos(c.env),
      readMedia(c.env),
    ]);

    const html = getHtml({
      initialModels: JSON.stringify(models),
      initialSubscriptions: JSON.stringify(subs),
      initialRankings: rankings ? JSON.stringify(rankings) : 'null',
      initialBenchmarks: benchmarks ? JSON.stringify(benchmarks) : 'null',
      initialVideos: videos ? JSON.stringify(videos.models) : '[]',
      initialMedia: media ? JSON.stringify({ images: media.images, audio: media.audio, embeddings: media.embeddings }) : 'null',
      lastUpdated,
    });

    return c.html(html, 200, {
      'Cache-Control': 'public, max-age=60, stale-while-revalidate=300',
    });
  } catch (err) {
    // Fallback: serve shell without initial data, client fetches it
    console.error('SSR failed, serving shell:', err);
    const html = getHtml({});
    return c.html(html, 200, {
      'Cache-Control': 'public, max-age=30',
    });
  }
});

// ── Cloudflare Worker Export ──────────────────────────────────────────────────

export default {
  // Fetch handler (HTTP requests)
  fetch: app.fetch,

  // Scheduled handler (Cron Trigger — runs every hour)
  async scheduled(
    _event: ScheduledEvent,
    env: Env,
    ctx: ExecutionContext
  ): Promise<void> {
    ctx.waitUntil(
      refreshAllData(env, { includeCategories: true }).then((result) => {
        console.log(`[cron] Refreshed: ${result.models} models, categories: ${result.categories ?? 'n/a'}`);
      }).catch((err) => {
        console.error('[cron] Refresh failed:', err);
      })
    );
  },
};
