'use strict';

const DEFAULTS = Object.freeze({
  maxFileSize: 8 * 1024 * 1024,
  maxTotalSize: 24 * 1024 * 1024,
  maxFiles: 12,
  maxFields: 60,
  maxFieldSize: 128 * 1024,
  maxHeaderSize: 8 * 1024,
});

class MultipartError extends Error {
  constructor(message, code = 'MULTIPART_INVALID', status = 400) {
    super(message);
    this.name = 'MultipartError';
    this.code = code;
    this.status = status;
  }
}

function parseBoundary(contentType) {
  if (typeof contentType !== 'string') return null;
  if (!/^multipart\/form-data\b/i.test(contentType.trim())) return null;

  const match = /;\s*boundary\s*=\s*(?:"([^"]+)"|([^;\s]+))/i.exec(contentType);
  const boundary = match && (match[1] || match[2]);
  if (!boundary) return null;
  if (boundary.length < 1 || boundary.length > 70) return null;
  if (!/^[\w'()+,\-./:=?]+$/.test(boundary)) return null;
  return boundary;
}

function parsePartHeaders(raw) {
  const headers = Object.create(null);

  for (const line of raw.split('\r\n')) {
    if (!line) continue;
    const separator = line.indexOf(':');
    if (separator === -1) continue;
    const key = line.slice(0, separator).trim().toLowerCase();
    headers[key] = line.slice(separator + 1).trim();
  }

  const disposition = headers['content-disposition'] || '';
  if (!/^form-data\b/i.test(disposition)) {
    throw new MultipartError('a part is missing its form-data content-disposition');
  }

  const nameMatch = /;\s*name\s*=\s*(?:"((?:[^"\\]|\\.)*)"|([^;]+))/i.exec(disposition);
  const name = nameMatch ? unquote(nameMatch[1] ?? nameMatch[2]) : null;
  if (!name) throw new MultipartError('a part has no field name');

  const extendedMatch = /;\s*filename\*\s*=\s*([^;]+)/i.exec(disposition);
  const filenameMatch = /;\s*filename\s*=\s*(?:"((?:[^"\\]|\\.)*)"|([^;]+))/i.exec(disposition);

  let filename = null;
  if (extendedMatch) {
    filename = decodeExtendedValue(extendedMatch[1].trim());
  } else if (filenameMatch) {
    filename = unquote(filenameMatch[1] ?? filenameMatch[2]);
  }

  return {
    name: name.trim(),
    filename: filename === null ? null : sanitiseFilename(filename),
    contentType: (headers['content-type'] || '').split(';')[0].trim().toLowerCase() || null,
    headers,
  };
}

function unquote(value) {
  return String(value ?? '').replace(/\\(.)/g, '$1').trim();
}

function decodeExtendedValue(value) {
  const match = /^([\w-]+)'([\w-]*)'(.*)$/.exec(value);
  if (!match) return unquote(value);
  const [, charset, , encoded] = match;
  try {
    const bytes = Buffer.from(encoded.replace(/%([0-9a-f]{2})/gi, (_all, hex) => (
      String.fromCharCode(parseInt(hex, 16))
    )), 'binary');
    return bytes.toString(/utf-?8/i.test(charset) ? 'utf8' : 'latin1');
  } catch {
    return unquote(encoded);
  }
}

function sanitiseFilename(raw) {
  let name = String(raw || '')
    .replace(/\\/g, '/')
    .split('/')
    .pop();

  name = [...name].filter((ch) => ch.codePointAt(0) > 0x1f && ch.codePointAt(0) !== 0x7f).join('').trim();
  name = name.replace(/^\.+/, '');
  if (name.length > 180) {
    const dot = name.lastIndexOf('.');
    const extension = dot > 0 && name.length - dot <= 12 ? name.slice(dot) : '';
    name = name.slice(0, 180 - extension.length) + extension;
  }
  return name || 'upload';
}

