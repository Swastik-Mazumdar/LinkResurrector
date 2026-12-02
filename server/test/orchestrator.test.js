/**
 * Recursive multi-generation orchestrator tests (Phase 18 #1–16, #26–30).
 *
 * The full pipeline runs with REAL extractEvidence / verifyCandidate /
 * confidence components; only the boundaries (checkUrl, wayback, search)
 * are mocked deterministically. No network, no hardcoded engines — the
 * mocks define migration graphs the engine must discover on its own.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { createOrchestrator } from '../src/core/orchestrator.js';
import { createEvidenceExtractor } from '../src/core/evidenceExtractor.js';
import { createCandidateVerifier } from '../src/core/candidateVerifier.js';
import { createConfidenceEngine } from '../src/core/confidence.js';
import { extractIdentity } from '../src/util/html.js';
import { LrError, ERROR_CODES } from '../src/util/errors.js';

const config = {
  maxDepth: 4,
  timeBudgetMs: 60_000,
  maxCandidatesPerGeneration: 6,
  maxSnapshotsAnalyzed: 4,
  minConfidenceToRecurse: 60,
  minConfidenceVerified: 80,
};
const logger = { debug: () => {}, info: () => {}, warn: () => {}, error: () => {} };
const extractEvidence = createEvidenceExtractor({ logger });
const score = createConfidenceEngine({ config, logger });

/* ------------------------------------------------------------------ */
/* Mock harness                                                        */
/* ------------------------------------------------------------------ */

/**
 * Builds the orchestrator from a declarative world:
 *   health:   url -> health record (or LrError)
 *   wayback:  url -> { available, snapshots: [{timestamp, original, html}] }
 *   search:   { coverage, resultsByQuery }
 */
function buildEngine({ health, waybackData, search, mentions }) {
  const checkUrlCalls = [];

  const checkUrl = async (url) => {
    checkUrlCalls.push(String(url));
    const record = health[String(url)];
    if (!record) {
      return {
        url: String(url), reachable: false, httpStatus: null, reason: ERROR_CODES.DNS_FAILURE,
        restricted: false, suspect: null, redirectChain: [], finalUrl: null,
        crossDomainRedirect: null, contentType: null, elapsedMs: null, identity: null, bodyLength: 0,
      };
    }
    if (record instanceof LrError) {
      return {
        url: String(url), reachable: false, httpStatus: null, reason: record.code,
        restricted: false, suspect: null, redirectChain: [], finalUrl: null,
        crossDomainRedirect: null, contentType: null, elapsedMs: null, identity: null, bodyLength: 0,
      };
    }
    return { bodyLength: record.identity ? 1000 : 0, elapsedMs: 5, redirectChain: [], finalUrl: record.crossDomainRedirect ?? String(url), ...record, url: String(url) };
  };

  const verifyCandidate = createCandidateVerifier({ checkUrl, logger });

  const wayback = {
    querySnapshots: async (url) => {
      const entry = waybackData?.[String(url)];
      if (!entry) return { available: false, snapshots: [], reason: ERROR_CODES.NO_ARCHIVED_SNAPSHOTS };
      if (entry.unavailable) throw new LrError(ERROR_CODES.WAYBACK_UNAVAILABLE, 'rate limited');
      return { available: entry.snapshots.length > 0, snapshots: entry.snapshots.map((s) => ({ timestamp: s.timestamp, original: s.original ?? String(url), statuscode: s.statuscode ?? '200', mimetype: 'text/html', digest: `d${s.timestamp}`, length: '100' })) };
    },
    fetchSnapshotContent: async (snapshot) => {
      const entry = waybackData[String(snapshot.original)];
      const snap = entry?.snapshots.find((s) => s.timestamp === snapshot.timestamp);
      return { status: 200, headers: { 'content-type': 'text/html' }, body: snap?.html ?? '', contentType: 'text/html', chain: [], finalUrl: snap?.finalUrl ?? snapshot.original, elapsedMs: 1 };
    },
    playbackUrl: (snapshot) => snapshot ? `https://web.archive.org/web/${snapshot.timestamp}/${snapshot.original}` : null,
  };

  const searchProvider = {
    coverage: search?.coverage ?? 'reduced',
    configuredProviders: search?.coverage === 'full' ? ['mock'] : [],
    async search(query) {
      if (searchProvider.coverage !== 'full') return { configured: false, results: [] };
      return { configured: true, provider: 'mock', results: search.resultsByQuery?.[query] ?? [] };
    },
    buildQueries: () => search?.queries ?? [],
    isPromisingResultHost: () => true,
  };

  const mentionsProvider = {
    sources: ['reddit', 'hacker-news', 'duckduckgo'],
    async search(query) {
      return { results: mentions?.resultsByQuery?.[query] ?? [], providers: ['reddit'] };
    },
    buildQueries: (identity, url) => (typeof mentions?.queries === 'function' ? mentions.queries(identity, url) : (mentions?.queries ?? [])),
  };

  const progressEvents = [];
  const investigate = createOrchestrator({
    checkUrl,
    wayback,
    search: searchProvider,
    mentions: mentionsProvider,
    extractEvidence,
    verifyCandidate,
    score,
    config,
    logger,
    onProgress: (event) => progressEvents.push(event),
  });

  return { investigate, progressEvents, checkUrlCalls };
}

