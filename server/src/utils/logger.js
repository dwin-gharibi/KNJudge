'use strict';

const config = require('../config/env');

const LEVELS = { silent: 100, error: 50, warn: 40, info: 30, http: 25, debug: 20, trace: 10 };
const THRESHOLD = LEVELS[config.logging.level] ?? LEVELS.info;

const COLORS = {
  error: '[31m',
  warn: '[33m',
  info: '[36m',
  http: '[35m',
  debug: '[90m',
  trace: '[90m',
  reset: '[0m',
  dim: '[2m',
};

const SENSITIVE_KEYS = new Set([
  'password',
  'currentpassword',
  'newpassword',
  'passwordconfirm',
  'confirmpassword',
  'token',
  'accesstoken',
  'refreshtoken',
  'authorization',
  'cookie',
  'secret',
  'passwordhash',
]);

function redact(value, depth = 0) {
  if (depth > 6) return '[depth-limit]';
  if (value === null || typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.slice(0, 50).map((item) => redact(item, depth + 1));
  const output = {};
  for (const [key, entry] of Object.entries(value)) {
    output[key] = SENSITIVE_KEYS.has(key.toLowerCase()) ? '[redacted]' : redact(entry, depth + 1);
  }
  return output;
}

function emit(level, message, meta) {
  if (LEVELS[level] < THRESHOLD) return;
  const timestamp = new Date().toISOString();
  const payload = meta === undefined ? undefined : redact(meta);

  if (config.logging.pretty) {
    const color = COLORS[level] || '';
    const head = `${COLORS.dim}${timestamp}${COLORS.reset} ${color}${level.toUpperCase().padEnd(5)}${COLORS.reset}`;
    const tail = payload === undefined ? '' : ` ${COLORS.dim}${safeStringify(payload)}${COLORS.reset}`;
    process.stdout.write(`${head} ${message}${tail}\n`);
    return;
  }

  process.stdout.write(`${safeStringify({ timestamp, level, message, ...(payload ? { meta: payload } : {}) })}\n`);
}

function safeStringify(value) {
  const seen = new WeakSet();
  try {
    return JSON.stringify(value, (_key, entry) => {
      if (typeof entry === 'object' && entry !== null) {
        if (seen.has(entry)) return '[circular]';
        seen.add(entry);
      }
      if (typeof entry === 'bigint') return entry.toString();
      return entry;
    });
  } catch {
    return '[unserialisable]';
  }
}

const logger = {
  error: (message, meta) => emit('error', message, meta),
  warn: (message, meta) => emit('warn', message, meta),
  info: (message, meta) => emit('info', message, meta),
  http: (message, meta) => emit('http', message, meta),
  debug: (message, meta) => emit('debug', message, meta),
  trace: (message, meta) => emit('trace', message, meta),
  redact,
};

module.exports = logger;
