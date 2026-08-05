'use strict';

function decodeEntities(text) {
  return String(text)
    .replace(/&#x([0-9a-f]+);/gi, (all, hex) => safeCodePoint(parseInt(hex, 16), all))
    .replace(/&#(\d+);/g, (all, digits) => safeCodePoint(parseInt(digits, 10), all))
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&');
}

function safeCodePoint(code, fallback) {
  if (!Number.isFinite(code) || code < 0 || code > 0x10ffff) return fallback;
  try {
    return String.fromCodePoint(code);
  } catch {
    return fallback;
  }
}

function parseAttributes(source) {
  const attributes = Object.create(null);
  const pattern = /([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
  let match = pattern.exec(source);
  while (match) {
    attributes[match[1].toLowerCase()] = decodeEntities(match[2] ?? match[3] ?? '');
    match = pattern.exec(source);
  }
  return attributes;
}

function parseJUnit(xml) {
  const text = String(xml || '');
  if (!/<testcase\b/i.test(text)) {
    if (!/<testsuites?\b/i.test(text)) throw new Error('not a JUnit XML report');
    return [];
  }

  const cases = [];
  const pattern = /<testcase\b([^>]*?)(?:\/>|>([\s\S]*?)<\/testcase\s*>)/gi;

  let match = pattern.exec(text);
  while (match) {
    const attributes = parseAttributes(match[1] || '');
    const body = match[2] || '';

    const failure = /<(failure|error)\b([^>]*?)(?:\/>|>([\s\S]*?)<\/\1\s*>)/i.exec(body);
    const skipped = /<skipped\b/i.test(body);

    const failureAttributes = failure ? parseAttributes(failure[2] || '') : {};

    cases.push({
      name: attributes.name || '(unnamed)',
      classname: attributes.classname || '',
      passed: !failure && !skipped,
      skipped,
      message: failure ? (failureAttributes.message || failure[1]) : '',
      detail: failure ? decodeEntities(stripCdata(failure[3] || '')).trim() : '',
      durationMs: Math.round((Number.parseFloat(attributes.time) || 0) * 1000),
    });

    match = pattern.exec(text);
  }

  return cases;
}

function stripCdata(text) {
  return String(text).replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1');
}

function toJUnit(suiteName, cases) {
  const escape = (value) => String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

  const failures = cases.filter((testCase) => !testCase.passed && !testCase.skipped).length;
  const skipped = cases.filter((testCase) => testCase.skipped).length;
  const time = cases.reduce((total, testCase) => total + (testCase.durationMs || 0), 0) / 1000;

  const body = cases.map((testCase) => {
    const attributes = `name="${escape(testCase.name)}" classname="${escape(testCase.classname || suiteName)}" time="${((testCase.durationMs || 0) / 1000).toFixed(3)}"`;
    if (testCase.skipped) return `    <testcase ${attributes}><skipped/></testcase>`;
    if (testCase.passed) return `    <testcase ${attributes}/>`;
    return `    <testcase ${attributes}><failure message="${escape(testCase.message || 'failed')}">`
      + `<![CDATA[${String(testCase.detail || '').replace(/]]>/g, ']]&gt;')}]]></failure></testcase>`;
  }).join('\n');

  return `<?xml version="1.0" encoding="UTF-8"?>
<testsuites>
  <testsuite name="${escape(suiteName)}" tests="${cases.length}" failures="${failures}" skipped="${skipped}" time="${time.toFixed(3)}">
${body}
  </testsuite>
</testsuites>
`;
}

module.exports = { parseJUnit, toJUnit, decodeEntities, parseAttributes };
