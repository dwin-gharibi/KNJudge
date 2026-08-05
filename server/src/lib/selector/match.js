'use strict';

const { parseSelector } = require('./parse');

const CACHE_LIMIT = 500;
const cache = new Map();

function compile(selector) {
  const key = String(selector);
  const hit = cache.get(key);
  if (hit) {
    cache.delete(key);
    cache.set(key, hit);
    return hit;
  }
  const compiled = parseSelector(key);
  if (cache.size >= CACHE_LIMIT) cache.delete(cache.keys().next().value);
  cache.set(key, compiled);
  return compiled;
}

function matches(element, selector, context = {}) {
  if (!element || element.type !== 'element') return false;
  const selectorList = compile(selector);
  return selectorList.some((complex) => matchComplex(element, complex, context));
}

function matchComplex(element, units, context) {
  const last = units.length - 1;
  if (!matchCompound(element, units[last].compound, context)) return false;
  return matchAncestry(element, units, last, context);
}

function matchAncestry(element, units, index, context) {
  if (index === 0) return true;
  const combinator = units[index].combinator;
  const previous = units[index - 1];

  switch (combinator) {
    case '>': {
      const parent = element.parent;
      if (!parent || parent.type !== 'element') return false;
      if (!matchCompound(parent, previous.compound, context)) return false;
      return matchAncestry(parent, units, index - 1, context);
    }
    case '+': {
      const sibling = previousElementSibling(element);
      if (!sibling) return false;
      if (!matchCompound(sibling, previous.compound, context)) return false;
      return matchAncestry(sibling, units, index - 1, context);
    }
    case '~': {
      let sibling = previousElementSibling(element);
      while (sibling) {
        if (matchCompound(sibling, previous.compound, context)
          && matchAncestry(sibling, units, index - 1, context)) {
          return true;
        }
        sibling = previousElementSibling(sibling);
      }
      return false;
    }
    case ' ':
    default: {
      let ancestor = element.parent;
      while (ancestor && ancestor.type === 'element') {
        if (matchCompound(ancestor, previous.compound, context)
          && matchAncestry(ancestor, units, index - 1, context)) {
          return true;
        }
        ancestor = ancestor.parent;
      }
      return false;
    }
  }
}

function matchCompound(element, compound, context) {
  for (const simple of compound.simples) {
    if (!matchSimple(element, simple, context)) return false;
  }
  return true;
}

function matchSimple(element, simple, context) {
  switch (simple.kind) {
    case 'universal':
      return true;
    case 'type':
      return element.tagName === simple.name;
    case 'id':
      return element.getAttribute('id') === simple.name;
    case 'class':
      return element.hasClass(simple.name);
    case 'attribute':
      return matchAttribute(element, simple);
    case 'pseudo':
      return matchPseudo(element, simple, context);
    default:
      return false;
  }
}

function matchAttribute(element, simple) {
  const actual = element.getAttribute(simple.name);
  if (actual === null) return false;
  if (simple.operator === 'exists') return true;

  const expected = simple.value ?? '';
  const left = simple.caseInsensitive ? actual.toLowerCase() : actual;
  const right = simple.caseInsensitive ? expected.toLowerCase() : expected;

  switch (simple.operator) {
    case '=':
      return left === right;
    case '~=':
      if (right === '' || /\s/.test(right)) return false;
      return left.split(/\s+/).filter(Boolean).includes(right);
    case '|=':
      return left === right || left.startsWith(`${right}-`);
    case '^=':
      return right !== '' && left.startsWith(right);
    case '$=':
      return right !== '' && left.endsWith(right);
    case '*=':
      return right !== '' && left.includes(right);
    default:
      return false;
  }
}

function matchPseudo(element, simple, context) {
  if (simple.pseudoElement) return false;

  switch (simple.name) {
    case 'root':
      return element.parent?.type === 'document' && element.tagName === 'html';

    case 'empty':
      return element.children.every(
        (child) => child.type === 'comment' || (child.type === 'text' && child.data.trim() === ''),
      );

    case 'first-child':
      return siblingIndex(element) === 0;

    case 'last-child':
      return siblingIndex(element) === siblingCount(element) - 1;

    case 'only-child':
      return siblingCount(element) === 1;

    case 'first-of-type':
      return typeIndex(element) === 0;

    case 'last-of-type':
      return typeIndex(element) === typeCount(element) - 1;

    case 'only-of-type':
      return typeCount(element) === 1;

    case 'nth-child':
      return nthMatches(simple.argument, siblingIndex(element) + 1);

    case 'nth-last-child':
      return nthMatches(simple.argument, siblingCount(element) - siblingIndex(element));

    case 'nth-of-type':
      return nthMatches(simple.argument, typeIndex(element) + 1);

    case 'nth-last-of-type':
      return nthMatches(simple.argument, typeCount(element) - typeIndex(element));

    case 'not':
      return !simple.argument.some((complex) => matchComplex(element, complex, context));

    case 'is':
    case 'where':
      return simple.argument.some((complex) => matchComplex(element, complex, context));

    case 'has': {
      return simple.argument.some((complex) => {
        for (const candidate of relativeScope(element, complex.leadingCombinator)) {
          if (matchComplex(candidate, complex, context)) return true;
        }
        return false;
      });
    }

    case 'checked':
      return element.hasAttribute('checked') || element.hasAttribute('selected');
    case 'selected':
      return element.hasAttribute('selected');
    case 'disabled':
      return element.hasAttribute('disabled');
    case 'enabled':
      return !element.hasAttribute('disabled')
        && ['button', 'input', 'select', 'textarea', 'option', 'fieldset'].includes(element.tagName);
    case 'required':
      return element.hasAttribute('required');
    case 'optional':
      return !element.hasAttribute('required')
        && ['input', 'select', 'textarea'].includes(element.tagName);
    case 'read-only':
      return element.hasAttribute('readonly');
    case 'read-write':
      return !element.hasAttribute('readonly');
    case 'open':
      return element.hasAttribute('open');

    default:
      return false;
  }
}

function* relativeScope(element, leadingCombinator) {
  switch (leadingCombinator) {
    case '>':
      yield* element.elementChildren;
      return;
    case '+': {
      const sibling = nextElementSibling(element);
      if (sibling) yield sibling;
      return;
    }
    case '~': {
      let sibling = nextElementSibling(element);
      while (sibling) {
        yield sibling;
        sibling = nextElementSibling(sibling);
      }
      return;
    }
    default:
      yield* element.descendants();
  }
}

function nextElementSibling(element) {
  const list = siblings(element);
  const index = list.indexOf(element);
  return index >= 0 && index < list.length - 1 ? list[index + 1] : null;
}

function nthMatches({ a, b }, position) {
  if (a === 0) return position === b;
  const offset = position - b;
  if (a > 0) return offset >= 0 && offset % a === 0;
  return offset <= 0 && offset % a === 0;
}

function siblings(element) {
  return element.parent ? element.parent.elementChildren : [element];
}

function siblingIndex(element) {
  return siblings(element).indexOf(element);
}

function siblingCount(element) {
  return siblings(element).length;
}

function sameType(element) {
  return siblings(element).filter((sibling) => sibling.tagName === element.tagName);
}

function typeIndex(element) {
  return sameType(element).indexOf(element);
}

function typeCount(element) {
  return sameType(element).length;
}

function previousElementSibling(element) {
  const list = siblings(element);
  const index = list.indexOf(element);
  return index > 0 ? list[index - 1] : null;
}

module.exports = { matches, compile, matchComplex };
