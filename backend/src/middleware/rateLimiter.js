import crypto from 'node:crypto';
import { FixedWindowLimiter } from '../algorithms/fixedWindow.js';
import { SlidingWindowLimiter } from '../algorithms/slidingWindow.js';
import { TokenBucketLimiter } from '../algorithms/tokenBucket.js';
import { verifyJwt } from '../auth/jwt.js';
import { policyStore } from '../policies/policyStore.js';

export const EXPOSED_RATE_LIMIT_HEADERS = [
  'X-Request-Id',
  'X-RateLimit-Limit',
  'X-RateLimit-Remaining',
  'X-RateLimit-Reset',
  'X-RateLimit-Reset-After',
  'X-RateLimit-Policy',
  'X-RateLimit-Algorithm',
  'X-RateLimit-Tier',
  'X-RateLimit-Client',
  'RateLimit-Limit',
  'RateLimit-Remaining',
  'RateLimit-Reset',
  'Retry-After',
];

export function createGatewayLimiters() {
  return {
    fixedWindow: new FixedWindowLimiter(),
    slidingWindow: new SlidingWindowLimiter(),
    tokenBucket: new TokenBucketLimiter(),
  };
}

export const gatewayLimiters = createGatewayLimiters();

export function resetGatewayLimiters({ clientId, endpoint } = {}, limiters = gatewayLimiters) {
  const all = Object.values(limiters);
  if (!clientId && !endpoint) {
    for (const limiter of all) limiter.reset();
    return { scope: 'all' };
  }

  for (const limiter of all) {
    for (const key of Array.from(limiter.clients.keys())) {
      const [keyClient, ...rest] = key.split(':');
      const keyEndpoint = rest.join(':');
      const clientMatches = !clientId || keyClient === clientId;
      const endpointMatches = !endpoint || keyEndpoint === endpoint;
      if (clientMatches && endpointMatches) {
        limiter.clients.delete(key);
      }
    }
  }

  return { scope: 'filtered', clientId: clientId ?? null, endpoint: endpoint ?? null };
}

function computeResetTiming(algorithm, timestampMs, windowMs, limit, result) {
  if (algorithm === 'tokenBucket') {
    const tokens = result.details?.tokens ?? 0;
    const refillRatePerMs = limit / windowMs;
    const neededTokens = result.allowed ? Math.max(0, limit - tokens) : Math.max(0.001, 1 - tokens);
    const resetAfterMs = Math.ceil(neededTokens / refillRatePerMs);
    const resetAfterSec = Math.max(1, Math.ceil(resetAfterMs / 1000));
    return {
      resetAfterSec,
      resetEpochSec: Math.ceil((timestampMs + resetAfterMs) / 1000),
    };
  }

  const windowEndMs = (Math.floor(timestampMs / windowMs) + 1) * windowMs;
  const resetAfterMs = Math.max(0, windowEndMs - timestampMs);
  return {
    resetAfterSec: Math.max(1, Math.ceil(resetAfterMs / 1000)),
    resetEpochSec: Math.ceil(windowEndMs / 1000),
  };
}

function formatFormulaSummary(algorithm, result, limit) {
  const d = result.details || {};
  if (algorithm === 'fixedWindow') {
    return `windowKey=${d.windowKey}, count=${d.count}/${limit}`;
  }
  if (algorithm === 'slidingWindow') {
    return `prev(${d.prevCount}) × weight(${d.weight}) + curr(${d.currCount}) = ${d.effectiveCount}/${limit}`;
  }
  return `tokens=${d.tokens}/${d.capacity} (refill ${d.refillRatePerSec}/sec)`;
}

function buildUpgradeHint(tier, endpoint, policy) {
  if (tier === 'free') {
    return `Free tier allows ${policy.limit} req/${policy.windowSeconds}s on ${endpoint}. Upgrade to Student Pro or Campus for higher burst limits.`;
  }
  if (tier === 'pro') {
    return `Pro tier allows ${policy.limit} req/${policy.windowSeconds}s on ${endpoint}. Campus Institutional plans unlock batch quotas.`;
  }
  return `Campus quota (${policy.limit} req/${policy.windowSeconds}s) temporarily saturated. Retry after window refill.`;
}