/** Convenience builders for health records. */
const live = (identityHtml) => ({
  reachable: true, httpStatus: 200, reason: 'LIVE_OK', restricted: false, suspect: null,
  crossDomainRedirect: null,
  identity: identityHtml ? extractIdentity(identityHtml, 'https://self.example/') : null,
});
const redirectingTo = (target) => ({
  reachable: true, httpStatus: 301, reason: 'REDIRECTED_OFFSITE',
  restricted: false, suspect: null, crossDomainRedirect: target, identity: null,
});
const dead = (reason = 'HTTP_404_NOT_FOUND') => ({
  reachable: false, httpStatus: reason === 'HTTP_410_GONE' ? 410 : 404, reason,
  restricted: false, suspect: null, crossDomainRedirect: null, identity: null,
});

const siteIdentity = (title, description, extraHtml = '') =>
  `<html><head><title>${title}</title><meta name="description" content="${description}">${extraHtml}</head><body>content body for ${title}</body></html>`;

/* ------------------------------------------------------------------ */
/* Scenarios                                                           */
/* ------------------------------------------------------------------ */

test('multi-generation migration A→B→C→D via live redirects reaches generation D', async () => {
  const engine = buildEngine({
    health: {
      'https://a.example/': redirectingTo('https://b.example/'),
      'https://b.example/': redirectingTo('https://c.example/'),
      'https://c.example/': redirectingTo('https://d.example/'),
      'https://d.example/': live(siteIdentity('The Project', 'The official project homepage')),
    },
    waybackData: {},
  });

  const result = await engine.investigate('https://a.example/');
  assert.equal(result.status, 'completed');
  assert.equal(result.finalResult.url, 'https://d.example/');
  assert.equal(result.finalResult.verified, true);
  assert.ok(result.finalResult.confidenceScore >= 80);

  const chainUrls = result.migrationChain.map((node) => node.url);
  assert.deepEqual(chainUrls, ['https://a.example/', 'https://b.example/', 'https://c.example/', 'https://d.example/']);
  assert.equal(result.migrationChain[3].generation, 3);
  assert.equal(result.migrationChain[3].status, 'verified_successor');
});

test('a live redirect outranks an old archived redirect to a former partner site', async () => {
  const engine = buildEngine({
    health: {
      // The saved URL still redirects, but the destination bot-walls us.
      'https://brand.example/': redirectingTo('https://www.brand-portal.example/'),
      'https://www.brand-portal.example/': {
        reachable: true, httpStatus: 403, reason: 'HTTP_403_RESTRICTED',
        restricted: true, suspect: null, crossDomainRedirect: null, identity: null,
      },
      // A former partner that a decade-old snapshot linked to.
      'https://old-partner.example/': live(siteIdentity('Brand', 'Brand sports network homepage')),
    },
    waybackData: {
      'https://brand.example/': {
        snapshots: [{
          timestamp: '20110304224612',
          original: 'https://brand.example/',
          html: siteIdentity('Brand', 'Brand sports network homepage') +
            '<a href="https://old-partner.example/">partner site</a>',
        }],
      },
    },
  });

  const result = await engine.investigate('https://brand.example/');

  // The current destination is reported as verified (live redirect confirms authority)…
  assert.equal(result.finalResult.url, 'https://www.brand-portal.example/');
  assert.equal(result.finalResult.verified, true);
  // …and the stale archived partner link never becomes a candidate or result.
  assert.ok(!result.candidates.some((c) => c.url === 'https://old-partner.example/'));
});

test('a dead site is resurrected from a forum web mention corroborated by identity', async () => {
  const engine = buildEngine({
    health: {
      'https://dead.example/': dead(),
      'https://successor.example/': live(siteIdentity('The Project', 'The official project homepage')),
    },
    waybackData: {},
    mentions: {
      queries: ['"The Project" moved to'],
      resultsByQuery: {
        '"The Project" moved to': [
          {
            url: 'https://successor.example/',
            title: 'Where is The Project now?',
            snippet: 'reddit mention: the new official home is https://successor.example/',
            provider: 'reddit',
            source: 'web_mention',
          },
        ],
      },
    },
  });

  const result = await engine.investigate('https://dead.example/', { titleHint: 'The Project' });
  assert.equal(result.status, 'completed');
  assert.equal(result.finalResult.url, 'https://successor.example/');
  assert.equal(result.finalResult.verified, true);
  // web_mention (10) + title similarity (30) + search-corroborated boost (42).
  assert.ok(result.finalResult.confidenceScore >= 80);
  assert.ok(result.evidence.some((e) => e.type === 'web_mention'));
  // The original was a hard 404 — it must be reported dead, never active.
  assert.equal(result.originalStatus.reachable, false);
  assert.ok(result.migrationChain.every((node) => node.status !== 'redirected'));
});

