'use strict';

class SelectorSyntaxError extends Error {
  constructor(message, position, selector) {
    super(message);
    this.name = 'SelectorSyntaxError';
    this.position = position;
    this.selector = selector;
  }
}

const IDENT_START = /[a-zA-Z_\\\u00a0-\uffff-]/;
const IDENT_CHAR = /[a-zA-Z0-9_\\\u00a0-\uffff-]/;

const STRUCTURAL_PSEUDOS = new Set([
  'first-child', 'last-child', 'only-child', 'first-of-type', 'last-of-type',
  'only-of-type', 'empty', 'root',
]);
const NTH_PSEUDOS = new Set(['nth-child', 'nth-last-child', 'nth-of-type', 'nth-last-of-type']);
const LOGICAL_PSEUDOS = new Set(['not', 'is', 'where', 'has', 'matches', 'any']);
const STATE_PSEUDOS = new Set([
  'checked', 'disabled', 'enabled', 'required', 'optional', 'read-only',
  'read-write', 'selected', 'open',
]);

function parseSelector(selector, options = {}) {
  const input = typeof selector === 'string' ? selector.trim() : '';
  if (!input) throw new SelectorSyntaxError('Selector is empty.', 0, selector);
  if (input.length > 2000) {
    throw new SelectorSyntaxError('Selector is unreasonably long (max 2000 characters).', 0, selector);
  }

  const state = { input, pos: 0 };
  const selectorList = [];

  for (;;) {
    selectorList.push(parseComplex(state, options));
    skipWhitespace(state);
    if (state.pos >= input.length) break;
    if (input[state.pos] === ',') {
      state.pos += 1;
      continue;
    }
    throw new SelectorSyntaxError(
      `Unexpected character '${input[state.pos]}'.`, state.pos, selector,
    );
  }

  return selectorList;
}

function parseComplex(state, options = {}) {
  const units = [];
  skipWhitespace(state);
  let leadingCombinator = null;
  if (options.relative) {
    const first = state.input[state.pos];
    if (first === '>' || first === '+' || first === '~') {
      state.pos += 1;
      skipWhitespace(state);
      leadingCombinator = first;
      if (state.pos >= state.input.length || state.input[state.pos] === ',') {
        throw new SelectorSyntaxError(`Dangling '${first}' combinator.`, state.pos, state.input);
      }
    }
  }
  units.leadingCombinator = leadingCombinator;

  let combinator = null;
  for (;;) {
    const compound = parseCompound(state);
    units.push({ combinator, compound });

    const before = state.pos;
    const sawWhitespace = skipWhitespace(state);
    const char = state.input[state.pos];

    if (char === '>' || char === '+' || char === '~') {
      state.pos += 1;
      skipWhitespace(state);
      combinator = char;
      if (state.pos >= state.input.length || state.input[state.pos] === ',') {
        throw new SelectorSyntaxError(`Dangling '${char}' combinator.`, before, state.input);
      }
      continue;
    }
    if (char === undefined || char === ',' || char === ')') {
      break;
    }
    if (sawWhitespace) {
      combinator = ' ';
      continue;
    }
    break;
  }

  if (units.length === 0) {
    throw new SelectorSyntaxError('Expected a selector.', state.pos, state.input);
  }
  return units;
}

