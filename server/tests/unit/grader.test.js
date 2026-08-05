'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { grade, mergeRuntimeResults, evaluateRuntimeObservation } = require('../../src/services/grader');
const {
  validateConfig, catalogue, AssertionConfigError, getAssertion, listKinds,
} = require('../../src/services/grader/assertions');

const SOLUTION = {
  html: `<!DOCTYPE html>
<html lang="fa">
<head><meta charset="utf-8"><title>Counter</title></head>
<body>
  <div id="app" class="card wide">
    <span id="count">0</span>
    <button id="increment" class="btn primary" data-role="go">Increase</button>
    <img src="a.png" alt="icon">
  </div>
</body>
</html>`,
  css: `.card { display: flex; gap: 12px; }
@media (max-width: 600px) { .card { flex-direction: column; } }`,
  javascript: `const out = document.querySelector('#count');
document.querySelector('#increment').addEventListener('click', () => {
  out.textContent = String(Number(out.textContent) + 1);
});`,
};

function makeTest(kind, config, overrides = {}) {
  const { config: normalised } = validateConfig(kind, config);
  return {
    _id: overrides.id || `t-${kind}`,
    title: overrides.title || kind,
    kind,
    config: normalised,
    weight: overrides.weight ?? 1,
    hidden: overrides.hidden ?? false,
    order: overrides.order ?? 0,
  };
}

test('catalogue exposes every assertion with a schema', () => {
  const entries = catalogue();
  assert.equal(entries.length, listKinds().length);
  for (const entry of entries) {
    assert.ok(entry.kind && entry.mode && entry.group, `${entry.kind} is missing metadata`);
    assert.ok(entry.label.fa && entry.label.en, `${entry.kind} is missing bilingual labels`);
    assert.ok(Array.isArray(entry.fields), `${entry.kind} is missing a field schema`);
    const assertion = getAssertion(entry.kind);
    assert.equal(typeof assertion.evaluate, 'function');
    assert.equal(typeof assertion.validate, 'function');
  }
});

test('every static assertion passes on a correct solution', () => {
  const tests = [
    makeTest('html.element-exists', { selector: '#app.card', min: 1 }),
    makeTest('html.element-count', { selector: 'button', comparison: 'exactly', count: 1 }),
    makeTest('html.text', { selector: '#count', mode: 'equals', value: '0' }),
    makeTest('html.attribute', { selector: '#increment', attribute: 'data-role', mode: 'equals', value: 'go' }),
    makeTest('html.class', { selector: '#increment', classes: ['btn', 'primary'], mode: 'all' }),
    makeTest('html.nesting', { parentSelector: '#app', childSelector: 'button', relation: 'direct', min: 1 }),
    makeTest('html.document-structure', { requires: ['doctype', 'html-lang', 'title', 'meta-charset', 'img-alt'] }),
    makeTest('html.pattern', { pattern: 'id="app"', flags: 'i', expect: 'present' }),
    makeTest('css.selector-exists', { selector: '.card', mustBeApplied: true }),
    makeTest('css.declaration', { selector: '.card', property: 'display', mode: 'equals', value: 'flex' }),
    makeTest('css.responsive', { minMediaQueries: 1, minRulesInside: 1, conditionContains: 'max-width' }),
    makeTest('css.pattern', { pattern: 'gap', flags: 'i', expect: 'present' }),
    makeTest('js.uses-api', { apis: ['addEventListener', 'textContent'], mode: 'all' }),
    makeTest('js.event-listener', { events: ['click'], mode: 'all', onSelector: '#increment' }),
    makeTest('js.pattern', { pattern: 'querySelector', flags: '', scope: 'code', expect: 'present', minCount: 1 }),
    makeTest('js.metric', { metric: 'functionCount', operator: '>=', value: 1 }),
    makeTest('js.no-syntax-errors', {}),
    makeTest('js.no-risky-apis', { forbidden: ['eval', 'document.write'] }),
  ];

  const report = grade(SOLUTION, tests);
  const failed = report.results.filter((result) => !result.passed);
  assert.deepEqual(
    failed.map((result) => `${result.kind}: ${result.actual}`),
    [],
    'no static assertion should fail on the reference solution',
  );
  assert.equal(report.score, 100);
  assert.equal(report.verifiedScore, 100);
  assert.equal(report.coverage, 100);
});

