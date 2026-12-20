import crypto from 'node:crypto';
import express from 'express';
import { FixedWindowLimiter } from './algorithms/fixedWindow.js';
import { SlidingWindowLimiter } from './algorithms/slidingWindow.js';
import { SlidingWindowLogLimiter } from './algorithms/slidingWindowLog.js';
import { TokenBucketLimiter } from './algorithms/tokenBucket.js';
import { computePeakRollingWindow, runFullBenchmarkSuite } from './benchmark.js';

export const API_KEY_TIERS = {
  'sk-free-tier': {
    apiKey: 'sk-free-tier',
    tier: 'FREE',
    limit: 5,
    windowSeconds: 10,
    refillRatePerSec: 0.5,
  },
  'sk-pro-tier': {
    apiKey: 'sk-pro-tier',
    tier: 'PRO',
    limit: 20,
    windowSeconds: 10,
    refillRatePerSec: 2,
  },
  'sk-ent-tier': {
    apiKey: 'sk-ent-tier',
    tier: 'ENTERPRISE',
    limit: 100,
    windowSeconds: 10,
    refillRatePerSec: 10,
  },
};

export const V1_ALGORITHM_MAP = {
  'fixed-window': 'fixedWindow',
  fixedwindow: 'fixedWindow',
  fixed: 'fixedWindow',
  'sliding-counter': 'slidingWindow',
  slidingcounter: 'slidingWindow',
  slidingwindow: 'slidingWindow',
  sliding: 'slidingWindow',
  'sliding-log': 'slidingWindowLog',
  slidinglog: 'slidingWindowLog',
  slidingwindowlog: 'slidingWindowLog',
  'token-bucket': 'tokenBucket',
  tokenbucket: 'tokenBucket',
  token: 'tokenBucket',
};

export const EXPOSED_GATEWAY_HEADERS = [
  'X-Request-Id',
  'X-RateLimit-Limit',
  'X-RateLimit-Remaining',
  'X-RateLimit-Reset',
  'X-RateLimit-Algorithm',
  'X-RateLimit-Tier',
  'Retry-After',
];

const GPU_WORKERS = ['h100-us-east-01', 'h100-us-east-04', 'h100-eu-west-02', 'h100-ap-south-01'];

export function createV1Limiters() {
  return {
    fixedWindow: new FixedWindowLimiter(),
    slidingWindow: new SlidingWindowLimiter(),
    slidingWindowLog: new SlidingWindowLogLimiter(),
    tokenBucket: new TokenBucketLimiter(),
  };
}

export const v1Limiters = createV1Limiters();

function resolveApiKey(req) {
  const headerKey = req.headers['x-api-key'];
  const authHeader = req.headers.authorization || '';
  const bearerMatch = /^Bearer\s+(.+)$/i.exec(authHeader);
  const rawKey = (headerKey ?? bearerMatch?.[1] ?? req.body?.apiKey ?? '').toString().trim();

  if (!rawKey) {
    return API_KEY_TIERS['sk-free-tier'];
  }
  const tierInfo = Object.hasOwn(API_KEY_TIERS, rawKey) && API_KEY_TIERS[rawKey];
  if (!tierInfo) {
    const err = new Error('Invalid API key. Expected sk-free-tier, sk-pro-tier, or sk-ent-tier.');
    err.statusCode = 401;
    throw err;
  }
  return tierInfo;
}

function resolveAlgorithm(raw) {
  if (!raw) return { slug: 'sliding-counter', key: 'slidingWindow' };
  const normalized = String(raw).trim().toLowerCase();
  const key = Object.hasOwn(V1_ALGORITHM_MAP, normalized) && V1_ALGORITHM_MAP[normalized];
  if (!key) {
    const err = new Error(
      `Unsupported algorithm "${raw}". Use fixed-window, sliding-counter, sliding-log, or token-bucket.`,
    );
    err.statusCode = 400;
    throw err;
  }
  const slugMap = {
    fixedWindow: 'fixed-window',
    slidingWindow: 'sliding-counter',
    slidingWindowLog: 'sliding-log',
    tokenBucket: 'token-bucket',
  };
  return { slug: slugMap[key], key };
}

