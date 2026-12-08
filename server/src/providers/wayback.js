/**
 * Internet Archive Wayback Machine integration (Phase 4).
 *
 * The archive is treated strictly as a historical EVIDENCE source, never as
 * the authority on what a URL resolves to today. Playback URLs surfaced to
 * users are always labeled as historical fallbacks.
 */

import { LrError, ERROR_CODES } from '../util/errors.js';
import { createTtlCache, createRateGate } from '../util/cache.js';

const CDX_FIELDS = 'timestamp,original,statuscode,mimetype,digest,length';
const WAYBACK_USER_AGENT = 'LinkResurrector/1.3.0 (+https://github.com/Swastik-Mazumdar/LinkResurrector)';

function sanitizeUrlForArchive(rawUrl) {
  try {
    const u = new URL(rawUrl);
    u.username = '';
    u.password = '';
    u.hash = '';
    return u.href;
  } catch {
    return String(rawUrl || '');
  }
}

export function createWaybackClient({ fetcher, config, logger }) {
  const { wayback } = config;
  const cache = createTtlCache(config.cacheTtlMs, 200);
  const inFlight = new Map();
  const gate = createRateGate(wayback.minIntervalMs);

  const waybackTimeoutMs = Math.max(config.fetchTimeoutMs ?? 8_000, 15_000);

  async function fetchCdx(targetUrl, filter, limit, { throwOnMalformed = true } = {}) {
    const params = new URLSearchParams({
      url: targetUrl,
      output: 'json',
      fl: CDX_FIELDS,
      filter,
      collapse: 'digest',
      sort: 'reverse',
      limit: String(limit),
    });

    let response;
    try {
      response = await gate(() =>
        fetcher(`${wayback.cdxEndpoint}?${params}`, {
          timeoutMs: waybackTimeoutMs,
          maxBytes: config.maxResponseBytes,
          headers: { accept: 'application/json', 'user-agent': WAYBACK_USER_AGENT },
        })
      );
    } catch {
      return { response: null, rows: [] };
    }

    if (response && (response.status === 429 || response.status === 503)) {
      throw new LrError(ERROR_CODES.WAYBACK_UNAVAILABLE, 'Wayback Machine is rate limiting us.', {
        status: 502,
      });
    }

    let rows = [];
    if (response && response.status === 200) {
      try {
        rows = parseCdx(response.body);
      } catch (error) {
        if (throwOnMalformed) {
          throw new LrError(ERROR_CODES.WAYBACK_UNAVAILABLE, 'Wayback CDX returned malformed data.', {
            status: 502,
            cause: error,
          });
        }
      }
    }
    return { response, rows };
  }

  /**
   * Queries the CDX API for successful HTML and redirect captures of a URL.
   * Collapses digest duplicates, filters junk, spreads selections across
   * history (earliest, spaced middle, latest) instead of blindly taking
   * the newest capture.
   *
   * @returns {Promise<{ available: boolean, snapshots: Array, reason?: string }>}
   */
  async function querySnapshots(rawUrl) {
    const url = sanitizeUrlForArchive(rawUrl);
    const cacheKey = `cdx:${url}`;
    const cached = cache.get(cacheKey);
    if (cached) return cached;

    const { rows: primaryRows } = await fetchCdx(url, '!statuscode:[45]..', wayback.maxCdxRows);
    let snapshots = [...primaryRows];
    const hasRedirectRow = (rows) => rows.some((r) => ['301', '302', '307', '308'].includes(String(r.statuscode)));

    // If the newest window was saturated by 200 captures, specifically look for historical 3xx redirects.
    if (primaryRows.length >= wayback.maxCdxRows && !hasRedirectRow(snapshots)) {
      const { rows: redirectRows } = await fetchCdx(url, 'statuscode:301|302|307|308', 15, { throwOnMalformed: false }).catch(() => ({ rows: [] }));
      snapshots.push(...redirectRows);
    }

    // If user queried `www.domain.tld` and no archived redirect was found, also check the apex `domain.tld`.
    try {
      const parsed = new URL(url);
      if (/^www\./i.test(parsed.hostname) && !hasRedirectRow(snapshots)) {
        const apexUrl = new URL(url);
        apexUrl.hostname = parsed.hostname.replace(/^www\./i, '');
        const { rows: apexRows } = await fetchCdx(apexUrl.href, '!statuscode:[45]..', wayback.maxCdxRows, { throwOnMalformed: false }).catch(() => ({ rows: [] }));
        snapshots.push(...apexRows);
        if (apexRows.length >= wayback.maxCdxRows && !hasRedirectRow(apexRows)) {
          const { rows: apexRedirects } = await fetchCdx(apexUrl.href, 'statuscode:301|302|307|308', 15, { throwOnMalformed: false }).catch(() => ({ rows: [] }));
          snapshots.push(...apexRedirects);
        }
      }
    } catch {}

    // If CDX returned no snapshots or failed, query Wayback Availability API
    if (snapshots.length === 0) {
      try {
        const availUrl = `https://archive.org/wayback/available?url=${encodeURIComponent(url)}`;
        const availRes = await gate(() =>
          fetcher(availUrl, {
            timeoutMs: Math.min(config.fetchTimeoutMs, 6000),
            maxBytes: 256 * 1024,
            headers: { accept: 'application/json' },
          })
        );
        if (availRes.status === 200 && availRes.body) {
          const availData = JSON.parse(availRes.body);
          const closest = availData?.archived_snapshots?.closest;
          if (closest && closest.available && closest.timestamp) {
            snapshots.push({
              timestamp: closest.timestamp,
              original: closest.url?.replace(/^https?:\/\/web\.archive\.org\/web\/\d+(?:[a-z_]+)?\//i, '') || url,
              statuscode: closest.status ?? '200',
              mimetype: 'text/html',
              digest: `avail_${closest.timestamp}`,
              length: '1000',
            });
          }
        }
      } catch {
        /* resilient fallback — proceed with empty if unavailable */
      }
    }

    const validCodes = new Set(['200', '301', '302', '307', '308', 'undefined', 'null']);
    const useful = snapshots.filter(
      (row) => row.statuscode == null || validCodes.has(String(row.statuscode))
    );
    const selected = selectSpreads(useful, config.maxSnapshotsAnalyzed * 3);
    const result = {
      available: selected.length > 0,
      snapshots: selected,
      ...(selected.length === 0 ? { reason: ERROR_CODES.NO_ARCHIVED_SNAPSHOTS } : {}),
    };
    cache.set(cacheKey, result);
    return result;
  }

  /** Fetches the raw (id_) archived content of a snapshot (cached + deduplicated). */
  async function fetchSnapshotContent(snapshot) {
    const playbackFree = `${wayback.webEndpoint}${snapshot.timestamp}id_/${snapshot.original}`;
    const cacheKey = `snap:${playbackFree}`;
    const cached = cache.get(cacheKey);
    if (cached) return cached;
    if (inFlight.has(cacheKey)) return inFlight.get(cacheKey);

    const waybackTimeoutMs = Math.max(config.fetchTimeoutMs ?? 8_000, 15_000);
    const pending = gate(() =>
      fetcher(playbackFree, {
        timeoutMs: waybackTimeoutMs,
        maxBytes: config.maxResponseBytes,
        truncateOnOverflow: true,
        headers: { accept: 'text/html', 'user-agent': WAYBACK_USER_AGENT },
      })
    ).then((res) => {
      if (res && res.status === 200) cache.set(cacheKey, res);
      return res;
    });

    inFlight.set(cacheKey, pending);
    try {
      return await pending;
    } finally {
      inFlight.delete(cacheKey);
    }
  }

  /** Historical playback URL for UI fallbacks (clearly labeled as archived). */
  function playbackUrl(snapshot) {
    if (!snapshot) return null;
    return `${wayback.webEndpoint}${snapshot.timestamp}/${snapshot.original}`;
  }

  return { querySnapshots, fetchSnapshotContent, playbackUrl };
}

/** Parses CDX JSON (array-of-arrays) with a tolerant fallback to text rows. */
function parseCdx(bodyText) {
  const text = String(bodyText ?? '').trim();
  if (!text || text === '[]') return [];

  const data = JSON.parse(text);
  if (!Array.isArray(data) || data.length < 2) return [];
  const header = data[0].map((field) => String(field).toLowerCase());
  return data.slice(1).map((row) => {
    const entry = {};
    header.forEach((field, index) => {
      entry[field] = row[index];
    });
    return entry;
  });
}

/** Earliest + redirects + evenly spaced middle + latest, digest-deduped. */
function selectSpreads(rows, max) {
  if (rows.length <= max) return rows;
  const ordered = [...rows].sort((a, b) => String(a.timestamp).localeCompare(String(b.timestamp)));
  const seen = new Set();
  const picked = [];
  const redirectIndices = new Set();
  ordered.forEach((row, idx) => {
    if (['301', '302', '307', '308'].includes(String(row.statuscode))) {
      redirectIndices.add(idx);
    }
  });
  const indices = new Set(redirectIndices);
  indices.add(0);
  indices.add(ordered.length - 1);
  if (ordered.length > 2) indices.add(ordered.length - 2);
  if (ordered.length > 3) indices.add(ordered.length - 3);
  const middleSlots = Math.max(0, max - 2);
  for (let slot = 1; slot <= middleSlots; slot += 1) {
    indices.add(Math.round((slot * (ordered.length - 1)) / (middleSlots + 1)));
  }
  for (const index of [...indices].sort((a, b) => a - b)) {
    const row = ordered[index];
    if (!row || seen.has(row.digest)) continue;
    seen.add(row.digest);
    picked.push(row);
    if (picked.length >= max) break;
  }
  return picked;
}
