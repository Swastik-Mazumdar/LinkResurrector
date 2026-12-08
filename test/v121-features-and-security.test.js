import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

function parseAlpha(str) {
  const m = String(str).match(/rgba?\([^)]+,\s*([\d.]+)\)/);
  assert.ok(m, `Expected rgba() string, got: ${str}`);
  return Number(m[1]);
}

test('v1.2.1 [ADAPTIVE-CONTRAST]: wallpaper dim scrim strengthens as wallpaper gets lighter while preserving theme', async () => {
  const { computeAdaptiveWallpaperTokens } = await import('../src/services/appearanceService.js?v121-lum');

  const darkWall = computeAdaptiveWallpaperTokens(0.12, 'dark');
  const midWall = computeAdaptiveWallpaperTokens(0.55, 'dark');
  const brightWall = computeAdaptiveWallpaperTokens(0.95, 'dark');

  assert.ok(parseAlpha(brightWall.dimOverlay) > parseAlpha(midWall.dimOverlay));
  assert.ok(parseAlpha(midWall.dimOverlay) > parseAlpha(darkWall.dimOverlay));
  assert.equal(brightWall.textColor, '#f4f6fa');

  const lightTheme = computeAdaptiveWallpaperTokens(0.12, 'light');
  assert.equal(lightTheme.textColor, '#0f172a');
  assert.ok(parseAlpha(lightTheme.dimOverlay) >= 0.6);
});

test('v1.2.1 [PREDEFINED-THEMES]: supports curated predefined themes with dark/light fallback', async () => {
  const store = new Map();
  const original = globalThis.chrome;
  globalThis.chrome = {
    storage: {
      local: {
        get: async (key) => ({ [key]: store.get(key) }),
        set: async (obj) => {
          for (const [k, v] of Object.entries(obj)) store.set(k, v);
        },
      },
    },
  };

  try {
    const { PREDEFINED_THEMES, getThemeDefinition } = await import('../src/services/appearanceService.js?v121-themes');
    const { updateSettings, getSettings } = await import('../src/services/linkService.js?v121-themes');

    assert.ok(PREDEFINED_THEMES.length >= 6, 'Should provide multiple predefined themes');

    for (const theme of ['midnight-indigo', 'emerald-forest', 'nordic-frost', 'warm-sand']) {
      const updated = await updateSettings({ theme });
      assert.equal(updated.theme, theme);
      assert.equal((await getSettings()).theme, theme);
      assert.equal(getThemeDefinition(theme).id, theme);
    }

    // Invalid theme IDs safely fall back to dark
    const invalid = await updateSettings({ theme: '"><script>alert(1)</script>' });
    assert.equal(invalid.theme, 'dark');
  } finally {
    if (original === undefined) delete globalThis.chrome;
    else globalThis.chrome = original;
  }
});

test('v1.2.1 [ENGINE-SPEED]: search provider caches identical queries and deduplicates in-flight calls', async () => {
  const { createSearchProvider } = await import('../server/src/providers/search.js');
  let fetchCount = 0;
  const fetcher = async () => {
    fetchCount += 1;
    await new Promise((r) => setTimeout(r, 15));
    return {
      status: 200,
      body: JSON.stringify({
        webPages: {
          value: [{ url: 'https://successor.example/', name: 'Successor', snippet: 'New home' }],
        },
      }),
    };
  };

  const search = createSearchProvider({
    fetcher,
    config: {
      fetchTimeoutMs: 2000,
      maxResponseBytes: 100_000,
      cacheTtlMs: 60_000,
      providers: {
        bing: { name: 'bing', apiKey: 'test-key', endpoint: 'https://api.bing.test/v7.0/search' },
      },
    },
  });

  // Concurrent identical queries coalesce into 1 network call
  const [a, b] = await Promise.all([search.search('example brand'), search.search('example brand')]);
  assert.equal(fetchCount, 1);
  assert.equal(a.results.length, 1);
  assert.equal(b.results.length, 1);

  // Subsequent identical query hits cache
  const c = await search.search('  EXAMPLE BRAND  ');
  assert.equal(fetchCount, 1);
  assert.equal(c.results.length, 1);
});

