/**
 * Public web-mention discovery (Phase 7 extension).
 *
 * Asks the places where people talk about sites — forums and the open web —
 * where a moved domain went. Uses OFFICIAL, key-free JSON endpoints only
 * (no scraping, no ToS violations):
 *   - Hacker News (Algolia) search API
 *   - DuckDuckGo Instant Answer API
 *   - GitHub Search API, Wikipedia API & crt.sh
 *
 * Platform hosts themselves are NEVER candidates; only target URLs found in
 * the mention text/results are, and every candidate still has to pass the
 * same independent verification + confidence gates as any other lead.
 */

import { LrError, ERROR_CODES } from '../util/errors.js';
import { createTtlCache, createRateGate } from '../util/cache.js';
import { isInfraHost } from '../util/html.js';
import { registrableDomain } from '../util/url.js';

const SHARED_CERT_INFRA_PATTERN = /(?:cloudflaressl\.com|cloudflare\.com|fastly\.net|cloudfront\.net|herokuapp\.com|netlify\.app|vercel\.app|github\.io|akamaized\.net|azurewebsites\.net|appspot\.com|incapdns\.net|impervadns\.net)$/i;
const PUBLIC_API_USER_AGENT = 'LinkResurrector/1.3.0 (+https://github.com/Swastik-Mazumdar/LinkResurrector)';
const DAY_TTL_MS = 24 * 60 * 60 * 1000;

export function stripUrlForPublicApi(rawUrl) {
  try {
    const u = new URL(String(rawUrl || ''));
    u.username = '';
    u.password = '';
    u.search = '';
    u.hash = '';
    return u.href;
  } catch {
    return '';
  }
}

const PLATFORM_HOSTS = new Set([
  'reddit.com', 'news.ycombinator.com', 'hn.algolia.com', 'duckduckgo.com',
  'old.reddit.com', 'np.reddit.com', 'redd.it', 'en.wikipedia.org', 'wikipedia.org',
  'api.github.com', 'github.com', 'youtube.com', 'youtu.be',
  'twitter.com', 'x.com', 'facebook.com', 'instagram.com', 'tiktok.com',
]);

const NON_SITE_EXTENSIONS = /\.(?:png|jpe?g|gif|webp|svg|ico|css|js|mjs|ts|json|xml|html?|php|asp|jsp|mp4|webm|mp3|pdf|zip|tar|gz|exe|dmg)$/i;

function hostOfUrl(value) {
  try {
    return new URL(value).hostname.toLowerCase().replace(/^www\./, '');
  } catch {
    return '';
  }
}

