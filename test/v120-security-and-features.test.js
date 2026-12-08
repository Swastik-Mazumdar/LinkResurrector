import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { safeHref } from '../src/lib/format.js';

function createChromeStorageMock(initial = {}) {
  const store = new Map(Object.entries(initial));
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
  return {
    store,
    restore() {
      if (original === undefined) delete globalThis.chrome;
      else globalThis.chrome = original;
    },
  };
}

test('SECURITY [WHITELIST-01]: leave whitelist rejects spoofed authorities, non-HTTP schemes, homographs, and downgrades', async () => {
  const mock = createChromeStorageMock();
  try {
    const {
      normalizeWhitelistUrl,
      sanitizeLeaveWhitelist,
      isWhitelistedDestination,
      updateSettings,
      getSettings,
    } = await import('../src/services/linkService.js?v120-wl');

    assert.equal(normalizeWhitelistUrl('javascript:alert(1)'), null);
    assert.equal(normalizeWhitelistUrl('data:text/html,<script>alert(1)</script>'), null);
    assert.equal(normalizeWhitelistUrl('file:///etc/passwd'), null);
    assert.equal(normalizeWhitelistUrl('chrome://extensions'), null);
    assert.equal(normalizeWhitelistUrl('https://trusted.example.com@evil.test/'), null);
    assert.equal(normalizeWhitelistUrl('https://user:pass@example.org/'), null);
    assert.equal(normalizeWhitelistUrl('https://example.org/\r\nSet-Cookie: a=1'), null);
    assert.equal(normalizeWhitelistUrl(`https://example.org/${'a'.repeat(2050)}`), null);

    const sanitized = sanitizeLeaveWhitelist([
      'https://docs.python.org/3/#section',
      'https://docs.python.org/3/', // duplicate once fragment removed
      'https://blog.rust-lang.org/',
      'javascript:alert(1)',
      'https://docs.python.org@evil.test/',
      'http://127.0.0.1:8787/',
      null,
      42,
    ]);
    assert.deepEqual(sanitized, [
      'https://docs.python.org/3/',
      'https://blog.rust-lang.org/',
      'http://127.0.0.1:8787/',
    ]);

    // Strict matching works uniformly across any arbitrary website
    assert.equal(isWhitelistedDestination('https://docs.python.org/3/#other', sanitized), true);
    assert.equal(isWhitelistedDestination('https://blog.rust-lang.org', sanitized), true);

    // Attack resistance checks
    assert.equal(isWhitelistedDestination('http://docs.python.org/3/', sanitized), false); // HTTP downgrade blocked
    assert.equal(isWhitelistedDestination('https://docs.python.org/3/../../evil', sanitized), false);
    assert.equal(isWhitelistedDestination('https://blog.rust-lang.org.evil.test/', sanitized), false);
    assert.equal(isWhitelistedDestination('https://sub.blog.rust-lang.org/', sanitized), false);
    assert.equal(isWhitelistedDestination('https://blоg.rust-lang.org/', sanitized), false); // Cyrillic 'о' homograph
    assert.equal(isWhitelistedDestination('https://blog.rust-lang.org@evil.test/', sanitized), false);

    // Settings update strips poisoned prototype keys and preserves sanitized whitelist
    const maliciousPatch = JSON.parse(
      '{"leaveWhitelist":["https://mozilla.org/en-US/","javascript:alert(1)"],"__proto__":{"polluted":true}}'
    );
    const updated = await updateSettings(maliciousPatch);
    assert.deepEqual(updated.leaveWhitelist, ['https://mozilla.org/en-US/']);
    assert.equal(({}).polluted, undefined);
    assert.deepEqual((await getSettings()).leaveWhitelist, ['https://mozilla.org/en-US/']);
  } finally {
    mock.restore();
  }
});

