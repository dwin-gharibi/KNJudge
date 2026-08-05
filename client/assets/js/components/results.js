import { el, render } from '../core/dom.js';
import { t } from '../core/i18n.js';
import { icon } from '../core/icons.js';
import { percent, number, duration } from '../core/format.js';
import { scoreDial } from './charts.js';

export function renderResults(container, report, { dryRun = false } = {}) {
  const results = report.results || [];
  const totals = report.totals || {};

  render(container, el('div.results', {}, [
    summary(report, totals, dryRun),
    results.length
      ? el('div.results__list.stagger', {}, results.map(resultRow))
      : el('div.card__body', {}, el('p.small.dim.center', { text: t('workspace.noTests') })),
    diagnosticsSection(report.diagnostics),
    analysisSection(report.analysis),
  ]));
}

function summary(report, totals, dryRun) {
  const score = report.effectiveScore ?? report.score ?? 0;
  const passed = totals.passed || 0;
  const total = (totals.total || 0) - (totals.pending || 0);

  const message = passed === total && total > 0
    ? t('results.perfect')
    : passed === 0
      ? t('results.none')
      : t('results.partial', { passed: number(passed), total: number(total) });

  return el('div.results__summary', {}, [
    scoreDial(score, { label: t('results.score') }),
    el('div.results__numbers', {}, [
      el('div.strong', { text: message }),
      el('div.results__counts', {}, [
        counter('success', 'check', t('results.passed'), totals.passed || 0),
        counter('danger', 'x', t('results.failed'), totals.failed || 0),
        totals.pending ? counter('warning', 'clock', t('results.pending'), totals.pending) : null,
        totals.skipped ? counter('neutral', 'minus', t('results.skipped'), totals.skipped) : null,
      ]),
      el('div.row.wrap', { style: { gap: 'var(--space-3)' } }, [
        el('span.xs.dim', { text: `${t('results.coverage')}: ${percent(report.coverage || 0)}` }),
        report.verifiedScore !== undefined
          ? el('span.xs.dim', { text: `${t('results.verifiedScore')}: ${percent(report.verifiedScore)}` })
          : null,
        dryRun ? el('span.badge.badge--info', { text: t('workspace.dryRunDone') }) : null,
      ]),
    ]),
  ]);
}

function counter(variant, iconName, label, value) {
  const colors = {
    success: 'var(--success-text)',
    danger: 'var(--danger-text)',
    warning: 'var(--warning-text)',
    neutral: 'var(--text-tertiary)',
  };
  return el('span.results__count', { style: { color: colors[variant] } }, [
    icon(iconName, 14), el('span.strong', { text: number(value) }), el('span.dim', { text: label }),
  ]);
}

function resultRow(result) {
  const state = result.pending ? 'pending'
    : result.skipped ? 'skip'
      : result.passed ? 'pass' : 'fail';

  const symbol = { pass: '✓', fail: '✕', pending: '⏱', skip: '–' }[state];
  const hasDetail = Boolean(result.expected || result.actual || result.evidence?.length);

  const detail = el('div.result__detail', { hidden: true }, [
    result.expected
      ? el('div.result__row', {}, [
        el('span.result__row-label', { text: t('results.expected') }),
        el('span.result__row-value.mono', { text: result.expected }),
      ])
      : null,
    result.actual
      ? el('div.result__row', {}, [
        el('span.result__row-label', { text: t('results.actual') }),
        el('span.result__row-value.mono', { text: result.actual }),
      ])
      : null,
    result.evidence?.length
      ? el('div.result__row', {}, [
        el('span.result__row-label', { text: t('results.evidence') }),
        el('div.result__evidence', {}, result.evidence.map((line) => el('div', { text: String(line) }))),
      ])
      : null,
    result.durationMs
      ? el('div.result__row', {}, [
        el('span.result__row-label', { text: '⏱' }),
        el('span.result__row-value', { text: duration(result.durationMs) }),
      ])
      : null,
  ]);

  const head = el('button.result__head', {
    type: 'button',
    'aria-expanded': 'false',
    disabled: !hasDetail,
    onclick: () => {
      const open = detail.hidden;
      detail.hidden = !open;
      head.setAttribute('aria-expanded', String(open));
    },
  }, [
    el('span.result__icon', { 'aria-hidden': 'true', text: symbol }),
    el('div.grow', {}, [
      el('div.result__title', {}, [
        result.hidden ? t('results.hiddenTest') : result.title,
        result.sample
          ? el('span.badge.badge--neutral', {
            text: t('results.sampleBadge'),
            title: t('results.sampleTestHint'),
          })
          : null,
        result.mode === 'runtime'
          ? el('span.badge.badge--info', {
            text: t('results.runtimeBadge'),
            title: t('results.unverifiedHint'),
          })
          : null,
        result.verified === false && !result.pending
          ? el('span.badge.badge--warning', {
            text: t('results.unverifiedBadge'),
            title: t('results.unverifiedHint'),
          })
          : null,
        result.hidden ? el('span.badge', {}, icon('lock', 10)) : null,
      ]),
      result.description
        ? el('div.result__desc', { text: result.description })
        : result.hidden ? el('div.result__desc', { text: t('results.hiddenTestHint') }) : null,
    ]),
    el('span.result__weight', { text: `×${number(result.weight ?? 1)}` }),
    hasDetail ? icon('chevronDown', 14) : null,
  ]);

  return el(`div.result.result--${state}`, {}, [head, detail]);
}