/** Absolute URLs and contextual bare domains mentioned inside a text blob. */
function extractUrls(text) {
  const raw = String(text ?? '');
  const found = [];
  for (const match of raw.matchAll(/https?:\/\/[^\s"'<>)\]]+/gi)) {
    try {
      found.push(new URL(match[0].replace(/[.,;:!?)\]]+$/, '')));
    } catch {
      continue;
    }
  }
  // Also extract bare domains (e.g. "moved to aniwave.to", "try example.org")
  // when not part of an existing URL or file name.
  const stripped = raw.replace(/https?:\/\/[^\s"'<>)\]]+/gi, ' ');
  for (const match of stripped.matchAll(/\b([a-z0-9](?:[a-z0-9-]{1,40}[a-z0-9])?\.(?:com|org|net|io|tv|to|pw|cc|me|co|app|dev|xyz|info|site|online|club|gg|sx|is|sh|ai))\b/gi)) {
    const candidate = match[1].toLowerCase();
    if (NON_SITE_EXTENSIONS.test(candidate)) continue;
    try {
      found.push(new URL(`https://${candidate}/`));
    } catch {
      continue;
    }
  }
  return found;
}

function isPlatformHost(host) {
  return PLATFORM_HOSTS.has(host) || [...PLATFORM_HOSTS].some((blocked) => host.endsWith(`.${blocked}`));
}

/** Keeps only target-site URLs — never the platform we asked. */
function targetUrlsFromMention(mention) {
  const targets = new Map();
  const consider = (raw) => {
    const parsed = extractUrls(raw);
    for (const url of parsed) {
      const host = url.hostname.toLowerCase();
      if (!host) continue;
      if (url.hash) continue; // namespace identifiers, not pages
      if (isPlatformHost(host) || isInfraHost(host)) continue;
      if (host.endsWith('.archive.org') || host === 'web.archive.org') continue;
      const clean = `${url.protocol}//${url.hostname}${url.pathname}`;
      if (!targets.has(clean)) targets.set(clean, { url: clean, host });
    }
  };
  if (mention.url) consider(mention.url);
  consider(mention.text);
  return [...targets.values()];
}

export function createMentionsProvider({ fetcher, config }) {
  const queryCache = createTtlCache(DAY_TTL_MS, 200);
  const certCache = createTtlCache(DAY_TTL_MS, 200);
  const inFlightQueries = new Map();
  const inFlightCerts = new Map();
  const gate = createRateGate(config.mentions?.minIntervalMs ?? 0);

  const sources = [
    {
      name: 'hacker-news',
      async search(query) {
        const url = `${config.mentions.hackerNews}?query=${encodeURIComponent(query)}&hitsPerPage=10`;
        const response = await gate(() =>
          fetcher(url, {
            timeoutMs: config.fetchTimeoutMs,
            maxBytes: config.maxResponseBytes,
            headers: { accept: 'application/json', 'user-agent': PUBLIC_API_USER_AGENT },
          })
        );
        if (response.status === 401 || response.status === 403 || response.status === 429) {
          throw new LrError(ERROR_CODES.RATE_LIMITED, 'Hacker News rate-limited the query.');
        }
        if (response.status !== 200) {
          throw new LrError(ERROR_CODES.INTERNAL_SERVER_ERROR, `Hacker News mention lookup failed (HTTP ${response.status}).`);
        }
        const data = JSON.parse(String(response.body ?? '{}'));
        return (data?.hits ?? [])
          .filter(Boolean)
          .map((hit) => ({
            title: String(hit.title ?? hit.story_title ?? ''),
            text: `${hit.title ?? ''} ${hit.story_text ?? ''} ${hit.comment_text ?? ''} ${hit.url ?? ''}`.slice(0, 1200),
            url: hit.url ?? '',
            provider: 'hacker-news',
          }));
      },
    },
    {
      name: 'duckduckgo',
      async search(query) {
        const url = `${config.mentions.duckDuckGo}?q=${encodeURIComponent(query)}&format=json&no_redirect=1&no_html=1`;
        const response = await gate(() =>
          fetcher(url, {
            timeoutMs: config.fetchTimeoutMs,
            maxBytes: config.maxResponseBytes,
            headers: { accept: 'application/json', 'user-agent': PUBLIC_API_USER_AGENT },
          })
        );
        if (response.status === 401 || response.status === 429 || response.status === 403) {
          throw new LrError(ERROR_CODES.RATE_LIMITED, 'DuckDuckGo refused the mention query.');
        }
        if (response.status !== 200) {
          throw new LrError(ERROR_CODES.INTERNAL_SERVER_ERROR, `DuckDuckGo mention lookup failed (HTTP ${response.status}).`);
        }
        const data = JSON.parse(String(response.body ?? '{}'));
        return (data?.RelatedTopics ?? [])
          .filter(Boolean)
          .map((topic) => ({
            title: String(topic.Text ?? '').slice(0, 200),
            text: `${topic.FirstURL ?? ''} ${topic.Text ?? ''}`.slice(0, 1200),
            url: topic.FirstURL ?? '',
            provider: 'duckduckgo',
          }));
      },
    },
    {
      name: 'github',
      async search(query) {
        const url = `https://api.github.com/search/repositories?q=${encodeURIComponent(query)}&per_page=8`;
        const response = await gate(() =>
          fetcher(url, {
            timeoutMs: config.fetchTimeoutMs,
            maxBytes: config.maxResponseBytes,
            headers: { accept: 'application/vnd.github+json', 'user-agent': PUBLIC_API_USER_AGENT },
          })
        );
        if (response.status === 401 || response.status === 429 || response.status === 403) {
          throw new LrError(ERROR_CODES.RATE_LIMITED, 'GitHub search rate-limited.');
        }
        if (response.status !== 200) {
          throw new LrError(ERROR_CODES.INTERNAL_SERVER_ERROR, `GitHub lookup failed (HTTP ${response.status}).`);
        }
        const data = JSON.parse(String(response.body ?? '{}'));
        return (data?.items ?? [])
          .filter(Boolean)
          .map((repo) => ({
            title: String(repo.full_name ?? repo.name ?? ''),
            text: `${repo.full_name ?? ''} ${repo.description ?? ''} ${repo.homepage ?? ''}`.slice(0, 1200),
            url: repo.homepage && /^https?:\/\//i.test(repo.homepage) ? repo.homepage : '',
            provider: 'github',
          }));
      },
    },
    {
      name: 'wikipedia',
      async search(query) {
        const cleanQuery = String(query || '')
          .replace(/\b(?:new (?:website|domain|site)|OR|moved to|rebranded)\b/gi, ' ')
          .replace(/"+/g, '')
          .replace(/\s+/g, ' ')
          .trim() || String(query || '');
        const url = `https://en.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(cleanQuery)}&format=json&utf8=1&srlimit=5`;
        const response = await gate(() =>
          fetcher(url, {
            timeoutMs: config.fetchTimeoutMs,
            maxBytes: config.maxResponseBytes,
            headers: { accept: 'application/json', 'user-agent': PUBLIC_API_USER_AGENT },
          })
        );
        if (response.status === 401 || response.status === 403 || response.status === 429) {
          throw new LrError(ERROR_CODES.RATE_LIMITED, 'Wikipedia rate-limited the query.');
        }
        if (response.status !== 200) {
          throw new LrError(ERROR_CODES.INTERNAL_SERVER_ERROR, `Wikipedia lookup failed (HTTP ${response.status}).`);
        }
        const data = JSON.parse(String(response.body ?? '{}'));
        const items = (data?.query?.search ?? []).filter(Boolean);
        let extractText = '';
        if (items.length > 0 && items[0]?.pageid) {
          try {
            const exUrl = `https://en.wikipedia.org/w/api.php?action=query&prop=extracts&exintro=1&explaintext=1&pageids=${encodeURIComponent(String(items[0].pageid))}&format=json`;
            const exRes = await gate(() =>
              fetcher(exUrl, {
                timeoutMs: config.fetchTimeoutMs,
                maxBytes: config.maxResponseBytes,
                headers: { accept: 'application/json', 'user-agent': PUBLIC_API_USER_AGENT },
              })
            );
            if (exRes.status === 200) {
              const exJson = JSON.parse(String(exRes.body ?? '{}'));
              extractText = String(exJson?.query?.pages?.[String(items[0].pageid)]?.extract ?? '').slice(0, 3500);
            }
          } catch {}
        }
        return items.map((item, idx) => ({
          title: String(item.title ?? ''),
          text: `${item.title ?? ''} ${String(item.snippet ?? '').replace(/<[^>]+>/g, ' ')} ${idx === 0 ? extractText : ''}`.slice(0, 3800),
          url: '',
          provider: 'wikipedia',
        }));
      },
    },
  ];

  return {
    sources: sources.map((source) => source.name),

    /**
     * Queries every source; a failing source degrades to a warning, never
     * blocks the others. @returns {Promise<{ results: Array, providers: Array }>}
     */
    async search(query) {
      const cacheKey = `q:${String(query || '').trim().toLowerCase()}`;
      const cached = queryCache.get(cacheKey);
      if (cached) return cached;
      if (inFlightQueries.has(cacheKey)) return inFlightQueries.get(cacheKey);

      const pending = (async () => {
        const results = [];
        const usedProviders = [];
        const seen = new Set();
        await Promise.allSettled(sources.map(async (source) => {
          const mentions = await source.search(query);
          for (const mention of mentions) {
            for (const target of targetUrlsFromMention(mention)) {
              const key = target.host;
              if (seen.has(key)) continue;
              seen.add(key);
              results.push({
                url: target.url,
                title: mention.title,
                snippet: mention.text,
                provider: mention.provider,
                source: 'web_mention',
              });
            }
          }
          usedProviders.push(source.name);
        }));
        const out = { results, providers: usedProviders };
        if (usedProviders.length > 0) queryCache.set(cacheKey, out);
        return out;
      })();

      inFlightQueries.set(cacheKey, pending);
      try {
        return await pending;
      } finally {
        inFlightQueries.delete(cacheKey);
      }
    },

    /**
     * Queries built from the original site's identity: exact title plus a
     * "where does X live now" phrasing. Strips query/fragment/credentials first.
     */
    buildQueries(identity, originalUrl = '') {
      const queries = [];
      const title = (identity?.title ?? '').replace(/\s*[|–—-]\s*[^|–—-]{2,}$/, '').trim();
      const safeUrl = stripUrlForPublicApi(originalUrl);
      const host = hostOfUrl(safeUrl || originalUrl);
      const brand = host ? host.split('.')[0] : '';

      if (title && title.length >= 3) {
        queries.push(`"${title}" new website`);
        queries.push(`"${title}" moved to`);
      }
      if (host && queries.length < 3) {
        queries.push(host);
      }
      if (brand && brand.length >= 3 && brand.toLowerCase() !== title.toLowerCase()) {
        queries.push(`${brand} new domain OR moved to`);
      }
      return queries.slice(0, 3);
    },

    /**
     * Queries public TLS Certificate Transparency logs (crt.sh) for sibling
     * domains that share a certificate with the dead domain.
     */
    async lookupCertSiblings(domain) {
      const targetReg = registrableDomain(String(domain || '').toLowerCase());
      if (!targetReg || /\.(?:example|invalid|test|localhost|local)$/i.test(targetReg)) return [];
      const cached = certCache.get(targetReg);
      if (cached) return cached;
      if (inFlightCerts.has(targetReg)) return inFlightCerts.get(targetReg);

      const pending = (async () => {
        try {
          const url = `https://crt.sh/?q=${encodeURIComponent(targetReg)}&output=json`;
          const response = await gate(() =>
            fetcher(url, {
              timeoutMs: Math.min(config.fetchTimeoutMs ?? 5000, 5000),
              maxBytes: Math.min(config.maxResponseBytes ?? 2 * 1024 * 1024, 1024 * 1024),
              headers: { accept: 'application/json', 'user-agent': PUBLIC_API_USER_AGENT },
            })
          );
          if (response.status !== 200) return [];
          const rows = JSON.parse(String(response.body ?? '[]'));
          if (!Array.isArray(rows)) return [];
          const siblings = new Map();
          for (const row of rows.slice(0, 40)) {
            for (const rawLine of String(row?.name_value ?? '').split(/\s+/)) {
              const cleanHost = rawLine.trim().toLowerCase().replace(/^\*\./, '');
              if (!cleanHost || cleanHost.includes('*') || !cleanHost.includes('.')) continue;
              if (isPlatformHost(cleanHost) || isInfraHost(cleanHost) || SHARED_CERT_INFRA_PATTERN.test(cleanHost)) continue;
              const reg = registrableDomain(cleanHost);
              if (!reg || reg === targetReg || siblings.has(reg)) continue;
              siblings.set(reg, `https://${reg}/`);
              if (siblings.size >= 4) break;
            }
            if (siblings.size >= 4) break;
          }
          const out = [...siblings.values()];
          certCache.set(targetReg, out);
          return out;
        } catch {
          return [];
        }
      })();

      inFlightCerts.set(targetReg, pending);
      try {
        return await pending;
      } finally {
        inFlightCerts.delete(targetReg);
      }
    },
  };
}
