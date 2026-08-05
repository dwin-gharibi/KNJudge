'use strict';

const { parseHtml } = require('../../lib/html/parser');
const { Stylesheet } = require('../../lib/css/stylesheet');
const { JsAnalysis, extractInlineScripts } = require('../../lib/js/analyzer');
const { queryAll } = require('../../lib/selector/query');
const { getAssertion, compareText } = require('./assertions');
const config = require('../../config/env');
const logger = require('../../utils/logger');

const SCORE_POLICIES = Object.freeze({
  VERIFIED_ONLY: 'verified-only',
  COMBINED: 'combined',
});

function buildContext({ html = '', css = '', javascript = '' }, { files = null } = {}) {
  const document = parseHtml(html, { maxNodes: config.limits.maxHtmlNodes });

  const inlineStyles = queryAll(document, 'style').map((node) => node.textContent).join('\n');
  const inlineScripts = extractInlineScripts(document).join('\n;\n');

  const combinedCss = [css, inlineStyles].filter((part) => part && part.trim()).join('\n');
  const combinedJs = [javascript, inlineScripts].filter((part) => part && part.trim()).join('\n;\n');

  return {
    document,
    stylesheet: new Stylesheet(combinedCss),
    js: new JsAnalysis(combinedJs),
    html,
    css: combinedCss,
    javascript: combinedJs,
    sources: { html, css, javascript },
    inline: { css: inlineStyles, javascript: inlineScripts },
    files,
  };
}

function grade(sources, tests, options = {}) {
  const startedAt = process.hrtime.bigint();
  const scorePolicy = options.scorePolicy === SCORE_POLICIES.COMBINED
    ? SCORE_POLICIES.COMBINED
    : SCORE_POLICIES.VERIFIED_ONLY;

  const context = buildContext(sources || {}, { files: options.files || null });
  const deadline = Date.now() + config.limits.graderTimeBudgetMs;
  const results = [];
  let budgetExhausted = false;

  const orderedTests = [...(tests || [])].sort((a, b) => (a.order ?? 0) - (b.order ?? 0));

  for (const test of orderedTests) {
    const plain = normaliseTest(test);
    const assertion = getAssertion(plain.kind);

    if (assertion) {
      try {
        plain.config = assertion.validate(plain.config);
      } catch (error) {
        results.push(makeResult(plain, {
          passed: false,
          skipped: true,
          expected: `a valid configuration for "${plain.kind}"`,
          actual: `this test is misconfigured: ${error.message}`,
          error: 'INVALID_ASSERTION_CONFIG',
        }, assertion));
        logger.warn('Stored assertion config is not valid', {
          kind: plain.kind, testId: String(plain.id || ''), error: error.message,
        });
        continue;
      }
    }

    if (!assertion) {
      results.push(makeResult(plain, {
        passed: false,
        skipped: true,
        expected: `assertion "${plain.kind}"`,
        actual: 'this assertion kind is not available on this server',
        error: 'UNKNOWN_ASSERTION_KIND',
      }));
      continue;
    }

    if (budgetExhausted || Date.now() > deadline) {
      budgetExhausted = true;
      results.push(makeResult(plain, {
        passed: false,
        skipped: true,
        expected: safeDescribe(assertion, plain.config),
        actual: 'grading time budget exhausted before this test could run',
        error: 'TIME_BUDGET_EXHAUSTED',
      }, assertion));
      continue;
    }

    if (assertion.mode === 'runtime') {
      const outcome = assertion.evaluate(plain.config, context);
      results.push(makeResult(plain, { ...outcome, skipped: true, pending: true }, assertion));
      continue;
    }

    const testStart = process.hrtime.bigint();
    let outcome;
    try {
      outcome = assertion.evaluate(plain.config, context);
    } catch (error) {
      logger.warn('Assertion threw during grading', {
        kind: plain.kind, testId: String(plain.id || ''), error: error.message,
      });
      outcome = {
        passed: false,
        expected: safeDescribe(assertion, plain.config),
        actual: `the assertion could not be evaluated: ${error.message}`,
        error: 'ASSERTION_ERROR',
      };
    }
    const durationMs = Number(process.hrtime.bigint() - testStart) / 1e6;
    results.push(makeResult(plain, { ...outcome, durationMs }, assertion));
  }

  const report = summarise(results, scorePolicy);
  report.gradedAt = new Date();
  report.durationMs = Number(process.hrtime.bigint() - startedAt) / 1e6;
  report.scorePolicy = scorePolicy;
  report.budgetExhausted = budgetExhausted;
  report.diagnostics = collectDiagnostics(context);
  report.analysis = collectAnalysis(context);
  return report;
}

