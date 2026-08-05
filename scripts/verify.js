'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const ROOT = path.resolve(__dirname, '..');
const CLIENT = path.join(ROOT, 'client');

const problems = [];
const checks = [];

function check(name, fn) {
  checks.push({ name, fn });
}

function fail(message) {
  problems.push(message);
}

function walk(dir, test, found = []) {
  if (!fs.existsSync(dir)) return found;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === 'node_modules' || entry.name.startsWith('.')) continue;
      walk(full, test, found);
    } else if (test(entry.name)) {
      found.push(full);
    }
  }
  return found;
}

const relative = (file) => path.relative(ROOT, file);

check('client modules parse as ES modules', () => {
  const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'knjudge-verify-'));
  try {
    for (const file of walk(path.join(CLIENT, 'assets', 'js'), (name) => name.endsWith('.js'))) {
      const copy = path.join(temporary, 'module.mjs');
      fs.copyFileSync(file, copy);
      try {
        execFileSync(process.execPath, ['--check', copy], { stdio: 'pipe' });
      } catch (error) {
        const detail = String(error.stderr || error.message)
          .split('\n')
          .filter((line) => /SyntaxError|\^/.test(line) || /^\s*\S.*:\d+$/.test(line))
          .slice(0, 3)
          .join(' ');
        fail(`${relative(file)} — ${detail || 'failed to parse'}`);
      }
    }
  } finally {
    fs.rmSync(temporary, { recursive: true, force: true });
  }
});

