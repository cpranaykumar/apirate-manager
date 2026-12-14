import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { app } from '../src/server.js';

let server;
let base;

before(async () => {
  server = app.listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
});

after(() => server.close());

async function post(path, body = {}, headers = {}) {
  const res = await fetch(`${base}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(body),
  });
  return { status: res.status, headers: res.headers, json: await res.json() };
}

describe('LLM Inference Gateway (/api/v1/*)', () => {
  it('GET /api/v1/tiers returns pre-seeded subscription tiers', async () => {
    const res = await fetch(`${base}/api/v1/tiers`);
    const json = await res.json();
    assert.equal(res.status, 200);
    assert.deepEqual(
      json.tiers.map((t) => t.apiKey),
      ['sk-free-tier', 'sk-pro-tier', 'sk-ent-tier'],
    );
  });

  it('POST /api/v1/chat/completions enforces X-API-Key, returns llama-3.3-70b, headers, and 429 on exhaust', async () => {
    await post('/api/v1/reset', {});

    for (let i = 0; i < 5; i++) {
      const r = await post(
        '/api/v1/chat/completions',
        { messages: [{ role: 'user', content: 'hello' }], timestampMs: 1000 + i },
        { 'X-API-Key': 'sk-free-tier', 'X-Algorithm': 'fixed-window' },
      );
      assert.equal(r.status, 200);
      assert.equal(r.json.model, 'llama-3.3-70b');
      assert.ok(r.json.gpu_worker);
      assert.equal(r.headers.get('x-ratelimit-limit'), '5');
      assert.equal(r.headers.get('x-ratelimit-remaining'), String(4 - i));
      assert.ok(r.headers.get('x-ratelimit-reset'));
      assert.equal(Object.keys(r.json.parallel).sort().length, 4);
    }

    const blocked = await post(
      '/api/v1/chat/completions',
      { messages: [{ role: 'user', content: 'overflow' }], timestampMs: 1010 },
      { 'X-API-Key': 'sk-free-tier', 'X-Algorithm': 'fixed-window' },
    );
    assert.equal(blocked.status, 429);
    assert.equal(blocked.json.error.code, 'rate_limit_exceeded');
    assert.ok(Number(blocked.headers.get('retry-after')) >= 1);
  });

  it('rejects unknown API key with 401', async () => {
    const res = await post('/api/v1/chat/completions', {}, { 'X-API-Key': 'sk-unknown' });
    assert.equal(res.status, 401);
  });

  it('POST /api/v1/simulate boundary-seam exposes Fixed Window 2x leak vs Sliding/Log/Token', async () => {
    const res = await post(
      '/api/v1/simulate',
      { mode: 'boundary-seam', limit: 5, windowSeconds: 10, refillRatePerSec: 0.5 },
      { 'X-API-Key': 'sk-free-tier' },
    );
    assert.equal(res.status, 200);
    assert.equal(res.json.requests.length, 10);
    assert.equal(res.json.summary.fixedWindow.peakInWindow, 10);
    assert.equal(res.json.summary.fixedWindow.leakPercent, 100);
    assert.equal(res.json.summary.slidingWindowLog.peakInWindow, 5);
    assert.equal(res.json.summary.slidingWindowLog.leakPercent, 0);
  });

  it('GET /api/v1/benchmarks returns boundary, latency (p50/p99), and 10k-key memory results', async () => {
    const res = await fetch(`${base}/api/v1/benchmarks`);
    const json = await res.json();
    assert.equal(res.status, 200);
    assert.equal(json.ok, true);
    assert.equal(json.boundary.summary.fixedWindow.excessPercent, 100);
    assert.equal(json.latency.length, 4);
    assert.ok(json.latency[0].p50Ns >= 0);
    assert.ok(json.latency[0].p99Ns >= json.latency[0].p50Ns);
    assert.equal(json.memory.length, 4);
    assert.equal(json.memory[0].clientsCount, 10000);
  });
});
