'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { grade } = require('../../src/services/grader');
const { catalogue, getAssertion, validateConfig, AssertionConfigError } = require('../../src/services/grader/assertions');
const { globToRegExp } = require('../../src/services/grader/assertions.extra');

const GOOD = {
  html: `<!DOCTYPE html>
<html lang="fa" dir="rtl">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>فروشگاه</title>
</head>
<body>
  <header><nav><a href="/products">محصولات</a></nav></header>
  <main id="app" class="card">
    <h1>سبد خرید</h1>
    <h2>اقلام</h2>
    <img src="cart.png" alt="سبد خرید" width="320" height="200" srcset="cart.png 1x, cart@2x.png 2x">
    <form id="checkout" method="post">
      <label for="email">ایمیل</label>
      <input id="email" type="email" required>
      <button type="submit">پرداخت</button>
    </form>
    <table>
      <caption>اقلام</caption>
      <thead><tr><th scope="col">نام</th></tr></thead>
      <tbody><tr><td>کتاب</td></tr></tbody>
    </table>
  </main>
  <footer>تمام حقوق محفوظ است</footer>
  <script src="app.js" defer></script>
</body>
</html>`,
  css: `:root { --brand: #5b6cff; }
#app { display: flex; gap: 1rem; color: var(--brand); transition: opacity 0.2s; }
.card { padding: 1rem; }
@media (max-width: 600px) { #app { flex-direction: column; } }
@media (prefers-reduced-motion: reduce) { * { animation: none; } }
@media (prefers-color-scheme: dark) { :root { --brand: #9b5bff; } }`,
  javascript: `const items = [1, 2, 3].map((n) => n * 2);
const form = document.querySelector('#checkout');
form.addEventListener('submit', async (event) => {
  event.preventDefault();
  try {
    const response = await fetch('/api/checkout');
    const data = await response.json();
    document.querySelector('#app').textContent = String(data.total ?? 0);
  } catch (error) {
    form.textContent = 'خطا';
  }
});`,
};

const BAD = {
  html: `<!DOCTYPE html>
<html>
<head><title>x</title></head>
<body>
  <div id="app" style="color:red" onclick="doThing()">
    <h1>Title</h1>
    <h4>Skipped two levels</h4>
    <img src="a.png">
    <form method="get"><input type="password"><button></button></form>
    <a href="https://example.com" target="_blank">here</a>
    <div id="app">duplicate id</div>
    <p></p>
  </div>
  <script src="app.js"></script>
</body>
</html>`,
  css: `#app { display: block !important; margin: 10px; }
.thing { padding: 12px; }`,
  javascript: `var total = 0;
function go() { eval('1+1'); }
document.getElementById('app').innerHTML = location.hash;
if (total == '0') { console.log('loose'); }
const apiKey = "sk_live_abcdefghijklmnop1234";`,
};

function run(kind, config, sources = GOOD) {
  const report = grade(sources, [{ _id: 'x', title: kind, kind, config, weight: 1 }]);
  return report.results[0];
}

test('the catalogue offers more than a hundred judge components', () => {
  const kinds = catalogue();
  assert.ok(kinds.length >= 100, `only ${kinds.length} kinds`);

  const groups = new Set(kinds.map((kind) => kind.group));
  for (const expected of ['html', 'css', 'js', 'a11y', 'perf', 'security', 'project', 'runtime']) {
    assert.ok(groups.has(expected), `no ${expected} family`);
  }
});

test('every kind is self-describing and uniquely named', () => {
  const seen = new Set();
  for (const entry of catalogue()) {
    assert.ok(!seen.has(entry.kind), `duplicate kind: ${entry.kind}`);
    seen.add(entry.kind);

    assert.ok(entry.label?.fa && entry.label?.en, `${entry.kind} lacks a bilingual label`);
    assert.ok(entry.description?.fa && entry.description?.en, `${entry.kind} lacks a bilingual description`);
    assert.ok(Array.isArray(entry.fields), `${entry.kind} declares no fields`);

    for (const field of entry.fields) {
      assert.ok(field.name, `${entry.kind} has an unnamed field`);
      assert.ok(field.label?.fa && field.label?.en, `${entry.kind}.${field.name} lacks a bilingual label`);
    }

    const assertion = getAssertion(entry.kind);
    assert.equal(typeof assertion.validate, 'function', `${entry.kind} has no validate()`);
    assert.equal(typeof assertion.describe, 'function', `${entry.kind} has no describe()`);
    assert.equal(typeof assertion.evaluate, 'function', `${entry.kind} has no evaluate()`);
  }
});