function parseMultipartBody(body, boundary, limits = {}) {
  const {
    maxFileSize = DEFAULTS.maxFileSize,
    maxFiles = DEFAULTS.maxFiles,
    maxFields = DEFAULTS.maxFields,
    maxFieldSize = DEFAULTS.maxFieldSize,
    maxHeaderSize = DEFAULTS.maxHeaderSize,
  } = limits;

  const delimiter = Buffer.from(`--${boundary}`, 'utf8');
  const fields = Object.create(null);
  const files = [];

  const findDelimiter = (from) => {
    let at = body.indexOf(delimiter, from);
    while (at !== -1) {
      const after = at + delimiter.length;
      const isClose = body[after] === 0x2d && body[after + 1] === 0x2d;
      const isNewline = body[after] === 0x0d || body[after] === 0x0a;
      const isEnd = after >= body.length;
      if (isClose || isNewline || isEnd) return at;
      at = body.indexOf(delimiter, at + delimiter.length);
    }
    return -1;
  };

  let cursor = findDelimiter(0);
  if (cursor === -1) throw new MultipartError('the request body contains no boundary');

  let guard = 0;
  while (cursor !== -1) {
    if (++guard > (maxFiles + maxFields + 8)) {
      throw new MultipartError('the request contains too many parts', 'MULTIPART_TOO_MANY_PARTS', 413);
    }

    let position = cursor + delimiter.length;

    if (body[position] === 0x2d && body[position + 1] === 0x2d) break;
    if (body[position] === 0x0d && body[position + 1] === 0x0a) position += 2;
    else if (body[position] === 0x0a) position += 1;
    else if (position >= body.length) break;

    const headerEnd = body.indexOf('\r\n\r\n', position, 'utf8');
    if (headerEnd === -1) throw new MultipartError('a part has no header block');
    if (headerEnd - position > maxHeaderSize) {
      throw new MultipartError('a part header block is too large', 'MULTIPART_HEADER_TOO_LARGE', 431);
    }

    const descriptor = parsePartHeaders(body.toString('utf8', position, headerEnd));
    const contentStart = headerEnd + 4;

    const nextDelimiter = findDelimiter(contentStart);
    if (nextDelimiter === -1) throw new MultipartError('a part is not terminated');

    let contentEnd = nextDelimiter;
    if (body[contentEnd - 2] === 0x0d && body[contentEnd - 1] === 0x0a) contentEnd -= 2;
    else if (body[contentEnd - 1] === 0x0a) contentEnd -= 1;

    const content = body.subarray(contentStart, contentEnd);

    if (descriptor.filename === null) {
      if (Object.keys(fields).length >= maxFields) {
        throw new MultipartError(`more than ${maxFields} fields`, 'MULTIPART_TOO_MANY_FIELDS', 413);
      }
      if (content.length > maxFieldSize) {
        throw new MultipartError(`field "${descriptor.name}" is larger than ${maxFieldSize} bytes`, 'MULTIPART_FIELD_TOO_LARGE', 413);
      }
      fields[descriptor.name] = content.toString('utf8');
    } else {
      if (files.length >= maxFiles) {
        throw new MultipartError(`more than ${maxFiles} files`, 'MULTIPART_TOO_MANY_FILES', 413);
      }
      if (content.length > maxFileSize) {
        throw new MultipartError(`"${descriptor.filename}" is larger than ${maxFileSize} bytes`, 'MULTIPART_FILE_TOO_LARGE', 413);
      }
      files.push({
        field: descriptor.name,
        filename: descriptor.filename,
        contentType: descriptor.contentType || 'application/octet-stream',
        size: content.length,
        content: Buffer.from(content),
      });
    }

    cursor = nextDelimiter;
  }

  return { fields, files };
}

function multipart(limits = {}) {
  const settings = { ...DEFAULTS, ...limits };

  return function multipartMiddleware(req, res, next) {
    const boundary = parseBoundary(req.headers['content-type']);
    if (!boundary) return next();

    const declared = Number.parseInt(req.headers['content-length'], 10);
    if (Number.isFinite(declared) && declared > settings.maxTotalSize) {
      return next(new MultipartError(
        `the upload is larger than ${settings.maxTotalSize} bytes`,
        'MULTIPART_TOO_LARGE',
        413,
      ));
    }

    const chunks = [];
    let received = 0;
    let settled = false;

    const fail = (error) => {
      if (settled) return;
      settled = true;
      req.removeListener('data', onData);
      req.removeListener('end', onEnd);
      req.removeListener('error', fail);
      req.pause();
      next(error);
    };

    function onData(chunk) {
      if (settled) return;
      received += chunk.length;
      if (received > settings.maxTotalSize) {
        fail(new MultipartError(
          `the upload is larger than ${settings.maxTotalSize} bytes`,
          'MULTIPART_TOO_LARGE',
          413,
        ));
        return;
      }
      chunks.push(chunk);
    }

    function onEnd() {
      if (settled) return;
      settled = true;
      try {
        const { fields, files } = parseMultipartBody(Buffer.concat(chunks), boundary, settings);
        req.files = files;
        req.body = { ...(req.body || {}), ...fields };
        next();
      } catch (error) {
        next(error);
      }
    }

    req.on('data', onData);
    req.on('end', onEnd);
    req.on('error', fail);
    return undefined;
  };
}

module.exports = {
  multipart,
  parseMultipartBody,
  parseBoundary,
  sanitiseFilename,
  MultipartError,
  MULTIPART_DEFAULTS: DEFAULTS,
};
