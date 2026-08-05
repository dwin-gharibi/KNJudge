'use strict';

const mongoose = require('mongoose');
const Submission = require('../models/Submission');
const Exercise = require('../models/Exercise');
const Result = require('../models/Result');
const User = require('../models/User');
const asyncHandler = require('../utils/asyncHandler');
const { ok } = require('../utils/http');
const { parsePagination } = require('../utils/pagination');
const { ROLES, isStaff } = require('../config/constants');

const toObjectId = (value) => new mongoose.Types.ObjectId(String(value));

const exercisesReport = asyncHandler(async (req, res) => {
  const match = {};
  if (req.query.exercise && mongoose.Types.ObjectId.isValid(String(req.query.exercise))) {
    match.exercise = toObjectId(req.query.exercise);
  }

  const rows = await Submission.aggregate([
    { $match: match },
    {
      $group: {
        _id: '$exercise',
        submissions: { $sum: 1 },
        students: { $addToSet: '$student' },
        averageScore: { $avg: '$score' },
        averageVerified: { $avg: '$verifiedScore' },
        bestScore: { $max: '$score' },
        worstScore: { $min: '$score' },
        fullMarks: { $sum: { $cond: [{ $gte: ['$score', 100] }, 1, 0] } },
        lateCount: { $sum: { $cond: ['$late', 1, 0] } },
        averageAttemptGap: { $avg: '$timeSpentMs' },
        lastSubmissionAt: { $max: '$createdAt' },
      },
    },
    {
      $lookup: {
        from: 'exercises',
        localField: '_id',
        foreignField: '_id',
        as: 'exercise',
      },
    },
    { $unwind: '$exercise' },
    {
      $project: {
        _id: 0,
        exercise: {
          id: '$exercise._id',
          title: '$exercise.title',
          slug: '$exercise.slug',
          difficulty: '$exercise.difficulty',
          published: '$exercise.published',
          testCount: '$exercise.stats.testCount',
        },
        submissions: 1,
        studentCount: { $size: '$students' },
        averageScore: { $round: ['$averageScore', 2] },
        averageVerifiedScore: { $round: ['$averageVerified', 2] },
        bestScore: { $round: ['$bestScore', 2] },
        worstScore: { $round: ['$worstScore', 2] },
        fullMarks: 1,
        lateCount: 1,
        averageTimeSpentMs: { $round: ['$averageAttemptGap', 0] },
        lastSubmissionAt: 1,
        solveRate: {
          $round: [{
            $multiply: [
              { $cond: [{ $eq: [{ $size: '$students' }, 0] }, 0, { $divide: ['$fullMarks', '$submissions'] }] },
              100,
            ],
          }, 2],
        },
      },
    },
    { $sort: { 'exercise.title': 1 } },
  ]);

  const hardestTests = await Result.aggregate([
    { $match: { skipped: mongoose.trusted({ $ne: true }) } },
    ...(match.exercise ? [{ $match: { exercise: match.exercise } }] : []),
    {
      $group: {
        _id: { exercise: '$exercise', test: '$test' },
        attempts: { $sum: 1 },
        passes: { $sum: { $cond: ['$passed', 1, 0] } },
      },
    },
    { $match: { attempts: { $gte: 3 } } },
    {
      $project: {
        _id: 0,
        exercise: '$_id.exercise',
        test: '$_id.test',
        attempts: 1,
        passes: 1,
        passRate: { $round: [{ $multiply: [{ $divide: ['$passes', '$attempts'] }, 100] }, 2] },
      },
    },
    { $sort: { passRate: 1, attempts: -1 } },
    { $limit: 15 },
    {
      $lookup: { from: 'tests', localField: 'test', foreignField: '_id', as: 'testDoc' },
    },
    {
      $lookup: { from: 'exercises', localField: 'exercise', foreignField: '_id', as: 'exerciseDoc' },
    },
    {
      $project: {
        exercise: { $arrayElemAt: ['$exerciseDoc.title', 0] },
        exerciseId: '$exercise',
        test: { $arrayElemAt: ['$testDoc.title', 0] },
        testId: '$test',
        kind: { $arrayElemAt: ['$testDoc.kind', 0] },
        attempts: 1,
        passes: 1,
        passRate: 1,
      },
    },
  ]);

  return ok(res, { exercises: rows, hardestTests, generatedAt: new Date() });
});

