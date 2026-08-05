'use strict';

const VOID_ELEMENTS = new Set([
  'area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input',
  'link', 'meta', 'param', 'source', 'track', 'wbr',
]);

const RAW_TEXT_ELEMENTS = new Set(['script', 'style']);
const ESCAPABLE_RAW_TEXT_ELEMENTS = new Set(['textarea', 'title']);

const NAMED_ENTITIES = Object.freeze({
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ',
  copy: '©', reg: '®', trade: '™', hellip: '…',
  mdash: '—', ndash: '–', laquo: '«', raquo: '»',
  ldquo: '“', rdquo: '”', lsquo: '‘', rsquo: '’',
  times: '×', divide: '÷', deg: '°', middot: '·',
  bull: '•', dagger: '†', euro: '€', pound: '£',
  yen: '¥', cent: '¢', sect: '§', para: '¶',
  zwnj: '‌', zwj: '‍', rlm: '‏', lrm: '‎',
});

const TAG_NAME_START = /[a-zA-Z]/;
const TAG_NAME_CHAR = /[^\s/>]/;
const ATTR_NAME_STOP = /[\s/>=]/;

function decodeEntities(input) {
  if (typeof input !== 'string' || input.indexOf('&') === -1) return input;
  return input.replace(/&(#[xX][0-9a-fA-F]+|#\d+|[a-zA-Z][a-zA-Z0-9]{1,31});?/g, (match, body) => {
    if (body[0] === '#') {
      const isHex = body[1] === 'x' || body[1] === 'X';
      const codePoint = Number.parseInt(isHex ? body.slice(2) : body.slice(1), isHex ? 16 : 10);
      if (!Number.isFinite(codePoint) || codePoint < 0 || codePoint > 0x10ffff) return match;
      if (codePoint >= 0xd800 && codePoint <= 0xdfff) return match;
      try {
        return String.fromCodePoint(codePoint);
      } catch {
        return match;
      }
    }
    const named = NAMED_ENTITIES[body];
    return named === undefined ? match : named;
  });
}

function tokenize(html, options = {}) {
  const source = typeof html === 'string' ? html : '';
  const maxTokens = options.maxTokens ?? 200_000;
  const tokens = [];
  const length = source.length;

  let index = 0;
  let truncated = false;
  let pendingTextStart = -1;

  const flushText = (endIndex) => {
    if (pendingTextStart === -1 || endIndex <= pendingTextStart) {
      pendingTextStart = -1;
      return;
    }
    const raw = source.slice(pendingTextStart, endIndex);
    tokens.push({
      type: 'text',
      data: decodeEntities(raw),
      raw,
      start: pendingTextStart,
      end: endIndex,
    });
    pendingTextStart = -1;
  };

  while (index < length) {
    if (tokens.length >= maxTokens) {
      truncated = true;
      break;
    }

    const char = source[index];

    if (char !== '<') {
      if (pendingTextStart === -1) pendingTextStart = index;
      index += 1;
      continue;
    }

    const next = source[index + 1];

    if (next === '!') {
      if (source.startsWith('<!--', index)) {
        flushText(index);
        const closeAt = source.indexOf('-->', index + 4);
        const end = closeAt === -1 ? length : closeAt + 3;
        tokens.push({
          type: 'comment',
          data: source.slice(index + 4, closeAt === -1 ? length : closeAt),
          start: index,
          end,
        });
        index = end;
        continue;
      }
      if (/^<!doctype/i.test(source.slice(index, index + 9))) {
        flushText(index);
        const closeAt = source.indexOf('>', index);
        const end = closeAt === -1 ? length : closeAt + 1;
        tokens.push({
          type: 'doctype',
          data: source.slice(index + 9, closeAt === -1 ? length : closeAt).trim(),
          start: index,
          end,
        });
        index = end;
        continue;
      }
      flushText(index);
      const closeAt = source.indexOf('>', index);
      const end = closeAt === -1 ? length : closeAt + 1;
      tokens.push({ type: 'comment', data: source.slice(index + 2, closeAt === -1 ? length : closeAt), start: index, end });
      index = end;
      continue;
    }

    if (next === '/') {
      const nameStart = index + 2;
      if (!TAG_NAME_START.test(source[nameStart] || '')) {
        if (pendingTextStart === -1) pendingTextStart = index;
        index += 1;
        continue;
      }
      flushText(index);
      let cursor = nameStart;
      while (cursor < length && TAG_NAME_CHAR.test(source[cursor])) cursor += 1;
      const name = source.slice(nameStart, cursor).toLowerCase();
      const closeAt = source.indexOf('>', cursor);
      const end = closeAt === -1 ? length : closeAt + 1;
      tokens.push({ type: 'endTag', name, start: index, end });
      index = end;
      continue;
    }

    if (TAG_NAME_START.test(next || '')) {
      flushText(index);
      const parsed = readStartTag(source, index);
      tokens.push(parsed.token);
      index = parsed.next;

      const tagName = parsed.token.name;
      if (!parsed.token.selfClosing && (RAW_TEXT_ELEMENTS.has(tagName) || ESCAPABLE_RAW_TEXT_ELEMENTS.has(tagName))) {
        const closeIndex = findRawTextEnd(source, index, tagName);
        const rawEnd = closeIndex === -1 ? length : closeIndex;
        if (rawEnd > index) {
          const raw = source.slice(index, rawEnd);
          tokens.push({
            type: 'text',
            data: ESCAPABLE_RAW_TEXT_ELEMENTS.has(tagName) ? decodeEntities(raw) : raw,
            raw,
            start: index,
            end: rawEnd,
            rawText: true,
          });
        }
        index = rawEnd;
      }
      continue;
    }

    if (pendingTextStart === -1) pendingTextStart = index;
    index += 1;
  }

  flushText(Math.min(index, length));
  return { tokens, truncated };
}

