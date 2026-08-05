import { el, frag } from '../core/dom.js';

const JS_KEYWORDS = new Set([
  'break', 'case', 'catch', 'class', 'const', 'continue', 'debugger', 'default',
  'delete', 'do', 'else', 'export', 'extends', 'finally', 'for', 'function',
  'if', 'import', 'in', 'instanceof', 'let', 'new', 'return', 'super', 'switch',
  'this', 'throw', 'try', 'typeof', 'var', 'void', 'while', 'with', 'yield',
  'async', 'await', 'static', 'get', 'set', 'of',
  'true', 'false', 'null', 'undefined', 'NaN', 'Infinity',
]);

export function tokenizeJs(source) {
  const tokens = [];
  const input = String(source);
  let index = 0;
  let lastSignificant = '';

  const push = (type, value) => {
    if (value) tokens.push({ type, value });
  };

  while (index < input.length) {
    const char = input[index];
    const next = input[index + 1];

    if (/\s/.test(char)) {
      let end = index;
      while (end < input.length && /\s/.test(input[end])) end += 1;
      push('plain', input.slice(index, end));
      index = end;
      continue;
    }

    if (char === '/' && next === '/') {
      let end = index;
      while (end < input.length && input[end] !== '\n') end += 1;
      push('comment', input.slice(index, end));
      index = end;
      continue;
    }
    if (char === '/' && next === '*') {
      const close = input.indexOf('*/', index + 2);
      const end = close === -1 ? input.length : close + 2;
      push('comment', input.slice(index, end));
      index = end;
      continue;
    }

    if (char === '"' || char === "'" || char === '`') {
      let end = index + 1;
      while (end < input.length) {
        if (input[end] === '\\') { end += 2; continue; }
        if (input[end] === char) { end += 1; break; }
        if (input[end] === '\n' && char !== '`') break;
        end += 1;
      }
      push('string', input.slice(index, Math.min(end, input.length)));
      index = Math.min(end, input.length);
      lastSignificant = 'string';
      continue;
    }

    if (char === '/' && canBeRegex(lastSignificant)) {
      const end = scanRegex(input, index);
      if (end > index) {
        push('string', input.slice(index, end));
        index = end;
        lastSignificant = 'regex';
        continue;
      }
    }

    if (/[0-9]/.test(char) || (char === '.' && /[0-9]/.test(next || ''))) {
      let end = index;
      while (end < input.length && /[0-9a-fA-FxXoObB._]/.test(input[end])) end += 1;
      push('number', input.slice(index, end));
      index = end;
      lastSignificant = 'number';
      continue;
    }

    if (/[A-Za-z_$]/.test(char)) {
      let end = index;
      while (end < input.length && /[A-Za-z0-9_$]/.test(input[end])) end += 1;
      const word = input.slice(index, end);
      const isCall = /^\s*\(/.test(input.slice(end));
      push(JS_KEYWORDS.has(word) ? 'keyword' : isCall ? 'fn' : 'plain', word);
      index = end;
      lastSignificant = word;
      continue;
    }

    push('punct', char);
    lastSignificant = char;
    index += 1;
  }

  return tokens;
}

function canBeRegex(last) {
  if (!last) return true;
  if (['return', 'typeof', 'instanceof', 'in', 'of', 'new', 'delete', 'void', 'throw', 'case', 'do', 'else'].includes(last)) return true;
  return /^[=(,:;!&|?{}[+\-*%^~<>]$/.test(last);
}

function scanRegex(input, start) {
  let index = start + 1;
  let inClass = false;
  while (index < input.length) {
    const char = input[index];
    if (char === '\\') { index += 2; continue; }
    if (char === '\n') return -1;
    if (char === '[') inClass = true;
    else if (char === ']') inClass = false;
    else if (char === '/' && !inClass) {
      index += 1;
      while (index < input.length && /[a-z]/i.test(input[index])) index += 1;
      return index;
    }
    index += 1;
  }
  return -1;
}

export function tokenizeCss(source) {
  const tokens = [];
  const input = String(source);
  let index = 0;
  let inBlock = false;
  let expectValue = false;

  const push = (type, value) => {
    if (value) tokens.push({ type, value });
  };

  while (index < input.length) {
    const char = input[index];

    if (/\s/.test(char)) {
      let end = index;
      while (end < input.length && /\s/.test(input[end])) end += 1;
      push('plain', input.slice(index, end));
      index = end;
      continue;
    }

    if (char === '/' && input[index + 1] === '*') {
      const close = input.indexOf('*/', index + 2);
      const end = close === -1 ? input.length : close + 2;
      push('comment', input.slice(index, end));
      index = end;
      continue;
    }

    if (char === '"' || char === "'") {
      let end = index + 1;
      while (end < input.length && input[end] !== char) {
        if (input[end] === '\\') end += 1;
        end += 1;
      }
      push('string', input.slice(index, Math.min(end + 1, input.length)));
      index = Math.min(end + 1, input.length);
      continue;
    }

    if (char === '{') { inBlock = true; expectValue = false; push('punct', char); index += 1; continue; }
    if (char === '}') { inBlock = false; expectValue = false; push('punct', char); index += 1; continue; }
    if (char === ':' && inBlock) { expectValue = true; push('punct', char); index += 1; continue; }
    if (char === ';') { expectValue = false; push('punct', char); index += 1; continue; }

    let end = index;
    while (end < input.length && !/[\s{};:'"]/.test(input[end])) {
      if (input[end] === '/' && input[end + 1] === '*') break;
      end += 1;
    }
    if (end === index) {
      push('punct', char);
      index += 1;
      continue;
    }

    const word = input.slice(index, end);
    if (!inBlock) push('selector', word);
    else if (expectValue) push(/^\d/.test(word) || word.startsWith('#') ? 'number' : 'value', word);
    else push('property', word);
    index = end;
  }

  return tokens;
}

export function tokenizeHtml(source) {
  const tokens = [];
  const input = String(source);
  let index = 0;

  const push = (type, value) => {
    if (value) tokens.push({ type, value });
  };

  while (index < input.length) {
    const char = input[index];

    if (char !== '<') {
      const nextTag = input.indexOf('<', index);
      const end = nextTag === -1 ? input.length : nextTag;
      push('plain', input.slice(index, end));
      index = end;
      continue;
    }

    if (input.startsWith('<!--', index)) {
      const close = input.indexOf('-->', index + 4);
      const end = close === -1 ? input.length : close + 3;
      push('comment', input.slice(index, end));
      index = end;
      continue;
    }

    if (/^<!doctype/i.test(input.slice(index, index + 9))) {
      const close = input.indexOf('>', index);
      const end = close === -1 ? input.length : close + 1;
      push('doctype', input.slice(index, end));
      index = end;
      continue;
    }

    const close = input.indexOf('>', index);
    const tagEnd = close === -1 ? input.length : close + 1;
    const tagText = input.slice(index, tagEnd);
    pushTag(tagText, push);
    index = tagEnd;

    const nameMatch = /^<\s*(script|style)\b/i.exec(tagText);
    if (nameMatch && !tagText.endsWith('/>')) {
      const tagName = nameMatch[1].toLowerCase();
      const closeIndex = input.toLowerCase().indexOf(`</${tagName}`, index);
      const bodyEnd = closeIndex === -1 ? input.length : closeIndex;
      const body = input.slice(index, bodyEnd);
      if (body) {
        const inner = tagName === 'style' ? tokenizeCss(body) : tokenizeJs(body);
        tokens.push(...inner);
      }
      index = bodyEnd;
    }
  }

  return tokens;
}

function pushTag(tagText, push) {
  const match = /^(<\/?)([a-zA-Z][^\s/>]*)?([\s\S]*?)(\/?>)?$/.exec(tagText);
  if (!match) {
    push('plain', tagText);
    return;
  }
  const [, open, name, attributes = '', closeBracket = ''] = match;

  push('punct', open);
  if (name) push('tag', name);

  let index = 0;
  while (index < attributes.length) {
    const char = attributes[index];
    if (/\s/.test(char)) {
      let end = index;
      while (end < attributes.length && /\s/.test(attributes[end])) end += 1;
      push('plain', attributes.slice(index, end));
      index = end;
      continue;
    }
    if (char === '=') { push('punct', '='); index += 1; continue; }
    if (char === '"' || char === "'") {
      const closeQuote = attributes.indexOf(char, index + 1);
      const end = closeQuote === -1 ? attributes.length : closeQuote + 1;
      push('string', attributes.slice(index, end));
      index = end;
      continue;
    }
    let end = index;
    while (end < attributes.length && !/[\s='"]/.test(attributes[end])) end += 1;
    if (end === index) { push('plain', char); index += 1; continue; }
    push('attr', attributes.slice(index, end));
    index = end;
  }

  push('punct', closeBracket);
}

const TOKENIZERS = { html: tokenizeHtml, css: tokenizeCss, javascript: tokenizeJs, js: tokenizeJs };

export function highlight(source, language = 'html') {
  const tokenize = TOKENIZERS[language] || tokenizeHtml;
  const text = String(source ?? '');

  let tokens;
  try {
    tokens = tokenize(text);
  } catch (error) {
    console.warn('[highlight] tokenizer failed, falling back to plain text', error);
    return frag([document.createTextNode(text)]);
  }

  const produced = tokens.reduce((total, token) => total + token.value.length, 0);
  if (produced !== text.length) {
    return frag([document.createTextNode(text)]);
  }

  return frag(tokens.map((token) => (
    token.type === 'plain'
      ? document.createTextNode(token.value)
      : el(`span.tok-${token.type}`, { text: token.value })
  )));
}

export function codeBlock(source, language = 'html', { showLines = false } = {}) {
  const lines = String(source ?? '').split('\n');
  const pre = el('pre.mono', {}, highlight(source, language));

  if (!showLines) return pre;

  return el('div.editor', {}, [
    el('div.editor__gutter', {
      'aria-hidden': 'true',
      text: lines.map((_line, index) => index + 1).join('\n'),
    }),
    el('div.editor__scroll', {}, el('pre.editor__highlight', { style: { position: 'static' } },
      highlight(source, language))),
  ]);
}
