/**
 * Standalone In-Extension Recovery Engine (Zero-Installer Runtime).
 *
 * Allows LinkResurrector to run full 3-step and 4-step AI resurrection
 * directly inside the packed Chrome MV3 extension without requiring
 * the user to install a native host or OS daemon in the terminal.
 *
 * Reuses the exact shared core engine modules (`healthChecker`, `wayback`,
 * `mentions`, `evidenceExtractor`, `candidateVerifier`, `confidence`,
 * `orchestrator`, and `ai`) backed by a browser SSRF-guarded `fetch` adapter.
 */

import { createHealthChecker } from '../../server/src/core/healthChecker.js';
import { createWaybackClient } from '../../server/src/providers/wayback.js';
import { createMentionsProvider } from '../../server/src/providers/mentions.js';
import { createEvidenceExtractor } from '../../server/src/core/evidenceExtractor.js';
import { createCandidateVerifier } from '../../server/src/core/candidateVerifier.js';
import { createConfidenceEngine } from '../../server/src/core/confidence.js';
import { createOrchestrator } from '../../server/src/core/orchestrator.js';
import { isIpLiteralHost, parseAndValidateUrl } from '../../server/src/util/url.js';
import { isPrivateIp } from '../../server/src/util/ip.js';
import { ERROR_CODES, LrError } from '../../server/src/util/errors.js';

const BROWSER_ENGINE_CONFIG = {
  maxDepth: 4,
  timeBudgetMs: 60_000,
  maxCandidatesPerGeneration: 6,
  maxAlternativeBranches: 3,
  maxSnapshotsAnalyzed: 3,
  fetchTimeoutMs: 6_500,
  maxResponseBytes: 256 * 1024,
  maxRedirects: 5,
  minConfidenceToRecurse: 60,
  minConfidenceVerified: 80,
  cacheTtlMs: 15 * 60_000,
  wayback: {
    cdxEndpoint: 'https://web.archive.org/cdx/search/cdx',
    webEndpoint: 'https://web.archive.org/web/',
    minIntervalMs: 200,
    maxCdxRows: 25,
  },
  mentions: {
    hackerNews: 'https://hn.algolia.com/api/v1/search',
    duckDuckGo: 'https://api.duckduckgo.com/',
  },
};

const noopLogger = { debug() {}, info() {}, warn() {}, error() {} };

function assertBrowserHostSafe(parsedUrl, allowPrivate = false) {
  if (allowPrivate) return;
  const host = parsedUrl.hostname.toLowerCase().replace(/\.+$/, '');
  if (
    host === 'localhost' ||
    host === '0.0.0.0' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.localdomain') ||
    host.endsWith('.internal') ||
    host.endsWith('.arpa') ||
    host === 'metadata.google.internal'
  ) {
    throw new LrError(ERROR_CODES.SECURITY_BLOCKED, `Refusing local or internal host: ${host}`);
  }
  const literal = isIpLiteralHost(host);
  if (literal && isPrivateIp(literal)) {
    throw new LrError(ERROR_CODES.SECURITY_BLOCKED, `Refusing private/loopback IP: ${literal}`);
  }
}

const dohCache = new Map();
const DOH_TTL_MS = 60_000;

