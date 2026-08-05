'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const zlib = require('node:zlib');
const http = require('node:http');

const db = require('../helpers/db');
const createApp = require('../../src/app');

let server;
let port;

test.before(async () => {
  await db.start();
  server = http.createServer(createApp());
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  port = server.address().port;
});

test.after(async () => {
  await new Promise((resolve) => server.close(resolve));
  await db.stop();
});

function fetchRaw(path, headers = {}) {
  return new Promise((resolve, reject) => {
    const request = http.get({ host: '127.0.0.1', port, path, headers }, (response) => {
      const chunks = [];
      response.on('data', (chunk) => chunks.push(chunk));
      response.on('end', () => resolve({
        status: response.statusCode,
        headers: response.headers,
        body: Buffer.concat(chunks),
      }));
    });
    request.on('error', reject);
  });
}

test('a JSON response is gzipped for a client that asks, and round-trips', async () => {
  const plain = await fetchRaw('/api/meta', { 'accept-encoding': 'identity' });
  const zipped = await fetchRaw('/api/meta', { 'accept-encoding': 'gzip' });

  assert.equal(zipped.status, 200);
  assert.equal(zipped.headers['content-encoding'], 'gzip');
  assert.match(zipped.headers.vary || '', /Accept-Encoding/);
  assert.equal(zipped.headers['content-length'], undefined, 'the pre-compression length must not survive');

  assert.ok(zipped.body.length < plain.body.length, 'it is actually smaller');
  assert.deepEqual(
    JSON.parse(zlib.gunzipSync(zipped.body).toString('utf8')),
    JSON.parse(plain.body.toString('utf8')),
    'and decompresses back to exactly the uncompressed body',
  );
});

test('brotli is preferred when the client offers both', async () => {
  const response = await fetchRaw('/api/meta', { 'accept-encoding': 'gzip, deflate, br' });
  assert.equal(response.headers['content-encoding'], 'br');
  const body = JSON.parse(zlib.brotliDecompressSync(response.body).toString('utf8'));
  assert.ok(Array.isArray(body.data.assertionKinds));
});

test('a client that sends no Accept-Encoding gets plain bytes', async () => {
  const response = await fetchRaw('/api/meta');
  assert.equal(response.headers['content-encoding'], undefined);
  assert.ok(Array.isArray(JSON.parse(response.body.toString('utf8')).data.assertionKinds));
});

test('a client that explicitly refuses gzip is not given it', async () => {
  const response = await fetchRaw('/api/meta', { 'accept-encoding': 'gzip;q=0' });
  assert.equal(response.headers['content-encoding'], undefined);
});

test('an error response is still readable through the compressor', async () => {
  const response = await fetchRaw('/api/does-not-exist', { 'accept-encoding': 'gzip' });
  assert.equal(response.status, 404);

  const text = response.headers['content-encoding'] === 'gzip'
    ? zlib.gunzipSync(response.body).toString('utf8')
    : response.body.toString('utf8');
  assert.equal(JSON.parse(text).ok, false);
  assert.equal(JSON.parse(text).error.code, 'ROUTE_NOT_FOUND');
});

test('the client bundle is compressed, and by a worthwhile margin', async () => {
  const plain = await fetchRaw('/assets/css/pages.css', { 'accept-encoding': 'identity' });
  const zipped = await fetchRaw('/assets/css/pages.css', { 'accept-encoding': 'gzip' });

  assert.equal(zipped.headers['content-encoding'], 'gzip');
  assert.ok(zipped.body.length < plain.body.length / 2,
    `expected under half of ${plain.body.length}, got ${zipped.body.length}`);
});

test('an already-compressed asset is left alone', async () => {
  const response = await fetchRaw('/assets/img/preview-workspace.png', { 'accept-encoding': 'gzip' });
  if (response.status !== 200) return;
  assert.equal(response.headers['content-encoding'], undefined,
    'gzipping a PNG spends CPU to make it slightly larger');
});