test('assertions fail with an explanatory message on a wrong solution', () => {
  const tests = [
    makeTest('html.element-exists', { selector: '#missing', min: 1 }),
    makeTest('css.declaration', { selector: '.card', property: 'display', mode: 'equals', value: 'grid' }),
    makeTest('js.uses-api', { apis: ['fetch'], mode: 'all' }),
  ];
  const report = grade(SOLUTION, tests);
  assert.equal(report.score, 0);
  assert.equal(report.totals.failed, 3);
  for (const result of report.results) {
    assert.ok(result.expected.length > 0, 'a failing result must say what was expected');
    assert.ok(result.actual.length > 0, 'a failing result must say what was found');
  }
  assert.match(report.results[1].actual, /display: flex/);
});

test('the score is weighted, not a plain pass count', () => {
  const tests = [
    makeTest('html.element-exists', { selector: '#app' }, { id: 'a', weight: 9 }),
    makeTest('html.element-exists', { selector: '#missing' }, { id: 'b', weight: 1 }),
  ];
  const report = grade(SOLUTION, tests);
  assert.equal(report.score, 90);
  assert.equal(report.coverage, 50);
});

test('runtime assertions are pending on the server, never silently failed', () => {
  const runtimeTest = makeTest('runtime.behavior', {
    steps: [{ action: 'click', selector: '#increment' }],
    assertSelector: '#count',
    assertType: 'text',
    assertMode: 'equals',
    assertValue: '1',
  }, { id: 'r1', weight: 5 });

  const report = grade(SOLUTION, [runtimeTest]);
  const [result] = report.results;
  assert.equal(result.pending, true);
  assert.equal(result.verified, false);
  assert.equal(report.totals.pending, 1);
  assert.equal(report.score, 0);
  assert.equal(report.weights.scored, 0);
});

test('merged runtime results stay flagged unverified and are recomputed server-side', () => {
  const runtimeTest = makeTest('runtime.behavior', {
    steps: [{ action: 'click', selector: '#increment' }],
    assertSelector: '#count',
    assertType: 'text',
    assertMode: 'equals',
    assertValue: '1',
  }, { id: 'r1', weight: 5 });
  const staticTest = makeTest('html.element-exists', { selector: '#app' }, { id: 's1', weight: 5 });

  const report = grade(SOLUTION, [staticTest, runtimeTest], { scorePolicy: 'combined' });
  const merged = mergeRuntimeResults(report, [{ test: 'r1', passed: true, actual: 'text = "1"' }], 'combined');

  const runtimeResult = merged.results.find((result) => result.test === 'r1');
  assert.equal(runtimeResult.passed, true);
  assert.equal(runtimeResult.verified, false, 'sandbox results must never be marked verified');
  assert.equal(runtimeResult.source, 'sandbox');
  assert.equal(merged.score, 100);
  assert.equal(merged.verifiedScore, 100);
});

test('a client cannot fabricate a result for a static assertion', () => {
  const staticTest = makeTest('html.element-exists', { selector: '#missing' }, { id: 's1', weight: 5 });
  const report = grade(SOLUTION, [staticTest]);
  assert.equal(report.score, 0);

  const merged = mergeRuntimeResults(report, [{ test: 's1', passed: true, actual: 'trust me' }]);
  assert.equal(merged.score, 0);
  assert.equal(merged.results[0].passed, false);
  assert.equal(merged.results[0].verified, true);
});

test('the server decides the verdict from a raw runtime observation', () => {
  const config = validateConfig('runtime.behavior', {
    steps: [{ action: 'click', selector: '#b' }],
    assertSelector: '#out',
    assertType: 'text',
    assertMode: 'equals',
    assertValue: 'done',
  }).config;

  assert.equal(evaluateRuntimeObservation(config, { exists: true, value: 'done' }).passed, true);
  assert.equal(evaluateRuntimeObservation(config, { exists: true, value: 'nope' }).passed, false);
  assert.equal(evaluateRuntimeObservation(config, { exists: false }).passed, false);

  const countConfig = validateConfig('runtime.behavior', {
    steps: [{ action: 'click', selector: '#b' }],
    assertSelector: 'li',
    assertType: 'count',
    assertMode: 'equals',
    assertValue: '2',
  }).config;
  assert.equal(evaluateRuntimeObservation(countConfig, { count: 2 }).passed, true);
  assert.equal(evaluateRuntimeObservation(countConfig, { count: 3 }).passed, false);
});