function parseCompound(state) {
  const simples = [];
  let guard = 0;

  for (;;) {
    if (guard++ > 200) throw new SelectorSyntaxError('Selector is too complex.', state.pos, state.input);
    const char = state.input[state.pos];
    if (char === undefined) break;

    if (char === '*') {
      state.pos += 1;
      simples.push({ kind: 'universal' });
      continue;
    }
    if (char === '#') {
      state.pos += 1;
      const name = readIdentifier(state, 'an id');
      simples.push({ kind: 'id', name });
      continue;
    }
    if (char === '.') {
      state.pos += 1;
      const name = readIdentifier(state, 'a class name');
      simples.push({ kind: 'class', name });
      continue;
    }
    if (char === '[') {
      simples.push(parseAttribute(state));
      continue;
    }
    if (char === ':') {
      simples.push(parsePseudo(state));
      continue;
    }
    if (/[a-zA-Z\\\u00a0-\uffff]/.test(char)) {
      if (simples.some((simple) => simple.kind === 'type' || simple.kind === 'universal')) {
        throw new SelectorSyntaxError(
          'A type selector must come first in a compound selector.', state.pos, state.input,
        );
      }
      const name = readIdentifier(state, 'a tag name').toLowerCase();
      simples.push({ kind: 'type', name });
      continue;
    }
    break;
  }

  if (simples.length === 0) {
    throw new SelectorSyntaxError(
      state.pos >= state.input.length
        ? 'Selector ended unexpectedly.'
        : `Unexpected character '${state.input[state.pos]}'.`,
      state.pos, state.input,
    );
  }
  return { simples };
}

function parseAttribute(state) {
  const start = state.pos;
  state.pos += 1;
  skipWhitespace(state);
  const name = readIdentifier(state, 'an attribute name').toLowerCase();
  skipWhitespace(state);

  const char = state.input[state.pos];
  if (char === ']') {
    state.pos += 1;
    return { kind: 'attribute', name, operator: 'exists', value: null, caseInsensitive: false };
  }

  const OPERATORS = ['~=', '|=', '^=', '$=', '*=', '='];
  const operator = OPERATORS.find((candidate) => state.input.startsWith(candidate, state.pos));
  if (!operator) {
    throw new SelectorSyntaxError(
      `Invalid attribute operator in '[${name}…'.`, state.pos, state.input,
    );
  }
  state.pos += operator.length;
  skipWhitespace(state);

  const value = readAttributeValue(state);
  skipWhitespace(state);

  let caseInsensitive = false;
  if (/^[iI]$/.test(state.input[state.pos] || '')) {
    caseInsensitive = true;
    state.pos += 1;
    skipWhitespace(state);
  } else if (/^[sS]$/.test(state.input[state.pos] || '') && state.input[state.pos + 1] === ']') {
    state.pos += 1;
    skipWhitespace(state);
  }

  if (state.input[state.pos] !== ']') {
    throw new SelectorSyntaxError('Unterminated attribute selector — expected ].', start, state.input);
  }
  state.pos += 1;
  return { kind: 'attribute', name, operator, value, caseInsensitive };
}

function readAttributeValue(state) {
  const quote = state.input[state.pos];
  if (quote === '"' || quote === "'") {
    state.pos += 1;
    let value = '';
    while (state.pos < state.input.length) {
      const char = state.input[state.pos];
      if (char === '\\') {
        value += state.input[state.pos + 1] ?? '';
        state.pos += 2;
        continue;
      }
      if (char === quote) {
        state.pos += 1;
        return value;
      }
      value += char;
      state.pos += 1;
    }
    throw new SelectorSyntaxError('Unterminated string in attribute selector.', state.pos, state.input);
  }

  let value = '';
  while (state.pos < state.input.length && !/[\]\s]/.test(state.input[state.pos])) {
    value += state.input[state.pos];
    state.pos += 1;
  }
  if (!value) throw new SelectorSyntaxError('Attribute selector is missing a value.', state.pos, state.input);
  return value;
}

