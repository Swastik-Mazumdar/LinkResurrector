/** MV3 service worker: real, bounded recovery sweeps on the configured cadence. */

import { checkAllLinks, checkLinkById, getCadenceDefinition, getSettings } from './services/linkService.js';

const ALARM_NAME = 'lr-health-check';
// Default 1 month (30 days); Weekly (7 days) is the minimum safe cadence.
const DEFAULT_CHECK_INTERVAL_MINUTES = 30 * 24 * 60; // 43,200 minutes
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);
const REDIRECT_TTL_MS = 30_000;
const recentRedirects = new Map();
const recentResponseIps = new Map();

function recordResponseIp(rawUrl, ip) {
  if (!rawUrl || !ip) return;
  const now = Date.now();
  for (const [k, v] of recentResponseIps) {
    if (now - v.ts > REDIRECT_TTL_MS || recentResponseIps.size > 200) {
      recentResponseIps.delete(k);
    }
  }
  const entry = { ip: String(ip), ts: now };
  recentResponseIps.set(rawUrl, entry);
  try {
    recentResponseIps.set(new URL(rawUrl).href, entry);
  } catch {}
}

function consumeResponseIp(rawUrl) {
  if (typeof rawUrl !== 'string' || !rawUrl) return null;
  let key = rawUrl;
  let entry = recentResponseIps.get(key);
  if (!entry) {
    try {
      key = new URL(rawUrl).href;
      entry = recentResponseIps.get(key);
    } catch {}
  }
  if (!entry) return null;
  recentResponseIps.delete(rawUrl);
  recentResponseIps.delete(key);
  if (Date.now() - entry.ts > REDIRECT_TTL_MS) return null;
  return entry.ip;
}

globalThis.__lrConsumeResponseIp = consumeResponseIp;

function recordRedirect(rawUrl, statusCode, location) {
  if (!rawUrl || !location) return;
  const now = Date.now();
  for (const [k, v] of recentRedirects) {
    if (now - v.ts > REDIRECT_TTL_MS || recentRedirects.size > 200) {
      recentRedirects.delete(k);
    }
  }
  const entry = { statusCode, location, ts: now };
  recentRedirects.set(rawUrl, entry);
  try {
    recentRedirects.set(new URL(rawUrl).href, entry);
  } catch {}
}

function consumeRedirect(rawUrl) {
  if (typeof rawUrl !== 'string' || !rawUrl) return null;
  let key = rawUrl;
  let entry = recentRedirects.get(key);
  if (!entry) {
    try {
      key = new URL(rawUrl).href;
      entry = recentRedirects.get(key);
    } catch {}
  }
  if (!entry) return null;
  recentRedirects.delete(rawUrl);
  recentRedirects.delete(key);
  if (Date.now() - entry.ts > REDIRECT_TTL_MS) return null;
  return { statusCode: entry.statusCode, location: entry.location };
}

globalThis.__lrConsumeRedirect = consumeRedirect;

