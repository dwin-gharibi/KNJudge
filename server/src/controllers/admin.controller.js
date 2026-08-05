'use strict';

const mongoose = require('mongoose');
const User = require('../models/User');
const Exercise = require('../models/Exercise');
const Submission = require('../models/Submission');
const Test = require('../models/Test');
const AuditLog = require('../models/AuditLog');
const RefreshToken = require('../models/RefreshToken');
const ApiError = require('../utils/ApiError');
const asyncHandler = require('../utils/asyncHandler');
const { ok, paginated } = require('../utils/http');
const { parsePagination, parseSort, parseEnum } = require('../utils/pagination');
const { escapeRegex } = require('../middleware/sanitize');
const audit = require('../services/audit.service');
const { ROLE_VALUES, USER_STATUS, AUDIT_ACTIONS, ROLES } = require('../config/constants');

const listUsers = asyncHandler(async (req, res) => {
  const { page, limit, skip } = parsePagination(req.query);
  const sort = parseSort(req.query, ['createdAt', 'name', 'role', 'lastLoginAt'], { createdAt: -1 });

  const filter = {};
  const role = parseEnum(req.query.role, ROLE_VALUES);
  if (role) filter.role = role;
  const status = parseEnum(req.query.status, Object.values(USER_STATUS));
  if (status) filter.status = status;
  if (req.query.search) {
    const pattern = new RegExp(escapeRegex(req.query.search), 'i');
    filter.$or = [{ name: pattern }, { email: pattern }, { studentId: pattern }];
  }

  const [users, total] = await Promise.all([
    User.find(filter).sort(sort).skip(skip).limit(limit),
    User.countDocuments(filter),
  ]);

  const counts = await Submission.aggregate([
    { $match: { student: { $in: users.map((user) => user._id) } } },
    { $group: { _id: '$student', submissions: { $sum: 1 }, bestScore: { $max: '$score' } } },
  ]);
  const byUser = new Map(counts.map((entry) => [String(entry._id), entry]));

  return paginated(
    res,
    users.map((user) => ({
      ...user.toPublicJSON(),
      activity: {
        submissions: byUser.get(String(user._id))?.submissions || 0,
        bestScore: byUser.get(String(user._id))?.bestScore ?? null,
      },
    })),
    { page, limit, total },
  );
});

const getUser = asyncHandler(async (req, res) => {
  const user = await User.findById(req.params.id);
  if (!user) throw ApiError.notFound('User not found.', { code: 'USER_NOT_FOUND' });

  const [submissions, exercises, sessions] = await Promise.all([
    Submission.countDocuments({ student: user._id }),
    Exercise.countDocuments({ author: user._id }),
    RefreshToken.countDocuments({ user: user._id, revokedAt: null }),
  ]);

  return ok(res, {
    user: user.toPublicJSON(),
    activity: { submissions, authoredExercises: exercises, activeSessions: sessions },
  });
});

const setRole = asyncHandler(async (req, res) => {
  const { role } = req.body;
  const user = await User.findById(req.params.id);
  if (!user) throw ApiError.notFound('User not found.', { code: 'USER_NOT_FOUND' });

  if (String(user._id) === String(req.user._id) && role !== ROLES.ADMIN) {
    throw ApiError.badRequest('You cannot remove your own administrator role.', {
      code: 'CANNOT_DEMOTE_SELF',
    });
  }
  if (user.role === ROLES.ADMIN && role !== ROLES.ADMIN) {
    const adminCount = await User.countDocuments({ role: ROLES.ADMIN });
    if (adminCount <= 1) {
      throw ApiError.conflict('At least one administrator must remain.', { code: 'LAST_ADMIN' });
    }
  }

  const previousRole = user.role;
  user.role = role;
  user.tokenVersion = (user.tokenVersion || 0) + 1;
  await user.save();
  await RefreshToken.revokeAllForUser(user._id, 'role-changed');

  audit.record({
    req,
    action: AUDIT_ACTIONS.USER_ROLE_CHANGED,
    entityType: 'user',
    entityId: user._id,
    meta: { from: previousRole, to: role, target: user.email },
  });

  return ok(res, { user: user.toPublicJSON() });
});