test('a required field with no default is rejected rather than defaulted', () => {
  assert.throws(() => validateConfig('html.element-exists', {}), AssertionConfigError);
  assert.throws(() => validateConfig('project.file-exists', {}), AssertionConfigError);
  assert.throws(() => validateConfig('css.variable-defined', {}), AssertionConfigError);
});

test('unique ids', () => {
  assert.equal(run('html.unique-ids', {}).passed, true);
  const bad = run('html.unique-ids', {}, BAD);
  assert.equal(bad.passed, false);
  assert.match(bad.actual, /app/);
});

test('heading order', () => {
  assert.equal(run('html.heading-order', {}).passed, true);
  const bad = run('html.heading-order', {}, BAD);
  assert.equal(bad.passed, false);
  assert.match(bad.actual, /h1 → h4/);
});

test('semantic elements', () => {
  assert.equal(run('html.semantic-elements', { elements: ['header', 'main', 'footer'], mode: 'all' }).passed, true);
  assert.equal(run('html.semantic-elements', { elements: ['header', 'main'], mode: 'all' }, BAD).passed, false);
});

test('no inline style', () => {
  assert.equal(run('html.no-inline-style', { allowance: 0 }).passed, true);
  assert.equal(run('html.no-inline-style', { allowance: 0 }, BAD).passed, false);
});

test('element order', () => {
  assert.equal(run('html.element-order', { firstSelector: 'header', secondSelector: 'footer' }).passed, true);
  assert.equal(run('html.element-order', { firstSelector: 'footer', secondSelector: 'header' }).passed, false);
});

test('table structure', () => {
  assert.equal(run('html.table-structure', { requires: ['th', 'thead', 'tbody', 'caption', 'scope'] }).passed, true);
  assert.equal(run('html.table-structure', { requires: ['th'] }, BAD).passed, false);
});

test('meta tag', () => {
  assert.equal(run('html.meta-tag', { name: 'viewport', comparison: 'contains', value: 'width=device-width' }).passed, true);
  assert.equal(run('html.meta-tag', { name: 'description', comparison: 'non-empty' }).passed, false);
});

test('input type', () => {
  assert.equal(run('html.input-type', { selector: '#email', type: 'email' }).passed, true);
  assert.equal(run('html.input-type', { selector: '#email', type: 'text' }).passed, false);
});

test('no empty elements', () => {
  assert.equal(run('html.no-empty-elements', { selector: 'p, li' }).passed, true);
  assert.equal(run('html.no-empty-elements', { selector: 'p' }, BAD).passed, false);
});

test('responsive images', () => {
  assert.equal(run('html.responsive-images', {}).passed, true);
  assert.equal(run('html.responsive-images', {}, BAD).passed, false);
});

test('element counts compare correctly', () => {
  assert.equal(run('html.element-total', { comparison: 'at-least', count: 5 }).passed, true);
  assert.equal(run('html.element-total', { comparison: 'at-most', count: 3 }).passed, false);
});

test('custom property defined and used', () => {
  assert.equal(run('css.variable-defined', { property: '--brand', selector: ':root' }).passed, true);
  assert.equal(run('css.variable-defined', { property: '--missing' }).passed, false);

  assert.equal(run('css.variable-used', { property: '--brand', minUses: 1 }).passed, true);
  assert.equal(run('css.variable-used', { property: '--brand', minUses: 9 }).passed, false);
});

test('a property name is normalised to the -- form', () => {
  const { config } = validateConfig('css.variable-defined', { property: 'brand' });
  assert.equal(config.property, '--brand');
});

test('layout mode', () => {
  assert.equal(run('css.layout-mode', { selector: '#app', layout: 'flex', requires: ['gap'] }).passed, true);
  assert.equal(run('css.layout-mode', { selector: '#app', layout: 'grid' }).passed, false);
  assert.equal(run('css.layout-mode', { selector: '#app', layout: 'flex' }, BAD).passed, false);
});