function parsePseudo(state) {
  const start = state.pos;
  state.pos += 1;
  const isElement = state.input[state.pos] === ':';
  if (isElement) state.pos += 1;

  const name = readIdentifier(state, 'a pseudo-class name').toLowerCase();

  if (isElement) {
    if (state.input[state.pos] === '(') skipBalancedParens(state);
    return { kind: 'pseudo', name, pseudoElement: true, argument: null };
  }

  if (state.input[state.pos] !== '(') {
    if (STRUCTURAL_PSEUDOS.has(name) || STATE_PSEUDOS.has(name)) {
      return { kind: 'pseudo', name, argument: null };
    }
    if (NTH_PSEUDOS.has(name) || LOGICAL_PSEUDOS.has(name)) {
      throw new SelectorSyntaxError(`':${name}' requires an argument.`, start, state.input);
    }
    return { kind: 'pseudo', name, argument: null, dynamic: true };
  }

  const raw = readParenthesised(state);

  if (NTH_PSEUDOS.has(name)) {
    return { kind: 'pseudo', name, argument: parseNth(raw, start, state.input) };
  }
  if (LOGICAL_PSEUDOS.has(name)) {
    const inner = parseSelector(raw, { relative: name === 'has' });
    if (name === 'not' || name === 'is' || name === 'where' || name === 'matches' || name === 'any') {
      for (const complex of inner) {
        if (name === 'not' && complex.length > 1) {
          throw new SelectorSyntaxError(
            "':not()' accepts simple selectors only in this engine.", start, state.input,
          );
        }
      }
    }
    return { kind: 'pseudo', name: name === 'matches' || name === 'any' ? 'is' : name, argument: inner };
  }
  throw new SelectorSyntaxError(`Unsupported functional pseudo-class ':${name}()'.`, start, state.input);
}

function parseNth(raw, position, input) {
  const text = raw.trim().toLowerCase().replace(/\s+/g, '');
  if (text === 'odd') return { a: 2, b: 1 };
  if (text === 'even') return { a: 2, b: 0 };

  const match = /^([+-]?\d*)n([+-]\d+)?$/.exec(text);
  if (match) {
    const rawA = match[1];
    const a = rawA === '' || rawA === '+' ? 1 : rawA === '-' ? -1 : Number.parseInt(rawA, 10);
    const b = match[2] ? Number.parseInt(match[2], 10) : 0;
    return { a, b };
  }
  if (/^[+-]?\d+$/.test(text)) return { a: 0, b: Number.parseInt(text, 10) };

  throw new SelectorSyntaxError(`Invalid nth expression '${raw}'.`, position, input);
}

function readParenthesised(state) {
  if (state.input[state.pos] !== '(') {
    throw new SelectorSyntaxError('Expected (.', state.pos, state.input);
  }
  const start = state.pos + 1;
  const end = matchingParen(state.input, state.pos);
  if (end === -1) throw new SelectorSyntaxError('Unbalanced parentheses.', state.pos, state.input);
  const raw = state.input.slice(start, end);
  state.pos = end + 1;
  return raw;
}

function skipBalancedParens(state) {
  const end = matchingParen(state.input, state.pos);
  state.pos = end === -1 ? state.input.length : end + 1;
}

function matchingParen(input, openIndex) {
  let depth = 0;
  let quote = null;
  for (let i = openIndex; i < input.length; i += 1) {
    const char = input[i];
    if (quote) {
      if (char === '\\') i += 1;
      else if (char === quote) quote = null;
      continue;
    }
    if (char === '"' || char === "'") { quote = char; continue; }
    if (char === '(') depth += 1;
    else if (char === ')') {
      depth -= 1;
      if (depth === 0) return i;
    }
  }
  return -1;
}

function readIdentifier(state, what) {
  const start = state.pos;
  let value = '';

  if (state.input[state.pos] === '\\') {
    value += state.input[state.pos + 1] ?? '';
    state.pos += 2;
  } else if (IDENT_START.test(state.input[state.pos] || '')) {
    value += state.input[state.pos];
    state.pos += 1;
  } else {
    throw new SelectorSyntaxError(`Expected ${what}.`, start, state.input);
  }

  while (state.pos < state.input.length) {
    const char = state.input[state.pos];
    if (char === '\\') {
      value += state.input[state.pos + 1] ?? '';
      state.pos += 2;
      continue;
    }
    if (!IDENT_CHAR.test(char)) break;
    value += char;
    state.pos += 1;
  }
  return value;
}

function skipWhitespace(state) {
  const start = state.pos;
  while (state.pos < state.input.length && /\s/.test(state.input[state.pos])) state.pos += 1;
  return state.pos > start;
}

module.exports = { parseSelector, SelectorSyntaxError };
