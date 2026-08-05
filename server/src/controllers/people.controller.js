'use strict';

const mongoose = require('mongoose');
const User = require('../models/User');
const Role = require('../models/Role');
const Group = require('../models/Group');
const Invitation = require('../models/Invitation');
const Submission = require('../models/Submission');
const rbac = require('../services/rbac.service');
const audit = require('../services/audit.service');
const asyncHandler = require('../utils/asyncHandler');
const ApiError = require('../utils/ApiError');
const { ok, created, paginated } = require('../utils/http');
const { parsePagination, parseSort } = require('../utils/pagination');
const { escapeRegex } = require('../middleware/sanitize');
const { AUDIT_ACTIONS, USER_STATUS } = require('../config/constants');
const { parseCsv } = require('../lib/text/csv');

const SORTABLE = ['createdAt', 'name', 'email', 'role', 'lastLoginAt'];

const list = asyncHandler(async (req, res) => {
  const { page, limit, skip } = parsePagination(req.query);
  const sort = parseSort(req.query, SORTABLE, { createdAt: -1 });
  const filter = {};

  if (req.query.search) {
    const pattern = new RegExp(escapeRegex(String(req.query.search).slice(0, 80)), 'i');
    filter.$or = [{ name: pattern }, { email: pattern }, { studentId: pattern }];
  }
  if (req.query.role) filter.role = String(req.query.role).toLowerCase();
  if (req.query.status && Object.values(USER_STATUS).includes(req.query.status)) {
    filter.status = req.query.status;
  }
  if (req.query.group && mongoose.Types.ObjectId.isValid(String(req.query.group))) {
    const group = await Group.findById(req.query.group).select('members').lean();
    filter._id = mongoose.trusted({ $in: (group?.members || []) });
  }

  const [users, total] = await Promise.all([
    User.find(filter).sort(sort).skip(skip).limit(limit).lean(),
    User.countDocuments(filter),
  ]);

  const roles = await rbac.listRoles();
  const roleByKey = Object.fromEntries(roles.map((role) => [role.key, role]));

  return paginated(res, users.map((user) => ({
    id: String(user._id),
    name: user.name,
    email: user.email,
    studentId: user.studentId || null,
    role: user.role,
    roleName: roleByKey[user.role]?.name || null,
    status: user.status,
    locale: user.locale,
    lastLoginAt: user.lastLoginAt || null,
    createdAt: user.createdAt,
  })), { page, limit, total });
});

const getOne = asyncHandler(async (req, res) => {
  const user = await findUser(req.params.id);

  const [groups, submissionStats] = await Promise.all([
    Group.find({ members: user._id }).select('name slug term').lean(),
    Submission.aggregate([
      { $match: { student: user._id } },
      {
        $group: {
          _id: null,
          attempts: { $sum: 1 },
          exercises: { $addToSet: '$exercise' },
          bestScore: { $max: '$score' },
          averageScore: { $avg: '$score' },
          lastSubmissionAt: { $max: '$createdAt' },
        },
      },
    ]),
  ]);

  const stats = submissionStats[0] || {};
  return ok(res, {
    ...(await rbac.decorate(user)),
    groups: groups.map((group) => ({ id: String(group._id), name: group.name, slug: group.slug, term: group.term })),
    activity: {
      attempts: stats.attempts || 0,
      exercisesAttempted: stats.exercises?.length || 0,
      bestScore: stats.bestScore ?? null,
      averageScore: stats.averageScore != null ? Math.round(stats.averageScore * 100) / 100 : null,
      lastSubmissionAt: stats.lastSubmissionAt || null,
    },
  });
});

const create = asyncHandler(async (req, res) => {
  const email = String(req.body.email || '').trim().toLowerCase();
  await assertRoleAssignable(req.body.role);

  if (await User.findOne({ email })) {
    throw ApiError.conflict('An account with that email already exists.', { code: 'EMAIL_TAKEN' });
  }

  const user = new User({
    name: String(req.body.name || '').trim(),
    email,
    role: String(req.body.role || 'student').toLowerCase(),
    studentId: req.body.studentId ? String(req.body.studentId).trim() : null,
    locale: req.body.locale === 'en' ? 'en' : 'fa',
    status: USER_STATUS.ACTIVE,
  });
  await user.setPassword(String(req.body.password || ''));
  await user.save();

  if (req.body.group) await addToGroup(req.body.group, user._id);

  audit.record({
    req, action: AUDIT_ACTIONS.USER_CREATED, entityType: 'user', entityId: user._id,
    meta: { email: user.email, role: user.role },
  });
  return created(res, user.toJSON());
});

