'use strict';

const KEYWORDS_BEFORE_REGEX = new Set([
  'return', 'typeof', 'instanceof', 'in', 'of', 'new', 'delete', 'void',
  'throw', 'case', 'do', 'else', 'yield', 'await',
]);

function lex(source) {
  const input = typeof source === 'string' ? source : '';
  const regions = [];
  const strings = [];
  const comments = [];
  const regexes = [];

  const codeChars = new Array(input.length).fill(' ');

  let index = 0;
  let lastMeaningful = '';

  const pushRegion = (type, start, end) => {
    regions.push({ type, start, end });
    const text = input.slice(start, end);
    if (type === 'string' || type === 'template') strings.push(text);
    else if (type === 'comment') comments.push(text);
    else if (type === 'regex') regexes.push(text);
    for (let i = start; i < end; i += 1) {
      if (input[i] === '\n') codeChars[i] = '\n';
    }
  };

  while (index < input.length) {
    const char = input[index];
    const next = input[index + 1];

    if (char === '/' && next === '/') {
      let end = index + 2;
      while (end < input.length && input[end] !== '\n') end += 1;
      pushRegion('comment', index, end);
      index = end;
      continue;
    }
    if (char === '/' && next === '*') {
      const close = input.indexOf('*/', index + 2);
      const end = close === -1 ? input.length : close + 2;
      pushRegion('comment', index, end);
      index = end;
      continue;
    }

    if (char === '"' || char === "'") {
      let end = index + 1;
      while (end < input.length) {
        if (input[end] === '\\') { end += 2; continue; }
        if (input[end] === char) { end += 1; break; }
        if (input[end] === '\n') break;
        end += 1;
      }
      pushRegion('string', index, Math.min(end, input.length));
      index = Math.min(end, input.length);
      lastMeaningful = 'string';
      continue;
    }

    if (char === '`') {
      const end = scanTemplate(input, index, codeChars, pushRegion);
      index = end;
      lastMeaningful = 'string';
      continue;
    }

    if (char === '/' && canStartRegex(lastMeaningful)) {
      const end = scanRegex(input, index);
      if (end > index) {
        pushRegion('regex', index, end);
        index = end;
        lastMeaningful = 'regex';
        continue;
      }
    }

    codeChars[index] = char;
    if (!/\s/.test(char)) {
      lastMeaningful = /[A-Za-z0-9_$]/.test(char) ? readWordBackwards(input, index) : char;
    }
    index += 1;
  }

  return { code: codeChars.join(''), strings, comments, regexes, regions, source: input };
}

function scanTemplate(input, start, codeChars, pushRegion) {
  let index = start + 1;
  let chunkStart = start;

  while (index < input.length) {
    const char = input[index];
    if (char === '\\') { index += 2; continue; }
    if (char === '`') {
      pushRegion('template', chunkStart, index + 1);
      return index + 1;
    }
    if (char === '$' && input[index + 1] === '{') {
      pushRegion('template', chunkStart, index);
      let depth = 1;
      let cursor = index + 2;
      codeChars[index] = ' ';
      codeChars[index + 1] = ' ';
      while (cursor < input.length && depth > 0) {
        const inner = input[cursor];
        if (inner === '{') depth += 1;
        else if (inner === '}') depth -= 1;
        if (depth > 0) codeChars[cursor] = inner;
        cursor += 1;
      }
      index = cursor;
      chunkStart = index;
      continue;
    }
    index += 1;
  }
  pushRegion('template', chunkStart, input.length);
  return input.length;
}