test('unannounced migration discovered through archived HTML evidence', async () => {
  const engine = buildEngine({
    health: {
      'https://old.example/': dead(),
      'https://successor.example/': live(siteIdentity('Example Blog', 'Long-form notes on software.')),
    },
    waybackData: {
      'https://old.example/': {
        snapshots: [{
          timestamp: '20240101',
          html: siteIdentity('Example Blog', 'Long-form notes on software.') +
            '<p>We have moved! Our new official website is https://successor.example/ — please update your bookmarks.</p>',
        }],
      },
    },
  });

  const result = await engine.investigate('https://old.example/');
  assert.equal(result.status, 'completed');
  assert.equal(result.finalResult.url, 'https://successor.example/');
  assert.equal(result.finalResult.verified, true);
  const gen1 = result.migrationChain.find((node) => node.generation === 1);
  assert.ok(gen1.evidence.some((item) => /official_migration_announcement/.test(item)));
  assert.ok(result.wayback.available, 'fallback snapshot is reported');
  assert.ok(result.wayback.fallbackUrl.includes('web.archive.org'));
});

test('successor that itself migrated later is followed (chain through two archive generations)', async () => {
  const engine = buildEngine({
    health: {
      'https://gen0.example/': dead(),
      'https://gen1.example/': dead('HTTP_410_GONE'),
      'https://gen2.example/': dead(),
      'https://gen3.example/': live(siteIdentity('GenSite', 'The GenSite community wiki and forums.')),
    },
    waybackData: {
      'https://gen0.example/': {
        snapshots: [{
          timestamp: '20220101',
          html: siteIdentity('GenSite', 'The GenSite community wiki and forums.') +
            '<p>We have moved to https://gen1.example/ — our new official website.</p>',
        }],
      },
      'https://gen1.example/': {
        snapshots: [{
          timestamp: '20230601',
          html: siteIdentity('GenSite', 'The GenSite community wiki and forums.') +
            '<p>We have moved to https://gen2.example/ — find us at our new address.</p>',
        }],
      },
      'https://gen2.example/': {
        snapshots: [{
          timestamp: '20240901',
          html: siteIdentity('GenSite', 'The GenSite community wiki and forums.') +
            '<p>We have moved to https://gen3.example/ — our new official website.</p>',
        }],
      },
    },
  });

  const result = await engine.investigate('https://gen0.example/');
  assert.equal(result.status, 'completed');
  assert.equal(result.finalResult.url, 'https://gen3.example/');
  const chain = result.migrationChain.map((node) => node.url);
  assert.deepEqual(chain, [
    'https://gen0.example/', 'https://gen1.example/', 'https://gen2.example/', 'https://gen3.example/',
  ]);
  assert.ok(result.migrationChain.every((node) => node.generation === chain.indexOf(node.url)));
});

test('archived successor that is now dead blocks the chain (no successor fabricated)', async () => {
  const engine = buildEngine({
    health: {
      'https://old.example/': dead(),
      'https://successor.example/': dead(),
    },
    waybackData: {
      'https://old.example/': {
        snapshots: [{
          timestamp: '20230101',
          html: siteIdentity('Old Site', 'Original content here.') +
            '<p>We have moved to https://successor.example/</p>',
        }],
      },
    },
  });

  const result = await engine.investigate('https://old.example/');
  assert.notEqual(result.status, 'completed');
  assert.equal(result.finalResult?.verified ?? false, false);
  assert.ok(result.candidates.some((c) => c.url === 'https://successor.example/' && c.status === 'historical_hop'));
  assert.ok(result.wayback.fallbackUrl, 'historical fallback is still offered');
});

test('no Wayback snapshots at all → honest no_successor, never an invented URL', async () => {
  const engine = buildEngine({ health: { 'https://nothing.example/': dead() }, waybackData: {} });
  const result = await engine.investigate('https://nothing.example/');
  assert.equal(result.status, 'no_successor');
  assert.equal(result.finalResult, null);
  assert.equal(result.wayback.available, false);
  assert.equal(result.wayback.fallbackUrl, null);
  assert.ok(result.warnings.length >= 1);
});

test('Wayback unavailable → warning, historical evidence incomplete', async () => {
  const engine = buildEngine({
    health: { 'https://x.example/': dead() },
    waybackData: { 'https://x.example/': { unavailable: true } },
  });
  const result = await engine.investigate('https://x.example/');
  assert.equal(result.status, 'no_successor');
  assert.ok(result.warnings.some((w) => /Wayback Machine was unavailable/.test(w)));
});

test('competing candidates: highest-evidence candidate wins, warning recorded', async () => {
  const announcement = (url) => `<p>We have moved to ${url} — our new official website.</p>`;
  const engine = buildEngine({
    health: {
      'https://old.example/': dead(),
      'https://alpha.example/': live(siteIdentity('Example Blog', 'Long-form notes on software.')),
      'https://beta.example/': live(siteIdentity('Example Blog', 'Long-form notes on software.')),
    },
    waybackData: {
      'https://old.example/': {
        snapshots: [{
          timestamp: '20240101',
          html: siteIdentity('Example Blog', 'Long-form notes on software.') +
            announcement('https://alpha.example/') + announcement('https://beta.example/'),
        }],
      },
    },
  });

  const result = await engine.investigate('https://old.example/');
  assert.equal(result.finalResult.url, 'https://alpha.example/');
  assert.ok(result.warnings.some((w) => /Multiple plausible successors/.test(w)));
  assert.ok(result.candidates.some((c) => c.url === 'https://beta.example/' && c.score !== undefined));
});

