'use strict';

const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { run } = require('../sandbox');
const { parseJUnit } = require('../reporters/junit');
const { copyTree } = require('./jest');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.htm': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
};

function serveDirectory(root) {
  const resolvedRoot = path.resolve(root);

  const server = http.createServer((req, res) => {
    let pathname;
    try {
      pathname = decodeURIComponent(new URL(req.url, 'http://127.0.0.1').pathname);
    } catch {
      res.writeHead(400).end('bad request');
      return;
    }

    if (pathname.endsWith('/')) pathname += 'index.html';
    const target = path.resolve(resolvedRoot, `.${pathname}`);

    if (target !== resolvedRoot && !target.startsWith(resolvedRoot + path.sep)) {
      res.writeHead(403).end('forbidden');
      return;
    }

    fs.stat(target, (error, stats) => {
      if (error || !stats.isFile()) {
        const fallback = path.join(resolvedRoot, 'index.html');
        if (fs.existsSync(fallback)) {
          res.writeHead(200, { 'content-type': MIME['.html'] });
          fs.createReadStream(fallback).pipe(res);
          return;
        }
        res.writeHead(404).end('not found');
        return;
      }

      res.writeHead(200, {
        'content-type': MIME[path.extname(target).toLowerCase()] || 'application/octet-stream',
        'content-length': stats.size,
        'cache-control': 'no-store',
      });
      fs.createReadStream(target).pipe(res);
    });
  });

  return new Promise((resolve, reject) => {
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      resolve({
        url: `http://127.0.0.1:${port}`,
        close: () => new Promise((done) => {
          server.closeAllConnections?.();
          server.close(done);
        }),
      });
    });
  });
}

async function runCypress({ job, projectDir, bundleDir, timeoutMs }) {
  const config = job.config || {};
  const serveRoot = path.resolve(projectDir, String(config.serveRoot || '.'));

  if (!serveRoot.startsWith(path.resolve(projectDir))) {
    return failure(job, 'The configured serve root points outside the project.');
  }

  copyTree(bundleDir, projectDir, { overwrite: true });

  let site = null;
  try {
    site = await serveDirectory(fs.existsSync(serveRoot) ? serveRoot : projectDir);

    const reportDir = path.join(projectDir, '.knjudge-cypress');
    fs.mkdirSync(reportDir, { recursive: true });

    const execution = await run({
      command: resolveCypress(projectDir),
      args: [
        'run',
        '--browser', 'chrome',
        '--headless',
        '--reporter', 'junit',
        '--reporter-options', `mochaFile=${path.join(reportDir, 'results-[hash].xml')},toConsole=false`,
        '--config', [
          `baseUrl=${site.url}`,
          `specPattern=${config.specPattern || 'cypress/e2e/**/*.cy.{js,jsx,ts,tsx}'}`,
          'video=false',
          'screenshotOnRunFailure=false',
        ].join(','),
      ],
      cwd: projectDir,
      timeoutMs,
      env: {
        CYPRESS_baseUrl: site.url,
        CYPRESS_CACHE_FOLDER: path.join(projectDir, '.cypress-cache'),
      },
    });

    if (execution.timedOut) {
      return {
        results: unresolved(job, `the run exceeded its ${timeoutMs} ms limit`),
        stdout: execution.stdout,
        stderr: execution.stderr,
        exitCode: null,
        failed: true,
        error: 'The Cypress run timed out.',
      };
    }

    const cases = collectReports(reportDir);
    if (cases.length === 0) {
      return {
        results: unresolved(job, 'Cypress produced no report'),
        stdout: execution.stdout,
        stderr: execution.stderr,
        exitCode: execution.code,
        failed: true,
        error: 'Cypress wrote no results; check the spec pattern and the bundle.',
      };
    }

    return {
      results: matchSpecs(job, cases),
      stdout: execution.stdout,
      stderr: execution.stderr,
      exitCode: execution.code,
      failed: false,
    };
  } finally {
    if (site) await site.close().catch(() => {});
  }
}

function collectReports(reportDir) {
  if (!fs.existsSync(reportDir)) return [];
  const cases = [];
  for (const file of fs.readdirSync(reportDir)) {
    if (!file.endsWith('.xml')) continue;
    try {
      cases.push(...parseJUnit(fs.readFileSync(path.join(reportDir, file), 'utf8')));
    } catch {
    }
  }
  return cases;
}

function matchSpecs(job, cases) {
  return (job.tests || []).map((test, index) => {
    const wanted = String(test.config?.testName || test.title || '').trim();

    let match = cases.find((testCase) => testCase.name === wanted)
      || cases.find((testCase) => testCase.name.includes(wanted))
      || cases.find((testCase) => `${testCase.classname} ${testCase.name}`.includes(wanted));

    if (!match && !test.config?.testName) match = cases[index];

    if (!match) {
      return {
        test: test.id,
        passed: false,
        skipped: true,
        expected: `a Cypress test named "${wanted}"`,
        actual: 'no test with that name ran',
        evidence: [`Specs that ran: ${cases.slice(0, 8).map((c) => c.name).join(' · ')}`],
        durationMs: 0,
      };
    }

    return {
      test: test.id,
      passed: match.passed,
      skipped: Boolean(match.skipped),
      expected: match.name,
      actual: match.passed ? 'passed' : (match.message || 'failed'),
      evidence: match.detail ? [match.detail.slice(0, 2000)] : [],
      durationMs: match.durationMs || 0,
    };
  });
}

function resolveCypress(projectDir) {
  const local = path.join(projectDir, 'node_modules', '.bin', 'cypress');
  return fs.existsSync(local) ? local : 'cypress';
}

function unresolved(job, reason) {
  return (job.tests || []).map((test) => ({
    test: test.id,
    passed: false,
    skipped: true,
    expected: test.title,
    actual: reason,
    evidence: [],
    durationMs: 0,
  }));
}

function failure(job, message) {
  return {
    results: unresolved(job, message),
    stdout: '',
    stderr: message,
    exitCode: null,
    failed: true,
    error: message,
  };
}

module.exports = { runCypress, serveDirectory, matchSpecs, collectReports };