function diagnosticsSection(diagnostics) {
  if (!diagnostics) return null;
  const entries = [
    ...(diagnostics.html || []).map((entry) => ({ ...entry, source: 'HTML' })),
    ...(diagnostics.css || []).map((entry) => ({ ...entry, source: 'CSS' })),
    ...(diagnostics.js || []).map((entry) => ({ ...entry, source: 'JS' })),
  ];
  if (entries.length === 0) return null;

  return el('div', { style: { padding: 'var(--space-4)', borderTop: '1px solid var(--border-subtle)' } }, [
    el('div.small.strong', { style: { marginBottom: 'var(--space-2)' } }, [
      icon('alertTriangle', 14), ' ', t('results.diagnostics'),
    ]),
    el('div.diagnostics', {}, entries.slice(0, 12).map((entry) => (
      el(`div.diagnostic${entry.severity === 'info' ? '.diagnostic--info' : ''}`, {}, [
        el('span.diagnostic__code', { text: `${entry.source}` }),
        el('span', { text: entry.message }),
      ])
    ))),
  ]);
}

function analysisSection(analysis) {
  if (!analysis || !analysis.html) return null;

  const facts = [
    { label: t('results.elements'), value: number(analysis.html.elements || 0) },
    { label: t('results.cssRules'), value: number(analysis.css?.ruleCount || 0) },
    { label: t('results.jsFunctions'), value: number(analysis.js?.functionCount || 0) },
  ];

  return el('div', { style: { padding: 'var(--space-4)', borderTop: '1px solid var(--border-subtle)' } }, [
    el('div.small.strong', { style: { marginBottom: 'var(--space-2)' } }, [
      icon('activity', 14), ' ', t('results.analysis'),
    ]),
    el('div.row.wrap', { style: { gap: 'var(--space-4)' } }, facts.map((fact) => (
      el('span.xs.dim', {}, [el('span.strong', { text: fact.value }), ' ', fact.label])
    ))),
    analysis.js?.apis?.length
      ? el('div.row.wrap', { style: { gap: 'var(--space-1)', marginTop: 'var(--space-2)' } }, [
        el('span.xs.dim', { text: `${t('results.apisUsed')}:` }),
        ...analysis.js.apis.slice(0, 10).map((name) => el('span.chip', { text: name })),
      ])
      : null,
    analysis.js?.riskyApis?.length
      ? el('div.row.wrap', { style: { gap: 'var(--space-1)', marginTop: 'var(--space-2)' } }, [
        el('span.xs', { style: { color: 'var(--danger-text)' }, text: `${t('results.riskyApis')}:` }),
        ...analysis.js.riskyApis.map((name) => el('span.badge.badge--danger', { text: name })),
      ])
      : null,
  ]);
}
