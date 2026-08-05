'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { run } = require('../sandbox');
const { parseJUnit } = require('../reporters/junit');
const { parseTap } = require('../reporters/tap');
const { copyTree } = require('./jest');

async function runCommand({ job, projectDir, bundleDir, timeoutMs }) {
  const config = job.config || {};

  copyTree(bundleDir, projectDir, { overwrite: true });

  const commandLine = String(config.command || 'npm test').trim();
  const [command, ...args] = commandLine.split(/\s+/).filter(Boolean);
  if (!command) {
    return failure(job, 'No command was configured for this judge.');
  }

  const execution = await run({ command, args, cwd: projectDir, timeoutMs });

  if (execution.timedOut) {
    return {
      results: unresolved(job, `the command exceeded its ${timeoutMs} ms limit`),
      stdout: execution.stdout,
      stderr: execution.stderr,
      exitCode: null,
      failed: true,
      error: 'The command timed out.',
    };
  }

  const format = config.reportFormat || 'junit';

  if (format === 'exit-code') {
    const passed = execution.code === 0;
    return {
      results: (job.tests || []).map((test) => ({
        test: test.id,
        passed,
        skipped: false,
        expected: `${commandLine} exits 0`,
        actual: `exit code ${execution.code}`,
        evidence: passed ? [] : [lastLines(execution.stderr || execution.stdout, 12)],
        durationMs: execution.durationMs,
      })),
      stdout: execution.stdout,
      stderr: execution.stderr,
      exitCode: execution.code,
      failed: false,
    };
  }

  const reportPath = path.join(projectDir, String(config.reportPath || 'report.xml'));
  let raw = null;
  try {
    raw = fs.readFileSync(reportPath, 'utf8');
  } catch {
    raw = execution.stdout;
  }

  let cases = [];
  try {
    cases = format === 'tap' ? parseTap(raw) : parseJUnit(raw);
  } catch (error) {
    return {
      results: unresolved(job, `the ${format} report could not be read: ${error.message}`),
      stdout: execution.stdout,
      stderr: execution.stderr,
      exitCode: execution.code,
      failed: true,
      error: `Could not parse the ${format} report.`,
    };
  }

  return {
    results: matchCases(job, cases, commandLine),
    stdout: execution.stdout,
    stderr: execution.stderr,
    exitCode: execution.code,
    failed: false,
  };
}

function matchCases(job, cases, commandLine) {
  const byName = new Map(cases.map((testCase) => [testCase.name, testCase]));
  const results = [];

  (job.tests || []).forEach((test, index) => {
    const wanted = String(test.config?.testName || '').trim();
    let match = wanted ? byName.get(wanted) : null;

    if (!match && wanted) {
      match = cases.find((testCase) => testCase.name.includes(wanted));
    }
    if (!match && !wanted) {
      match = cases[index];
    }

    if (!match) {
      results.push({
        test: test.id,
        passed: false,
        skipped: true,
        expected: wanted || `case ${index + 1} of ${commandLine}`,
        actual: 'no matching case in the report',
        evidence: [`Reported cases: ${cases.slice(0, 8).map((c) => c.name).join(' · ') || '(none)'}`],
        durationMs: 0,
      });
      return;
    }

    results.push({
      test: test.id,
      passed: match.passed,
      skipped: Boolean(match.skipped),
      expected: match.name,
      actual: match.passed ? 'passed' : (match.message || 'failed'),
      evidence: match.detail ? [String(match.detail).slice(0, 2000)] : [],
      durationMs: match.durationMs || 0,
    });
  });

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

const lastLines = (text, count) => String(text || '').trimEnd().split('\n').slice(-count).join('\n');

module.exports = { runCommand, matchCases };