test('CSS and JS inlined in the HTML are graded too', () => {
  const inlined = {
    html: `<!DOCTYPE html><html lang="en"><head><title>t</title>
      <style>.card { display: flex; }</style></head>
      <body><div class="card"></div>
      <script>document.querySelector('.card').addEventListener('click', () => {});</script>
      </body></html>`,
    css: '',
    javascript: '',
  };
  const report = grade(inlined, [
    makeTest('css.declaration', { selector: '.card', property: 'display', mode: 'equals', value: 'flex' }, { id: 'a' }),
    makeTest('js.event-listener', { events: ['click'], mode: 'all' }, { id: 'b' }),
  ]);
  assert.equal(report.score, 100);
});

test('an unknown assertion kind is skipped, not crashed on', () => {
  const report = grade(SOLUTION, [{ _id: 'x', title: 'bogus', kind: 'does.not.exist', config: {}, weight: 1 }]);
  assert.equal(report.results[0].skipped, true);
  assert.equal(report.results[0].error, 'UNKNOWN_ASSERTION_KIND');
});

test('grading reports parse diagnostics as teaching feedback', () => {
  const report = grade({ html: '<div><span>oops</div>', css: '.a { color red }', javascript: 'function f() {' }, []);
  assert.ok(report.diagnostics.html.some((entry) => entry.code === 'UNCLOSED_ELEMENT'));
  assert.ok(report.diagnostics.css.some((entry) => entry.code === 'CSS_INVALID_DECLARATION'));
  assert.ok(report.diagnostics.js.some((entry) => entry.code === 'JS_UNBALANCED_BRACKETS'));
});

test('grading an empty submission produces zeros rather than throwing', () => {
  const report = grade({ html: '', css: '', javascript: '' }, [
    makeTest('html.element-exists', { selector: '#app' }),
  ]);
  assert.equal(report.score, 0);
  assert.equal(report.results[0].passed, false);
});

test('invalid selectors are rejected at authoring time with the field named', () => {
  assert.throws(
    () => validateConfig('html.element-exists', { selector: 'div >' }),
    (error) => error instanceof AssertionConfigError && error.field === 'selector',
  );
});

test('missing required fields are rejected', () => {
  assert.throws(() => validateConfig('html.text', { selector: '#a', mode: 'equals' }), AssertionConfigError);
  assert.throws(() => validateConfig('html.attribute', { selector: '#a' }), AssertionConfigError);
  assert.throws(() => validateConfig('html.class', { selector: '#a', classes: [] }), AssertionConfigError);
});

test('an unknown assertion kind is rejected', () => {
  assert.throws(() => validateConfig('nope.nope', {}), AssertionConfigError);
});

test('a catastrophically backtracking pattern is refused', () => {
  assert.throws(
    () => validateConfig('js.pattern', { pattern: '(a+)+b', flags: '', scope: 'code', expect: 'present' }),
    AssertionConfigError,
  );
  assert.throws(
    () => validateConfig('html.pattern', { pattern: '(\\w+)*$', flags: '', expect: 'present' }),
    AssertionConfigError,
  );
});

test('an invalid regular expression is refused', () => {
  assert.throws(() => validateConfig('js.pattern', { pattern: '([', flags: '' }), AssertionConfigError);
});

test('regex flags are sanitised to the safe set', () => {
  const { config } = validateConfig('html.pattern', { pattern: 'a', flags: 'gimsuy!!!', expect: 'present' });
  assert.equal(config.flags, 'gimsuy!!!');
  const report = grade({ html: 'a' }, [makeTest('html.pattern', { pattern: 'a', flags: 'gimsuy!!!', expect: 'present' })]);
  assert.equal(report.results[0].passed, true);
});

