import express from 'express';

/**
 * Student interview-prep presets across all PrepPulse AI endpoints.
 */
export const AI_PRESETS = [
  {
    id: 'hint-rate-limiter-dsa',
    endpoint: '/v1/ai/interview-hint',
    title: 'Sliding Window / Rate Limiter DSA Hint',
    prompt:
      'Give me a hint for implementing a per-user sliding window rate limiter in O(1) amortized time without storing every request timestamp.',
  },
  {
    id: 'hint-system-design-cache',
    endpoint: '/v1/ai/interview-hint',
    title: 'System Design Caching Strategy Hint',
    prompt:
      'How should I design a read-through Redis cache layer for hot interview question feeds while preventing cache stampedes?',
  },
  {
    id: 'mock-backend-api-design',
    endpoint: '/v1/ai/mock-interview',
    title: 'Backend Engineer API Design Round',
    prompt:
      'Run a mock interview question on designing a Node.js REST API with idempotency keys and per-tenant rate limiting.',
  },
  {
    id: 'mock-dsa-binary-search',
    endpoint: '/v1/ai/mock-interview',
    title: 'DSA Binary Search & Tree Follow-Up',
    prompt:
      'Ask me a follow-up question on binary search on answer space or balanced binary tree traversal trade-offs.',
  },
  {
    id: 'resume-intern-backend-ats',
    endpoint: '/v1/ai/resume-review',
    title: 'Intern Backend Bullet ATS Critique',
    prompt:
      'Review this resume bullet: "Built backend APIs in Node and Express for student dashboard and improved speed."',
  },
  {
    id: 'resume-fullstack-impact',
    endpoint: '/v1/ai/resume-review',
    title: 'Full-Stack Project Impact Review',
    prompt:
      'Critique my React and Node.js full-stack resume project summary and suggest stronger quantifiable metrics.',
  },
];

const DEFAULT_PROMPTS = Object.fromEntries(
  ['/v1/ai/interview-hint', '/v1/ai/mock-interview', '/v1/ai/resume-review'].map((ep) => [
    ep,
    AI_PRESETS.find((preset) => preset.endpoint === ep)?.prompt ?? '',
  ]),
);

function resolvePrompt(req, endpoint) {
  const raw = req.body?.prompt;
  if (typeof raw === 'string' && raw.trim().length > 0) {
    return raw.trim();
  }
  return DEFAULT_PROMPTS[endpoint];
}

function simulatedLatencyMs() {
  return 12 + Math.floor(Math.random() * 34);
}

function extractTopicSignals(prompt) {
  const lower = prompt.toLowerCase();
  return {
    rate: lower.includes('rate'),
    cache: lower.includes('cache'),
    tree: lower.includes('tree'),
    resume: lower.includes('resume'),
    react: lower.includes('react'),
    node: lower.includes('node'),
  };
}

