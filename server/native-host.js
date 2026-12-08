#!/usr/bin/env node
/** Chrome Native Messaging host. stdout is reserved for framed JSON only. */
import { createEngine, config } from './src/engine.js';
import { createLogger } from './src/logger.js';
import { createNativeDecoder, encodeNativeMessage } from './src/nativeProtocol.js';
import { randomUUID } from 'node:crypto';
import { closeSync, constants, lstatSync, mkdirSync, openSync, readFileSync, writeSync } from 'node:fs';
import { open, readFile, stat, unlink } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';

const logger = createLogger('native-host');
let activeRecovery = false;
let inputFailed = false;
const engine = createEngine();

function getPrivateRuntimeDir() {
  const home = homedir();
  const base =
    process.platform === 'darwin'
      ? join(home, 'Library', 'Application Support', 'LinkResurrector')
      : process.platform === 'win32'
        ? join(process.env.LOCALAPPDATA || home, 'LinkResurrector')
        : process.env.XDG_RUNTIME_DIR
          ? join(process.env.XDG_RUNTIME_DIR, 'linkresurrector')
          : join(home, '.local', 'share', 'linkresurrector');
  try {
    mkdirSync(base, { recursive: true, mode: 0o700 });
    return base;
  } catch {
    return null;
  }
}

// LR_LOCK_PATH exists for deterministic testing; production uses a
// user-private runtime directory so shared /tmp cannot be pre-created.
const uid = typeof process.getuid === 'function' ? process.getuid() : 'user';
const privateDir = getPrivateRuntimeDir();
const lockPath = process.env.LR_LOCK_PATH
  ?? (privateDir ? join(privateDir, `linkresurrector-${uid}.lock`) : null);

/**
 * Content-free diagnostics: timestamps, PIDs and event kinds only — never
 * URLs or recovered data. Chrome discards the helper's stderr, so this
 * append-only log is the only way to see whether/why the process died.
 */
const diagPath = privateDir ? join(privateDir, `linkresurrector-helper-diag-${uid}.log`) : null;
const daemonTokenPath = privateDir ? join(privateDir, 'daemon-session.token') : null;

function readDaemonToken() {
  if (!daemonTokenPath) return null;
  try {
    const info = lstatSync(daemonTokenPath);
    if (!info.isFile() || info.size === 0 || info.size > 256) return null;
    if (typeof process.getuid === 'function' && info.uid !== process.getuid()) return null;
    if (process.platform !== 'win32' && (info.mode & 0o077) !== 0) return null;
    const raw = readFileSync(daemonTokenPath, 'utf8').trim();
    return /^[A-Za-z0-9_-]{32,128}$/.test(raw) ? raw : null;
  } catch {
    return null;
  }
}
function diag(event, fields = {}) {
  if (!diagPath) return;
  let fd = null;
  try {
    const flags =
      constants.O_WRONLY |
      constants.O_CREAT |
      constants.O_APPEND |
      (constants.O_NOFOLLOW ?? 0);
    fd = openSync(diagPath, flags, 0o600);
    writeSync(fd, `${JSON.stringify({ ts: new Date().toISOString(), event, pid: process.pid, ...fields })}\n`);
  } catch { /* diagnostics must never break the host */ }
  finally {
    if (fd !== null) {
      try { closeSync(fd); } catch { /* ignore */ }
    }
  }
}
diag('launch', { node: process.versions.node });
process.on('uncaughtException', (error) => {
  diag('crash', { kind: 'uncaughtException', message: String(error?.message ?? error), at: String(error?.stack ?? '').split('\n')[1] ?? '' });
  process.exit(1);
});
process.on('unhandledRejection', (reason) => {
  diag('crash', { kind: 'unhandledRejection', message: String(reason?.message ?? reason) });
  process.exit(1);
});

function send(message) {
  try { process.stdout.write(encodeNativeMessage(message)); }
  catch (error) { logger.error('could not write native response', { message: error.message }); process.exitCode = 1; }
}

function validUrl(value) {
  if (typeof value !== 'string' || value.length > 8192) return null;
  try {
    const url = new URL(value);
    if (!['http:', 'https:'].includes(url.protocol) || !url.hostname || url.username || url.password) return null;
    return url.href;
  } catch { return null; }
}