const update = asyncHandler(async (req, res) => {
  const user = await findUser(req.params.id);

  if (req.body.name !== undefined) user.name = String(req.body.name).trim();
  if (req.body.studentId !== undefined) {
    user.studentId = req.body.studentId ? String(req.body.studentId).trim() : null;
  }
  if (req.body.locale !== undefined) user.locale = req.body.locale === 'en' ? 'en' : 'fa';

  if (req.body.email !== undefined) {
    const email = String(req.body.email).trim().toLowerCase();
    if (email !== user.email) {
      if (await User.findOne({ email })) {
        throw ApiError.conflict('An account with that email already exists.', { code: 'EMAIL_TAKEN' });
      }
      user.email = email;
      user.tokenVersion += 1;
    }
  }

  await user.save();
  audit.record({
    req, action: AUDIT_ACTIONS.USER_UPDATED, entityType: 'user', entityId: user._id,
    meta: { email: user.email },
  });
  return ok(res, user.toJSON());
});

const setRole = asyncHandler(async (req, res) => {
  const user = await findUser(req.params.id);
  const role = String(req.body.role || '').toLowerCase();
  await assertRoleAssignable(role);

  if (user.role === role) return ok(res, user.toJSON());

  if (String(user._id) === String(req.user._id)) {
    const stillAdministered = await someoneElseCanAdminister(user._id, role);
    if (!stillAdministered) {
      throw ApiError.badRequest(
        'You are the only person who can manage roles. Promote someone else before changing your own.',
        { code: 'WOULD_ORPHAN_ADMINISTRATION' },
      );
    }
  }

  const previous = user.role;
  user.role = role;
  user.tokenVersion += 1;
  await user.save();

  audit.record({
    req, action: AUDIT_ACTIONS.USER_ROLE_CHANGED, entityType: 'user', entityId: user._id,
    meta: { from: previous, to: role },
  });
  return ok(res, user.toJSON());
});

const setStatus = asyncHandler(async (req, res) => {
  const user = await findUser(req.params.id);
  const status = String(req.body.status || '');
  if (!Object.values(USER_STATUS).includes(status)) {
    throw ApiError.validation([{ field: 'status', message: `Expected one of: ${Object.values(USER_STATUS).join(', ')}.` }]);
  }

  if (String(user._id) === String(req.user._id) && status === USER_STATUS.SUSPENDED) {
    throw ApiError.badRequest('You cannot suspend your own account.', { code: 'CANNOT_SUSPEND_SELF' });
  }

  user.status = status;
  if (status === USER_STATUS.SUSPENDED) user.tokenVersion += 1;
  await user.save();

  audit.record({
    req, action: AUDIT_ACTIONS.USER_STATUS_CHANGED, entityType: 'user', entityId: user._id,
    meta: { status },
  });
  return ok(res, user.toJSON());
});

const remove = asyncHandler(async (req, res) => {
  const user = await findUser(req.params.id);
  if (String(user._id) === String(req.user._id)) {
    throw ApiError.badRequest('You cannot delete your own account.', { code: 'CANNOT_DELETE_SELF' });
  }

  const submissions = await Submission.countDocuments({ student: user._id });
  if (submissions > 0 && req.query.force !== 'true') {
    throw ApiError.conflict(
      `This account has ${submissions} submission(s). Suspending keeps the academic record; `
      + 'deleting destroys it. Re-send with ?force=true if that is what you want.',
      { code: 'USER_HAS_SUBMISSIONS', details: { submissions } },
    );
  }

  await Group.updateMany({ members: user._id }, { $pull: { members: user._id } });
  await Group.updateMany({ staff: user._id }, { $pull: { staff: user._id } });
  await User.deleteOne({ _id: user._id });

  audit.record({
    req, action: AUDIT_ACTIONS.USER_DELETED, entityType: 'user', entityId: user._id,
    meta: { email: user.email, submissions },
  });
  return res.status(204).end();
});

const resetPassword = asyncHandler(async (req, res) => {
  const user = await findUser(req.params.id);
  const password = String(req.body.password || '');

  await user.setPassword(password);
  user.tokenVersion += 1;
  user.failedLoginAttempts = 0;
  user.lockedUntil = null;
  await user.save();

  audit.record({
    req, action: AUDIT_ACTIONS.USER_PASSWORD_RESET, entityType: 'user', entityId: user._id,
    meta: { email: user.email },
  });
  return ok(res, { ok: true });
});