export function createRateLimiterMiddleware({
  store = policyStore,
  limiters = gatewayLimiters,
} = {}) {
  return function gatewayRateLimiter(req, res, next) {
    const requestId = crypto.randomUUID().slice(0, 8);
    res.setHeader('X-Request-Id', requestId);

    const endpoint = `${req.baseUrl || ''}${req.path || ''}`;
    if (!store.hasEndpoint(endpoint)) {
      return next();
    }

    // Step 1: JWT extraction & verification
    const authHeader = req.headers.authorization || '';
    const match = /^Bearer\s+(.+)$/i.exec(authHeader);
    const token = match?.[1] ?? '';
    const verification = verifyJwt(token);

    if (!verification.valid) {
      const trace = [
        {
          step: 1,
          key: 'jwt',
          title: 'JWT Authentication',
          status: 'block',
          summary: verification.error,
          detail: { hasAuthHeader: Boolean(authHeader), alg: 'HS256' },
        },
        {
          step: 2,
          key: 'decision',
          title: 'Gateway Rejection (401)',
          status: 'block',
          summary: 'Stopped before policy evaluation due to missing or invalid Bearer JWT.',
          detail: { httpStatus: 401 },
        },
      ];
      return res.status(401).json({
        ok: false,
        status: 401,
        error: verification.error,
        endpoint,
        requestId,
        trace,
      });
    }

    const { payload } = verification;
    const client = {
      sub: payload.sub,
      name: payload.name || payload.sub,
      tier: payload.tier,
      org: payload.org || 'Individual',
    };

    // Step 2: Policy lookup by (endpoint, tier)
    let policy;
    try {
      policy = store.getPolicy(endpoint, client.tier);
    } catch (err) {
      return res.status(403).json({
        ok: false,
        status: 403,
        error: err.message,
        endpoint,
        requestId,
      });
    }

    // Step 3: Clock & composite key resolution
    const simHeader = req.headers['x-sim-timestamp-ms'];
    const parsedSim = simHeader !== undefined ? Number(simHeader) : NaN;
    const isSimulatedClock = Number.isFinite(parsedSim) && parsedSim >= 0;
    const timestampMs = isSimulatedClock ? parsedSim : Date.now();
    const compositeKey = `${client.sub}:${endpoint}`;
    const windowKey = Math.floor(timestampMs / policy.windowMs);

    // Step 4: Evaluate primary algorithm + shadow algorithms in parallel
    const algoResults = {};
    for (const algoName of Object.keys(limiters)) {
      algoResults[algoName] = limiters[algoName].allowRequest(
        compositeKey,
        timestampMs,
        policy.limit,
        policy.windowMs,
      );
    }

    const primaryResult = algoResults[policy.algorithm];
    const { resetAfterSec, resetEpochSec } = computeResetTiming(
      policy.algorithm,
      timestampMs,
      policy.windowMs,
      policy.limit,
      primaryResult,
    );

    // Step 5: Shadow divergence detection
    const fixedAllowed = algoResults.fixedWindow.allowed;
    const slidingAllowed = algoResults.slidingWindow.allowed;
    const tokenAllowed = algoResults.tokenBucket.allowed;
    const diverged =
      fixedAllowed !== primaryResult.allowed ||
      slidingAllowed !== primaryResult.allowed ||
      tokenAllowed !== primaryResult.allowed;

    let divergenceSummary = null;
    if (fixedAllowed && !primaryResult.allowed) {
      divergenceSummary = `Shadow Alert: Fixed Window would have ALLOWED this request, whereas ${policy.algorithm} BLOCKED it to prevent boundary overshoot.`;
    } else if (!fixedAllowed && primaryResult.allowed) {
      divergenceSummary = `Shadow Note: ${policy.algorithm} ALLOWED this request while Fixed Window blocked it.`;
    } else if (diverged) {
      divergenceSummary = `Shadow Note: Algorithms disagreed (Fixed=${fixedAllowed ? 'ALLOW' : 'BLOCK'}, Sliding=${slidingAllowed ? 'ALLOW' : 'BLOCK'}, Token=${tokenAllowed ? 'ALLOW' : 'BLOCK'}).`;
    }

    const shadowComparison = {
      primary: policy.algorithm,
      diverged,
      divergenceSummary,
      decisions: algoResults,
    };

    // Step 6: Build & attach standard rate-limit HTTP headers
    const policyHeader = `${policy.limit};w=${policy.windowSeconds};tier="${policy.tier}";algo="${policy.algorithm}"`;
    const headers = {
      'X-Request-Id': requestId,
      'X-RateLimit-Limit': String(policy.limit),
      'X-RateLimit-Remaining': String(primaryResult.remaining),
      'X-RateLimit-Reset': String(resetEpochSec),
      'X-RateLimit-Reset-After': String(resetAfterSec),
      'X-RateLimit-Policy': policyHeader,
      'X-RateLimit-Algorithm': policy.algorithm,
      'X-RateLimit-Tier': policy.tier,
      'X-RateLimit-Client': client.sub,
      'RateLimit-Limit': String(policy.limit),
      'RateLimit-Remaining': String(primaryResult.remaining),
      'RateLimit-Reset': String(resetAfterSec),
      ...(primaryResult.allowed ? {} : { 'Retry-After': String(resetAfterSec) }),
    };

    for (const [k, v] of Object.entries(headers)) {
      res.setHeader(k, v);
    }

    const httpStatus = primaryResult.allowed ? 200 : 429;
    const trace = [
      {
        step: 1,
        key: 'jwt',
        title: 'JWT Authentication',
        status: 'pass',
        summary: `Verified HS256 JWT for ${client.name} (${client.tier.toUpperCase()} tier).`,
        detail: client,
      },
      {
        step: 2,
        key: 'policy',
        title: 'Endpoint Policy Lookup',
        status: 'pass',
        summary: `Matched ${endpoint} [${client.tier}] -> ${policy.limit} req / ${policy.windowSeconds}s (${policy.algorithm}).`,
        detail: policy,
      },
      {
        step: 3,
        key: 'clock',
        title: 'Key & Window Resolution',
        status: 'pass',
        summary: `Key "${compositeKey}" @ ${isSimulatedClock ? 'simulated' : 'live'} clock ${timestampMs}ms (window #${windowKey}).`,
        detail: { compositeKey, timestampMs, windowKey, clockMode: isSimulatedClock ? 'simulated' : 'live' },
      },
      {
        step: 4,
        key: 'algorithm',
        title: `O(1) ${policy.algorithm} Evaluation`,
        status: primaryResult.allowed ? 'pass' : 'block',
        summary: `${primaryResult.allowed ? 'ALLOW' : 'BLOCK'} — ${formatFormulaSummary(policy.algorithm, primaryResult, policy.limit)}.`,
        detail: primaryResult,
      },
      {
        step: 5,
        key: 'shadow',
        title: 'Shadow Algorithm Comparison',
        status: diverged ? 'warn' : 'pass',
        summary: divergenceSummary || 'All three O(1) algorithms agreed on this request.',
        detail: {
          fixedWindow: fixedAllowed,
          slidingWindow: slidingAllowed,
          tokenBucket: tokenAllowed,
          diverged,
        },
      },
      {
        step: 6,
        key: 'response',
        title: `HTTP ${httpStatus} & Rate-Limit Headers`,
        status: primaryResult.allowed ? 'pass' : 'block',
        summary: primaryResult.allowed
          ? `Forwarded to AI handler with X-RateLimit-Remaining: ${primaryResult.remaining}.`
          : `Throttled with 429 Too Many Requests and Retry-After: ${resetAfterSec}s.`,
        detail: { httpStatus, headers },
      },
    ];

    if (!primaryResult.allowed) {
      return res.status(429).json({
        ok: false,
        status: 429,
        error: 'Rate limit exceeded',
        requestId,
        endpoint,
        client,
        policy,
        retryAfterSeconds: resetAfterSec,
        upgradeHint: buildUpgradeHint(client.tier, endpoint, policy),
        rateLimit: primaryResult,
        shadowComparison,
        headers,
        trace,
      });
    }

    req.rateLimitContext = {
      requestId,
      endpoint,
      client,
      policy,
      decision: primaryResult,
      shadowComparison,
      headers,
      trace,
    };

    return next();
  };
}
