'use strict';

const Role = require('../models/Role');
const User = require('../models/User');
const rbac = require('../services/rbac.service');
const audit = require('../services/audit.service');
const asyncHandler = require('../utils/asyncHandler');
const ApiError = require('../utils/ApiError');
const { ok, created } = require('../utils/http');
const { AUDIT_ACTIONS } = require('../config/constants');
const {
  PERMISSION_GROUPS, ALL_PERMISSIONS, normalisePermissions, isPermission,
} = require('../config/permissions');

const catalogue = asyncHandler(async (req, res) => ok(res, {
  groups: PERMISSION_GROUPS,
  permissions: ALL_PERMISSIONS,
}));

const list = asyncHandler(async (req, res) => {
  const roles = await Role.find({}).sort({ rank: 1, key: 1 });

  const counts = await User.aggregate([
    { $group: { _id: '$role', count: { $sum: 1 } } },
  ]);
  const byRole = Object.fromEntries(counts.map((row) => [row._id, row.count]));

  return ok(res, roles.map((role) => ({ ...role.toJSON(), userCount: byRole[role.key] || 0 })));
});

const getOne = asyncHandler(async (req, res) => {
  const role = await findRole(req.params.key);
  const userCount = await User.countDocuments({ role: role.key });
  return ok(res, { ...role.toJSON(), userCount });
});

const create = asyncHandler(async (req, res) => {
  const key = String(req.body.key || '').trim().toLowerCase();
  if (!/^[a-z][a-z0-9-]{1,31}$/.test(key)) {
    throw ApiError.validation([{
      field: 'key',
      message: 'A role key is 2–32 characters: lowercase letters, digits and hyphens, starting with a letter.',
    }]);
  }
  if (await Role.findOne({ key })) {
    throw ApiError.conflict(`A role with the key "${key}" already exists.`, { code: 'ROLE_EXISTS' });
  }

  assertPermissionsAreReal(req.body.permissions);

  const role = await Role.create({
    key,
    name: bilingual(req.body.name, 'name'),
    description: req.body.description ? bilingual(req.body.description, 'description') : undefined,
    rank: clampRank(req.body.rank),
    permissions: normalisePermissions(req.body.permissions),
    assignable: req.body.assignable !== false,
    colour: String(req.body.colour || '').slice(0, 24),
    system: false,
  });

  rbac.invalidate();
  audit.record({
    req, action: AUDIT_ACTIONS.ROLE_CREATED, entityType: 'role', entityId: role._id,
    meta: { key: role.key, permissions: role.permissions.length },
  });
  return created(res, role.toJSON());
});

const update = asyncHandler(async (req, res) => {
  const role = await findRole(req.params.key);
  const before = [...role.permissions];

  if (req.body.name !== undefined) role.name = bilingual(req.body.name, 'name');
  if (req.body.description !== undefined) role.description = bilingual(req.body.description, 'description');
  if (req.body.colour !== undefined) role.colour = String(req.body.colour).slice(0, 24);
  if (req.body.rank !== undefined && !role.system) role.rank = clampRank(req.body.rank);

  if (req.body.assignable !== undefined) {
    if (role.system && role.key === 'admin' && req.body.assignable === false) {
      throw ApiError.badRequest(
        'The administrator role must stay assignable, or nobody could ever be made one again.',
        { code: 'ROLE_MUST_STAY_ASSIGNABLE' },
      );
    }
    role.assignable = Boolean(req.body.assignable);
  }

  if (req.body.permissions !== undefined) {
    assertPermissionsAreReal(req.body.permissions);
    const next = normalisePermissions(req.body.permissions);

    if (await rbac.wouldOrphanAdministration({ roleKey: role.key, permissions: next })) {
      throw ApiError.badRequest(
        'This change would leave nobody able to manage roles or assign them. '
        + 'Grant those permissions to another role first.',
        { code: 'WOULD_ORPHAN_ADMINISTRATION' },
      );
    }
    role.permissions = next;
  }

  await role.save();
  rbac.invalidate();

  const affected = await bumpTokenVersionFor(role.key, before, role.permissions);

  audit.record({
    req, action: AUDIT_ACTIONS.ROLE_UPDATED, entityType: 'role', entityId: role._id,
    meta: {
      key: role.key,
      added: role.permissions.filter((p) => !before.includes(p)),
      removed: before.filter((p) => !role.permissions.includes(p)),
      sessionsInvalidated: affected,
    },
  });

  return ok(res, role.toJSON());
});

const remove = asyncHandler(async (req, res) => {
  const role = await findRole(req.params.key);
  if (role.system) {
    throw ApiError.badRequest(
      `"${role.key}" is a built-in role and cannot be deleted. You can change its permissions instead.`,
      { code: 'ROLE_IS_SYSTEM' },
    );
  }

  const holders = await User.countDocuments({ role: role.key });
  if (holders > 0) {
    throw ApiError.conflict(
      `${holders} user(s) still have this role. Move them to another role first.`,
      { code: 'ROLE_IN_USE', details: { userCount: holders } },
    );
  }

  await Role.deleteOne({ _id: role._id });
  rbac.invalidate();
  audit.record({
    req, action: AUDIT_ACTIONS.ROLE_DELETED, entityType: 'role', entityId: role._id,
    meta: { key: role.key },
  });
  return res.status(204).end();
});

async function findRole(key) {
  const role = await Role.findOne({ key: String(key || '').toLowerCase() });
  if (!role) throw ApiError.notFound('That role does not exist.', { code: 'ROLE_NOT_FOUND' });
  return role;
}

function assertPermissionsAreReal(input) {
  if (input === undefined) return;
  if (!Array.isArray(input)) {
    throw ApiError.validation([{ field: 'permissions', message: 'Permissions must be a list.' }]);
  }
  const unknown = input.map(String).filter((key) => !isPermission(key));
  if (unknown.length > 0) {
    throw ApiError.validation([{
      field: 'permissions',
      message: `Unknown permission(s): ${unknown.slice(0, 5).join(', ')}.`,
    }]);
  }
}

function bilingual(value, field) {
  const fa = String(value?.fa ?? '').trim();
  const en = String(value?.en ?? '').trim();
  if (!fa || !en) {
    throw ApiError.validation([{
      field,
      message: 'Both a Persian and an English value are required.',
    }]);
  }
  return { fa: fa.slice(0, 60), en: en.slice(0, 60) };
}

function clampRank(value) {
  const rank = Number.parseInt(value, 10);
  return Number.isFinite(rank) ? Math.max(0, Math.min(100, rank)) : 0;
}

async function bumpTokenVersionFor(roleKey, before, after) {
  const removed = before.filter((permission) => !after.includes(permission));
  if (removed.length === 0) return 0;
  const result = await User.updateMany({ role: roleKey }, { $inc: { tokenVersion: 1 } });
  return result.modifiedCount || 0;
}

module.exports = { catalogue, list, getOne, create, update, remove };
