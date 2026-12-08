/**
 * API layer integration tests — real HTTP against createApiServer with
 * a deterministic engine underneath (no network access).
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { createApiServer } from '../src/api/routes.js';
import { createJobStore } from '../src/jobs/jobStore.js';

const config = {
  rateLimitWindowMs: 60_000,
  rateLimitMax: 20,
  maxBodyBytes: 16 * 1024,
  allowedOrigins: ['chrome-extension://delpoelopfijifinemddekmakbkaijgb'],
  maxDepth: 4,
  timeBudgetMs: 90_000,
  maxCandidatesPerGeneration: 6,
  wayback: { cdxEndpoint: 'https://web.archive.org/cdx/search/cdx' },
  jobTtlMs: 60_000,
  maxJobs: 200,
};

const search = {
  coverage: 'reduced',
  configuredProviders: [],
};

function startServer({ jobRunner, rateMax } = {}) {
  const cfg = { ...config, rateLimitMax: rateMax ?? config.rateLimitMax };
  const jobStore = createJobStore({ config: cfg, logger: { debug: () => {}, info: () => {}, warn: () => {}, error: () => {} } });
  const verifyUrl = async (url) => ({ url, reachable: true, httpStatus: 200, reason: 'LIVE_OK' });
  const server = createApiServer({
    jobStore,
    jobRunner: jobRunner ?? (async (job, { finishSuccess }) => finishSuccess({ status: 'no_successor', originalUrl: job.url })),
    verifyUrl,
    search,
    config: cfg,
    logger: { info: () => {}, warn: () => {}, error: () => {}, debug: () => {} },
  });
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve({
      server,
      baseUrl: `http://127.0.0.1:${server.address().port}`,
      jobStore,
      authToken: server.authToken,
    }));
  });
}

const post = (baseUrl, path, body, authToken) =>
  fetch(`${baseUrl}${path}`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      ...(authToken ? { authorization: `Bearer ${authToken}` } : {}),
    },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });

const authedGet = (baseUrl, path, authToken, extraHeaders = {}) =>
  fetch(`${baseUrl}${path}`, {
    headers: {
      ...(authToken ? { authorization: `Bearer ${authToken}` } : {}),
      ...extraHeaders,
    },
  });

test('GET /api/health reports engine + provider coverage honestly', async () => {
  const { server, baseUrl, authToken } = await startServer();
  try {
    const response = await authedGet(baseUrl, '/api/health', authToken);
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.equal(body.ok, true);
    assert.equal(body.providers.search.coverage, 'reduced');
    assert.equal(body.providers.search.configured, false);
    assert.ok(Array.isArray(body.providers.mentions.sources));
  } finally {
    server.close();
  }
});

test('POST /api/resurrect validates the URL and returns a jobId', async () => {
  const { server, baseUrl, jobStore, authToken } = await startServer();
  try {
    const bad = await post(baseUrl, '/api/resurrect', { url: 'not a url at all' }, authToken);
    assert.equal(bad.status, 400);
    const badBody = await bad.json();
    assert.equal(badBody.error.code, 'INVALID_URL');

    const missing = await post(baseUrl, '/api/resurrect', {}, authToken);
    assert.equal(missing.status, 400);

    const ok = await post(baseUrl, '/api/resurrect', { url: 'example.com/dead-page' }, authToken);
    assert.equal(ok.status, 202);
    const { jobId } = await ok.json();
    assert.ok(jobId);
    assert.equal(jobStore.get(jobId).url, 'https://example.com/dead-page');
  } finally {
    server.close();
  }
});

test('GET /api/resurrect/:jobId returns the completed result; unknown id is 404', async () => {
  const { server, baseUrl, authToken } = await startServer();
  try {
    const { jobId } = await (await post(baseUrl, '/api/resurrect', { url: 'https://gone.example/' }, authToken)).json();
    await new Promise((resolve) => setTimeout(resolve, 20));

    const response = await authedGet(baseUrl, `/api/resurrect/${jobId}`, authToken);
    assert.equal(response.status, 200);
    const job = await response.json();
    assert.equal(job.status, 'completed');
    assert.equal(job.result.status, 'no_successor');

    const missing = await authedGet(baseUrl, '/api/resurrect/does-not-exist', authToken);
    assert.equal(missing.status, 404);
    const missingBody = await missing.json();
    assert.equal(missingBody.error.code, 'JOB_NOT_FOUND');
  } finally {
    server.close();
  }
});

test('SSE /events streams progress and a terminal done frame', async () => {
  const { server, baseUrl, authToken } = await startServer({
    jobRunner: async (job, { progress, finishSuccess }) => {
      progress('checking_original', job.url);
      await new Promise((resolve) => setTimeout(resolve, 10));
      progress('discovering_successors', '1 candidate');
      finishSuccess({ status: 'no_successor', originalUrl: job.url });
    },
  });
  try {
    const { jobId } = await (await post(baseUrl, '/api/resurrect', { url: 'https://stream.example/' }, authToken)).json();
    const response = await authedGet(baseUrl, `/api/resurrect/${jobId}/events`, authToken);
    assert.equal(response.headers.get('content-type'), 'text/event-stream');

    const text = await response.text();
    const frames = text
      .split('\n\n')
      .filter((frame) => frame.startsWith('data: '))
      .map((frame) => JSON.parse(frame.slice(6)));

    assert.ok(frames.some((frame) => frame.type === 'progress' && frame.phase === 'checking_original'));
    assert.ok(frames.some((frame) => frame.type === 'progress' && frame.phase === 'discovering_successors'));
    const done = frames.at(-1);
    assert.equal(done.type, 'done');
    assert.equal(done.result.status, 'no_successor');
  } finally {
    server.close();
  }
});

test('POST /api/verify returns independent verification', async () => {
  const { server, baseUrl, authToken } = await startServer();
  try {
    const response = await post(baseUrl, '/api/verify', { url: 'https://candidate.example/' }, authToken);
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.equal(body.url, 'https://candidate.example/');
    assert.equal(body.reachable, true);
    assert.equal(body.httpStatus, 200);

    const bad = await post(baseUrl, '/api/verify', { url: '::::' }, authToken);
    assert.equal(bad.status, 400);
  } finally {
    server.close();
  }
});

test('malformed JSON and oversized bodies are rejected cleanly', async () => {
  const { server, baseUrl, authToken } = await startServer();
  try {
    const badJson = await post(baseUrl, '/api/resurrect', '{not json', authToken);
    assert.equal(badJson.status, 400);

    const huge = await post(baseUrl, '/api/resurrect', JSON.stringify({ url: 'https://x.example/'.padEnd(20_000, 'x') }), authToken);
    assert.equal(huge.status, 413);
  } finally {
    server.close();
  }
});

test('per-IP rate limiting rejects bursts with RATE_LIMITED', async () => {
  const { server, baseUrl, authToken } = await startServer({ rateMax: 3 });
  try {
    let last;
    for (let i = 0; i < 6; i++) {
      last = await post(baseUrl, '/api/resurrect', { url: `https://burst-${i}.example/` }, authToken);
    }
    assert.equal(last.status, 429);
    assert.ok(last.headers.get('retry-after'));
    const body = await last.json();
    assert.equal(body.error.code, 'RATE_LIMITED');
  } finally {
    server.close();
  }
});

test('CORS preflight reflects only a valid extension origin', async () => {
  const { server, baseUrl } = await startServer();
  try {
    const pinnedOrigin = config.allowedOrigins[0];
    const response = await fetch(`${baseUrl}/api/resurrect`, { method: 'OPTIONS', headers: { origin: pinnedOrigin } });
    assert.equal(response.status, 204);
    assert.equal(response.headers.get('access-control-allow-origin'), pinnedOrigin);
    assert.match(response.headers.get('access-control-allow-methods'), /POST/);
    assert.match(response.headers.get('access-control-allow-headers'), /authorization/i);
    const unpinnedExt = await fetch(`${baseUrl}/api/resurrect`, { method: 'OPTIONS', headers: { origin: `chrome-extension://${'a'.repeat(32)}` } });
    assert.equal(unpinnedExt.status, 403);
    assert.equal(unpinnedExt.headers.get('access-control-allow-origin'), null);
    const denied = await fetch(`${baseUrl}/api/resurrect`, { method: 'OPTIONS', headers: { origin: 'https://attacker.example' } });
    assert.equal(denied.status, 403);
    assert.equal(denied.headers.get('access-control-allow-origin'), null);
  } finally {
    server.close();
  }
});

test('configured origins must match exactly', async () => {
  const cfg = { ...config, allowedOrigins: ['https://trusted.example'] };
  const jobStore = createJobStore({ config: cfg, logger: { debug() {}, info() {}, warn() {}, error() {} } });
  const server = createApiServer({
    jobStore,
    jobRunner: async (job, { finishSuccess }) => finishSuccess({ originalUrl: job.url }),
    verifyUrl: async () => ({}), search, config: cfg,
    logger: { info() {}, warn() {}, error() {}, debug() {} },
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;
  try {
    const accepted = await authedGet(baseUrl, '/api/health', server.authToken, { origin: 'https://trusted.example' });
    assert.equal(accepted.status, 200);
    assert.equal(accepted.headers.get('access-control-allow-origin'), 'https://trusted.example');
    const denied = await authedGet(baseUrl, '/api/health', server.authToken, { origin: 'https://trusted.example.attacker.example' });
    assert.equal(denied.status, 403);
  } finally {
    server.close();
  }
});

test('unauthenticated or invalid-bearer /api/* requests are rejected with 401', async () => {
  const { server, baseUrl } = await startServer();
  try {
    const unauthHealth = await fetch(`${baseUrl}/api/health`);
    assert.equal(unauthHealth.status, 401);
    assert.match(unauthHealth.headers.get('www-authenticate') || '', /^Bearer/i);

    const unauthPost = await post(baseUrl, '/api/resurrect', { url: 'https://example.com' });
    assert.equal(unauthPost.status, 401);

    const wrongToken = await post(baseUrl, '/api/verify', { url: 'https://example.com' }, 'wrong-token');
    assert.equal(wrongToken.status, 401);
  } finally {
    server.close();
  }
});

test('SSE subscriber cap rejects >10 concurrent listeners per job with 429', async () => {
  let releaseJob;
  const { server, baseUrl, authToken } = await startServer({
    jobRunner: () => new Promise((resolve) => { releaseJob = resolve; }),
  });
  const controllers = [];
  try {
    const { jobId } = await (await post(baseUrl, '/api/resurrect', { url: 'https://sse-cap.example/' }, authToken)).json();
    for (let i = 0; i < 10; i++) {
      const c = new AbortController();
      controllers.push(c);
      const res = await fetch(`${baseUrl}/api/resurrect/${jobId}/events`, {
        headers: { authorization: `Bearer ${authToken}` },
        signal: c.signal,
      });
      assert.equal(res.status, 200);
    }
    const eleventh = await fetch(`${baseUrl}/api/resurrect/${jobId}/events`, {
      headers: { authorization: `Bearer ${authToken}` },
    });
    assert.equal(eleventh.status, 429);
    assert.ok(eleventh.headers.get('retry-after'));
  } finally {
    for (const c of controllers) c.abort();
    releaseJob?.();
    server.close();
  }
});