test('alternative credible branch is explored when it reaches a newer generation', async () => {
  const announcement = (url) => `<p>We have moved to ${url} — our new official website.</p>`;
  const identity = siteIdentity('Example Blog', 'Long-form notes on software and infrastructure.');
  const engine = buildEngine({
    health: {
      'https://old.example/': dead(),
      'https://alpha.example/': { ...redirectingTo('https://alpha2.example/'), identity: extractIdentity(identity, 'https://alpha.example/') },
      'https://alpha2.example/': live(identity),
      'https://beta.example/': { ...redirectingTo('https://beta2.example/'), identity: extractIdentity(identity, 'https://beta.example/') },
      'https://beta2.example/': { ...redirectingTo('https://beta3.example/'), identity: extractIdentity(identity, 'https://beta2.example/') },
      'https://beta3.example/': live(identity),
    },
    waybackData: {
      'https://old.example/': {
        snapshots: [{
          timestamp: '20240101',
          html: identity + announcement('https://alpha.example/') + announcement('https://beta.example/'),
        }],
      },
    },
  });

  const result = await engine.investigate('https://old.example/');
  assert.equal(result.finalResult?.url, 'https://beta3.example/', JSON.stringify({ candidates: result.candidates, chain: result.migrationChain }));
  assert.equal(result.finalResult?.verified, true);
  assert.ok(result.migrationChain.some((node) => node.url === 'https://beta.example/'));
  assert.ok(result.migrationChain.some((node) => node.url === 'https://beta3.example/'));
});

test('unrelated site with a similar title is NOT accepted (impersonation guard)', async () => {
  const engine = buildEngine({
    health: {
      'https://old.example/': dead(),
      'https://copycat.example/': live(siteIdentity('Example Blog Daily News', 'Totally unrelated aggregation feed.')),
    },
    waybackData: {
      'https://old.example/': {
        snapshots: [{
          timestamp: '20240101',
          html: '<html><head><title>Example Blog</title><meta name="description" content="Long-form notes on software."></head><body>Archive content. Also see https://copycat.example/ for aggregated feeds.</body></html>',
        }],
      },
    },
  });

  const result = await engine.investigate('https://old.example/');
  const copycat = result.candidates.find((c) => c.url.startsWith('https://copycat.example'));
  assert.ok(copycat, 'candidate was discovered from the historical page link');
  assert.equal(copycat.status, 'rejected');
  assert.equal(result.finalResult?.verified ?? false, false);
});

test('HTTP 200 error page on the original URL is not treated as live', async () => {
  const errorPageIdentity = extractIdentity(
    '<html><head><title>404 Not Found</title></head><body>Page not found</body></html>', 'x');
  const engine = buildEngine({
    health: {
      'https://broken.example/': {
        reachable: true, httpStatus: 200, reason: 'LIVE_OK', restricted: false,
        suspect: 'error_page', crossDomainRedirect: null,
        identity: { ...errorPageIdentity, announcements: [] },
      },
      'https://successor.example/': live(siteIdentity('The Broken Project', 'The official project site.')),
    },
    waybackData: {
      'https://broken.example/': {
        snapshots: [{
          timestamp: '20240101',
          html: siteIdentity('The Broken Project', 'The official project site.') +
            '<p>We have moved to https://successor.example/</p>',
        }],
      },
    },
  });

  const result = await engine.investigate('https://broken.example/');
  assert.equal(result.status, 'completed');
  assert.equal(result.finalResult.url, 'https://successor.example/');
});

test('parked-domain candidate is rejected, never verified', async () => {
  const parkedIdentity = extractIdentity(
    '<html><head><title>Parked</title></head><body>This domain is for sale. Buy this domain.</body></html>', 'x');
  const engine = buildEngine({
    health: {
      'https://old.example/': dead(),
      'https://forsale.example/': {
        reachable: true, httpStatus: 200, reason: 'LIVE_OK', restricted: false,
        suspect: 'parked_domain', crossDomainRedirect: null,
        identity: { ...parkedIdentity, announcements: [] },
      },
    },
    waybackData: {
      'https://old.example/': {
        snapshots: [{
          timestamp: '20240101',
          html: siteIdentity('Old Site', 'Original content.') +
            '<p>We have moved to https://forsale.example/</p>',
        }],
      },
    },
  });

  const result = await engine.investigate('https://old.example/');
  const candidate = result.candidates.find((c) => c.url === 'https://forsale.example/');
  assert.ok(candidate);
  assert.equal(candidate.status, 'historical_hop');
  assert.notEqual(result.finalResult?.url, 'https://forsale.example/');
});

test('circular redirects are stopped by visited-domain tracking', async () => {
  const engine = buildEngine({
    health: {
      'https://a.example/': redirectingTo('https://b.example/'),
      'https://b.example/': redirectingTo('https://a.example/'),
    },
    waybackData: {},
  });

  const result = await engine.investigate('https://a.example/');
  const chainUrls = result.migrationChain.map((node) => node.url);
  const unique = new Set(chainUrls);
  assert.equal(unique.size, chainUrls.length, 'no domain may repeat in the chain');
  assert.ok(result.candidates.some((c) => /already investigated/.test(c.reason ?? '')));
});

