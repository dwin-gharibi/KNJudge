'use strict';

const http = require('node:http');
const path = require('node:path');
const { spawn } = require('node:child_process');

const ROOT = path.resolve(__dirname, '..');

const MONGODB_URI = process.env.MONGODB_URI_TEST
  || process.env.MONGODB_URI
  || 'mongodb://127.0.0.1:27017/knjudge-fleet?replicaSet=rs0&directConnection=true';

const WORKER_TOKEN = 'fleet-check-worker-token-0123456789abcdef';

const checks = [];
const record = (name, ok, detail = '') => {
  checks.push({ name, ok, detail });
  process.stdout.write(`  ${ok ? '[32m✓[0m' : '[31m✕[0m'} ${name}${detail ? `\n      ${detail}` : ''}\n`);
};

const sleep = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

async function until(probe, { timeoutMs = 60_000, everyMs = 500, what = 'condition' } = {}) {
  const deadline = Date.now() + timeoutMs;
  let last;
  while (Date.now() < deadline) {
    last = await probe().catch(() => null);
    if (last) return last;
    await sleep(everyMs);
  }
  throw new Error(`timed out waiting for ${what}`);
}

function environment(extra = {}) {
  return {
    ...process.env,
    NODE_ENV: 'test',
    LOG_LEVEL: 'error',
    RATE_LIMIT_ENABLED: 'false',
    BCRYPT_ROUNDS: '4',
    MONGODB_URI,
    JWT_ACCESS_SECRET: 'fleet-access-secret-long-enough-for-the-config-ok',
    JWT_REFRESH_SECRET: 'fleet-refresh-secret-long-enough-for-the-config-k',
    JUDGE_WORKER_TOKEN: WORKER_TOKEN,
    ...extra,
  };
}