test('no !important', () => {
  assert.equal(run('css.no-important', { allowance: 0 }).passed, true);
  assert.equal(run('css.no-important', { allowance: 0 }, BAD).passed, false);
});

test('unit usage', () => {
  assert.equal(run('css.unit-usage', { required: ['rem'], forbidden: [] }).passed, true);
  assert.equal(run('css.unit-usage', { forbidden: ['px'], required: [], allowance: 2 }).passed, true);
  assert.equal(run('css.unit-usage', { forbidden: ['px'], required: [], allowance: 0 }).passed, false);
  assert.equal(run('css.unit-usage', { forbidden: ['px'], required: [] }, BAD).passed, false);
});

test('at-rules', () => {
  assert.equal(run('css.at-rule', { rule: 'media', minCount: 3 }).passed, true);
  assert.equal(run('css.at-rule', { rule: 'keyframes', minCount: 1 }).passed, false);
});

test('transition or animation', () => {
  assert.equal(run('css.transition', { selector: '#app', kind: 'either' }).passed, true);
  assert.equal(run('css.transition', { selector: '.card', kind: 'transition' }).passed, false);
});

test('colour scheme and reduced motion', () => {
  assert.equal(run('css.colour-scheme', {}).passed, true);
  assert.equal(run('css.colour-scheme', {}, BAD).passed, false);

  assert.equal(run('css.reduced-motion', {}).passed, true);
  assert.equal(run('css.reduced-motion', {}, BAD).passed, true);
});

test('selector count by pattern', () => {
  assert.equal(run('css.selector-count', { pattern: '#app', comparison: 'at-least', count: 1 }).passed, true);
  assert.equal(run('css.selector-count', { pattern: '\\.nothing', comparison: 'at-least', count: 1 }).passed, false);
});

test('language features are counted in code, not in strings', () => {
  assert.equal(run('js.arrow-functions', { comparison: 'at-least', count: 1 }).passed, true);
  assert.equal(run('js.async-await', { comparison: 'at-least', count: 1 }).passed, true);
  assert.equal(run('js.error-handling', { comparison: 'at-least', count: 1 }).passed, true);

  assert.equal(run('js.no-var', { comparison: 'at-most', count: 0 }).passed, true);
  assert.equal(run('js.no-var', { comparison: 'at-most', count: 0 }, BAD).passed, false);
});

test('strict versus loose equality are distinguished', () => {
  assert.equal(run('js.loose-equality', { comparison: 'at-most', count: 0 }).passed, true);
  assert.equal(run('js.loose-equality', { comparison: 'at-most', count: 0 }, BAD).passed, false);
});

test('no console in finished work', () => {
  assert.equal(run('js.no-console', { comparison: 'at-most', count: 0 }).passed, true);
  assert.equal(run('js.no-console', { comparison: 'at-most', count: 0 }, BAD).passed, false);
});

test('array methods', () => {
  assert.equal(run('js.array-method', { methods: ['map'], mode: 'all' }).passed, true);
  assert.equal(run('js.array-method', { methods: ['reduce'], mode: 'all' }).passed, false);
  assert.equal(run('js.array-method', { methods: ['map', 'reduce'], mode: 'any' }).passed, true);
});

test('DOM query methods, required and forbidden', () => {
  assert.equal(run('js.dom-query', { required: ['querySelector'], forbidden: ['getElementById'] }).passed, true);
  assert.equal(run('js.dom-query', { required: ['querySelector'], forbidden: ['getElementById'] }, BAD).passed, false);
});

test('structural metrics', () => {
  assert.equal(run('js.function-count', { comparison: 'at-least', count: 1 }).passed, true);
  assert.equal(run('js.line-count', { comparison: 'at-most', count: 500 }).passed, true);
  assert.equal(run('js.nesting-depth', { comparison: 'at-most', count: 10 }).passed, true);
});

test('optional chaining and nullish coalescing', () => {
  assert.equal(run('js.nullish-coalescing', { comparison: 'at-least', count: 1 }).passed, true);
  assert.equal(run('js.optional-chaining', { comparison: 'at-least', count: 1 }).passed, false);
});

