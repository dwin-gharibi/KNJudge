'use strict';

const mongoose = require('mongoose');
const User = require('../models/User');
const Invitation = require('../models/Invitation');
const Group = require('../models/Group');
const rbac = require('../services/rbac.service');
const { getSettings } = require('../services/settings.service');
const RefreshToken = require('../models/RefreshToken');
const ApiError = require('../utils/ApiError');
const asyncHandler = require('../utils/asyncHandler');
const { ok, created } = require('../utils/http');
const tokenService = require('../services/token.service');
const audit = require('../services/audit.service');
const config = require('../config/env');
const { ROLES, USER_STATUS, AUDIT_ACTIONS } = require('../config/constants');

const LOCK_THRESHOLD = 8;
const LOCK_DURATION_MS = 10 * 60 * 1000;

function authPayload(user, accessToken, expiresAt) {
  return {
    user: user.toPublicJSON(),
    accessToken,
    tokenType: 'Bearer',
    expiresIn: config.auth.accessTtlSeconds,
    refreshExpiresAt: expiresAt,
  };
}

async function establishSession(req, res, user) {
  const accessToken = tokenService.signAccessToken(user);
  const refresh = await tokenService.issueRefreshToken(user, {
    ip: req.ip,
    userAgent: req.get('user-agent'),
  });
  res.cookie(config.auth.cookieName, refresh.token, tokenService.refreshCookieOptions());
  return authPayload(user, accessToken, refresh.expiresAt);
}

const register = asyncHandler(async (req, res) => {
  const { name, email, password, studentId, locale } = req.body;

  const existing = await User.findOne({ email }).select('_id').lean();
  if (existing) {
    throw ApiError.conflict('An account with this email address already exists.', {
      code: 'EMAIL_TAKEN',
      details: { field: 'email' },
    });
  }

  const [userCount, existingAdmin] = await Promise.all([
    User.countDocuments({}).limit(1),
    User.exists({ role: ROLES.ADMIN }),
  ]);
  const isFirstUser = userCount === 0 && !existingAdmin;
  const isBootstrapAdmin = Boolean(
    config.auth.bootstrapAdminEmail && email === config.auth.bootstrapAdminEmail,
  );

  const invitation = req.body.inviteToken
    ? await Invitation.findRedeemable(req.body.inviteToken)
    : null;
  if (req.body.inviteToken && !invitation) {
    throw ApiError.badRequest('This invitation is not valid, or it has already been used.', {
      code: 'INVITATION_INVALID',
    });
  }
  if (invitation && invitation.email !== email) {
    throw ApiError.badRequest(
      `This invitation was issued to ${invitation.email}. Register with that address.`,
      { code: 'INVITATION_EMAIL_MISMATCH' },
    );
  }

  if (!invitation && !isFirstUser && !isBootstrapAdmin) {
    const settings = await getSettings();
    if (settings.auth?.registrationMode === 'invite-only') {
      throw ApiError.forbidden(
        'Registration is by invitation only on this instance.',
        { code: 'REGISTRATION_CLOSED' },
      );
    }
  }

  const user = new User({
    name,
    email,
    role: isFirstUser || isBootstrapAdmin
      ? ROLES.ADMIN
      : invitation ? invitation.role : ROLES.STUDENT,
    studentId: studentId || (invitation?.studentId || null),
    locale: locale || config.auth.defaultLocale,
  });
  await user.setPassword(password);
  await user.save();

  if (user.role === ROLES.ADMIN && isFirstUser && !isBootstrapAdmin) {
    const raced = await User.exists({ role: ROLES.ADMIN, _id: mongoose.trusted({ $lt: user._id }) });
    if (raced) {
      user.role = ROLES.STUDENT;
      await user.save();
    }
  }

  if (invitation) {
    invitation.acceptedAt = new Date();
    invitation.acceptedBy = user._id;
    await invitation.save();
    if (invitation.group) {
      await Group.updateOne({ _id: invitation.group }, { $addToSet: { members: user._id } });
    }
  }

  audit.record({
    req,
    action: AUDIT_ACTIONS.USER_REGISTER,
    entityType: 'user',
    entityId: user._id,
    meta: { role: user.role, bootstrap: isFirstUser || isBootstrapAdmin },
    actor: user,
  });

  const payload = await establishSession(req, res, user);
  return created(res, payload);
});

const login = asyncHandler(async (req, res) => {
  const { email, password } = req.body;
  const genericFailure = ApiError.unauthorized('Email or password is incorrect.', {
    code: 'INVALID_CREDENTIALS',
  });

  const user = await User.findForLogin(email);
  if (!user) {
    audit.record({
      req,
      action: AUDIT_ACTIONS.USER_LOGIN_FAILED,
      entityType: 'user',
      meta: { email, reason: 'unknown-account' },
    });
    await User.hashPassword(password);
    throw genericFailure;
  }

  if (user.lockedUntil && user.lockedUntil.getTime() > Date.now()) {
    const minutes = Math.ceil((user.lockedUntil.getTime() - Date.now()) / 60000);
    throw ApiError.tooManyRequests(
      `Too many failed attempts. Try again in ${minutes} minute(s).`,
      { code: 'ACCOUNT_LOCKED', details: { retryAfterMinutes: minutes } },
    );
  }

  const valid = await user.verifyPassword(password);
  if (!valid) {
    user.failedLoginAttempts = (user.failedLoginAttempts || 0) + 1;
    if (user.failedLoginAttempts >= LOCK_THRESHOLD) {
      user.lockedUntil = new Date(Date.now() + LOCK_DURATION_MS);
      user.failedLoginAttempts = 0;
    }
    await user.save();

    audit.record({
      req,
      action: AUDIT_ACTIONS.USER_LOGIN_FAILED,
      entityType: 'user',
      entityId: user._id,
      meta: { email, attempts: user.failedLoginAttempts, locked: Boolean(user.lockedUntil) },
    });
    throw genericFailure;
  }

  if (user.status === USER_STATUS.SUSPENDED) {
    throw ApiError.forbidden('This account has been suspended. Contact your instructor.', {
      code: 'ACCOUNT_SUSPENDED',
    });
  }

  user.failedLoginAttempts = 0;
  user.lockedUntil = null;
  user.lastLoginAt = new Date();
  await user.save();

  audit.record({
    req,
    action: AUDIT_ACTIONS.USER_LOGIN,
    entityType: 'user',
    entityId: user._id,
    actor: user,
  });

  const payload = await establishSession(req, res, user);
  return ok(res, payload);
});