async function resolveHostIpsViaDoH(host) {
  const cached = dohCache.get(host);
  if (cached && Date.now() < cached.expiresAt) {
    return cached.ips;
  }

  const ips = [];
  let minTtlSec = 60;
  let allOk = true;
  await Promise.all(
    ['A', 'AAAA'].map(async (rrType) => {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort('timeout'), 600);
      try {
        const res = await globalThis.fetch(
          `https://dns.google/resolve?name=${encodeURIComponent(host)}&type=${rrType}`,
          {
            headers: { accept: 'application/dns-json' },
            credentials: 'omit',
            referrerPolicy: 'no-referrer',
            cache: 'no-store',
            signal: controller.signal,
          }
        );
        if (!res.ok) {
          allOk = false;
          return;
        }
        const data = await res.json();
        if (typeof data?.Status === 'number' && data.Status !== 0 && data.Status !== 3) {
          allOk = false;
          return;
        }
        for (const ans of data?.Answer ?? []) {
          if ((ans?.type === 1 || ans?.type === 28) && typeof ans?.data === 'string') {
            ips.push(ans.data.trim());
            if (typeof ans.TTL === 'number' && Number.isFinite(ans.TTL)) {
              minTtlSec = Math.min(minTtlSec, Math.max(0, ans.TTL));
            }
          }
        }
      } catch {
        allOk = false;
      } finally {
        clearTimeout(timer);
      }
    })
  );

  if (!allOk) return null;

  const ttlMs = Math.min(DOH_TTL_MS, minTtlSec * 1000);
  if (ips.length > 0 && ttlMs > 0) {
    if (dohCache.size > 200) dohCache.clear();
    dohCache.set(host, { ips, expiresAt: Date.now() + ttlMs });
  }
  return ips;
}

async function assertBrowserDnsSafe(parsedUrl, allowPrivate, options) {
  if (allowPrivate) return;
  const host = parsedUrl.hostname.toLowerCase().replace(/\.+$/, '');
  if (!host || isIpLiteralHost(host)) return;

  let ips = null;
  let doHChecked = false;
  if (typeof options?._resolveHostIps === 'function') {
    doHChecked = true;
    ips = await options._resolveHostIps(host);
  } else if (
    typeof chrome !== 'undefined' &&
    chrome?.runtime?.id &&
    !options?._fetch &&
    host !== 'dns.google'
  ) {
    doHChecked = true;
    ips = await resolveHostIpsViaDoH(host);
  }

  if (doHChecked && !Array.isArray(ips)) {
    throw new LrError(
      ERROR_CODES.SECURITY_BLOCKED,
      `Could not safely resolve DNS for ${host}`
    );
  }

  if (Array.isArray(ips)) {
    for (const ip of ips) {
      if (isPrivateIp(ip)) {
        throw new LrError(
          ERROR_CODES.SECURITY_BLOCKED,
          `Refusing host ${host} resolving to private/loopback IP: ${ip}`
        );
      }
    }
  }
}

async function lookupConnectedIp(url, options) {
  if (typeof options?._getConnectedIp === 'function') {
    return options._getConnectedIp(url);
  }
  if (typeof globalThis.__lrConsumeResponseIp === 'function') {
    return globalThis.__lrConsumeResponseIp(url);
  }
  if (typeof chrome !== 'undefined' && chrome?.runtime?.id && chrome.runtime?.sendMessage) {
    try {
      const res = await new Promise((resolve) => {
        chrome.runtime.sendMessage({ type: 'LR_GET_RESPONSE_IP', url }, (reply) => {
          if (chrome.runtime?.lastError) resolve(null);
          else resolve(reply);
        });
      });
      if (res?.ok && res?.ip) return res.ip;
    } catch {}
  }
  return null;
}

async function lookupCapturedRedirect(url, options) {
  if (typeof options?._captureRedirect === 'function') {
    const cap = await options._captureRedirect(url);
    return cap?.location ? cap : null;
  }
  if (typeof globalThis.__lrConsumeRedirect === 'function') {
    const local = globalThis.__lrConsumeRedirect(url);
    if (local?.location) return local;
  }
  if (typeof chrome !== 'undefined' && chrome?.runtime?.id && chrome.runtime?.sendMessage) {
    try {
      const res = await new Promise((resolve) => {
        chrome.runtime.sendMessage({ type: 'LR_GET_REDIRECT', url }, (reply) => {
          if (chrome.runtime?.lastError) resolve(null);
          else resolve(reply);
        });
      });
      if (res?.ok && res?.location) {
        return { statusCode: res.statusCode, location: res.location };
      }
    } catch {}
  }
  return null;
}

