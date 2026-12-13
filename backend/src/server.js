import express from 'express';
import cors from 'cors';
import { FixedWindowLimiter } from './algorithms/fixedWindow.js';
import { SlidingWindowLimiter } from './algorithms/slidingWindow.js';
import { TokenBucketLimiter } from './algorithms/tokenBucket.js';
import { runBoundaryBenchmark, runFullBenchmarkSuite } from './benchmark.js';
import { getDemoPersonasWithTokens, signJwt } from './auth/jwt.js';
import { policyStore, TIERS } from './policies/policyStore.js';
import {
  createRateLimiterMiddleware,
  EXPOSED_RATE_LIMIT_HEADERS,
  gatewayLimiters,
  resetGatewayLimiters,
} from './middleware/rateLimiter.js';
import { createAiRouter } from './routes/aiRoutes.js';

const DEFAULT_LIMIT = 20; // matches benchmark.js defaults
const DEFAULT_WINDOW_MS = 10_000; // 10 seconds
const MAX_LIMIT = 1_000_000;
const MAX_COUNT = 1_000;
const MAX_BENCHMARK_REQUESTS = 10_000;

// One stateful instance per algorithm, shared across requests. State is
// keyed by clientId inside each limiter.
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
    exposedHeaders: EXPOSED_RATE_LIMIT_HEADERS,
  }),
);
app.use(express.json());

/** Normalize an algorithm name/alias. Returns null for "all", throws on unknown. */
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
  // FixedWindow/TokenBucket reset() clears everything; delete a single
  // client from their Map to support per-client reset.
  if (clientId === undefined) limiters[name].reset();
  else limiters[name].clients.delete(clientId);
}

app.get('/', (_req, res) => {
  res.json({
    ok: true,
    service: 'apirate-manager-backend',
    health: '/api/health',
    endpoints: ['GET /api/health', 'POST /api/check', 'POST /api/benchmark', 'GET /api/benchmark/suite', 'POST /api/reset', 'GET /v1/auth/personas', 'POST /v1/auth/token', 'GET /v1/admin/policies', 'PUT /v1/admin/policies', 'POST /v1/admin/reset', 'POST /v1/ai/interview-hint', 'POST /v1/ai/mock-interview', 'POST /v1/ai/resume-review'],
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
    endpoints: ['GET /api/health', 'POST /api/check', 'POST /api/benchmark', 'GET /api/benchmark/suite', 'POST /api/reset', 'GET /v1/auth/personas', 'POST /v1/auth/token', 'GET /v1/admin/policies', 'PUT /v1/admin/policies', 'POST /v1/admin/reset', 'POST /v1/ai/interview-hint', 'POST /v1/ai/mock-interview', 'POST /v1/ai/resume-review'],
  });
});

/**
 * POST /api/check
 * Body (all optional):
 *   clientId/merchantId/apiKey  - whose counter to use (default "default")
 *   algorithm                   - fixedWindow | slidingWindow | tokenBucket
 *                                 (aliases accepted) or "all"/omitted = run all three
 *   limit                       - max requests per window (default 20)
 *   windowMs | windowSeconds    - window size (default 10000ms)
 *   timestampMs                 - simulated "now"; omit for real time.
 *                                 Useful for demos/tests across window boundaries.
 *   count                       - simulate this many sequential requests (default 1)
 * Response always 200 with `allowed: false` when blocked (this endpoint
 * reports the decision; it does not gate the API itself with a 429).
 */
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
      const ts = timestampMs + i; // 1ms apart so a burst still progresses in time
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

    // Top-level fields mirror the requested algorithm, or slidingWindow
    // when "all" was requested, so simple clients need no per-algorithm parsing.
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

/**
 * POST /api/benchmark
 * Body (all optional): limit (20), windowSeconds/windowMs (10s),
 * totalRequests (60). Runs the boundary-burst benchmark from benchmark.js
 * against fresh limiter instances (does not touch /api/check state).
 */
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

/**
 * GET /api/benchmark/suite
 * Runs the full multi-scenario benchmark suite (boundary burst, offset sweep,
 * merchant traffic profiles, throughput & memory scaling, concurrency race demo,
 * and PDF verification cases).
 */
app.get('/api/benchmark/suite', async (_req, res, next) => {
  try {
    const suite = await runFullBenchmarkSuite();
    res.json({ ok: true, ...suite });
  } catch (err) {
    next(err);
  }
});

/**
 * POST /api/reset
 * Body (all optional): algorithm (one, or all/omitted), clientId
 * (omit to clear every client).
 */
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

// --- PrepPulse AI Gateway v1 Routes ---

app.get('/v1/auth/personas', (_req, res) => {
  res.json({ ok: true, personas: getDemoPersonasWithTokens() });
});

app.post('/v1/auth/token', (req, res) => {
  try {
    const body = req.body ?? {};
    const sub = String(body.sub || body.clientId || '').trim();
    const tier = String(body.tier || 'free').trim();
    const name = String(body.name || sub || 'Student').trim();
    const org = String(body.org || 'Self-Paced Learner').trim();

    if (!sub) {
      return res.status(400).json({ ok: false, error: 'sub (clientId) is required.' });
    }
    if (!TIERS.includes(tier)) {
      return res.status(400).json({ ok: false, error: `tier must be one of: ${TIERS.join(', ')}.` });
    }

    const token = signJwt({ sub, name, tier, org });
    res.json({ ok: true, token, claims: { sub, name, tier, org } });
  } catch (err) {
    res.status(400).json({ ok: false, error: err.message });
  }
});

app.get('/v1/admin/policies', (_req, res) => {
  res.json({ ok: true, ...policyStore.getAllPolicies() });
});

app.put('/v1/admin/policies', (req, res) => {
  try {
    const updated = policyStore.updatePolicy(req.body ?? {});
    res.json({ ok: true, updated, ...policyStore.getAllPolicies() });
  } catch (err) {
    res.status(400).json({ ok: false, error: err.message });
  }
});

app.post('/v1/admin/policies/reset', (_req, res) => {
  res.json({ ok: true, ...policyStore.resetDefaults() });
});

app.post('/v1/admin/reset', (req, res) => {
  const { clientId, endpoint } = req.body ?? {};
  const result = resetGatewayLimiters({
    clientId: clientId ? String(clientId).trim() : undefined,
    endpoint: endpoint ? String(endpoint).trim() : undefined,
  });
  res.json({ ok: true, ...result });
});

app.use('/v1/ai', createRateLimiterMiddleware(), createAiRouter());

app.use((_req, res) => res.status(404).json({ ok: false, error: 'Not found' }));

// eslint-disable-next-line no-unused-vars
app.use((err, _req, res, _next) => {
  if (err.type === 'entity.parse.failed' || err instanceof SyntaxError) {
    return res.status(400).json({ ok: false, error: 'Request body must be valid JSON.' });
  }
  res.status(500).json({ ok: false, error: 'Internal server error' });
});

export { limiters, gatewayLimiters, policyStore };

if (process.argv[1] && process.argv[1].endsWith('server.js')) {
  const port = process.env.PORT || 5000;
  app.listen(port, () => console.log(`ApiRate Manager backend listening on port ${port}`));
}
