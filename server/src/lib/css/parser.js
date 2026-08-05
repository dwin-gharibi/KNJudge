'use strict';

const MAX_RULES = 5_000;
const MAX_DEPTH = 24;

function parseCss(css) {
  const source = typeof css === 'string' ? css : '';
  const stripped = stripComments(source);

  const rules = [];
  const atRules = [];
  const diagnostics = [];

  const addDiagnostic = (severity, code, message, position) => {
    if (diagnostics.length < 100) diagnostics.push({ severity, code, message, position });
  };

  parseBlock(stripped, 0, stripped.length, [], 0);

  function parseBlock(input, from, to, conditions, depth) {
    if (depth > MAX_DEPTH) {
      addDiagnostic('warning', 'CSS_TOO_DEEP', 'Nesting is too deep; the rest of the block was skipped.', from);
      return;
    }

    let cursor = from;
    let guard = 0;

    while (cursor < to) {
      if (guard++ > 100_000) break;
      if (rules.length >= MAX_RULES) {
        addDiagnostic('warning', 'CSS_TOO_MANY_RULES', `Stylesheet exceeds ${MAX_RULES} rules; the rest was ignored.`, cursor);
        return;
      }

      while (cursor < to && /[\s;]/.test(input[cursor])) cursor += 1;
      if (cursor >= to) break;

      const preludeStart = cursor;
      const boundary = findRuleBoundary(input, cursor, to);

      if (boundary.kind === 'none') {
        const leftover = input.slice(preludeStart, to).trim();
        if (leftover) {
          addDiagnostic('warning', 'CSS_TRAILING_INPUT',
            `Ignored trailing CSS that is not a complete rule: "${truncate(leftover)}".`, preludeStart);
        }
        return;
      }

      const prelude = input.slice(preludeStart, boundary.index).trim();

      if (boundary.kind === 'semicolon') {
        if (prelude.startsWith('@')) {
          const { name, params } = splitAtRule(prelude);
          atRules.push({ type: 'at-rule', name, prelude: params, position: preludeStart });
        } else if (prelude) {
          addDiagnostic('warning', 'CSS_ORPHAN_DECLARATION',
            `"${truncate(prelude)}" is a declaration outside any rule and was ignored.`, preludeStart);
        }
        cursor = boundary.index + 1;
        continue;
      }

      const blockStart = boundary.index + 1;
      const blockEnd = findMatchingBrace(input, boundary.index, to);
      if (blockEnd === -1) {
        addDiagnostic('warning', 'CSS_UNCLOSED_BLOCK',
          `Block opened by "${truncate(prelude)}" is never closed.`, preludeStart);
        parseInner(prelude, preludeStart, blockStart, to, conditions, depth);
        return;
      }

      parseInner(prelude, preludeStart, blockStart, blockEnd, conditions, depth);
      cursor = blockEnd + 1;
    }
  }

  function parseInner(prelude, preludeStart, blockStart, blockEnd, conditions, depth) {
    if (prelude.startsWith('@')) {
      const { name, params } = splitAtRule(prelude);
      const nested = ['media', 'supports', 'layer', 'container', 'document', 'scope'];
      if (nested.includes(name)) {
        parseBlock(stripped, blockStart, blockEnd, [...conditions, `@${name} ${params}`.trim()], depth + 1);
      } else {
        const declarations = name === 'keyframes'
          ? []
          : parseDeclarations(stripped.slice(blockStart, blockEnd), blockStart, addDiagnostic);
        atRules.push({
          type: 'at-rule',
          name,
          prelude: params,
          position: preludeStart,
          declarations,
        });
        if (name === 'keyframes') {
          parseBlock(stripped, blockStart, blockEnd, [...conditions, `@keyframes ${params}`.trim()], depth + 1);
        }
      }
      return;
    }

    if (!prelude) {
      addDiagnostic('warning', 'CSS_EMPTY_SELECTOR', 'A block has no selector and was ignored.', preludeStart);
      return;
    }

    const selectors = splitSelectorList(prelude);
    rules.push({
      type: 'rule',
      selectors,
      selectorText: prelude.replace(/\s+/g, ' ').trim(),
      declarations: parseDeclarations(stripped.slice(blockStart, blockEnd), blockStart, addDiagnostic),
      conditions,
      position: preludeStart,
    });
  }

  return {
    rules,
    atRules,
    diagnostics,
    stats: {
      ruleCount: rules.length,
      declarationCount: rules.reduce((total, rule) => total + rule.declarations.length, 0),
      atRuleCount: atRules.length,
      selectorCount: rules.reduce((total, rule) => total + rule.selectors.length, 0),
    },
  };
}

function stripComments(input) {
  let output = '';
  let index = 0;
  let quote = null;

  while (index < input.length) {
    const char = input[index];
    if (quote) {
      output += char;
      if (char === '\\') {
        output += input[index + 1] ?? '';
        index += 2;
        continue;
      }
      if (char === quote) quote = null;
      index += 1;
      continue;
    }
    if (char === '"' || char === "'") {
      quote = char;
      output += char;
      index += 1;
      continue;
    }
    if (char === '/' && input[index + 1] === '*') {
      const end = input.indexOf('*/', index + 2);
      const stop = end === -1 ? input.length : end + 2;
      for (let i = index; i < stop; i += 1) output += input[i] === '\n' ? '\n' : ' ';
      index = stop;
      continue;
    }
    output += char;
    index += 1;
  }
  return output;
}

