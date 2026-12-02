/**
 * URL health checker (Phase 3).
 *
 * Classifies responses with nuance: 403/429 are NOT death, HTTP 200 is not
 * automatically a healthy page (parked/error pages are flagged), redirect
 * chains are recorded hop-by-hop with cross-domain detection.
 */

import { mapNetworkError } from '../security/ssrf.js';
import { extractIdentity, isAdOrSeizureHost } from '../util/html.js';
import { hostOf, registrableDomain } from '../util/url.js';

const PARKED_PATTERNS = [
  /this domain is for sale/i,
  /buy this domain/i,
  /domain (?:is )?(?:parked|parking)/i,
  /domain (?:has )?expired/i,
  /domain auction/i,
  /place (?:a|your) bid/i,
  /acquire this domain/i,
  /inquire about this domain/i,
  /godaddy auctions/i,
  /parkingcrew/i,
  /sedoparking/i,
  /bodis/i,
  /hugedomains/i,
  /afternic/i,
  /dan\.com/i,
  /domain may be for sale/i,
];

const ERROR_PAGE_PATTERNS = [
  /<title>[^<]*(?:404|not found|error)[^<]*<\/title>/i,
  /page not found/i,
  /site not found/i,
  /web server is (?:down|temporarily unable)/i,
];

const SOFT_404_PATTERNS = [
  /no longer available/i,
  /account (?:has been )?suspended/i,
  /this (?:site|page|website) is (?:currently )?unavailable/i,
  /(?:site|website|domain) (?:has )?expired/i,
  /coming soon/i,
];

const REDIRECT_SHELL_TITLE_PATTERN =
  /^(?:redirecting|redirect|loading|please wait|just a moment|one moment(?:,?\s*please)?|checking your browser|attention required)\s*[.…]*$/i;

export function createHealthChecker({ fetcher, config, logger }) {
  /**
   * @param {string|URL} url
   * @returns {Promise<object>} normalized health record
   */
  return async function checkUrl(url, options = {}) {
    const target = String(url);
    const record = {
      url: target,
      reachable: false,
      httpStatus: null,
      reason: null,
      restricted: false,
      suspect: null,
      redirectChain: [],
      finalUrl: null,
      crossDomainRedirect: null,
      contentType: null,
      elapsedMs: null,
      identity: null,
      bodyLength: 0,
    };

    try {
      const response = await fetcher(target, {
        timeoutMs: options.timeoutMs ?? config.fetchTimeoutMs,
        maxBytes: config.maxResponseBytes,
        truncateOnOverflow: true,
        maxRedirects: config.maxRedirects,
        headers: { accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8' },
      });

      record.httpStatus = response.status;
      // "Reachable" means the URL still serves the requested resource.
      // 404/410 mean the page is gone and 5xx means the server is not
      // serving — marking those reachable made hard-404 originals display
      // as 'active' in the vault. Restriction responses (401/403/429 and
      // other 4xx) still count: the site exists and a human browser can
      // open it.
      const status = response.status;
      record.reachable = status < 500 && status !== 404 && status !== 410;
      record.redirectChain = response.chain;
      record.finalUrl = response.finalUrl;
      record.contentType = response.contentType;
      record.elapsedMs = response.elapsedMs;
      record.bodyLength = response.body ? response.body.length : 0;

      const originalHost = hostOf(target);
      const finalHost = hostOf(response.finalUrl);
      if (finalHost && registrableDomain(finalHost) !== registrableDomain(originalHost)) {
        record.crossDomainRedirect = response.finalUrl;
      }

      const body = response.body ?? '';
      if (
        response.status >= 200 &&
        response.status < 300 &&
        /^text\/html/i.test(response.contentType || 'text/html')
      ) {
        record.identity = extractIdentity(body, response.finalUrl);

        if (PARKED_PATTERNS.some((pattern) => pattern.test(body))) {
          record.suspect = 'parked_domain';
        } else if (
          body.length < 2048 &&
          ERROR_PAGE_PATTERNS.some((pattern) => pattern.test(body))
        ) {
          record.suspect = 'error_page';
        } else if (
          body.length < 4096 &&
          SOFT_404_PATTERNS.some((pattern) => pattern.test(body))
        ) {
          record.suspect = 'soft_404';
        } else if (REDIRECT_SHELL_TITLE_PATTERN.test((record.identity.title || '').trim())) {
          record.suspect = 'redirect_shell';
        }

        // If metaRefresh, jsRedirect, canonical, or og:url points off-domain, record it as a migration lead
        for (const candidateUrl of [record.identity.metaRefresh, record.identity.jsRedirect, record.identity.canonical, record.identity.ogUrl]) {
          if (!candidateUrl || record.crossDomainRedirect) continue;
          const candidateHost = hostOf(candidateUrl);
          if (
            candidateHost &&
            !isAdOrSeizureHost(candidateHost) &&
            registrableDomain(candidateHost) !== registrableDomain(originalHost)
          ) {
            record.crossDomainRedirect = candidateUrl;
            if ((candidateUrl === record.identity.metaRefresh || candidateUrl === record.identity.jsRedirect) && !record.suspect) {
              record.suspect = 'redirect_shell';
            }
          }
        }
      }

      if (response.status >= 200 && response.status < 400 && !record.crossDomainRedirect) {
        // A same-domain hop that followed a redirect is not "untouched LIVE_OK";
        // record the redirect so callers can distinguish it from a direct 200.
        const hadRedirect = record.redirectChain.length > 1;
        record.reason = (hadRedirect || response.status !== 200)
          ? 'LIVE_REDIRECT_SAME_SITE'
          : 'LIVE_OK';
      } else if (response.status >= 200 && response.status < 400) {
        record.reason = 'REDIRECTED_OFFSITE';
      } else if (response.status === 401 || response.status === 403 || response.status === 429) {
        record.restricted = true;
        record.reason = `HTTP_${response.status}_RESTRICTED`;
      } else if (response.status === 404 || response.status === 410) {
        record.reason = response.status === 410 ? 'HTTP_410_GONE' : 'HTTP_404_NOT_FOUND';
      } else if (response.status >= 500) {
        record.reason = `HTTP_${response.status}_SERVER_ERROR`;
      } else {
        record.reason = `HTTP_${response.status}`;
      }

      return record;
    } catch (error) {
      const lrError = isLrErrorLike(error) ? error : mapNetworkError(error);
      record.reason = lrError.code;
      if (lrError.details?.chain) {
        record.redirectChain = lrError.details.chain;
        const redirectDest = lrError.details.partialFinalUrl ?? lrError.details.chain.at(-1)?.location;
        if (redirectDest) {
          record.finalUrl = redirectDest;
          const destHost = hostOf(redirectDest);
          if (destHost && !isAdOrSeizureHost(destHost) && registrableDomain(destHost) !== registrableDomain(hostOf(target))) {
            record.crossDomainRedirect = redirectDest;
          }
        }
      }
      logger?.debug?.('health-check failed', { host: hostOf(target), code: lrError.code });
      return record;
    }
  };
}

function isLrErrorLike(error) {
  return Boolean(error && typeof error === 'object' && typeof error.code === 'string');
}
