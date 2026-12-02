/** Evidence extraction tests (Phase 5) — deterministic HTML fixtures. */

import test from 'node:test';
import assert from 'node:assert/strict';
import { createEvidenceExtractor } from '../src/core/evidenceExtractor.js';
import { extractIdentity, sanitizeText, isInfraHost } from '../src/util/html.js';

const extractEvidence = createEvidenceExtractor({ logger: { debug: () => {} } });

test('extractIdentity reads title, description, canonical, og:url and meta refresh', () => {
  const html = `
    <html><head>
      <title>Example Blog | Notes on Software</title>
      <meta name="description" content="Long-form notes on distributed systems.">
      <link rel="canonical" href="https://blog.example/canonical-post">
      <meta property="og:url" content="https://blog.example/og-url">
      <meta http-equiv="refresh" content="0; url=https://new-home.example/blog">
    </head><body><p>Hello</p></body></html>`;
  const identity = extractIdentity(html, 'https://old.example/post');
  assert.equal(identity.title, 'Example Blog | Notes on Software');
  assert.equal(identity.description, 'Long-form notes on distributed systems.');
  assert.equal(identity.canonical, 'https://blog.example/canonical-post');
  assert.equal(identity.ogUrl, 'https://blog.example/og-url');
  assert.equal(identity.metaRefresh, 'https://new-home.example/blog');
});

test('migration announcement phrases are detected with nearby URLs', () => {
  const html = `
    <html><head><title>Old Site</title></head><body>
      <p>We have moved! Find our new official website at https://new-thing.example/home.</p>
    </body></html>`;
  const identity = extractIdentity(html, 'https://old.example/');
  assert.ok(identity.announcements.length >= 1);
  const withUrls = identity.announcements.find((a) => a.urls.length > 0);
  assert.ok(withUrls, 'announcement should capture the nearby URL');
  assert.ok(withUrls.urls.some((url) => url.startsWith('https://new-thing.example')));
});

test('extractEvidence classifies candidates by source and filters junk', () => {
  const html = `
    <html><head><title>The Project</title>
      <link rel="canonical" href="https://successor.example/">
      <meta http-equiv="refresh" content="0; url=https://successor.example/">
    </head><body>
      We have moved to https://successor.example/ — please update your bookmarks!
      <a href="https://facebook.com/theproject">Social</a>
      <a href="https://partner.example/some-page">Partner</a>
      <a href="https://successor.example/deep-page">Us</a>
    </body></html>`;
  const { identity, candidates } = extractEvidence(html, 'https://original.example/');

  const bySource = Object.groupBy?.(candidates, (c) => c.source) ?? candidates.reduce((acc, c) => {
    (acc[c.source] ??= []).push(c);
    return acc;
  }, {});

  assert.ok(bySource.official_migration_announcement?.length >= 1);
  assert.ok(bySource.canonical_url?.length >= 1);
  assert.ok(bySource.meta_refresh?.length >= 1);
  assert.ok(bySource.external_reference?.length >= 1);

  // Infra hosts (facebook.com) must never become candidates.
  assert.ok(!candidates.some((c) => c.host === 'facebook.com'));
  // Candidates carry a registrable domain + path.
  const announcement = bySource.official_migration_announcement[0];
  assert.equal(announcement.registrableDomain, 'successor.example');
});

test('duplicate candidates for the same registrable domain + source collapse', () => {
  const html = `
    <html><body>
      We have moved: https://new.example/a
      We have moved: https://new.example/b
    </body></html>`;
  const { candidates } = extractEvidence(html, 'https://old.example/');
  const announcementCandidates = candidates.filter(
    (c) => c.source === 'official_migration_announcement'
  );
  assert.equal(announcementCandidates.length, 1);
});

test('relative redirect targets are resolved against the base URL', () => {
  const html = `
    <html><head><meta http-equiv="refresh" content="0; url=/new-location"></head><body></body></html>`;
  const identity = extractIdentity(html, 'https://old.example/page');
  assert.equal(identity.metaRefresh, 'https://old.example/new-location');
});

