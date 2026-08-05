'use strict';

const path = require('node:path');
const fs = require('node:fs');
const crypto = require('node:crypto');

const ROOT_DIR = path.resolve(__dirname, '..', '..', '..');

try {
  const dotenv = require('dotenv');
  const envFile = process.env.ENV_FILE
    ? path.resolve(ROOT_DIR, process.env.ENV_FILE)
    : path.join(ROOT_DIR, '.env');
  if (fs.existsSync(envFile)) dotenv.config({ path: envFile });
} catch {
}

const NODE_ENV = process.env.NODE_ENV || 'development';
const isProduction = NODE_ENV === 'production';
const isTest = NODE_ENV === 'test';

function str(name, fallback) {
  const raw = process.env[name];
  if (raw === undefined || raw === '') return fallback;
  return String(raw);
}

function int(name, fallback) {
  const raw = process.env[name];
  if (raw === undefined || raw === '') return fallback;
  const parsed = Number.parseInt(raw, 10);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function bool(name, fallback) {
  const raw = process.env[name];
  if (raw === undefined || raw === '') return fallback;
  return /^(1|true|yes|on)$/i.test(raw.trim());
}

function list(name, fallback = []) {
  const raw = process.env[name];
  if (raw === undefined || raw === '') return fallback;
  return raw
    .split(',')
    .map((entry) => entry.trim())
    .filter(Boolean);
}

const secretCache = new Map();
function secret(name, { minLength = 32 } = {}) {
  if (secretCache.has(name)) return secretCache.get(name);

  const raw = process.env[name];
  let value;

  if (raw && raw.length >= minLength) {
    value = raw;
  } else if (isProduction) {
    const reason = raw
      ? `${name} must be at least ${minLength} characters long`
      : `${name} is required in production`;
    throw new Error(`[config] ${reason}. Generate one with: openssl rand -hex 48`);
  } else if (raw && raw.length > 0) {
    process.emitWarning(
      `[config] ${name} is shorter than ${minLength} characters — acceptable for ${NODE_ENV}, refused in production.`,
    );
    value = raw;
  } else {
    value = crypto.randomBytes(48).toString('hex');
  }

  secretCache.set(name, value);
  return value;
}

function trustProxy(name, fallback) {
  const raw = (process.env[name] || '').trim();
  if (!raw) return fallback;
  if (/^\d+$/.test(raw)) return Number.parseInt(raw, 10);
  if (raw === 'true') return true;
  if (raw === 'false') return false;
  return raw;
}

function durationSeconds(name, fallback) {
  const raw = process.env[name];
  if (!raw) return fallback;
  const match = /^(\d+)\s*(ms|s|m|h|d)?$/i.exec(raw.trim());
  if (!match) return fallback;
  const value = Number.parseInt(match[1], 10);
  const unit = (match[2] || 's').toLowerCase();
  const multipliers = { ms: 1 / 1000, s: 1, m: 60, h: 3600, d: 86400 };
  return Math.round(value * multipliers[unit]);
}

const config = Object.freeze({
  env: NODE_ENV,
  isProduction,
  isTest,
  isDevelopment: !isProduction && !isTest,

  rootDir: ROOT_DIR,
  clientDir: path.join(ROOT_DIR, 'client'),

  server: Object.freeze({
    port: int('PORT', 4000),
    host: str('HOST', '0.0.0.0'),
    trustProxy: trustProxy('TRUST_PROXY', false),
    bodyLimit: str('BODY_LIMIT', '1mb'),
    shutdownTimeoutMs: int('SHUTDOWN_TIMEOUT_MS', 10_000),
  }),

  db: Object.freeze({
    uri: str('MONGODB_URI', 'mongodb://127.0.0.1:27017/knjudge'),
    autoIndex: bool('DB_AUTO_INDEX', !isProduction),
    serverSelectionTimeoutMS: int('DB_SERVER_SELECTION_TIMEOUT_MS', 8_000),
    maxPoolSize: int('DB_MAX_POOL_SIZE', 15),
  }),

  auth: Object.freeze({
    get accessSecret() { return secret('JWT_ACCESS_SECRET'); },
    get refreshSecret() { return secret('JWT_REFRESH_SECRET'); },
    accessTtlSeconds: durationSeconds('JWT_ACCESS_TTL', 60 * 30),
    refreshTtlSeconds: durationSeconds('JWT_REFRESH_TTL', 60 * 60 * 24 * 14),
    issuer: str('JWT_ISSUER', 'knjudge'),
    audience: str('JWT_AUDIENCE', 'knjudge-client'),
    bcryptRounds: int('BCRYPT_ROUNDS', isTest ? 4 : 12),
    cookieName: str('AUTH_COOKIE_NAME', 'knjudge_rt'),
    cookieSecure: bool('AUTH_COOKIE_SECURE', isProduction),
    cookieSameSite: str('AUTH_COOKIE_SAMESITE', 'lax'),
    bootstrapAdminEmail: str('BOOTSTRAP_ADMIN_EMAIL', '').toLowerCase(),
    defaultLocale: ['en', 'fa'].includes(str('DEFAULT_LOCALE', 'en')) ? str('DEFAULT_LOCALE', 'en') : 'en',
  }),

  security: Object.freeze({
    corsOrigins: list('CORS_ORIGINS', []),
    enableCsp: bool('ENABLE_CSP', true),
    rateLimit: Object.freeze({
      enabled: bool('RATE_LIMIT_ENABLED', !isTest),
      windowMs: int('RATE_LIMIT_WINDOW_MS', 60_000),
      max: int('RATE_LIMIT_MAX', 300),
      authWindowMs: int('AUTH_RATE_LIMIT_WINDOW_MS', 15 * 60_000),
      authMax: int('AUTH_RATE_LIMIT_MAX', 20),
      submitWindowMs: int('SUBMIT_RATE_LIMIT_WINDOW_MS', 60_000),
      submitMax: int('SUBMIT_RATE_LIMIT_MAX', 12),
      uploadWindowMs: int('UPLOAD_RATE_LIMIT_WINDOW_MS', 60_000),
      uploadMax: int('UPLOAD_RATE_LIMIT_MAX', 20),
    }),
  }),

  limits: Object.freeze({
    maxSourceChars: int('MAX_SOURCE_CHARS', 60_000),
    maxTotalSourceChars: int('MAX_TOTAL_SOURCE_CHARS', 150_000),
    maxTestsPerExercise: int('MAX_TESTS_PER_EXERCISE', 60),
    maxSubmissionsPerExercise: int('MAX_SUBMISSIONS_PER_EXERCISE', 200),
    graderTimeBudgetMs: int('GRADER_TIME_BUDGET_MS', 3_000),
    maxHtmlNodes: int('MAX_HTML_NODES', 20_000),
    maxUploadBytes: int('MAX_UPLOAD_BYTES', 8 * 1024 * 1024),
    defaultPageSize: int('DEFAULT_PAGE_SIZE', 20),
    maxPageSize: int('MAX_PAGE_SIZE', 100),
  }),

  judge: Object.freeze({
    workerToken: str('JUDGE_WORKER_TOKEN', ''),
    apiUrl: str('JUDGE_API_URL', 'http://127.0.0.1:4000'),
    workerId: str('JUDGE_WORKER_ID', ''),
    workerConcurrency: int('JUDGE_WORKER_CONCURRENCY', 2),
    workerJudges: list('JUDGE_WORKER_JUDGES', ['jest', 'cypress', 'command', 'react', 'express']),
    pollIntervalMs: int('JUDGE_POLL_INTERVAL_MS', 3_000),
    workspaceDir: str('JUDGE_WORKSPACE_DIR', ''),
    brokerUrl: str('JUDGE_BROKER_URL', ''),
    brokerBlockMs: int('JUDGE_BROKER_BLOCK_MS', 5_000),
  }),

  logging: Object.freeze({
    level: str('LOG_LEVEL', isTest ? 'silent' : isProduction ? 'info' : 'debug'),
    pretty: bool('LOG_PRETTY', !isProduction),
  }),

  assertSecretsPresent() {
    void this.auth.accessSecret;
    void this.auth.refreshSecret;
  },
});

module.exports = config;
