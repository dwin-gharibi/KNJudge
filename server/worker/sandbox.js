'use strict';

const { spawn } = require('node:child_process');

const MAX_OUTPUT_BYTES = 512 * 1024;

const ENV_ALLOW_LIST = ['PATH', 'HOME', 'LANG', 'LC_ALL', 'TZ', 'TERM'];

function safeEnvironment(extra = {}) {
  const environment = {};
  for (const key of ENV_ALLOW_LIST) {
    if (process.env[key] !== undefined) environment[key] = process.env[key];
  }
  return {
    ...environment,
    CI: 'true',
    NODE_ENV: 'test',
    npm_config_audit: 'false',
    npm_config_fund: 'false',
    DO_NOT_TRACK: '1',
    ...extra,
  };
}

function run({ command, args = [], cwd, timeoutMs = 60_000, env = {}, input = null }) {
  return new Promise((resolve) => {
    const started = Date.now();

    const child = spawn(command, args, {
      cwd,
      env: safeEnvironment(env),
      detached: true,
      stdio: ['pipe', 'pipe', 'pipe'],
      shell: false,
    });

    const chunks = { stdout: [], stderr: [] };
    const sizes = { stdout: 0, stderr: 0 };
    let truncated = false;
    let timedOut = false;
    let settled = false;

    const collect = (stream) => (chunk) => {
      if (sizes[stream] >= MAX_OUTPUT_BYTES) { truncated = true; return; }
      const room = MAX_OUTPUT_BYTES - sizes[stream];
      const slice = chunk.length > room ? chunk.subarray(0, room) : chunk;
      chunks[stream].push(slice);
      sizes[stream] += slice.length;
      if (slice.length < chunk.length) truncated = true;
    };

    child.stdout.on('data', collect('stdout'));
    child.stderr.on('data', collect('stderr'));

    if (input !== null) {
      child.stdin.write(input);
      child.stdin.end();
    } else {
      child.stdin.end();
    }

    const finish = (code, signal) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({
        code,
        signal,
        stdout: Buffer.concat(chunks.stdout).toString('utf8'),
        stderr: Buffer.concat(chunks.stderr).toString('utf8'),
        timedOut,
        truncated,
        durationMs: Date.now() - started,
      });
    };

    const killTree = (signal) => {
      try {
        process.kill(-child.pid, signal);
      } catch {
        try {
          child.kill(signal);
        } catch {
        }
      }
    };

    const timer = setTimeout(() => {
      timedOut = true;
      killTree('SIGTERM');
      setTimeout(() => killTree('SIGKILL'), 5_000).unref?.();
    }, timeoutMs);

    child.on('error', (error) => {
      chunks.stderr.push(Buffer.from(`\n[worker] could not start "${command}": ${error.message}\n`));
      finish(null, null);
    });
    child.on('close', finish);
  });
}

module.exports = { run, safeEnvironment, MAX_OUTPUT_BYTES, ENV_ALLOW_LIST };
