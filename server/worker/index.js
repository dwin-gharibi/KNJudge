'use strict';

const os = require('node:os');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const config = require('../src/config/env');
const logger = require('../src/utils/logger');
const { readZip } = require('../src/lib/archive/zip');
const { runJest } = require('./judges/jest');
const { runCypress } = require('./judges/cypress');
const { runCommand } = require('./judges/command');
const { runReact, runExpress } = require('./judges/framework');

const VERSION = require('../../package.json').version;

const JUDGES = {
  jest: runJest,
  cypress: runCypress,
  command: runCommand,
  react: runReact,
  express: runExpress,
};

const FATAL_CODES = new Set(['WORKER_UNAUTHORISED', 'WORKER_AUTH_DISABLED', 'WORKER_ID_MISSING']);

class Worker {
  constructor(options = {}) {
    this.apiUrl = (options.apiUrl || config.judge.apiUrl).replace(/\/+$/, '');
    this.token = options.token || config.judge.workerToken;
    this.workerId = options.workerId
      || config.judge.workerId
      || `${os.hostname()}-${crypto.randomBytes(4).toString('hex')}`;
    this.judges = (options.judges || config.judge.workerJudges).filter((judge) => JUDGES[judge]);
    this.concurrency = options.concurrency || config.judge.workerConcurrency;
    this.pollIntervalMs = options.pollIntervalMs || config.judge.pollIntervalMs;
    this.workspaceRoot = options.workspaceDir
      || config.judge.workspaceDir
      || path.join(os.tmpdir(), 'knjudge-worker');

    this.running = false;
    this.active = 0;
    this.stopping = false;
    this.heartbeatIntervalMs = 30_000;
    this.registered = false;
    this.presenceTimer = null;

    this.requestTimeoutMs = options.requestTimeoutMs || 45_000;
  }