test('images have alt text', () => {
  assert.equal(run('a11y.image-alt', {}).passed, true);
  assert.equal(run('a11y.image-alt', {}, BAD).passed, false);
});

test('form fields are labelled', () => {
  assert.equal(run('a11y.form-labels', {}).passed, true);
  assert.equal(run('a11y.form-labels', {}, BAD).passed, false);
});

test('document language', () => {
  assert.equal(run('a11y.document-language', { expected: 'fa', requireDir: true }).passed, true);
  assert.equal(run('a11y.document-language', { expected: '', requireDir: false }, BAD).passed, false);
});

test('landmarks, and exactly one main', () => {
  assert.equal(run('a11y.landmarks', { required: ['main', 'header', 'footer'] }).passed, true);
  assert.equal(run('a11y.landmarks', { required: ['main'] }, BAD).passed, false);

  const twoMains = run('a11y.landmarks', { required: ['main'] }, {
    ...GOOD,
    html: '<html lang="en"><body><main>a</main><main>b</main></body></html>',
  });
  assert.equal(twoMains.passed, false);
  assert.match(twoMains.actual, /exactly one/);
});

test('link text is meaningful', () => {
  assert.equal(run('a11y.link-text', {}).passed, true);
  const bad = run('a11y.link-text', {}, BAD);
  assert.equal(bad.passed, false);
});

test('buttons have an accessible name', () => {
  assert.equal(run('a11y.button-name', {}).passed, true);
  assert.equal(run('a11y.button-name', {}, BAD).passed, false);
});

test('no positive tabindex', () => {
  assert.equal(run('a11y.no-positive-tabindex', {}).passed, true);
  const bad = run('a11y.no-positive-tabindex', {}, {
    ...GOOD, html: '<html lang="en"><body><div tabindex="5">x</div></body></html>',
  });
  assert.equal(bad.passed, false);
});

test('size budgets', () => {
  assert.equal(run('perf.html-size', { comparison: 'at-most', count: 100_000 }).passed, true);
  assert.equal(run('perf.css-size', { comparison: 'at-most', count: 10 }).passed, false);
  assert.equal(run('perf.dom-nodes', { comparison: 'at-most', count: 1000 }).passed, true);
});

test('images declare dimensions', () => {
  assert.equal(run('perf.image-dimensions', {}).passed, true);
  assert.equal(run('perf.image-dimensions', {}, BAD).passed, false);
});

test('scripts do not block parsing', () => {
  assert.equal(run('perf.script-loading', {}).passed, true);
  const blocking = run('perf.script-loading', {}, {
    ...GOOD,
    html: '<html lang="en"><head><script src="a.js"></script></head><body>x</body></html>',
  });
  assert.equal(blocking.passed, false);
});

test('no inline event handlers', () => {
  assert.equal(run('security.no-inline-handlers', {}).passed, true);
  const bad = run('security.no-inline-handlers', {}, BAD);
  assert.equal(bad.passed, false);
  assert.match(JSON.stringify(bad.evidence), /onclick/);
});

test('no innerHTML assignment', () => {
  assert.equal(run('security.no-innerhtml', { allowance: 0 }).passed, true);
  assert.equal(run('security.no-innerhtml', { allowance: 0 }, BAD).passed, false);
});

test('external links carry rel=noopener', () => {
  assert.equal(run('security.external-link-rel', {}).passed, true);
  assert.equal(run('security.external-link-rel', {}, BAD).passed, false);
});

test('no eval', () => {
  assert.equal(run('security.no-eval', {}).passed, true);
  assert.equal(run('security.no-eval', {}, BAD).passed, false);
});

test('no credentials in the source', () => {
  assert.equal(run('security.no-secrets', {}).passed, true);
  const bad = run('security.no-secrets', {}, BAD);
  assert.equal(bad.passed, false);
  assert.match(bad.actual, /API key/i);
});

test('a password form uses POST', () => {
  assert.equal(run('security.form-method', {}).passed, true);
  assert.equal(run('security.form-method', {}, BAD).passed, false);
});