check('index.html references only assets that exist', () => {
  const html = fs.readFileSync(path.join(CLIENT, 'index.html'), 'utf8');
  const references = [...html.matchAll(/(?:href|src)="([^"]+)"/g)].map((match) => match[1]);

  for (const reference of references) {
    if (/^(https?:)?\/\//.test(reference) || reference.startsWith('data:') || reference.startsWith('#')) continue;
    const target = path.join(CLIENT, reference.replace(/^\//, '').split('?')[0]);
    if (!fs.existsSync(target)) fail(`index.html references a missing asset: ${reference}`);
  }
});

check('stylesheets reference only files that exist', () => {
  for (const file of walk(path.join(CLIENT, 'assets', 'css'), (name) => name.endsWith('.css'))) {
    const css = fs.readFileSync(file, 'utf8');
    for (const match of css.matchAll(/url\(\s*['"]?([^'")]+)['"]?\s*\)/g)) {
      const reference = match[1].trim();

      if (/^(https?:)?\/\//.test(reference) || reference.startsWith('data:')) continue;
      if (reference.startsWith('#')) continue;

      const target = reference.startsWith('/')
        ? path.join(CLIENT, reference.slice(1).split('?')[0])
        : path.resolve(path.dirname(file), reference.split('?')[0]);

      if (!fs.existsSync(target)) fail(`${relative(file)} references a missing file: ${reference}`);
    }
  }
});

check('every relative import resolves to a real file', () => {
  for (const file of walk(path.join(CLIENT, 'assets', 'js'), (name) => name.endsWith('.js'))) {
    const source = fs.readFileSync(file, 'utf8');
    const specifiers = [
      ...source.matchAll(/\bfrom\s+['"](\.[^'"]+)['"]/g),
      ...source.matchAll(/\bimport\(\s*['"](\.[^'"]+)['"]\s*\)/g),
    ].map((match) => match[1]);

    for (const specifier of specifiers) {
      const target = path.resolve(path.dirname(file), specifier);
      if (!fs.existsSync(target)) {
        fail(`${relative(file)} imports '${specifier}', which does not exist`);
      }
    }
  }
});

check('server configuration loads', () => {
  try {
    const config = require(path.join(ROOT, 'server', 'src', 'config', 'env'));
    if (!config.limits.maxSourceChars) fail('config.limits.maxSourceChars is not set');
    if (config.limits.maxTotalSourceChars < config.limits.maxSourceChars) {
      fail('MAX_TOTAL_SOURCE_CHARS is below MAX_SOURCE_CHARS — a single valid pane would be rejected');
    }
  } catch (error) {
    fail(`configuration failed to load: ${error.message}`);
  }
});

check('every assertion kind is self-describing', () => {
  const { catalogue } = require(path.join(ROOT, 'server', 'src', 'services', 'grader', 'assertions'));
  const kinds = catalogue();

  if (kinds.length === 0) fail('the assertion catalogue is empty');

  const seen = new Set();
  for (const entry of kinds) {
    if (seen.has(entry.kind)) fail(`duplicate assertion kind: ${entry.kind}`);
    seen.add(entry.kind);

    if (!entry.group) fail(`${entry.kind} has no group`);
    if (!['static', 'runtime', 'worker'].includes(entry.mode)) {
      fail(`${entry.kind} has an unknown mode: ${entry.mode}`);
    }
    if (!entry.label?.fa || !entry.label?.en) fail(`${entry.kind} is missing a bilingual label`);
    if (!Array.isArray(entry.fields)) fail(`${entry.kind} does not declare its fields`);

    for (const field of entry.fields || []) {
      if (!field.name) fail(`${entry.kind} has a field with no name`);
      if (!field.label?.fa || !field.label?.en) {
        fail(`${entry.kind}.${field.name} is missing a bilingual label`);
      }
    }
  }
});

check('the documented assertion count matches the catalogue', () => {
  const { catalogue } = require(path.join(ROOT, 'server', 'src', 'services', 'grader', 'assertions'));
  const actual = catalogue().length;

  const documents = ['README.md', 'docs/API.md', 'docs/ARCHITECTURE.md', 'docs/TESTING.md'];
  for (const document of documents) {
    const file = path.join(ROOT, document);
    if (!fs.existsSync(file)) continue;
    const text = fs.readFileSync(file, 'utf8');

    const phrasings = [
      /(\d+)[*_]*\s*[*_]*\s*assertion kinds?\b/gi,
      /\bone of (\d+)\b/gi,
      /\bcatalogue\s*[—–-]\s*(\d+)[*_]*\s*[*_]*\s*kinds?\b/gi,
      /\b(\d+)[*_]*\s*[*_]*\s*judge components?\b/gi,
      /judge%20components-(\d+)-/gi,
    ];

    for (const phrasing of phrasings) {
      for (const match of text.matchAll(phrasing)) {
        if (Number(match[1]) !== actual) {
          fail(`${document} says "${match[0].trim()}" but the catalogue has ${actual}`);
        }
      }
    }
  }
});

check('the documented test counts match the suites', () => {
  const counts = {
    unit: countTests(path.join(ROOT, 'server', 'tests', 'unit')),
    integration: countTests(path.join(ROOT, 'server', 'tests', 'integration')),
    e2e: countTests(path.join(ROOT, 'server', 'tests', 'e2e')),
  };
  const total = counts.unit + counts.integration + counts.e2e;

  const readme = fs.readFileSync(path.join(ROOT, 'README.md'), 'utf8');
  const badges = [
    [/tests-(\d+)%20passing/, total, 'total'],
    [/unit-(\d+)-/, counts.unit, 'unit'],
    [/integration-(\d+)-/, counts.integration, 'integration'],
    [/e2e-(\d+)-/, counts.e2e, 'e2e'],
  ];

  for (const [pattern, expected, label] of badges) {
    const match = readme.match(pattern);
    if (!match) {
      fail(`README.md has no ${label} test badge`);
      continue;
    }
    if (Number(match[1]) !== expected) {
      fail(`README.md claims ${match[1]} ${label} tests; there are ${expected}`);
    }
  }

  const legitimate = new Set([total, counts.unit, counts.integration, counts.e2e,
    counts.unit + counts.integration]);
  for (const directory of ['unit', 'integration', 'e2e']) {
    for (const [, count] of countTestsPerFile(path.join(ROOT, 'server', 'tests', directory))) {
      legitimate.add(count);
    }
  }

  for (const document of ['README.md', 'docs/TESTING.md']) {
    const text = fs.readFileSync(path.join(ROOT, document), 'utf8');
    for (const match of text.matchAll(/\b(\d{2,4})[*_]*\s*[*_]*\s*(?:automated\s+)?(?:unit\s*\+\s*integration\s+)?tests?\b/gi)) {
      if (!legitimate.has(Number(match[1]))) {
        fail(`${document} says "${match[0].trim()}", which is not a real suite total (${[...legitimate].sort((a, b) => a - b).join(', ')})`);
      }
    }
  }

  const testing = fs.readFileSync(path.join(ROOT, 'docs', 'TESTING.md'), 'utf8');

  const layers = [['Unit', counts.unit], ['Integration', counts.integration], ['End-to-end', counts.e2e]];
  for (const [layer, expected] of layers) {
    const row = testing.match(new RegExp(`^\\|\\s*${layer}\\s*\\|\\s*(\\d+)\\s*\\|`, 'mi'));
    if (!row) {
      fail(`docs/TESTING.md has no summary row for the ${layer} layer`);
    } else if (Number(row[1]) !== expected) {
      fail(`docs/TESTING.md's summary row says ${layer} is ${row[1]}; it is ${expected}`);
    }
  }

  const perFile = new Map();
  for (const directory of ['unit', 'integration', 'e2e']) {
    for (const [file, count] of countTestsPerFile(path.join(ROOT, 'server', 'tests', directory))) {
      perFile.set(file, count);
    }
  }
  for (const match of testing.matchAll(/^\|\s*`([\w.-]+\.(?:test|spec)\.js)`\s*\|\s*(\d+)\s*\|/gm)) {
    const [, file, claimed] = match;
    if (!perFile.has(file)) {
      fail(`docs/TESTING.md documents ${file}, which does not exist`);
    } else if (Number(claimed) !== perFile.get(file)) {
      fail(`docs/TESTING.md says ${file} has ${claimed} tests; it has ${perFile.get(file)}`);
    }
  }

  const checkCount = (fs.readFileSync(__filename, 'utf8').match(/^check\(/gm) || []).length;
  const preflight = testing.match(/^\|\s*Pre-flight\s*\|\s*(\d+)\s+checks?\s*\|/mi);
  if (!preflight) {
    fail('docs/TESTING.md has no pre-flight row');
  } else if (Number(preflight[1]) !== checkCount) {
    fail(`docs/TESTING.md says ${preflight[1]} pre-flight checks; verify.js has ${checkCount}`);
  }
});

function countTests(directory) {
  let total = 0;
  for (const [, count] of countTestsPerFile(directory)) total += count;
  return total;
}

function countTestsPerFile(directory) {
  if (!fs.existsSync(directory)) return [];
  return fs.readdirSync(directory)
    .filter((entry) => /\.(test|spec)\.js$/.test(entry))
    .map((entry) => {
      const text = fs.readFileSync(path.join(directory, entry), 'utf8');
      return [entry, (text.match(/^test\(/gm) || []).length];
    });
}

check('every in-page link points at an anchor that exists', () => {
  const documents = ['README.md', 'docs/API.md', 'docs/ARCHITECTURE.md', 'docs/SECURITY.md', 'docs/TESTING.md'];

  for (const document of documents) {
    const file = path.join(ROOT, document);
    if (!fs.existsSync(file)) continue;
    const text = fs.readFileSync(file, 'utf8');

    const explicit = new Set([...text.matchAll(/<a\s+name="([^"]+)"/g)].map((match) => match[1]));

    for (const match of text.matchAll(/^#{1,6}\s+(.*)$/gm)) {
      const slug = match[1]
        .replace(/<[^>]*>/g, '')
        .trim()
        .toLowerCase()
        .replace(/[^\p{Letter}\p{Number}\s-]/gu, '')
        .trim()
        .replace(/\s+/g, '-');
      if (slug) explicit.add(slug);
    }

    for (const match of text.matchAll(/\]\(#([^)\s]+)\)/g)) {
      if (!explicit.has(match[1])) {
        fail(`${document} links to #${match[1]}, which no heading or anchor provides`);
      }
    }
  }
});

check('every image the docs reference exists', () => {
  const docs = [
    ...walk(path.join(ROOT, 'docs'), (name) => name.endsWith('.md')),
    path.join(ROOT, 'README.md'),
    path.join(ROOT, 'infra', 'README.md'),
  ].filter((file) => fs.existsSync(file));

  for (const file of docs) {
    const text = fs.readFileSync(file, 'utf8');
    const references = [
      ...[...text.matchAll(/!\[[^\]]*\]\(([^)\s]+)/g)].map((match) => match[1]),
      ...[...text.matchAll(/<img[^>]+src="([^"]+)"/g)].map((match) => match[1]),
      ...[...text.matchAll(/<source[^>]+srcset="([^"]+)"/g)].map((match) => match[1]),
    ];

    for (const reference of references) {
      if (/^(https?:)?\/\//.test(reference) || reference.startsWith('data:')) continue;
      const target = path.resolve(path.dirname(file), reference.split('#')[0]);
      if (!fs.existsSync(target)) {
        fail(`${relative(file)} references a missing image: ${reference}`);
      }
    }
  }
});

check('every route family is documented', () => {
  const api = fs.readFileSync(path.join(ROOT, 'docs', 'API.md'), 'utf8');
  const index = fs.readFileSync(path.join(ROOT, 'server', 'src', 'routes', 'index.js'), 'utf8');

  const mounted = new Set();
  const collect = (source, depth = 0) => {
    for (const match of source.matchAll(/router\.use\(\s*'(\/[\w-]*)'\s*,\s*require\('(\.[^']+)'\)/g)) {
      const [, segment, specifier] = match;
      if (segment !== '/') { mounted.add(segment.slice(1)); continue; }
      if (depth > 2) continue;
      try {
        const nested = require.resolve(path.join(ROOT, 'server', 'src', 'routes', specifier));
        collect(fs.readFileSync(nested, 'utf8'), depth + 1);
      } catch {
      }
    }
    for (const match of source.matchAll(/router\.use\(\s*'\/([\w-]+)'\s*,\s*(?!require)[\w]+\s*\)/g)) {
      if (depth > 0 && match[1]) mounted.add(match[1]);
    }
  };
  collect(index);

  if (mounted.size < 5) {
    fail(`only ${mounted.size} route families were found; this check would pass for the wrong reason`);
  }

  for (const family of mounted) {
    const mentioned = api.includes(`/api/${family}`);
    if (!mentioned) {
      fail(`docs/API.md never mentions /api/${family} — the route family is undocumented`);
    }
  }
});

check('every package.json script points at something runnable', () => {
  const packageJson = require(path.join(ROOT, 'package.json'));
  for (const [name, command] of Object.entries(packageJson.scripts || {})) {
    for (const match of String(command).matchAll(/\b((?:server\/|client\/|scripts\/)[\w./-]+\.js)\b/g)) {
      const target = path.join(ROOT, match[1]);
      if (match[1].includes('*')) continue;
      if (!fs.existsSync(target)) fail(`npm script "${name}" runs ${match[1]}, which does not exist`);
    }
  }
});

check('every endpoint the brief mandates is actually mounted', () => {
  const REQUIRED = [
    'POST /api/auth/register', 'POST /api/auth/login',
    'POST /api/auth/logout', 'GET /api/auth/me',
    'GET /api/exercises', 'GET /api/exercises/:id', 'POST /api/exercises',
    'PATCH /api/exercises/:id', 'PATCH /api/exercises/:id/publish',
    'DELETE /api/exercises/:id',
    'GET /api/exercises/:id/tests', 'POST /api/exercises/:id/tests',
    'PATCH /api/tests/:id', 'DELETE /api/tests/:id',
    'POST /api/exercises/:id/submissions', 'GET /api/submissions/me',
    'GET /api/exercises/:id/submissions', 'GET /api/submissions/:id',
    'POST /api/submissions/:id/run-tests', 'PATCH /api/submissions/:id/feedback',
    'GET /api/reports/exercises', 'GET /api/reports/submissions',
    'GET /api/reports/users',
  ];

  process.env.JWT_ACCESS_SECRET = process.env.JWT_ACCESS_SECRET || 'verify-access-secret-long-enough-for-the-check';
  process.env.JWT_REFRESH_SECRET = process.env.JWT_REFRESH_SECRET || 'verify-refresh-secret-long-enough-for-check';

  const { listRoutes, samePath } = require(path.join(ROOT, 'scripts', 'lib', 'routes'));
  const mounted = listRoutes(require(path.join(ROOT, 'server', 'src', 'app'))());

  if (mounted.length === 0) {
    fail('no routes were found at all — this check would pass for the wrong reason');
    return;
  }

  for (const entry of REQUIRED) {
    const [method, route] = entry.split(' ');
    const served = mounted.some((candidate) => candidate.method === method && samePath(candidate.path, route));
    if (!served) fail(`the brief requires ${entry}, which is not mounted`);
  }
});

check('the client talks to the server only through fetch', () => {
  const banned = [
    { pattern: /\bnew\s+XMLHttpRequest\b/, name: 'XMLHttpRequest' },
    { pattern: /\bnavigator\s*\.\s*sendBeacon\b/, name: 'navigator.sendBeacon' },
    { pattern: /\bnew\s+WebSocket\b/, name: 'WebSocket' },
    { pattern: /\bnew\s+EventSource\b/, name: 'EventSource' },
    { pattern: /\$\.ajax\b/, name: 'jQuery.ajax' },
    { pattern: /\bfrom\s+['"]axios['"]/, name: 'axios' },
  ];

  for (const file of walk(path.join(CLIENT, 'assets', 'js'), (name) => name.endsWith('.js'))) {
    const source = stripComments(fs.readFileSync(file, 'utf8'));
    for (const { pattern, name } of banned) {
      if (pattern.test(source)) {
        fail(`${relative(file)} uses ${name}; the client must reach the server through fetch only`);
      }
    }
  }

  const api = fs.readFileSync(path.join(CLIENT, 'assets', 'js', 'core', 'api.js'), 'utf8');
  if (!/\bawait\s+fetch\(|\bfetch\(`\$\{BASE\}/.test(api)) {
    fail('client/assets/js/core/api.js does not call fetch — this check would pass for the wrong reason');
  }
});

function stripComments(source) {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/(^|[^:])\/\/[^\n]*/g, '$1');
}

check('the API process cannot execute student input', () => {
  const forbidden = [
    { pattern: /\beval\s*\(/, what: 'eval(' },
    { pattern: /new\s+Function\s*\(/, what: 'new Function(' },
    { pattern: /require\(['"]node:vm['"]\)|require\(['"]vm['"]\)/, what: "require('vm')" },
    { pattern: /child_process/, what: 'child_process' },
  ];

  for (const file of walk(path.join(ROOT, 'server', 'src'), (name) => name.endsWith('.js'))) {
    const source = fs.readFileSync(file, 'utf8');
    for (const { pattern, what } of forbidden) {
      if (pattern.test(source)) {
        fail(`${relative(file)} contains ${what} — student code must never be executable in the API process`);
      }
    }
  }
});

check('the API never reaches the worker, even transitively', () => {
  const entry = require.resolve(path.join(ROOT, 'server', 'src', 'app.js'));
  const workerDir = path.join(ROOT, 'server', 'worker');

  const seen = new Set();
  const stack = [entry];
  const offenders = [];

  while (stack.length > 0) {
    const current = stack.pop();
    if (seen.has(current)) continue;
    seen.add(current);

    if (current.startsWith(workerDir + path.sep)) {
      offenders.push(relative(current));
      continue;
    }
    if (current.includes(`${path.sep}node_modules${path.sep}`)) continue;

    const source = fs.readFileSync(current, 'utf8');
    for (const match of source.matchAll(/require\(\s*['"](\.[^'"]+)['"]\s*\)/g)) {
      try {
        stack.push(require.resolve(path.resolve(path.dirname(current), match[1])));
      } catch {
      }
    }
  }

  for (const offender of offenders) {
    fail(`the API's require graph reaches ${offender} — the worker must be a separate entry point`);
  }

  if (!fs.existsSync(path.join(workerDir, 'index.js'))) {
    fail('server/worker/index.js is missing; this check would pass for the wrong reason');
  }
});

let failed = 0;
process.stdout.write('KNJudge verify\n\n');

for (const { name, fn } of checks) {
  const before = problems.length;
  try {
    fn();
  } catch (error) {
    fail(`${name} threw: ${error.message}`);
  }
  const found = problems.slice(before);

  if (found.length === 0) {
    process.stdout.write(`  [32m✓[0m ${name}\n`);
  } else {
    failed += 1;
    process.stdout.write(`  [31m✕[0m ${name}\n`);
    for (const problem of found) process.stdout.write(`      ${problem}\n`);
  }
}

if (failed === 0) {
  process.stdout.write(`\n  ${checks.length} checks passed.\n`);
} else {
  process.stdout.write(`\n  ${failed} of ${checks.length} checks failed, ${problems.length} problem(s).\n`);
  process.exitCode = 1;
}
