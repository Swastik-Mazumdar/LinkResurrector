/**
 * Client for LinkResurrector's recovery engine.
 *
 * Seamless 3-tier execution order (zero terminal installation required!):
 *   1. Chrome Native Messaging (`com.linkresurrector.native`) when installed
 *   2. Auto-started local daemon (`http://127.0.0.1:8787`) when running
 *   3. Built-in Standalone Extension Engine (`browserEngine.js`) running natively
 *      inside Chrome MV3 — works out-of-the-box with just the packed extension!
 */

import { getBrowserEngine } from './browserEngine.js';

export const NATIVE_HOST_NAME = 'com.linkresurrector.native';
export const DAEMON_BASE_URL = 'http://127.0.0.1:8787';
const ENGINE_VERSION = '1.3.0';
const REQUEST_TIMEOUT_MS = 180_000;

const DAEMON_TOKEN_SESSION_KEY = 'lr_daemon_token';
let daemonDownUntil = 0;
let cachedNativeCurrent = null;
let cachedDaemonToken = null;

async function storeDaemonToken(token) {
  if (typeof token !== 'string' || !token) return;
  cachedDaemonToken = token;
  try {
    if (typeof chrome !== 'undefined' && chrome.storage?.session?.set) {
      await chrome.storage.session.set({ [DAEMON_TOKEN_SESSION_KEY]: token });
    }
  } catch {}
}

async function clearDaemonToken() {
  cachedDaemonToken = null;
  try {
    if (typeof chrome !== 'undefined' && chrome.storage?.session?.remove) {
      await chrome.storage.session.remove(DAEMON_TOKEN_SESSION_KEY);
    }
  } catch {}
}

async function getDaemonToken() {
  if (cachedDaemonToken) return cachedDaemonToken;
  try {
    if (typeof chrome !== 'undefined' && chrome.storage?.session?.get) {
      const stored = await chrome.storage.session.get(DAEMON_TOKEN_SESSION_KEY);
      if (typeof stored?.[DAEMON_TOKEN_SESSION_KEY] === 'string' && stored[DAEMON_TOKEN_SESSION_KEY]) {
        cachedDaemonToken = stored[DAEMON_TOKEN_SESSION_KEY];
        return cachedDaemonToken;
      }
    }
  } catch {}
  try {
    const res = await requestNative('daemon_token');
    if (typeof res?.daemonToken === 'string' && res.daemonToken) {
      await storeDaemonToken(res.daemonToken);
      return res.daemonToken;
    }
  } catch {}
  return null;
}

function isRealExtensionContext() {
  return typeof chrome !== 'undefined' && typeof chrome?.runtime?.id === 'string' && chrome.runtime.id.length > 0;
}

async function isNativeCurrent() {
  if (!isRealExtensionContext()) return true;
  if (cachedNativeCurrent !== null) return cachedNativeCurrent;
  try {
    const h = await requestNative('health');
    if (typeof h?.daemonToken === 'string' && h.daemonToken) {
      await storeDaemonToken(h.daemonToken);
    }
    cachedNativeCurrent = Boolean(h?.ok && h?.version === ENGINE_VERSION);
  } catch {
    cachedNativeCurrent = false;
  }
  return cachedNativeCurrent;
}

async function isDaemonAvailable() {
  if (typeof globalThis.fetch !== 'function') return false;
  if (Date.now() < daemonDownUntil) return false;
  try {
    const d = await daemonHealth();
    if (d?.ok && (!isRealExtensionContext() || d?.version === ENGINE_VERSION)) return true;
  } catch {}
  daemonDownUntil = Date.now() + 30_000;
  return false;
}

function canUseBuiltInEngine() {
  return typeof globalThis.fetch === 'function' && (
    (typeof chrome !== 'undefined' && Boolean(chrome?.runtime?.id)) ||
    typeof window !== 'undefined'
  );
}

export async function getBackendHealth() {
  try {
    const native = await requestNative('health');
    if (!isRealExtensionContext() || native?.version === ENGINE_VERSION) {
      return native;
    }
    cachedNativeCurrent = false;
  } catch (nativeErr) {
    if (!isFallbackEligible(nativeErr)) throw nativeErr;
  }
  if (await isDaemonAvailable()) {
    const daemon = await daemonHealth().catch(() => null);
    if (daemon?.ok && (!isRealExtensionContext() || daemon?.version === ENGINE_VERSION)) return daemon;
  }
  if (canUseBuiltInEngine()) {
    return getBrowserEngine().health();
  }
  throw new Error('Recovery engine is unavailable.');
}

export async function verifyUrl(url) {
  try {
    return await requestNative('verify', { url });
  } catch (nativeErr) {
    if (!isFallbackEligible(nativeErr)) throw nativeErr;
    if (await isDaemonAvailable()) {
      try {
        return await daemonPost('/api/verify', { url });
      } catch {}
    }
    if (canUseBuiltInEngine()) {
      return getBrowserEngine().verify(url);
    }
    throw nativeErr;
  }
}

