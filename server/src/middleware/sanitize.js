'use strict';

const ApiError = require('../utils/ApiError');

const MAX_DEPTH = 12;
const MAX_KEYS = 500;

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function scrub(target, path = '', depth = 0, removed = []) {
  if (depth > MAX_DEPTH || removed.length > 50) return removed;

  if (Array.isArray(target)) {
    for (const [index, item] of target.entries()) {
      if (item && typeof item === 'object') scrub(item, `${path}[${index}]`, depth + 1, removed);
    }
    return removed;
  }

  if (!isPlainObject(target)) return removed;

  const keys = Object.keys(target);
  if (keys.length > MAX_KEYS) {
    throw ApiError.badRequest('Request payload has too many properties.', { code: 'PAYLOAD_TOO_COMPLEX' });
  }

  for (const key of keys) {
    if (key === '__proto__' || key === 'constructor' || key === 'prototype') {
      delete target[key];
      removed.push(path ? `${path}.${key}` : key);
      continue;
    }
    if (key.startsWith('$') || key.includes('.')) {
      delete target[key];
      removed.push(path ? `${path}.${key}` : key);
      continue;
    }
    const value = target[key];
    if (value && typeof value === 'object') {
      scrub(value, path ? `${path}.${key}` : key, depth + 1, removed);
    }
  }
  return removed;
}

function sanitizeRequest(req, res, next) {
  try {
    const removed = [
      ...scrub(req.body, 'body'),
      ...scrub(req.query, 'query'),
      ...scrub(req.params, 'params'),
    ];
    if (removed.length > 0) {
      req.sanitizedKeys = removed;
    }
    next();
  } catch (error) {
    next(error);
  }
}

function escapeRegex(input, { maxLength = 100 } = {}) {
  return String(input ?? '')
    .slice(0, maxLength)
    .replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

module.exports = { sanitizeRequest, scrub, escapeRegex };