function normaliseTest(test) {
  const source = typeof test?.toObject === 'function' ? test.toObject() : (test || {});
  return {
    id: source._id ? String(source._id) : source.id ? String(source.id) : null,
    title: source.title || source.kind || 'Untitled test',
    description: source.description || '',
    kind: source.kind,
    config: source.config || {},
    weight: Number.isFinite(source.weight) && source.weight > 0 ? source.weight : 1,
    hidden: Boolean(source.hidden),
    sample: Boolean(source.sample),
    order: source.order ?? 0,
  };
}

function safeDescribe(assertion, testConfig) {
  try {
    return assertion.describe(testConfig);
  } catch {
    return assertion.kind;
  }
}

function makeResult(test, outcome, assertion) {
  const isRuntime = assertion?.mode === 'runtime';
  return {
    test: test.id,
    kind: test.kind,
    title: test.title,
    description: test.description,
    group: assertion?.group || 'other',
    mode: assertion?.mode || 'static',
    weight: test.weight,
    hidden: test.hidden,
    sample: Boolean(test.sample),
    order: test.order,
    passed: Boolean(outcome.passed),
    skipped: Boolean(outcome.skipped),
    pending: Boolean(outcome.pending),
    verified: !isRuntime && !outcome.skipped,
    expected: outcome.expected ?? '',
    actual: outcome.actual ?? '',
    evidence: Array.isArray(outcome.evidence) ? outcome.evidence.slice(0, 8) : [],
    error: outcome.error || null,
    durationMs: Number.isFinite(outcome.durationMs) ? Math.round(outcome.durationMs * 100) / 100 : 0,
  };
}

function summarise(results, scorePolicy) {
  const totals = {
    total: results.length,
    passed: 0,
    failed: 0,
    skipped: 0,
    pending: 0,
    samples: 0,
  };
  let verifiedWeight = 0;
  let verifiedEarned = 0;
  let runtimeWeight = 0;
  let runtimeEarned = 0;

  for (const result of results) {
    if (result.pending) totals.pending += 1;
    if (result.skipped && !result.pending) totals.skipped += 1;
    else if (result.passed) totals.passed += 1;
    else if (!result.pending) totals.failed += 1;

    if (result.sample) {
      totals.samples += 1;
      continue;
    }

    if (result.mode === 'runtime') {
      runtimeWeight += result.weight;
      if (result.passed) runtimeEarned += result.weight;
    } else {
      verifiedWeight += result.weight;
      if (result.passed) verifiedEarned += result.weight;
    }
  }

  const countsRuntime = scorePolicy === SCORE_POLICIES.COMBINED;
  const scoredWeight = verifiedWeight + (countsRuntime ? runtimeWeight : 0);
  const scoredEarned = verifiedEarned + (countsRuntime ? runtimeEarned : 0);

  return {
    totals,
    weights: {
      verified: verifiedWeight,
      runtime: runtimeWeight,
      scored: scoredWeight,
      total: verifiedWeight + runtimeWeight,
    },
    earned: {
      verified: verifiedEarned,
      runtime: runtimeEarned,
      scored: scoredEarned,
    },
    score: percentage(scoredEarned, scoredWeight),
    verifiedScore: percentage(verifiedEarned, verifiedWeight),
    runtimeScore: percentage(runtimeEarned, runtimeWeight),
    coverage: percentage(totals.passed, totals.total - totals.pending),
    results,
  };
}