const RECOVERY_LOCK_NAME = 'linkresurrector-recovery';

let inProcessQueue = Promise.resolve();

/**
 * Runs recovery and forwards actual engine phases.
 *
 * Uses in-process promise chaining plus a Web Lock (across extension contexts)
 * so concurrent recoveries queue cleanly instead of colliding.
 */
export function resurrectUrl(url, { onProgress = () => {}, titleHint } = {}) {
  const task = async () => {
    const run = () => resurrectWithRetry(url, { onProgress, titleHint });
    const locks = globalThis.navigator?.locks;
    return locks?.request ? locks.request(RECOVERY_LOCK_NAME, run) : run();
  };
  const result = inProcessQueue.then(task, task);
  inProcessQueue = result.catch(() => {});
  return result;
}

/** Bounded retry for cross-process races, falling back to daemon or built-in engine seamlessly. */
async function resurrectWithRetry(url, { onProgress, titleHint }) {
  const MAX_ATTEMPTS = 60;
  const RETRY_DELAY_MS = 1500;
  const payload = { url, titleHint };

  if (isRealExtensionContext() && !(await isNativeCurrent())) {
    if (await isDaemonAvailable()) {
      try {
        return await daemonRecover(url, { onProgress, titleHint });
      } catch (daemonErr) {
        if (daemonErr?.code && daemonErr.code !== 'DAEMON_UNAVAILABLE') {
          throw daemonErr;
        }
      }
    }
    if (canUseBuiltInEngine()) {
      return await getBrowserEngine().recover(url, {
        titleHint,
        onProgress: (event) => onProgress({ phase: event.phase, detail: event.detail, ts: Date.now() }),
      });
    }
  }

  for (let attempt = 1; ; attempt += 1) {
    try {
      return await requestNative('recover', payload, onProgress);
    } catch (error) {
      if (isFallbackEligible(error)) {
        if (await isDaemonAvailable()) {
          try {
            return await daemonRecover(url, { onProgress, titleHint });
          } catch (daemonErr) {
            if (daemonErr?.code === 'RATE_LIMITED' && attempt < MAX_ATTEMPTS) {
              await new Promise((resolve) => setTimeout(resolve, RETRY_DELAY_MS));
              continue;
            }
            if (daemonErr?.code && daemonErr.code !== 'DAEMON_UNAVAILABLE') {
              throw daemonErr;
            }
          }
        }
        if (canUseBuiltInEngine()) {
          return await getBrowserEngine().recover(url, {
            titleHint,
            onProgress: (event) => onProgress({ phase: event.phase, detail: event.detail, ts: Date.now() }),
          });
        }
        throw error;
      }
      if (error?.code !== 'RATE_LIMITED' || attempt >= MAX_ATTEMPTS) throw error;
      await new Promise((resolve) => setTimeout(resolve, RETRY_DELAY_MS));
    }
  }
}

function isFallbackEligible(error) {
  return (
    typeof globalThis.fetch === 'function' &&
    (error?.code === 'NATIVE_HELPER_UNAVAILABLE' || error?.code === 'NATIVE_HELPER_DISCONNECTED')
  );
}