function runProject(kind, config, files) {
  const report = grade(
    { html: '', css: '', javascript: '' },
    [{ _id: 'p', title: kind, kind, config, weight: 1 }],
    { files },
  );
  return report.results[0];
}

const PROJECT = {
  'index.html': Buffer.from('<!DOCTYPE html><html lang="fa"><body></body></html>'),
  'src/app.js': Buffer.from('export const go = () => {};'),
  'src/components/card.js': Buffer.from('export const Card = () => null;'),
  'package.json': Buffer.from(JSON.stringify({
    name: 'project', version: '1.0.0', scripts: { test: 'jest' }, dependencies: { lodash: '^4' },
  })),
  'README.md': Buffer.from('# پروژه'),
};

test('file existence and absence', () => {
  assert.equal(runProject('project.file-exists', { path: 'index.html', mustExist: true }, PROJECT).passed, true);
  assert.equal(runProject('project.file-exists', { path: 'src/**/*.js', mustExist: true }, PROJECT).passed, true);
  assert.equal(runProject('project.file-exists', { path: 'missing.txt', mustExist: true }, PROJECT).passed, false);
  assert.equal(runProject('project.file-exists', { path: '**/*.exe', mustExist: false }, PROJECT).passed, true);
});

test('file content', () => {
  assert.equal(runProject('project.file-content', {
    path: 'README.md', comparison: 'contains', value: 'پروژه',
  }, PROJECT).passed, true);

  assert.equal(runProject('project.file-content', {
    path: 'README.md', comparison: 'contains', value: 'nothing like this',
  }, PROJECT).passed, false);
});

test('package.json fields', () => {
  assert.equal(runProject('project.package-field', {
    field: 'scripts.test', comparison: 'equals', value: 'jest',
  }, PROJECT).passed, true);

  assert.equal(runProject('project.package-field', {
    field: 'dependencies.lodash', comparison: 'non-empty',
  }, PROJECT).passed, true);

  assert.equal(runProject('project.package-field', {
    field: 'scripts.build', comparison: 'non-empty',
  }, PROJECT).passed, false);
});

test('directory existence and file counts', () => {
  assert.equal(runProject('project.directory-exists', { path: 'src' }, PROJECT).passed, true);
  assert.equal(runProject('project.directory-exists', { path: 'test' }, PROJECT).passed, false);

  assert.equal(runProject('project.file-count', {
    glob: 'src/**/*.js', comparison: 'equals', count: 2,
  }, PROJECT).passed, true);
});

test('build artefacts are refused', () => {
  assert.equal(runProject('project.no-artifacts', {
    forbidden: ['node_modules/**', '.git/**'],
  }, PROJECT).passed, true);

  const dirty = { ...PROJECT, 'node_modules/lodash/index.js': Buffer.from('x') };
  assert.equal(runProject('project.no-artifacts', {
    forbidden: ['node_modules/**'],
  }, dirty).passed, false);
});

test('a wrapping folder is diagnosed by name', () => {
  const wrapped = { 'my-project/index.html': Buffer.from('<html></html>') };
  const result = runProject('project.entrypoint', { path: 'index.html' }, wrapped);

  assert.equal(result.passed, false);
  assert.match(result.actual, /wrapping folder/);
});

test('a project assertion on a three-pane submission says so', () => {
  const result = run('project.file-exists', { path: 'index.html', mustExist: true });
  assert.equal(result.skipped, true);
  assert.match(result.actual, /not a project archive/);
});

test('glob matching handles depth, segments and literals', () => {
  assert.equal(globToRegExp('*.js').test('app.js'), true);
  assert.equal(globToRegExp('*.js').test('src/app.js'), false, '* must not cross a directory boundary');

  assert.equal(globToRegExp('**/*.js').test('src/deep/app.js'), true);
  assert.equal(globToRegExp('**/*.js').test('app.js'), true, '** must also match zero directories');

  assert.equal(globToRegExp('src/**').test('src/a/b.js'), true);
  assert.equal(globToRegExp('file?.txt').test('file1.txt'), true);
  assert.equal(globToRegExp('file?.txt').test('file12.txt'), false);

  assert.equal(globToRegExp('a.js').test('axjs'), false);
});
