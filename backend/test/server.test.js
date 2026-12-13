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

async function request(path, body) {
  const res = await fetch(`${base}${path}`, {
    method: body === undefined ? 'GET' : 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: res.status, json: await res.json() };
}

describe('API endpoints', () => {
  it('GET /api/health', async () => {
    const { status, json } = await request('/api/health');
    assert.equal(status, 200);
    assert.equal(json.status, 'ok');
    assert.deepEqual(json.algorithms, ['fixedWindow', 'slidingWindow', 'tokenBucket']);
  });

  it('POST /api/check runs all three algorithms by default', async () => {
    await request('/api/reset', {});
    const { status, json } = await request('/api/check', { clientId: 't1', limit: 2, windowSeconds: 10 });
    assert.equal(status, 200);
    assert.equal(json.allowed, true);
    assert.deepEqual(Object.keys(json.results).sort(), ['fixedWindow', 'slidingWindow', 'tokenBucket']);
  });

  it('POST /api/check blocks over the limit and reset restores it', async () => {
    await request('/api/reset', {});
    const body = { clientId: 't2', algorithm: 'sliding', limit: 2, windowSeconds: 10 };
    assert.equal((await request('/api/check', body)).json.allowed, true);
    assert.equal((await request('/api/check', body)).json.allowed, true);
    assert.equal((await request('/api/check', body)).json.allowed, false);

    await request('/api/reset', { clientId: 't2', algorithm: 'slidingWindow' });
    assert.equal((await request('/api/check', body)).json.allowed, true);
  });

  it('POST /api/check rejects bad input with 400', async () => {
    assert.equal((await request('/api/check', { limit: 0 })).status, 400);
    assert.equal((await request('/api/check', { algorithm: 'nope' })).status, 400);
  });

  it('POST /api/benchmark reports sliding smoothing the boundary burst', async () => {
    const { status, json } = await request('/api/benchmark', { limit: 20, windowSeconds: 10, totalRequests: 60 });
    assert.equal(status, 200);
    assert.equal(json.summary.fixedWindow.allowed, 40);
    assert.equal(json.summary.slidingWindow.allowed, 21);
    assert.equal(json.summary.tokenBucket.allowed, 21);
    assert.equal(json.timeline.length, 60);
  });

  it('GET /api/benchmark/suite returns the full multi-scenario suite', async () => {
    const { status, json } = await request('/api/benchmark/suite');
    assert.equal(status, 200);
    assert.equal(json.ok, true);
    assert.ok(json.boundary);
    assert.ok(Array.isArray(json.offsetSweep));
    assert.ok(Array.isArray(json.trafficProfiles));
    assert.ok(Array.isArray(json.scaleAndMemory));
    assert.ok(json.concurrencyRace);
    assert.ok(json.pdfCases);
  });

  it('unknown route is a JSON 404', async () => {
    assert.equal((await request('/api/nope')).status, 404);
  });
});
