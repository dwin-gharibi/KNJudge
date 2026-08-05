'use strict';

const crypto = require('node:crypto');
const mongoose = require('mongoose');
const JudgeJob = require('../models/JudgeJob');
const Worker = require('../models/Worker');
const Asset = require('../models/Asset');
const storage = require('../services/storage.service');
const queue = require('../services/judge/queue.service');
const registry = require('../services/judge/registry');
const { getDispatch } = require('../services/judge/dispatch');
const { getSettings } = require('../services/settings.service');
const asyncHandler = require('../utils/asyncHandler');
const ApiError = require('../utils/ApiError');
const { ok } = require('../utils/http');
const logger = require('../utils/logger');
const config = require('../config/env');

const { JOB_STATUS } = JudgeJob;

function tokenMatches(presented) {
  const expected = config.judge.workerToken;
  if (!expected) return false;
  const a = Buffer.from(String(presented || ''));
  const b = Buffer.from(expected);
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

const authenticateWorker = asyncHandler(async (req, res, next) => {
  if (!config.judge.workerToken) {
    throw ApiError.forbidden(
      'No worker token is configured on this instance, so the judge fleet is disabled.',
      { code: 'WORKER_AUTH_DISABLED' },
    );
  }

  const header = req.get('authorization') || '';
  const presented = header.startsWith('Bearer ') ? header.slice(7) : '';
  if (!tokenMatches(presented)) {
    throw ApiError.unauthorized('Invalid worker credentials.', { code: 'WORKER_UNAUTHORISED' });
  }

  const workerId = String(req.get('x-worker-id') || req.body?.workerId || '').slice(0, 80);
  if (!/^[\w.-]{4,80}$/.test(workerId)) {
    throw ApiError.badRequest('A worker must identify itself with an X-Worker-Id header.', {
      code: 'WORKER_ID_MISSING',
    });
  }
  req.workerId = workerId;
  return next();
});

const register = asyncHandler(async (req, res) => {
  const judges = (Array.isArray(req.body.judges) ? req.body.judges : [])
    .map(String)
    .filter((judge) => registry.workerJudges().includes(judge));

  if (judges.length === 0) {
    throw ApiError.validation([{
      field: 'judges',
      message: `A worker must declare at least one runnable judge: ${registry.workerJudges().join(', ')}.`,
    }]);
  }

  const worker = await Worker.findOneAndUpdate(
    { workerId: req.workerId },
    {
      $set: {
        hostname: String(req.body.hostname || '').slice(0, 160),
        version: String(req.body.version || '').slice(0, 40),
        judges,
        concurrency: Math.max(1, Math.min(64, Number(req.body.concurrency) || 1)),
        status: 'idle',
        lastSeenAt: new Date(),
        expiresAt: new Date(Date.now() + 86400_000),
      },
      $setOnInsert: { registeredAt: new Date() },
    },
    { new: true, upsert: true },
  );

  const settings = await getSettings();
  logger.info('Judge worker registered', { workerId: worker.workerId, judges });

  return ok(res, {
    worker: worker.toJSON(),
    settings: {
      heartbeatIntervalMs: Math.floor(settings.judging.workerHeartbeatTimeoutMs / 3),
      maxConcurrentJobs: settings.judging.maxConcurrentJobs,
    },
  });
});

const deregister = asyncHandler(async (req, res) => {
  await Worker.updateOne(
    { workerId: req.workerId },
    { $set: { status: 'offline', currentJobs: 0, lastSeenAt: new Date() } },
  );
  logger.info('Judge worker deregistered', { workerId: req.workerId });
  return ok(res, { deregistered: true });
});

const claim = asyncHandler(async (req, res) => {
  const worker = await Worker.findOne({ workerId: req.workerId });
  if (!worker) {
    throw ApiError.badRequest('Register before claiming work.', { code: 'WORKER_NOT_REGISTERED' });
  }

  const settings = await getSettings();
  const wanted = (Array.isArray(req.body.judges) ? req.body.judges.map(String) : worker.judges)
    .filter((judge) => worker.judges.includes(judge))
    .filter((judge) => settings.judging.enabledJudges.includes(judge));

  if (wanted.length === 0) return ok(res, { job: null });

  const dispatch = await getDispatch();
  const job = await dispatch.claim({
    workerId: req.workerId,
    judges: wanted,
    leaseMs: settings.judging.workerHeartbeatTimeoutMs,
    blockMs: Math.min(config.judge.brokerBlockMs, 20_000),
  });

  if (job) {
    await Worker.updateOne(
      { workerId: req.workerId },
      { $set: { lastSeenAt: new Date(), status: 'busy' }, $inc: { 'stats.claimed': 1, currentJobs: 1 } },
    );
  } else {
    await Worker.updateOne(
      { workerId: req.workerId, currentJobs: mongoose.trusted({ $lte: 0 }) },
      { $set: { lastSeenAt: new Date(), status: 'idle' } },
    );
    await Worker.updateOne(
      { workerId: req.workerId, currentJobs: mongoose.trusted({ $gt: 0 }) },
      { $set: { lastSeenAt: new Date() } },
    );
  }

  if (!job) return ok(res, { job: null });

  return ok(res, {
    job: {
      id: String(job._id),
      fence: job.fence,
      judge: job.judge,
      timeoutMs: job.timeoutMs,
      attempt: job.attempts,
      config: job.payload.config,
      sources: job.payload.sources,
      tests: job.payload.tests.map((test) => ({
        id: String(test.test),
        title: test.title,
        kind: test.kind,
        config: test.config,
      })),
      submissionAssetId: job.payload.submissionAsset ? String(job.payload.submissionAsset) : null,
      judgeAssetId: job.payload.judgeAsset ? String(job.payload.judgeAsset) : null,
    },
  });
});

const fetchJobAsset = asyncHandler(async (req, res) => {
  const job = await findClaimedJob(req.params.id, req.workerId);

  const kind = req.params.kind;
  const assetId = kind === 'submission' ? job.payload.submissionAsset
    : kind === 'bundle' ? job.payload.judgeAsset
      : null;

  if (!assetId) throw ApiError.notFound(`This job has no ${kind} archive.`, { code: 'ASSET_NOT_FOUND' });

  const asset = await Asset.findById(assetId);
  if (!asset) throw ApiError.notFound('That archive no longer exists.', { code: 'ASSET_NOT_FOUND' });

  const content = await storage.read(asset);
  res.setHeader('Content-Type', asset.contentType);
  res.setHeader('Content-Length', String(content.length));
  res.setHeader('X-Checksum-SHA256', asset.checksum);
  return res.end(content);
});

const heartbeat = asyncHandler(async (req, res) => {
  const job = await findClaimedJob(req.params.id, req.workerId, { fence: req.body.fence });

  job.status = JOB_STATUS.RUNNING;
  job.heartbeatAt = new Date();
  if (!job.startedAt) job.startedAt = new Date();
  await job.save();

  await Worker.updateOne({ workerId: req.workerId }, { $set: { lastSeenAt: new Date() } });

  return ok(res, { continue: true, status: job.status });
});

const submitResult = asyncHandler(async (req, res) => {
  const job = await findClaimedJob(req.params.id, req.workerId, { fence: req.body.fence });

  const report = {
    results: Array.isArray(req.body.results) ? req.body.results.slice(0, 500) : [],
    stdout: String(req.body.stdout || ''),
    stderr: String(req.body.stderr || ''),
    exitCode: req.body.exitCode ?? null,
    durationMs: Number(req.body.durationMs) || 0,
    failed: Boolean(req.body.failed),
  };

  job.status = report.failed ? JOB_STATUS.FAILED : JOB_STATUS.SUCCEEDED;
  job.finishedAt = new Date();
  job.result = {
    results: report.results,
    stdout: report.stdout.slice(0, 60_000),
    stderr: report.stderr.slice(0, 60_000),
    exitCode: report.exitCode,
    durationMs: report.durationMs,
  };
  if (report.failed) job.error = String(req.body.error || 'The judge reported a failure.').slice(0, 2000);
  await job.save();

  await queue.applyResult(job, report);

  await Worker.updateOne(
    { workerId: req.workerId },
    {
      $set: { lastSeenAt: new Date(), status: 'idle' },
      $inc: {
        currentJobs: -1,
        'stats.totalDurationMs': report.durationMs,
        ...(report.failed ? { 'stats.failed': 1 } : { 'stats.succeeded': 1 }),
      },
    },
  );
  await Worker.updateOne(
    { workerId: req.workerId, currentJobs: mongoose.trusted({ $lt: 0 }) },
    { $set: { currentJobs: 0 } },
  );

  await (await getDispatch()).ack(job).catch(() => {});

  logger.info('Judge job finished', {
    job: String(job._id), status: job.status, durationMs: report.durationMs,
  });
  return ok(res, { accepted: true, status: job.status });
});

const status = asyncHandler(async (req, res) => {
  const settings = await getSettings();
  const [workers, stats] = await Promise.all([
    Worker.find({}).sort({ lastSeenAt: -1 }).limit(100),
    queue.queueStats(),
  ]);

  const alive = workers.filter((worker) => worker.isAlive(settings.judging.workerHeartbeatTimeoutMs));
  const capacity = alive.reduce((total, worker) => total + worker.concurrency, 0);

  const covered = new Set(alive.flatMap((worker) => worker.judges));
  const uncovered = registry.workerJudges()
    .filter((judge) => settings.judging.enabledJudges.includes(judge))
    .filter((judge) => !covered.has(judge));

  return ok(res, {
    workers: workers.map((worker) => worker.toJSON()),
    online: alive.length,
    capacity,
    queue: stats,
    dispatch: await (await getDispatch()).health(),
    uncoveredJudges: uncovered,
    judges: registry.catalogue(),
    enabledJudges: settings.judging.enabledJudges,
  });
});

const listJobs = asyncHandler(async (req, res) => {
  const filter = {};
  if (req.query.status) filter.status = String(req.query.status);
  if (req.query.judge) filter.judge = String(req.query.judge);
  if (req.query.submission && mongoose.Types.ObjectId.isValid(String(req.query.submission))) {
    filter.submission = req.query.submission;
  }

  const jobs = await JudgeJob.find(filter).sort({ createdAt: -1 }).limit(100);
  return ok(res, jobs.map((job) => job.toJSON()));
});

const getJob = asyncHandler(async (req, res) => {
  const job = await JudgeJob.findById(req.params.id);
  if (!job) throw ApiError.notFound('That job does not exist.', { code: 'JOB_NOT_FOUND' });
  return ok(res, {
    ...job.toJSON(),
    stdout: job.result?.stdout || '',
    stderr: job.result?.stderr || '',
    exitCode: job.result?.exitCode ?? null,
  });
});

const retryJob = asyncHandler(async (req, res) => {
  const job = await JudgeJob.findById(req.params.id);
  if (!job) throw ApiError.notFound('That job does not exist.', { code: 'JOB_NOT_FOUND' });

  job.status = JOB_STATUS.QUEUED;
  job.claimedBy = null;
  job.claimedAt = null;
  job.heartbeatAt = null;
  job.error = '';
  job.attempts = 0;
  await job.save();

  return ok(res, job.toJSON());
});

const reap = asyncHandler(async (req, res) => {
  const settings = await getSettings();
  const outcome = await JudgeJob.reapStale({
    heartbeatTimeoutMs: settings.judging.workerHeartbeatTimeoutMs,
  });
  return ok(res, outcome);
});

async function findClaimedJob(id, workerId, { fence } = {}) {
  if (!mongoose.Types.ObjectId.isValid(String(id))) {
    throw ApiError.notFound('That job does not exist.', { code: 'JOB_NOT_FOUND' });
  }
  const job = await JudgeJob.findById(id);
  if (!job) throw ApiError.notFound('That job does not exist.', { code: 'JOB_NOT_FOUND' });

  if (job.claimedBy !== workerId) {
    throw ApiError.forbidden('This job is held by another worker.', { code: 'JOB_NOT_YOURS' });
  }
  if (fence !== undefined && Number(fence) !== job.fence) {
    throw ApiError.conflict(
      'This job has been reassigned since you claimed it; discard your result.',
      { code: 'JOB_FENCED' },
    );
  }
  if ([JOB_STATUS.SUCCEEDED, JOB_STATUS.CANCELLED].includes(job.status)) {
    throw ApiError.conflict('This job is already finished.', { code: 'JOB_FINISHED' });
  }
  return job;
}

module.exports = {
  authenticateWorker,
  register,
  deregister,
  claim,
  fetchJobAsset,
  heartbeat,
  submitResult,
  status,
  listJobs,
  getJob,
  retryJob,
  reap,
};
