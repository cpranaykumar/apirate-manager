import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { signJwt, verifyJwt } from '../src/auth/jwt.js';
import { PolicyStore } from '../src/policies/policyStore.js';
import { app } from '../src/server.js';

describe('JWT authentication (signJwt & verifyJwt)', () => {
  it('performs a valid round-trip verification for sub, tier, and org', () => {
    const token = signJwt({
      sub: 'stu_test',
      tier: 'pro',
      org: 'Pro Interview Plan',
    });

    const result = verifyJwt(token);
    assert.equal(result.valid, true);
    assert.equal(result.header.alg, 'HS256');
    assert.equal(result.header.typ, 'JWT');
    assert.equal(result.payload.sub, 'stu_test');
    assert.equal(result.payload.tier, 'pro');
    assert.equal(result.payload.org, 'Pro Interview Plan');
    assert.equal(result.payload.iss, 'apirate-preppulse-gateway');
  });

  it('rejects a token with a tampered signature', () => {
    const token = signJwt({ sub: 'stu_test', tier: 'free', org: 'Self-Paced Learner' });
    const [header, payload, sig] = token.split('.');
    const flippedLastChar = sig.endsWith('A') ? 'B' : 'A';
    const tampered = `${header}.${payload}.${sig.slice(0, -1)}${flippedLastChar}`;

    const result = verifyJwt(tampered);
    assert.equal(result.valid, false);
    assert.match(result.error, /signature/i);
  });

  it('rejects an expired token using the nowSeconds option', () => {
    const token = signJwt(
      { sub: 'stu_exp', tier: 'free', org: 'Self-Paced Learner' },
      { expiresInSeconds: 60 },
    );
    const decoded = verifyJwt(token);
    assert.equal(decoded.valid, true);

    const expiredAtBoundary = verifyJwt(token, { nowSeconds: decoded.payload.exp });
    assert.equal(expiredAtBoundary.valid, false);
    assert.match(expiredAtBoundary.error, /expired/i);

    const expiredLater = verifyJwt(token, { nowSeconds: decoded.payload.exp + 120 });
    assert.equal(expiredLater.valid, false);
    assert.match(expiredLater.error, /expired/i);
  });

  it('rejects malformed tokens', () => {
    assert.equal(verifyJwt('').valid, false);
    assert.equal(verifyJwt(null).valid, false);
    assert.equal(verifyJwt('only.two').valid, false);
    assert.equal(verifyJwt('not-valid-json.also-bad.sig').valid, false);

    const algNoneHeader = Buffer.from(JSON.stringify({ alg: 'none', typ: 'JWT' })).toString('base64url');
    const validPayload = Buffer.from(JSON.stringify({ sub: 'stu_1', tier: 'free' })).toString('base64url');
    const unsupported = verifyJwt(`${algNoneHeader}.${validPayload}.sig`);
    assert.equal(unsupported.valid, false);
    assert.match(unsupported.error, /algorithm/i);
  });
});

