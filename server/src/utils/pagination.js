'use strict';

const config = require('../config/env');

function parsePagination(query = {}) {
  const page = Math.max(1, Number.parseInt(query.page, 10) || 1);
  const requested = Number.parseInt(query.limit, 10) || config.limits.defaultPageSize;
  const limit = Math.min(Math.max(1, requested), config.limits.maxPageSize);
  return { page, limit, skip: (page - 1) * limit };
}

function parseSort(query = {}, allowedFields = [], fallback = { createdAt: -1 }) {
  const requested = String(query.sort || '').trim();
  if (!requested || !allowedFields.includes(requested)) return fallback;
  const direction = String(query.order || 'desc').toLowerCase() === 'asc' ? 1 : -1;
  return { [requested]: direction, _id: direction };
}

function parseBooleanFlag(value) {
  if (value === undefined || value === null || value === '') return undefined;
  if (value === 'true' || value === true || value === '1' || value === 1) return true;
  if (value === 'false' || value === false || value === '0' || value === 0) return false;
  return undefined;
}

function parseEnum(value, allowed, fallback = undefined) {
  if (value === undefined || value === null || value === '') return fallback;
  return allowed.includes(value) ? value : fallback;
}

module.exports = { parsePagination, parseSort, parseBooleanFlag, parseEnum };