export function createBrowserFetcher(defaults = {}) {
  return async function browserFetch(rawUrl, options = {}) {
    const timeoutMs = options.timeoutMs ?? defaults.timeoutMs ?? 10_000;
    const maxBytes = options.maxBytes ?? defaults.maxBytes ?? 512 * 1024;
    const truncateOnOverflow = options.truncateOnOverflow ?? (options.maxBytes === undefined);
    const maxRedirects = options.maxRedirects ?? defaults.maxRedirects ?? 5;
    const method = (options.method ?? 'GET').toUpperCase();
    const allowPrivate = Boolean(options.allowPrivateForTesting);

    const started = Date.now();
    let current = parseAndValidateUrl(String(rawUrl));
    assertBrowserHostSafe(current, allowPrivate);
    await assertBrowserDnsSafe(current, allowPrivate, options);

    // Strip forbidden browser fetch headers just in case
    const safeHeaders = {};
    for (const [k, v] of Object.entries(options.headers || {})) {
      const lower = k.toLowerCase();
      if (['user-agent', 'host', 'content-length', 'origin', 'referer', 'cookie'].includes(lower)) continue;
      safeHeaders[k] = v;
    }

    const fetchFn = options._fetch ?? globalThis.fetch;
    const visited = new Set();
    const chain = [];
    let response = null;

    for (let hop = 0; hop <= maxRedirects; hop += 1) {
      if (visited.has(current.href)) {
        throw new LrError(ERROR_CODES.REDIRECT_LOOP, 'Redirect loop detected.', { details: { chain } });
      }
      visited.add(current.href);

      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort('timeout'), timeoutMs);
      try {
        response = await fetchFn(current.href, {
          method,
          headers: safeHeaders,
          body: method !== 'GET' && method !== 'HEAD' ? options.body : undefined,
          credentials: 'omit',
          referrerPolicy: 'no-referrer',
          cache: 'no-store',
          redirect: 'manual',
          signal: controller.signal,
        });
      } catch (error) {
        clearTimeout(timer);
        if (error instanceof LrError) throw error;
        const details = chain.length > 0 ? { chain, partialFinalUrl: current.href } : undefined;
        if (controller.signal.aborted) {
          throw new LrError(ERROR_CODES.CONNECTION_TIMEOUT, `Timed out after ${timeoutMs}ms`, { details });
        }
        throw new LrError(ERROR_CODES.CONNECTION_REFUSED, String(error?.message || 'Network request failed.'), { details });
      }
      clearTimeout(timer);

      if (response.type === 'opaqueredirect') {
        // First check Chrome MV3 webRequest observational capture so we follow
        // 3xx redirects hop-by-hop with true pre-fetch SSRF validation and keep
        // partial chains even if a downstream hop is dead.
        const captured = await lookupCapturedRedirect(current.href, options);
        if (captured?.location) {
          const nextUrl = parseAndValidateUrl(new URL(captured.location, current.href).href);
          assertBrowserHostSafe(nextUrl, allowPrivate);
          await assertBrowserDnsSafe(nextUrl, allowPrivate, options);
          chain.push({ url: current.href, status: captured.statusCode || 302, location: nextUrl.href });
          if (hop === maxRedirects) {
            throw new LrError(ERROR_CODES.TOO_MANY_REDIRECTS, `Too many redirects (>${maxRedirects}).`, { details: { chain } });
          }
          current = nextUrl;
          continue;
        }

        // In MV3 extension runtime with webRequest active, refuse uncaptured
        // opaqueredirect rather than issuing an unvalidated redirect: 'follow'.
        if (typeof chrome !== 'undefined' && chrome?.webRequest?.onHeadersReceived && !allowPrivate) {
          throw new LrError(
            ERROR_CODES.SECURITY_BLOCKED,
            'Redirect target could not be pre-validated.',
            { details: { chain } }
          );
        }

        // Fallback outside webRequest contexts: re-fetch with 'follow' (still
        // credentials: 'omit' and no-referrer) and SSRF-validate response.url.
        const followController = new AbortController();
        const followTimer = setTimeout(() => followController.abort('timeout'), timeoutMs);
        try {
          response = await fetchFn(current.href, {
            method,
            headers: safeHeaders,
            body: method !== 'GET' && method !== 'HEAD' ? options.body : undefined,
            credentials: 'omit',
            referrerPolicy: 'no-referrer',
            cache: 'no-store',
            redirect: 'follow',
            signal: followController.signal,
          });
        } catch (error) {
          clearTimeout(followTimer);
          if (error instanceof LrError) throw error;
          if (followController.signal.aborted) {
            throw new LrError(ERROR_CODES.CONNECTION_TIMEOUT, `Timed out after ${timeoutMs}ms`);
          }
          throw new LrError(ERROR_CODES.CONNECTION_REFUSED, String(error?.message || 'Network request failed.'));
        }
        clearTimeout(followTimer);
        if (response.status === 0) {
          throw new LrError(ERROR_CODES.SECURITY_BLOCKED, 'Opaque response refused — target could not be SSRF-validated.');
        }
        chain.push({ url: current.href, status: 302, location: response.url || null });
        break;
      }

      if (response.status === 0) {
        throw new LrError(ERROR_CODES.SECURITY_BLOCKED, 'Opaque redirect refused — target could not be SSRF-validated.');
      }

      const location = response.headers?.get?.('location');
      const isRedirect = [301, 302, 303, 307, 308].includes(response.status) && Boolean(location);
      chain.push({ url: current.href, status: response.status, location: location ?? null });

      if (!isRedirect) break;
      if (hop === maxRedirects) {
        throw new LrError(ERROR_CODES.TOO_MANY_REDIRECTS, `Too many redirects (>${maxRedirects}).`);
      }

      const nextUrl = parseAndValidateUrl(new URL(location, current.href).href);
      assertBrowserHostSafe(nextUrl, allowPrivate);
      await assertBrowserDnsSafe(nextUrl, allowPrivate, options);
      current = nextUrl;
    }

    const finalUrlHref = response.url || current.href;
    const finalParsed = parseAndValidateUrl(finalUrlHref);
    assertBrowserHostSafe(finalParsed, allowPrivate);
    if (!allowPrivate) {
      const connectedIp = await lookupConnectedIp(finalParsed.href, options);
      if (connectedIp && isPrivateIp(connectedIp)) {
        try { await response.body?.cancel?.(); } catch {}
        throw new LrError(
          ERROR_CODES.SECURITY_BLOCKED,
          `Refusing response from private/loopback IP: ${connectedIp}`
        );
      }
    }
    if (finalParsed.href !== current.href) {
      chain.push({ url: finalParsed.href, status: response.status, location: null });
    }

    const contentType = response.headers?.get?.('content-type') ?? '';
    const isText = /^(text\/|application\/(json|xml|xhtml|javascript))/i.test(contentType) || contentType === '';

    let body = null;
    let truncated = false;
    if (isText) {
      if (response.body?.getReader) {
        const reader = response.body.getReader();
        const decoder = new TextDecoder();
        let total = 0;
        let text = '';
        while (true) {
          const { value, done } = await reader.read();
          if (done) break;
          total += value.byteLength;
          if (total > maxBytes) {
            if (truncateOnOverflow) {
              const remain = Math.max(0, value.byteLength - (total - maxBytes));
              text += decoder.decode(value.subarray(0, remain), { stream: false });
              truncated = true;
              try { await reader.cancel(); } catch {}
              break;
            }
            try { await reader.cancel(); } catch {}
            throw new LrError(ERROR_CODES.BODY_TOO_LARGE, 'Response exceeds size limit.');
          }
          text += decoder.decode(value, { stream: true });
        }
        if (!truncated) text += decoder.decode();
        body = text;
      } else {
        const text = await response.text();
        if (text.length > maxBytes) {
          if (truncateOnOverflow) {
            body = text.slice(0, maxBytes);
            truncated = true;
          } else {
            throw new LrError(ERROR_CODES.BODY_TOO_LARGE, 'Response exceeds size limit.');
          }
        } else {
          body = text;
        }
      }
    }

    const headersObj = {};
    response.headers?.forEach?.((val, key) => {
      headersObj[key.toLowerCase()] = val;
    });

    return {
      status: response.status,
      headers: headersObj,
      body,
      contentType,
      chain,
      finalUrl: finalParsed.href,
      truncated,
      elapsedMs: Date.now() - started,
    };
  };
}

