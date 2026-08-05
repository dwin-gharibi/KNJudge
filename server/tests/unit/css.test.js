'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { parseCss } = require('../../src/lib/css/parser');
const { Stylesheet, normaliseValue, valuesEqual, valueContains } = require('../../src/lib/css/stylesheet');

test('parses rules, selector lists and declarations', () => {
  const sheet = new Stylesheet('.a, .b { color: red; margin: 0 auto }  #c{display:flex}');
  assert.equal(sheet.rules.length, 2);
  assert.deepEqual(sheet.rules[0].selectors, ['.a', '.b']);
  assert.equal(sheet.rules[0].declarations.length, 2);
  assert.equal(sheet.valueOf('.a', 'color'), 'red');
  assert.equal(sheet.valueOf('#c', 'display'), 'flex');
});

test('comments are stripped without shifting offsets', () => {
  const sheet = new Stylesheet('/* a comment with { braces } */ .x { color: /* inline */ blue; }');
  assert.equal(sheet.rules.length, 1);
  assert.equal(sheet.valueOf('.x', 'color'), 'blue');
});

test('selector comparison ignores insignificant whitespace and case', () => {
  const sheet = new Stylesheet('.card   >   .title , DIV.box { color: red }');
  assert.ok(sheet.hasSelector('.card>.title'));
  assert.ok(sheet.hasSelector('.card > .title'));
  assert.ok(sheet.hasSelector('div.box'));
  assert.ok(!sheet.hasSelector('.card .title'));
});

test('@media rules keep their condition and are queryable', () => {
  const sheet = new Stylesheet(`
    .a { color: red }
    @media (max-width: 600px) {
      .a { color: blue }
      .b { display: none }
    }
    @media print { .a { color: black } }
  `);
  assert.deepEqual(sheet.mediaQueries().sort(), ['(max-width: 600px)', 'print'].sort());
  assert.equal(sheet.responsiveRules().length, 3);
  assert.equal(sheet.rules.filter((rule) => rule.conditions.length === 0).length, 1);
});

test('shorthand declarations satisfy their longhands', () => {
  const sheet = new Stylesheet('.x { margin: 10px; flex: 1; background: red url(a.png) }');
  assert.equal(sheet.declarationsFor('.x', 'margin-top').length, 1);
  assert.equal(sheet.declarationsFor('.x', 'margin-top')[0].viaShorthand, 'margin');
  assert.equal(sheet.declarationsFor('.x', 'flex-grow').length, 1);
  assert.equal(sheet.declarationsFor('.x', 'background-color').length, 1);
  assert.equal(sheet.declarationsFor('.x', 'color').length, 0);
});

test('!important wins over a later ordinary declaration', () => {
  const sheet = new Stylesheet('.x { color: red !important } .x { color: blue }');
  assert.ok(valuesEqual(sheet.valueOf('.x', 'color'), 'red'));
  assert.equal(normaliseValue('red'), normaliseValue('#ff0000'));
});

test('value normalisation makes equivalent values compare equal', () => {
  assert.ok(valuesEqual('#FFF', 'white'));
  assert.ok(valuesEqual('#ffffff', '#FFF'));
  assert.ok(valuesEqual('rgb(255, 0, 0)', 'red'));
  assert.ok(valuesEqual('0px', '0'));
  assert.ok(valuesEqual('  FLEX  ', 'flex'));
  assert.ok(valuesEqual('Arial ,  sans-serif', 'arial,sans-serif'));
  assert.ok(!valuesEqual('flex', 'grid'));
});

test('valueContains is word-boundary aware', () => {
  assert.ok(valueContains('1px solid black', 'solid'));
  assert.ok(valueContains('repeat(3, 1fr)', 'repeat'));
  assert.ok(!valueContains('11px solid', '1px'));
});

test('malformed CSS degrades gracefully and reports diagnostics', () => {
  const sheet = new Stylesheet('.a { color: red  .b { display: block }');
  assert.ok(Array.isArray(sheet.rules));
  const broken = new Stylesheet('.a { color red } .b {}');
  assert.ok(broken.diagnostics.some((entry) => entry.code === 'CSS_INVALID_DECLARATION'));
});

test('unterminated block does not lose the declarations inside it', () => {
  const sheet = new Stylesheet('.a { color: red; display: flex');
  assert.equal(sheet.valueOf('.a', 'display'), 'flex');
  assert.ok(sheet.diagnostics.some((entry) => entry.code === 'CSS_UNCLOSED_BLOCK'));
});

test('semicolons and braces inside strings and url() are not rule boundaries', () => {
  const sheet = new Stylesheet('.a { content: "a;b{c}"; background: url(data:image/svg+xml;base64,AAA) }');
  assert.equal(sheet.rules.length, 1);
  assert.equal(sheet.rules[0].declarations.length, 2);
});

test('@import and @font-face are captured as at-rules', () => {
  const { atRules } = parseCss('@charset "utf-8"; @import url("a.css"); @font-face { font-family: X; src: url(x.woff2) }');
  const names = atRules.map((rule) => rule.name);
  assert.ok(names.includes('import'));
  assert.ok(names.includes('font-face'));
  assert.ok(names.includes('charset'));
});

test('stats report what was parsed', () => {
  const sheet = new Stylesheet('.a{color:red} .b,.c{display:flex;gap:4px}');
  assert.equal(sheet.stats.ruleCount, 2);
  assert.equal(sheet.stats.selectorCount, 3);
  assert.equal(sheet.stats.declarationCount, 3);
});