async function handle(message) {
  const requestId = typeof message?.requestId === 'string' && /^[\w-]{1,100}$/.test(message.requestId)
    ? message.requestId
    : null;
  if (!requestId) return;
  diag('request', { type: message?.type ?? null });
  try {
    if (message.type === 'health') {
      send({ requestId, type: 'done', result: { ok: true, version: '1.3.0', runtime: 'native-messaging', searchCoverage: engine.coverage, mentionSources: engine.mentionSources, maxDepth: config.maxDepth, daemonToken: readDaemonToken() } });
      return;
    }
    if (message.type === 'daemon_token') {
      send({ requestId, type: 'done', result: { daemonToken: readDaemonToken() } });
      return;
    }
    const url = validUrl(message.url);
    if (!url) {
      send({ requestId, type: 'error', error: { code: 'INVALID_URL', message: 'Provide a valid HTTP or HTTPS URL without embedded credentials.' } });
      return;
    }
    if (message.type === 'verify') {
      send({ requestId, type: 'done', result: await engine.verify(url) });
      return;
    }
    if (message.type !== 'recover') {
      send({ requestId, type: 'error', error: { code: 'INVALID_REQUEST', message: 'Unknown native helper request.' } });
      return;
    }
    // Claim the slot synchronously (before any await) so two requests decoded
    // back-to-back cannot both pass this check-then-act guard.
    if (activeRecovery) {
      send({ requestId, type: 'error', error: { code: 'RATE_LIMITED', message: 'A recovery job is already running on this helper.' } });
      return;
    }
    activeRecovery = true;
    let releaseLock = null;
    try {
      releaseLock = await acquireRecoveryLock();
      if (!releaseLock) {
        send({ requestId, type: 'error', error: { code: 'RATE_LIMITED', message: 'Another LinkResurrector recovery is already running for this computer user.' } });
        return;
      }
      const result = await engine.recover(url, {
        titleHint: typeof message.titleHint === 'string' ? message.titleHint.slice(0, 300) : undefined,
        onProgress: (event) => send({ requestId, type: 'progress', phase: String(event.phase ?? '').slice(0, 80), detail: String(event.detail ?? '').slice(0, 1000) }),
      });
      // Release the cross-process slot BEFORE answering: the extension starts
      // its next queued recovery as soon as this frame lands, and a helper
      // launched in that window must not see a finished job's lock.
      await releaseLock();
      releaseLock = null;
      send({ requestId, type: 'done', result });
    } finally {
      activeRecovery = false;
      if (releaseLock) await releaseLock();
    }
  } catch (error) {
    const safeMsg = String(error?.message ?? 'Recovery failed.');
    logger.error('native request failed', { requestId, code: error?.code ?? 'INTERNAL_SERVER_ERROR', message: safeMsg });
    diag('error-reply', { code: error?.code ?? 'INTERNAL_SERVER_ERROR' });
    send({ requestId, type: 'error', error: { code: error?.code ?? 'INTERNAL_SERVER_ERROR', message: safeMsg.slice(0, 500) } });
  }
}

async function acquireRecoveryLock() {
  if (!lockPath) return null;
  const token = randomUUID();
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const handle = await open(lockPath, 'wx', 0o600);
      await handle.writeFile(JSON.stringify({ pid: process.pid, startedAt: Date.now(), token }));
      await handle.close();
      return async () => {
        try {
          const current = JSON.parse(await readFile(lockPath, 'utf8'));
          if (current?.token === token) await unlink(lockPath);
        } catch { /* already removed or replaced */ }
      };
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
      try {
        const [raw, info] = await Promise.all([readFile(lockPath, 'utf8'), stat(lockPath)]);
        let record = null;
        try { record = JSON.parse(raw); } catch { /* corrupt record */ }
        let alive = false;
        if (record && Number.isInteger(record.pid) && record.pid > 0) {
          try { process.kill(record.pid, 0); alive = true; } catch (probeError) { alive = probeError.code === 'EPERM'; }
        }
        // A live owner holds the job (unless it timed out after 2 minutes).
        // A dead owner has provably released it, so reclaim immediately;
        // a corrupt record gets the safety window.
        if (alive && Date.now() - (record?.startedAt ?? 0) < 120_000) return null;
        if (!record && Date.now() - info.mtimeMs < 5 * 60_000) return null;
        // Re-verify inode/dev before unlinking to close the stale-lock TOCTOU window.
        const currentInfo = await stat(lockPath);
        if (currentInfo.ino !== info.ino || currentInfo.dev !== info.dev) continue;
        await unlink(lockPath);
      } catch (inspectError) {
        if (inspectError.code === 'ENOENT') continue;
        return null;
      }
    }
  }
  return null;
}

process.stdin.on('data', createNativeDecoder((message) => { void handle(message); }, (error) => {
  inputFailed = true;
  logger.error('invalid native input', { message: error.message });
  diag('invalid-input', { message: error.message });
  process.exitCode = 1;
  process.stdin.destroy();
}));
process.stdin.on('end', () => {
  if (!inputFailed) process.exitCode ??= 0;
  diag('exit', { code: process.exitCode ?? 0 });
});
process.stdin.on('error', (error) => {
  logger.error('native input failed', { message: error.message });
  diag('input-error', { message: error.message });
  process.exitCode = 1;
});