let cachedEngine = null;

export function getBrowserEngine() {
  if (cachedEngine) return cachedEngine;

  const browserFetch = createBrowserFetcher({
    timeoutMs: BROWSER_ENGINE_CONFIG.fetchTimeoutMs,
    maxBytes: BROWSER_ENGINE_CONFIG.maxResponseBytes,
    maxRedirects: BROWSER_ENGINE_CONFIG.maxRedirects,
  });

  const checkUrl = createHealthChecker({ fetcher: browserFetch, config: BROWSER_ENGINE_CONFIG, logger: noopLogger });
  const wayback = createWaybackClient({ fetcher: browserFetch, config: BROWSER_ENGINE_CONFIG, logger: noopLogger });
  const search = { coverage: 'reduced', configuredProviders: [], availableProviders: [], buildQueries: () => [], async search() { return { configured: false, results: [] }; }, isPromisingResultHost: () => false };
  const mentions = createMentionsProvider({ fetcher: browserFetch, config: BROWSER_ENGINE_CONFIG });
  const extractEvidence = createEvidenceExtractor({ logger: noopLogger });
  const verifyCandidate = createCandidateVerifier({ checkUrl, logger: noopLogger });
  const score = createConfidenceEngine({ config: BROWSER_ENGINE_CONFIG, logger: noopLogger });
  const investigate = createOrchestrator({
    checkUrl,
    wayback,
    search,
    mentions,
    extractEvidence,
    verifyCandidate,
    score,
    config: BROWSER_ENGINE_CONFIG,
    logger: noopLogger,
  });

  cachedEngine = {
    async health() {
      return {
        ok: true,
        version: '1.3.0',
        runtime: 'extension-builtin',
        searchCoverage: 'reduced',
        mentionSources: mentions.sources,
        maxDepth: BROWSER_ENGINE_CONFIG.maxDepth,
      };
    },
    async recover(url, options = {}) {
      const normalized = parseAndValidateUrl(url);
      return investigate(normalized.href, options);
    },
    async verify(url) {
      const normalized = parseAndValidateUrl(url);
      const health = await checkUrl(normalized.href);
      return {
        url: normalized.href,
        reachable: health.reachable,
        httpStatus: health.httpStatus,
        reason: health.reason,
        restricted: health.restricted,
        suspect: health.suspect,
        finalUrl: health.finalUrl,
        crossDomainRedirect: health.crossDomainRedirect,
        identity: health.identity
          ? { title: health.identity.title, description: health.identity.description, canonical: health.identity.canonical }
          : null,
        redirectChain: health.redirectChain,
        elapsedMs: health.elapsedMs,
      };
    },
  };

  return cachedEngine;
}