test('SECURITY [WHITELIST-02]: deleting a saved link prunes its orphaned whitelist entry automatically', async () => {
  const mock = createChromeStorageMock();
  try {
    const {
      addLink,
      deleteLink,
      updateSettings,
      getSettings,
    } = await import('../src/services/linkService.js?v120-prune');

    const added = await addLink({ url: 'https://developer.mozilla.org/en-US/', title: 'MDN' });
    assert.equal(added.added, true);

    await updateSettings({ leaveWhitelist: ['https://developer.mozilla.org/en-US/'] });
    assert.deepEqual((await getSettings()).leaveWhitelist, ['https://developer.mozilla.org/en-US/']);

    await deleteLink(added.link.id);
    assert.deepEqual((await getSettings()).leaveWhitelist, []);
  } finally {
    mock.restore();
  }
});

test('SECURITY [UI-INVARIANTS]: dead links locked, leave-warning modal active, Resurrector simplified, HD wallpaper unblurred, version 1.3.0', () => {
  const read = (rel) => fs.readFileSync(path.resolve(rel), 'utf8');

  const manifest = JSON.parse(read('public/manifest.json'));
  const pkg = JSON.parse(read('package.json'));
  assert.equal(manifest.version, '1.3.0');
  assert.equal(manifest.version_name, '1.3.0');
  assert.equal(pkg.version, '1.3.0');

  const dashboard = read('src/dashboard/DashboardApp.jsx');
  const popup = read('src/popup/PopupApp.jsx');
  const linkTable = read('src/dashboard/LinkTable.jsx');
  const resurrector = read('src/dashboard/ResurrectorView.jsx');
  const modal = read('src/components/LeaveWarningModal.jsx');
  const settingsView = read('src/dashboard/SettingsView.jsx');
  const bg = read('src/background.js');
  const siteIcon = read('src/components/SiteIcon.jsx');
  const appearance = read('src/services/appearanceService.js');

  // 1. Leave confirmation message verbatim & no unguarded target="_blank" links in UI
  assert.ok(modal.includes('You are about to leave the extension and go to a website'));
  assert.ok(modal.includes("safeHref(targetUrl)"));
  for (const src of [linkTable, resurrector, popup]) {
    assert.equal(src.includes('target="_blank"'), false, 'All external clicks must flow through LeaveWarningModal guard');
  }
  assert.ok(settingsView.includes('Trusted Whitelist'));

  // 2. Dead, last-known, and unverified URLs must be locked (non-selectable, non-copyable)
  for (const src of [linkTable, resurrector, popup]) {
    assert.ok(src.includes('select-none'));
    assert.ok(src.includes('onCopy:'));
    assert.ok(src.includes('onContextMenu:'));
    assert.ok(src.includes("name=\"lock\""));
    assert.equal(src.includes('select-text'), false, 'Locked dead/last-known links must never enable select-text');
  }

  // 3. ResurrectorView shows only the result card below stepper (no chain, wayback fallback, or candidate list)
  assert.equal(resurrector.includes('Migration chain'), false);
  assert.equal(resurrector.includes('Historical Wayback fallback'), false);
  assert.equal(resurrector.includes('Candidate verification'), false);
  assert.equal(resurrector.includes('Warnings and uncertainty'), false);

  // 4. HD wallpaper clarity without blur filter over wallpaper layer
  assert.ok(appearance.includes('MAX_WIDTH = 1920'));
  assert.ok(appearance.includes("imageSmoothingQuality = 'high'"));
  assert.equal(dashboard.includes('backdrop-blur-[2px]'), false);
  assert.equal(popup.includes('backdrop-blur-[2px]'), false);

  // 5. Background webRequest guard verifies self initiator and rejects CRLF Location headers
  assert.ok(bg.includes('initiatorMatchesSelf'));
  assert.ok(bg.includes('locHeader.value.length <= 2048'));

  // 6. SiteIcon restricts favicon requests to public hostnames (no localhost/private IP leakage)
  assert.ok(siteIcon.includes('isPublicHostname'));
  assert.equal(safeHref('javascript:alert(1)'), '#');
});
