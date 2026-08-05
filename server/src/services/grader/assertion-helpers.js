'use strict';

const { parseSelector, SelectorSyntaxError } = require('../../lib/selector/parse');

class AssertionConfigError extends Error {
  constructor(message, field) {
    super(message);
    this.name = 'AssertionConfigError';
    this.field = field;
  }
}

const field = {
  selector: (name, { required = true, label, help } = {}) => ({
    name, type: 'selector', required, label, help, placeholder: '#app .card > button',
  }),
  text: (name, { required = false, label, help, default: def = '', placeholder } = {}) => ({
    name, type: 'string', required, label, help, default: def, placeholder,
  }),
  longText: (name, { required = false, label, help, default: def = '' } = {}) => ({
    name, type: 'text', required, label, help, default: def,
  }),
  number: (name, { required = false, label, help, default: def, min, max } = {}) => ({
    name, type: 'number', required, label, help, default: def, min, max,
  }),
  boolean: (name, { label, help, default: def = false } = {}) => ({
    name, type: 'boolean', required: false, label, help, default: def,
  }),
  select: (name, options, { required = true, label, help, default: def } = {}) => ({
    name, type: 'select', required, label, help, default: def ?? options[0]?.value, options,
  }),
  stringList: (name, { required = false, label, help, options, default: def = [] } = {}) => ({
    name, type: 'string[]', required, label, help, options, default: def,
  }),
  regex: (name, { required = true, label, help } = {}) => ({
    name, type: 'regex', required, label, help, placeholder: 'addEventListener\\s*\\(',
  }),
};

const L = (fa, en) => ({ fa, en });

const COMPARISON_OPTIONS = [
  { value: 'equals', label: L('برابر است با', 'equals') },
  { value: 'contains', label: L('شامل است', 'contains') },
  { value: 'not-contains', label: L('شامل نیست', 'does not contain') },
  { value: 'matches', label: L('با الگو مطابقت دارد', 'matches pattern') },
  { value: 'starts-with', label: L('شروع می‌شود با', 'starts with') },
  { value: 'ends-with', label: L('پایان می‌یابد با', 'ends with') },
  { value: 'non-empty', label: L('خالی نیست', 'is not empty') },
];

function requireString(config, name, { max = 2000, allowEmpty = false } = {}) {
  const value = config[name];
  if (typeof value !== 'string' || (!allowEmpty && value.trim() === '')) {
    throw new AssertionConfigError(`"${name}" is required and must be a non-empty string.`, name);
  }
  if (value.length > max) {
    throw new AssertionConfigError(`"${name}" must be at most ${max} characters.`, name);
  }
  return value;
}

function optionalString(config, name, fallback = '', max = 4000) {
  const value = config[name];
  if (value === undefined || value === null) return fallback;
  if (typeof value !== 'string') {
    throw new AssertionConfigError(`"${name}" must be a string.`, name);
  }
  if (value.length > max) {
    throw new AssertionConfigError(`"${name}" must be at most ${max} characters.`, name);
  }
  return value;
}

function optionalNumber(config, name, fallback, { min = -Infinity, max = Infinity } = {}) {
  const value = config[name];
  if (value === undefined || value === null || value === '') return fallback;
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) throw new AssertionConfigError(`"${name}" must be a number.`, name);
  if (parsed < min || parsed > max) {
    throw new AssertionConfigError(`"${name}" must be between ${min} and ${max}.`, name);
  }
  return parsed;
}

function optionalBoolean(config, name, fallback = false) {
  const value = config[name];
  if (value === undefined || value === null || value === '') return fallback;
  return value === true || value === 'true' || value === 1 || value === '1';
}

function requireEnum(config, name, allowed, fallback) {
  const value = config[name] ?? fallback;
  if (!allowed.includes(value)) {
    throw new AssertionConfigError(`"${name}" must be one of: ${allowed.join(', ')}.`, name);
  }
  return value;
}

