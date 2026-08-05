'use strict';

const { compile, matchComplex } = require('./match');

const MAX_RESULTS = 5_000;

function queryAll(root, selector) {
  const selectorList = compile(selector);
  const results = [];
  if (!root) return results;

  for (const element of root.descendants()) {
    if (selectorList.some((complex) => matchComplex(element, complex, {}))) {
      results.push(element);
      if (results.length >= MAX_RESULTS) break;
    }
  }
  return results;
}

function queryFirst(root, selector) {
  const selectorList = compile(selector);
  if (!root) return null;
  for (const element of root.descendants()) {
    if (selectorList.some((complex) => matchComplex(element, complex, {}))) return element;
  }
  return null;
}

module.exports = { queryAll, queryFirst, MAX_RESULTS };
