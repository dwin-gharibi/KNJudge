'use strict';

const http = require('node:http');
const path = require('node:path');
const { spawn } = require('node:child_process');
const ROOT = require('node:path').resolve(__dirname, '..');

(async () => {
  const { MongoMemoryServer } = require(path.join(ROOT, 'node_modules', 'mongodb-memory-server'));
  const mem = await MongoMemoryServer.create({ binary: { version: '7.0.14' }, instance: { dbName: 'kn-prod-smoke' } });

  const net = require('node:net');
  const freePort = await new Promise((resolve) => {
    const probe = net.createServer();
    probe.listen(0, '127.0.0.1', () => {
      const { port } = probe.address();
      probe.close(() => resolve(port));
    });
  });

  const env = {
    ...process.env,
    NODE_ENV: 'production',
    PORT: String(freePort),
    MONGODB_URI: mem.getUri(),
    JWT_ACCESS_SECRET: 'p'.repeat(64),
    JWT_REFRESH_SECRET: 'q'.repeat(64),
    JUDGE_WORKER_TOKEN: 'w'.repeat(48),
    LOG_LEVEL: 'info',
    CORS_ORIGIN: 'https://knjudge.example.ir',
  };

  const child = spawn(process.execPath, [path.join(ROOT, 'server', 'src', 'server.js')], {
    env, stdio: ['ignore', 'pipe', 'pipe'],
  });

  let output = '';
  child.stdout.on('data', (c) => { output += c; });
  child.stderr.on('data', (c) => { output += c; });

  const port = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('no listen line in 20s:\n' + output)), 20000);
    const poll = setInterval(() => {
      if (/is listening/i.test(output)) { clearTimeout(timer); clearInterval(poll); resolve(freePort); }
    }, 200);
  });

  const get = (p, headers = {}) => new Promise((resolve, reject) => {
    http.get({ host: '127.0.0.1', port, path: p, headers }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }));
    }).on('error', reject);
  });

  const results = [];
  const checkEq = (name, actual, want) => results.push({ name, pass: actual === want, actual: String(actual), want: String(want) });
  const checkHas = (name, actual, want) => results.push({ name, pass: String(actual || '').includes(want), actual: String(actual), want });

  const health = await get('/api/health');
  checkEq('health status', health.status, 200);

  const shell = await get('/', { 'accept-encoding': 'gzip' });
  checkEq('shell status', shell.status, 200);
  checkHas('shell no-cache', shell.headers['cache-control'], 'no-cache');
  checkHas('HSTS present', shell.headers['strict-transport-security'], 'max-age');
  checkHas('CSP present', shell.headers['content-security-policy'], "default-src");
  checkHas('nosniff', shell.headers['x-content-type-options'], 'nosniff');
  checkEq('shell compressed', shell.headers['content-encoding'], 'gzip');

  const asset = await get('/assets/css/pages.css');
  checkHas('static long cache', asset.headers['cache-control'], 'max-age=604800');

  const meta = await get('/api/meta', { 'accept-encoding': 'br' });
  checkEq('meta brotli', meta.headers['content-encoding'], 'br');

  const boom = await get('/api/does-not-exist');
  checkEq('404 is JSON', boom.headers['content-type']?.startsWith('application/json'), true);
  checkEq('404 hides stack', boom.body.toString().includes('at '), false);

  const cors = await get('/api/health', { origin: 'https://evil.example.com' });
  checkEq('CORS not echoed for stranger', cors.headers['access-control-allow-origin'] === 'https://evil.example.com', false);

  const exited = new Promise((resolve) => {
    child.on('close', resolve);
  });
  child.kill('SIGTERM');
  const timedOut = new Promise((resolve) => {
    setTimeout(() => resolve('timeout'), 10_000);
  });
  const code = await Promise.race([exited, timedOut]);
  checkEq('SIGTERM exits 0', code, 0);

  await mem.stop();

  let failed = 0;
  for (const r of results) {
    if (!r.pass) failed += 1;
    console.log(`${r.pass ? '  ✓' : '  ✗'} ${r.name}${r.pass ? '' : `  (got: ${r.actual.slice(0, 100)} | want: ${r.want})`}`);
  }
  if (failed) {
    console.log('\n--- server output tail ---\n' + output.slice(-1500));
  }
  console.log(failed ? `\n${failed} FAILED` : '\nall production probes passed');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
