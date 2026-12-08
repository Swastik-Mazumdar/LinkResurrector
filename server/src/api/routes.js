/**
 * Dependency-free HTTP API layer (Phase 13).
 *
 *   POST /api/resurrect             { url } -> { jobId }
 *   GET  /api/resurrect/:jobId      -> job snapshot (+ result when done)
 *   GET  /api/resurrect/:jobId/events -> SSE live progress
 *   POST /api/verify                { url } -> independent verification
 *   GET  /api/health                -> engine health + provider coverage
 *
 * Cross-cutting: CORS for extension origins, per-IP rate limiting,
 * strict JSON-body cap, structured error envelope { error: { code, message } }.
 */

import http from 'node:http';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { LrError, ERROR_CODES } from '../util/errors.js';
import { parseAndValidateUrl } from '../util/url.js';

export function createApiServer(deps) {
  const { jobStore, jobRunner, verifyUrl, search, mentions = null, config, logger, authToken } = deps;
  const sessionToken = typeof authToken === 'string' && authToken.length > 0
    ? authToken
    : randomBytes(32).toString('hex');

  const rateBuckets = new Map(); // ip -> { count, windowStart }

  const server = http.createServer((request, response) => {
    const ip = clientIpOf(request);
    let url;
    try {
      url = new URL(request.url ?? '/', 'http://localhost');
    } catch {
      setSecurityHeaders(response);
      return sendError(response, new LrError(ERROR_CODES.BAD_REQUEST, 'Malformed request URL.', { status: 400 }));
    }
    const path = url.pathname.replace(/\/+$/, '') || '/';

    const rawHost = request.headers.host;
    let hostHeader = '';
    if (typeof rawHost === 'string' && rawHost.trim().length > 0 && !/[\s/@\\]/.test(rawHost)) {
      try {
        hostHeader = new URL(`http://${rawHost.trim()}`).hostname.toLowerCase().replace(/^\[|\]$/g, '');
      } catch {
        hostHeader = '';
      }
    }
    if (!hostHeader || !['127.0.0.1', 'localhost', '::1'].includes(hostHeader)) {
      return sendError(response, new LrError(ERROR_CODES.SECURITY_BLOCKED, 'Host header is not allowed.', { status: 403 }));
    }

    setSecurityHeaders(response);
    const origin = request.headers.origin;
    if (origin && !isAllowedOrigin(origin, config.allowedOrigins ?? [])) {
      return sendError(response, new LrError(ERROR_CODES.SECURITY_BLOCKED, 'Request origin is not allowed.', { status: 403 }));
    }
    setCorsHeaders(response, origin);

    if (request.method === 'OPTIONS') {
      response.writeHead(204);
      response.end();
      return;
    }

    if (path.startsWith('/api/')) {
      if (!isValidBearerToken(request.headers.authorization, sessionToken)) {
        return sendError(
          response,
          new LrError(ERROR_CODES.SECURITY_BLOCKED, 'Missing or invalid bearer token.', { status: 401 }),
          { 'www-authenticate': 'Bearer realm="LinkResurrector"' }
        );
      }

      if (request.method === 'GET' && path === '/api/health') {
        return sendJson(response, 200, {
          ok: true,
          service: 'linkresurrector-engine',
          runtime: 'daemon',
          version: '1.3.0',
          uptimeSeconds: Math.round(process.uptime()),
          providers: {
            search: {
              configured: search.coverage === 'full',
              coverage: search.coverage,
              providers: search.configuredProviders,
            },
            mentions: {
              sources: mentions ?? [],
            },
            wayback: {
              endpoint: config.wayback.cdxEndpoint,
            },
          },
          limits: {
            maxDepth: config.maxDepth,
            timeBudgetMs: config.timeBudgetMs,
            maxCandidatesPerGeneration: config.maxCandidatesPerGeneration,
          },
        });
      }

      if (!checkRateLimit(ip)) {
        const retryAfterSec = String(Math.max(1, Math.ceil((config.rateLimitWindowMs ?? 60_000) / 1000)));
        return sendError(
          response,
          new LrError(ERROR_CODES.RATE_LIMITED, 'Too many requests — slow down.', { status: 429 }),
          { 'retry-after': retryAfterSec }
        );
      }

      // POST /api/resurrect
      if (request.method === 'POST' && path === '/api/resurrect') {
        return readJsonBody(request, response, (body) => {
          const rawUrl = body?.url;
          if (typeof rawUrl !== 'string') {
            return sendError(response, new LrError(ERROR_CODES.BAD_REQUEST, 'Body must be JSON: { "url": "..." }', { status: 400 }));
          }
          let normalized;
          try {
            normalized = parseAndValidateUrl(rawUrl);
          } catch (error) {
            return sendError(response, error instanceof LrError ? error : new LrError(ERROR_CODES.INVALID_URL, 'Invalid URL.', { status: 400 }));
          }
          const extra = {
            titleHint: typeof body.titleHint === 'string' ? body.titleHint.slice(0, 300) : undefined,
          };
          const job = jobStore.createJob(normalized.href, (createdJob, helpers) => jobRunner(createdJob, helpers, extra));
          logger.info('resurrect job started', { jobId: job.id, host: normalized.hostname });
          return sendJson(response, 202, { jobId: job.id, status: job.status });
        });
      }

      // GET /api/resurrect/:jobId
      const jobMatch = path.match(/^\/api\/resurrect\/([A-Za-z0-9_-]+)$/);
      if (request.method === 'GET' && jobMatch) {
        const job = jobStore.get(jobMatch[1]);
        if (!job) {
          return sendError(response, new LrError(ERROR_CODES.JOB_NOT_FOUND, 'Unknown job id.', { status: 404 }));
        }
        const snapshot = jobStore.publicJob(job);
        if (job.result) snapshot.result = job.result;
        return sendJson(response, 200, snapshot);
      }

      // GET /api/resurrect/:jobId/events (SSE)
      const eventsMatch = path.match(/^\/api\/resurrect\/([A-Za-z0-9_-]+)\/events$/);
      if (request.method === 'GET' && eventsMatch) {
        const job = jobStore.get(eventsMatch[1]);
        if (!job) {
          return sendError(response, new LrError(ERROR_CODES.JOB_NOT_FOUND, 'Unknown job id.', { status: 404 }));
        }
        if (typeof jobStore.canSubscribe === 'function' && !jobStore.canSubscribe(job.id)) {
          return sendError(
            response,
            new LrError(ERROR_CODES.RATE_LIMITED, 'Too many active SSE subscribers for this job.', { status: 429 }),
            { 'retry-after': '5' }
          );
        }
        response.writeHead(200, {
          'content-type': 'text/event-stream',
          'cache-control': 'no-cache',
          connection: 'keep-alive',
          'x-accel-buffering': 'no',
        });
        response.write(': connected\n\n');
        const unsubscribe = jobStore.subscribe(job.id, response);
        if (!unsubscribe) {
          response.end();
          return;
        }
        const keepAlive = setInterval(() => {
          try {
            response.write(': keepalive\n\n');
          } catch {
            /* cleaned up below */
          }
        }, 15000);
        request.on('close', () => {
          clearInterval(keepAlive);
          unsubscribe();
        });
        return;
      }

      // POST /api/verify
      if (request.method === 'POST' && path === '/api/verify') {
        return readJsonBody(request, response, async (body) => {
          try {
            if (typeof body?.url !== 'string') {
              throw new LrError(ERROR_CODES.BAD_REQUEST, 'Body must be JSON: { "url": "..." }', { status: 400 });
            }
            const normalized = parseAndValidateUrl(body.url);
            const verification = await verifyUrl(normalized.href);
            sendJson(response, 200, verification);
          } catch (error) {
            sendError(response, error instanceof LrError ? error : new LrError(ERROR_CODES.INTERNAL_SERVER_ERROR, 'Verification failed.'));
          }
        });
      }

      return sendError(response, new LrError(ERROR_CODES.BAD_REQUEST, `No route for ${request.method} ${path}`, { status: 404 }));
    }

    return sendError(response, new LrError(ERROR_CODES.BAD_REQUEST, 'Not found.', { status: 404 }));

    /* ---------------------------------------------------------------- */

    function setCorsHeaders(res, requestOrigin) {
      if (requestOrigin && isAllowedOrigin(requestOrigin, config.allowedOrigins ?? [])) {
        res.setHeader('access-control-allow-origin', requestOrigin);
        res.setHeader('vary', 'Origin');
      }
      res.setHeader('access-control-allow-methods', 'GET, POST, OPTIONS');
      res.setHeader('access-control-allow-headers', 'content-type, authorization');
      res.setHeader('access-control-max-age', '86400');
    }

    function checkRateLimit(ipAddress) {
      const now = Date.now();
      let bucket = rateBuckets.get(ipAddress);
      if (!bucket || now - bucket.windowStart > config.rateLimitWindowMs) {
        bucket = { count: 0, windowStart: now };
        rateBuckets.set(ipAddress, bucket);
      }
      bucket.count += 1;
      if (rateBuckets.size > 5000) {
        for (const [address, entry] of rateBuckets) {
          if (now - entry.windowStart > config.rateLimitWindowMs) rateBuckets.delete(address);
        }
        while (rateBuckets.size > 5000) {
          const oldest = [...rateBuckets.entries()].reduce((a, b) => a[1].windowStart <= b[1].windowStart ? a : b);
          rateBuckets.delete(oldest[0]);
        }
      }
      return bucket.count <= config.rateLimitMax;
    }
  });

  server.authToken = sessionToken;
  return server;

  function readJsonBody(request, response, handler) {
    const chunks = [];
    let total = 0;
    let aborted = false;

    request.on('data', (chunk) => {
      if (aborted) return;
      total += chunk.length;
      if (total > config.maxBodyBytes) {
        aborted = true;
        sendError(response, new LrError(ERROR_CODES.BAD_REQUEST, 'Request body too large.', { status: 413 }));
        request.destroy();
        return;
      }
      chunks.push(chunk);
    });

    request.on('end', () => {
      if (aborted) return;
      let body = {};
      const text = Buffer.concat(chunks).toString('utf8');
      if (text) {
        try {
          body = JSON.parse(text);
          if (hasForbiddenKey(body)) {
            return sendError(response, new LrError(ERROR_CODES.BAD_REQUEST, 'Malformed payload keys.', { status: 400 }));
          }
        } catch {
          return sendError(response, new LrError(ERROR_CODES.BAD_REQUEST, 'Body is not valid JSON.', { status: 400 }));
        }
      }
      Promise.resolve().then(() => handler(body)).catch((error) => {
        sendError(
          response,
          error instanceof LrError
            ? error
            : new LrError(ERROR_CODES.INTERNAL_SERVER_ERROR, 'Unexpected server error.', { cause: error })
        );
      });
    });

    request.on('error', () => {
      aborted = true;
    });
  }
}