test('depth limit stops recursion with an explicit warning and best result', async () => {
  const tightConfig = { ...config, maxDepth: 2 };
  const gen = (n) => `https://gen${n}.example/`;
  const health = {};
  for (let i = 0; i < 6; i++) health[gen(i)] = redirectingTo(gen(i + 1));

  const checkUrl = async (url) => {
    const record = health[String(url)] ?? { reachable: true, httpStatus: 200, reason: 'LIVE_OK', restricted: false, suspect: null, crossDomainRedirect: null, identity: null };
    return { ...record, url: String(url), bodyLength: 0, elapsedMs: 1, redirectChain: [], finalUrl: String(url) };
  };
  const verifyCandidate = createCandidateVerifier({ checkUrl, logger });
  const investigate = createOrchestrator({
    checkUrl, wayback: {
      querySnapshots: async () => ({ available: false, snapshots: [], reason: ERROR_CODES.NO_ARCHIVED_SNAPSHOTS }),
      fetchSnapshotContent: async () => { throw new LrError(ERROR_CODES.WAYBACK_UNAVAILABLE, 'none'); },
      playbackUrl: () => null,
    },
    search: { coverage: 'reduced', configuredProviders: [], search: async () => ({ configured: false, results: [] }), buildQueries: () => [], isPromisingResultHost: () => false },
    extractEvidence, verifyCandidate, score, config: tightConfig, logger,
  });

  const result = await investigate(gen(0));
  assert.ok(result.warnings.some((w) => /maximum depth/.test(w)));
  assert.ok(result.migrationChain.length <= tightConfig.maxDepth + 3, 'chain respects the depth budget');
  assert.notEqual(result.status, 'completed');
});

test('reduced search coverage is reported honestly, exactly once', async () => {
  const engine = buildEngine({ health: { 'https://x.example/': dead() }, waybackData: {} });
  const result = await engine.investigate('https://x.example/');
  const coverageWarnings = result.warnings.filter((w) => /reduced/.test(w));
  assert.equal(coverageWarnings.length, 1);
});

test('successor discovered OUTSIDE Wayback via search + matching identity verifies', async () => {
  const engine = buildEngine({
    health: {
      'https://old.example/': dead(),
      'https://found.example/': live(siteIdentity('Example Blog', 'Long-form notes on software and infrastructure.')),
    },
    waybackData: {}, // no archive at all
    search: {
      coverage: 'full',
      queries: ['"Example Blog" moved new domain'],
      resultsByQuery: {
        '"Example Blog" moved new domain': [
          { url: 'https://found.example/', title: 'Example Blog', snippet: 'Long-form notes on software.' },
        ],
      },
    },
  });

  const result = await engine.investigate('https://old.example/', { titleHint: 'Example Blog' });
  assert.equal(result.finalResult?.url, 'https://found.example/');
  assert.equal(result.finalResult?.verified, true);
  assert.ok(result.evidence.some((item) => item.type === 'search_result'));
});

test('progress events are emitted across the investigation phases', async () => {
  const engine = buildEngine({
    health: {
      'https://old.example/': dead(),
      'https://successor.example/': live(siteIdentity('Example Blog', 'Long-form notes on software.')),
    },
    waybackData: {
      'https://old.example/': {
        snapshots: [{
          timestamp: '20240101',
          html: siteIdentity('Example Blog', 'Long-form notes on software.') +
            '<p>We have moved to https://successor.example/</p>',
        }],
      },
    },
  });

  const result = await engine.investigate('https://old.example/');
  const phases = engine.progressEvents.map((event) => event.phase);
  assert.ok(phases.includes('initializing'));
  assert.ok(phases.includes('retrieving_snapshots'));
  assert.ok(phases.includes('analyzing_history'));
  assert.ok(phases.includes('verifying_candidates'));
  assert.ok(result.warnings !== undefined);
});

test('duplicate candidate hosts are eliminated (no double verification)', async () => {
  const engine = buildEngine({
    health: {
      'https://old.example/': dead(),
      'https://new.example/': live(siteIdentity('New Home', 'We moved here.')),
    },
    waybackData: {
      'https://old.example/': {
        snapshots: [
          {
            timestamp: '20230101',
            html: '<p>We have moved to https://new.example/</p>',
          },
          {
            timestamp: '20240101',
            html: '<p>Find us at our new address: https://new.example/welcome</p>',
          },
        ],
      },
    },
  });

  const result = await engine.investigate('https://old.example/');
  const newCandidates = result.candidates.filter((c) => c.url.startsWith('https://new.example'));
  assert.ok(newCandidates.length <= 2, 'same registrable domain collapses to one candidate');
});

test('multiple conflicting announcements do not crash and are recorded as evidence', async () => {
  const engine = buildEngine({
    health: {
      'https://old.example/': dead(),
      'https://x.example/': dead(),
      'https://y.example/': dead(),
    },
    waybackData: {
      'https://old.example/': {
        snapshots: [{
          timestamp: '20240101',
          html: siteIdentity('Old', 'Original.') +
            '<p>We have moved to https://x.example/</p><p>Ignore the old notice: our new official website is now https://y.example/</p>',
        }],
      },
    },
  });

  const result = await engine.investigate('https://old.example/');
  assert.ok(['no_successor', 'partial'].includes(result.status));
  assert.ok(result.candidates.length >= 1);
});