const submissionsReport = asyncHandler(async (req, res) => {
  const since = req.query.since ? new Date(req.query.since) : new Date(Date.now() - 30 * 86400_000);
  const match = { createdAt: { $gte: Number.isNaN(since.getTime()) ? new Date(0) : since } };
  if (req.query.exercise && mongoose.Types.ObjectId.isValid(String(req.query.exercise))) {
    match.exercise = toObjectId(req.query.exercise);
  }

  const [daily, histogram, totals, byGroup] = await Promise.all([
    Submission.aggregate([
      { $match: match },
      {
        $group: {
          _id: { $dateToString: { format: '%Y-%m-%d', date: '$createdAt' } },
          count: { $sum: 1 },
          averageScore: { $avg: '$score' },
          fullMarks: { $sum: { $cond: [{ $gte: ['$score', 100] }, 1, 0] } },
        },
      },
      { $project: { _id: 0, date: '$_id', count: 1, averageScore: { $round: ['$averageScore', 2] }, fullMarks: 1 } },
      { $sort: { date: 1 } },
    ]),

    Submission.aggregate([
      { $match: match },
      {
        $bucket: {
          groupBy: '$score',
          boundaries: [0, 10, 20, 30, 40, 50, 60, 70, 80, 90, 100, 101],
          default: 'other',
          output: { count: { $sum: 1 } },
        },
      },
    ]),

    Submission.aggregate([
      { $match: match },
      {
        $group: {
          _id: null,
          total: { $sum: 1 },
          students: { $addToSet: '$student' },
          averageScore: { $avg: '$score' },
          averageCoverage: { $avg: '$coverage' },
          late: { $sum: { $cond: ['$late', 1, 0] } },
          withFeedback: { $sum: { $cond: [{ $gt: [{ $strLenCP: { $ifNull: ['$feedback.body', ''] } }, 0] }, 1, 0] } },
          averageGradingMs: { $avg: '$gradingDurationMs' },
        },
      },
    ]),

    Result.aggregate([
      {
        $match: {
          submittedAt: match.createdAt,
          skipped: mongoose.trusted({ $ne: true }),
          ...(match.exercise ? { exercise: match.exercise } : {}),
        },
      },
      {
        $group: {
          _id: '$group',
          attempts: { $sum: 1 },
          passes: { $sum: { $cond: ['$passed', 1, 0] } },
        },
      },
      {
        $project: {
          _id: 0,
          group: '$_id',
          attempts: 1,
          passes: 1,
          passRate: { $round: [{ $multiply: [{ $divide: ['$passes', '$attempts'] }, 100] }, 2] },
        },
      },
      { $sort: { passRate: 1 } },
    ]),
  ]);

  const summary = totals[0] || {};
  return ok(res, {
    range: { since: match.createdAt.$gte, until: new Date() },
    summary: {
      total: summary.total || 0,
      studentCount: summary.students?.length || 0,
      averageScore: Math.round((summary.averageScore || 0) * 100) / 100,
      averageCoverage: Math.round((summary.averageCoverage || 0) * 100) / 100,
      lateCount: summary.late || 0,
      reviewedCount: summary.withFeedback || 0,
      averageGradingMs: Math.round(summary.averageGradingMs || 0),
    },
    daily,
    histogram: histogram.map((bucket) => ({
      from: bucket._id === 'other' ? null : bucket._id,
      to: bucket._id === 'other' ? null : bucket._id + 10,
      count: bucket.count,
    })),
    byAssertionGroup: byGroup,
    generatedAt: new Date(),
  });
});

