import { el, render } from '../core/dom.js';
import { t } from '../core/i18n.js';
import { icon } from '../core/icons.js';
import api from '../core/api.js';
import { href, navigate, currentLocation } from '../core/router.js';
import { errorState, skeletonRows, emptyState, bindAsyncButton } from '../core/ui.js';
import { percent, number, dateOnly, scoreVariant } from '../core/format.js';
import { pageHeader } from '../components/shell.js';

export async function renderGradebook(outlet) {
  const { queryParams } = currentLocation();
  const missing = queryParams.missing === 'zero' ? 'zero' : 'blank';
  const groupId = queryParams.group || '';

  const host = el('div');
  render(outlet, el('div.container', {}, [
    pageHeader({ title: t('gradebook.title'), subtitle: t('gradebook.subtitle') }),
    host,
  ]));
  render(host, skeletonRows(8));

  let table;
  let groups = [];
  try {
    [table, groups] = await Promise.all([
      api.reports.gradebook({ missing: missing === 'zero' ? 'zero' : undefined, group: groupId || undefined }),
      api.groups.list({ limit: 100 }).catch(() => []),
    ]);
  } catch (error) {
    errorState(host, error, () => renderGradebook(outlet));
    return;
  }

  const exportButton = el('button.btn.btn--ghost', { type: 'button' }, [icon('download', 15), t('gradebook.exportCsv')]);
  bindAsyncButton(exportButton, async () => {
    await api.reports.gradebookCsv({
      missing: missing === 'zero' ? 'zero' : undefined,
      group: groupId || undefined,
    });
  });

  render(outlet, el('div.container', {}, [
    pageHeader({
      title: t('gradebook.title'),
      subtitle: table.group ? table.group.name : t('gradebook.subtitle'),
      actions: [exportButton],
    }),

    controls({ groups, groupId, missing }),
    summary(table),
    table.rows.length === 0
      ? emptyState({ title: t('gradebook.empty'), iconName: 'award' })
      : grid(table),
  ]));
}

function controls({ groups, groupId, missing }) {
  const go = (params) => {
    const search = new URLSearchParams();
    for (const [key, value] of Object.entries(params)) if (value) search.set(key, value);
    const query = search.toString();
    navigate(`/gradebook${query ? `?${query}` : ''}`);
  };

  const groupSelect = el('select.select', {
    style: { maxWidth: '260px' },
    onchange: (event) => go({ group: event.target.value, missing: missing === 'zero' ? 'zero' : '' }),
  }, [
    el('option', { value: '' }, t('gradebook.allGroups')),
    ...groups.map((group) => el('option', { value: group.id }, group.name)),
  ]);
  groupSelect.value = groupId;

  return el('div.row.wrap.gradebook__controls', {}, [
    groupSelect,
    el('div.segmented', {}, [
      ['blank', t('gradebook.missingBlank')],
      ['zero', t('gradebook.missingZero')],
    ].map(([key, label]) => el('button.segmented__option', {
      type: 'button',
      'aria-pressed': String(key === missing),
      onclick: () => go({ group: groupId, missing: key === 'zero' ? 'zero' : '' }),
    }, label))),
    el('p.xs.dim.gradebook__hint', { text: t('gradebook.missingHint') }),
  ]);
}

function summary(table) {
  const penalty = table.policy?.latePenaltyPercentPerDay || 0;

  const tiles = [
    { label: t('gradebook.classAverage'), value: table.summary.classAverage === null ? '—' : percent(table.summary.classAverage) },
    { label: t('landing.statStudents'), value: number(table.summary.students) },
    { label: t('nav.exercises'), value: number(table.summary.exercises) },
    { label: t('gradebook.submitted'), value: number(table.summary.submitted || 0) },
  ];

  return el('div', {}, [
    el('div.stat-grid', {}, tiles.map((tile) => el('div.stat', {}, [
      el('div.stat__label', { text: tile.label }),
      el('div.stat__value', { text: tile.value }),
    ]))),
    el('p.xs.dim', { style: { marginBlockStart: 'var(--space-2)' } }, [
      icon('clock', 12),
      penalty > 0 ? t('gradebook.penaltyActive', { n: penalty }) : t('gradebook.noPenalty'),
    ]),
  ]);
}

function grid(table) {
  const header = el('tr', {}, [
    el('th.gradebook__student-head', { scope: 'col' }, t('gradebook.student')),
    ...table.exercises.map((exercise, index) => el('th.gradebook__exercise-head', { scope: 'col' }, [
      el('a.gradebook__exercise-link', { href: href(`/exercises/${exercise.slug}`), title: exercise.title },
        el('span.gradebook__exercise-title', { text: exercise.title })),
      exercise.dueAt ? el('span.gradebook__due', { text: dateOnly(exercise.dueAt) }) : null,
      columnStat(table.columns?.[index]),
    ])),
    el('th.gradebook__average-head', { scope: 'col' }, t('gradebook.average')),
  ]);

  const body = table.rows.map((row) => el('tr', {}, [
    el('th.gradebook__student', { scope: 'row' }, [
      el('span.gradebook__student-name', { text: row.student.name }),
      row.student.studentId ? el('span.gradebook__student-id', { text: row.student.studentId }) : null,
    ]),
    ...row.cells.map((cell) => cellNode(cell)),
    el('td.gradebook__average', {}, row.average === null
      ? el('span.dim', { text: '—' })
      : el('span.badge.badge--lg', { class: `badge--${scoreVariant(row.average)}`, text: percent(row.average) })),
  ]));

  return el('div.gradebook__scroll', {}, el('table.gradebook__table', {}, [
    el('thead', {}, header),
    el('tbody', {}, body),
  ]));
}

function columnStat(column) {
  if (!column || column.average === null) return null;
  return el('span.gradebook__column-stat', {
    text: `${percent(column.average)} · ${number(column.solved)}★`,
  });
}

function cellNode(cell) {
  if (cell.score === null) {
    return el('td.gradebook__cell.gradebook__cell--empty', { title: t('gradebook.notSubmitted') },
      el('span', { 'aria-label': t('gradebook.notSubmitted'), text: '—' }));
  }

  const notes = [];
  if (cell.daysLate > 0) notes.push(t('gradebook.daysLate', { n: cell.daysLate }));
  if (cell.penalty > 0) notes.push(t('gradebook.penaltyApplied', { n: percent(cell.penalty) }));
  if (cell.overridden) notes.push(t('gradebook.overridden'));

  return el('td.gradebook__cell', { title: notes.join(' · ') || t('gradebook.openSubmission') },
    el('a.gradebook__score', {
      class: `gradebook__score--${scoreVariant(cell.score)}`,
      href: href(`/submissions/${cell.submission}`),
    }, [
      el('span', { text: percent(cell.score) }),
      cell.daysLate > 0 ? el('span.gradebook__flag', { 'aria-hidden': 'true' }, icon('clock', 10)) : null,
      cell.overridden ? el('span.gradebook__flag', { 'aria-hidden': 'true' }, icon('edit', 10)) : null,
    ]));
}
