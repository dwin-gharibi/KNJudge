'use strict';

const config = require('../config/env');
const ApiError = require('../utils/ApiError');

class MemoryStore {
  constructor(sweepIntervalMs = 60_000) {
    this.buckets = new Map();
    this.timer = setInterval(() => this.sweep(), sweepIntervalMs);
    if (typeof this.timer.unref === 'function') this.timer.unref();
  }

  hit(key, windowMs) {
    const now = Date.now();
    const existing = this.buckets.get(key);
    if (!existing || existing.resetAt <= now) {
      const fresh = { count: 1, resetAt: now + windowMs };
      this.buckets.set(key, fresh);
      return fresh;
    }
    existing.count += 1;
    return existing;
  }

  release(key) {
    const existing = this.buckets.get(key);
    if (existing && existing.count > 0) existing.count -= 1;
  }

  sweep() {
    const now = Date.now();
    for (const [key, bucket] of this.buckets) {
      if (bucket.resetAt <= now) this.buckets.delete(key);
    }
  }

  reset() {
    this.buckets.clear();
  }

  stop() {
    clearInterval(this.timer);
  }
}

const defaultStore = new MemoryStore();

function clientKey(req) {
  if (req.user?.id) return `u:${req.user.id}`;
  return `ip:${req.ip || req.socket?.remoteAddress || 'unknown'}`;
}

function rateLimit(options) {
  const {
    windowMs = config.security.rateLimit.windowMs,
    max = config.security.rateLimit.max,
    name = 'requests',
    keyGenerator = clientKey,
    skip,
    skipSuccessful = false,
    store = defaultStore,
  } = options || {};

  return function rateLimitMiddleware(req, res, next) {
    if (!config.security.rateLimit.enabled) return next();
    if (typeof skip === 'function' && skip(req)) return next();

    const key = `${name}:${keyGenerator(req)}`;
    const bucket = store.hit(key, windowMs);
    const remaining = Math.max(0, max - bucket.count);
    const resetSeconds = Math.ceil((bucket.resetAt - Date.now()) / 1000);

    res.setHeader('RateLimit-Limit', String(max));
    res.setHeader('RateLimit-Remaining', String(remaining));
    res.setHeader('RateLimit-Reset', String(Math.max(0, resetSeconds)));

    if (bucket.count > max) {
      res.setHeader('Retry-After', String(Math.max(1, resetSeconds)));
      return next(ApiError.tooManyRequests(
        `Too many ${name}. Try again in ${Math.max(1, resetSeconds)} second(s).`,
        { code: 'RATE_LIMITED', details: { retryAfterSeconds: Math.max(1, resetSeconds) } },
      ));
    }

    if (skipSuccessful) {
      res.on('finish', () => {
        if (res.statusCode < 400) store.release(key);
      });
    }
    return next();
  };
}

const generalLimiter = rateLimit({
  name: 'requests',
  windowMs: config.security.rateLimit.windowMs,
  max: config.security.rateLimit.max,
});

const authLimiter = rateLimit({
  name: 'authentication attempts',
  windowMs: config.security.rateLimit.authWindowMs,
  max: config.security.rateLimit.authMax,
  skipSuccessful: true,
});

const submitLimiter = rateLimit({
  name: 'submissions',
  windowMs: config.security.rateLimit.submitWindowMs,
  max: config.security.rateLimit.submitMax,
});

const uploadLimiter = rateLimit({
  name: 'uploads',
  windowMs: config.security.rateLimit.uploadWindowMs,
  max: config.security.rateLimit.uploadMax,
});

module.exports = {
  rateLimit,
  generalLimiter,
  authLimiter,
  submitLimiter,
  uploadLimiter,
  MemoryStore,
  defaultStore,
  clientKey,
};
