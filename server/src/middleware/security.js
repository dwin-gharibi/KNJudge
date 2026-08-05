'use strict';

const crypto = require('node:crypto');
const config = require('../config/env');

function securityHeaders(req, res, next) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
  res.setHeader('X-Permitted-Cross-Domain-Policies', 'none');
  res.setHeader('Permissions-Policy', [
    'accelerometer=()', 'camera=()', 'geolocation=()', 'gyroscope=()',
    'magnetometer=()', 'microphone=()', 'payment=()', 'usb=()',
    'interest-cohort=()',
  ].join(', '));
  res.removeHeader('X-Powered-By');

  if (config.isProduction) {
    res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  }

  if (config.security.enableCsp) {
    res.setHeader('Content-Security-Policy', appCsp());
  }
  next();
}

function appCsp() {
  return [
    "default-src 'self'",
    "base-uri 'self'",
    "object-src 'none'",
    "script-src 'self'",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "font-src 'self' data:",
    "connect-src 'self'",
    "frame-src 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
    'upgrade-insecure-requests',
  ].join('; ');
}

function sandboxHeaders(req, res, next) {
  res.setHeader('Content-Security-Policy', [
    'sandbox allow-scripts allow-forms allow-modals allow-popups-to-escape-sandbox',
    "default-src 'none'",
    "script-src 'unsafe-inline' 'unsafe-eval' blob:",
    "style-src 'unsafe-inline'",
    'img-src data: blob:',
    'font-src data:',
    "connect-src 'none'",
    "form-action 'none'",
    "frame-ancestors 'self'",
    "base-uri 'none'",
  ].join('; '));
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  next();
}

function requestId(req, res, next) {
  const incoming = req.get('x-request-id');
  req.id = (incoming && /^[\w-]{1,64}$/.test(incoming))
    ? incoming
    : crypto.randomBytes(8).toString('hex');
  res.setHeader('X-Request-Id', req.id);
  next();
}

function cors(req, res, next) {
  const origin = req.get('origin');
  const allowed = config.security.corsOrigins;
  if (!origin || allowed.length === 0) {
    if (req.method === 'OPTIONS') return res.sendStatus(204);
    return next();
  }

  if (allowed.includes(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Access-Control-Allow-Credentials', 'true');
    res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PATCH,PUT,DELETE,OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type,Authorization,X-Request-Id');
    res.setHeader('Access-Control-Max-Age', '600');
    res.setHeader('Vary', 'Origin');
  }
  if (req.method === 'OPTIONS') return res.sendStatus(204);
  return next();
}

module.exports = { securityHeaders, sandboxHeaders, requestId, cors, appCsp };