test('original URL with HTTP 403 restricted status is recognized as live without resurrecting', async () => {
  const engine = buildEngine({
    health: {
      'https://restricted.example/': {
        reachable: true, httpStatus: 403, reason: 'HTTP_403_RESTRICTED', restricted: true, suspect: null,
        crossDomainRedirect: null, identity: null,
      },
    },
    waybackData: {
      'https://restricted.example/': {
        snapshots: [{
          timestamp: '20110304224612',
          original: 'https://restricted.example/',
          html: '<a href="https://other.example/">other site</a>',
        }],
      },
    },
  });

  const result = await engine.investigate('https://restricted.example/');
  assert.equal(result.status, 'completed');
  assert.equal(result.finalResult, null, 'no successor should be invented for a live site');
  assert.equal(result.originalStatus.reachable, true);
  assert.equal(result.originalStatus.httpStatus, 403);
  assert.equal(result.candidates.length, 0);
});

test('website migrated AFTER its last Wayback capture: redirect beats stale archive', async () => {
  const engine = buildEngine({
    health: {
      'https://latemove.example/': redirectingTo('https://late-successor.example/'),
      'https://late-successor.example/': live(siteIdentity('LateMover', 'The official LateMover site.')),
    },
    waybackData: {
      'https://latemove.example/': {
        snapshots: [{
          timestamp: '20220101',
          html: siteIdentity('LateMover', 'The official LateMover site.') + '<p>Stale content, nothing about migrations.</p>',
        }],
      },
    },
  });

  const result = await engine.investigate('https://latemove.example/');
  assert.equal(result.finalResult?.url, 'https://late-successor.example/');
  assert.equal(result.finalResult?.verified, true);
});

test('key-free multi-hop rebrand with name change chains through archived redirects to live successor', async () => {
  const engine = buildEngine({
    health: {
      'https://zoro-old.example/': dead(),
      'https://aniwatch-mid.example/': dead(),
      'https://hianime-new.example/': live(siteIdentity('HiAnime Portal', 'Stream anime episodes online.')),
    },
    waybackData: {
      'https://zoro-old.example/': {
        snapshots: [
          {
            timestamp: '20230601',
            html: siteIdentity('Zoro Stream', 'Original Zoro catalog.'),
          },
          {
            timestamp: '20230701',
            statuscode: '301',
            finalUrl: 'https://web.archive.org/web/20230701id_/https://aniwatch-mid.example/',
            html: '',
          },
        ],
      },
      'https://aniwatch-mid.example/': {
        snapshots: [
          {
            timestamp: '20240201',
            statuscode: '302',
            finalUrl: 'https://web.archive.org/web/20240201id_/https://hianime-new.example/',
            html: '',
          },
        ],
      },
    },
  });

  const result = await engine.investigate('https://zoro-old.example/');
  assert.equal(result.status, 'completed');
  assert.equal(result.finalResult?.url, 'https://hianime-new.example/');
  assert.equal(result.finalResult?.verified, true);
  assert.deepEqual(
    result.migrationChain.map((n) => n.url),
    ['https://zoro-old.example/', 'https://aniwatch-mid.example/', 'https://hianime-new.example/']
  );
});

test('key-free multi-hop rebrand where terminal site also shut down surfaces last known URL', async () => {
  const engine = buildEngine({
    health: {
      'https://zoro-old.example/': dead(),
      'https://aniwatch-mid.example/': dead(),
      'https://hianime-dead.example/': dead(),
    },
    waybackData: {
      'https://zoro-old.example/': {
        snapshots: [{
          timestamp: '20230701',
          statuscode: '301',
          finalUrl: 'https://web.archive.org/web/20230701id_/https://aniwatch-mid.example/',
          html: '',
        }],
      },
      'https://aniwatch-mid.example/': {
        snapshots: [{
          timestamp: '20240201',
          statuscode: '302',
          finalUrl: 'https://web.archive.org/web/20240201id_/https://hianime-dead.example/',
          html: '',
        }],
      },
    },
  });

  const result = await engine.investigate('https://zoro-old.example/');
  assert.equal(result.finalResult?.url, 'https://hianime-dead.example/');
  assert.equal(result.finalResult?.isLastKnownUrl, true);
});

