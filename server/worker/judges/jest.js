'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { run } = require('../sandbox');

async function runJest({ job, projectDir, bundleDir, timeoutMs }) {
  const config = job.config || {};
  const outputFile = path.join(projectDir, '.knjudge-jest.json');
  copyTree(bundleDir, projectDir, { overwrite: true });

  const stages = [];

  if (config.setupCommand) {
    const [command, ...args] = String(config.setupCommand).split(/\s+/).filter(Boolean);
    const setup = await run({
      command, args, cwd: projectDir, timeoutMs: Math.min(timeoutMs, 180_000),
    });
    stages.push({ name: 'setup', ...setup });

    if (setup.code !== 0) {
      return {
        results: unresolved(job, `setup command failed: ${firstLine(setup.stderr || setup.stdout)}`),
        stdout: setup.stdout,
        stderr: setup.stderr,
        exitCode: setup.code,
        failed: true,
        error: 'The setup command failed, so the tests never ran.',
      };
    }
  }

  const args = [
    '--ci',
    '--json',
    `--outputFile=${outputFile}`,
    '--testLocationInResults',
    '--passWithNoTests',
    ...(config.testMatch ? ['--testMatch', config.testMatch] : []),
  ];

  const execution = await run({
    command: resolveJest(projectDir),
    args,
    cwd: projectDir,
    timeoutMs,
  });
  stages.push({ name: 'jest', ...execution });

  if (execution.timedOut) {
    return {
      results: unresolved(job, `the suite exceeded its ${timeoutMs} ms limit`),
      stdout: execution.stdout,
      stderr: execution.stderr,
      exitCode: null,
      failed: true,
      error: 'The Jest run timed out.',
    };
  }

  let report = null;
  try {
    report = JSON.parse(fs.readFileSync(outputFile, 'utf8'));
  } catch {
    return {
      results: unresolved(job, 'Jest produced no machine-readable report'),
      stdout: execution.stdout,
      stderr: execution.stderr,
      exitCode: execution.code,
      failed: true,
      error: 'Jest did not write a JSON report; check the bundle and the setup command.',
    };
  }

  return {
    results: mapResults(job, report),
    stdout: execution.stdout,
    stderr: execution.stderr,
    exitCode: execution.code,
    failed: false,
  };
}

function indexAssertions(report) {
  const index = new Map();
  for (const file of report.testResults || []) {
    for (const assertion of file.assertionResults || file.testResults || []) {
      const full = assertion.fullName
        || [...(assertion.ancestorTitles || []), assertion.title].filter(Boolean).join(' ');
      index.set(full, {
        ...assertion,
        fullName: full,
        file: file.name || file.testFilePath || '',
      });
    }
  }
  return index;
}

function mapResults(job, report) {
  const assertions = indexAssertions(report);
  const results = [];

  for (const test of job.tests || []) {
    const wanted = String(test.config?.testName || test.title || '').trim();

    let assertion = assertions.get(wanted);
    if (!assertion && wanted) {
      for (const [name, candidate] of assertions) {
        if (name.includes(wanted)) { assertion = candidate; break; }
      }
    }

    if (!assertion) {
      results.push({
        test: test.id,
        passed: false,
        skipped: true,
        expected: `a Jest test named "${wanted}"`,
        actual: 'no test with that name ran',
        evidence: [
          'The bundle and the graded test list have drifted apart.',
          `Tests that did run: ${[...assertions.keys()].slice(0, 8).join(' · ') || '(none)'}`,
        ],
        durationMs: 0,
      });
      continue;
    }

    const passed = assertion.status === 'passed';
    results.push({
      test: test.id,
      passed,
      skipped: assertion.status === 'pending' || assertion.status === 'skipped',
      expected: assertion.fullName,
      actual: passed ? 'passed' : `${assertion.status}`,
      evidence: (assertion.failureMessages || []).slice(0, 5).map(stripAnsi),
      durationMs: assertion.duration || 0,
    });
  }

  return results;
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

function resolveJest(projectDir) {
  const local = path.join(projectDir, 'node_modules', '.bin', 'jest');
  return fs.existsSync(local) ? local : 'jest';
}

function copyTree(from, to, { overwrite = false } = {}) {
  if (!fs.existsSync(from)) return 0;
  let copied = 0;

  for (const entry of fs.readdirSync(from, { withFileTypes: true })) {
    const source = path.join(from, entry.name);
    const destination = path.join(to, entry.name);

    if (entry.isDirectory()) {
      fs.mkdirSync(destination, { recursive: true });
      copied += copyTree(source, destination, { overwrite });
    } else if (entry.isFile()) {
      if (!overwrite && fs.existsSync(destination)) continue;
      fs.copyFileSync(source, destination);
      copied += 1;
    }
  }
  return copied;
}

const ANSI = new RegExp(`${String.fromCharCode(27)}\\[[0-9;]*m`, 'g');
const stripAnsi = (text) => String(text).replace(ANSI, '').slice(0, 2000);
const firstLine = (text) => String(text || '').split('\n').find(Boolean) || '';

module.exports = { runJest, mapResults, indexAssertions, copyTree };