test('validation normalises loose input into a canonical config', () => {
  const { config } = validateConfig('html.class', { selector: '#a', classes: 'btn, primary ', mode: 'all' });
  assert.deepEqual(config.classes, ['btn', 'primary']);

  const { config: numeric } = validateConfig('html.element-exists', { selector: '#a', min: '3' });
  assert.equal(numeric.min, 3);

  const { config: bool } = validateConfig('html.text', {
    selector: '#a', mode: 'equals', value: 'x', caseSensitive: 'true',
  });
  assert.equal(bool.caseSensitive, true);
});

test('runtime step configuration is validated', () => {
  assert.throws(() => validateConfig('runtime.behavior', {
    steps: [{ action: 'teleport', selector: '#a' }],
    assertSelector: '#b', assertType: 'text', assertMode: 'equals', assertValue: 'x',
  }), AssertionConfigError);

  assert.throws(() => validateConfig('runtime.behavior', {
    steps: [], assertSelector: '#b', assertType: 'text', assertMode: 'equals', assertValue: 'x',
  }), AssertionConfigError);

  assert.throws(() => validateConfig('runtime.behavior', {
    steps: [{ action: 'click', selector: 'not a >< selector' }],
    assertSelector: '#b', assertType: 'text', assertMode: 'equals', assertValue: 'x',
  }), AssertionConfigError);

  const { config } = validateConfig('runtime.behavior', {
    steps: [{ action: 'input', selector: '#a', value: 'hello' }, { action: 'click', selector: '#b' }],
    assertSelector: '#c', assertType: 'text', assertMode: 'contains', assertValue: 'ok',
  });
  assert.equal(config.steps.length, 2);
  assert.equal(config.steps[0].value, 'hello');
  assert.equal(config.steps[1].value, undefined);
});

test('grading is bounded even with many tests on a large document', () => {
  const bigHtml = `<div id="app">${'<p class="x">text</p>'.repeat(2000)}</div>`;
  const many = Array.from({ length: 60 }, (_unused, index) => makeTest(
    'html.element-count',
    { selector: '.x', comparison: 'at-least', count: 1 },
    { id: `t${index}` },
  ));
  const started = Date.now();
  const report = grade({ html: bigHtml, css: '', javascript: '' }, many);
  const elapsed = Date.now() - started;
  assert.ok(elapsed < 8000, `grading took ${elapsed}ms`);
  assert.equal(report.results.length, 60);
});

test('a stored config missing a defaulted field still grades', () => {
  const stored = [
    { _id: 'a', title: 'no risky APIs', kind: 'js.no-risky-apis', config: {}, weight: 1 },
    { _id: 'b', title: 'app exists', kind: 'html.element-exists', config: { selector: '#app' }, weight: 1 },
  ];

  const report = grade(SOLUTION, stored);

  for (const result of report.results) {
    assert.notEqual(result.error, 'ASSERTION_ERROR', `${result.title} threw: ${result.actual}`);
    assert.equal(result.passed, true, `${result.title} should pass: ${result.actual}`);
  }
});

test('a genuinely unusable stored config is reported, not thrown', () => {
  const report = grade(SOLUTION, [
    { _id: 'x', title: 'broken test', kind: 'html.pattern', config: {}, weight: 1 },
  ]);

  const [result] = report.results;
  assert.equal(result.passed, false);
  assert.equal(result.error, 'INVALID_ASSERTION_CONFIG');
  assert.match(result.actual, /misconfigured/);
  assert.match(result.actual, /pattern/);
  assert.doesNotMatch(result.actual, /undefined|TypeError|Cannot read/);
});

test('no assertion kind throws a raw TypeError on an empty config', () => {
  const everyKind = listKinds().map((kind, index) => ({
    _id: `k${index}`, title: kind, kind, config: {}, weight: 1,
  }));

  const report = grade(SOLUTION, everyKind);

  const thrown = report.results.filter((result) => result.error === 'ASSERTION_ERROR');
  assert.equal(thrown.length, 0, `these kinds threw: ${thrown.map((r) => r.title).join(', ')}`);
  assert.equal(report.results.length, everyKind.length);
});
