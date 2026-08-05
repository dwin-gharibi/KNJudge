'use strict';

const { parseCss } = require('./parser');

const SHORTHAND_EXPANSIONS = Object.freeze({
  margin: ['margin-top', 'margin-right', 'margin-bottom', 'margin-left'],
  padding: ['padding-top', 'padding-right', 'padding-bottom', 'padding-left'],
  border: ['border-width', 'border-style', 'border-color'],
  'border-radius': ['border-top-left-radius', 'border-top-right-radius', 'border-bottom-right-radius', 'border-bottom-left-radius'],
  background: ['background-color', 'background-image', 'background-position', 'background-size', 'background-repeat'],
  font: ['font-family', 'font-size', 'font-weight', 'font-style', 'line-height'],
  flex: ['flex-grow', 'flex-shrink', 'flex-basis'],
  'flex-flow': ['flex-direction', 'flex-wrap'],
  grid: ['grid-template-rows', 'grid-template-columns', 'grid-template-areas'],
  'grid-area': ['grid-row-start', 'grid-column-start', 'grid-row-end', 'grid-column-end'],
  gap: ['row-gap', 'column-gap'],
  overflow: ['overflow-x', 'overflow-y'],
  transition: ['transition-property', 'transition-duration', 'transition-timing-function', 'transition-delay'],
  animation: ['animation-name', 'animation-duration', 'animation-timing-function', 'animation-delay', 'animation-iteration-count'],
  'list-style': ['list-style-type', 'list-style-position', 'list-style-image'],
  inset: ['top', 'right', 'bottom', 'left'],
  'place-items': ['align-items', 'justify-items'],
  'place-content': ['align-content', 'justify-content'],
});

const COLOR_KEYWORDS = Object.freeze({
  black: '#000000', white: '#ffffff', red: '#ff0000', lime: '#00ff00',
  blue: '#0000ff', yellow: '#ffff00', cyan: '#00ffff', aqua: '#00ffff',
  magenta: '#ff00ff', fuchsia: '#ff00ff', silver: '#c0c0c0', gray: '#808080',
  grey: '#808080', maroon: '#800000', olive: '#808000', green: '#008000',
  purple: '#800080', teal: '#008080', navy: '#000080', orange: '#ffa500',
  transparent: 'transparent',
});

class Stylesheet {
  constructor(css) {
    const parsed = parseCss(css);
    this.rules = parsed.rules;
    this.atRules = parsed.atRules;
    this.diagnostics = parsed.diagnostics;
    this.stats = parsed.stats;
    this.source = typeof css === 'string' ? css : '';
  }

  rulesFor(selector) {
    const wanted = normaliseSelector(selector);
    return this.rules.filter((rule) => rule.selectors.some((entry) => normaliseSelector(entry) === wanted));
  }

  hasSelector(selector) {
    return this.rulesFor(selector).length > 0;
  }

  allSelectors() {
    const set = new Set();
    for (const rule of this.rules) {
      for (const selector of rule.selectors) set.add(normaliseSelector(selector));
    }
    return [...set];
  }

  declarationsFor(selector, property) {
    const wantedProperty = String(property || '').trim().toLowerCase();
    const matches = [];

    for (const rule of this.rulesFor(selector)) {
      for (const declaration of rule.declarations) {
        if (declaration.property === wantedProperty) {
          matches.push({ rule, declaration, viaShorthand: null });
          continue;
        }
        const expansions = SHORTHAND_EXPANSIONS[declaration.property];
        if (expansions && expansions.includes(wantedProperty)) {
          matches.push({ rule, declaration, viaShorthand: declaration.property });
        }
      }
    }
    return matches;
  }

  valueOf(selector, property) {
    const matches = this.declarationsFor(selector, property);
    if (matches.length === 0) return null;
    const important = matches.filter((entry) => entry.declaration.important);
    const pool = important.length ? important : matches;
    return pool[pool.length - 1].declaration.value;
  }

  propertiesFor(selector) {
    const properties = new Set();
    for (const rule of this.rulesFor(selector)) {
      for (const declaration of rule.declarations) properties.add(declaration.property);
    }
    return [...properties];
  }

  responsiveRules() {
    return this.rules.filter((rule) => rule.conditions.some((condition) => condition.startsWith('@media')));
  }

  mediaQueries() {
    const set = new Set();
    for (const rule of this.rules) {
      for (const condition of rule.conditions) {
        if (condition.startsWith('@media')) set.add(condition.replace(/^@media\s*/, '').trim());
      }
    }
    return [...set];
  }
}

function normaliseSelector(selector) {
  return String(selector || '')
    .replace(/\s*([>+~,])\s*/g, '$1')
    .replace(/\s+/g, ' ')
    .replace(/\s*\(\s*/g, '(')
    .replace(/\s*\)\s*/g, ')')
    .replace(/["']/g, '"')
    .trim()
    .toLowerCase();
}

function normaliseValue(value) {
  let text = String(value ?? '').trim().toLowerCase();
  text = text.replace(/\s*,\s*/g, ',').replace(/\s+/g, ' ');
  text = text.replace(/^["'](.*)["']$/, '$1');

  text = text.replace(/\b0(px|em|rem|%|vh|vw|pt)\b/g, '0');

  const shortHex = /^#([0-9a-f])([0-9a-f])([0-9a-f])([0-9a-f])?$/.exec(text);
  if (shortHex) {
    const [, r, g, b, a] = shortHex;
    text = `#${r}${r}${g}${g}${b}${b}${a ? a + a : ''}`;
  }
  if (COLOR_KEYWORDS[text]) text = COLOR_KEYWORDS[text];

  const rgb = /^rgba?\(([^)]+)\)$/.exec(text);
  if (rgb) {
    const parts = rgb[1].split(/[,/\s]+/).filter(Boolean);
    if (parts.length >= 3 && parts.slice(0, 3).every((part) => /^\d+(\.\d+)?$/.test(part))) {
      const hex = parts.slice(0, 3)
        .map((part) => Math.min(255, Math.round(Number(part))).toString(16).padStart(2, '0'))
        .join('');
      const alpha = parts[3];
      if (alpha === undefined || Number(alpha) === 1) text = `#${hex}`;
    }
  }
  return text;
}

function valuesEqual(actual, expected) {
  return normaliseValue(actual) === normaliseValue(expected);
}

function valueContains(actual, expected) {
  const left = normaliseValue(actual);
  const right = normaliseValue(expected);
  if (!right) return false;
  if (left === right) return true;
  const VALUE_CHAR = '[\\w%.-]';
  return new RegExp(`(?<!${VALUE_CHAR})${escapeRegExp(right)}(?!${VALUE_CHAR})`).test(left);
}

function escapeRegExp(text) {
  return String(text).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

module.exports = {
  Stylesheet,
  normaliseSelector,
  normaliseValue,
  valuesEqual,
  valueContains,
  SHORTHAND_EXPANSIONS,
};