const usersReport = asyncHandler(async (req, res) => {
  const { page, limit, skip } = parsePagination(req.query);

  const [rows, totalStudents, publishedCount] = await Promise.all([
    Submission.aggregate([
      {
        $group: {
          _id: { student: '$student', exercise: '$exercise' },
          bestScore: { $max: '$score' },
          attempts: { $sum: 1 },
          lastAt: { $max: '$createdAt' },
        },
      },
      {
        $group: {
          _id: '$_id.student',
          exercisesAttempted: { $sum: 1 },
          exercisesSolved: { $sum: { $cond: [{ $gte: ['$bestScore', 100] }, 1, 0] } },
          totalAttempts: { $sum: '$attempts' },
          averageBestScore: { $avg: '$bestScore' },
          bestScore: { $max: '$bestScore' },
          lastActivityAt: { $max: '$lastAt' },
        },
      },
      { $sort: { exercisesSolved: -1, averageBestScore: -1 } },
      { $skip: skip },
      { $limit: limit },
      { $lookup: { from: 'users', localField: '_id', foreignField: '_id', as: 'user' } },
      { $unwind: '$user' },
      {
        $project: {
          _id: 0,
          student: {
            id: '$user._id',
            name: '$user.name',
            email: '$user.email',
            studentId: '$user.studentId',
            role: '$user.role',
            avatarSeed: '$user.avatarSeed',
          },
          exercisesAttempted: 1,
          exercisesSolved: 1,
          totalAttempts: 1,
          averageBestScore: { $round: ['$averageBestScore', 2] },
          bestScore: { $round: ['$bestScore', 2] },
          lastActivityAt: 1,
        },
      },
    ]),
    User.countDocuments({ role: ROLES.STUDENT }),
    Exercise.countDocuments({ published: true }),
  ]);

  const activeIds = rows.map((row) => row.student.id);
  const inactive = await User.find({
    role: ROLES.STUDENT,
    _id: mongoose.trusted({ $nin: activeIds.map((id) => new mongoose.Types.ObjectId(String(id))) }),
  })
    .select('name email studentId avatarSeed createdAt')
    .sort({ createdAt: -1 })
    .limit(50)
    .lean();

  return ok(res, {
    users: rows.map((row) => ({
      ...row,
      completionRate: publishedCount > 0
        ? Math.round((row.exercisesSolved / publishedCount) * 10000) / 100
        : 0,
    })),
    neverSubmitted: inactive.map((user) => ({
      id: String(user._id),
      name: user.name,
      email: user.email,
      studentId: user.studentId,
      avatarSeed: user.avatarSeed,
      joinedAt: user.createdAt,
    })),
    totals: { students: totalStudents, publishedExercises: publishedCount },
    pagination: { page, limit },
    generatedAt: new Date(),
  });
});

const leaderboard = asyncHandler(async (req, res) => {
  const limit = Math.min(Math.max(Number(req.query.limit) || 20, 1), 100);

  const rows = await Submission.aggregate([
    {
      $group: {
        _id: { student: '$student', exercise: '$exercise' },
        bestScore: { $max: '$score' },
        attempts: { $sum: 1 },
        firstSolvedAt: { $min: { $cond: [{ $gte: ['$score', 100] }, '$createdAt', null] } },
        solvedTimeMs: {
          $sum: { $cond: [{ $gte: ['$score', 100] }, { $ifNull: ['$timeSpentMs', 0] }, 0] },
        },
      },
    },
    {
      $group: {
        _id: '$_id.student',
        solved: { $sum: { $cond: [{ $gte: ['$bestScore', 100] }, 1, 0] } },
        attempted: { $sum: 1 },
        totalScore: { $sum: '$bestScore' },
        attempts: { $sum: '$attempts' },
        lastSolvedAt: { $max: '$firstSolvedAt' },
        totalTimeMs: { $sum: '$solvedTimeMs' },
      },
    },
    {
      $addFields: {
        averageTimeMs: {
          $cond: [{ $eq: ['$solved', 0] }, null, { $divide: ['$totalTimeMs', '$solved'] }],
        },
      },
    },
    {
      $addFields: {
        timeRank: { $cond: [{ $gt: ['$averageTimeMs', 0] }, '$averageTimeMs', Number.MAX_SAFE_INTEGER] },
      },
    },
    { $sort: { solved: -1, totalScore: -1, timeRank: 1, attempts: 1, lastSolvedAt: 1 } },
    { $limit: limit },
    { $lookup: { from: 'users', localField: '_id', foreignField: '_id', as: 'user' } },
    { $unwind: '$user' },
    { $match: { 'user.role': ROLES.STUDENT } },
    {
      $project: {
        _id: 0,
        student: { id: '$user._id', name: '$user.name', avatarSeed: '$user.avatarSeed' },
        solved: 1,
        attempted: 1,
        attempts: 1,
        totalScore: { $round: ['$totalScore', 2] },
        totalTimeMs: 1,
        averageTimeMs: { $cond: [{ $eq: ['$averageTimeMs', null] }, null, { $round: ['$averageTimeMs', 0] }] },
        efficiency: {
          $round: [{
            $cond: [{ $eq: ['$attempts', 0] }, 0, { $divide: ['$totalScore', '$attempts'] }],
          }, 2],
        },
      },
    },
  ]);

  const ranked = rows.map((row, index) => ({ rank: index + 1, ...row }));
  const myRank = req.user
    ? ranked.find((row) => String(row.student.id) === String(req.user._id))?.rank ?? null
    : null;

  return ok(res, { leaderboard: ranked, myRank, generatedAt: new Date() });
});