test('v1.2.1 [SECURITY]: manifest CSP, API security headers, and nested prototype pollution guard', async () => {
  const manifest = JSON.parse(fs.readFileSync(path.resolve('public/manifest.json'), 'utf8'));
  assert.ok(manifest.content_security_policy?.extension_pages?.includes("script-src 'self'"));
  assert.ok(manifest.content_security_policy?.extension_pages?.includes("frame-ancestors 'none'"));

  const { createApiServer } = await import('../server/src/api/routes.js');
  const { createJobStore } = await import('../server/src/jobs/jobStore.js');
  const { config } = await import('../server/src/config.js');

  const jobStore = createJobStore({ config, logger: { debug() {}, info() {}, warn() {}, error() {} } });
  const server = createApiServer({
    jobStore,
    jobRunner: async (job, { finishSuccess }) => finishSuccess({ originalUrl: job.url }),
    verifyUrl: async () => ({}),
    search: { coverage: 'reduced', configuredProviders: [] },
    config,
    logger: { debug() {}, info() {}, warn() {}, error() {} },
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;
  try {
    const authHeaders = { authorization: `Bearer ${server.authToken}` };
    const health = await fetch(`${baseUrl}/api/health`, { headers: authHeaders });
    assert.equal(health.status, 200);
    assert.equal(health.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(health.headers.get('x-frame-options'), 'DENY');
    assert.equal(health.headers.get('referrer-policy'), 'no-referrer');
    assert.equal(health.headers.get('cache-control'), 'no-store');
    const healthJson = await health.json();
    assert.equal(healthJson.version, '1.3.0');

    // Nested prototype pollution key is rejected
    const nestedPoison = await fetch(`${baseUrl}/api/resurrect`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...authHeaders },
      body: '{"url":"https://example.com/","meta":{"__proto__":{"polluted":true}}}',
    });
    assert.equal(nestedPoison.status, 400);
  } finally {
    server.close();
  }
});

test('v1.2.1 [SECURITY-FIXES]: trailing-dot SSRF blocked in browserEngine and ReDoS eliminated in html.js', async () => {
  const { createBrowserFetcher } = await import('../src/services/browserEngine.js');
  const fetcher = createBrowserFetcher();
  for (const bad of ['https://localhost./', 'https://metadata.google.internal./', 'http://myhost.local./']) {
    await assert.rejects(() => fetcher(bad), /SECURITY_BLOCKED|Refusing local/i);
  }

  // Pre-connect DNS resolution check blocks private/loopback IPs
  let fetchCalled = false;
  await assert.rejects(
    () => fetcher('https://rebind.example.test/', {
      _resolveHostIps: async () => ['127.0.0.1'],
      _fetch: async () => { fetchCalled = true; return new Response('ok'); },
    }),
    /private\/loopback IP/i
  );
  assert.equal(fetchCalled, false, 'fetch() must not be called when pre-connect DNS resolves to private IP');

  // Connected-IP webRequest check blocks response if peer IP is private/loopback
  await assert.rejects(
    () => fetcher('https://rebind.example.test/', {
      _resolveHostIps: async () => ['93.184.216.34'],
      _getConnectedIp: async () => '169.254.169.254',
      _fetch: async () => new Response('secret-metadata', { status: 200, headers: { 'content-type': 'text/plain' } }),
    }),
    /Refusing response from private\/loopback IP/i
  );

  const { extractIdentity } = await import('../server/src/util/html.js');
  const start = Date.now();
  extractIdentity('<meta '.repeat(87381) + '>', 'https://example.test/');
  extractIdentity('<script>'.repeat(65536), 'https://example.test/');
  extractIdentity('<a'.repeat(262143) + '>', 'https://example.test/');
  extractIdentity('<title'.repeat(87381) + '>', 'https://example.test/');
  const elapsed = Date.now() - start;
  assert.ok(elapsed < 500, `Expected linear-time HTML parsing (<500ms), got ${elapsed}ms`);
});

test('v1.3.0 [CHECK-ALL]: lightweightProbeUrl HEAD->GET fallback and checkAllLinks batched sweep', async () => {
  const { lightweightProbeUrl } = await import('../src/services/browserEngine.js');

  const methods = [];
  const res403Fallback = await lightweightProbeUrl('https://cloudflare.example.test/', {
    _resolveHostIps: async () => ['93.184.216.34'],
    _fetch: async (_url, init) => {
      methods.push(init.method);
      assert.equal(init.redirect, 'manual');
      if (init.method === 'HEAD') return new Response(null, { status: 403 });
      return { status: 200, ok: true, url: 'https://final-dest.example.test/', body: { cancel: async () => {} } };
    },
  });
  assert.deepEqual(methods, ['HEAD', 'GET']);
  assert.equal(res403Fallback.ok, true);
  assert.equal(res403Fallback.crossDomainRedirect, true);
  assert.equal(res403Fallback.finalUrl, 'https://final-dest.example.test/');

  // Hop-by-hop SSRF redirect to loopback is blocked before fetching loopback
  let fetchedLoopback = false;
  const ssrfRedir = await lightweightProbeUrl('https://redir.example.test/', {
    _resolveHostIps: async () => ['93.184.216.34'],
    _fetch: async (url) => {
      if (url.includes('127.0.0.1')) {
        fetchedLoopback = true;
        return new Response('secret');
      }
      return {
        status: 302,
        ok: false,
        url,
        headers: new Headers({ location: 'http://127.0.0.1:8787/api/health' }),
        body: { cancel: async () => {} },
      };
    },
  });
  assert.equal(fetchedLoopback, false);
  assert.equal(ssrfRedir.ok, false);
  assert.equal(ssrfRedir.errorCode, 'SECURITY_BLOCKED');

  // End-to-end checkAllLinks batch sweep with mocked storage & fetch
  const store = {
    lr_links: [
      { id: 'l1', url: 'https://live1.example.test/', title: 'Live 1', status: 'dead', addedAt: Date.now() },
      { id: 'l2', url: 'https://live2.example.test/', title: 'Live 2', status: 'dead', addedAt: Date.now() },
      { id: 'l3', url: 'https://live3.example.test/', title: 'Live 3', status: 'dead', addedAt: Date.now() },
    ],
  };
  const prevChrome = globalThis.chrome;
  const prevFetch = globalThis.fetch;
  let storageWrites = 0;
  globalThis.chrome = {
    storage: {
      local: {
        get: (k, cb) => {
          const res = typeof k === 'string' ? { [k]: store[k] } : { ...store };
          if (typeof cb === 'function') cb(res);
          return Promise.resolve(res);
        },
        set: (obj, cb) => {
          if ('lr_links' in obj) storageWrites += 1;
          Object.assign(store, obj);
          if (typeof cb === 'function') cb();
          return Promise.resolve();
        },
      },
    },
  };
  globalThis.fetch = async (url, init) => {
    assert.equal(init.redirect, 'manual');
    return { status: 200, ok: true, url, body: { cancel: async () => {} } };
  };
  try {
    const { checkAllLinks } = await import('../src/services/linkService.js?check-all-test');
    let batchCallbacks = 0;
    const result = await checkAllLinks({ concurrency: 2, onBatchUpdate: () => { batchCallbacks += 1; } });
    assert.equal(result.length, 3);
    assert.ok(result.every((l) => l.status === 'active'));
    assert.equal(batchCallbacks, 2, '3 links with batchSize 2 must emit 2 batch updates');
    assert.equal(storageWrites, 2, '3 links with batchSize 2 must perform 2 batched storage writes');
  } finally {
    globalThis.chrome = prevChrome;
    globalThis.fetch = prevFetch;
  }
});