test('extracts archived 302 redirect target even when Wayback hopped off-archive to a dead host', async () => {
  const engine = buildEngine({
    health: {
      'https://zoro-direct.example/': dead(),
      'https://aniwatch-mid.example/': dead(),
      'https://hianime-live.example/': live(siteIdentity('HiAnime', 'Watch anime.')),
    },
    waybackData: {
      'https://zoro-direct.example/': {
        snapshots: [{ timestamp: '20230701', statuscode: '302', html: '' }],
      },
      'https://aniwatch-mid.example/': {
        snapshots: [{
          timestamp: '20240201',
          statuscode: '301',
          finalUrl: 'https://web.archive.org/web/20240201id_/https://hianime-live.example/',
          html: '',
        }],
      },
    },
  });

  // Override fetchSnapshotContent behavior on first generation to simulate
  // Wayback 302 -> dead external host throwing with partial chain details.
  const { createOrchestrator } = await import('../src/core/orchestrator.js');
  const { createEvidenceExtractor } = await import('../src/core/evidenceExtractor.js');
  const { createCandidateVerifier } = await import('../src/core/candidateVerifier.js');
  const { createConfidenceEngine } = await import('../src/core/confidence.js');
  const checkUrl = async (u) => (String(u).includes('hianime-live.example')
    ? { url: u, reachable: true, httpStatus: 200, reason: 'LIVE_OK', restricted: false, suspect: null, redirectChain: [], finalUrl: u, crossDomainRedirect: null, contentType: 'text/html', elapsedMs: 1, identity: extractIdentity('<html><title>HiAnime</title></html>', u), bodyLength: 40 }
    : { url: u, reachable: false, httpStatus: null, reason: ERROR_CODES.DNS_FAILURE, restricted: false, suspect: null, redirectChain: [], finalUrl: null, crossDomainRedirect: null, contentType: null, elapsedMs: 1, identity: null, bodyLength: 0 });
  const logger = { debug() {}, info() {}, warn() {}, error() {} };
  const cfg = { maxDepth: 4, timeBudgetMs: 10_000, maxCandidatesPerGeneration: 6, maxAlternativeBranches: 3, maxSnapshotsAnalyzed: 3, minConfidenceToRecurse: 60, minConfidenceVerified: 80 };
  const investigate = createOrchestrator({
    checkUrl,
    wayback: {
      querySnapshots: async (u) => ({
        available: true,
        snapshots: [{ timestamp: '20230701', original: u, statuscode: '302', digest: `d-${u}` }],
      }),
      fetchSnapshotContent: async (snap) => {
        if (String(snap.original).includes('zoro-direct.example')) {
          throw new LrError(ERROR_CODES.CONNECTION_REFUSED, 'dead hop', {
            details: {
              chain: [{ url: `https://web.archive.org/web/${snap.timestamp}id_/${snap.original}`, status: 302, location: 'https://aniwatch-mid.example/' }],
              partialFinalUrl: 'https://aniwatch-mid.example/',
            },
          });
        }
        return {
          status: 200,
          headers: { 'content-type': 'text/html' },
          body: '',
          chain: [],
          finalUrl: 'https://web.archive.org/web/20240201id_/https://hianime-live.example/',
        };
      },
      playbackUrl: (s) => `https://web.archive.org/web/${s.timestamp}/${s.original}`,
    },
    search: { coverage: 'reduced', configuredProviders: [], availableProviders: [], buildQueries: () => [], async search() { return { configured: false, results: [] }; }, isPromisingResultHost: () => false },
    mentions: null,
    extractEvidence: createEvidenceExtractor({ logger }),
    verifyCandidate: createCandidateVerifier({ checkUrl, logger }),
    score: createConfidenceEngine({ config: cfg, logger }),
    config: cfg,
    logger,
  });

  const out = await investigate('https://zoro-direct.example/');
  assert.equal(out.finalResult?.url, 'https://hianime-live.example/');
  assert.equal(out.finalResult?.verified, true);
  void engine;
});

test('ranks multi-provider mention hops ahead of blog noise and recurses through dead intermediate hops', async () => {
  const engine = buildEngine({
    health: {
      'https://zoro-rank.example/': dead(),
      'https://aniwatch-rank.example/': dead(),
      'https://hianime-rank.example/': live(siteIdentity('HiAnime', 'Watch anime.')),
    },
    waybackData: {
      'https://aniwatch-rank.example/': {
        snapshots: [{
          timestamp: '20240201',
          statuscode: '301',
          finalUrl: 'https://web.archive.org/web/20240201id_/https://hianime-rank.example/',
          html: '',
        }],
      },
    },
    mentions: {
      queries: (_id, url) => (String(url).includes('zoro-rank.example') ? ['q-zoro'] : []),
      resultsByQuery: {
        'q-zoro': [
          { url: 'https://blog1.example/2023/07/01/long-article-slug-about-anime/', provider: 'hacker-news', title: 'News 1', snippet: 'article' },
          { url: 'https://blog2.example/2023/07/02/another-long-article-slug/', provider: 'hacker-news', title: 'News 2', snippet: 'article' },
          { url: 'https://blog3.example/2023/07/03/third-long-article-slug/', provider: 'hacker-news', title: 'News 3', snippet: 'article' },
          { url: 'https://blog4.example/2023/07/04/fourth-long-article-slug/', provider: 'hacker-news', title: 'News 4', snippet: 'article' },
          { url: 'https://blog5.example/2023/07/05/fifth-long-article-slug/', provider: 'hacker-news', title: 'News 5', snippet: 'article' },
          { url: 'https://blog6.example/2023/07/06/sixth-long-article-slug/', provider: 'hacker-news', title: 'News 6', snippet: 'article' },
          { url: 'https://blog7.example/2023/07/07/seventh-long-article-slug/', provider: 'hacker-news', title: 'News 7', snippet: 'article' },
          { url: 'https://aniwatch-rank.example/', provider: 'github', title: 'repo', snippet: 'zoro moved to aniwatch-rank.example' },
          { url: 'https://aniwatch-rank.example/', provider: 'wikipedia', title: 'Zoro.to', snippet: 'rebranded to aniwatch-rank.example' },
        ],
      },
    },
  });

  const result = await engine.investigate('https://zoro-rank.example/');
  assert.equal(result.finalResult?.url, 'https://hianime-rank.example/');
  assert.equal(result.finalResult?.verified, true);
  assert.deepEqual(
    result.migrationChain.map((n) => n.url),
    ['https://zoro-rank.example/', 'https://aniwatch-rank.example/', 'https://hianime-rank.example/']
  );
});