function canStartRegex(lastMeaningful) {
  if (!lastMeaningful) return true;
  if (KEYWORDS_BEFORE_REGEX.has(lastMeaningful)) return true;
  if (/^[=(,:;!&|?{}[+\-*%^~<>]$/.test(lastMeaningful)) return true;
  return false;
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

function readWordBackwards(input, index) {
  let start = index;
  while (start > 0 && /[A-Za-z0-9_$]/.test(input[start - 1])) start -= 1;
  return input.slice(start, index + 1);
}

const KNOWN_APIS = Object.freeze({
  'document.getElementById': /\bdocument\s*\.\s*getElementById\s*\(/,
  'document.querySelector': /\bdocument\s*\.\s*querySelector\s*\(/,
  'document.querySelectorAll': /\bdocument\s*\.\s*querySelectorAll\s*\(/,
  'document.getElementsByClassName': /\bdocument\s*\.\s*getElementsByClassName\s*\(/,
  'document.getElementsByTagName': /\bdocument\s*\.\s*getElementsByTagName\s*\(/,
  'document.createElement': /\bdocument\s*\.\s*createElement\s*\(/,
  querySelector: /\.\s*querySelector\s*\(/,
  querySelectorAll: /\.\s*querySelectorAll\s*\(/,
  addEventListener: /\.\s*addEventListener\s*\(/,
  removeEventListener: /\.\s*removeEventListener\s*\(/,
  createElement: /\.\s*createElement\s*\(/,
  appendChild: /\.\s*appendChild\s*\(/,
  append: /\.\s*append\s*\(/,
  remove: /\.\s*remove\s*\(\s*\)/,
  removeChild: /\.\s*removeChild\s*\(/,
  insertAdjacentHTML: /\.\s*insertAdjacentHTML\s*\(/,
  textContent: /\.\s*textContent\b/,
  innerText: /\.\s*innerText\b/,
  innerHTML: /\.\s*innerHTML\b/,
  value: /\.\s*value\b/,
  classList: /\.\s*classList\b/,
  'classList.add': /\.\s*classList\s*\.\s*add\s*\(/,
  'classList.remove': /\.\s*classList\s*\.\s*remove\s*\(/,
  'classList.toggle': /\.\s*classList\s*\.\s*toggle\s*\(/,
  'classList.contains': /\.\s*classList\s*\.\s*contains\s*\(/,
  setAttribute: /\.\s*setAttribute\s*\(/,
  getAttribute: /\.\s*getAttribute\s*\(/,
  dataset: /\.\s*dataset\b/,
  style: /\.\s*style\s*\./,
  fetch: /\bfetch\s*\(/,
  'JSON.parse': /\bJSON\s*\.\s*parse\s*\(/,
  'JSON.stringify': /\bJSON\s*\.\s*stringify\s*\(/,
  localStorage: /\blocalStorage\b/,
  sessionStorage: /\bsessionStorage\b/,
  setTimeout: /\bsetTimeout\s*\(/,
  setInterval: /\bsetInterval\s*\(/,
  preventDefault: /\.\s*preventDefault\s*\(/,
  stopPropagation: /\.\s*stopPropagation\s*\(/,
  'array.map': /\.\s*map\s*\(/,
  'array.filter': /\.\s*filter\s*\(/,
  'array.reduce': /\.\s*reduce\s*\(/,
  'array.forEach': /\.\s*forEach\s*\(/,
  'array.find': /\.\s*find\s*\(/,
  'array.sort': /\.\s*sort\s*\(/,
  'array.push': /\.\s*push\s*\(/,
  'Object.keys': /\bObject\s*\.\s*keys\s*\(/,
  'Object.values': /\bObject\s*\.\s*values\s*\(/,
  'Object.entries': /\bObject\s*\.\s*entries\s*\(/,
  arrowFunction: /=>/,
  templateLiteral: /`/,
  destructuring: /(?:const|let|var)\s*[[{]/,
  spread: /\.\.\./,
  optionalChaining: /\?\./,
  nullishCoalescing: /\?\?/,
  asyncAwait: /\basync\b|\bawait\b/,
  promise: /\bPromise\b|\.then\s*\(/,
  classSyntax: /\bclass\s+[A-Za-z_$]/,
  letConst: /\b(?:let|const)\s/,
  varKeyword: /\bvar\s/,
  ternary: /\?[^.?:]*:/,
  forLoop: /\bfor\s*\(/,
  whileLoop: /\bwhile\s*\(/,
  ifStatement: /\bif\s*\(/,
  switchStatement: /\bswitch\s*\(/,
  tryCatch: /\btry\s*\{/,
  eventDOMContentLoaded: /DOMContentLoaded/,
});

const SOURCE_LEVEL_APIS = new Set(['templateLiteral']);

const RISKY_APIS = Object.freeze({
  eval: /\beval\s*\(/,
  'new Function': /\bnew\s+Function\s*\(/,
  'document.write': /\bdocument\s*\.\s*write(?:ln)?\s*\(/,
  'window.location': /\bwindow\s*\.\s*location\b|\blocation\s*\.\s*(?:href|replace|assign)\b/,
  alert: /\balert\s*\(/,
  prompt: /\bprompt\s*\(/,
  confirm: /\bconfirm\s*\(/,
  'setTimeout(string)': /\bsetTimeout\s*\(\s*['"`]/,
  'innerHTML assignment': /\.\s*innerHTML\s*=/,
  XMLHttpRequest: /\bXMLHttpRequest\b/,
  importStatement: /\bimport\s*[({'"]/,
  requireCall: /\brequire\s*\(/,
});

class JsAnalysis {
  constructor(source) {
    this.source = typeof source === 'string' ? source : '';
    const lexed = lex(this.source);
    this.code = lexed.code;
    this.strings = lexed.strings;
    this.comments = lexed.comments;
    this.regexes = lexed.regexes;
    this.regions = lexed.regions;
  }

  testCode(pattern, flags = '') {
    return toRegExp(pattern, flags).test(this.code);
  }

  testSource(pattern, flags = '') {
    return toRegExp(pattern, flags).test(this.source);
  }

  countInCode(pattern, flags = '') {
    const regex = toRegExp(pattern, flags.includes('g') ? flags : `${flags}g`);
    const matches = this.code.match(regex);
    return matches ? matches.length : 0;
  }

  usedApis() {
    const used = [];
    for (const [name, pattern] of Object.entries(KNOWN_APIS)) {
      const haystack = SOURCE_LEVEL_APIS.has(name) ? this.templateText() : this.code;
      if (pattern.test(haystack)) used.push(name);
    }
    return used;
  }

  templateText() {
    return this.regions
      .filter((region) => region.type === 'template')
      .map((region) => this.source.slice(region.start, region.end))
      .join('\n');
  }

  templateLiteralCount() {
    return this.regions.filter((region) => (
      region.type === 'template' && this.source[region.end - 1] === '`'
    )).length;
  }

  riskyApis() {
    const found = [];
    for (const [name, pattern] of Object.entries(RISKY_APIS)) {
      if (pattern.test(this.code)) found.push(name);
    }
    return found;
  }

  usesApi(name) {
    const pattern = KNOWN_APIS[name] || RISKY_APIS[name];
    if (pattern) return pattern.test(this.code);
    return new RegExp(`\\b${escapeRegExp(name).replace(/\\\./g, '\\s*\\.\\s*')}\\b`).test(this.code);
  }

  eventTypes() {
    const types = new Set();
    const regex = /addEventListener\s*\(\s*(['"`])([^'"`]+)\1/g;
    let match;
    while ((match = regex.exec(this.source)) !== null) types.add(match[2]);
    const inline = /\.\s*on([a-z]+)\s*=/g;
    while ((match = inline.exec(this.code)) !== null) types.add(match[1]);
    return [...types];
  }

  referencedSelectors() {
    const selectors = new Set();
    const patterns = [
      /querySelector(?:All)?\s*\(\s*(['"`])([^'"`]+)\1/g,
      /getElementById\s*\(\s*(['"`])([^'"`]+)\1/g,
    ];
    for (const [patternIndex, pattern] of patterns.entries()) {
      let match;
      while ((match = pattern.exec(this.source)) !== null) {
        selectors.add(patternIndex === 1 ? `#${match[2]}` : match[2]);
      }
    }
    return [...selectors];
  }

  metrics() {
    const lines = this.source.split('\n');
    return {
      characters: this.source.length,
      lines: lines.length,
      nonEmptyLines: lines.filter((line) => line.trim() !== '').length,
      commentCount: this.comments.length,
      commentLines: this.commentLineCount(),
      stringCount: this.strings.length,
      templateLiterals: this.templateLiteralCount(),
      functionCount: this.countInCode(/\bfunction\b/) + this.countInCode(/=>/),
      declarationCount: this.countInCode(/\b(?:const|let|var)\s/),
      maxNestingDepth: this.maxNestingDepth(),
    };
  }

  commentLineCount() {
    const lines = new Set();
    for (const region of this.regions) {
      if (region.type !== 'comment') continue;
      const before = this.source.slice(0, region.start).split('\n').length;
      const spanned = this.source.slice(region.start, region.end).split('\n').length;
      for (let offset = 0; offset < spanned; offset += 1) lines.add(before + offset);
    }
    return lines.size;
  }

  maxNestingDepth() {
    let depth = 0;
    let max = 0;
    for (const char of this.code) {
      if (char === '{') { depth += 1; max = Math.max(max, depth); }
      else if (char === '}') depth = Math.max(0, depth - 1);
    }
    return max;
  }

  bracketBalance() {
    const pairs = { ')': '(', ']': '[', '}': '{' };
    const stack = [];
    for (let index = 0; index < this.code.length; index += 1) {
      const char = this.code[index];
      if (char === '(' || char === '[' || char === '{') stack.push({ char, index });
      else if (pairs[char]) {
        const top = stack.pop();
        if (!top || top.char !== pairs[char]) {
          return { balanced: false, reason: `Unexpected '${char}'`, position: index };
        }
      }
    }
    if (stack.length > 0) {
      const top = stack[stack.length - 1];
      return { balanced: false, reason: `Unclosed '${top.char}'`, position: top.index };
    }
    return { balanced: true, reason: null, position: -1 };
  }
}

function toRegExp(pattern, flags = '') {
  if (pattern instanceof RegExp) {
    return flags && flags !== pattern.flags ? new RegExp(pattern.source, flags) : pattern;
  }
  return new RegExp(String(pattern), flags);
}

function escapeRegExp(text) {
  return String(text).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function extractInlineScripts(document) {
  const scripts = [];
  for (const element of document.descendants()) {
    if (element.tagName !== 'script') continue;
    if (element.hasAttribute('src')) continue;
    const type = (element.getAttribute('type') || '').toLowerCase();
    if (type && !/^(text\/javascript|application\/javascript|module|)$/.test(type)) continue;
    scripts.push(element.textContent);
  }
  return scripts;
}

module.exports = {
  JsAnalysis,
  lex,
  KNOWN_APIS,
  RISKY_APIS,
  extractInlineScripts,
};