const refresh = asyncHandler(async (req, res) => {
  const token = req.cookies?.[config.auth.cookieName] || req.body?.refreshToken;
  if (!token) {
    throw ApiError.unauthorized('No refresh token was provided.', { code: 'NO_REFRESH_TOKEN' });
  }

  const { payload, record } = await tokenService.verifyRefreshToken(token);
  const user = await User.findById(payload.sub);
  if (!user || user.status === USER_STATUS.SUSPENDED) {
    await tokenService.revokeRefreshToken(payload.jti, 'account-unavailable');
    throw ApiError.unauthorized('This account is not available.', { code: 'ACCOUNT_UNAVAILABLE' });
  }

  record.lastUsedAt = new Date();
  await record.save();

  const rotated = await tokenService.rotateRefreshToken(user, payload.jti, {
    ip: req.ip,
    userAgent: req.get('user-agent'),
  });
  res.cookie(config.auth.cookieName, rotated.token, tokenService.refreshCookieOptions());

  return ok(res, authPayload(user, tokenService.signAccessToken(user), rotated.expiresAt));
});

const logout = asyncHandler(async (req, res) => {
  const token = req.cookies?.[config.auth.cookieName] || req.body?.refreshToken;
  if (token) {
    try {
      const decoded = require('jsonwebtoken').decode(token);
      if (decoded?.jti) await tokenService.revokeRefreshToken(decoded.jti, 'logout');
    } catch {
    }
  }
  if (req.body?.everywhere && req.user) {
    await RefreshToken.revokeAllForUser(req.user._id, 'logout-all');
  }

  res.clearCookie(config.auth.cookieName, { ...tokenService.refreshCookieOptions(), maxAge: undefined });

  if (req.user) {
    audit.record({ req, action: AUDIT_ACTIONS.USER_LOGOUT, entityType: 'user', entityId: req.user._id });
  }
  return ok(res, { loggedOut: true });
});

const me = asyncHandler(async (req, res) => ok(res, {
  user: await rbac.decorate(req.user),
}));

const updateProfile = asyncHandler(async (req, res) => {
  const { name, locale, studentId, avatarSeed } = req.body;
  if (name !== undefined) req.user.name = name;
  if (locale !== undefined) req.user.locale = locale;
  if (studentId !== undefined) req.user.studentId = studentId || null;
  if (avatarSeed !== undefined) req.user.avatarSeed = avatarSeed;
  await req.user.save();
  return ok(res, { user: await rbac.decorate(req.user) });
});

const changePassword = asyncHandler(async (req, res) => {
  const { currentPassword, newPassword } = req.body;

  const user = await User.findById(req.user._id).select('+passwordHash');
  const valid = await user.verifyPassword(currentPassword);
  if (!valid) {
    throw ApiError.badRequest('Your current password is incorrect.', {
      code: 'INVALID_CURRENT_PASSWORD',
      details: { field: 'currentPassword' },
    });
  }
  if (currentPassword === newPassword) {
    throw ApiError.badRequest('The new password must be different from the current one.', {
      code: 'PASSWORD_UNCHANGED',
      details: { field: 'newPassword' },
    });
  }

  await user.setPassword(newPassword);
  await user.save();
  await RefreshToken.revokeAllForUser(user._id, 'password-changed');

  audit.record({
    req,
    action: AUDIT_ACTIONS.USER_PASSWORD_CHANGED,
    entityType: 'user',
    entityId: user._id,
  });

  const payload = await establishSession(req, res, user);
  return ok(res, { ...payload, message: 'Password updated. All other sessions were signed out.' });
});

const listSessions = asyncHandler(async (req, res) => {
  const sessions = await RefreshToken.find({ user: req.user._id, revokedAt: null })
    .sort({ createdAt: -1 })
    .limit(20)
    .lean();

  return ok(res, {
    sessions: sessions.map((session) => ({
      id: session.jti,
      userAgent: session.userAgent,
      ip: session.ip,
      createdAt: session.createdAt,
      lastUsedAt: session.lastUsedAt,
      expiresAt: session.expiresAt,
      current: req.cookies?.[config.auth.cookieName]
        ? RefreshToken.hash(req.cookies[config.auth.cookieName]) === session.tokenHash
        : false,
    })),
  });
});

module.exports = {
  register,
  login,
  refresh,
  logout,
  me,
  updateProfile,
  changePassword,
  listSessions,
};
