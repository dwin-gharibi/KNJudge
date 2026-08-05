import fa from '../i18n/fa.js';
import en from '../i18n/en.js';

const DICTIONARIES = { fa, en };
const STORAGE_KEY = 'knjudge.locale';
const EXPLICIT_KEY = 'knjudge.locale.explicit';
const FALLBACK = 'en';

const listeners = new Set();
const missingKeys = new Set();

let current = resolveInitialLocale();

function resolveInitialLocale() {
  try {
    const stored = localStorage.getItem(STORAGE_KEY);
    if (stored && DICTIONARIES[stored]) return stored;
  } catch {
  }
  const browser = (navigator.language || '').slice(0, 2).toLowerCase();
  return DICTIONARIES[browser] ? browser : FALLBACK;
}

function lookup(dictionary, path) {
  return path.split('.').reduce((node, part) => (
    node && Object.prototype.hasOwnProperty.call(node, part) ? node[part] : undefined
  ), dictionary);
}

export function t(key, vars) {
  let value = lookup(DICTIONARIES[current], key);

  if (value === undefined && current !== FALLBACK) {
    value = lookup(DICTIONARIES[FALLBACK], key);
  }
  if (value === undefined) {
    if (!missingKeys.has(key)) {
      missingKeys.add(key);
      console.warn(`[i18n] missing translation: ${key}`);
    }
    return key;
  }
  if (Array.isArray(value)) return value;
  if (typeof value !== 'string') return String(value);
  if (!vars) return value;

  return value.replace(/\{(\w+)\}/g, (match, name) => (
    Object.prototype.hasOwnProperty.call(vars, name) ? String(vars[name]) : match
  ));
}

export function getLocale() {
  return current;
}

export function getDirection() {
  return DICTIONARIES[current].meta.dir;
}

export function getIntlLocale() {
  return DICTIONARIES[current].meta.locale;
}

export function isRtl() {
  return getDirection() === 'rtl';
}

export function availableLocales() {
  return Object.entries(DICTIONARIES).map(([code, dictionary]) => ({
    code,
    name: dictionary.meta.name,
    dir: dictionary.meta.dir,
  }));
}

export function hasExplicitLocale() {
  try {
    return localStorage.getItem(EXPLICIT_KEY) === '1';
  } catch {
    return false;
  }
}

export function setLocale(locale, { explicit = true } = {}) {
  if (!DICTIONARIES[locale] || locale === current) return;
  current = locale;
  try {
    localStorage.setItem(STORAGE_KEY, locale);
    if (explicit) localStorage.setItem(EXPLICIT_KEY, '1');
  } catch {
  }
  applyToDocument();
  for (const listener of listeners) listener(locale);
}

export function applyToDocument() {
  const root = document.documentElement;
  root.setAttribute('lang', current);
  root.setAttribute('dir', getDirection());
}

export function onLocaleChange(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export const dictionaries = DICTIONARIES;
