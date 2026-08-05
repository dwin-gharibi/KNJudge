'use strict';


const fs = require('node:fs');
const path = require('node:path');
const { run } = require('../sandbox');
const { parseJUnit } = require('../reporters/junit');
const { parseTap } = require('../reporters/tap');
const { copyTree } = require('./jest');
const { matchCases } = require('./command');

function split(commandLine) {
  const parts = String(commandLine || '').trim().split(/\s+/).filter(Boolean);
  return { command: parts[0], args: parts.slice(1) };
}

async function step({ label, commandLine, cwd, timeoutMs, optional = false, env = {} }) {
  if (!commandLine || !String(commandLine).trim()) return null;

  const { command, args } = split(commandLine);
  const execution = await run({ command, args, cwd, timeoutMs, env });

  return {
    label,
    commandLine,
    optional,
    ok: execution.code === 0 && !execution.timedOut,
    ...execution,
  };
}

function readReport(projectDir, reportPath, fallback) {
  try {
    return fs.readFileSync(path.join(projectDir, reportPath), 'utf8');
  } catch {
    return fallback;
  }
}

function unresolved(job, reason) {
  return (job.tests || []).map((test) => ({
    test: test.id,
    passed: false,
    skipped: false,
    expected: test.title,
    actual: reason,
    evidence: [],
    durationMs: 0,
  }));
}

function tail(text, lines = 16) {
  return String(text || '').split('\n').slice(-lines).join('\n');
}

async function runPipeline({ job, projectDir, bundleDir, timeoutMs, steps, config }) {
  copyTree(bundleDir, projectDir, { overwrite: true });

  const transcript = [];
  const budgetPerStep = Math.max(5_000, Math.floor(timeoutMs / Math.max(1, steps.length)));

  for (const definition of steps) {
    const outcome = await step({ ...definition, cwd: projectDir, timeoutMs: budgetPerStep });
    if (!outcome) continue;

    transcript.push(outcome);

    if (!outcome.ok && !outcome.optional) {
      const reason = outcome.timedOut
        ? `"${outcome.label}" exceeded its ${budgetPerStep} ms budget`
        : `"${outcome.label}" failed with exit code ${outcome.code}`;

      return {
        results: unresolved(job, reason),
        stdout: transcript.map((entry) => `$ ${entry.commandLine}\n${entry.stdout}`).join('\n'),
        stderr: tail(outcome.stderr || outcome.stdout, 40),
        exitCode: outcome.code,
        failed: true,
        error: reason,
      };
    }
  }

  const last = transcript[transcript.length - 1] || {};
  const format = config.reportFormat || 'junit';
  const raw = readReport(projectDir, String(config.reportPath || 'report.xml'), last.stdout || '');

  let cases = [];
  try {
    cases = format === 'tap' ? parseTap(raw) : parseJUnit(raw);
  } catch (error) {
    return {
      results: unresolved(job, `the ${format} report could not be read: ${error.message}`),
      stdout: last.stdout || '',
      stderr: last.stderr || '',
      exitCode: last.code ?? null,
      failed: true,
      error: `Could not parse the ${format} report.`,
    };
  }

  return {
    results: matchCases(job, cases, transcript.map((entry) => entry.commandLine).join(' && ')),
    stdout: transcript.map((entry) => `$ ${entry.commandLine}\n${entry.stdout}`).join('\n'),
    stderr: last.stderr || '',
    exitCode: last.code ?? null,
    failed: false,
  };
}

async function runReact({ job, projectDir, bundleDir, timeoutMs }) {
  const config = job.config || {};

  return runPipeline({
    job,
    projectDir,
    bundleDir,
    timeoutMs,
    config,
    steps: [
      {
        label: 'install',
        commandLine: config.installCommand ?? 'npm ci --offline --no-audit --no-fund',
        optional: true,
      },
      {
        label: 'build',
        commandLine: config.buildCommand ?? '',
        optional: config.buildRequired !== true,
      },
      {
        label: 'test',
        commandLine: config.testCommand || 'npx --no-install vitest run --reporter=junit --outputFile=report.xml',
      },
    ],
  });
}

async function runExpress({ job, projectDir, bundleDir, timeoutMs }) {
  const config = job.config || {};

  return runPipeline({
    job,
    projectDir,
    bundleDir,
    timeoutMs,
    config,
    steps: [
      {
        label: 'install',
        commandLine: config.installCommand ?? 'npm ci --offline --no-audit --no-fund',
        optional: true,
      },
      {
        label: 'migrate',
        commandLine: config.setupCommand ?? '',
        optional: true,
      },
      {
        label: 'test',
        commandLine: config.testCommand
          || 'npx --no-install jest --ci --reporters=jest-junit --outputFile=report.xml',
      },
    ],
  });
}

module.exports = { runReact, runExpress, runPipeline };
