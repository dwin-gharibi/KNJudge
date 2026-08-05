'use strict';

const Role = require('../models/Role');
const logger = require('../utils/logger');
const {
  DEFAULT_ROLES, FALLBACK_PERMISSIONS, ALL_PERMISSIONS, normalisePermissions,
} = require('../config/permissions');

const CACHE_TTL_MS = 30_000;

let cache = null;
let cachedAt = 0;
let loading = null;

const STATIC_FALLBACK = new Map(DEFAULT_ROLES.map((role) => [
  role.key,
  {
    permissions: new Set(role.permissions),
    rank: role.rank,
    assignable: role.assignable,
    name: role.name,
    system: role.system,
  },
]));

function isFresh() {
  return cache !== null && Date.now() - cachedAt < CACHE_TTL_MS;
}

async function load() {
  if (isFresh()) return cache;
  if (loading) return loading;

  loading = (async () => {
    try {
      const roles = await Role.find({}).lean();
      const next = new Map();
      for (const role of roles) {
        next.set(role.key, {
          permissions: new Set(role.permissions || []),
          rank: role.rank ?? 0,
          assignable: role.assignable !== false,
          name: role.name,
          system: Boolean(role.system),
        });
      }
      cache = next.size > 0 ? next : new Map(STATIC_FALLBACK);
      cachedAt = Date.now();
      return cache;
    } catch (error) {
      logger.error('Could not load roles; using compiled defaults', { error: error.message });
      cache = new Map(STATIC_FALLBACK);
      cachedAt = Date.now();
      return cache;
    } finally {
      loading = null;
    }
  })();

  return loading;
}

function invalidate() {
  cache = null;
  cachedAt = 0;
}

async function permissionsFor(roleKey) {
  const table = await load();
  const entry = table.get(String(roleKey || ''));
  if (entry) return entry.permissions;

  logger.warn('Unknown role on a user; falling back to the base permission set', { role: roleKey });
  return new Set(FALLBACK_PERMISSIONS);
}

async function roleHasAll(roleKey, required) {
  const granted = await permissionsFor(roleKey);
  return required.every((permission) => granted.has(permission));
}

async function roleHasAny(roleKey, required) {
  const granted = await permissionsFor(roleKey);
  return required.some((permission) => granted.has(permission));
}

async function rankOf(roleKey) {
  const table = await load();
  return table.get(String(roleKey || ''))?.rank ?? -1;
}

async function listRoles() {
  const table = await load();
  return [...table.entries()]
    .map(([key, entry]) => ({ key, ...entry, permissions: [...entry.permissions] }))
    .sort((a, b) => a.rank - b.rank || a.key.localeCompare(b.key));
}

async function wouldOrphanAdministration({ roleKey, permissions } = {}) {
  const table = await load();
  const REQUIRED = ['role:manage', 'user:role'];

  const survivors = [...table.entries()].filter(([key, entry]) => {
    const effective = key === roleKey ? new Set(normalisePermissions(permissions)) : entry.permissions;
    return REQUIRED.every((permission) => effective.has(permission));
  });

  return survivors.length === 0;
}

async function decorate(user) {
  if (!user) return user;
  const permissions = await permissionsFor(user.role);
  const table = await load();
  const entry = table.get(user.role);
  return {
    ...(typeof user.toJSON === 'function' ? user.toJSON() : user),
    permissions: [...permissions],
    roleName: entry?.name || null,
    roleRank: entry?.rank ?? 0,
  };
}

module.exports = {
  load,
  invalidate,
  permissionsFor,
  roleHasAll,
  roleHasAny,
  rankOf,
  listRoles,
  wouldOrphanAdministration,
  decorate,
  ALL_PERMISSIONS,
  CACHE_TTL_MS,
};
