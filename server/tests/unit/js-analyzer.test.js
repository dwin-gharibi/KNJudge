'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { JsAnalysis, lex, extractInlineScripts } = require('../../src/lib/js/analyzer');
const { parseHtml } = require('../../src/lib/html/parser');

test('lexer separates code from strings, comments and regex literals', () => {
  const source = `
    // addEventListener in a line comment
    /* addEventListener in a block comment */
    const s = 'addEventListener in a string';
    const t = \`addEventListener in a template\`;
    const r = /addEventListener/;
    element.addEventListener('click', handler);
  `;
  const analysis = new JsAnalysis(source);
  assert.equal(analysis.countInCode(/addEventListener/), 1);
  assert.equal(analysis.testSource(/addEventListener/), true);
});

test('template literal interpolations are treated as code', () => {
  const analysis = new JsAnalysis('const x = `value: ${element.textContent}`;');
  assert.equal(analysis.testCode(/textContent/), true);
});

test('a division sign is not mistaken for a regex literal', () => {
  const analysis = new JsAnalysis('const ratio = total / count; const half = width / 2;');
  assert.equal(analysis.bracketBalance().balanced, true);
  assert.equal(analysis.countInCode(/\//), 2);
});

test('escaped quotes inside strings do not terminate them early', () => {
  const analysis = new JsAnalysis("const s = 'it\\'s here: addEventListener'; el.addEventListener('x', f);");
  assert.equal(analysis.countInCode(/addEventListener/), 1);
});

test('detects the APIs a submission actually uses', () => {
  const analysis = new JsAnalysis(`
    const el = document.querySelector('#a');
    el.classList.add('on');
    el.addEventListener('click', () => { el.textContent = 'x'; });
  `);
  const used = analysis.usedApis();
  for (const api of ['document.querySelector', 'addEventListener', 'classList.add', 'textContent', 'arrowFunction']) {
    assert.ok(used.includes(api), `expected ${api} to be detected`);
  }
  assert.ok(!used.includes('innerHTML'));
});

test('detects risky APIs', () => {
  const analysis = new JsAnalysis("eval('1+1'); document.write('x'); el.innerHTML = '<b>';");
  const risky = analysis.riskyApis();
  assert.ok(risky.includes('eval'));
  assert.ok(risky.includes('document.write'));
  assert.ok(risky.includes('innerHTML assignment'));
});

test('a risky API named only in a comment or string is not flagged', () => {
  const analysis = new JsAnalysis("// never use eval()\nconst warning = 'do not call eval(x)';");
  assert.deepEqual(analysis.riskyApis(), []);
});

test('extracts event types from addEventListener and inline handlers', () => {
  const analysis = new JsAnalysis(`
    a.addEventListener('click', f);
    b.addEventListener("submit", g);
    c.onkeydown = h;
  `);
  assert.deepEqual(analysis.eventTypes().sort(), ['click', 'keydown', 'submit']);
});

test('extracts referenced selectors', () => {
  const analysis = new JsAnalysis(`
    document.querySelector('#go');
    document.querySelectorAll('.item');
    document.getElementById('out');
  `);
  assert.deepEqual(analysis.referencedSelectors().sort(), ['#go', '#out', '.item'].sort());
});

test('bracket balance detects the common beginner mistakes', () => {
  assert.equal(new JsAnalysis('function f() { return 1; }').bracketBalance().balanced, true);
  assert.equal(new JsAnalysis('function f() { return 1;').bracketBalance().balanced, false);
  assert.equal(new JsAnalysis('f(1))').bracketBalance().balanced, false);
  assert.equal(new JsAnalysis('const s = "{{{";').bracketBalance().balanced, true);
});

test('metrics describe the shape of the code', () => {
  const metrics = new JsAnalysis(`
    // a comment
    const a = 1;
    let b = 2;
    function f() { if (a) { for (;;) { break; } } }
    const g = () => 2;
  `).metrics();
  assert.equal(metrics.declarationCount, 3);
  assert.equal(metrics.functionCount, 2);
  assert.equal(metrics.commentCount, 1);
  assert.ok(metrics.maxNestingDepth >= 3);
});

test('extractInlineScripts picks up inline scripts but skips external ones', () => {
  const doc = parseHtml(`
    <script src="external.js"></script>
    <script>const a = 1;</script>
    <script type="application/json">{"not":"js"}</script>
    <script type="module">const b = 2;</script>
  `);
  const scripts = extractInlineScripts(doc);
  assert.equal(scripts.length, 2);
  assert.match(scripts.join('\n'), /const a = 1/);
  assert.match(scripts.join('\n'), /const b = 2/);
  assert.ok(!scripts.join('\n').includes('not'));
});

test('lex() never throws on pathological input', () => {
  for (const source of ['`', '"', "'", '/*', '//', '/', '${', '`${`', '\\', 'a/*/b']) {
    assert.doesNotThrow(() => lex(source), `lexing ${JSON.stringify(source)} should not throw`);
  }
});
