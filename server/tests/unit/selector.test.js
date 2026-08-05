'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { parseHtml } = require('../../src/lib/html/parser');
const { queryAll, queryFirst } = require('../../src/lib/selector/query');
const { matches } = require('../../src/lib/selector/match');
const { parseSelector, SelectorSyntaxError } = require('../../src/lib/selector/parse');

const FIXTURE = `
<!DOCTYPE html>
<html lang="fa">
<head><title>t</title></head>
<body>
  <header id="top" class="bar sticky" data-role="header">
    <nav><a href="https://a.example" class="link active">A</a><a href="/b" class="link">B</a></nav>
  </header>
  <main id="main">
    <section class="card featured">
      <h2>First</h2>
      <ul class="list">
        <li class="item">one</li>
        <li class="item selected">two</li>
        <li class="item">three</li>
        <li class="item">four</li>
      </ul>
      <form>
        <input type="text" name="q" required>
        <input type="checkbox" checked disabled>
        <button type="submit">Go</button>
      </form>
    </section>
    <section class="card"><h2>Second</h2><p>empty next</p><div></div></section>
  </main>
</body>
</html>`;

const doc = parseHtml(FIXTURE);
const count = (selector) => queryAll(doc, selector).length;

test('type, id, class and universal selectors', () => {
  assert.equal(count('li'), 4);
  assert.equal(count('#main'), 1);
  assert.equal(count('.card'), 2);
  assert.equal(count('.card.featured'), 1);
  assert.ok(count('*') > 10);
});

test('descendant and child combinators', () => {
  assert.equal(count('.card li'), 4);
  assert.equal(count('.list > li'), 4);
  assert.equal(count('#main > section'), 2);
  assert.equal(count('#main > li'), 0);
});

test('adjacent and general sibling combinators', () => {
  assert.equal(count('.item + .item'), 3);
  assert.equal(count('.selected + .item'), 1);
  assert.equal(count('.selected ~ .item'), 2);
  assert.equal(count('h2 ~ form'), 1);
});

test('attribute selectors with every operator', () => {
  assert.equal(count('[data-role]'), 1);
  assert.equal(count('[data-role=header]'), 1);
  assert.equal(count('[type="text"]'), 1);
  assert.equal(count('[href^="https"]'), 1);
  assert.equal(count('[href$="/b"]'), 1);
  assert.equal(count('[href*="example"]'), 1);
  assert.equal(count('[class~="active"]'), 1);
  assert.equal(count('[lang|="fa"]'), 1);
  assert.equal(count('[data-role="HEADER" i]'), 1);
  assert.equal(count('[data-role="HEADER"]'), 0);
});

test('structural pseudo-classes', () => {
  assert.equal(queryFirst(doc, '.list li:first-child').visibleText, 'one');
  assert.equal(queryFirst(doc, '.list li:last-child').visibleText, 'four');
  assert.equal(queryFirst(doc, '.list li:nth-child(2)').visibleText, 'two');
  assert.equal(count('.list li:nth-child(odd)'), 2);
  assert.equal(count('.list li:nth-child(even)'), 2);
  assert.equal(count('.list li:nth-child(2n+1)'), 2);
  assert.equal(queryFirst(doc, '.list li:nth-last-child(1)').visibleText, 'four');
  assert.equal(count('section:first-of-type'), 1);
  assert.equal(count('div:empty'), 1);
  assert.equal(count('html:root'), 1);
});

test('logical pseudo-classes: not, is, has', () => {
  assert.equal(count('.item:not(.selected)'), 3);
  assert.equal(count(':is(h2, button)'), 3);
  assert.equal(count('section:has(form)'), 1);
  assert.equal(count('section:has(.selected)'), 1);
});

test('state pseudo-classes read from markup', () => {
  assert.equal(count('input:checked'), 1);
  assert.equal(count('input:disabled'), 1);
  assert.equal(count('input:required'), 1);
  assert.equal(count('a:hover'), 0);
  assert.equal(count('p::before'), 0);
});

test('selector lists match the union', () => {
  assert.equal(count('h2, button'), 3);
  assert.equal(count('.nothing-here, .selected'), 1);
});

test('matches() answers for a single element', () => {
  const selected = queryFirst(doc, '.selected');
  assert.equal(matches(selected, '.item'), true);
  assert.equal(matches(selected, 'li.item.selected'), true);
  assert.equal(matches(selected, '.list > li:nth-child(2)'), true);
  assert.equal(matches(selected, '.card > li'), false);
});

test('invalid selectors raise a precise SelectorSyntaxError', () => {
  const invalid = ['', '   ', '#', '.', 'div >', 'div >> span', '[unclosed', 'a[href=]', ':nth-child(x)', ':not()', 'div..'];
  for (const selector of invalid) {
    assert.throws(
      () => parseSelector(selector),
      SelectorSyntaxError,
      `expected ${JSON.stringify(selector)} to be rejected`,
    );
  }
});

test('valid but unusual selectors parse', () => {
  const valid = [
    '*', 'a,b', 'a , b', 'div  span', 'div>span', 'a + b ~ c',
    '[data-x]', '[data-x=1]', "[data-x='1']", '[data-x="1" i]',
    ':nth-child(2n+1)', ':nth-child(-n+3)', ':not(.a)', ':is(.a, .b)',
    'div:has(> span)', '.a\\:b',
  ];
  for (const selector of valid) {
    assert.doesNotThrow(() => parseSelector(selector), `expected ${JSON.stringify(selector)} to parse`);
  }
});

test('selector matching does not blow up on deep nesting', () => {
  const deep = parseHtml(`${'<div>'.repeat(200)}<span id="deep"></span>${'</div>'.repeat(200)}`);
  assert.equal(queryAll(deep, 'div span').length, 1);
  assert.equal(queryFirst(deep, '#deep').tagName, 'span');
});

test(':has() supports relative selectors', () => {
  const relative = parseHtml(`
    <ul id="a"><li>x</li></ul>
    <ul id="b"><div><li>nested</li></div></ul>
    <section id="c"><h2>t</h2></section><p id="after">p</p>
  `);
  assert.deepEqual(queryAll(relative, 'ul:has(> li)').map((el) => el.id), ['a']);
  assert.deepEqual(queryAll(relative, 'ul:has(li)').map((el) => el.id), ['a', 'b']);
  assert.deepEqual(queryAll(relative, 'section:has(+ p)').map((el) => el.id), ['c']);
  assert.throws(() => parseSelector('> li'), SelectorSyntaxError);
});
