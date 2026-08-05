'use strict';

const crypto = require('node:crypto');
const jwt = require('jsonwebtoken');
const config = require('../config/env');
const RefreshToken = require('../models/RefreshToken');
const ApiError = require('../utils/ApiError');

const ACCESS_TYPE = 'access';
const REFRESH_TYPE = 'refresh';

function signAccessToken(user) {
  return jwt.sign(
    {
      sub: String(user._id),
      role: user.role,
      name: user.name,
      tv: user.tokenVersion || 0,
      type: ACCESS_TYPE,
    },
    config.auth.accessSecret,
    {
      expiresIn: config.auth.accessTtlSeconds,
      issuer: config.auth.issuer,
      audience: config.auth.audience,
    },
  );
}

async function issueRefreshToken(user, context = {}) {
  const jti = crypto.randomUUID();
  const expiresAt = new Date(Date.now() + config.auth.refreshTtlSeconds * 1000);

  const token = jwt.sign(
    { sub: String(user._id), type: REFRESH_TYPE, jti },
    config.auth.refreshSecret,
    {
      expiresIn: config.auth.refreshTtlSeconds,
      issuer: config.auth.issuer,
      audience: config.auth.audience,
    },
  );

  await RefreshToken.create({
    user: user._id,
    jti,
    tokenHash: RefreshToken.hash(token),
    expiresAt,
    userAgent: String(context.userAgent || '').slice(0, 300),
    ip: String(context.ip || '').slice(0, 60),
  });

  return { token, jti, expiresAt };
}

function verifyAccessToken(token) {
  try {
    const payload = jwt.verify(token, config.auth.accessSecret, {
      issuer: config.auth.issuer,
      audience: config.auth.audience,
    });
    if (payload.type !== ACCESS_TYPE) {
      throw ApiError.unauthorized('Wrong token type.', { code: 'TOKEN_WRONG_TYPE' });
    }
    return payload;
  } catch (error) {
    throw translateJwtError(error);
  }
}

async function verifyRefreshToken(token) {
  let payload;
  try {
    payload = jwt.verify(token, config.auth.refreshSecret, {
      issuer: config.auth.issuer,
      audience: config.auth.audience,
    });
  } catch (error) {
    throw translateJwtError(error);
  }
  if (payload.type !== REFRESH_TYPE) {
    throw ApiError.unauthorized('Wrong token type.', { code: 'TOKEN_WRONG_TYPE' });
  }

  const record = await RefreshToken.findOne({ jti: payload.jti });
  if (!record) {
    throw ApiError.unauthorized('This session is no longer valid. Please sign in again.', {
      code: 'REFRESH_TOKEN_UNKNOWN',
    });
  }
  if (record.revokedAt) {
    await RefreshToken.revokeAllForUser(record.user, 'reuse-detected');
    throw ApiError.unauthorized('This session was revoked. Please sign in again.', {
      code: 'REFRESH_TOKEN_REVOKED',
    });
  }
  if (record.expiresAt.getTime() <= Date.now()) {
    throw ApiError.unauthorized('Session expired. Please sign in again.', {
      code: 'REFRESH_TOKEN_EXPIRED',
    });
  }
  if (record.tokenHash !== RefreshToken.hash(token)) {
    throw ApiError.unauthorized('Session token mismatch.', { code: 'REFRESH_TOKEN_MISMATCH' });
  }

  return { payload, record };
}

async function revokeRefreshToken(jti, reason = 'logout', replacedBy = '') {
  if (!jti) return null;
  return RefreshToken.findOneAndUpdate(
    { jti, revokedAt: null },
    { $set: { revokedAt: new Date(), revokedReason: reason, replacedBy } },
    { new: true },
  );
}

async function rotateRefreshToken(user, oldJti, context = {}) {
  const issued = await issueRefreshToken(user, context);
  await revokeRefreshToken(oldJti, 'rotated', issued.jti);
  return issued;
}

function translateJwtError(error) {
  if (error instanceof ApiError) return error;
  if (error?.name === 'TokenExpiredError') {
    return ApiError.unauthorized('Your session has expired. Please sign in again.', {
      code: 'TOKEN_EXPIRED',
    });
  }
  if (error?.name === 'JsonWebTokenError' || error?.name === 'NotBeforeError') {
    return ApiError.unauthorized('Invalid authentication token.', { code: 'TOKEN_INVALID' });
  }
  return ApiError.unauthorized('Authentication failed.', { code: 'TOKEN_INVALID', cause: error });
}

function refreshCookieOptions() {
  return {
    httpOnly: true,
    secure: config.auth.cookieSecure,
    sameSite: config.auth.cookieSameSite,
    path: '/api/auth',
    maxAge: config.auth.refreshTtlSeconds * 1000,
  };
}

module.exports = {
  signAccessToken,
  issueRefreshToken,
  verifyAccessToken,
  verifyRefreshToken,
  revokeRefreshToken,
  rotateRefreshToken,
  refreshCookieOptions,
  ACCESS_TYPE,
  REFRESH_TYPE,
};