function resolveConfig(req, tierInfo) {
  const body = req.body ?? {};
  const limit = body.limit !== undefined ? Number(body.limit) : tierInfo.limit;
  const windowSeconds =
    body.windowSeconds !== undefined ? Number(body.windowSeconds) : tierInfo.windowSeconds;
  const refillRatePerSec =
    body.refillRatePerSec !== undefined
      ? Number(body.refillRatePerSec)
      : Number((limit / windowSeconds).toFixed(4));

  if (!Number.isInteger(limit) || limit < 1 || limit > 100_000) {
    const err = new Error('limit must be an integer between 1 and 100000.');
    err.statusCode = 400;
    throw err;
  }
  if (!Number.isFinite(windowSeconds) || windowSeconds < 0.001 || windowSeconds > 3600) {
    const err = new Error('windowSeconds must be between 0.001 and 3600.');
    err.statusCode = 400;
    throw err;
  }
  if (!Number.isFinite(refillRatePerSec) || refillRatePerSec < 0 || refillRatePerSec > 10_000) {
    const err = new Error('refillRatePerSec must be between 0 and 10000.');
    err.statusCode = 400;
    throw err;
  }

  return {
    limit,
    windowSeconds,
    windowMs: Math.round(windowSeconds * 1000),
    refillRatePerSec,
  };
}

function computeResetSeconds(algoKey, timestampMs, windowMs, limit, refillRatePerSec, result) {
  if (algoKey === 'tokenBucket') {
    const tokens = result.details?.tokens ?? 0;
    const ratePerMs = refillRatePerSec / 1000;
    if (ratePerMs <= 0) return Math.ceil(windowMs / 1000);
    const needed = result.allowed ? Math.max(0, limit - tokens) : Math.max(0.001, 1 - tokens);
    return Math.max(1, Math.ceil(needed / ratePerMs / 1000));
  }
  const windowEndMs = (Math.floor(timestampMs / windowMs) + 1) * windowMs;
  return Math.max(1, Math.ceil((windowEndMs - timestampMs) / 1000));
}

function evaluateParallel(limiters, clientKey, timestampMs, config) {
  const { limit, windowMs, refillRatePerSec } = config;
  return {
    fixedWindow: limiters.fixedWindow.allowRequest(clientKey, timestampMs, limit, windowMs),
    slidingWindow: limiters.slidingWindow.allowRequest(clientKey, timestampMs, limit, windowMs),
    slidingWindowLog: limiters.slidingWindowLog.allowRequest(clientKey, timestampMs, limit, windowMs),
    tokenBucket: limiters.tokenBucket.allowRequest(clientKey, timestampMs, limit, windowMs, {
      refillRatePerSec,
    }),
  };
}