describe('PolicyStore', () => {
  it('returns expected 10s defaults for free, pro, and campus across all AI endpoints', () => {
    const store = new PolicyStore();
    const expected = {
      '/v1/ai/interview-hint': {
        algorithm: 'tokenBucket',
        limits: { free: 5, pro: 15, campus: 40 },
      },
      '/v1/ai/mock-interview': {
        algorithm: 'slidingWindow',
        limits: { free: 3, pro: 8, campus: 25 },
      },
      '/v1/ai/resume-review': {
        algorithm: 'slidingWindow',
        limits: { free: 1, pro: 4, campus: 12 },
      },
    };

    for (const [endpoint, cfg] of Object.entries(expected)) {
      for (const [tier, limit] of Object.entries(cfg.limits)) {
        const policy = store.getPolicy(endpoint, tier);
        assert.equal(policy.endpoint, endpoint);
        assert.equal(policy.tier, tier);
        assert.equal(policy.algorithm, cfg.algorithm);
        assert.equal(policy.windowSeconds, 10);
        assert.equal(policy.windowMs, 10_000);
        assert.equal(policy.limit, limit);
      }
    }
  });

  it('updatePolicy updates limit, windowSeconds, and algorithm and rejects invalid inputs', () => {
    const store = new PolicyStore();
    const updated = store.updatePolicy({
      endpoint: '/v1/ai/resume-review',
      tier: 'free',
      limit: 6,
      windowSeconds: 30,
      algorithm: 'tokenBucket',
    });

    assert.equal(updated.algorithm, 'tokenBucket');
    assert.equal(updated.windowSeconds, 30);
    assert.equal(updated.limits.free, 6);

    const policy = store.getPolicy('/v1/ai/resume-review', 'free');
    assert.equal(policy.limit, 6);
    assert.equal(policy.windowSeconds, 30);
    assert.equal(policy.windowMs, 30_000);
    assert.equal(policy.algorithm, 'tokenBucket');

    assert.throws(() => store.updatePolicy({ endpoint: '/v1/ai/unknown' }), /Unknown endpoint/);
    assert.throws(
      () => store.updatePolicy({ endpoint: '/v1/ai/resume-review', algorithm: 'leakyBucket' }),
      /Invalid algorithm/,
    );
    assert.throws(
      () => store.updatePolicy({ endpoint: '/v1/ai/resume-review', windowSeconds: 0 }),
      /windowSeconds/,
    );
    assert.throws(
      () => store.updatePolicy({ endpoint: '/v1/ai/resume-review', windowSeconds: 3601 }),
      /windowSeconds/,
    );
    assert.throws(
      () => store.updatePolicy({ endpoint: '/v1/ai/resume-review', limit: 5 }),
      /tier/,
    );
    assert.throws(
      () => store.updatePolicy({ endpoint: '/v1/ai/resume-review', tier: 'free', limit: 0 }),
      /limit/,
    );
    assert.throws(
      () => store.updatePolicy({ endpoint: '/v1/ai/resume-review', tier: 'free', limit: 2.5 }),
      /limit/,
    );
  });

  it('resetDefaults restores all default limits, windows, and algorithms', () => {
    const store = new PolicyStore();
    store.updatePolicy({
      endpoint: '/v1/ai/mock-interview',
      tier: 'pro',
      limit: 99,
      windowSeconds: 60,
      algorithm: 'fixedWindow',
    });

    store.resetDefaults();

    const restored = store.getPolicy('/v1/ai/mock-interview', 'pro');
    assert.equal(restored.limit, 8);
    assert.equal(restored.windowSeconds, 10);
    assert.equal(restored.windowMs, 10_000);
    assert.equal(restored.algorithm, 'slidingWindow');
  });
});