const HEAD_RETRY_STATUSES = new Set([403, 405, 503]);
const RESTRICTED_LIVE_STATUSES = new Set([401, 403, 429]);
const PROBE_TIMEOUT_MS = 6_000;

/**
 * Lightweight URL reachability & redirect probe for bulk vault checks.
 * Uses HEAD first with redirect: 'follow' and falls back to an aborted-body GET
 * on 403/405/503 so headers, status, and finalUrl resolve without downloading bodies.
 */
export async function lightweightProbeUrl(rawUrl, options = {}) {
  const timeoutMs = options.timeoutMs ?? PROBE_TIMEOUT_MS;
  const maxRedirects = options.maxRedirects ?? 5;
  const allowPrivate = Boolean(options.allowPrivateForTesting);
  const fetchFn = options._fetch ?? globalThis.fetch;

  const initialParsed = parseAndValidateUrl(String(rawUrl));
  let current = initialParsed;
  const visited = new Set();

  const sendSingleHop = async (targetUrl, method) => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort('timeout'), timeoutMs);
    try {
      const res = await fetchFn(targetUrl, {
        method,
        redirect: 'manual',
        credentials: 'omit',
        referrerPolicy: 'no-referrer',
        cache: 'no-store',
        signal: controller.signal,
      });

      const connectedIp = await lookupConnectedIp(targetUrl, options);
      if (!allowPrivate && connectedIp && isPrivateIp(connectedIp)) {
        try { await res.body?.cancel?.(); } catch {}
        controller.abort('ssrf_blocked');
        throw new LrError(
          ERROR_CODES.SECURITY_BLOCKED,
          `Refusing response from private/loopback IP: ${connectedIp}`
        );
      }

      const headerLoc = typeof res.headers?.get === 'function' ? res.headers.get('location') : null;
      const isOpaqueRedirect = res.type === 'opaqueredirect' || res.status === 0;
      const isExplicitRedirect = res.status >= 300 && res.status < 400;
      let redirectLocation = headerLoc;
      if (!redirectLocation && (isOpaqueRedirect || isExplicitRedirect)) {
        const captured = await lookupCapturedRedirect(targetUrl, options);
        redirectLocation = captured?.location ?? null;
      }

      const snapshot = {
        status: res.status,
        ok: res.ok,
        url: res.url || targetUrl,
        isRedirect: Boolean(redirectLocation) || isOpaqueRedirect || isExplicitRedirect,
        redirectLocation,
      };
      try { await res.body?.cancel?.(); } catch {}
      if (method === 'GET') controller.abort('headers_received');
      return snapshot;
    } finally {
      clearTimeout(timer);
    }
  };

  try {
    let finalSnapshot = null;

    for (let hop = 0; hop <= maxRedirects; hop += 1) {
      if (visited.has(current.href)) {
        throw new LrError(ERROR_CODES.REDIRECT_LOOP, 'Redirect loop detected.');
      }
      visited.add(current.href);

      assertBrowserHostSafe(current, allowPrivate);
      await assertBrowserDnsSafe(current, allowPrivate, options);

      let hopRes;
      try {
        hopRes = await sendSingleHop(current.href, 'HEAD');
        if (HEAD_RETRY_STATUSES.has(hopRes.status)) {
          hopRes = await sendSingleHop(current.href, 'GET');
        }
      } catch (err) {
        if (err instanceof LrError || err?.name === 'TimeoutError' || err?.name === 'AbortError' || err === 'timeout') {
          throw err;
        }
        hopRes = await sendSingleHop(current.href, 'GET');
      }

      if (hopRes.isRedirect) {
        const nextRaw = hopRes.redirectLocation || (hopRes.url && hopRes.url !== current.href ? hopRes.url : null);
        if (!nextRaw) {
          finalSnapshot = hopRes;
          break;
        }
        if (hop >= maxRedirects) {
          throw new LrError(ERROR_CODES.TOO_MANY_REDIRECTS, `Exceeded ${maxRedirects} redirects.`);
        }
        current = parseAndValidateUrl(new URL(nextRaw, current.href).href);
        continue;
      }

      finalSnapshot = hopRes;
      break;
    }

    const finalParsed = parseAndValidateUrl(finalSnapshot?.url || current.href);
    assertBrowserHostSafe(finalParsed, allowPrivate);
    await assertBrowserDnsSafe(finalParsed, allowPrivate, options);

    const origHost = initialParsed.hostname.toLowerCase().replace(/^www\./, '');
    const finalHost = finalParsed.hostname.toLowerCase().replace(/^www\./, '');
    const crossDomainRedirect = origHost !== finalHost;
    const status = finalSnapshot?.status ?? null;
    const live = status !== null && ((status >= 200 && status < 400) || RESTRICTED_LIVE_STATUSES.has(status));

    return {
      ok: live,
      status,
      finalUrl: finalParsed.href,
      crossDomainRedirect,
      timedOut: false,
      errorCode: null,
    };
  } catch (err) {
    const timedOut = err?.name === 'TimeoutError' || err?.name === 'AbortError' || err === 'timeout';
    return {
      ok: false,
      status: null,
      finalUrl: current.href,
      crossDomainRedirect: false,
      timedOut,
      errorCode: err?.code ?? (timedOut ? 'TIMEOUT' : 'NETWORK_ERROR'),
    };
  }
}
