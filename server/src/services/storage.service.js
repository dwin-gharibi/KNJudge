'use strict';

const crypto = require('node:crypto');
const mongoose = require('mongoose');
const Asset = require('../models/Asset');
const ApiError = require('../utils/ApiError');
const logger = require('../utils/logger');
const { readZip, looksLikeZip, ZipError } = require('../lib/archive/zip');

const BUCKET_NAME = 'assets';

const SIGNATURES = [
  { type: 'application/zip', test: (b) => looksLikeZip(b) },
  { type: 'image/png', test: (b) => b.length > 8 && b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) },
  { type: 'image/jpeg', test: (b) => b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff },
  { type: 'image/gif', test: (b) => b.length > 6 && b.subarray(0, 3).toString('ascii') === 'GIF' },
  { type: 'image/webp', test: (b) => b.length > 12 && b.subarray(0, 4).toString('ascii') === 'RIFF' && b.subarray(8, 12).toString('ascii') === 'WEBP' },
  { type: 'application/pdf', test: (b) => b.length > 4 && b.subarray(0, 4).toString('ascii') === '%PDF' },
];

const PURPOSE_RULES = Object.freeze({
  'exercise-starter': { types: ['application/zip'], maxSize: 8 * 1024 * 1024, archive: true },
  'exercise-attachment': { types: ['application/zip', 'application/pdf', 'image/png', 'image/jpeg', 'image/gif', 'image/webp', 'text/plain', 'text/markdown'], maxSize: 8 * 1024 * 1024 },
  'exercise-solution': { types: ['application/zip'], maxSize: 8 * 1024 * 1024, archive: true },
  'submission-archive': { types: ['application/zip'], maxSize: 8 * 1024 * 1024, archive: true },
  'judge-bundle': { types: ['application/zip'], maxSize: 8 * 1024 * 1024, archive: true },
  avatar: { types: ['image/png', 'image/jpeg', 'image/webp'], maxSize: 1024 * 1024 },
  import: { types: ['text/csv', 'text/plain'], maxSize: 2 * 1024 * 1024 },
  other: { types: null, maxSize: 4 * 1024 * 1024 },
});

let bucket = null;

function getBucket() {
  const { db } = mongoose.connection;
  if (!db) throw ApiError.internal('The database connection is not ready.');
  if (!bucket || bucket.s?.db !== db) {
    bucket = new mongoose.mongo.GridFSBucket(db, { bucketName: BUCKET_NAME });
  }
  return bucket;
}

function resetBucket() {
  bucket = null;
}

function sha256(buffer) {
  return crypto.createHash('sha256').update(buffer).digest('hex');
}

function detectContentType(buffer, claimed) {
  for (const signature of SIGNATURES) {
    if (signature.test(buffer)) return signature.type;
  }
  if (/^text\/(plain|csv|markdown)$/.test(claimed || '')) return claimed;
  return 'application/octet-stream';
}

