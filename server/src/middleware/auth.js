'use strict';

const User = require('../models/User');
const rbac = require('../services/rbac.service');
const ApiError = require('../utils/ApiError');
const asyncHandler = require('../utils/asyncHandler');
const tokenService = require('../services/token.service');
const { USER_STATUS, ROLES, isAtLeast, isStaff } = require('../config/constants');

function extractToken(req) {
  const header = req.get('authorization');
  if (!header) return null;
  const [scheme, value] = header.split(' ');
  if (!/^Bearer$/i.test(scheme || '') || !value) return null;
  return value.trim();
}

const authenticate = asyncHandler(async (req, res, next) => {
  const token = extractToken(req);
  if (!token) {
    throw ApiError.unauthorized('Sign in to continue.', { code: 'NO_TOKEN' });
  }

  const payload = tokenService.verifyAccessToken(token);
  const user = await User.findById(payload.sub);

  if (!user) {
    throw ApiError.unauthorized('This account no longer exists.', { code: 'USER_NOT_FOUND' });
  }
  if (user.status === USER_STATUS.SUSPENDED) {
    throw ApiError.forbidden('This account has been suspended.', { code: 'ACCOUNT_SUSPENDED' });
  }
  if ((payload.tv ?? 0) !== (user.tokenVersion ?? 0)) {
    throw ApiError.unauthorized('Your session is no longer valid. Please sign in again.', {
      code: 'TOKEN_SUPERSEDED',
    });
  }

  req.user = user;
  req.auth = { token, payload };
  next();
});

const optionalAuthenticate = asyncHandler(async (req, res, next) => {
  const token = extractToken(req);
  if (!token) return next();
  try {
    const payload = tokenService.verifyAccessToken(token);
    const user = await User.findById(payload.sub);
    const current = user
      && user.status === USER_STATUS.ACTIVE
      && (payload.tv ?? 0) === (user.tokenVersion ?? 0);
    if (current) {
      req.user = user;
      req.auth = { token, payload };
    }
  } catch {
  }
  return next();
});

function authorize(...allowed) {
  const roles = allowed.flat();
  return function authorizeMiddleware(req, res, next) {
    if (!req.user) {
      return next(ApiError.unauthorized('Sign in to continue.', { code: 'NO_TOKEN' }));
    }
    if (!roles.includes(req.user.role)) {
      return next(ApiError.forbidden(
        'Your role does not allow this action.',
        { code: 'ROLE_NOT_ALLOWED', details: { required: roles, actual: req.user.role } },
      ));
    }
    return next();
  };
}

function requireRank(minimumRole) {
  return function requireRankMiddleware(req, res, next) {
    if (!req.user) {
      return next(ApiError.unauthorized('Sign in to continue.', { code: 'NO_TOKEN' }));
    }
    if (!isAtLeast(req.user.role, minimumRole)) {
      return next(ApiError.forbidden(
        'Your role does not allow this action.',
        { code: 'INSUFFICIENT_RANK', details: { required: minimumRole, actual: req.user.role } },
      ));
    }
    return next();
  };
}

function requirePermission(...required) {
  const permissions = required.flat();
  return asyncHandler(async (req, res, next) => {
    if (!req.user) {
      return next(ApiError.unauthorized('Sign in to continue.', { code: 'NO_TOKEN' }));
    }
    const granted = await rbac.permissionsFor(req.user.role);
    const missing = permissions.filter((permission) => !granted.has(permission));
    if (missing.length > 0) {
      return next(ApiError.forbidden(
        'Your role does not allow this action.',
        { code: 'PERMISSION_DENIED', details: { required: permissions, missing } },
      ));
    }
    return next();
  });
}

function requireAnyPermission(...required) {
  const permissions = required.flat();
  return asyncHandler(async (req, res, next) => {
    if (!req.user) {
      return next(ApiError.unauthorized('Sign in to continue.', { code: 'NO_TOKEN' }));
    }
    if (await rbac.roleHasAny(req.user.role, permissions)) return next();
    return next(ApiError.forbidden(
      'Your role does not allow this action.',
      { code: 'PERMISSION_DENIED', details: { requiredAny: permissions } },
    ));
  });
}

async function can(user, permission) {
  if (!user) return false;
  return (await rbac.permissionsFor(user.role)).has(permission);
}

const requireStaff = requireRank(ROLES.TA);
const requireInstructor = requireRank(ROLES.INSTRUCTOR);
const requireAdmin = authorize(ROLES.ADMIN);

function requireOwnershipOrStaff(getOwnerId) {
  return function requireOwnershipMiddleware(req, res, next) {
    if (!req.user) {
      return next(ApiError.unauthorized('Sign in to continue.', { code: 'NO_TOKEN' }));
    }
    if (isStaff(req.user.role)) return next();

    const ownerId = getOwnerId(req);
    if (ownerId && String(ownerId) === String(req.user._id)) return next();

    return next(ApiError.notFound('Resource not found.', { code: 'NOT_FOUND' }));
  };
}

module.exports = {
  authenticate,
  optionalAuthenticate,
  requirePermission,
  requireAnyPermission,
  can,
  authorize,
  requireRank,
  requireStaff,
  requireInstructor,
  requireAdmin,
  requireOwnershipOrStaff,
  extractToken,
};
