'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { diffLines, toHunks, toLines } = require('../../src/lib/text/diff');

const types = (ops) => ops.map((op) => op.type).join(' ');
const texts = (ops, type) => ops.filter((op) => op.type === type).map((op) => op.text);

test('a trailing newline does not become a phantom line', () => {
  assert.deepEqual(toLines('a\nb\n'), ['a', 'b']);
  assert.deepEqual(toLines('a\nb'), ['a', 'b']);
  assert.deepEqual(toLines(''), []);
  assert.deepEqual(toLines('\n'), ['']);
});

test('CRLF and CR line endings are normalised', () => {
  assert.deepEqual(toLines('a\r\nb\r\n'), ['a', 'b']);
  assert.deepEqual(toLines('a\rb'), ['a', 'b']);
});

test('a file that only changed its line endings shows no diff', () => {
  const { stats } = diffLines('a\nb\nc\n', 'a\r\nb\r\nc\r\n');
  assert.equal(stats.added, 0);
  assert.equal(stats.removed, 0);
});

test('identical texts produce no changes', () => {
  const { ops, stats } = diffLines('one\ntwo\nthree', 'one\ntwo\nthree');
  assert.equal(types(ops), 'equal equal equal');
  assert.deepEqual(stats, { added: 0, removed: 0, unchanged: 3 });
});

test('a single changed line is reported as one delete and one insert', () => {
  const { ops, stats } = diffLines('one\ntwo\nthree', 'one\nTWO\nthree');

  assert.deepEqual(texts(ops, 'delete'), ['two']);
  assert.deepEqual(texts(ops, 'insert'), ['TWO']);
  assert.deepEqual(stats, { added: 1, removed: 1, unchanged: 2 });
});

test('an inserted line leaves the surrounding lines untouched', () => {
  const { ops, stats } = diffLines('a\nc', 'a\nb\nc');

  assert.equal(types(ops), 'equal insert equal');
  assert.deepEqual(stats, { added: 1, removed: 0, unchanged: 2 });
});

test('a deleted line is reported as a deletion, not a rewrite', () => {
  const { stats } = diffLines('a\nb\nc', 'a\nc');
  assert.deepEqual(stats, { added: 0, removed: 1, unchanged: 2 });
});

test('line numbers follow both sides independently', () => {
  const { ops } = diffLines('a\nc\nd', 'a\nb\nc\nd');
  const inserted = ops.find((op) => op.type === 'insert');
  assert.equal(inserted.leftLine, null);
  assert.equal(inserted.rightLine, 2);
  const c = ops.find((op) => op.text === 'c');
  assert.equal(c.leftLine, 2);
  assert.equal(c.rightLine, 3);
});

test('a common prefix and suffix survive a change in the middle', () => {
  const before = ['h1', 'h2', 'h3', 'old', 't1', 't2', 't3'].join('\n');
  const after = ['h1', 'h2', 'h3', 'new', 't1', 't2', 't3'].join('\n');

  const { ops, stats } = diffLines(before, after);

  assert.deepEqual(stats, { added: 1, removed: 1, unchanged: 6 });
  assert.equal(ops[0].text, 'h1');
  assert.equal(ops[ops.length - 1].text, 't3');
});

test('an empty file against a full one is all insertions', () => {
  const { stats } = diffLines('', 'a\nb\nc');
  assert.deepEqual(stats, { added: 3, removed: 0, unchanged: 0 });
});

test('a full file against an empty one is all deletions', () => {
  const { stats } = diffLines('a\nb\nc', '');
  assert.deepEqual(stats, { added: 0, removed: 3, unchanged: 0 });
});

test('a reordered block keeps the lines that did not move', () => {
  const { stats } = diffLines('a\nb\nc\nd', 'a\nc\nb\nd');
  assert.equal(stats.unchanged, 3);
  assert.equal(stats.added, 1);
  assert.equal(stats.removed, 1);
});

test('a realistic student edit reports only what changed', () => {
  const before = [
    "const output = document.querySelector('#count');",
    "const button = document.querySelector('#increment');",
    'let value = 0;',
    '',
    "button.addEventListener('click', () => {",
    '  value += 1;',
    '  output.innerHTML = String(value);',
    '});',
  ].join('\n');

  const after = before.replace('output.innerHTML', 'output.textContent');

  const { stats } = diffLines(before, after);
  assert.deepEqual(stats, { added: 1, removed: 1, unchanged: 7 });
});

test('a pathological pair degrades honestly instead of hanging', () => {
  const before = Array.from({ length: 3000 }, (unused, index) => `left ${index}`).join('\n');
  const after = Array.from({ length: 3000 }, (unused, index) => `right ${index}`).join('\n');

  const started = Date.now();
  const { stats, truncated } = diffLines(before, after);
  const elapsed = Date.now() - started;

  assert.equal(truncated, true, 'it should say it gave up on precise alignment');
  assert.equal(stats.added, 3000);
  assert.equal(stats.removed, 3000);
  assert.ok(elapsed < 2000, `took ${elapsed}ms; it should bail out rather than grind`);
});

test('an unchanged file produces no hunks', () => {
  const { ops } = diffLines('a\nb\nc', 'a\nb\nc');
  assert.deepEqual(toHunks(ops), []);
});

test('a hunk carries context either side of the change', () => {
  const lines = Array.from({ length: 20 }, (unused, index) => `line ${index}`);
  const changed = [...lines];
  changed[10] = 'CHANGED';

  const { ops } = diffLines(lines.join('\n'), changed.join('\n'));
  const hunks = toHunks(ops, 3);

  assert.equal(hunks.length, 1);
  assert.equal(hunks[0].ops.length, 8);
  assert.equal(hunks[0].ops[0].text, 'line 7');
  assert.equal(hunks[0].ops[hunks[0].ops.length - 1].text, 'line 13');
});

test('two distant changes produce two hunks', () => {
  const lines = Array.from({ length: 40 }, (unused, index) => `line ${index}`);
  const changed = [...lines];
  changed[5] = 'FIRST';
  changed[30] = 'SECOND';

  const { ops } = diffLines(lines.join('\n'), changed.join('\n'));
  assert.equal(toHunks(ops, 3).length, 2);
});

test('two adjacent changes are merged into one hunk', () => {
  const lines = Array.from({ length: 20 }, (unused, index) => `line ${index}`);
  const changed = [...lines];
  changed[8] = 'FIRST';
  changed[10] = 'SECOND';

  const { ops } = diffLines(lines.join('\n'), changed.join('\n'));
  const hunks = toHunks(ops, 3);

  assert.equal(hunks.length, 1, 'runs of context that would touch should merge');
});

test('a hunk never runs past the end of the diff', () => {
  const { ops } = diffLines('a\nb', 'a\nB');
  const hunks = toHunks(ops, 10);

  assert.equal(hunks.length, 1);
  assert.ok(hunks[0].ops.length <= ops.length);
  assert.equal(hunks[0].end, ops.length - 1);
});