function findRuleBoundary(input, from, to) {
  let quote = null;
  let parenDepth = 0;
  for (let index = from; index < to; index += 1) {
    const char = input[index];
    if (quote) {
      if (char === '\\') { index += 1; continue; }
      if (char === quote) quote = null;
      continue;
    }
    if (char === '"' || char === "'") { quote = char; continue; }
    if (char === '(') { parenDepth += 1; continue; }
    if (char === ')') { parenDepth = Math.max(0, parenDepth - 1); continue; }
    if (parenDepth > 0) continue;
    if (char === '{') return { kind: 'brace', index };
    if (char === ';') return { kind: 'semicolon', index };
    if (char === '}') return { kind: 'none', index };
  }
  return { kind: 'none', index: to };
}

function findMatchingBrace(input, openIndex, to) {
  let depth = 0;
  let quote = null;
  for (let index = openIndex; index < to; index += 1) {
    const char = input[index];
    if (quote) {
      if (char === '\\') { index += 1; continue; }
      if (char === quote) quote = null;
      continue;
    }
    if (char === '"' || char === "'") { quote = char; continue; }
    if (char === '{') depth += 1;
    else if (char === '}') {
      depth -= 1;
      if (depth === 0) return index;
    }
  }
  return -1;
}

function splitSelectorList(prelude) {
  const parts = [];
  let current = '';
  let depth = 0;
  let quote = null;

  for (let index = 0; index < prelude.length; index += 1) {
    const char = prelude[index];
    if (quote) {
      current += char;
      if (char === '\\') { current += prelude[index + 1] ?? ''; index += 1; continue; }
      if (char === quote) quote = null;
      continue;
    }
    if (char === '"' || char === "'") { quote = char; current += char; continue; }
    if (char === '(' || char === '[') depth += 1;
    if (char === ')' || char === ']') depth = Math.max(0, depth - 1);
    if (char === ',' && depth === 0) {
      parts.push(current.trim());
      current = '';
      continue;
    }
    current += char;
  }
  if (current.trim()) parts.push(current.trim());
  return parts.filter(Boolean).map((part) => part.replace(/\s+/g, ' '));
}

function parseDeclarations(body, offset, addDiagnostic) {
  const declarations = [];
  let current = '';
  let start = 0;
  let depth = 0;
  let quote = null;

  const flush = (endIndex) => {
    const text = current.trim();
    current = '';
    if (!text) return;
    const colonIndex = topLevelColon(text);
    if (colonIndex === -1) {
      addDiagnostic?.('warning', 'CSS_INVALID_DECLARATION',
        `"${truncate(text)}" is not a valid declaration (missing ":").`, offset + start);
      return;
    }
    const property = text.slice(0, colonIndex).trim().toLowerCase();
    let value = text.slice(colonIndex + 1).trim();
    let important = false;
    const importantMatch = /!\s*important\s*$/i.exec(value);
    if (importantMatch) {
      important = true;
      value = value.slice(0, importantMatch.index).trim();
    }
    if (!property) {
      addDiagnostic?.('warning', 'CSS_INVALID_DECLARATION',
        `"${truncate(text)}" has no property name.`, offset + start);
      return;
    }
    declarations.push({ property, value, important, position: offset + start, endPosition: offset + endIndex });
  };

  for (let index = 0; index < body.length; index += 1) {
    const char = body[index];
    if (current === '' && !/\s/.test(char)) start = index;

    if (quote) {
      current += char;
      if (char === '\\') { current += body[index + 1] ?? ''; index += 1; continue; }
      if (char === quote) quote = null;
      continue;
    }
    if (char === '"' || char === "'") { quote = char; current += char; continue; }
    if (char === '(') depth += 1;
    if (char === ')') depth = Math.max(0, depth - 1);
    if (char === ';' && depth === 0) {
      flush(index);
      continue;
    }
    current += char;
  }
  flush(body.length);
  return declarations;
}

function topLevelColon(text) {
  let depth = 0;
  let quote = null;
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    if (quote) {
      if (char === '\\') { index += 1; continue; }
      if (char === quote) quote = null;
      continue;
    }
    if (char === '"' || char === "'") { quote = char; continue; }
    if (char === '(') depth += 1;
    if (char === ')') depth = Math.max(0, depth - 1);
    if (char === ':' && depth === 0) return index;
  }
  return -1;
}

function splitAtRule(prelude) {
  const match = /^@([a-zA-Z-]+)\s*([\s\S]*)$/.exec(prelude.trim());
  if (!match) return { name: '', params: prelude.trim() };
  return { name: match[1].toLowerCase(), params: match[2].trim() };
}

function truncate(text, max = 60) {
  const clean = String(text).replace(/\s+/g, ' ').trim();
  return clean.length > max ? `${clean.slice(0, max)}…` : clean;
}

module.exports = { parseCss, stripComments, splitSelectorList, parseDeclarations };