function startWorker(id, { apiUrl, judges = 'jest,cypress,command,react,express' } = {}) {
  const child = spawn(process.execPath, [path.join(ROOT, 'server', 'worker', 'index.js')], {
    env: environment({
      JUDGE_API_URL: apiUrl,
      JUDGE_WORKER_ID: id,
      JUDGE_WORKER_JUDGES: judges,
      JUDGE_WORKER_CONCURRENCY: '2',
      JUDGE_POLL_INTERVAL_MS: '700',
      MONGODB_URI: '',
    }),
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  const log = [];
  child.stdout.on('data', (chunk) => log.push(String(chunk)));
  child.stderr.on('data', (chunk) => log.push(String(chunk)));

  return { child, log, id };
}

function stopWorker(worker, signal = 'SIGTERM') {
  return new Promise((resolve) => {
    if (worker.child.exitCode !== null || worker.child.signalCode) return resolve();
    worker.child.once('close', () => resolve());
    worker.child.kill(signal);
    setTimeout(() => {
      worker.child.kill('SIGKILL');
      resolve();
    }, 12_000).unref();
  });
}

async function main() {
  process.stdout.write('\nKNJudge judge-fleet check\n');
  process.stdout.write(`  ${'─'.repeat(66)}\n`);
  process.stdout.write(`  database  ${MONGODB_URI.replace(/\/\/[^@]*@/, '//***@')}\n\n`);

  Object.assign(process.env, environment());

  const db = require(path.join(ROOT, 'server', 'src', 'config', 'db'));
  await db.connect(MONGODB_URI);
  await db.mongoose.connection.dropDatabase();

  await new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [
      path.join(ROOT, 'server', 'scripts', 'provision.js'), '--reset', '--scale=demo', '--quiet',
    ], { env: environment(), stdio: ['ignore', 'pipe', 'pipe'] });

    let output = '';
    child.stdout.on('data', (chunk) => { output += chunk; });
    child.stderr.on('data', (chunk) => { output += chunk; });
    child.on('close', (code) => (code === 0
      ? resolve(output)
      : reject(new Error(`provisioning exited ${code}:\n${output.slice(-1500)}`))));
  });

  const JudgeJob = require(path.join(ROOT, 'server', 'src', 'models', 'JudgeJob'));
  const Submission = require(path.join(ROOT, 'server', 'src', 'models', 'Submission'));
  const WorkerModel = require(path.join(ROOT, 'server', 'src', 'models', 'Worker'));

  const queued = await JudgeJob.findOne({}).sort({ createdAt: -1 });
  record('provisioning queues a job for the worker-judged exercise', Boolean(queued),
    queued ? `job ${queued._id} (${queued.judge})` : 'no job was queued');

  const server = http.createServer(require(path.join(ROOT, 'server', 'src', 'app'))());
  const port = await new Promise((resolve) => {
    const probe = http.createServer();
    probe.listen(0, '127.0.0.1', () => {
      const { port: chosen } = probe.address();
      probe.close(() => resolve(chosen));
    });
  });
  const apiUrl = `http://127.0.0.1:${port}`;

  const early = startWorker('fleet-early', { apiUrl });
  await sleep(3500);

  const earlyAlive = early.child.exitCode === null;
  record('a worker started before the API keeps retrying instead of exiting', earlyAlive,
    earlyAlive
      ? 'still running after 3.5s with nothing to talk to'
      : `exited with code ${early.child.exitCode} — this is the crash loop`);

  await new Promise((resolve) => server.listen(port, '127.0.0.1', resolve));
  process.stdout.write(`\n  api       ${apiUrl}\n\n`);

  const second = startWorker('fleet-second', { apiUrl });

  const registered = await until(async () => {
    const rows = await WorkerModel.find({}).lean();
    return rows.length >= 2 ? rows : null;
  }, { timeoutMs: 45_000, what: 'both workers to register' }).catch(() => []);

  record('both workers register with the API', registered.length >= 2,
    `${registered.length} registered: ${registered.map((row) => row.workerId).join(', ')}`);

  const declares = registered.every((row) => row.judges.includes('react') && row.judges.includes('express'));
  record('workers declare the framework judges', declares,
    registered.map((row) => `${row.workerId}: ${row.judges.join('/')}`).join(' · '));

  const finished = await until(async () => {
    const job = await JudgeJob.findById(queued._id).lean();
    return ['succeeded', 'failed'].includes(job?.status) ? job : null;
  }, { timeoutMs: 120_000, everyMs: 1000, what: 'the job to finish' }).catch(() => null);

  record('the queued job is claimed and reported', finished?.status === 'succeeded',
    finished ? `status ${finished.status}${finished.error ? ` — ${finished.error}` : ''}` : 'never finished');

  record('the job ran on a worker, not on the API', Boolean(finished?.claimedBy),
    finished?.claimedBy ? `claimed by ${finished.claimedBy}` : 'no worker claimed it');

  const graded = await Submission.findById(finished?.submission).lean().catch(() => null);
  record('the API recomputes the score from the worker report',
    Boolean(graded) && graded.judgeStatus === 'done' && graded.score > 0,
    graded ? `judgeStatus=${graded.judgeStatus} score=${graded.score}` : 'no submission');

  await WorkerModel.deleteOne({ workerId: 'fleet-second' });

  const reregistered = await until(async () => {
    const row = await WorkerModel.findOne({ workerId: 'fleet-second' }).lean();
    return row || null;
  }, { timeoutMs: 45_000, what: 'the worker to re-register' }).catch(() => null);

  record('a worker the API has forgotten re-registers itself', Boolean(reregistered),
    reregistered ? 'came back on its own' : 'never came back');

  await stopWorker(second);
  const afterStop = await until(async () => {
    const row = await WorkerModel.findOne({ workerId: 'fleet-second' }).lean();
    return row?.status === 'offline' ? row : null;
  }, { timeoutMs: 20_000, what: 'the worker to deregister' }).catch(() => null);

  record('a stopped worker deregisters rather than lingering as online',
    afterStop?.status === 'offline',
    afterStop ? 'marked offline immediately' : 'still reporting as online after SIGTERM');

  const counters = await WorkerModel.find({}).lean();
  const negative = counters.filter((row) => row.currentJobs < 0);
  record('no worker has a negative in-flight counter', negative.length === 0,
    counters.map((row) => `${row.workerId}=${row.currentJobs}`).join(' · '));

  await stopWorker(early);
  await new Promise((resolve) => server.close(resolve));
  await db.disconnect().catch(() => {});

  const failed = checks.filter((check) => !check.ok);
  process.stdout.write(`\n  ${'─'.repeat(66)}\n`);
  process.stdout.write(`  ${checks.length - failed.length} of ${checks.length} checks passed\n\n`);

  if (failed.length > 0) {
    process.stdout.write('  worker output\n');
    for (const worker of [early, second]) {
      process.stdout.write(`  --- ${worker.id} ---\n${worker.log.join('').slice(-2000)}\n`);
    }
  }

  process.exitCode = failed.length === 0 ? 0 : 1;
}

main().catch(async (error) => {
  process.stderr.write(`\nfleet check failed: ${error.stack}\n`);
  process.exitCode = 1;
}).finally(() => {
  setTimeout(() => process.exit(process.exitCode ?? 0), 500).unref();
});
