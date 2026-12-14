import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import cors from 'cors';
import { FixedWindowLimiter } from './algorithms/fixedWindow.js';
import { SlidingWindowLimiter } from './algorithms/slidingWindow.js';
import { TokenBucketLimiter } from './algorithms/tokenBucket.js';
import { runBoundaryBenchmark, runFullBenchmarkSuite } from './benchmark.js';
import { createV1Router, EXPOSED_GATEWAY_HEADERS, v1Limiters } from './gateway.js';

const DEFAULT_LIMIT = 20;
const DEFAULT_WINDOW_MS = 10_000;
const MAX_LIMIT = 1_000_000;
const MAX_COUNT = 1_000;
const MAX_BENCHMARK_REQUESTS = 10_000;

const limiters = {
  fixedWindow: new FixedWindowLimiter(),
  slidingWindow: new SlidingWindowLimiter(),
  tokenBucket: new TokenBucketLimiter(),
};

const ALGORITHM_ALIASES = {
  fixed: 'fixedWindow',
  fixedwindow: 'fixedWindow',
  'fixed-window': 'fixedWindow',
  sliding: 'slidingWindow',
  slidingwindow: 'slidingWindow',
  'sliding-window': 'slidingWindow',
  'sliding-window-counter': 'slidingWindow',
  token: 'tokenBucket',
  tokenbucket: 'tokenBucket',
  'token-bucket': 'tokenBucket',
};
const ALL_ALGORITHMS = Object.keys(limiters);

export const app = express();
app.use(
  cors({
    origin: process.env.CORS_ORIGIN
      ? process.env.CORS_ORIGIN.split(',').map((o) => o.trim())
      : true,
    exposedHeaders: EXPOSED_GATEWAY_HEADERS,
  }),
);
app.use(express.json());

// Single-service production deploy: when the built frontend exists at
// frontend/dist (relative to this file: backend/src/server.js), serve it
// from this same Express app so one service hosts UI + API on one origin.
// Registered early so GET / serves the UI; express.static falls through on
// misses, and the fallback skips /api/*, so API routes are unaffected.
// Skipped automatically when dist is absent (backend-only dev/tests).
const FRONTEND_DIST_DIR = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../../frontend/dist',
);
if (fs.existsSync(path.join(FRONTEND_DIST_DIR, 'index.html'))) {
  app.use(express.static(FRONTEND_DIST_DIR));
  app.use((req, res, next) => {
    if (req.method !== 'GET' || req.path === '/api' || req.path.startsWith('/api/')) return next();
    return res.sendFile(path.join(FRONTEND_DIST_DIR, 'index.html'));
  });
}

function normalizeAlgorithm(raw) {
  if (raw === undefined || raw === null || raw === '') return null;
  const key = String(raw).trim().toLowerCase();
  if (key === 'all') return null;
  const normalized = ALGORITHM_ALIASES[key];
  if (!normalized) {
    throw new Error(
      `Unknown algorithm "${raw}". Use one of: ${[...ALL_ALGORITHMS, ...Object.keys(ALGORITHM_ALIASES)].join(', ')}, or "all".`,
    );
  }
  return normalized;
}

function parseLimitAndWindow(body) {
  const limit = body.limit ?? DEFAULT_LIMIT;
  if (!Number.isInteger(limit) || limit < 1 || limit > MAX_LIMIT) {
    throw new Error(`limit must be an integer between 1 and ${MAX_LIMIT}.`);
  }

  let windowMs;
  if (body.windowMs !== undefined) {
    windowMs = body.windowMs;
  } else if (body.windowSeconds !== undefined) {
    windowMs = body.windowSeconds * 1000;
  } else if (body.window !== undefined) {
    windowMs = body.window * 1000;
  } else {
    windowMs = DEFAULT_WINDOW_MS;
  }
  if (!Number.isFinite(windowMs) || windowMs <= 0) {
    throw new Error('windowMs/windowSeconds must be a positive number.');
  }

  return { limit, windowMs: Math.round(windowMs) };
}

function parseClientId(body) {
  const raw = body.clientId ?? body.merchantId ?? body.apiKey ?? body.userId ?? 'default';
  return String(raw);
}

function parseTimestampMs(body) {
  let ts;
  if (body.timestampMs !== undefined) ts = body.timestampMs;
  else if (body.timestamp !== undefined) ts = body.timestamp;
  else if (body.timestampSeconds !== undefined) ts = body.timestampSeconds * 1000;
  else return Date.now();
  if (!Number.isFinite(ts) || ts < 0) {
    throw new Error('timestampMs must be a non-negative number.');
  }
  return ts;
}

function resetLimiter(name, clientId) {
  if (clientId === undefined) limiters[name].reset();
  else limiters[name].clients.delete(clientId);
}

const ENDPOINTS_LIST = [
  'GET /api/health',
  'POST /api/check',
  'POST /api/benchmark',
  'GET /api/benchmark/suite',
  'POST /api/reset',
  'GET /api/v1/tiers',
  'POST /api/v1/chat/completions',
  'POST /api/v1/simulate',
  'POST /api/v1/reset',
  'GET /api/v1/benchmarks',
];

