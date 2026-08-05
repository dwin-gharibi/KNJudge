'use strict';

const mongoose = require('mongoose');
const JudgeJob = require('../../models/JudgeJob');
const Submission = require('../../models/Submission');
const Result = require('../../models/Result');
const logger = require('../../utils/logger');
const { getSettings } = require('../settings.service');
const { summariseResults } = require('../grader');
const { needsWorker, getJudge } = require('./registry');
const { getDispatch } = require('./dispatch');

const { JOB_STATUS } = JudgeJob;

async function enqueueForSubmission(submission, exercise, tests) {
  const judgeKey = exercise.judge?.type || 'static';
  if (!needsWorker(judgeKey)) return null;

  const settings = await getSettings();
  if (!settings.judging.enabledJudges.includes(judgeKey)) {
    logger.warn('A submission needs a judge that is disabled on this instance', {
      judge: judgeKey, exercise: String(exercise._id),
    });
    return null;
  }

  const relevant = (tests || []).filter((test) => {
    const kind = String(test.kind || '');
    return kind.startsWith(`${judgeKey}.`) || kind === judgeKey;
  });

  const job = await JudgeJob.create({
    submission: submission._id,
    exercise: exercise._id,
    student: submission.student,
    judge: judgeKey,
    payload: {
      sources: submission.sources,
      submissionAsset: submission.archive || null,
      judgeAsset: exercise.judge?.config?.bundleAsset || null,
      config: exercise.judge?.config || {},
      tests: relevant.map((test) => ({
        test: test._id,
        title: test.title,
        kind: test.kind,
        weight: test.weight,
        sample: Boolean(test.sample),
        config: test.config,
      })),
    },
    timeoutMs: Math.min(
      settings.judging.defaultTimeoutMs,
      Number(exercise.judge?.config?.timeoutMs) || settings.judging.defaultTimeoutMs,
    ),
    maxAttempts: settings.judging.jobRetryLimit + 1,
  });

  await Submission.updateOne(
    { _id: submission._id },
    { $set: { judgeStatus: 'queued', judgeJob: job._id } },
  );

  try {
    const dispatch = await getDispatch();
    await dispatch.publish(job);
  } catch (error) {
    logger.warn('Could not publish a job to the broker; it will be polled instead', {
      job: String(job._id), error: error.message,
    });
  }

  logger.info('Queued a judge job', {
    job: String(job._id), judge: judgeKey, submission: String(submission._id),
  });
  return job;
}

async function applyResult(job, report) {
  const submission = await Submission.findById(job.submission);
  if (!submission) {
    logger.warn('A judge result arrived for a submission that no longer exists', {
      job: String(job._id),
    });
    return null;
  }

  const expected = new Map(job.payload.tests.map((test) => [String(test.test), test]));
  const merged = [...(submission.results || [])];
  const judge = getJudge(job.judge);

  for (const entry of report.results || []) {
    const key = String(entry.test || '');
    const definition = expected.get(key);
    if (!definition) {
      logger.warn('Discarded a judge result for an unexpected test', {
        job: String(job._id), test: key,
      });
      continue;
    }

    const index = merged.findIndex((result) => String(result.test) === key);
    const outcome = {
      test: definition.test,
      title: definition.title,
      kind: definition.kind,
      group: job.judge,
      mode: 'worker',
      weight: definition.weight,
      sample: Boolean(definition.sample),
      passed: Boolean(entry.passed),
      skipped: Boolean(entry.skipped),
      pending: false,
      verified: judge?.verified !== false,
      expected: String(entry.expected || definition.title).slice(0, 2000),
      actual: String(entry.actual || '').slice(0, 2000),
      evidence: (Array.isArray(entry.evidence) ? entry.evidence : [])
        .slice(0, 20)
        .map((line) => String(line).slice(0, 500)),
      durationMs: Number(entry.durationMs) || 0,
    };

    if (index === -1) merged.push(outcome);
    else merged[index] = { ...merged[index], ...outcome };
  }

  for (const definition of job.payload.tests) {
    const key = String(definition.test);
    if (merged.some((result) => String(result.test) === key)) continue;
    merged.push({
      test: definition.test,
      title: definition.title,
      kind: definition.kind,
      group: job.judge,
      mode: 'worker',
      weight: definition.weight,
      passed: false,
      skipped: true,
      pending: false,
      verified: false,
      expected: definition.title,
      actual: 'the judge did not report a result for this test',
      evidence: [],
      durationMs: 0,
    });
  }

  const totals = recomputeTotals(merged, submission.scorePolicy);
  submission.results = merged;
  submission.score = totals.score;
  submission.verifiedScore = totals.verifiedScore;
  submission.runtimeScore = totals.runtimeScore;
  submission.coverage = totals.coverage;
  submission.totals = totals.totals;
  submission.judgeStatus = report.failed ? 'failed' : 'done';
  submission.judgeOutput = {
    stdout: String(report.stdout || '').slice(0, 20_000),
    stderr: String(report.stderr || '').slice(0, 20_000),
    exitCode: report.exitCode ?? null,
    durationMs: Number(report.durationMs) || 0,
  };
  await submission.save();

  await Result.replaceForSubmission(submission);
  return submission;
}

function recomputeTotals(results, scorePolicy) {
  const report = summariseResults(results, scorePolicy);
  return {
    score: report.score,
    verifiedScore: report.verifiedScore,
    runtimeScore: report.runtimeScore,
    coverage: report.coverage,
    totals: report.totals,
  };
}

async function failJob(job, reason) {
  job.status = JOB_STATUS.FAILED;
  job.finishedAt = new Date();
  job.error = String(reason).slice(0, 2000);
  await job.save();

  await Submission.updateOne(
    { _id: job.submission },
    { $set: { judgeStatus: 'failed', 'judgeOutput.stderr': job.error } },
  );
}

async function queueStats() {
  const [byStatus, byJudge] = await Promise.all([
    JudgeJob.aggregate([{ $group: { _id: '$status', count: { $sum: 1 } } }]),
    JudgeJob.aggregate([
      { $match: { status: mongoose.trusted({ $in: [JOB_STATUS.QUEUED, JOB_STATUS.CLAIMED, JOB_STATUS.RUNNING] }) } },
      { $group: { _id: '$judge', count: { $sum: 1 } } },
    ]),
  ]);

  return {
    byStatus: Object.fromEntries(byStatus.map((row) => [row._id, row.count])),
    pendingByJudge: Object.fromEntries(byJudge.map((row) => [row._id, row.count])),
  };
}

module.exports = {
  enqueueForSubmission,
  applyResult,
  recomputeTotals,
  failJob,
  queueStats,
  JOB_STATUS,
};