function buildHintPayload(prompt) {
  const signals = extractTopicSignals(prompt);

  if (signals.rate) {
    return {
      title: 'Sliding Window Counter Approximation',
      hint: 'Track request counts for just the current and previous fixed windows, then weight the previous window count by the remaining overlap ratio.',
      complexityTip: 'O(1) time and O(1) space per client key—no timestamp queue or sorted set needed.',
      nextStep: 'Write out the overlap weight formula when elapsed = 30% into the active window, then test boundary rollover.',
    };
  }

  if (signals.cache) {
    return {
      title: 'Stampede-Safe Cache-Aside Pattern',
      hint: 'Combine short jittered TTLs with single-flight request coalescing (or soft-expiration background refresh) so concurrent misses share one origin fetch.',
      complexityTip: 'Reduces thundering-herd DB reads from O(N) concurrent misses to O(1) origin query per hot key.',
      nextStep: 'Specify your eviction policy (LRU vs. LFU) and how stale reads behave during Redis failover.',
    };
  }

  if (signals.tree) {
    return {
      title: 'Recursive Invariant & Subtree State',
      hint: 'Define the exact contract your helper returns from a subtree (e.g., height, validity flag, or min/max bounds) before writing base cases.',
      complexityTip: 'Single-pass DFS keeps time at O(N) and stack space at O(H), where H is tree height.',
      nextStep: 'Dry-run your base case on a null node and a skewed 3-node tree to verify boundary invariants.',
    };
  }

  if (signals.react || signals.node) {
    return {
      title: signals.react ? 'React Render & State Boundary Hint' : 'Node.js Event Loop & Backpressure Hint',
      hint: signals.react
        ? 'Lift shared state only to the lowest common ancestor and isolate high-frequency updates so sibling subtrees stay memoizable.'
        : 'Avoid synchronous CPU work on the Node.js event loop; bound concurrency on downstream I/O with queues or streams.',
      complexityTip: signals.react
        ? 'Prevents O(V) cascading re-renders across unaffected component subtrees.'
        : 'Keeps p99 event-loop lag flat under bursty concurrent requests.',
      nextStep: 'Identify the hottest data path in your prompt and trace where state or I/O contention occurs.',
    };
  }

  return {
    title: 'Problem Decomposition & Constraint Check',
    hint: 'Start from a clean brute-force invariant, pinpoint the repeated work inside the inner loop, and replace it with a monotonic pointer or hash lookup.',
    complexityTip: 'Aim to drop quadratic O(N^2) scans down to O(N) or O(N log N) within memory limits.',
    nextStep: 'State your input constraints and walk through one small edge case before coding.',
  };
}

function buildMockInterviewPayload(prompt) {
  const signals = extractTopicSignals(prompt);

  if (signals.node || signals.rate) {
    return {
      interviewerQuestion:
        'Suppose your Node.js gateway must enforce per-tenant rate limits across 4 stateless instances. How do you keep counters consistent without turning Redis into a single-point bottleneck?',
      rubricFocus: ['API contract & 429 headers', 'Atomic state updates (Lua/pipelines)', 'Fail-open vs. fail-closed trade-offs'],
      scorePreview: '4.1 / 5.0 (Strong systems framing)',
      followUpTip: 'Mention Retry-After semantics and how you would shadow-test a new algorithm before enforcing it.',
    };
  }

  if (signals.tree) {
    return {
      interviewerQuestion:
        'How would you modify your binary tree traversal if the tree no longer fits in memory and nodes must be streamed or paginated from disk?',
      rubricFocus: ['Traversal invariants', 'Memory-bounded iteration', 'Edge-case handling'],
      scorePreview: '4.0 / 5.0 (Clear algorithmic reasoning)',
      followUpTip: 'Compare iterative stack/queue traversal overhead against recursive call-stack limits.',
    };
  }

  if (signals.cache || signals.react) {
    return {
      interviewerQuestion: signals.react
        ? 'Your React dashboard polls live telemetry every second and starts dropping frames on slow laptops. How do you diagnose and fix the bottleneck?'
        : 'If your cache hit ratio suddenly drops from 94% to 61% after a release, what metrics and key patterns do you inspect first?',
      rubricFocus: ['Bottleneck isolation', 'State & caching lifecycle', 'Measurable latency targets'],
      scorePreview: '3.9 / 5.0 (Solid practical intuition)',
      followUpTip: 'Anchor your answer with concrete p95 latency numbers and rollback criteria.',
    };
  }

  return {
    interviewerQuestion:
      'Walk me through your approach step by step: what data structures are you choosing, and what input shape breaks a naive implementation?',
    rubricFocus: ['Clarifying constraints', 'Time/space trade-offs', 'Testing & edge cases'],
    scorePreview: '3.8 / 5.0 (Good baseline structure)',
    followUpTip: 'Explicitly call out worst-case complexity before jumping into implementation details.',
  };
}

