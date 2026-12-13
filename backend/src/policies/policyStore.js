export const TIERS = ['free', 'pro', 'campus'];
export const ALGORITHMS = ['fixedWindow', 'slidingWindow', 'tokenBucket'];

const DEFAULT_ENDPOINTS = {
  '/v1/ai/interview-hint': {
    endpoint: '/v1/ai/interview-hint',
    label: 'Interview Hint',
    cost: 'Low (Fast LLM)',
    description: 'Quick DSA / system-design nudge during practice.',
    algorithm: 'tokenBucket',
    windowSeconds: 10,
    limits: {
      free: 5,
      pro: 15,
      campus: 40,
    },
  },
  '/v1/ai/mock-interview': {
    endpoint: '/v1/ai/mock-interview',
    label: 'Mock Interview',
    cost: 'Medium (Multi-Turn Eval)',
    description: 'Conversational interviewer follow-up and rubric scoring.',
    algorithm: 'slidingWindow',
    windowSeconds: 10,
    limits: {
      free: 3,
      pro: 8,
      campus: 25,
    },
  },
  '/v1/ai/resume-review': {
    endpoint: '/v1/ai/resume-review',
    label: 'Resume Review',
    cost: 'High (Deep Document Parse)',
    description: 'Full ATS bullet critique and impact rewrite.',
    algorithm: 'slidingWindow',
    windowSeconds: 10,
    limits: {
      free: 1,
      pro: 4,
      campus: 12,
    },
  },
};

function cloneDefaults() {
  return structuredClone(DEFAULT_ENDPOINTS);
}

export class PolicyStore {
  constructor() {
    this.endpoints = cloneDefaults();
  }

  hasEndpoint(endpoint) {
    return Object.prototype.hasOwnProperty.call(this.endpoints, endpoint);
  }

  getPolicy(endpoint, tier) {
    const entry = this.endpoints[endpoint];
    if (!entry) {
      throw new Error(`Unknown policy endpoint "${endpoint}".`);
    }
    if (!TIERS.includes(tier)) {
      throw new Error(`Unknown tier "${tier}". Expected one of: ${TIERS.join(', ')}.`);
    }

    const limit = entry.limits[tier];
    const windowMs = Math.round(entry.windowSeconds * 1000);

    return {
      endpoint: entry.endpoint,
      label: entry.label,
      cost: entry.cost,
      tier,
      limit,
      windowSeconds: entry.windowSeconds,
      windowMs,
      algorithm: entry.algorithm,
    };
  }

  getAllPolicies() {
    return {
      tiers: [...TIERS],
      algorithms: [...ALGORITHMS],
      endpoints: Object.values(this.endpoints).map((ep) => ({
        ...ep,
        limits: { ...ep.limits },
      })),
    };
  }

  updatePolicy({ endpoint, tier, limit, windowSeconds, algorithm } = {}) {
    if (!this.hasEndpoint(endpoint)) {
      throw new Error(`Unknown endpoint "${endpoint}".`);
    }

    const entry = this.endpoints[endpoint];

    if (algorithm !== undefined) {
      if (!ALGORITHMS.includes(algorithm)) {
        throw new Error(`Invalid algorithm "${algorithm}". Use: ${ALGORITHMS.join(', ')}.`);
      }
      entry.algorithm = algorithm;
    }

    if (windowSeconds !== undefined) {
      const w = Number(windowSeconds);
      if (!Number.isFinite(w) || w < 1 || w > 3600) {
        throw new Error('windowSeconds must be between 1 and 3600.');
      }
      entry.windowSeconds = w;
    }

    if (limit !== undefined) {
      if (!tier || !TIERS.includes(tier)) {
        throw new Error(`When updating limit, tier must be one of: ${TIERS.join(', ')}.`);
      }
      const l = Number(limit);
      if (!Number.isInteger(l) || l < 1 || l > 100_000) {
        throw new Error('limit must be an integer between 1 and 100000.');
      }
      entry.limits[tier] = l;
    }

    return {
      ...entry,
      limits: { ...entry.limits },
    };
  }

  resetDefaults() {
    this.endpoints = cloneDefaults();
    return this.getAllPolicies();
  }
}

export const policyStore = new PolicyStore();
