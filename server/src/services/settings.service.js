'use strict';

const Setting = require('../models/Setting');
const logger = require('../utils/logger');

const CACHE_TTL_MS = 30_000;

let cache = null;
let cachedAt = 0;
let loading = null;

function defaults() {
  return new Setting({ key: 'singleton' }).toJSON();
}

async function getSettings({ force = false } = {}) {
  if (!force && cache && Date.now() - cachedAt < CACHE_TTL_MS) return cache;
  if (loading) return loading;

  loading = (async () => {
    try {
      const document = await Setting.findOne({ key: 'singleton' });
      cache = document ? document.toJSON() : defaults();
      cachedAt = Date.now();
      return cache;
    } catch (error) {
      logger.error('Could not read settings; using defaults', { error: error.message });
      cache = defaults();
      cachedAt = Date.now();
      return cache;
    } finally {
      loading = null;
    }
  })();

  return loading;
}

async function getDocument() {
  let document = await Setting.findOne({ key: 'singleton' });
  if (!document) document = await Setting.create({ key: 'singleton' });
  return document;
}

async function updateSettings(patch, actor = null) {
  const document = await getDocument();

  for (const section of ['branding', 'auth', 'grading', 'judging', 'features']) {
    if (!patch?.[section] || typeof patch[section] !== 'object') continue;
    for (const [key, value] of Object.entries(patch[section])) {
      if (value === undefined) continue;
      document[section][key] = value;
    }
  }

  if (actor) document.updatedBy = actor._id || actor;
  await document.save();

  invalidate();
  return document.toJSON();
}

function invalidate() {
  cache = null;
  cachedAt = 0;
}

module.exports = { getSettings, updateSettings, getDocument, invalidate, defaults, CACHE_TTL_MS };