export function createV1Router({ limiters = v1Limiters } = {}) {
  const router = express.Router();
  // Each agent replay has its own virtual clock and quota. Bound retained state.
  const runs = new Map();
  function agentRun(id, tier) {
    if (typeof id !== 'string' || !/^[a-f0-9-]{36}$/i.test(id)) {
      throw new Error('Invalid agent run ID.');
    }
    const key = tier.apiKey + ':' + id;
    const now = Date.now();
    const run = runs.get(key);
    runs.delete(key);
    if (runs.size >= 256) runs.delete(runs.keys().next().value);
    const state = run && run.expires > now ? run : { limiters: createV1Limiters() };
    state.expires = now + 120000;
    runs.set(key, state);
    return state.limiters;
  }

  router.get('/tiers', (_req, res) => {
    res.json({ ok: true, tiers: Object.values(API_KEY_TIERS) });
  });

  router.post('/chat/completions', (req, res) => {
    try {
      const requestId = `req_${crypto.randomUUID().slice(0, 8)}`;
      const tierInfo = resolveApiKey(req);
      const { slug, key: algoKey } = resolveAlgorithm(
        req.headers['x-algorithm'] ?? req.body?.algorithm,
      );
      const replay = req.body?.agentRunId !== undefined;
      const config = resolveConfig(replay ? {} : req, tierInfo);
      const activeLimiters = replay ? agentRun(req.body.agentRunId, tierInfo) : limiters;

      const simHeader = req.headers['x-sim-timestamp-ms'] ?? req.body?.timestampMs;
      const parsedSim = simHeader !== undefined ? Number(simHeader) : NaN;
      const timestampMs = Number.isFinite(parsedSim) && parsedSim >= 0 ? parsedSim : Date.now();

      const parallel = evaluateParallel(activeLimiters, tierInfo.apiKey, timestampMs, config);
      const primary = parallel[algoKey];

      const resetSeconds = computeResetSeconds(
        algoKey,
        timestampMs,
        config.windowMs,
        config.limit,
        config.refillRatePerSec,
        primary,
      );
      const resetEpochSeconds = Math.ceil(timestampMs / 1000) + resetSeconds;

      res.setHeader('X-Request-Id', requestId);
      res.setHeader('X-RateLimit-Limit', String(config.limit));
      res.setHeader('X-RateLimit-Remaining', String(primary.remaining));
      res.setHeader('X-RateLimit-Reset', String(resetEpochSeconds));
      res.setHeader('X-RateLimit-Algorithm', slug);
      res.setHeader('X-RateLimit-Tier', tierInfo.tier);

      if (!primary.allowed) {
        res.setHeader('Retry-After', String(resetSeconds));
        return res.status(429).json({
          error: {
            code: 'rate_limit_exceeded',
            type: 'quota_exceeded',
            message: `Rate limit exceeded for ${tierInfo.tier} (${config.limit} req/${config.windowSeconds}s) under ${slug}.`,
            retry_after: resetSeconds,
          },
          request_id: requestId,
          timestamp_ms: timestampMs,
          tier: tierInfo.tier,
          api_key: tierInfo.apiKey,
          algorithm: slug,
          config,
          rate_limit: primary,
          parallel,
        });
      }

      const promptText =
        req.body?.messages?.[req.body.messages.length - 1]?.content ||
        req.body?.prompt ||
        'ping';
      const gpuWorker = GPU_WORKERS[Math.floor(timestampMs) % GPU_WORKERS.length];
      const latencyMs = 14 + (Math.floor(timestampMs) % 28);

      return res.status(200).json({
        id: `chatcmpl-${crypto.randomUUID().slice(0, 12)}`,
        object: 'chat.completion',
        created: Math.floor(timestampMs / 1000),
        model: req.body?.model || 'llama-3.3-70b',
        gpu_worker: gpuWorker,
        latency_ms: latencyMs,
        request_id: requestId,
        timestamp_ms: timestampMs,
        tier: tierInfo.tier,
        api_key: tierInfo.apiKey,
        algorithm: slug,
        config,
        choices: [
          {
            index: 0,
            message: {
              role: 'assistant',
              content: `[${gpuWorker}] Processed ${String(promptText).slice(0, 64)} in ${latencyMs}ms`,
            },
            finish_reason: 'stop',
          },
        ],
        usage: {
          prompt_tokens: 18,
          completion_tokens: 24,
          total_tokens: 42,
        },
        rate_limit: primary,
        parallel,
      });
    } catch (err) {
      return res.status(err.statusCode || 400).json({
        error: {
          code: err.statusCode === 401 ? 'invalid_api_key' : 'invalid_request',
          message: err.message,
        },
      });
    }
  });

  router.post('/simulate', (req, res) => {
    try {
      const body = req.body ?? {};
      const tierInfo = resolveApiKey(req);
      const config = resolveConfig(req, tierInfo);
      const mode = body.mode || 'batch';
      const simulationLimiters = body.isolated === true ? createV1Limiters() : limiters;

      let timestamps = [];
      if (Array.isArray(body.timestamps) && body.timestamps.length > 0) {
        if (body.timestamps.length > 200 || !body.timestamps.every(Number.isSafeInteger)) {
          throw new Error('Provide at most 200 integer millisecond timestamps.');
        }
        timestamps = body.timestamps;
      } else if (mode === 'boundary-seam') {
        if (config.limit > 100 || config.windowMs < 1000) {
          throw new Error('Boundary runs require a limit up to 100 and a window of at least one second.');
        }
        if (body.resetBefore !== false) {
          for (const l of Object.values(simulationLimiters)) l.reset(tierInfo.apiKey);
        }
        const baseNow = Number.isFinite(Number(body.startTimestampMs))
          ? Number(body.startTimestampMs)
          : Date.now();
        const seam = Math.ceil((baseNow + 400) / config.windowMs) * config.windowMs;
        const n = config.limit;
        const preSpacing = Math.max(1, Math.floor(350 / Math.max(1, n)));
        const postSpacing = Math.max(1, Math.floor(350 / Math.max(1, n)));
        for (let i = 0; i < n; i++) {
          timestamps.push(seam - 400 + i * preSpacing);
        }
        for (let i = 0; i < n; i++) {
          timestamps.push(seam + 20 + i * postSpacing);
        }
      } else {
        const count = Number(body.count ?? 1);
        if (!Number.isInteger(count) || count < 1 || count > 200) {
          throw new Error('count must be an integer between 1 and 200.');
        }
        const start = Number.isFinite(Number(body.startTimestampMs))
          ? Number(body.startTimestampMs)
          : Date.now();
        for (let i = 0; i < count; i++) {
          timestamps.push(start + i);
        }
      }

      const requests = [];
      const allowedTs = {
        fixedWindow: [],
        slidingWindow: [],
        slidingWindowLog: [],
        tokenBucket: [],
      };

      for (let i = 0; i < timestamps.length; i++) {
        const ts = timestamps[i];
        const parallel = evaluateParallel(simulationLimiters, tierInfo.apiKey, ts, config);
        for (const algo of Object.keys(allowedTs)) {
          if (parallel[algo].allowed) allowedTs[algo].push(ts);
        }
        requests.push({
          index: i + 1,
          timestampMs: ts,
          parallel,
        });
      }

      const summary = Object.fromEntries(
        Object.entries(allowedTs).map(([algo, tsList]) => {
          const { peakCount } = computePeakRollingWindow(tsList, config.windowMs);
          const leakPercent = Number(
            ((Math.max(0, peakCount - config.limit) / config.limit) * 100).toFixed(1),
          );
          return [
            algo,
            {
              allowed: tsList.length,
              blocked: timestamps.length - tsList.length,
              peakInWindow: peakCount,
              leakPercent,
            },
          ];
        }),
      );

      const latest = requests[requests.length - 1] ?? null;

      return res.json({
        ok: true,
        api_key: tierInfo.apiKey,
        tier: tierInfo.tier,
        mode,
        config,
        summary,
        latest,
        requests,
      });
    } catch (err) {
      return res.status(err.statusCode || 400).json({
        error: { code: 'simulation_error', message: err.message },
      });
    }
  });

  router.post('/reset', (req, res) => {
    const rawKey = (req.body?.apiKey ?? req.headers['x-api-key'] ?? '').toString().trim();
    if (rawKey) {
      for (const l of Object.values(limiters)) l.reset(rawKey);
      return res.json({ ok: true, scope: 'single-key', apiKey: rawKey });
    }
    for (const l of Object.values(limiters)) l.reset();
    return res.json({ ok: true, scope: 'all-keys' });
  });

  router.get('/benchmarks', async (_req, res, next) => {
    try {
      const suite = await runFullBenchmarkSuite();
      res.json({ ok: true, ...suite });
    } catch (err) {
      next(err);
    }
  });

  router.post('/benchmarks', async (_req, res, next) => {
    try {
      const suite = await runFullBenchmarkSuite();
      res.json({ ok: true, ...suite });
    } catch (err) {
      next(err);
    }
  });

  return router;
}