function findRawTextEnd(source, from, tagName) {
  const needle = `</${tagName}`;
  let cursor = from;
  const lowered = source.toLowerCase();
  while (cursor <= lowered.length) {
    const found = lowered.indexOf(needle, cursor);
    if (found === -1) return -1;
    const after = source[found + needle.length];
    if (after === undefined || after === '>' || /\s/.test(after) || after === '/') return found;
    cursor = found + needle.length;
  }
  return -1;
}

function readStartTag(source, start) {
  const length = source.length;
  let cursor = start + 1;
  const nameStart = cursor;
  while (cursor < length && TAG_NAME_CHAR.test(source[cursor])) cursor += 1;
  const name = source.slice(nameStart, cursor).toLowerCase();

  const attributes = [];
  let selfClosing = false;

  while (cursor < length) {
    while (cursor < length && /\s/.test(source[cursor])) cursor += 1;
    if (cursor >= length) break;

    const char = source[cursor];
    if (char === '>') {
      cursor += 1;
      break;
    }
    if (char === '/') {
      cursor += 1;
      while (cursor < length && /\s/.test(source[cursor])) cursor += 1;
      if (source[cursor] === '>') {
        selfClosing = true;
        cursor += 1;
        break;
      }
      continue;
    }

    const attrNameStart = cursor;
    while (cursor < length && !ATTR_NAME_STOP.test(source[cursor])) cursor += 1;
    if (cursor === attrNameStart) {
      cursor += 1;
      continue;
    }
    const attrName = source.slice(attrNameStart, cursor).toLowerCase();

    let lookahead = cursor;
    while (lookahead < length && /\s/.test(source[lookahead])) lookahead += 1;
    if (source[lookahead] !== '=') {
      attributes.push({ name: attrName, value: null, quote: null });
      continue;
    }

    cursor = lookahead + 1;
    while (cursor < length && /\s/.test(source[cursor])) cursor += 1;

    const quote = source[cursor];
    if (quote === '"' || quote === "'") {
      const valueStart = cursor + 1;
      const closeAt = source.indexOf(quote, valueStart);
      const valueEnd = closeAt === -1 ? length : closeAt;
      attributes.push({
        name: attrName,
        value: decodeEntities(source.slice(valueStart, valueEnd)),
        quote,
      });
      cursor = closeAt === -1 ? length : closeAt + 1;
    } else {
      const valueStart = cursor;
      while (cursor < length && !/[\s>]/.test(source[cursor])) cursor += 1;
      attributes.push({
        name: attrName,
        value: decodeEntities(source.slice(valueStart, cursor)),
        quote: null,
      });
    }
  }

  return {
    token: { type: 'startTag', name, attributes, selfClosing, start, end: cursor },
    next: cursor,
  };
}

module.exports = {
  tokenize,
  decodeEntities,
  VOID_ELEMENTS,
  RAW_TEXT_ELEMENTS,
  ESCAPABLE_RAW_TEXT_ELEMENTS,
};
