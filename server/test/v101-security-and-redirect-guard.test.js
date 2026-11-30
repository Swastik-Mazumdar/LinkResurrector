import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';

import { config } from '../src/config.js';
import { createApiServer } from '../src/api/routes.js';
import { createJobStore } from '../src/jobs/jobStore.js';
import { createSearchProvider } from '../src/providers/search.js';
import { createCandidateVerifier } from '../src/core/candidateVerifier.js';
import { createHealthChecker } from '../src/core/healthChecker.js';

test('SECURITY PENTEST [DAEMON-HOST-GUARD]: daemon blocks DNS rebinding Host header', async () => {
  const logger = { info() {}, warn() {}, error() {}, debug() {} };
  const jobStore = createJobStore({ config, logger });
  const search = createSearchProvider({ fetcher: async () => ({ status: 200, body: '{}' }), config });
  const server = createApiServer({
    jobStore,
    jobRunner: async (_j, { finishSuccess }) => finishSuccess({ ok: true }),
    verifyUrl: async () => ({}),
    search,
    config,
    logger,
  });

  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  try {
    const rebindRes = await new Promise((resolve) => {
      const req = http.request({
        host: '127.0.0.1',
        port: server.address().port,
        path: '/api/health',
        method: 'GET',
        headers: { Host: 'evil-rebind.example:8787' },
      }, (res) => resolve(res.statusCode));
      req.end();
    });
    assert.equal(rebindRes, 403);
  } finally {
    server.close();
  }
});

test('UNIVERSAL REDIRECT GUARD: rejects opaque ad/auction/tracker redirect targets and empty-title landers', async () => {
  const verify = createCandidateVerifier({
    checkUrl: async (url) => ({
      url,
      reachable: true,
      httpStatus: 200,
      reason: 'LIVE_OK',
      suspect: null,
      restricted: false,
      contentType: 'text/html',
      identity: { title: 'Auction Lander', description: '', canonical: url },
    }),
    logger: { debug() {} },
  });
  const opaque = await verify(
    { url: 'https://random-auction.example/4/bfa27025f9001b5481138b27af10b799', source: 'verified_redirect' },
    { originalUrl: 'https://dead-site.example/' }
  );
  assert.equal(opaque.contradicted, true);
  assert.match(opaque.contradictionReason, /ad, tracker, or opaque redirect/i);

  const verifyBlank = createCandidateVerifier({
    checkUrl: async (url) => ({
      url,
      reachable: true,
      httpStatus: 200,
      reason: 'LIVE_OK',
      suspect: null,
      restricted: false,
      contentType: 'text/html',
      identity: { title: '', description: '', canonical: null },
    }),
    logger: { debug() {} },
  });
  const blank = await verifyBlank(
    { url: 'https://blank-lander.example/', source: 'verified_redirect' },
    { originalUrl: 'https://dead-site.example/' }
  );
  assert.equal(blank.contradicted, true);
  assert.match(blank.contradictionReason, /no webpage title/i);

  const checkUrl = createHealthChecker({
    fetcher: async (u) => ({
      status: 200,
      headers: { 'content-type': 'text/html' },
      body: '<!doctype html><html><head><title>Redirecting...</title></head><body><div id="loading"></div></body></html>',
      finalUrl: u,
      chain: [{ url: u, status: 200 }],
      elapsedMs: 12,
    }),
    config,
    logger: { debug() {}, warn() {}, error() {} },
  });
  const shell = await checkUrl('https://redirect-shell.example/');
  assert.equal(shell.suspect, 'redirect_shell');
});