// Observational MV3 webRequest listener scoped strictly to LinkResurrector's own
// requests so chrome.fetch(..., { redirect: 'manual' }) can resolve 30x Location
// headers hop-by-hop with SSRF validation instead of opaque status 0.
if (typeof chrome !== 'undefined' && chrome.webRequest?.onHeadersReceived) {
  const extOrigin = chrome.runtime.getURL('').replace(/\/$/, '');
  chrome.webRequest.onHeadersReceived.addListener(
    (details) => {
      if (!REDIRECT_STATUSES.has(details.statusCode)) return;
      if (typeof details.url !== 'string' || !/^https?:\/\//i.test(details.url)) return;
      const initiatorMatchesSelf =
        !details.initiator || details.initiator === extOrigin || details.initiator === 'null';
      const isOwnTabless = details.tabId === -1 && initiatorMatchesSelf;
      const isOwnOrigin =
        details.initiator === extOrigin ||
        String(details.documentUrl || '').startsWith(`${extOrigin}/`);
      if (!isOwnTabless && !isOwnOrigin) return;
      const locHeader = details.responseHeaders?.find(
        (h) => h.name && h.name.toLowerCase() === 'location'
      );
      if (
        locHeader?.value &&
        locHeader.value.length <= 2048 &&
        !/[\r\n\u0000]/.test(locHeader.value)
      ) {
        recordRedirect(details.url, details.statusCode, locHeader.value);
      }
    },
    { urls: ['http://*/*', 'https://*/*'], types: ['xmlhttprequest', 'other'] },
    ['responseHeaders']
  );
}

if (typeof chrome !== 'undefined' && chrome.webRequest?.onResponseStarted) {
  const extOrigin = chrome.runtime.getURL('').replace(/\/$/, '');
  chrome.webRequest.onResponseStarted.addListener(
    (details) => {
      if (!details.ip || typeof details.url !== 'string' || !/^https?:\/\//i.test(details.url)) return;
      const initiatorMatchesSelf =
        !details.initiator || details.initiator === extOrigin || details.initiator === 'null';
      const isOwnTabless = details.tabId === -1 && initiatorMatchesSelf;
      const isOwnOrigin =
        details.initiator === extOrigin ||
        String(details.documentUrl || '').startsWith(`${extOrigin}/`);
      if (!isOwnTabless && !isOwnOrigin) return;
      recordResponseIp(details.url, details.ip);
    },
    { urls: ['http://*/*', 'https://*/*'], types: ['xmlhttprequest', 'other'] }
  );
}

async function syncHealthCheckAlarm(cadenceId) {
  let minutes = DEFAULT_CHECK_INTERVAL_MINUTES;
  try {
    const id = cadenceId ?? (await getSettings()).checkCadence;
    minutes = getCadenceDefinition(id).minutes;
  } catch {}
  chrome.alarms.get(ALARM_NAME, (existing) => {
    if (!existing || existing.periodInMinutes !== minutes) {
      chrome.alarms.create(ALARM_NAME, { periodInMinutes: minutes });
    }
  });
}

chrome.runtime.onInstalled.addListener(() => {
  void syncHealthCheckAlarm();
});

// Self-heal & sync alarm period with user's configured cadence.
void syncHealthCheckAlarm();

if (chrome.storage?.onChanged) {
  chrome.storage.onChanged.addListener((changes, areaName) => {
    if (areaName === 'local' && changes.lr_settings?.newValue) {
      void syncHealthCheckAlarm(changes.lr_settings.newValue.checkCadence);
    }
  });
}

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === ALARM_NAME) void runHealthCheck();
});

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  const extPrefix = chrome.runtime.getURL('');
  if (sender.id !== chrome.runtime.id) return false;
  if (sender.url && !sender.url.startsWith(extPrefix)) return false;
  if (!message || typeof message !== 'object') return false;

  if (message.type === 'LR_GET_REDIRECT') {
    const entry = consumeRedirect(message.url);
    sendResponse(entry ? { ok: true, ...entry } : { ok: false });
    return false;
  }
  if (message.type === 'LR_GET_RESPONSE_IP') {
    const ip = consumeResponseIp(message.url);
    sendResponse(ip ? { ok: true, ip } : { ok: false });
    return false;
  }
  if (message.type === 'LR_GET_STATUS') {
    sendResponse({ ok: true, engine: 'ready', mode: 'native-messaging' });
    return false;
  }
  if (message.type === 'LR_RUN_RECOVERY') {
    void runHealthCheck().then(() => sendResponse({ ok: true })).catch((error) => {
      sendResponse({ ok: false, error: String(error?.message ?? error) });
    });
    return true;
  }
  if (message.type === 'LR_RECOVER_LINK') {
    if (typeof message.linkId !== 'string') {
      sendResponse({ ok: false, error: 'Invalid linkId' });
      return false;
    }
    void checkLinkById(message.linkId).then(() => sendResponse({ ok: true })).catch((error) => {
      sendResponse({ ok: false, error: String(error?.message ?? error) });
    });
    return true;
  }
  return false;
});

async function runHealthCheck() {
  const settings = await getSettings();
  if (!settings.monitoring) return;
  await checkAllLinks();
}
