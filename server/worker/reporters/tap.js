'use strict';

function parseTap(text) {
  const lines = String(text || '').split(/\r?\n/);
  const cases = [];

  const stack = [{ indent: -1, name: '' }];
  let current = null;
  let inYaml = false;
  let yamlIndent = 0;
  let yaml = [];

  const closeCurrent = () => {
    if (!current) return;
    if (yaml.length > 0) {
      current.detail = yaml.join('\n').trim().slice(0, 2000);
      const duration = /^\s*duration_ms:\s*([\d.]+)/m.exec(current.detail);
      if (duration) current.durationMs = Math.round(Number.parseFloat(duration[1]));
      const message = /^\s*(?:error|message):\s*(.+)$/m.exec(current.detail);
      if (message && !current.message) current.message = message[1].trim();
    }
    cases.push(current);
    current = null;
    yaml = [];
  };

  for (const raw of lines) {
    const indent = raw.length - raw.trimStart().length;
    const line = raw.trim();

    if (inYaml) {
      if (line === '...') { inYaml = false; continue; }
      yaml.push(raw.slice(Math.min(yamlIndent, indent)));
      continue;
    }

    if (line === '---' && current) {
      inYaml = true;
      yamlIndent = indent;
      yaml = [];
      continue;
    }

    const point = /^(not\s+ok|ok)\b\s*(\d+)?\s*(?:-\s*)?(.*)$/i.exec(line);
    if (!point) {
      if (/^\d+\.\.\d+$/.test(line)) {
        while (stack.length > 1 && stack[stack.length - 1].indent >= indent) stack.pop();
      }
      continue;
    }

    closeCurrent();

    while (stack.length > 1 && stack[stack.length - 1].indent >= indent) stack.pop();

    let description = point[3] || '';
    let skipped = false;
    let message = '';

    const directive = /#\s*(skip|todo)\b\s*(.*)$/i.exec(description);
    if (directive) {
      skipped = true;
      message = directive[2].trim();
      description = description.slice(0, directive.index).trim();
    }

    const parent = stack[stack.length - 1].name;
    const name = parent ? `${parent} > ${description}` : description;

    current = {
      name: name || `test ${point[2] || cases.length + 1}`,
      passed: !/^not/i.test(point[1]),
      skipped,
      message,
      detail: '',
      durationMs: 0,
    };

    stack.push({ indent, name });
  }

  closeCurrent();
  return cases;
}

function toTap(cases) {
  const lines = ['TAP version 13', `1..${cases.length}`];

  cases.forEach((testCase, index) => {
    const status = testCase.passed ? 'ok' : 'not ok';
    const directive = testCase.skipped ? ' # SKIP' : '';
    lines.push(`${status} ${index + 1} - ${testCase.name}${directive}`);

    if (!testCase.passed && (testCase.message || testCase.detail)) {
      lines.push('  ---');
      if (testCase.message) lines.push(`  message: ${JSON.stringify(testCase.message)}`);
      if (testCase.durationMs) lines.push(`  duration_ms: ${testCase.durationMs}`);
      lines.push('  ...');
    }
  });

  return `${lines.join('\n')}\n`;
}

module.exports = { parseTap, toTap };
