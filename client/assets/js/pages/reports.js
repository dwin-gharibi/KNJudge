import { el, render, downloadFile } from '../core/dom.js';
import { t } from '../core/i18n.js';
import { icon } from '../core/icons.js';
import api from '../core/api.js';
import { navigate, currentLocation } from '../core/router.js';
import { errorState, skeletonCards, emptyState } from '../core/ui.js';
import { percent, number, relativeTime, duration, toCsv, dateOnly } from '../core/format.js';
import { pageHeader } from '../components/shell.js';
import { barChart, barList, lineChart } from '../components/charts.js';

const RANGES = [
  { key: '7', label: 'reports.last7', days: 7 },
  { key: '30', label: 'reports.last30', days: 30 },
  { key: '90', label: 'reports.last90', days: 90 },
  { key: 'all', label: 'reports.allTime', days: 3650 },
];

export async function renderReports(outlet) {
  const { queryParams } = currentLocation();
  const rangeKey = queryParams.range || '30';
  const range = RANGES.find((entry) => entry.key === rangeKey) || RANGES[1];
  const since = new Date(Date.now() - range.days * 86_400_000).toISOString();

  render(outlet, el('div.container', {}, [
    pageHeader({ title: t('reports.title'), subtitle: t('reports.subtitle') }),
    skeletonCards(4),
  ]));

  try {
    const [exercisesReport, submissionsReport, usersReport] = await Promise.all([
      api.reports.exercises(),
      api.reports.submissions({ since }),
      api.reports.users({ limit: 50 }),
    ]);

    render(outlet, el('div.container', {}, [
      pageHeader({
        title: t('reports.title'),
        subtitle: t('reports.subtitle'),
        actions: [
          el('div.segmented', {}, RANGES.map((entry) => el('button.segmented__option', {
            type: 'button',
            'aria-pressed': String(entry.key === range.key),
            onclick: () => navigate(`/reports?range=${entry.key}`, { replace: true }),
          }, t(entry.label)))),
        ],
      }),

      summaryTiles(submissionsReport.summary),

      el('div.grid.grid--2', { style: { marginBlockStart: 'var(--space-6)' } }, [
        chartCard(t('reports.dailyVolume'), barChart(
          submissionsReport.daily.map((day) => ({ label: day.date.slice(5), value: day.count })),
          { label: t('reports.dailyVolume') },
        )),
        chartCard(t('reports.scoreDistribution'), barChart(
          submissionsReport.histogram.map((bucket) => ({
            label: bucket.from === null ? '?' : `${bucket.from}`,
            value: bucket.count,
            variant: bucket.from >= 90 ? 'success' : bucket.from >= 50 ? 'warning' : 'danger',
          })),
          { label: t('reports.scoreDistribution') },
        )),
      ]),

      el('div.grid.grid--2', { style: { marginBlockStart: 'var(--space-4)' } }, [
        chartCard(t('reports.byCategory'), barList(
          submissionsReport.byAssertionGroup.map((group) => ({
            label: groupLabel(group.group),
            value: group.passRate,
            detail: `${number(group.passes)}/${number(group.attempts)}`,
            variant: group.passRate >= 80 ? 'success' : group.passRate >= 50 ? 'warning' : 'danger',
          })),
        )),
        hardestTestsCard(exercisesReport.hardestTests),
      ]),

      exercisesCard(exercisesReport.exercises),
      studentsCard(usersReport),
    ]));
  } catch (error) {
    errorState(outlet, error, () => renderReports(outlet));
  }
}

function summaryTiles(summary = {}) {
  const tiles = [
    { label: t('dashboard.submissions'), value: number(summary.total || 0), iconName: 'send' },
    { label: t('reports.usersReport'), value: number(summary.studentCount || 0), iconName: 'users' },
    { label: t('dashboard.averageScore'), value: percent(summary.averageScore || 0), iconName: 'award' },
    { label: t('results.coverage'), value: percent(summary.averageCoverage || 0), iconName: 'target' },
    { label: t('submissions.late'), value: number(summary.lateCount || 0), iconName: 'clock' },
    { label: t('admin.avgGrading'), value: duration(summary.averageGradingMs || 0), iconName: 'zap' },
  ];

  return el('div.stat-grid', {}, tiles.map((tile) => el('div.stat', {}, [
    el('div.stat__label', {}, [icon(tile.iconName, 14), tile.label]),
    el('div.stat__value', { text: tile.value }),
  ])));
}

function chartCard(title, body, hint) {
  return el('div.card', {}, [
    el('div.card__header', {}, el('div', {}, [
      el('div.card__title', { text: title }),
      hint ? el('div.xs.dim', { text: hint }) : null,
    ])),
    el('div.card__body', {}, body),
  ]);
}