function isValidBearerToken(authHeader, expectedToken) {
  if (typeof authHeader !== 'string' || !expectedToken) return false;
  const match = authHeader.match(/^Bearer\s+([^\s]+)$/i);
  if (!match) return false;
  const providedBuf = Buffer.from(match[1], 'utf8');
  const expectedBuf = Buffer.from(expectedToken, 'utf8');
  if (providedBuf.length !== expectedBuf.length) return false;
  return timingSafeEqual(providedBuf, expectedBuf);
}

function setSecurityHeaders(response) {
  response.setHeader('x-content-type-options', 'nosniff');
  response.setHeader('x-frame-options', 'DENY');
  response.setHeader('referrer-policy', 'no-referrer');
  response.setHeader('content-security-policy', "default-src 'none'; frame-ancestors 'none'");
}

function hasForbiddenKey(value, depth = 0) {
  if (depth > 16) return true;
  if (!value || typeof value !== 'object') return false;
  if (Array.isArray(value)) {
    return value.some((item) => hasForbiddenKey(item, depth + 1));
  }
  for (const key of Object.keys(value)) {
    if (key === '__proto__' || key === 'constructor' || key === 'prototype') return true;
    if (hasForbiddenKey(value[key], depth + 1)) return true;
  }
  return false;
}

function sendJson(response, status, payload, extraHeaders = {}) {
  if (response.writableEnded || response.headersSent) return;
  response.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    ...extraHeaders,
  });
  response.end(JSON.stringify(payload));
}

function sendError(response, error, extraHeaders = {}) {
  const status = error.status ?? 500;
  const payload = {
    error:
      error instanceof LrError
        ? { code: error.code, message: error.message, details: error.details ?? null }
        : { code: ERROR_CODES.INTERNAL_SERVER_ERROR, message: 'Unexpected server error.' },
  };
  if (!(error instanceof LrError)) {
    // Unexpected errors are logged; structured validation errors are not noise.
    console.error(JSON.stringify({ ts: new Date().toISOString(), level: 'error', component: 'api', message: payload.error.message, stack: error?.stack }));
  }
  sendJson(response, status, payload, extraHeaders);
}

function clientIpOf(request) {
  // Never trust caller-controlled proxy headers for abuse controls.
  return request.socket?.remoteAddress ?? 'unknown';
}

function isAllowedOrigin(origin, configuredOrigins) {
  return Array.isArray(configuredOrigins) && configuredOrigins.includes(origin);
}