test('malformed HTML and hostile payloads never crash the extractor', () => {
  const hostile = `
    <html><head><title>>>><<<\\u0000 <img src=x onerror=alert(1)></title>
    <meta name="description" content="&lt;script&gt;alert('x')&lt;/script&gt;">
    </head><body><<><>>>)))(((
    We have moved to https://new.example/<script>steal()</script>
    </body></html>`;
  const identity = extractIdentity(hostile, 'https://x.example/');
  assert.ok(!identity.title.includes('<script'));
  assert.ok(!identity.description.includes('<script>'));
  assert.ok(identity.announcements.length >= 1);
});

test('sanitizeText strips tags, decodes entities and clamps length', () => {
  // Tags are stripped and decoded entities rendered as inert text; any
  // remaining angle brackets are removed so the result is safe to embed.
  const result = sanitizeText('<b>Hello</b> &amp; <i>welcome</i> &lt;tag&gt;', 30);
  assert.equal(result, 'Hello & welcome');
  assert.ok(sanitizeText('x'.repeat(500), 50).length <= 50);
});

test('ad/analytics infra hosts are recognized in all subdomains', () => {
  assert.equal(isInfraHost('googlesyndication.com'), true);
  assert.equal(isInfraHost('ads.doubleclick.net'), true);
  assert.equal(isInfraHost('platform.twitter.com'), true);
  assert.equal(isInfraHost('example.com'), false);
});

test('asset URLs in image and script attributes are never candidates', () => {
  // ESPNcricinfo archives embed its apple-touch-icon on i.imgci.com. Only
  // real outbound anchors may become migration candidates.
  const html = `
    <html><head><title>ESPNcricinfo</title>
      <link rel="apple-touch-icon" href="https://i.imgci.com/espncricinfo/ci_apple_webclip.png">
      <meta property="og:image" content="https://i.imgci.com/espncricinfo/ci_apple_webclip.png">
    </head><body>
      <img src="https://i.imgci.com/espncricinfo/ci_apple_webclip.png">
      <script src="https://assets.example.com/app.js"></script>
      <a href="https://real-successor.example/">Cricket</a>
    </body></html>`;
  const { candidates } = extractEvidence(html, 'https://www.espncricinfo.example/old-page');
  assert.equal(candidates.some((c) => c.host === 'i.imgci.com'), false);
  assert.equal(candidates.some((c) => c.host === 'assets.example.com'), false);
  assert.ok(candidates.some((c) => c.host === 'real-successor.example'));
});

test('vocabulary/namespace hosts and fragment identifiers are never candidates', () => {
  // ESPNcricinfo (and most sites) embed RDFa/JSON-LD vocabulary markers such
  // as https://ogp.me/ns# and https://schema.org/... in nearly every page;
  // these are markup identifiers, not successor websites.
  const html = `
    <html><head><title>ESPNcricinfo</title></head>
    <body prefix="og: https://ogp.me/ns# article: https://schema.org/Article">
      <a href="https://schema.org/SportsEvent">vocab</a>
      <a href="https://www.w3.org/1999/xhtml/vocab#">xhtml vocab</a>
      <a href="https://ogp.me/ns#video">og marker</a>
      <a href="https://real-successor.example/page">real link</a>
    </body></html>`;
  const { candidates } = extractEvidence(html, 'https://www.espncricinfo.example/');
  assert.ok(candidates.length >= 1);
  for (const host of ['ogp.me', 'schema.org', 'www.w3.org']) {
    assert.ok(!candidates.some((c) => c.host === host), `${host} must not be a candidate`);
  }
  assert.ok(candidates.some((c) => c.host === 'real-successor.example'));
  assert.equal(isInfraHost('ogp.me'), true);
  assert.equal(isInfraHost('w3.org'), true);
});

test('extractIdentity handles attribute-reordered meta refresh and document.location.assign JS redirects', () => {
  const metaHtml = `<html><head><meta content="0;url=https://x.com/" http-equiv="refresh"></head><body></body></html>`;
  assert.equal(extractIdentity(metaHtml, 'https://twitter.com/').metaRefresh, 'https://x.com/');

  const jsHtml = `<html><head><script>document.location.assign('https:\\/\\/x.com\\/');</script></head><body></body></html>`;
  assert.equal(extractIdentity(jsHtml, 'https://twitter.com/').jsRedirect, 'https://x.com/');
});