const myReport = asyncHandler(async (req, res) => {
  const studentId = isStaff(req.user.role) && req.query.student
    && mongoose.Types.ObjectId.isValid(String(req.query.student))
    ? toObjectId(req.query.student)
    : toObjectId(req.user._id);

  const [perExercise, timeline, byGroup, publishedCount] = await Promise.all([
    Submission.aggregate([
      { $match: { student: studentId } },
      {
        $group: {
          _id: '$exercise',
          bestScore: { $max: '$score' },
          attempts: { $sum: 1 },
          firstAt: { $min: '$createdAt' },
          lastAt: { $max: '$createdAt' },
        },
      },
      { $lookup: { from: 'exercises', localField: '_id', foreignField: '_id', as: 'exercise' } },
      { $unwind: '$exercise' },
      {
        $project: {
          _id: 0,
          exercise: {
            id: '$exercise._id',
            title: '$exercise.title',
            slug: '$exercise.slug',
            difficulty: '$exercise.difficulty',
          },
          bestScore: { $round: ['$bestScore', 2] },
          attempts: 1,
          solved: { $gte: ['$bestScore', 100] },
          firstAt: 1,
          lastAt: 1,
        },
      },
      { $sort: { lastAt: -1 } },
    ]),

    Submission.find({ student: studentId })
      .sort({ createdAt: 1 })
      .limit(200)
      .select('score verifiedScore coverage createdAt exercise revision')
      .populate('exercise', 'title slug')
      .lean(),

    Result.aggregate([
      { $match: { student: studentId, skipped: mongoose.trusted({ $ne: true }) } },
      {
        $group: {
          _id: '$group',
          attempts: { $sum: 1 },
          passes: { $sum: { $cond: ['$passed', 1, 0] } },
        },
      },
      {
        $project: {
          _id: 0,
          group: '$_id',
          attempts: 1,
          passes: 1,
          passRate: { $round: [{ $multiply: [{ $divide: ['$passes', '$attempts'] }, 100] }, 2] },
        },
      },
      { $sort: { passRate: 1 } },
    ]),

    Exercise.countDocuments({ published: true }),
  ]);

  const solved = perExercise.filter((row) => row.solved).length;
  return ok(res, {
    summary: {
      exercisesAttempted: perExercise.length,
      exercisesSolved: solved,
      publishedExercises: publishedCount,
      completionRate: publishedCount > 0 ? Math.round((solved / publishedCount) * 10000) / 100 : 0,
      totalAttempts: perExercise.reduce((total, row) => total + row.attempts, 0),
      averageBestScore: perExercise.length
        ? Math.round((perExercise.reduce((total, row) => total + row.bestScore, 0) / perExercise.length) * 100) / 100
        : 0,
    },
    perExercise,
    timeline: timeline.map((entry) => ({
      id: String(entry._id),
      score: entry.score,
      verifiedScore: entry.verifiedScore,
      coverage: entry.coverage,
      revision: entry.revision,
      exercise: entry.exercise
        ? { id: String(entry.exercise._id), title: entry.exercise.title, slug: entry.exercise.slug }
        : null,
      createdAt: entry.createdAt,
    })),
    byAssertionGroup: byGroup,
    generatedAt: new Date(),
  });
});

const publicStats = asyncHandler(async (req, res) => {
  const { getSettings } = require('../services/settings.service');
  const instance = await getSettings();

  if (instance.features?.publicLanding === false) {
    throw require('../utils/ApiError').notFound('Not available.', { code: 'LANDING_DISABLED' });
  }

  const [exercises, submissions, students] = await Promise.all([
    Exercise.countDocuments({ published: true }),
    Submission.estimatedDocumentCount(),
    User.countDocuments({ role: ROLES.STUDENT, status: mongoose.trusted({ $ne: 'deleted' }) }),
  ]);

  res.setHeader('Cache-Control', 'public, max-age=300');
  return ok(res, { exercises, submissions, students });
});

module.exports = {
  exercisesReport,
  submissionsReport,
  usersReport,
  leaderboard,
  myReport,
  publicStats,
};
