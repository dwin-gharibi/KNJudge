'use strict';

const crypto = require('node:crypto');
const mongoose = require('mongoose');
const Group = require('../models/Group');
const User = require('../models/User');
const Exercise = require('../models/Exercise');
const audit = require('../services/audit.service');
const asyncHandler = require('../utils/asyncHandler');
const ApiError = require('../utils/ApiError');
const { ok, created, paginated } = require('../utils/http');
const { parsePagination } = require('../utils/pagination');
const { escapeRegex } = require('../middleware/sanitize');
const { AUDIT_ACTIONS } = require('../config/constants');

const list = asyncHandler(async (req, res) => {
  const { page, limit, skip } = parsePagination(req.query);
  const filter = {};
  if (req.query.term) filter.term = String(req.query.term).slice(0, 40);
  if (req.query.archived !== 'true') filter.archived = false;
  if (req.query.search) {
    filter.name = new RegExp(escapeRegex(String(req.query.search).slice(0, 80)), 'i');
  }
  if (!(await require('../middleware/auth').can(req.user, 'group:manage'))
      && !(await require('../middleware/auth').can(req.user, 'user:read'))) {
    filter.members = req.user._id;
  }

  const [groups, total] = await Promise.all([
    Group.find(filter).populate('owner', 'name').sort({ term: -1, name: 1 }).skip(skip).limit(limit),
    Group.countDocuments(filter),
  ]);
  return paginated(res, groups.map((group) => group.toJSON()), { page, limit, total });
});

const getOne = asyncHandler(async (req, res) => {
  const group = await findGroup(req.params.id);
  await group.populate([
    { path: 'owner', select: 'name email' },
    { path: 'staff', select: 'name email role' },
    { path: 'members', select: 'name email role studentId status' },
    { path: 'exercises', select: 'title slug difficulty published' },
  ]);

  return ok(res, {
    ...group.toJSON(),
    staff: group.staff.map(brief),
    members: group.members.map(brief),
    exercises: group.exercises.map((exercise) => ({
      id: String(exercise._id),
      title: exercise.title,
      slug: exercise.slug,
      difficulty: exercise.difficulty,
      published: exercise.published,
    })),
  });
});

const create = asyncHandler(async (req, res) => {
  const name = String(req.body.name || '').trim();
  if (name.length < 2) {
    throw ApiError.validation([{ field: 'name', message: 'A group name is at least 2 characters.' }]);
  }

  const group = await Group.create({
    name,
    slug: await Group.buildSlug(name),
    description: String(req.body.description || '').slice(0, 600),
    term: String(req.body.term || '').slice(0, 40),
    owner: req.user._id,
    staff: [req.user._id],
    joinOpen: Boolean(req.body.joinOpen),
    joinCode: req.body.joinOpen ? makeJoinCode() : null,
  });

  audit.record({
    req, action: AUDIT_ACTIONS.GROUP_CREATED, entityType: 'group', entityId: group._id,
    meta: { name: group.name },
  });
  return created(res, group.toJSON());
});

const update = asyncHandler(async (req, res) => {
  const group = await findGroup(req.params.id);

  if (req.body.name !== undefined) {
    group.name = String(req.body.name).trim();
    group.slug = await Group.buildSlug(group.name, group._id);
  }
  if (req.body.description !== undefined) group.description = String(req.body.description).slice(0, 600);
  if (req.body.term !== undefined) group.term = String(req.body.term).slice(0, 40);
  if (req.body.archived !== undefined) group.archived = Boolean(req.body.archived);
  if (req.body.joinOpen !== undefined) {
    group.joinOpen = Boolean(req.body.joinOpen);
    group.joinCode = group.joinOpen ? (group.joinCode || makeJoinCode()) : null;
  }

  await group.save();
  audit.record({
    req, action: AUDIT_ACTIONS.GROUP_UPDATED, entityType: 'group', entityId: group._id,
    meta: { name: group.name },
  });
  return ok(res, group.toJSON());
});

const remove = asyncHandler(async (req, res) => {
  const group = await findGroup(req.params.id);
  await Group.deleteOne({ _id: group._id });
  audit.record({
    req, action: AUDIT_ACTIONS.GROUP_DELETED, entityType: 'group', entityId: group._id,
    meta: { name: group.name },
  });
  return res.status(204).end();
});