function hardestTestsCard(hardest = []) {
  return el('div.card', {}, [
    el('div.card__header', {}, el('div', {}, [
      el('div.card__title', { text: t('reports.hardestTests') }),
      el('div.xs.dim', { text: t('reports.hardestTestsHint') }),
    ])),
    el('div.card__body', {}, hardest.length
      ? barList(hardest.slice(0, 8).map((entry) => ({
        label: `${entry.test || '—'} · ${entry.exercise || ''}`,
        value: entry.passRate,
        detail: `${number(entry.passes)}/${number(entry.attempts)}`,
        variant: entry.passRate >= 60 ? 'warning' : 'danger',
      })))
      : emptyState({ title: '—', iconName: 'check' })),
  ]);
}

function exercisesCard(exercises = []) {
  return el('div.card', { style: { marginBlockStart: 'var(--space-4)' } }, [
    el('div.card__header', {}, [
      el('div.card__title', { text: t('reports.exercisesReport') }),
      el('button.btn.btn--ghost.btn--sm', {
        type: 'button',
        onclick: () => downloadFile('knjudge-exercises.csv', toCsv(exercises, [
          { label: 'Exercise', value: (row) => row.exercise.title },
          { label: 'Difficulty', value: (row) => row.exercise.difficulty },
          { label: 'Submissions', key: 'submissions' },
          { label: 'Students', key: 'studentCount' },
          { label: 'Average score', key: 'averageScore' },
          { label: 'Full marks', key: 'fullMarks' },
          { label: 'Solve rate', key: 'solveRate' },
        ]), 'text/csv;charset=utf-8'),
      }, [icon('download', 14), t('reports.downloadCsv')]),
    ]),
    exercises.length === 0
      ? el('div.card__body', {}, emptyState({ title: t('exercises.empty'), iconName: 'chart' }))
      : el('div.table-wrap', { style: { border: 'none', borderRadius: 0 } }, el('table.table', {}, [
        el('thead', {}, el('tr', {}, [
          el('th', { text: t('submissions.exercise') }),
          el('th', { text: t('dashboard.submissions') }),
          el('th', { text: t('exercises.solvers') }),
          el('th', { text: t('dashboard.averageScore') }),
          el('th', { text: t('reports.passRate') }),
          el('th', { text: t('reports.lastActivity') }),
        ])),
        el('tbody', {}, exercises.map((row) => el('tr.is-clickable', {
          onclick: () => navigate(`/manage/${row.exercise.id}`),
        }, [
          el('td', {}, [
            el('div.strong.truncate', { text: row.exercise.title }),
            el('div.xs.dim', { text: `${number(row.exercise.testCount || 0)} ${t('exercises.tests')}` }),
          ]),
          el('td.tnum', { text: number(row.submissions) }),
          el('td.tnum', { text: number(row.studentCount) }),
          el('td.tnum', { text: percent(row.averageScore) }),
          el('td', {}, el('div.progress', { style: { minWidth: '80px' } },
            el(`div.progress__bar${row.solveRate >= 60 ? '--success' : ''}`, {
              class: `progress__bar ${row.solveRate >= 60 ? 'progress__bar--success' : row.solveRate >= 30 ? 'progress__bar--warning' : 'progress__bar--danger'}`,
              style: { width: `${Math.min(100, row.solveRate)}%` },
            }))),
          el('td.small.muted.nowrap', { text: relativeTime(row.lastSubmissionAt) }),
        ]))),
      ])),
  ]);
}

function studentsCard(report) {
  const users = report.users || [];
  const inactive = report.neverSubmitted || [];

  return el('div.card', { style: { marginBlockStart: 'var(--space-4)' } }, [
    el('div.card__header', {}, [
      el('div.card__title', { text: t('reports.usersReport') }),
      el('button.btn.btn--ghost.btn--sm', {
        type: 'button',
        onclick: () => downloadFile('knjudge-students.csv', toCsv(users, [
          { label: 'Name', value: (row) => row.student.name },
          { label: 'Email', value: (row) => row.student.email },
          { label: 'Student ID', value: (row) => row.student.studentId || '' },
          { label: 'Solved', key: 'exercisesSolved' },
          { label: 'Attempted', key: 'exercisesAttempted' },
          { label: 'Attempts', key: 'totalAttempts' },
          { label: 'Average best score', key: 'averageBestScore' },
          { label: 'Completion %', key: 'completionRate' },
          { label: 'Last activity', value: (row) => dateOnly(row.lastActivityAt) },
        ]), 'text/csv;charset=utf-8'),
      }, [icon('download', 14), t('reports.downloadCsv')]),
    ]),
    el('div.table-wrap', { style: { border: 'none', borderRadius: 0 } }, el('table.table', {}, [
      el('thead', {}, el('tr', {}, [
        el('th', { text: t('submissions.student') }),
        el('th', { text: t('reports.exercisesSolved') }),
        el('th', { text: t('reports.totalAttempts') }),
        el('th', { text: t('dashboard.averageScore') }),
        el('th', { text: t('dashboard.completion') }),
        el('th', { text: t('reports.lastActivity') }),
      ])),
      el('tbody', {}, users.map((row) => el('tr', {}, [
        el('td', {}, el('div.row', {}, [
          el('div.avatar.avatar--sm', {
            style: { '--avatar-hue': String(row.student.avatarSeed ?? 232) },
            text: (row.student.name || '?').slice(0, 1),
          }),
          el('div', {}, [
            el('div.small.truncate', { text: row.student.name }),
            el('div.xs.dim.mono', { text: row.student.studentId || row.student.email }),
          ]),
        ])),
        el('td.tnum', { text: number(row.exercisesSolved) }),
        el('td.tnum', { text: number(row.totalAttempts) }),
        el('td.tnum', { text: percent(row.averageBestScore) }),
        el('td', {}, el('div.row', { style: { gap: 'var(--space-2)' } }, [
          el('div.progress', { style: { minWidth: '70px' } },
            el('div.progress__bar', { style: { width: `${Math.min(100, row.completionRate)}%` } })),
          el('span.xs.tnum.dim', { text: percent(row.completionRate, { decimals: 0 }) }),
        ])),
        el('td.small.muted.nowrap', { text: relativeTime(row.lastActivityAt) }),
      ]))),
    ])),
    inactive.length > 0
      ? el('div.card__footer', {}, [
        el('div.xs.strong', {}, [icon('alertTriangle', 13), ' ', t('reports.neverSubmitted'), ` (${number(inactive.length)})`]),
        el('div.xs.dim', { text: t('reports.neverSubmittedHint') }),
        el('div.row.wrap', { style: { gap: 'var(--space-1)', marginTop: 'var(--space-2)' } },
          inactive.slice(0, 20).map((user) => el('span.chip', { text: user.name }))),
      ])
      : null,
  ]);
}