async function store({ content, filename, contentType, purpose, uploadedBy, exercise = null, submission = null }) {
  if (!Buffer.isBuffer(content) || content.length === 0) {
    throw ApiError.validation([{ field: 'file', message: 'The uploaded file is empty.' }]);
  }

  const rules = PURPOSE_RULES[purpose] || PURPOSE_RULES.other;

  if (content.length > rules.maxSize) {
    throw ApiError.validation([{
      field: 'file',
      message: `This file is ${Math.ceil(content.length / 1024)} kB; the limit for ${purpose} is ${Math.floor(rules.maxSize / 1024)} kB.`,
    }]);
  }

  const detected = detectContentType(content, contentType);
  if (rules.types && !rules.types.includes(detected)) {
    throw ApiError.validation([{
      field: 'file',
      message: `A ${purpose} must be one of: ${rules.types.join(', ')}. This file is actually ${detected}.`,
    }]);
  }

  const archive = { isArchive: false, entryCount: 0, totalSize: 0, entries: [] };
  if (rules.archive || detected === 'application/zip') {
    try {
      const { entries, totalSize } = readZip(content);
      archive.isArchive = true;
      archive.entryCount = entries.length;
      archive.totalSize = totalSize;
      archive.entries = entries
        .slice(0, 200)
        .map((entry) => ({ name: entry.name, size: entry.size }));
    } catch (error) {
      if (error instanceof ZipError) {
        throw ApiError.validation([{ field: 'file', message: `This archive was rejected: ${error.message}` }]);
      }
      throw error;
    }
  }

  const checksum = sha256(content);
  const uploaderId = uploadedBy?._id || uploadedBy;

  const existing = await Asset.findOne({ checksum, purpose, uploadedBy: uploaderId });
  if (existing) return existing;

  const fileId = await new Promise((resolve, reject) => {
    const upload = getBucket().openUploadStream(filename, {
      contentType: detected,
      metadata: { purpose, uploadedBy: String(uploaderId), checksum },
    });
    upload.on('error', reject);
    upload.on('finish', () => resolve(upload.id));
    upload.end(content);
  });

  return Asset.create({
    file: fileId,
    purpose,
    filename,
    contentType: detected,
    size: content.length,
    checksum,
    archive,
    uploadedBy: uploaderId,
    exercise,
    submission,
    attached: Boolean(exercise || submission),
  });
}

async function read(asset) {
  const document = typeof asset === 'object' && asset.file ? asset : await Asset.findById(asset);
  if (!document) throw ApiError.notFound('That file does not exist.', { code: 'ASSET_NOT_FOUND' });

  const chunks = [];
  await new Promise((resolve, reject) => {
    getBucket().openDownloadStream(document.file)
      .on('data', (chunk) => chunks.push(chunk))
      .on('error', reject)
      .on('end', resolve);
  });

  const content = Buffer.concat(chunks);
  if (sha256(content) !== document.checksum) {
    logger.error('Asset checksum mismatch', { asset: String(document._id) });
    throw ApiError.internal('This file failed its integrity check.');
  }
  return content;
}

function stream(asset) {
  return getBucket().openDownloadStream(asset.file);
}

async function attach(assetIds, { exercise = null, submission = null } = {}) {
  const ids = (Array.isArray(assetIds) ? assetIds : [assetIds])
    .filter(Boolean)
    .map((id) => new mongoose.Types.ObjectId(String(id._id || id)));
  if (ids.length === 0) return 0;

  const result = await Asset.updateMany(
    { _id: mongoose.trusted({ $in: ids }) },
    { $set: { attached: true, ...(exercise ? { exercise } : {}), ...(submission ? { submission } : {}) } },
  );
  return result.modifiedCount || 0;
}

async function remove(asset) {
  const document = typeof asset === 'object' && asset.file ? asset : await Asset.findById(asset);
  if (!document) return false;
  try {
    await getBucket().delete(document.file);
  } catch (error) {
    logger.warn('GridFS delete failed', { asset: String(document._id), error: error.message });
  }
  await Asset.deleteOne({ _id: document._id });
  return true;
}

async function removeFor({ exercise = null, submission = null }) {
  const filter = exercise ? { exercise } : submission ? { submission } : null;
  if (!filter) return 0;
  const assets = await Asset.find(filter);
  for (const asset of assets) await remove(asset);
  return assets.length;
}

async function sweepOrphans({ olderThanMs = 24 * 60 * 60 * 1000 } = {}) {
  const cutoff = new Date(Date.now() - olderThanMs);
  const orphans = await Asset.find({ attached: false, createdAt: mongoose.trusted({ $lt: cutoff }) }).limit(500);
  for (const orphan of orphans) await remove(orphan);
  if (orphans.length > 0) logger.info('Swept orphaned uploads', { count: orphans.length });
  return orphans.length;
}

module.exports = {
  store,
  read,
  stream,
  attach,
  remove,
  removeFor,
  sweepOrphans,
  detectContentType,
  resetBucket,
  PURPOSE_RULES,
  BUCKET_NAME,
};
