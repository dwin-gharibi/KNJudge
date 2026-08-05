'use strict';

const mongoose = require('mongoose');
const Asset = require('../models/Asset');
const Exercise = require('../models/Exercise');
const Submission = require('../models/Submission');
const storage = require('../services/storage.service');
const audit = require('../services/audit.service');
const asyncHandler = require('../utils/asyncHandler');
const ApiError = require('../utils/ApiError');
const { ok, created } = require('../utils/http');
const { AUDIT_ACTIONS, isStaff } = require('../config/constants');
const { readZip } = require('../lib/archive/zip');

const UPLOAD_POLICY = Object.freeze({
  'exercise-starter': 'staff',
  'exercise-attachment': 'staff',
  'exercise-solution': 'staff',
  'judge-bundle': 'staff',
  'submission-archive': 'any',
  avatar: 'any',
  import: 'admin',
});

async function canRead(user, asset) {
  if (!user) return false;
  if (user.role === 'admin') return true;

  switch (asset.purpose) {
    case 'exercise-starter':
    case 'exercise-attachment': {
      if (isStaff(user.role)) return true;
      if (!asset.exercise) return false;
      const exercise = await Exercise.findById(asset.exercise).select('published').lean();
      return Boolean(exercise?.published);
    }

    case 'exercise-solution':
    case 'judge-bundle':
      return isStaff(user.role);

    case 'submission-archive': {
      if (isStaff(user.role)) return true;
      if (String(asset.uploadedBy) === String(user._id)) return true;
      if (!asset.submission) return false;
      const submission = await Submission.findById(asset.submission).select('student').lean();
      return Boolean(submission && String(submission.student) === String(user._id));
    }

    case 'avatar':
      return true;

    default:
      return String(asset.uploadedBy) === String(user._id);
  }
}

const upload = asyncHandler(async (req, res) => {
  const files = req.files || [];
  if (files.length === 0) {
    throw ApiError.validation([{ field: 'file', message: 'No file was uploaded.' }]);
  }
  if (files.length > 1) {
    throw ApiError.validation([{ field: 'file', message: 'Upload one file at a time.' }]);
  }

  const purpose = String(req.body.purpose || 'other');
  const policy = UPLOAD_POLICY[purpose];
  if (!policy) {
    throw ApiError.validation([{
      field: 'purpose',
      message: `"${purpose}" is not an upload purpose. Expected one of: ${Object.keys(UPLOAD_POLICY).join(', ')}.`,
    }]);
  }
  if (policy === 'staff' && !isStaff(req.user.role)) {
    throw ApiError.forbidden('Only teaching staff may upload this kind of file.');
  }
  if (policy === 'admin' && req.user.role !== 'admin') {
    throw ApiError.forbidden('Only an administrator may upload this kind of file.');
  }

  const [file] = files;
  const asset = await storage.store({
    content: file.content,
    filename: file.filename,
    contentType: file.contentType,
    purpose,
    uploadedBy: req.user,
  });

  audit.record({
    req,
    action: AUDIT_ACTIONS.ASSET_UPLOADED,
    entityType: 'asset',
    entityId: asset._id,
    meta: { purpose, filename: asset.filename, size: asset.size },
  });

  return created(res, asset.toJSON());
});

const getOne = asyncHandler(async (req, res) => {
  const asset = await findAsset(req.params.id);
  if (!(await canRead(req.user, asset))) {
    throw ApiError.notFound('That file does not exist.', { code: 'ASSET_NOT_FOUND' });
  }
  return ok(res, asset.toJSON());
});

const download = asyncHandler(async (req, res) => {
  const asset = await findAsset(req.params.id);
  if (!(await canRead(req.user, asset))) {
    throw ApiError.notFound('That file does not exist.', { code: 'ASSET_NOT_FOUND' });
  }

  res.setHeader('Content-Type', asset.contentType);
  res.setHeader('Content-Length', String(asset.size));
  res.setHeader('Content-Disposition', contentDisposition(asset.filename));
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
  res.setHeader('Cache-Control', 'private, max-age=300');
  res.setHeader('ETag', `"${asset.checksum}"`);

  if (req.headers['if-none-match'] === `"${asset.checksum}"`) {
    return res.status(304).end();
  }

  const source = storage.stream(asset);
  source.on('error', () => {
    if (!res.headersSent) res.status(500);
    res.end();
  });
  return source.pipe(res);
});

const listEntries = asyncHandler(async (req, res) => {
  const asset = await findAsset(req.params.id);
  if (!(await canRead(req.user, asset))) {
    throw ApiError.notFound('That file does not exist.', { code: 'ASSET_NOT_FOUND' });
  }
  if (!asset.archive?.isArchive) {
    throw ApiError.badRequest('That file is not an archive.', { code: 'NOT_AN_ARCHIVE' });
  }
  return ok(res, {
    entryCount: asset.archive.entryCount,
    totalSize: asset.archive.totalSize,
    entries: asset.archive.entries,
  });
});

const readEntry = asyncHandler(async (req, res) => {
  const asset = await findAsset(req.params.id);
  if (!(await canRead(req.user, asset))) {
    throw ApiError.notFound('That file does not exist.', { code: 'ASSET_NOT_FOUND' });
  }
  if (!asset.archive?.isArchive) {
    throw ApiError.badRequest('That file is not an archive.', { code: 'NOT_AN_ARCHIVE' });
  }

  const wanted = String(req.params[0] || '');
  const content = await storage.read(asset);
  const { entries } = readZip(content);
  const entry = entries.find((candidate) => candidate.name === wanted);
  if (!entry) throw ApiError.notFound(`"${wanted}" is not in this archive.`, { code: 'ENTRY_NOT_FOUND' });

  const isText = !entry.content.subarray(0, Math.min(1024, entry.content.length)).includes(0);
  return ok(res, {
    name: entry.name,
    size: entry.size,
    binary: !isText,
    content: isText ? entry.content.toString('utf8') : null,
  });
});

const remove = asyncHandler(async (req, res) => {
  const asset = await findAsset(req.params.id);
  const isOwner = String(asset.uploadedBy) === String(req.user._id);
  if (!isOwner && req.user.role !== 'admin') {
    throw ApiError.forbidden('You may only delete files you uploaded.');
  }
  if (asset.attached && req.user.role !== 'admin') {
    throw ApiError.badRequest(
      'This file is in use. Detach it from the exercise or submission first.',
      { code: 'ASSET_IN_USE' },
    );
  }

  await storage.remove(asset);
  audit.record({
    req,
    action: AUDIT_ACTIONS.ASSET_DELETED,
    entityType: 'asset',
    entityId: asset._id,
    meta: { filename: asset.filename, purpose: asset.purpose },
  });
  return res.status(204).end();
});

async function findAsset(id) {
  if (!mongoose.Types.ObjectId.isValid(String(id))) {
    throw ApiError.notFound('That file does not exist.', { code: 'ASSET_NOT_FOUND' });
  }
  const asset = await Asset.findById(id);
  if (!asset) throw ApiError.notFound('That file does not exist.', { code: 'ASSET_NOT_FOUND' });
  return asset;
}

function contentDisposition(filename) {
  const ascii = filename.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_');
  const encoded = encodeURIComponent(filename);
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encoded}`;
}

module.exports = { upload, getOne, download, listEntries, readEntry, remove, canRead };
