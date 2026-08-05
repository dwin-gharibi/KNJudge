'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { parseHtml } = require('../../src/lib/html/parser');
const { tokenize, decodeEntities } = require('../../src/lib/html/tokenizer');
const { queryAll, queryFirst } = require('../../src/lib/selector/query');

test('tokenizer: attributes in every quoting style', () => {
  const { tokens } = tokenize('<input type="text" id=name required data-x=\'a b\'>');
  const [tag] = tokens;
  assert.equal(tag.type, 'startTag');
  assert.equal(tag.name, 'input');
  assert.deepEqual(
    tag.attributes.map((attribute) => [attribute.name, attribute.value]),
    [['type', 'text'], ['id', 'name'], ['required', null], ['data-x', 'a b']],
  );
});

test('tokenizer: raw text elements swallow markup-looking content', () => {
  const { tokens } = tokenize('<script>if (a < b) { x = "</p>"; }</script><p>after</p>');
  const scriptText = tokens.find((token) => token.type === 'text' && token.rawText);
  assert.match(scriptText.data, /a < b/);
  assert.match(scriptText.data, /<\/p>/);
  assert.ok(tokens.some((token) => token.type === 'startTag' && token.name === 'p'));
});

test('tokenizer: comments and doctype are recognised', () => {
  const { tokens } = tokenize('<!DOCTYPE html><!-- hello --><div></div>');
  assert.equal(tokens[0].type, 'doctype');
  assert.equal(tokens[0].data.toLowerCase(), 'html');
  assert.equal(tokens[1].type, 'comment');
  assert.equal(tokens[1].data.trim(), 'hello');
});

test('tokenizer: never loops forever on malformed input', () => {
  for (const input of ['<', '<<<<', '<div', '<div attr=', '<a href="unterminated', '</>', '<!--', '<!']) {
    const { tokens } = tokenize(input);
    assert.ok(Array.isArray(tokens), `tokenizing ${JSON.stringify(input)} should terminate`);
  }
});

test('entities: named, decimal and hex references decode', () => {
  assert.equal(decodeEntities('a &amp; b &lt;c&gt; &#65; &#x42; &nbsp;'), 'a & b <c> A B  ');
  assert.equal(decodeEntities('&notarealentity;'), '&notarealentity;');
});

test('parser: builds a tree with correct parent/child relationships', () => {
  const doc = parseHtml('<div id="a"><span class="b">text</span></div>');
  const div = queryFirst(doc, '#a');
  const span = queryFirst(doc, '.b');
  assert.equal(span.parent, div);
  assert.equal(div.elementChildren.length, 1);
  assert.equal(span.textContent, 'text');
});

test('parser: void elements do not open a scope', () => {
  const doc = parseHtml('<div><br><img src="x"><input></div>');
  const div = queryFirst(doc, 'div');
  assert.equal(div.elementChildren.length, 3);
  assert.equal(div.elementChildren[0].children.length, 0);
});

test('parser: implicit closing of li, p and table cells', () => {
  const doc = parseHtml('<ul><li>a<li>b<li>c</ul>');
  const items = queryAll(doc, 'li');
  assert.equal(items.length, 3);
  assert.equal(items[0].visibleText, 'a');
  assert.equal(items[1].parent.tagName, 'ul');

  const table = parseHtml('<table><tr><td>1<td>2<tr><td>3</table>');
  assert.equal(queryAll(table, 'tr').length, 2);
  assert.equal(queryAll(table, 'td').length, 3);

  const paragraphs = parseHtml('<p>one<p>two');
  assert.equal(queryAll(paragraphs, 'p').length, 2);
});

test('parser: reports unclosed elements as diagnostics without corrupting the tree', () => {
  const doc = parseHtml('<div><span>text</div>');
  assert.ok(doc.diagnostics.some((entry) => entry.code === 'UNCLOSED_ELEMENT'));
  assert.equal(queryAll(doc, 'div').length, 1);
  assert.equal(queryAll(doc, 'span').length, 1);
});

test('parser: reports a stray end tag', () => {
  const doc = parseHtml('<div></div></span>');
  assert.ok(doc.diagnostics.some((entry) => entry.code === 'UNMATCHED_END_TAG'));
});

test('parser: textContent skips script and style content', () => {
  const doc = parseHtml('<div>visible<style>.x{color:red}</style><script>var a=1;</script></div>');
  assert.equal(queryFirst(doc, 'div').visibleText, 'visible');
});

test('parser: duplicate attributes keep the first occurrence, as browsers do', () => {
  const doc = parseHtml('<div id="first" id="second"></div>');
  assert.equal(queryFirst(doc, 'div').getAttribute('id'), 'first');
});

test('parser: tag and attribute names are case-insensitive', () => {
  const doc = parseHtml('<DIV ID="a" CLASS="b"><SPAN></SPAN></DIV>');
  assert.ok(queryFirst(doc, 'div#a.b'));
  assert.ok(queryFirst(doc, 'span'));
});

test('parser: node budget is enforced', () => {
  const html = '<div></div>'.repeat(500);
  const doc = parseHtml(html, { maxNodes: 50 });
  assert.ok(doc.stats.elements <= 50);
  assert.equal(doc.stats.truncated, true);
});

test('parser: Persian content and RTL attributes survive round-trip', () => {
  const doc = parseHtml('<html lang="fa" dir="rtl"><body><h1 class="عنوان">سلام دنیا</h1></body></html>');
  assert.equal(queryFirst(doc, 'html').getAttribute('dir'), 'rtl');
  assert.equal(queryFirst(doc, 'h1').visibleText, 'سلام دنیا');
  assert.ok(queryFirst(doc, 'h1').hasClass('عنوان'));
});