app.get('/', (_req, res) => {
  res.json({
    ok: true,
    service: 'apirate-manager-backend',
    health: '/api/health',
    endpoints: ENDPOINTS_LIST,
  });
});

app.get('/api/health', (_req, res) => {
  res.json({
    ok: true,
    status: 'ok',
    service: 'apirate-manager-backend',
    timestampMs: Date.now(),
    uptimeSeconds: Math.round(process.uptime()),
    algorithms: ALL_ALGORITHMS,
    defaults: { limit: DEFAULT_LIMIT, windowMs: DEFAULT_WINDOW_MS, windowSeconds: DEFAULT_WINDOW_MS / 1000 },
    endpoints: ENDPOINTS_LIST,
  });
});

app.post('/api/check', (req, res) => {
  try {
    const body = req.body ?? {};
    const { limit, windowMs } = parseLimitAndWindow(body);
    const clientId = parseClientId(body);
    const algorithm = normalizeAlgorithm(body.algorithm);
    const timestampMs = parseTimestampMs(body);

    const count = body.count ?? body.requests ?? 1;
    if (!Number.isInteger(count) || count < 1 || count > MAX_COUNT) {
      throw new Error(`count must be an integer between 1 and ${MAX_COUNT}.`);
    }

    const names = algorithm ? [algorithm] : ALL_ALGORITHMS;
    const results = Object.fromEntries(names.map((n) => [n, { allowedCount: 0, blockedCount: 0, last: null }]));

    for (let i = 0; i < count; i++) {
      const ts = timestampMs + i;
      for (const name of names) {
        const result = limiters[name].allowRequest(clientId, ts, limit, windowMs);
        results[name][result.allowed ? 'allowedCount' : 'blockedCount'] += 1;
        results[name].last = result;
        if (count > 1) (results[name].outcomes ??= []).push(result.allowed);
      }
    }

    const shaped = Object.fromEntries(
      Object.entries(results).map(([name, r]) => [
        name,
        {
          allowed: r.last.allowed,
          remaining: r.last.remaining,
          metric: r.last.metric,
          details: r.last.details,
          ...(count > 1 ? { allowedCount: r.allowedCount, blockedCount: r.blockedCount, outcomes: r.outcomes } : {}),
        },
      ]),
    );

    const primary = shaped[algorithm ?? 'slidingWindow'];

    res.json({
      ok: true,
      allowed: primary.allowed,
      remaining: primary.remaining,
      metric: primary.metric,
      algorithm: algorithm ?? 'all',
      clientId,
      limit,
      windowMs,
      windowSeconds: windowMs / 1000,
      timestampMs,
      count,
      results: shaped,
    });
  } catch (err) {
    res.status(400).json({ ok: false, error: err.message });
  }
});

app.post('/api/benchmark', (req, res) => {
  try {
    const body = req.body ?? {};
    const { limit, windowMs } = parseLimitAndWindow(body);
    const totalRequests = body.totalRequests ?? body.requests ?? body.total ?? 60;
    if (!Number.isInteger(totalRequests) || totalRequests < 1 || totalRequests > MAX_BENCHMARK_REQUESTS) {
      throw new Error(`totalRequests must be an integer between 1 and ${MAX_BENCHMARK_REQUESTS}.`);
    }
    res.json({ ok: true, ...runBoundaryBenchmark(limit, windowMs / 1000, totalRequests) });
  } catch (err) {
    res.status(400).json({ ok: false, error: err.message });
  }
});

app.get('/api/benchmark/suite', async (_req, res, next) => {
  try {
    const suite = await runFullBenchmarkSuite();
    res.json({ ok: true, ...suite });
  } catch (err) {
    next(err);
  }
});

app.post('/api/reset', (req, res) => {
  try {
    const body = req.body ?? {};
    const algorithm = normalizeAlgorithm(body.algorithm);
    const hasClientId =
      body.clientId !== undefined || body.merchantId !== undefined || body.apiKey !== undefined;
    const clientId = hasClientId ? parseClientId(body) : undefined;

    const names = algorithm ? [algorithm] : ALL_ALGORITHMS;
    for (const name of names) resetLimiter(name, clientId);

    res.json({
      ok: true,
      reset: names,
      clientId: clientId ?? null,
      scope: clientId ? 'single-client' : 'all-clients',
    });
  } catch (err) {
    res.status(400).json({ ok: false, error: err.message });
  }
});

// LLM Inference Gateway + 4-Algorithm Parallel Observatory (/api/v1/*)
app.use('/api/v1', createV1Router());

app.use((_req, res) => res.status(404).json({ ok: false, error: 'Not found' }));

// eslint-disable-next-line no-unused-vars
app.use((err, _req, res, _next) => {
  if (err.type === 'entity.parse.failed' || err instanceof SyntaxError) {
    return res.status(400).json({ ok: false, error: 'Request body must be valid JSON.' });
  }
  res.status(500).json({ ok: false, error: 'Internal server error' });
});

export { limiters, v1Limiters };

if (process.argv[1] && process.argv[1].endsWith('server.js')) {
  const port = process.env.PORT || 5000;
  app.listen(port, () => console.log(`ApiRate Manager backend listening on port ${port}`));
}
