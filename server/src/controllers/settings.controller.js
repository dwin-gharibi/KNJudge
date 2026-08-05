'use strict';

const asyncHandler = require('../utils/asyncHandler');
const ApiError = require('../utils/ApiError');
const { ok } = require('../utils/http');
const settings = require('../services/settings.service');
const audit = require('../services/audit.service');
const rbac = require('../services/rbac.service');
const { catalogue: judgeCatalogue } = require('../services/judge/registry');
const { AUDIT_ACTIONS } = require('../config/constants');

function publicSubset(instance) {
  return {
    branding: {
      siteName: instance.branding?.siteName || 'KNJudge',
      tagline: instance.branding?.tagline || { fa: '', en: '' },
      accentColour: instance.branding?.accentColour || '#5b6cff',
      supportEmail: instance.branding?.supportEmail || '',
      footerNote: instance.branding?.footerNote || '',
    },
    auth: {
      registrationMode: instance.auth?.registrationMode || 'open',
      defaultLocale: instance.auth?.defaultLocale || 'fa',
    },
    features: {
      leaderboard: instance.features?.leaderboard !== false,
      publicLanding: instance.features?.publicLanding !== false,
      groups: instance.features?.groups !== false,
      uploads: instance.features?.uploads !== false,
      gradebook: instance.features?.gradebook !== false,
    },
  };
}

const getPublic = asyncHandler(async (req, res) => {
  const instance = await settings.getSettings();
  return ok(res, { settings: publicSubset(instance) });
});

const getAll = asyncHandler(async (req, res) => {
  const instance = await settings.getSettings({ force: true });
  return ok(res, {
    settings: instance,
    judges: judgeCatalogue().map(({ key, where, executesStudentCode, verified, label }) => ({
      key, where, executesStudentCode, verified, label,
    })),
    roles: (await rbac.listRoles()).map((role) => ({ key: role.key, label: role.label })),
  });
});

const update = asyncHandler(async (req, res) => {
  const patch = req.body || {};

  if (patch.auth?.defaultRole !== undefined) {
    const roles = await rbac.listRoles();
    if (!roles.some((role) => role.key === patch.auth.defaultRole)) {
      throw ApiError.unprocessable(
        `"${patch.auth.defaultRole}" is not a role on this instance, so new accounts could not be created.`,
        { code: 'UNKNOWN_ROLE', details: { roles: roles.map((role) => role.key) } },
      );
    }
  }

  if (patch.judging?.enabledJudges !== undefined) {
    const known = new Set(judgeCatalogue().map((judge) => judge.key));
    const requested = patch.judging.enabledJudges;
    if (!Array.isArray(requested) || requested.length === 0) {
      throw ApiError.unprocessable(
        'At least one judge must stay enabled, or no exercise could be graded.',
        { code: 'NO_JUDGES' },
      );
    }
    const unknown = requested.filter((key) => !known.has(key));
    if (unknown.length > 0) {
      throw ApiError.unprocessable(`Unknown judge type(s): ${unknown.join(', ')}.`, {
        code: 'UNKNOWN_JUDGE',
        details: { known: [...known] },
      });
    }
  }

  const before = await settings.getSettings({ force: true });
  const after = await settings.updateSettings(patch, req.user);

  audit.record({
    req,
    action: AUDIT_ACTIONS.SETTINGS_UPDATED,
    entityType: 'settings',
    entityId: null,
    meta: { sections: Object.keys(patch), changed: changedKeys(before, after) },
  });

  return ok(res, { settings: after });
});

function changedKeys(before, after, prefix = '') {
  const keys = new Set([...Object.keys(before || {}), ...Object.keys(after || {})]);
  const changed = [];

  for (const key of keys) {
    if (key === 'updatedAt') continue;
    const left = before?.[key];
    const right = after?.[key];
    const path = prefix ? `${prefix}.${key}` : key;

    const bothPlainObjects = left && right
      && typeof left === 'object' && typeof right === 'object'
      && !Array.isArray(left) && !Array.isArray(right)
      && !(left instanceof Date) && !(right instanceof Date);

    if (bothPlainObjects) changed.push(...changedKeys(left, right, path));
    else if (JSON.stringify(left) !== JSON.stringify(right)) changed.push(path);
  }

  return changed;
}

module.exports = { getPublic, getAll, update, publicSubset, changedKeys };
