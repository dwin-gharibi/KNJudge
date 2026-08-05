'use strict';

const zlib = require('node:zlib');
const MIN_BYTES = 1024;
const INCOMPRESSIBLE = /^(image\/(png|jpe?g|gif|webp|avif)|video\/|audio\/|application\/(zip|gzip|x-gzip|octet-stream))/i;
const COMPRESSIBLE = /^(text\/|application\/(json|javascript|xml|manifest\+json)|image\/svg\+xml)/i;

function negotiate(header) {
  const accepted = String(header || '').toLowerCase();
  if (!accepted) return null;

  for (const [token, encoding] of [['br', 'br'], ['gzip', 'gzip']]) {
    const match = new RegExp(`(?:^|,)\\s*${token}\\s*(?:;\\s*q=([0-9.]+))?`).exec(accepted);
    if (match && Number(match[1] ?? 1) > 0) return encoding;
  }
  return null;
}

function createStream(encoding) {
  return encoding === 'br'
    ? zlib.createBrotliCompress({
      params: {
        [zlib.constants.BROTLI_PARAM_QUALITY]: 5,
      },
    })
    : zlib.createGzip({ level: 6 });
}

module.exports = function compress(req, res, next) {
  const encoding = req.method === 'HEAD' ? null : negotiate(req.headers['accept-encoding']);
  if (!encoding) return next();

  const originalWrite = res.write.bind(res);
  const originalEnd = res.end.bind(res);
  const originalWriteHead = res.writeHead.bind(res);

  let stream = null;
  let decided = false;

  function decide() {
    if (decided) return;
    decided = true;

    const type = String(res.getHeader('Content-Type') || '');
    const length = Number(res.getHeader('Content-Length') || 0);

    if (res.getHeader('Content-Encoding')) return;
    if (res.statusCode === 204 || res.statusCode === 304) return;
    if (INCOMPRESSIBLE.test(type) || !COMPRESSIBLE.test(type)) return;
    if (length && length < MIN_BYTES) return;

    res.setHeader('Content-Encoding', encoding);
    res.removeHeader('Content-Length');
    res.setHeader('Vary', res.getHeader('Vary') ? `${res.getHeader('Vary')}, Accept-Encoding` : 'Accept-Encoding');

    stream = createStream(encoding);
    stream.on('data', (chunk) => originalWrite(chunk));
    stream.on('end', () => originalEnd());
    stream.on('error', () => originalEnd());
  }

  res.writeHead = function writeHead(status, ...rest) {
    const headers = rest.find((value) => value && typeof value === 'object');
    if (headers) {
      for (const [key, value] of Object.entries(headers)) res.setHeader(key, value);
    }
    return originalWriteHead(status);
  };

  res.write = function write(chunk, encodingArg, callback) {
    decide();
    if (!stream) return originalWrite(chunk, encodingArg, callback);
    if (chunk) stream.write(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk, typeof encodingArg === 'string' ? encodingArg : 'utf8'));
    if (typeof callback === 'function') callback();
    return true;
  };

  res.end = function end(chunk, encodingArg, callback) {
    decide();
    if (!stream) return originalEnd(chunk, encodingArg, callback);
    if (chunk && typeof chunk !== 'function') {
      stream.write(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk, typeof encodingArg === 'string' ? encodingArg : 'utf8'));
    }
    stream.end();
    if (typeof callback === 'function') callback();
    return res;
  };

  return next();
};
