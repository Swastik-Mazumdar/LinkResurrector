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
  timeBudgetMs: 90_000,
  maxCandidatesPerGeneration: 6,
  maxAlternativeBranches: 3,
  maxSnapshotsAnalyzed: 4,
  fetchTimeoutMs: 12_000,
  maxResponseBytes: 4 * 1024 * 1024,
  maxRedirects: 8,
  minConfidenceToRecurse: 60,
  minConfidenceVerified: 80,
  cacheTtlMs: 10 * 60_000,
  wayback: {
    cdxEndpoint: 'https://web.archive.org/cdx/search/cdx',
    webEndpoint: 'https://web.archive.org/web/',
    minIntervalMs: 1_500,
    maxCdxRows: 40,
  },
  mentions: {
    reddit: 'https://www.reddit.com/search.json',
    hackerNews: 'https://hn.algolia.com/api/v1/search',
    duckDuckGo: 'https://api.duckduckgo.com/',
  },
};

const noopLogger = { debug() {}, info() {}, warn() {}, error() {} };

function assertBrowserHostSafe(parsedUrl, allowPrivate = false) {
  if (allowPrivate) return;
  const host = parsedUrl.hostname.toLowerCase();
  if (
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host === 'metadata.google.internal'
  ) {
    throw new LrError(ERROR_CODES.SECURITY_BLOCKED, `Refusing local or internal host: ${host}`);
  }
  const literal = isIpLiteralHost(host);
  if (literal && isPrivateIp(literal)) {
    throw new LrError(ERROR_CODES.SECURITY_BLOCKED, `Refusing private/loopback IP: ${literal}`);
  }
}

export function createBrowserFetcher(defaults = {}) {
  return async function browserFetch(rawUrl, options = {}) {
    const timeoutMs = options.timeoutMs ?? defaults.timeoutMs ?? 12_000;
    const maxBytes = options.maxBytes ?? defaults.maxBytes ?? 4 * 1024 * 1024;
    const truncateOnOverflow = options.truncateOnOverflow ?? (options.maxBytes === undefined);
    const maxRedirects = options.maxRedirects ?? defaults.maxRedirects ?? 8;
    const method = (options.method ?? 'GET').toUpperCase();
    const allowPrivate = Boolean(options.allowPrivateForTesting);

    const started = Date.now();
    const parsed = parseAndValidateUrl(String(rawUrl));
    assertBrowserHostSafe(parsed, allowPrivate);

    // Strip forbidden browser fetch headers just in case
    const safeHeaders = {};
    for (const [k, v] of Object.entries(options.headers || {})) {
      const lower = k.toLowerCase();
      if (['user-agent', 'host', 'content-length', 'origin', 'referer', 'cookie'].includes(lower)) continue;
      safeHeaders[k] = v;
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort('timeout'), timeoutMs);

    try {
      const fetchFn = options._fetch ?? globalThis.fetch;
      const response = await fetchFn(parsed.href, {
        method,
        headers: safeHeaders,
        body: method !== 'GET' && method !== 'HEAD' ? options.body : undefined,
        credentials: 'omit',
        referrerPolicy: 'no-referrer',
        redirect: maxRedirects === 0 ? 'error' : 'follow',
        signal: controller.signal,
      });

      const finalUrlHref = response.url || parsed.href;
      const finalParsed = parseAndValidateUrl(finalUrlHref);
      assertBrowserHostSafe(finalParsed, allowPrivate);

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

      const chain = [{ url: parsed.href, status: response.status, location: null }];
      if (finalParsed.href !== parsed.href) {
        chain.push({ url: finalParsed.href, status: response.status, location: null });
      }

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
    } catch (error) {
      if (error instanceof LrError) throw error;
      if (controller.signal.aborted) {
        throw new LrError(ERROR_CODES.CONNECTION_TIMEOUT, `Timed out after ${timeoutMs}ms`);
      }
      if (maxRedirects === 0 && /redirect/i.test(String(error?.message || ''))) {
        throw new LrError(ERROR_CODES.TOO_MANY_REDIRECTS, 'Too many redirects.');
      }
      throw new LrError(ERROR_CODES.CONNECTION_REFUSED, String(error?.message || 'Network request failed.'));
    } finally {
      clearTimeout(timer);
    }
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
        version: '1.0.1',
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