const invite = asyncHandler(async (req, res) => {
  const email = String(req.body.email || '').trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw ApiError.validation([{ field: 'email', message: 'Enter a valid email address.' }]);
  }
  await assertRoleAssignable(req.body.role);

  if (await User.findOne({ email })) {
    throw ApiError.conflict('That address already has an account.', { code: 'EMAIL_TAKEN' });
  }

  await Invitation.updateMany(
    { email, acceptedAt: null, revokedAt: null },
    { $set: { revokedAt: new Date() } },
  );

  const { token, tokenHash } = Invitation.mintToken();
  const days = Math.min(60, Math.max(1, Number.parseInt(req.body.expiresInDays, 10) || 14));

  const invitation = await Invitation.create({
    email,
    name: String(req.body.name || '').trim(),
    studentId: String(req.body.studentId || '').trim(),
    role: String(req.body.role || 'student').toLowerCase(),
    group: req.body.group && mongoose.Types.ObjectId.isValid(String(req.body.group)) ? req.body.group : null,
    tokenHash,
    invitedBy: req.user._id,
    expiresAt: new Date(Date.now() + days * 86400_000),
  });

  audit.record({
    req, action: AUDIT_ACTIONS.USER_INVITED, entityType: 'invitation', entityId: invitation._id,
    meta: { email, role: invitation.role },
  });

  return created(res, { ...invitation.toJSON(), token, acceptPath: `/#/accept-invite?token=${token}` });
});

const listInvitations = asyncHandler(async (req, res) => {
  const { page, limit, skip } = parsePagination(req.query);
  const filter = {};
  if (req.query.status === 'pending') {
    filter.acceptedAt = null;
    filter.revokedAt = null;
    filter.expiresAt = mongoose.trusted({ $gt: new Date() });
  }

  const [invitations, total] = await Promise.all([
    Invitation.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit),
    Invitation.countDocuments(filter),
  ]);
  return paginated(res, invitations.map((invitation) => invitation.toJSON()), { page, limit, total });
});

const revokeInvitation = asyncHandler(async (req, res) => {
  const invitation = await Invitation.findById(req.params.id);
  if (!invitation) throw ApiError.notFound('That invitation does not exist.', { code: 'INVITATION_NOT_FOUND' });

  invitation.revokedAt = new Date();
  await invitation.save();
  audit.record({
    req, action: AUDIT_ACTIONS.INVITATION_REVOKED, entityType: 'invitation', entityId: invitation._id,
    meta: { email: invitation.email },
  });
  return res.status(204).end();
});

const previewInvitation = asyncHandler(async (req, res) => {
  const invitation = await Invitation.findRedeemable(req.params.token);
  if (!invitation) {
    throw ApiError.notFound('This invitation is not valid, or it has already been used.', {
      code: 'INVITATION_INVALID',
    });
  }
  return ok(res, {
    email: invitation.email,
    name: invitation.name,
    studentId: invitation.studentId,
    role: invitation.role,
    expiresAt: invitation.expiresAt,
  });
});

