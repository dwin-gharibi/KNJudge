'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const CLIENT_I18N = path.resolve(__dirname, '..', '..', '..', 'client', 'assets', 'js', 'i18n');

function loadDictionary(name) {
  const source = fs.readFileSync(path.join(CLIENT_I18N, `${name}.js`), 'utf8');
  const body = source.replace(/^\s*export\s+default\s*/m, 'module.exports = ');
  const module = { exports: {} };
  vm.runInNewContext(body, { module, exports: module.exports }, { filename: `${name}.js` });
  return module.exports;
}

const fa = loadDictionary('fa');
const en = loadDictionary('en');

function keyPaths(node, prefix = '', out = []) {
  for (const [key, value] of Object.entries(node)) {
    const full = prefix ? `${prefix}.${key}` : key;
    if (value && typeof value === 'object' && !Array.isArray(value)) keyPaths(value, full, out);
    else out.push(full);
  }
  return out;
}

function valueAt(node, keyPath) {
  return keyPath.split('.').reduce((current, part) => current?.[part], node);
}

test('both dictionaries load and expose their metadata', () => {
  assert.equal(fa.meta.dir, 'rtl');
  assert.equal(en.meta.dir, 'ltr');
  assert.ok(fa.meta.locale && en.meta.locale);
});

test('the Persian and English dictionaries have identical key sets', () => {
  const faKeys = keyPaths(fa).sort();
  const enKeys = keyPaths(en).sort();

  const missingInEnglish = faKeys.filter((key) => !enKeys.includes(key));
  const missingInPersian = enKeys.filter((key) => !faKeys.includes(key));

  assert.deepEqual(missingInEnglish, [], 'keys present in fa.js but missing from en.js');
  assert.deepEqual(missingInPersian, [], 'keys present in en.js but missing from fa.js');
});

test('no translation is empty', () => {
  for (const dictionary of [{ name: 'fa', data: fa }, { name: 'en', data: en }]) {
    for (const key of keyPaths(dictionary.data)) {
      const value = valueAt(dictionary.data, key);
      assert.ok(
        typeof value === 'string' ? value.trim().length > 0 : Array.isArray(value) && value.length > 0,
        `${dictionary.name}.${key} is empty`,
      );
    }
  }
});

test('interpolation placeholders match between languages', () => {
  const placeholders = (value) => (typeof value === 'string'
    ? [...value.matchAll(/\{(\w+)\}/g)].map((match) => match[1]).sort()
    : []);

  for (const key of keyPaths(fa)) {
    const faPlaceholders = placeholders(valueAt(fa, key));
    const enPlaceholders = placeholders(valueAt(en, key));
    assert.deepEqual(
      faPlaceholders,
      enPlaceholders,
      `placeholders differ for "${key}": fa=[${faPlaceholders}] en=[${enPlaceholders}]`,
    );
  }
});

test('array values have the same length in both languages', () => {
  for (const key of keyPaths(fa)) {
    const faValue = valueAt(fa, key);
    const enValue = valueAt(en, key);
    if (Array.isArray(faValue) || Array.isArray(enValue)) {
      assert.ok(Array.isArray(faValue) && Array.isArray(enValue), `"${key}" must be an array in both`);
      assert.equal(faValue.length, enValue.length, `"${key}" has a different number of entries`);
    }
  }
});

test('every t() key used in the client exists in the dictionaries', () => {
  const clientRoot = path.resolve(__dirname, '..', '..', '..', 'client', 'assets', 'js');
  const faKeys = new Set(keyPaths(fa));

  const used = new Set();
  const walk = (directory) => {
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      const full = path.join(directory, entry.name);
      if (entry.isDirectory()) {
        walk(full);
        continue;
      }
      if (!entry.name.endsWith('.js') || full.includes(`${path.sep}i18n${path.sep}`)) continue;
      const source = fs.readFileSync(full, 'utf8');
      for (const match of source.matchAll(/\bt\(\s*'([\w.]+)'/g)) used.add(match[1]);
    }
  };
  walk(clientRoot);

  const missing = [...used].filter((key) => !faKeys.has(key)).sort();
  assert.deepEqual(missing, [], `translation keys referenced in the client but not defined: ${missing.join(', ')}`);
  assert.ok(used.size > 80, `expected the client to use many keys, found ${used.size}`);
});