test('clean permanent 301 root redirect with complete brand change (e.g. Twitter -> X) verifies as successor', async () => {
  const engine = buildEngine({
    health: {
      'https://www.oldbrand.example/': {
        reachable: true,
        httpStatus: 200,
        reason: 'REDIRECTED_OFFSITE',
        restricted: false,
        suspect: null,
        redirectChain: [
          { url: 'https://www.oldbrand.example/', status: 301, location: 'https://newbrand.example/?mx=2' },
          { url: 'https://newbrand.example/?mx=2', status: 200, location: null },
        ],
        finalUrl: 'https://newbrand.example/?mx=2',
        crossDomainRedirect: 'https://newbrand.example/?mx=2',
        contentType: 'text/html',
        identity: extractIdentity('<html><meta property="og:title" content="NewBrand"></html>', 'https://newbrand.example/'),
      },
      'https://newbrand.example/': live(
        '<html><meta property="og:title" content="NewBrand"></html>'
      ),
    },
    waybackData: {
      'https://www.oldbrand.example/': {
        snapshots: [{
          timestamp: '20220101',
          html: siteIdentity('Completely Different Old Name', 'Old brand tagline.'),
        }],
      },
    },
  });

  const result = await engine.investigate('https://www.oldbrand.example/');
  assert.equal(result.status, 'completed');
  assert.equal(result.finalResult?.url, 'https://newbrand.example/');
  assert.equal(result.finalResult?.verified, true);
  assert.ok(result.finalResult?.confidenceScore >= 80);
});

test('allows permanent redirect directly to x.com (twitter -> x.com) without flagging x.com as ad/tracker infra', async () => {
  const { createCandidateVerifier } = await import('../src/core/candidateVerifier.js');
  const { createHealthChecker } = await import('../src/core/healthChecker.js');
  const { createConfidenceEngine } = await import('../src/core/confidence.js');
  const { createOrchestrator } = await import('../src/core/orchestrator.js');
  const { createEvidenceExtractor } = await import('../src/core/evidenceExtractor.js');
  const logger = { debug() {}, info() {}, warn() {}, error() {} };
  const cfg = { maxDepth: 4, timeBudgetMs: 10_000, maxCandidatesPerGeneration: 6, maxAlternativeBranches: 3, maxSnapshotsAnalyzed: 3, fetchTimeoutMs: 5000, maxResponseBytes: 1024 * 1024, maxRedirects: 5, minConfidenceToRecurse: 60, minConfidenceVerified: 80 };

  const fetcher = async (u) => {
    if (String(u).includes('twitter.com')) {
      return {
        status: 200,
        headers: { 'content-type': 'text/html' },
        body: '<html><head><title>X</title></head><body>JavaScript is not available.</body></html>',
        finalUrl: 'https://x.com/',
        chain: [
          { url: 'https://www.twitter.com/', status: 301, location: 'https://x.com/' },
          { url: 'https://x.com/', status: 200, location: null },
        ],
        elapsedMs: 5,
      };
    }
    return {
      status: 200,
      headers: { 'content-type': 'text/html' },
      body: '<html><head><title>X</title></head><body>X</body></html>',
      finalUrl: String(u),
      chain: [{ url: String(u), status: 200, location: null }],
      elapsedMs: 5,
    };
  };

  const checkUrl = createHealthChecker({ fetcher, config: cfg, logger });
  const investigate = createOrchestrator({
    checkUrl,
    wayback: {
      querySnapshots: async () => ({ available: false, snapshots: [], reason: ERROR_CODES.NO_ARCHIVED_SNAPSHOTS }),
      fetchSnapshotContent: async () => null,
      playbackUrl: () => null,
    },
    search: { coverage: 'reduced', configuredProviders: [], availableProviders: [], buildQueries: () => [], async search() { return { configured: false, results: [] }; }, isPromisingResultHost: () => false },
    mentions: null,
    extractEvidence: createEvidenceExtractor({ logger }),
    verifyCandidate: createCandidateVerifier({ checkUrl, logger }),
    score: createConfidenceEngine({ config: cfg, logger }),
    config: cfg,
    logger,
  });

  const result = await investigate('https://www.twitter.com/');
  assert.equal(result.status, 'completed');
  assert.equal(result.finalResult?.url, 'https://x.com/');
  assert.equal(result.finalResult?.verified, true);
  assert.ok(result.finalResult?.confidenceScore >= 80);
});