  async call(method, endpoint, body = undefined, { raw = false } = {}) {
    const response = await fetch(`${this.apiUrl}/api/judge/workers${endpoint}`, {
      method,
      signal: AbortSignal.timeout(this.requestTimeoutMs),
      headers: {
        authorization: `Bearer ${this.token}`,
        'x-worker-id': this.workerId,
        ...(body ? { 'content-type': 'application/json' } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });

    if (raw) {
      if (!response.ok) throw new Error(`${method} ${endpoint} → ${response.status}`);
      return {
        buffer: Buffer.from(await response.arrayBuffer()),
        checksum: response.headers.get('x-checksum-sha256'),
      };
    }

    const payload = await response.json().catch(() => ({}));
    if (!response.ok) {
      const message = payload?.error?.message || `${response.status}`;
      const error = new Error(`${method} ${endpoint} → ${message}`);
      error.status = response.status;
      error.code = payload?.error?.code;
      throw error;
    }
    return payload.data;
  }

  async register() {
    const data = await this.call('POST', '/register', {
      workerId: this.workerId,
      hostname: os.hostname(),
      version: VERSION,
      judges: this.judges,
      concurrency: this.concurrency,
    });
    if (data?.settings?.heartbeatIntervalMs) {
      this.heartbeatIntervalMs = Math.max(5_000, data.settings.heartbeatIntervalMs);
    }
    this.registered = true;
    logger.info('Worker registered', {
      workerId: this.workerId, judges: this.judges, concurrency: this.concurrency,
    });
    return data;
  }

  async registerWithRetry({ attempts = Infinity } = {}) {
    let attempt = 0;
    for (;;) {
      if (this.stopping) return null;
      try {
        return await this.register();
      } catch (error) {
        attempt += 1;
        if (FATAL_CODES.has(error.code) || error.status === 401 || error.status === 403) {
          throw error;
        }
        if (attempt >= attempts) throw error;

        const wait = Math.min(30_000, 1000 * 2 ** Math.min(attempt - 1, 5));
        logger.warn('Could not register with the API; retrying', {
          attempt, waitMs: wait, error: error.message,
        });
        await sleep(wait);
      }
    }
  }

  async start() {
    if (!this.token) {
      throw new Error('JUDGE_WORKER_TOKEN is not set; the worker has no way to authenticate.');
    }
    if (this.judges.length === 0) {
      throw new Error('This worker declares no runnable judges.');
    }

    fs.mkdirSync(this.workspaceRoot, { recursive: true });
    await this.registerWithRetry();

    this.running = true;
    this.startPresence();
    this.loop();
  }

  startPresence() {
    this.presenceTimer = setInterval(() => {
      if (!this.running) return;
      this.register().catch((error) => {
        this.registered = false;
        logger.debug('Presence refresh failed', { error: error.message });
      });
    }, Math.max(15_000, this.heartbeatIntervalMs));
  }

  async stop() {
    this.stopping = true;
    this.running = false;
    if (this.presenceTimer) clearInterval(this.presenceTimer);

    const deadline = Date.now() + 30_000;
    while (this.active > 0 && Date.now() < deadline) {
      await sleep(200);
    }

    await this.call('POST', '/deregister', { workerId: this.workerId })
      .catch((error) => logger.debug('Deregister failed', { error: error.message }));

    logger.info('Worker stopped', { workerId: this.workerId, abandoned: this.active });
  }

  async loop() {
    let failures = 0;

    while (this.running) {
      try {
        if (this.active >= this.concurrency) {
          await sleep(this.pollIntervalMs);
          continue;
        }

        const data = await this.call('POST', '/claim', { judges: this.judges });
        failures = 0;

        if (!data?.job) {
          await sleep(this.pollIntervalMs);
          continue;
        }

        this.active += 1;
        this.execute(data.job)
          .catch((error) => logger.error('Job failed outright', { error: error.message }))
          .finally(() => { this.active -= 1; });
      } catch (error) {
        failures += 1;

        if (error.code === 'WORKER_NOT_REGISTERED') {
          this.registered = false;
          logger.warn('The API no longer knows this worker; re-registering');
          await this.registerWithRetry({ attempts: 5 }).catch((registerError) => {
            logger.error('Re-registration failed', { error: registerError.message });
          });
          continue;
        }

        const backoff = Math.min(30_000, this.pollIntervalMs * 2 ** Math.min(failures, 5));
        const wait = Math.round(backoff * (0.5 + Math.random() * 0.5));
        logger.warn('Claim failed; retrying', { error: error.message, failures, waitMs: wait });
        await sleep(wait);
      }
    }
  }

  async execute(job) {
    const workspace = path.join(this.workspaceRoot, `job-${job.id}-${crypto.randomBytes(3).toString('hex')}`);
    const started = Date.now();
    let heartbeat = null;

    logger.info('Running job', { job: job.id, judge: job.judge });

    try {
      fs.mkdirSync(workspace, { recursive: true });

      heartbeat = setInterval(() => {
        this.call('POST', `/jobs/${job.id}/heartbeat`, { fence: job.fence })
          .catch((error) => logger.debug('Heartbeat failed', { error: error.message }));
      }, this.heartbeatIntervalMs);
      heartbeat.unref?.();

      await this.materialise(job, workspace);

      const runner = JUDGES[job.judge];
      if (!runner) throw new Error(`This worker cannot run the "${job.judge}" judge.`);

      const outcome = await runner({
        job,
        workspace,
        projectDir: path.join(workspace, 'project'),
        bundleDir: path.join(workspace, 'bundle'),
        timeoutMs: job.timeoutMs,
      });

      await this.call('POST', `/jobs/${job.id}/result`, {
        fence: job.fence,
        results: outcome.results,
        stdout: outcome.stdout,
        stderr: outcome.stderr,
        exitCode: outcome.exitCode,
        durationMs: Date.now() - started,
        failed: Boolean(outcome.failed),
        error: outcome.error || '',
      });

      logger.info('Job reported', { job: job.id, results: outcome.results.length });
    } catch (error) {
      logger.error('Job errored', { job: job.id, error: error.message });
      await this.call('POST', `/jobs/${job.id}/result`, {
        fence: job.fence,
        results: [],
        stdout: '',
        stderr: String(error.stack || error.message).slice(0, 8000),
        exitCode: null,
        durationMs: Date.now() - started,
        failed: true,
        error: error.message,
      }).catch((reportError) => {
        if (reportError.code !== 'JOB_FENCED') {
          logger.error('Could not report a failure', { job: job.id, error: reportError.message });
        }
      });
    } finally {
      if (heartbeat) clearInterval(heartbeat);
      fs.rmSync(workspace, { recursive: true, force: true });
    }
  }

  async materialise(job, workspace) {
    const projectDir = path.join(workspace, 'project');
    const bundleDir = path.join(workspace, 'bundle');
    fs.mkdirSync(projectDir, { recursive: true });
    fs.mkdirSync(bundleDir, { recursive: true });

    if (job.submissionAssetId) {
      const { buffer, checksum } = await this.call('GET', `/jobs/${job.id}/asset/submission`, undefined, { raw: true });
      verifyChecksum(buffer, checksum, 'submission');
      extractInto(buffer, projectDir);
    } else {
      const { html = '', css = '', javascript = '' } = job.sources || {};
      fs.writeFileSync(path.join(projectDir, 'index.html'), html || '<!DOCTYPE html><html><body></body></html>');
      fs.writeFileSync(path.join(projectDir, 'styles.css'), css);
      fs.writeFileSync(path.join(projectDir, 'app.js'), javascript);
    }

    if (job.judgeAssetId) {
      const { buffer, checksum } = await this.call('GET', `/jobs/${job.id}/asset/bundle`, undefined, { raw: true });
      verifyChecksum(buffer, checksum, 'bundle');
      extractInto(buffer, bundleDir);
    }
  }
}

function extractInto(buffer, targetDir) {
  const { entries } = readZip(buffer);
  const root = path.resolve(targetDir);

  for (const entry of entries) {
    const destination = path.resolve(root, entry.name);
    if (destination !== root && !destination.startsWith(root + path.sep)) {
      throw new Error(`refusing to write ${entry.name} outside the workspace`);
    }
    fs.mkdirSync(path.dirname(destination), { recursive: true });
    fs.writeFileSync(destination, entry.content, { mode: 0o600 });
  }
  return entries.length;
}

function verifyChecksum(buffer, expected, what) {
  if (!expected) return;
  const actual = crypto.createHash('sha256').update(buffer).digest('hex');
  if (actual !== expected) {
    throw new Error(`the ${what} archive failed its checksum; the transfer was corrupted`);
  }
}

const sleep = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

if (require.main === module) {
  const worker = new Worker();

  const shutdown = (signal) => {
    logger.info('Worker shutting down', { signal });
    worker.stop().finally(() => process.exit(0));
  };
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));

  worker.start().catch((error) => {
    logger.error('Worker failed to start', { error: error.message });
    process.exit(1);
  });
}

module.exports = { Worker, extractInto };