const addMembers = asyncHandler(async (req, res) => {
  const group = await findGroup(req.params.id);
  const identifiers = (Array.isArray(req.body.members) ? req.body.members : [req.body.members])
    .filter(Boolean)
    .map(String)
    .slice(0, 500);

  const { found, notFound } = await resolveUsers(identifiers);
  const added = found.map((user) => user._id);

  if (added.length > 0) {
    await Group.updateOne({ _id: group._id }, { $addToSet: { members: mongoose.trusted({ $each: added }) } });
  }

  audit.record({
    req, action: AUDIT_ACTIONS.GROUP_MEMBERS_CHANGED, entityType: 'group', entityId: group._id,
    meta: { added: added.length, notFound: notFound.length },
  });
  return ok(res, { added: added.length, notFound });
});

const removeMember = asyncHandler(async (req, res) => {
  const group = await findGroup(req.params.id);
  await Group.updateOne({ _id: group._id }, { $pull: { members: req.params.userId } });
  audit.record({
    req, action: AUDIT_ACTIONS.GROUP_MEMBERS_CHANGED, entityType: 'group', entityId: group._id,
    meta: { removed: req.params.userId },
  });
  return res.status(204).end();
});

const setExercises = asyncHandler(async (req, res) => {
  const group = await findGroup(req.params.id);
  const ids = (Array.isArray(req.body.exercises) ? req.body.exercises : [])
    .filter((id) => mongoose.Types.ObjectId.isValid(String(id)))
    .slice(0, 500);

  const found = await Exercise.find({ _id: mongoose.trusted({ $in: ids }) }).select('_id').lean();
  group.exercises = found.map((exercise) => exercise._id);
  await group.save();

  return ok(res, { exerciseCount: group.exercises.length });
});

const join = asyncHandler(async (req, res) => {
  const code = String(req.body.code || '').trim().toUpperCase();
  if (!code) throw ApiError.validation([{ field: 'code', message: 'Enter a join code.' }]);

  const group = await Group.findOne({ joinCode: code, joinOpen: true, archived: false });
  if (!group) {
    throw ApiError.notFound('That join code is not valid.', { code: 'JOIN_CODE_INVALID' });
  }

  await Group.updateOne({ _id: group._id }, { $addToSet: { members: req.user._id } });
  audit.record({
    req, action: AUDIT_ACTIONS.GROUP_MEMBERS_CHANGED, entityType: 'group', entityId: group._id,
    meta: { joined: String(req.user._id) },
  });
  return ok(res, { group: group.toJSON() });
});

const mine = asyncHandler(async (req, res) => {
  const groups = await Group.find({ members: req.user._id, archived: false })
    .populate('owner', 'name')
    .sort({ term: -1, name: 1 });

  const canSeeCode = await require('../middleware/auth').can(req.user, 'group:manage');
  return ok(res, groups.map((group) => {
    const json = group.toJSON();
    if (!canSeeCode) delete json.joinCode;
    return json;
  }));
});

async function findGroup(id) {
  const query = mongoose.Types.ObjectId.isValid(String(id))
    ? { _id: id }
    : { slug: String(id).toLowerCase() };
  const group = await Group.findOne(query);
  if (!group) throw ApiError.notFound('That group does not exist.', { code: 'GROUP_NOT_FOUND' });
  return group;
}

async function resolveUsers(identifiers) {
  const unique = [...new Set(identifiers.map((value) => String(value).trim()).filter(Boolean))];
  if (unique.length === 0) return { found: [], notFound: [] };

  const ids = unique.filter((value) => mongoose.Types.ObjectId.isValid(value));
  const emails = unique.map((value) => value.toLowerCase());

  const users = await User.find({
    $or: [
      { _id: mongoose.trusted({ $in: ids }) },
      { email: mongoose.trusted({ $in: emails }) },
      { studentId: mongoose.trusted({ $in: unique }) },
    ],
  }).select('_id email studentId').lean();

  const byKey = new Map();
  for (const user of users) {
    byKey.set(String(user._id), user);
    if (user.email) byKey.set(user.email.toLowerCase(), user);
    if (user.studentId) byKey.set(String(user.studentId), user);
  }

  const found = [];
  const notFound = [];
  const seen = new Set();
  for (const identifier of unique) {
    const user = byKey.get(identifier) || byKey.get(identifier.toLowerCase());
    if (!user) { notFound.push(identifier); continue; }
    if (seen.has(String(user._id))) continue;
    seen.add(String(user._id));
    found.push(user);
  }

  return { found, notFound };
}

const brief = (user) => ({
  id: String(user._id),
  name: user.name,
  email: user.email,
  role: user.role,
  studentId: user.studentId || null,
  status: user.status,
});

function makeJoinCode() {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const bytes = crypto.randomBytes(8);
  let code = '';
  for (const byte of bytes) code += alphabet[byte % alphabet.length];
  return code;
}

module.exports = {
  list, getOne, create, update, remove,
  addMembers, removeMember, setExercises, join, mine,
};
