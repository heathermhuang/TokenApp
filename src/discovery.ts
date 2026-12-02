// Machine-readable discovery for the public JSON API.
//
//   /.well-known/api-catalog  RFC 9727 linkset pointing at the spec and docs
//   /openapi.json             OpenAPI 3.1 description of every public GET route
//
// test/discovery.test.mjs fails if a public GET route in index.ts is missing
// from OPENAPI.paths, or a path here has no route — keep the two in step.

const ORIGIN = 'https://token.app';
export const API_DOCS_URL = 'https://github.com/heathermhuang/TokenApp#api';

export const API_CATALOG = {
  linkset: [
    {
      anchor: `${ORIGIN}/api/`,
      'service-desc': [{ href: `${ORIGIN}/openapi.json`, type: 'application/openapi+json' }],
      'service-doc': [{ href: API_DOCS_URL, type: 'text/html' }],
    },
  ],
};

const json = (description: string, schema: object = { type: 'object' }) => ({
  description,
  content: { 'application/json': { schema } },
});
const notYet = { description: 'Not populated yet (no refresh has stored this data)' };

export const OPENAPI = {
  openapi: '3.1.0',
  info: {
    title: 'token.app API',
    version: '1.0.0',
    description:
      'Public, read-only AI model pricing, usage rankings and subscription data. ' +
      'No authentication. CORS is open to all origins. Model data is sourced from OpenRouter ' +
      'and refreshed hourly; benchmark scores are from Epoch AI (CC BY 4.0).',
  },
  servers: [{ url: ORIGIN }],
  paths: {
    '/api/models': {
      get: {
        summary: 'Per-token pricing for every text model',
        responses: { '200': json('{ models, lastUpdated, count }') },
      },
    },
    '/api/subscriptions': {
      get: {
        summary: 'Consumer and team subscription plans (ChatGPT, Claude, Gemini, Cursor, …)',
        responses: { '200': json('Array of subscription plans', { type: 'array', items: { type: 'object' } }) },
      },
    },
    '/api/rankings': {
      get: {
        summary: 'Top models and apps by OpenRouter usage',
        parameters: [
          {
            name: 'period', in: 'query', required: false,
            schema: { type: 'string', enum: ['day', 'week', 'month'], default: 'day' },
            description: 'Window for the top-apps board. Model rankings are always a 7-day rolling window.',
          },
          {
            name: 'asOf', in: 'query', required: false, schema: { type: 'string', format: 'date-time' },
            description: 'Return the board as it stood at this time',
          },
          {
            name: 'category', in: 'query', required: false, schema: { type: 'string' },
            description: 'App category slug, as listed by /api/rankings/categories',
          },
        ],
        responses: { '200': json('Rankings for the requested period'), '404': notYet },
      },
    },
    '/api/rankings/categories': {
      get: {
        summary: 'App categories that have ranking data',
        responses: { '200': json('{ categories: [{ slug, group, label }] }') },
      },
    },
    '/api/market-share': {
      get: {
        summary: 'Token share by model author',
        responses: { '200': json('Market share by author'), '404': notYet },
      },
    },
    '/api/task-spend': {
      get: {
        summary: 'Top models by task, as share of spend (and tokens), 30-day window',
        responses: { '200': json('Task spend breakdown'), '404': notYet },
      },
    },
    '/api/benchmarks': {
      get: {
        summary: 'Benchmark scores joined to catalogue models (Epoch AI, CC BY 4.0)',
        responses: { '200': json('Scores per model'), '404': notYet },
      },
    },
    '/api/videos': {
      get: {
        summary: 'Video generation model pricing',
        responses: { '200': json('Video models'), '404': notYet },
      },
    },
    '/api/media': {
      get: {
        summary: 'Image, audio and embedding model pricing',
        responses: { '200': json('{ images, audio, embeddings }'), '404': notYet },
      },
    },
  },
};