function percentage(earned, total) {
  if (!total || total <= 0) return 0;
  return Math.round((earned / total) * 10000) / 100;
}

function collectDiagnostics(context) {
  const bracket = context.js.bracketBalance();
  return {
    html: context.document.diagnostics.slice(0, 40),
    css: context.stylesheet.diagnostics.slice(0, 40),
    js: bracket.balanced
      ? []
      : [{
        severity: 'warning',
        code: 'JS_UNBALANCED_BRACKETS',
        message: `${bracket.reason} — the script may not run at all.`,
        position: bracket.position,
      }],
  };
}

function collectAnalysis(context) {
  return {
    html: {
      elements: context.document.stats.elements,
      textNodes: context.document.stats.textNodes,
      comments: context.document.stats.comments,
      truncated: context.document.stats.truncated,
    },
    css: context.stylesheet.stats,
    js: {
      ...context.js.metrics(),
      apis: context.js.usedApis(),
      riskyApis: context.js.riskyApis(),
      events: context.js.eventTypes(),
    },
  };
}

function mergeRuntimeResults(report, reported, scorePolicy = report?.scorePolicy) {
  if (!report || !Array.isArray(reported) || reported.length === 0) return report;

  const byId = new Map();
  for (const entry of reported) {
    const id = entry && entry.test ? String(entry.test) : null;
    if (id) byId.set(id, entry);
  }

  const merged = report.results.map((result) => {
    if (result.mode !== 'runtime' || !result.pending) return result;
    const entry = byId.get(String(result.test));
    if (!entry) return result;

    return {
      ...result,
      passed: Boolean(entry.passed),
      skipped: false,
      pending: false,
      verified: false,
      source: 'sandbox',
      actual: typeof entry.actual === 'string' ? entry.actual.slice(0, 500) : '(no detail reported)',
      evidence: Array.isArray(entry.evidence)
        ? entry.evidence.slice(0, 8).map((item) => String(item).slice(0, 240))
        : [],
      error: entry.error ? String(entry.error).slice(0, 200) : null,
      durationMs: Number.isFinite(entry.durationMs) ? Math.round(entry.durationMs * 100) / 100 : 0,
    };
  });

  const recomputed = summarise(merged, scorePolicy || report.scorePolicy);
  return {
    ...report,
    ...recomputed,
    runtimeMergedAt: new Date(),
  };
}

function evaluateRuntimeObservation(testConfig, observation) {
  const { assertType, assertMode, assertValue, assertName } = testConfig;

  if (assertType === 'exists') {
    const exists = Boolean(observation?.exists);
    return {
      passed: exists,
      actual: exists ? 'element found' : 'element not found',
    };
  }

  if (assertType === 'count') {
    const count = Number(observation?.count ?? 0);
    const expected = Number(assertValue);
    const passed = assertMode === 'equals'
      ? count === expected
      : compareText(String(count), { mode: assertMode, value: assertValue, caseSensitive: false });
    return { passed, actual: `${count} element(s)` };
  }

  if (observation?.exists === false) {
    return { passed: false, actual: 'element not found after the interaction steps' };
  }

  const observed = observation?.value;
  const passed = compareText(observed, {
    mode: assertMode,
    value: assertValue,
    caseSensitive: Boolean(testConfig.caseSensitive),
    normalizeWhitespace: assertType !== 'value',
  });
  const label = assertName ? `${assertType} "${assertName}"` : assertType;
  return {
    passed,
    actual: `${label} = ${JSON.stringify(String(observed ?? '').slice(0, 200))}`,
  };
}

module.exports = {
  grade,
  buildContext,
  mergeRuntimeResults,
  evaluateRuntimeObservation,
  summariseResults: summarise,
  SCORE_POLICIES,
};