describe('PrepPulse AI Gateway v1 HTTP integration', () => {
  let server;
  let base;

  before(async () => {
    server = app.listen(0);
    await new Promise((resolve) => server.once('listening', resolve));
    base = `http://127.0.0.1:${server.address().port}`;
  });

  after(async () => {
    await apiRequest('/v1/admin/policies/reset', { method: 'POST', body: {} });
    await apiRequest('/v1/admin/reset', { method: 'POST', body: {} });
    server.close();
  });

  beforeEach(async () => {
    await apiRequest('/v1/admin/policies/reset', { method: 'POST', body: {} });
    await apiRequest('/v1/admin/reset', { method: 'POST', body: {} });
  });

  async function apiRequest(path, { method = 'GET', body, headers = {} } = {}) {
    const res = await fetch(`${base}${path}`, {
      method,
      headers: {
        'Content-Type': 'application/json',
        ...headers,
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return {
      status: res.status,
      headers: res.headers,
      json: await res.json(),
    };
  }

  async function getPersonasById() {
    const { status, json } = await apiRequest('/v1/auth/personas');
    assert.equal(status, 200);
    return Object.fromEntries(json.personas.map((p) => [p.id, p]));
  }

  it('GET /v1/auth/personas returns 3 personas with valid JWTs', async () => {
    const { status, json } = await apiRequest('/v1/auth/personas');
    assert.equal(status, 200);
    assert.equal(json.ok, true);
    assert.equal(json.personas.length, 3);

    const ids = json.personas.map((p) => p.id).sort();
    assert.deepEqual(ids, ['campus-lab', 'student-free', 'student-pro']);

    for (const persona of json.personas) {
      const verified = verifyJwt(persona.token);
      assert.equal(verified.valid, true);
      assert.equal(verified.payload.sub, persona.sub);
      assert.equal(verified.payload.tier, persona.tier);
      assert.equal(verified.payload.org, persona.org);
    }
  });

  it('POST /v1/ai/resume-review without Authorization returns 401 with 2-step trace', async () => {
    const { status, json } = await apiRequest('/v1/ai/resume-review', {
      method: 'POST',
      body: { prompt: 'Review my backend resume.' },
    });

    assert.equal(status, 401);
    assert.equal(json.ok, false);
    assert.equal(json.status, 401);
    assert.ok(Array.isArray(json.trace));
    assert.equal(json.trace.length, 2);
    assert.equal(json.trace[0].key, 'jwt');
    assert.equal(json.trace[0].status, 'block');
    assert.equal(json.trace[1].key, 'decision');
    assert.equal(json.trace[1].status, 'block');
  });

  it('allows 1st student-free request on /v1/ai/resume-review with rate-limit headers, trace, and aiResponse, then blocks 2nd with 429', async () => {
    const personas = await getPersonasById();
    const authHeaders = {
      Authorization: `Bearer ${personas['student-free'].token}`,
      'X-Sim-Timestamp-Ms': '1000',
    };

    const first = await apiRequest('/v1/ai/resume-review', {
      method: 'POST',
      headers: authHeaders,
      body: { prompt: 'Critique my Node.js backend resume bullet.' },
    });

    assert.equal(first.status, 200);
    assert.equal(first.json.ok, true);
    assert.equal(first.headers.get('x-ratelimit-limit'), '1');
    assert.equal(first.headers.get('x-ratelimit-remaining'), '0');
    assert.equal(
      first.headers.get('x-ratelimit-policy'),
      '1;w=10;tier="free";algo="slidingWindow"',
    );
    assert.equal(first.headers.get('ratelimit-limit'), '1');
    assert.equal(first.json.trace.length, 6);
    assert.equal(first.json.aiResponse.model, 'preppulse-edu-v1');
    assert.ok(first.json.aiResponse.rewrittenBullet);

    const second = await apiRequest('/v1/ai/resume-review', {
      method: 'POST',
      headers: authHeaders,
      body: { prompt: 'Critique my Node.js backend resume bullet.' },
    });

    assert.equal(second.status, 429);
    assert.equal(second.json.ok, false);
    assert.equal(second.json.status, 429);
    assert.ok(Number(second.headers.get('retry-after')) >= 1);
    assert.match(second.json.upgradeHint, /Student Pro|Campus/i);
    assert.equal(second.json.trace.length, 6);
  });

  it('isolates quotas per endpoint so exhausting /v1/ai/resume-review still allows /v1/ai/interview-hint', async () => {
    const personas = await getPersonasById();
    const authHeaders = {
      Authorization: `Bearer ${personas['student-free'].token}`,
      'X-Sim-Timestamp-Ms': '2000',
    };

    const resumeFirst = await apiRequest('/v1/ai/resume-review', {
      method: 'POST',
      headers: authHeaders,
      body: {},
    });
    assert.equal(resumeFirst.status, 200);

    const resumeSecond = await apiRequest('/v1/ai/resume-review', {
      method: 'POST',
      headers: authHeaders,
      body: {},
    });
    assert.equal(resumeSecond.status, 429);

    const hint = await apiRequest('/v1/ai/interview-hint', {
      method: 'POST',
      headers: authHeaders,
      body: {},
    });
    assert.equal(hint.status, 200);
    assert.equal(hint.headers.get('x-ratelimit-limit'), '5');
    assert.equal(hint.headers.get('x-ratelimit-remaining'), '4');
  });

  it('grants student-pro a higher limit than student-free on the same endpoint', async () => {
    const personas = await getPersonasById();

    const freeRes = await apiRequest('/v1/ai/resume-review', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${personas['student-free'].token}`,
        'X-Sim-Timestamp-Ms': '3000',
      },
      body: {},
    });
    assert.equal(freeRes.status, 200);
    assert.equal(freeRes.headers.get('x-ratelimit-limit'), '1');

    for (let i = 0; i < 4; i++) {
      const proRes = await apiRequest('/v1/ai/resume-review', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${personas['student-pro'].token}`,
          'X-Sim-Timestamp-Ms': '3000',
        },
        body: {},
      });
      assert.equal(proRes.status, 200);
      assert.equal(proRes.headers.get('x-ratelimit-limit'), '4');
      assert.equal(proRes.headers.get('x-ratelimit-remaining'), String(3 - i));
    }

    const proFifth = await apiRequest('/v1/ai/resume-review', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${personas['student-pro'].token}`,
        'X-Sim-Timestamp-Ms': '3000',
      },
      body: {},
    });
    assert.equal(proFifth.status, 429);
  });

  it('detects shadow boundary divergence via X-Sim-Timestamp-Ms on /v1/ai/mock-interview', async () => {
    const personas = await getPersonasById();
    const token = personas['student-free'].token;

    // Exhaust window 0 (limit=3) right before the 10,000ms boundary
    for (let i = 0; i < 3; i++) {
      const res = await apiRequest('/v1/ai/mock-interview', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'X-Sim-Timestamp-Ms': '9800',
        },
        body: {},
      });
      assert.equal(res.status, 200);
    }

    // At 10050ms (weight = 0.995), slidingWindow weighted count = 3 * 0.995 = 2.985 < 3,
    // so the 4th request is allowed (tokenBucket blocks -> diverged=true),
    // and the 5th request (effectiveCount = 3.985 >= 3) is blocked (429) while
    // Fixed Window still allows it in the fresh window 1.
    const fourth = await apiRequest('/v1/ai/mock-interview', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'X-Sim-Timestamp-Ms': '10050',
      },
      body: {},
    });
    assert.equal(fourth.status, 200);
    assert.equal(fourth.json.shadowComparison.decisions.fixedWindow.allowed, true);
    assert.equal(fourth.json.shadowComparison.decisions.tokenBucket.allowed, false);
    assert.equal(fourth.json.shadowComparison.diverged, true);

    const fifth = await apiRequest('/v1/ai/mock-interview', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'X-Sim-Timestamp-Ms': '10050',
      },
      body: {},
    });
    assert.equal(fifth.status, 429);
    assert.equal(fifth.json.shadowComparison.decisions.slidingWindow.allowed, false);
    assert.equal(fifth.json.shadowComparison.decisions.fixedWindow.allowed, true);
    assert.equal(fifth.json.shadowComparison.diverged, true);
  });

  it('PUT /v1/admin/policies updates live limits/algorithm and reset endpoints restore state', async () => {
    const personas = await getPersonasById();
    const authHeaders = {
      Authorization: `Bearer ${personas['student-free'].token}`,
      'X-Sim-Timestamp-Ms': '5000',
    };

    const putRes = await apiRequest('/v1/admin/policies', {
      method: 'PUT',
      body: {
        endpoint: '/v1/ai/resume-review',
        tier: 'free',
        limit: 2,
        windowSeconds: 20,
        algorithm: 'fixedWindow',
      },
    });
    assert.equal(putRes.status, 200);
    assert.equal(putRes.json.ok, true);
    assert.equal(putRes.json.updated.limits.free, 2);
    assert.equal(putRes.json.updated.windowSeconds, 20);
    assert.equal(putRes.json.updated.algorithm, 'fixedWindow');

    const first = await apiRequest('/v1/ai/resume-review', {
      method: 'POST',
      headers: authHeaders,
      body: {},
    });
    assert.equal(first.status, 200);
    assert.equal(first.headers.get('x-ratelimit-limit'), '2');
    assert.equal(first.headers.get('x-ratelimit-remaining'), '1');
    assert.equal(first.headers.get('x-ratelimit-algorithm'), 'fixedWindow');

    const second = await apiRequest('/v1/ai/resume-review', {
      method: 'POST',
      headers: authHeaders,
      body: {},
    });
    assert.equal(second.status, 200);
    assert.equal(second.headers.get('x-ratelimit-remaining'), '0');

    const third = await apiRequest('/v1/ai/resume-review', {
      method: 'POST',
      headers: authHeaders,
      body: {},
    });
    assert.equal(third.status, 429);

    const resetPoliciesRes = await apiRequest('/v1/admin/policies/reset', {
      method: 'POST',
      body: {},
    });
    assert.equal(resetPoliciesRes.status, 200);
    assert.equal(resetPoliciesRes.json.ok, true);
    const restoredEp = resetPoliciesRes.json.endpoints.find((e) => e.endpoint === '/v1/ai/resume-review');
    assert.equal(restoredEp.limits.free, 1);
    assert.equal(restoredEp.windowSeconds, 10);
    assert.equal(restoredEp.algorithm, 'slidingWindow');

    const resetLimitersRes = await apiRequest('/v1/admin/reset', {
      method: 'POST',
      body: {},
    });
    assert.equal(resetLimitersRes.status, 200);
    assert.equal(resetLimitersRes.json.ok, true);
    assert.equal(resetLimitersRes.json.scope, 'all');

    const afterReset = await apiRequest('/v1/ai/resume-review', {
      method: 'POST',
      headers: authHeaders,
      body: {},
    });
    assert.equal(afterReset.status, 200);
    assert.equal(afterReset.headers.get('x-ratelimit-limit'), '1');
    assert.equal(afterReset.headers.get('x-ratelimit-remaining'), '0');
    assert.equal(afterReset.headers.get('x-ratelimit-algorithm'), 'slidingWindow');
  });
});