const importUsers = asyncHandler(async (req, res) => {
  const file = (req.files || [])[0];
  const raw = file ? file.content.toString('utf8') : String(req.body.csv || '');
  if (!raw.trim()) {
    throw ApiError.validation([{ field: 'file', message: 'Upload a CSV file, or send a `csv` field.' }]);
  }

  const { rows, errors: parseErrors } = parseCsv(raw, {
    required: ['email'],
    known: ['email', 'name', 'studentid', 'role', 'locale', 'password', 'group'],
  });
  if (parseErrors.length > 0) {
    throw ApiError.validation(parseErrors.map((error) => ({ field: `row ${error.line}`, message: error.message })));
  }
  if (rows.length > 1000) {
    throw ApiError.validation([{ field: 'file', message: 'Import at most 1000 rows at a time.' }]);
  }

  const assignable = new Set((await rbac.listRoles()).filter((role) => role.assignable).map((role) => role.key));
  const dryRun = req.query.dryRun === 'true' || req.body.dryRun === 'true';

  const planned = [];
  const rejected = [];
  const seen = new Set();

  for (const row of rows) {
    const email = String(row.email || '').trim().toLowerCase();
    const line = row.__line;

    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      rejected.push({ line, email, reason: 'not a valid email address' });
      continue;
    }
    if (seen.has(email)) {
      rejected.push({ line, email, reason: 'duplicated within this file' });
      continue;
    }
    seen.add(email);

    const role = String(row.role || 'student').trim().toLowerCase();
    if (!assignable.has(role)) {
      rejected.push({ line, email, reason: `"${role}" is not an assignable role` });
      continue;
    }

    if (await User.findOne({ email }).select('_id').lean()) {
      rejected.push({ line, email, reason: 'an account already exists' });
      continue;
    }

    planned.push({
      line,
      email,
      name: String(row.name || email.split('@')[0]).trim().slice(0, 120),
      studentId: String(row.studentid || '').trim() || null,
      role,
      locale: row.locale === 'en' ? 'en' : 'fa',
      password: String(row.password || '').trim(),
      group: String(row.group || '').trim(),
    });
  }

  if (dryRun) {
    return ok(res, { dryRun: true, wouldCreate: planned.length, planned, rejected });
  }

  const createdUsers = [];
  for (const entry of planned) {
    const user = new User({
      name: entry.name,
      email: entry.email,
      role: entry.role,
      studentId: entry.studentId,
      locale: entry.locale,
      status: USER_STATUS.ACTIVE,
    });

    const password = entry.password || `${randomPassword()}`;
    try {
      await user.setPassword(password);
      await user.save();
    } catch (error) {
      rejected.push({ line: entry.line, email: entry.email, reason: error.message });
      continue;
    }

    if (entry.group) await addToGroup(entry.group, user._id).catch(() => {});
    createdUsers.push({
      id: String(user._id),
      email: user.email,
      name: user.name,
      role: user.role,
      generatedPassword: entry.password ? null : password,
    });
  }

  audit.record({
    req, action: AUDIT_ACTIONS.USERS_IMPORTED, entityType: 'user', entityId: '',
    meta: { created: createdUsers.length, rejected: rejected.length },
  });

  return created(res, { created: createdUsers, rejected, total: rows.length });
});

async function findUser(id) {
  if (!mongoose.Types.ObjectId.isValid(String(id))) {
    throw ApiError.notFound('That user does not exist.', { code: 'USER_NOT_FOUND' });
  }
  const user = await User.findById(id);
  if (!user) throw ApiError.notFound('That user does not exist.', { code: 'USER_NOT_FOUND' });
  return user;
}

async function assertRoleAssignable(roleKey) {
  const key = String(roleKey || '').toLowerCase();
  const role = await Role.findOne({ key }).lean();
  if (!role) {
    const available = (await rbac.listRoles()).filter((r) => r.assignable).map((r) => r.key);
    throw ApiError.validation([{
      field: 'role',
      message: `"${key}" is not a role. Available: ${available.join(', ')}.`,
    }]);
  }
  if (!role.assignable) {
    throw ApiError.validation([{ field: 'role', message: `The "${key}" role is not assignable.` }]);
  }
  return role;
}

async function someoneElseCanAdminister(userId, prospectiveRole) {
  const roles = await rbac.listRoles();
  const capable = roles
    .filter((role) => role.permissions.includes('role:manage') && role.permissions.includes('user:role'))
    .map((role) => role.key);

  if (capable.includes(prospectiveRole)) return true;

  const others = await User.countDocuments({
    _id: mongoose.trusted({ $ne: new mongoose.Types.ObjectId(String(userId)) }),
    role: mongoose.trusted({ $in: capable }),
    status: USER_STATUS.ACTIVE,
  });
  return others > 0;
}

async function addToGroup(groupRef, userId) {
  const query = mongoose.Types.ObjectId.isValid(String(groupRef))
    ? { _id: groupRef }
    : { slug: String(groupRef).toLowerCase() };
  const group = await Group.findOne(query);
  if (!group) throw ApiError.validation([{ field: 'group', message: `No group matches "${groupRef}".` }]);
  await Group.updateOne({ _id: group._id }, { $addToSet: { members: userId } });
  return group;
}

function randomPassword() {
  const alphabet = 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const bytes = require('node:crypto').randomBytes(12);
  let out = '';
  for (const byte of bytes) out += alphabet[byte % alphabet.length];
  return `${out}9a`;
}

module.exports = {
  list,
  getOne,
  create,
  update,
  setRole,
  setStatus,
  remove,
  resetPassword,
  invite,
  listInvitations,
  revokeInvitation,
  previewInvitation,
  importUsers,
};
