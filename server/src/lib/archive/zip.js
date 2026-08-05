'use strict';

const zlib = require('node:zlib');
const SIG_LOCAL = 0x04034b50;
const SIG_CENTRAL = 0x02014b50;
const SIG_EOCD = 0x06054b50;
const SIG_EOCD64 = 0x06064b50;
const SIG_EOCD64_LOCATOR = 0x07064b50;

const METHOD_STORE = 0;
const METHOD_DEFLATE = 8;

const EOCD_MIN_SIZE = 22;
const MAX_COMMENT = 0xffff;

const DEFAULTS = Object.freeze({
  maxEntries: 4000,
  maxEntrySize: 16 * 1024 * 1024,
  maxTotalSize: 64 * 1024 * 1024,
  maxNameLength: 240,
});

class ZipError extends Error {
  constructor(message, code = 'ZIP_INVALID') {
    super(message);
    this.name = 'ZipError';
    this.code = code;
  }
}

const CRC_TABLE = (() => {
  const table = new Int32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c;
  }
  return table;
})();

function crc32(buffer) {
  let c = 0xffffffff;
  for (let i = 0; i < buffer.length; i += 1) {
    c = CRC_TABLE[(c ^ buffer[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function safeEntryName(raw, { maxNameLength = DEFAULTS.maxNameLength } = {}) {
  let name = String(raw || '').replace(/\\/g, '/');

  if (!name) throw new ZipError('an entry has an empty name', 'ZIP_BAD_NAME');
  if (name.length > maxNameLength) {
    throw new ZipError(`entry name is longer than ${maxNameLength} characters`, 'ZIP_BAD_NAME');
  }
  if (/[\u0000-\u001f]/.test(name)) {
    throw new ZipError(`entry name contains control characters: ${JSON.stringify(name)}`, 'ZIP_BAD_NAME');
  }
  if (name.startsWith('/')) {
    throw new ZipError(`absolute entry path is not allowed: ${name}`, 'ZIP_TRAVERSAL');
  }
  if (/^[a-zA-Z]:/.test(name)) {
    throw new ZipError(`drive-letter entry path is not allowed: ${name}`, 'ZIP_TRAVERSAL');
  }

  const segments = [];
  for (const segment of name.split('/')) {
    if (segment === '' || segment === '.') continue;
    if (segment === '..') {
      throw new ZipError(`entry path escapes the archive root: ${name}`, 'ZIP_TRAVERSAL');
    }
    segments.push(segment);
  }

  name = segments.join('/');
  if (!name) throw new ZipError('an entry resolves to an empty path', 'ZIP_BAD_NAME');
  return name;
}

function isSymlink(externalAttributes, versionMadeBy) {
  if ((versionMadeBy >> 8) !== 3) return false;
  const mode = (externalAttributes >>> 16) & 0xffff;
  return (mode & 0xf000) === 0xa000;
}

function findEndOfCentralDirectory(buffer) {
  const minimum = Math.max(0, buffer.length - EOCD_MIN_SIZE - MAX_COMMENT);
  for (let offset = buffer.length - EOCD_MIN_SIZE; offset >= minimum; offset -= 1) {
    if (buffer.readUInt32LE(offset) === SIG_EOCD) return offset;
  }
  throw new ZipError('not a ZIP archive (no end-of-central-directory record)', 'ZIP_NOT_ARCHIVE');
}

function readZip64(buffer, eocdOffset, classic) {
  const locatorOffset = eocdOffset - 20;
  if (locatorOffset < 0 || buffer.readUInt32LE(locatorOffset) !== SIG_EOCD64_LOCATOR) return classic;

  const recordOffset = Number(buffer.readBigUInt64LE(locatorOffset + 8));
  if (!Number.isSafeInteger(recordOffset) || recordOffset < 0 || recordOffset + 56 > buffer.length) {
    throw new ZipError('ZIP64 locator points outside the archive');
  }
  if (buffer.readUInt32LE(recordOffset) !== SIG_EOCD64) {
    throw new ZipError('ZIP64 end-of-central-directory record is missing');
  }

  return {
    entryCount: Number(buffer.readBigUInt64LE(recordOffset + 32)),
    directorySize: Number(buffer.readBigUInt64LE(recordOffset + 40)),
    directoryOffset: Number(buffer.readBigUInt64LE(recordOffset + 48)),
  };
}

function readZip64Extra(extra, needs) {
  const result = {};
  let offset = 0;
  while (offset + 4 <= extra.length) {
    const id = extra.readUInt16LE(offset);
    const size = extra.readUInt16LE(offset + 2);
    const body = extra.subarray(offset + 4, offset + 4 + size);
    offset += 4 + size;

    if (id !== 0x0001) continue;
    let cursor = 0;
    if (needs.uncompressedSize && cursor + 8 <= body.length) {
      result.uncompressedSize = Number(body.readBigUInt64LE(cursor)); cursor += 8;
    }
    if (needs.compressedSize && cursor + 8 <= body.length) {
      result.compressedSize = Number(body.readBigUInt64LE(cursor)); cursor += 8;
    }
    if (needs.localOffset && cursor + 8 <= body.length) {
      result.localOffset = Number(body.readBigUInt64LE(cursor)); cursor += 8;
    }
    break;
  }
  return result;
}

function readZip(buffer, limits = {}) {
  const {
    maxEntries = DEFAULTS.maxEntries,
    maxEntrySize = DEFAULTS.maxEntrySize,
    maxTotalSize = DEFAULTS.maxTotalSize,
    maxNameLength = DEFAULTS.maxNameLength,
  } = limits;

  if (!Buffer.isBuffer(buffer)) throw new ZipError('expected a Buffer', 'ZIP_NOT_ARCHIVE');
  if (buffer.length < EOCD_MIN_SIZE) throw new ZipError('file is too small to be a ZIP archive', 'ZIP_NOT_ARCHIVE');

  const eocdOffset = findEndOfCentralDirectory(buffer);
  let directory = {
    entryCount: buffer.readUInt16LE(eocdOffset + 10),
    directorySize: buffer.readUInt32LE(eocdOffset + 12),
    directoryOffset: buffer.readUInt32LE(eocdOffset + 16),
  };

  if (directory.entryCount === 0xffff || directory.directoryOffset === 0xffffffff) {
    directory = readZip64(buffer, eocdOffset, directory);
  }

  if (directory.entryCount > maxEntries) {
    throw new ZipError(`archive declares ${directory.entryCount} entries, the limit is ${maxEntries}`, 'ZIP_TOO_MANY_ENTRIES');
  }
  if (directory.directoryOffset + directory.directorySize > buffer.length) {
    throw new ZipError('central directory extends past the end of the archive');
  }

  const entries = [];
  const seen = new Set();
  let totalSize = 0;
  let cursor = directory.directoryOffset;

  for (let index = 0; index < directory.entryCount; index += 1) {
    if (cursor + 46 > buffer.length) throw new ZipError('central directory is truncated');
    if (buffer.readUInt32LE(cursor) !== SIG_CENTRAL) {
      throw new ZipError(`central directory entry ${index} has a bad signature`);
    }

    const versionMadeBy = buffer.readUInt16LE(cursor + 4);
    const flags = buffer.readUInt16LE(cursor + 8);
    const method = buffer.readUInt16LE(cursor + 10);
    const declaredCrc = buffer.readUInt32LE(cursor + 16);
    let compressedSize = buffer.readUInt32LE(cursor + 20);
    let uncompressedSize = buffer.readUInt32LE(cursor + 24);
    const nameLength = buffer.readUInt16LE(cursor + 28);
    const extraLength = buffer.readUInt16LE(cursor + 30);
    const commentLength = buffer.readUInt16LE(cursor + 32);
    const externalAttributes = buffer.readUInt32LE(cursor + 38);
    let localOffset = buffer.readUInt32LE(cursor + 42);

    const rawName = buffer.subarray(cursor + 46, cursor + 46 + nameLength);
    const extra = buffer.subarray(cursor + 46 + nameLength, cursor + 46 + nameLength + extraLength);
    cursor += 46 + nameLength + extraLength + commentLength;

    const name = rawName.toString('utf8');

    const zip64 = readZip64Extra(extra, {
      uncompressedSize: uncompressedSize === 0xffffffff,
      compressedSize: compressedSize === 0xffffffff,
      localOffset: localOffset === 0xffffffff,
    });
    if (zip64.uncompressedSize !== undefined) uncompressedSize = zip64.uncompressedSize;
    if (zip64.compressedSize !== undefined) compressedSize = zip64.compressedSize;
    if (zip64.localOffset !== undefined) localOffset = zip64.localOffset;

    const isDirectory = name.endsWith('/') || name.endsWith('\\');
    if (isDirectory) continue;

    if (isSymlink(externalAttributes, versionMadeBy)) {
      throw new ZipError(`archive contains a symbolic link (${name}), which is not allowed`, 'ZIP_SYMLINK');
    }
    if (flags & 0x0001) {
      throw new ZipError('encrypted archives are not supported', 'ZIP_ENCRYPTED');
    }

    const safeName = safeEntryName(name, { maxNameLength });
    if (seen.has(safeName)) {
      throw new ZipError(`archive contains ${safeName} twice`, 'ZIP_DUPLICATE');
    }
    seen.add(safeName);

    if (uncompressedSize > maxEntrySize) {
      throw new ZipError(`${safeName} declares ${uncompressedSize} bytes, the per-file limit is ${maxEntrySize}`, 'ZIP_TOO_LARGE');
    }
    totalSize += uncompressedSize;
    if (totalSize > maxTotalSize) {
      throw new ZipError(`archive expands to more than ${maxTotalSize} bytes`, 'ZIP_TOO_LARGE');
    }

    if (localOffset + 30 > buffer.length) throw new ZipError(`${safeName} points outside the archive`);
    if (buffer.readUInt32LE(localOffset) !== SIG_LOCAL) {
      throw new ZipError(`${safeName} has a bad local header signature`);
    }
    const localNameLength = buffer.readUInt16LE(localOffset + 26);
    const localExtraLength = buffer.readUInt16LE(localOffset + 28);
    const dataStart = localOffset + 30 + localNameLength + localExtraLength;
    const dataEnd = dataStart + compressedSize;
    if (dataEnd > buffer.length) throw new ZipError(`${safeName} data extends past the end of the archive`);

    const raw = buffer.subarray(dataStart, dataEnd);
    let content;
    if (method === METHOD_STORE) {
      content = Buffer.from(raw);
    } else if (method === METHOD_DEFLATE) {
      try {
        content = zlib.inflateRawSync(raw, { maxOutputLength: maxEntrySize });
      } catch (error) {
        if (/maxOutputLength|buffer/i.test(error.message)) {
          throw new ZipError(`${safeName} inflates beyond the ${maxEntrySize} byte limit`, 'ZIP_TOO_LARGE');
        }
        throw new ZipError(`${safeName} could not be decompressed: ${error.message}`, 'ZIP_CORRUPT');
      }
    } else {
      throw new ZipError(`${safeName} uses unsupported compression method ${method}`, 'ZIP_UNSUPPORTED');
    }

    if (uncompressedSize !== 0 && content.length !== uncompressedSize) {
      throw new ZipError(`${safeName} declared ${uncompressedSize} bytes but inflated to ${content.length}`, 'ZIP_CORRUPT');
    }
    if (declaredCrc !== 0 && crc32(content) !== declaredCrc) {
      throw new ZipError(`${safeName} failed its CRC check`, 'ZIP_CORRUPT');
    }

    entries.push({ name: safeName, content, size: content.length, directory: false });
  }

  return { entries, totalSize };
}

function readZipAsFiles(buffer, limits = {}) {
  const files = Object.create(null);
  for (const entry of readZip(buffer, limits).entries) {
    files[entry.name] = entry.content;
  }
  return files;
}

function dosDateTime(date) {
  const year = Math.max(1980, date.getUTCFullYear());
  return {
    time: (date.getUTCHours() << 11) | (date.getUTCMinutes() << 5) | (date.getUTCSeconds() >> 1),
    date: ((year - 1980) << 9) | ((date.getUTCMonth() + 1) << 5) | date.getUTCDate(),
  };
}

function createZip(input, options = {}) {
  const list = Array.isArray(input)
    ? input
    : Object.entries(input).map(([name, content]) => ({ name, content }));

  const mtime = options.mtime || new Date(Date.UTC(1980, 0, 1, 0, 0, 0));
  const level = options.level ?? zlib.constants.Z_DEFAULT_COMPRESSION;
  const { time, date } = dosDateTime(mtime);

  const locals = [];
  const centrals = [];
  let offset = 0;

  for (const item of list) {
    const name = safeEntryName(item.name);
    const nameBuffer = Buffer.from(name, 'utf8');
    const content = Buffer.isBuffer(item.content)
      ? item.content
      : Buffer.from(String(item.content ?? ''), 'utf8');

    const deflated = content.length > 0 ? zlib.deflateRawSync(content, { level }) : Buffer.alloc(0);
    const useDeflate = deflated.length > 0 && deflated.length < content.length;
    const payload = useDeflate ? deflated : content;
    const method = useDeflate ? METHOD_DEFLATE : METHOD_STORE;
    const crc = crc32(content);

    const local = Buffer.alloc(30);
    local.writeUInt32LE(SIG_LOCAL, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6);
    local.writeUInt16LE(method, 8);
    local.writeUInt16LE(time, 10);
    local.writeUInt16LE(date, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(payload.length, 18);
    local.writeUInt32LE(content.length, 22);
    local.writeUInt16LE(nameBuffer.length, 26);
    local.writeUInt16LE(0, 28);
    locals.push(local, nameBuffer, payload);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(SIG_CENTRAL, 0);
    central.writeUInt16LE(0x031e, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x0800, 8);
    central.writeUInt16LE(method, 10);
    central.writeUInt16LE(time, 12);
    central.writeUInt16LE(date, 14);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(payload.length, 20);
    central.writeUInt32LE(content.length, 24);
    central.writeUInt16LE(nameBuffer.length, 28);
    central.writeUInt16LE(0, 30);
    central.writeUInt16LE(0, 32);
    central.writeUInt16LE(0, 34);
    central.writeUInt16LE(0, 36);
    central.writeUInt32LE((0o100644 << 16) >>> 0, 38);
    central.writeUInt32LE(offset, 42);
    centrals.push(central, nameBuffer);

    offset += local.length + nameBuffer.length + payload.length;
  }

  const centralBuffer = Buffer.concat(centrals);
  const eocd = Buffer.alloc(EOCD_MIN_SIZE);
  eocd.writeUInt32LE(SIG_EOCD, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(list.length, 8);
  eocd.writeUInt16LE(list.length, 10);
  eocd.writeUInt32LE(centralBuffer.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...locals, centralBuffer, eocd]);
}

function looksLikeZip(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 4) return false;
  const signature = buffer.readUInt32LE(0);
  return signature === SIG_LOCAL || signature === SIG_CENTRAL || signature === SIG_EOCD;
}

module.exports = {
  readZip,
  readZipAsFiles,
  createZip,
  looksLikeZip,
  safeEntryName,
  crc32,
  ZipError,
  ZIP_DEFAULTS: DEFAULTS,
};
