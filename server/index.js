/** Optional development HTTP API. The extension uses native-host.js instead. */
import { randomBytes } from 'node:crypto';
import { mkdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { createLogger } from './src/logger.js';
import { createEngine, config } from './src/engine.js';
import { createJobStore } from './src/jobs/jobStore.js';
import { createApiServer } from './src/api/routes.js';

const logger = createLogger('server');
const engine = createEngine();
const jobStore = createJobStore({ config, logger: createLogger('jobs') });

const bindHost = '127.0.0.1';
const authToken = randomBytes(32).toString('hex');

function writeDaemonTokenFile(token) {
  const home = homedir();
  const base =
    process.platform === 'darwin'
      ? join(home, 'Library', 'Application Support', 'LinkResurrector')
      : process.platform === 'win32'
        ? join(process.env.LOCALAPPDATA || home, 'LinkResurrector')
        : process.env.XDG_RUNTIME_DIR
          ? join(process.env.XDG_RUNTIME_DIR, 'linkresurrector')
          : join(home, '.local', 'share', 'linkresurrector');
  mkdirSync(base, { recursive: true, mode: 0o700 });
  const tokenPath = join(base, 'daemon-session.token');
  writeFileSync(tokenPath, token, { mode: 0o600 });
  return tokenPath;
}

const tokenFilePath = writeDaemonTokenFile(authToken);

function jobRunner(job, { progress, finishSuccess, finishError }, extra = {}) {
  return engine.recover(job.url, {
    titleHint: typeof extra.titleHint === 'string' ? extra.titleHint.slice(0, 300) : undefined,
    onProgress: (event) => progress(event.phase, event.detail),
  }).then(finishSuccess).catch((error) => {
    finishError(error?.code ?? 'INTERNAL_SERVER_ERROR', error?.message ?? 'Recovery failed.');
  });
}

const server = createApiServer({
  jobStore,
  jobRunner,
  verifyUrl: engine.verify,
  search: engine.search,
  mentions: engine.mentionSources,
  config,
  logger,
  authToken,
});

server.listen(config.port, bindHost, () => {
  logger.info('LinkResurrector development API listening', {
    host: bindHost,
    port: config.port,
    tokenPreview: `${authToken.slice(0, 4)}...${authToken.slice(-4)}`,
    searchCoverage: engine.coverage,
    maxDepth: config.maxDepth,
    timeBudgetMs: config.timeBudgetMs,
  });
});

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    logger.info('shutting down', { signal });
    try { unlinkSync(tokenFilePath); } catch {}
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 2000).unref();
  });
}