const setStatus = asyncHandler(async (req, res) => {
  const { status } = req.body;
  const user = await User.findById(req.params.id);
  if (!user) throw ApiError.notFound('User not found.', { code: 'USER_NOT_FOUND' });

  if (String(user._id) === String(req.user._id) && status === USER_STATUS.SUSPENDED) {
    throw ApiError.badRequest('You cannot suspend your own account.', { code: 'CANNOT_SUSPEND_SELF' });
  }
  if (user.role === ROLES.ADMIN && status === USER_STATUS.SUSPENDED) {
    const activeAdmins = await User.countDocuments({ role: ROLES.ADMIN, status: USER_STATUS.ACTIVE });
    if (activeAdmins <= 1) {
      throw ApiError.conflict('At least one active administrator must remain.', { code: 'LAST_ADMIN' });
    }
  }

  const previousStatus = user.status;
  user.status = status;
  await user.save();
  if (status === USER_STATUS.SUSPENDED) {
    await RefreshToken.revokeAllForUser(user._id, 'suspended');
  }

  audit.record({
    req,
    action: AUDIT_ACTIONS.USER_STATUS_CHANGED,
    entityType: 'user',
    entityId: user._id,
    meta: { from: previousStatus, to: status, target: user.email },
  });

  return ok(res, { user: user.toPublicJSON() });
});

const createUser = asyncHandler(async (req, res) => {
  const { name, email, password, role, studentId } = req.body;

  const existing = await User.findOne({ email }).select('_id').lean();
  if (existing) {
    throw ApiError.conflict('An account with this email address already exists.', {
      code: 'EMAIL_TAKEN',
      details: { field: 'email' },
    });
  }

  const user = new User({ name, email, role: role || ROLES.STUDENT, studentId: studentId || null });
  await user.setPassword(password);
  await user.save();

  audit.record({
    req,
    action: AUDIT_ACTIONS.USER_REGISTER,
    entityType: 'user',
    entityId: user._id,
    meta: { role: user.role, createdByAdmin: true },
  });

  return res.status(201).json({ ok: true, data: { user: user.toPublicJSON() } });
});

const listAuditLogs = asyncHandler(async (req, res) => {
  const { page, limit, skip } = parsePagination(req.query);

  const filter = {};
  if (req.query.action) filter.action = String(req.query.action).slice(0, 60);
  if (req.query.actor) filter.actor = String(req.query.actor);
  if (req.query.entityType) filter.entityType = String(req.query.entityType).slice(0, 40);

  const [logs, total] = await Promise.all([
    AuditLog.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit),
    AuditLog.countDocuments(filter),
  ]);

  return paginated(res, logs.map((log) => log.toJSONSafe()), { page, limit, total });
});

const stats = asyncHandler(async (req, res) => {
  const dayAgo = new Date(Date.now() - 86400_000);
  const weekAgo = new Date(Date.now() - 7 * 86400_000);

  const [
    userCounts, exerciseCount, publishedCount, testCount,
    submissionCount, recentSubmissions, weekSubmissions, scoreAggregate, failedLogins,
  ] = await Promise.all([
    User.aggregate([{ $group: { _id: '$role', count: { $sum: 1 } } }]),
    Exercise.countDocuments(),
    Exercise.countDocuments({ published: true }),
    Test.countDocuments(),
    Submission.countDocuments(),
    Submission.countDocuments({ createdAt: mongoose.trusted({ $gte: dayAgo }) }),
    Submission.countDocuments({ createdAt: mongoose.trusted({ $gte: weekAgo }) }),
    Submission.aggregate([
      {
        $group: {
          _id: null,
          averageScore: { $avg: '$score' },
          fullMarks: { $sum: { $cond: [{ $gte: ['$score', 100] }, 1, 0] } },
          averageGradingMs: { $avg: '$gradingDurationMs' },
        },
      },
    ]),
    AuditLog.countDocuments({
      action: AUDIT_ACTIONS.USER_LOGIN_FAILED,
      createdAt: mongoose.trusted({ $gte: dayAgo }),
    }),
  ]);

  const byRole = Object.fromEntries(ROLE_VALUES.map((role) => [role, 0]));
  for (const entry of userCounts) byRole[entry._id] = entry.count;

  return ok(res, {
    users: { total: Object.values(byRole).reduce((sum, count) => sum + count, 0), byRole },
    exercises: { total: exerciseCount, published: publishedCount, drafts: exerciseCount - publishedCount },
    tests: { total: testCount },
    submissions: {
      total: submissionCount,
      last24h: recentSubmissions,
      last7d: weekSubmissions,
      averageScore: Math.round((scoreAggregate[0]?.averageScore || 0) * 100) / 100,
      fullMarks: scoreAggregate[0]?.fullMarks || 0,
      averageGradingMs: Math.round(scoreAggregate[0]?.averageGradingMs || 0),
    },
    security: { failedLoginsLast24h: failedLogins },
    generatedAt: new Date(),
  });
});

module.exports = {
  listUsers,
  getUser,
  setRole,
  setStatus,
  createUser,
  listAuditLogs,
  stats,
};