function groupLabel(group) {
  const labels = { html: 'HTML', css: 'CSS', js: 'JavaScript', runtime: t('results.runtimeBadge') };
  return labels[group] || group;
}

export async function renderProgress(outlet) {
  render(outlet, el('div.container', {}, skeletonCards(3)));

  try {
    const report = await api.reports.me();

    render(outlet, el('div.container', {}, [
      pageHeader({ title: t('nav.progress'), subtitle: t('dashboard.subtitle') }),

      el('div.stat-grid', {}, [
        { label: t('dashboard.solved'), value: `${number(report.summary.exercisesSolved)} / ${number(report.summary.publishedExercises)}`, iconName: 'check' },
        { label: t('dashboard.attempted'), value: number(report.summary.exercisesAttempted), iconName: 'target' },
        { label: t('dashboard.submissions'), value: number(report.summary.totalAttempts), iconName: 'send' },
        { label: t('dashboard.completion'), value: percent(report.summary.completionRate), iconName: 'activity' },
      ].map((tile) => el('div.stat', {}, [
        el('div.stat__label', {}, [icon(tile.iconName, 14), tile.label]),
        el('div.stat__value', { text: tile.value }),
      ]))),

      el('div.grid.grid--2', { style: { marginBlockStart: 'var(--space-6)' } }, [
        chartCard(t('dashboard.scoreTrend'), lineChart(
          report.timeline.map((entry, index) => ({ label: `#${index + 1}`, value: entry.score })),
        ), t('dashboard.scoreTrendHint')),
        chartCard(t('dashboard.weakAreas'), barList(
          report.byAssertionGroup.map((group) => ({
            label: groupLabel(group.group),
            value: group.passRate,
            detail: `${number(group.passes)}/${number(group.attempts)}`,
            variant: group.passRate >= 80 ? 'success' : group.passRate >= 50 ? 'warning' : 'danger',
          })),
        ), t('dashboard.weakAreasHint')),
      ]),

      el('div.card', { style: { marginBlockStart: 'var(--space-4)' } }, [
        el('div.card__header', {}, el('div.card__title', { text: t('exercises.title') })),
        el('div.table-wrap', { style: { border: 'none', borderRadius: 0 } }, el('table.table', {}, [
          el('thead', {}, el('tr', {}, [
            el('th', { text: t('submissions.exercise') }),
            el('th', { text: t('exercises.yourBest') }),
            el('th', { text: t('exercises.attempts') }),
            el('th', { text: t('reports.lastActivity') }),
          ])),
          el('tbody', {}, report.perExercise.map((row) => el('tr.is-clickable', {
            onclick: () => navigate(`/exercises/${row.exercise.slug || row.exercise.id}`),
          }, [
            el('td', {}, el('div.row', {}, [
              row.solved ? el('span', { style: { color: 'var(--success)' } }, icon('check', 15)) : null,
              el('span.truncate', { text: row.exercise.title }),
            ])),
            el('td', {}, el('div.progress', { style: { minWidth: '90px' } },
              el('div.progress__bar', {
                class: `progress__bar ${row.bestScore >= 100 ? 'progress__bar--success' : ''}`,
                style: { width: `${Math.min(100, row.bestScore)}%` },
              }))),
            el('td.tnum', { text: number(row.attempts) }),
            el('td.small.muted.nowrap', { text: relativeTime(row.lastAt) }),
          ]))),
        ])),
      ]),
    ]));
  } catch (error) {
    errorState(outlet, error, () => renderProgress(outlet));
  }
}