function requireStringArray(config, name, { min = 1, max = 40, itemMax = 200 } = {}) {
  const raw = config[name];
  const list = Array.isArray(raw)
    ? raw
    : typeof raw === 'string'
      ? raw.split(',').map((entry) => entry.trim()).filter(Boolean)
      : [];
  if (list.length < min) {
    throw new AssertionConfigError(`"${name}" must contain at least ${min} item(s).`, name);
  }
  if (list.length > max) {
    throw new AssertionConfigError(`"${name}" must contain at most ${max} items.`, name);
  }
  for (const item of list) {
    if (typeof item !== 'string' || item.trim() === '') {
      throw new AssertionConfigError(`"${name}" must contain only non-empty strings.`, name);
    }
    if (item.length > itemMax) {
      throw new AssertionConfigError(`Each entry of "${name}" must be at most ${itemMax} characters.`, name);
    }
  }
  return list.map((item) => item.trim());
}

function validateSelector(config, name = 'selector') {
  const selector = requireString(config, name, { max: 500 });
  try {
    parseSelector(selector);
  } catch (error) {
    if (error instanceof SelectorSyntaxError) {
      throw new AssertionConfigError(`Invalid CSS selector: ${error.message}`, name);
    }
    throw error;
  }
  return selector;
}

function compilePattern(pattern, flags = '') {
  if (typeof pattern !== 'string' || pattern.trim() === '') {
    throw new AssertionConfigError('"pattern" is required.', 'pattern');
  }
  if (pattern.length > 500) {
    throw new AssertionConfigError('"pattern" must be at most 500 characters.', 'pattern');
  }
  const safeFlags = String(flags || '').replace(/[^gimsu]/g, '');
  if (/(\([^)]*[+*][^)]*\)|\[[^\]]*\][+*]|\\w[+*]|\.[+*])\s*[+*]/.test(pattern)) {
    throw new AssertionConfigError(
      'Pattern contains a nested quantifier that can backtrack catastrophically. Simplify it.',
      'pattern',
    );
  }
  try {
    return new RegExp(pattern, safeFlags);
  } catch (error) {
    throw new AssertionConfigError(`Invalid regular expression: ${error.message}`, 'pattern');
  }
}

function safeTest(regex, input, budgetMs = 250) {
  const started = process.hrtime.bigint();
  const result = regex.test(input);
  const elapsedMs = Number(process.hrtime.bigint() - started) / 1e6;
  if (elapsedMs > budgetMs) {
    return { result, slow: true, elapsedMs };
  }
  return { result, slow: false, elapsedMs };
}

function compareText(actual, config) {
  const { mode, value, caseSensitive, normalizeWhitespace } = config;
  let left = String(actual ?? '');
  let right = String(value ?? '');

  if (normalizeWhitespace !== false) {
    left = left.replace(/\s+/g, ' ').trim();
    right = right.replace(/\s+/g, ' ').trim();
  }
  if (!caseSensitive) {
    left = left.toLowerCase();
    right = right.toLowerCase();
  }

  switch (mode) {
    case 'equals': return left === right;
    case 'contains': return right !== '' && left.includes(right);
    case 'not-contains': return right === '' || !left.includes(right);
    case 'starts-with': return right !== '' && left.startsWith(right);
    case 'ends-with': return right !== '' && left.endsWith(right);
    case 'non-empty': return left.trim() !== '';
    case 'matches': {
      const regex = compilePattern(config.value, caseSensitive ? '' : 'i');
      return safeTest(regex, String(actual ?? '')).result;
    }
    default: return false;
  }
}

function describeComparison(mode, value) {
  const quoted = JSON.stringify(String(value ?? ''));
  switch (mode) {
    case 'equals': return `equals ${quoted}`;
    case 'contains': return `contains ${quoted}`;
    case 'not-contains': return `does not contain ${quoted}`;
    case 'starts-with': return `starts with ${quoted}`;
    case 'ends-with': return `ends with ${quoted}`;
    case 'non-empty': return 'is not empty';
    case 'matches': return `matches /${value}/`;
    default: return String(mode);
  }
}

function clip(text, max = 240) {
  const value = String(text ?? '');
  return value.length > max ? `${value.slice(0, max)}…` : value;
}


module.exports = {
  AssertionConfigError,
  field,
  L,
  COMPARISON_OPTIONS,
  requireString,
  optionalString,
  optionalNumber,
  optionalBoolean,
  requireEnum,
  requireStringArray,
  validateSelector,
  compilePattern,
  safeTest,
  compareText,
  describeComparison,
  clip,
};