async function daemonHealth() {
  const token = await getDaemonToken();
  if (!token) return null;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 350);
  try {
    const res = await fetch(`${DAEMON_BASE_URL}/api/health`, {
      headers: { authorization: `Bearer ${token}` },
      signal: controller.signal,
    });
    if (res.status === 401) {
      await clearDaemonToken();
      return null;
    }
    if (!res.ok) return null;
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

async function daemonPost(path, body) {
  const token = await getDaemonToken();
  if (!token) {
    const unavailable = new Error('Local recovery daemon session token is unavailable.');
    unavailable.code = 'DAEMON_UNAVAILABLE';
    throw unavailable;
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 20_000);
  let res;
  try {
    res = await fetch(`${DAEMON_BASE_URL}${path}`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${token}`,
      },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
  } catch (err) {
    const unavailable = new Error('Local recovery daemon is unreachable.');
    unavailable.code = 'DAEMON_UNAVAILABLE';
    unavailable.cause = err;
    throw unavailable;
  } finally {
    clearTimeout(timer);
  }

  if (res.status === 401) {
    await clearDaemonToken();
    const unavailable = new Error('Local recovery daemon session token rejected.');
    unavailable.code = 'DAEMON_UNAVAILABLE';
    throw unavailable;
  }

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data?.error?.message || `Daemon returned HTTP ${res.status}`);
    err.code = data?.error?.code || (res.status === 429 ? 'RATE_LIMITED' : 'INTERNAL_SERVER_ERROR');
    throw err;
  }
  return data;
}

async function daemonRecover(url, { onProgress, titleHint }) {
  const started = await daemonPost('/api/resurrect', { url, titleHint });
  const jobId = started?.jobId;
  if (!jobId) {
    const err = new Error('Daemon did not return a jobId.');
    err.code = 'DAEMON_UNAVAILABLE';
    throw err;
  }

  const token = await getDaemonToken();
  const authHeaders = token ? { authorization: `Bearer ${token}` } : {};
  const sseRes = await fetch(`${DAEMON_BASE_URL}/api/resurrect/${encodeURIComponent(jobId)}/events`, {
    headers: { accept: 'text/event-stream', ...authHeaders },
  });

  if (sseRes.ok && sseRes.body?.getReader) {
    const reader = sseRes.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const parts = buffer.split('\n\n');
      buffer = parts.pop() ?? '';
      for (const chunk of parts) {
        const line = chunk.split('\n').find((l) => l.startsWith('data: '));
        if (!line) continue;
        let frame;
        try {
          frame = JSON.parse(line.slice(6));
        } catch {
          continue;
        }
        if (frame.type === 'progress') {
          onProgress({ phase: frame.phase, detail: frame.detail, ts: Date.now() });
        } else if (frame.type === 'done') {
          return frame.result;
        } else if (frame.type === 'error') {
          const err = new Error(frame.error?.message || 'Daemon recovery failed.');
          err.code = frame.error?.code || 'INTERNAL_SERVER_ERROR';
          throw err;
        }
      }
    }
  }

  // Polling fallback if streaming body wasn't readable
  const deadline = Date.now() + REQUEST_TIMEOUT_MS;
  while (Date.now() < deadline) {
    const res = await fetch(`${DAEMON_BASE_URL}/api/resurrect/${encodeURIComponent(jobId)}`, {
      headers: authHeaders,
    });
    const job = await res.json();
    if (job.status === 'completed' && job.result) return job.result;
    if (job.status === 'failed') {
      const err = new Error(job.error?.message || 'Daemon recovery failed.');
      err.code = job.error?.code || 'INTERNAL_SERVER_ERROR';
      throw err;
    }
    await new Promise((r) => setTimeout(r, 800));
  }
  const timeoutErr = new Error('The local recovery daemon took too long to respond.');
  timeoutErr.code = 'CONNECTION_TIMEOUT';
  throw timeoutErr;
}

function requestNative(type, payload = {}, onProgress = () => {}) {
  if (typeof chrome === 'undefined' || typeof chrome.runtime?.connectNative !== 'function') {
    const error = new Error('Open LinkResurrector in Chrome or Brave to use its native recovery helper.');
    error.code = 'NATIVE_HELPER_UNAVAILABLE';
    return Promise.reject(error);
  }

  return new Promise((resolve, reject) => {
    let port;
    try {
      port = chrome.runtime.connectNative(NATIVE_HOST_NAME);
    } catch (cause) {
      const error = new Error('The LinkResurrector native helper is not installed or is not allowed for this extension.');
      error.code = 'NATIVE_HELPER_UNAVAILABLE';
      error.cause = cause;
      reject(error);
      return;
    }

    const requestId = globalThis.crypto?.randomUUID?.() ?? `lr_${Date.now()}_${Math.random().toString(36).slice(2)}`;
    let settled = false;
    const timeout = setTimeout(() => {
      const error = new Error('The on-device recovery helper took too long to respond.');
      error.code = 'CONNECTION_TIMEOUT';
      finish(reject, error);
    }, REQUEST_TIMEOUT_MS);

    function finish(handler, value) {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      try { port.disconnect(); } catch { /* port may already be closed */ }
      handler(value);
    }

    port.onMessage.addListener((message) => {
      if (message?.requestId !== requestId) return;
      if (message.type === 'progress') {
        onProgress({ phase: message.phase, detail: message.detail, ts: Date.now() });
      } else if (message.type === 'done') {
        finish(resolve, message.result);
      } else if (message.type === 'error') {
        const error = new Error(message.error?.message ?? 'Native recovery failed.');
        error.code = message.error?.code ?? 'INTERNAL_SERVER_ERROR';
        finish(reject, error);
      }
    });

    port.onDisconnect.addListener(() => {
      if (settled) return;
      const detail = chrome.runtime.lastError?.message;
      const error = new Error(detail
        ? `Native helper disconnected: ${detail}`
        : 'Native helper disconnected before the recovery finished.');
      error.code = 'NATIVE_HELPER_DISCONNECTED';
      finish(reject, error);
    });

    try {
      port.postMessage({ requestId, type, ...payload });
    } catch (cause) {
      const error = new Error('Could not send a request to the native recovery helper.');
      error.code = 'NATIVE_HELPER_UNAVAILABLE';
      error.cause = cause;
      finish(reject, error);
    }
  });
}
