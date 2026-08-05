'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { parseJUnit, toJUnit, decodeEntities } = require('../../worker/reporters/junit');
const { parseTap, toTap } = require('../../worker/reporters/tap');

test('a plain JUnit report is read', () => {
  const cases = parseJUnit(`<?xml version="1.0"?>
<testsuites>
  <testsuite name="cart" tests="3" failures="1">
    <testcase name="adds an item" classname="cart" time="0.012"/>
    <testcase name="removes an item" classname="cart" time="0.004">
      <failure message="expected 0 to equal 1">at cart.test.js:14</failure>
    </testcase>
    <testcase name="clears" classname="cart" time="0"><skipped/></testcase>
  </testsuite>
</testsuites>`);

  assert.equal(cases.length, 3);
  assert.equal(cases[0].passed, true);
  assert.equal(cases[0].durationMs, 12);

  assert.equal(cases[1].passed, false);
  assert.equal(cases[1].message, 'expected 0 to equal 1');
  assert.match(cases[1].detail, /cart\.test\.js:14/);

  assert.equal(cases[2].skipped, true);
  assert.equal(cases[2].passed, false);
});

test('self-closing and paired testcase elements both parse', () => {
  const cases = parseJUnit(`<testsuite>
    <testcase name="a"/>
    <testcase name="b"></testcase>
  </testsuite>`);
  assert.deepEqual(cases.map((c) => c.name), ['a', 'b']);
  assert.ok(cases.every((c) => c.passed));
});

test('an <error> element counts as a failure', () => {
  const [testCase] = parseJUnit(`<testsuite><testcase name="boom">
    <error message="TypeError: undefined is not a function">stack…</error>
  </testcase></testsuite>`);
  assert.equal(testCase.passed, false);
  assert.match(testCase.message, /TypeError/);
});

test('CDATA and entities in failure text are decoded', () => {
  const [testCase] = parseJUnit(`<testsuite><testcase name="x">
    <failure message="expected &lt;div&gt; &amp; got &quot;span&quot;"><![CDATA[
      <div class="a"> & more
    ]]></failure>
  </testcase></testsuite>`);

  assert.equal(testCase.message, 'expected <div> & got "span"');
  assert.match(testCase.detail, /<div class="a"> & more/);
});

test('nested suites are flattened', () => {
  const cases = parseJUnit(`<testsuites>
    <testsuite name="outer">
      <testsuite name="inner"><testcase name="deep"/></testsuite>
      <testcase name="shallow"/>
    </testsuite>
  </testsuites>`);
  assert.deepEqual(cases.map((c) => c.name).sort(), ['deep', 'shallow']);
});

test('an empty but valid suite is not an error', () => {
  assert.deepEqual(parseJUnit('<testsuites></testsuites>'), []);
});

test('output that is not a report is rejected', () => {
  assert.throws(() => parseJUnit('Error: could not find module'), /not a JUnit/);
});

test('entity decoding does not double-decode', () => {
  assert.equal(decodeEntities('&amp;lt;script&amp;gt;'), '&lt;script&gt;');
});

test('JUnit output round-trips through the reader', () => {
  const original = [
    { name: 'passes', classname: 'suite', passed: true, skipped: false, durationMs: 5 },
    { name: 'fails', classname: 'suite', passed: false, skipped: false, message: 'nope', detail: 'a < b & c', durationMs: 9 },
    { name: 'skips', classname: 'suite', passed: false, skipped: true, durationMs: 0 },
  ];

  const back = parseJUnit(toJUnit('suite', original));
  assert.equal(back.length, 3);
  assert.equal(back[0].passed, true);
  assert.equal(back[1].passed, false);
  assert.equal(back[1].message, 'nope');
  assert.match(back[1].detail, /a < b & c/);
  assert.equal(back[2].skipped, true);
});

test('a plain TAP stream is read', () => {
  const cases = parseTap(`TAP version 13
1..3
ok 1 - adds an item
not ok 2 - removes an item
ok 3 - clears # SKIP not implemented`);

  assert.equal(cases.length, 3);
  assert.equal(cases[0].passed, true);
  assert.equal(cases[1].passed, false);
  assert.equal(cases[2].skipped, true);
  assert.equal(cases[2].message, 'not implemented');
});

test('a YAML diagnostic block attaches to its test', () => {
  const [, failing] = parseTap(`1..2
ok 1 - fine
not ok 2 - broken
  ---
  error: 'expected 3 to equal 4'
  duration_ms: 17.5
  code: 'ERR_ASSERTION'
  ...`);

  assert.equal(failing.passed, false);
  assert.equal(failing.durationMs, 18);
  assert.match(failing.message, /expected 3 to equal 4/);
  assert.match(failing.detail, /ERR_ASSERTION/);
});

test('subtests are namespaced under their parent', () => {
  const cases = parseTap(`TAP version 13
    ok 1 - is truthy
    ok 2 - is defined
    1..2
ok 1 - cart
    not ok 1 - is empty
    1..1
not ok 2 - basket`);

  const names = cases.map((testCase) => testCase.name);
  assert.ok(names.some((name) => name.includes('>')), `no subtest was namespaced: ${names.join(', ')}`);
  assert.equal(cases.find((c) => c.name === 'basket')?.passed, false);
});

test('TODO is treated as skipped, not as a pass', () => {
  const [testCase] = parseTap('ok 1 - unfinished # TODO write this');
  assert.equal(testCase.skipped, true);
});

test('comments and unknown lines are ignored', () => {
  const cases = parseTap(`# a comment
ok 1 - real
random noise that is not TAP
ok 2 - also real`);
  assert.equal(cases.length, 2);
});

test('a description containing "ok" is not mistaken for a point', () => {
  const cases = parseTap(`1..2
ok 1 - the cookie is ok
not ok 2 - not ok when empty`);
  assert.equal(cases.length, 2);
  assert.equal(cases[0].passed, true);
  assert.equal(cases[1].passed, false);
});

test('TAP output round-trips through the reader', () => {
  const original = [
    { name: 'passes', passed: true, skipped: false, durationMs: 3 },
    { name: 'fails', passed: false, skipped: false, message: 'nope', durationMs: 7 },
    { name: 'skips', passed: false, skipped: true, durationMs: 0 },
  ];

  const back = parseTap(toTap(original));
  assert.equal(back.length, 3);
  assert.equal(back[0].passed, true);
  assert.equal(back[1].passed, false);
  assert.equal(back[2].skipped, true);
});

test('empty input yields no cases rather than throwing', () => {
  assert.deepEqual(parseTap(''), []);
  assert.deepEqual(parseTap('TAP version 13\n1..0\n'), []);
});