function buildResumeReviewPayload(prompt) {
  const signals = extractTopicSignals(prompt);

  if (signals.node && signals.react) {
    return {
      atsScore: 84,
      strengths: [
        'Pairs modern full-stack keywords (React, Node.js) that match SWE intern screeners.',
        'Shows end-to-end ownership across frontend interactivity and backend APIs.',
      ],
      improvements: [
        'Add concrete scale and latency deltas (e.g., p95 response time, request throughput, or bundle reduction).',
        'Name the specific caching, auth, or rate-limiting mechanism implemented.',
      ],
      rewrittenBullet:
        'Engineered a React and Node.js student prep portal with token-bucket rate limiting and query caching, cutting p95 API latency by 38% across 1.2k daily requests.',
    };
  }

  if (signals.node || signals.rate || signals.cache) {
    return {
      atsScore: 81,
      strengths: [
        'Highlights backend systems fundamentals valued in infrastructure and API roles.',
        'Clear action-oriented phrasing around service reliability and performance.',
      ],
      improvements: [
        'Replace generic "improved speed" language with before/after p95 latency or error-rate metrics.',
        'Specify Express/Node middleware architecture or algorithm choices.',
      ],
      rewrittenBullet:
        'Built Node.js/Express REST endpoints protected by sliding-window rate limiting and Redis caching, reducing origin DB load by 45% under 3x burst traffic.',
    };
  }

  if (signals.react) {
    return {
      atsScore: 80,
      strengths: [
        'Includes high-signal frontend stack keyword (React) for ATS parsing.',
        'Demonstrates user-facing product delivery.',
      ],
      improvements: [
        'Quantify UI impact using Core Web Vitals, render count reduction, or user adoption.',
        'Highlight state management, accessibility, or API integration details.',
      ],
      rewrittenBullet:
        'Developed a responsive React dashboard with debounced API telemetry polling and memoized views, lowering client re-renders by 52% and lifting task completion.',
    };
  }

  return {
    atsScore: signals.resume ? 76 : 78,
    strengths: [
      'Concise scope that keeps technical contribution easy to scan.',
      'Relevant engineering domain framing for entry-level and internship ATS filters.',
    ],
    improvements: [
      'Lead with a strong engineering verb and anchor the outcome with a verifiable metric.',
      'Surface specific tools, protocols, or algorithmic techniques used.',
    ],
    rewrittenBullet:
      'Designed and shipped a modular backend service with automated tests and structured rate-limit telemetry, cutting p95 response latency from 180ms to 62ms.',
  };
}

function buildEnvelope(req, defaultEndpoint, buildPayload) {
  const promptUsed = resolvePrompt(req, defaultEndpoint);
  const ctx = req.rateLimitContext;

  return {
    ok: true,
    endpoint: ctx?.endpoint ?? defaultEndpoint,
    client: ctx?.client,
    policy: ctx?.policy,
    rateLimit: ctx?.decision,
    shadowComparison: ctx?.shadowComparison,
    headers: ctx?.headers,
    trace: ctx?.trace,
    aiResponse: {
      model: 'preppulse-edu-v1',
      promptUsed,
      latencyMs: simulatedLatencyMs(),
      ...buildPayload(promptUsed),
    },
  };
}

/**
 * Creates the Express router for PrepPulse AI student interview-prep endpoints.
 * @returns {import('express').Router}
 */
export function createAiRouter() {
  const router = express.Router();

  router.get('/presets', (_req, res) => {
    res.status(200).json({ ok: true, presets: AI_PRESETS });
  });

  router.post('/interview-hint', (req, res) => {
    res.status(200).json(buildEnvelope(req, '/v1/ai/interview-hint', buildHintPayload));
  });

  router.post('/mock-interview', (req, res) => {
    res.status(200).json(buildEnvelope(req, '/v1/ai/mock-interview', buildMockInterviewPayload));
  });

  router.post('/resume-review', (req, res) => {
    res.status(200).json(buildEnvelope(req, '/v1/ai/resume-review', buildResumeReviewPayload));
  });

  return router;
}
