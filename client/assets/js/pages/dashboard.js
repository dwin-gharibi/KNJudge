import { el, render } from '../core/dom.js';
import { t } from '../core/i18n.js';
import { icon } from '../core/icons.js';
import api from '../core/api.js';
import { getUser, isStaff } from '../core/store.js';
import { href } from '../core/router.js';
import { emptyState, errorState, skeletonCards } from '../core/ui.js';
import { percent, number, relativeTime, scoreVariant } from '../core/format.js';
import { pageHeader } from '../components/shell.js';
import {
  lineChart, barList, scoreDial, donutChart, heatmap, stackedBar, barChart,
} from '../components/charts.js';

export async function renderDashboard(outlet) {
  const user = getUser();
  render(outlet, el('div.container', {}, [
    pageHeader({
      title: t('dashboard.greeting', { name: user?.name || '' }),
      subtitle: t('dashboard.subtitle'),
    }),
    skeletonCards(4),
  ]));

  try {
    const [progress, exercises, recent] = await Promise.all([
      api.reports.me(),
      api.exercises.list({ limit: 6 }),
      api.submissions.mine({ limit: 5 }),
    ]);

    render(outlet, el('div.container', {}, [
      pageHeader({
        title: t('dashboard.greeting', { name: user?.name || '' }),
        subtitle: t('dashboard.subtitle'),
        actions: [
          el('a.btn.btn--primary', { href: href('/exercises') }, [
            icon('code', 16), t('dashboard.continueLearning'),
          ]),
        ],
      }),

      statTiles(progress.summary),

      el('div.grid.grid--sidebar-right', { style: { marginBlockStart: 'var(--space-6)' } }, [
        el('div.stack', {}, [
          scoreTrendCard(progress.timeline),
          activityCard(progress.timeline),
          effortCard(progress.perExercise),
          recentSubmissionsCard(recent),
        ]),
        el('div.stack', {}, [
          difficultyCard(progress.perExercise),
          weakAreasCard(progress.byAssertionGroup),
          nextUpCard(exercises, progress.perExercise),
        ]),
      ]),
    ]));
  } catch (error) {
    errorState(outlet, error, () => renderDashboard(outlet));
  }
}

function statTiles(summary = {}) {
  const tiles = [
    {
      label: t('dashboard.solved'),
      value: `${number(summary.exercisesSolved || 0)} / ${number(summary.publishedExercises || 0)}`,
      iconName: 'check',
      meta: percent(summary.completionRate || 0),
    },
    {
      label: t('dashboard.attempted'),
      value: number(summary.exercisesAttempted || 0),
      iconName: 'target',
    },
    {
      label: t('dashboard.submissions'),
      value: number(summary.totalAttempts || 0),
      iconName: 'send',
    },
    {
      label: t('dashboard.averageScore'),
      value: percent(summary.averageBestScore || 0),
      iconName: 'award',
    },
  ];

  return el('div.stat-grid.stagger', {}, tiles.map((tile) => el('div.stat', {}, [
    el('div.stat__label', {}, [icon(tile.iconName, 14), tile.label]),
    el('div.stat__value', { text: tile.value }),
    tile.meta ? el('div.stat__meta', { text: tile.meta }) : null,
  ])));
}

function activityCard(timeline = []) {
  const byDay = new Map();
  for (const entry of timeline) {
    if (!entry.createdAt) continue;
    const day = String(entry.createdAt).slice(0, 10);
    byDay.set(day, (byDay.get(day) || 0) + 1);
  }

  const days = [...byDay.entries()].map(([date, count]) => ({ date, count }));
  const activeDays = days.length;
  const busiest = days.reduce((best, day) => (day.count > (best?.count || 0) ? day : best), null);

  return el('div.card', {}, [
    el('div.card__header', {}, [
      el('div', {}, [
        el('div.card__title', { text: t('dashboard.activity') }),
        el('div.xs.dim', { text: t('dashboard.activityHint') }),
      ]),
      el('span.grow'),
      activeDays > 0
        ? el('span.xs.dim', {
          text: t('dashboard.activeDays', { n: number(activeDays), busiest: number(busiest?.count || 0) }),
        })
        : null,
    ]),
    el('div.card__body', {}, activeDays > 0
      ? heatmap(days, { label: t('dashboard.activity') })
      : emptyState({ title: t('dashboard.noSubmissionsYet'), iconName: 'calendar' })),
  ]);
}

function effortCard(perExercise = []) {
  const solved = perExercise.filter((row) => row.solved);
  if (solved.length === 0) return null;

  const buckets = new Map([['1', 0], ['2', 0], ['3', 0], ['4', 0], ['5+', 0]]);
  for (const row of solved) {
    const key = row.attempts >= 5 ? '5+' : String(row.attempts);
    buckets.set(key, (buckets.get(key) || 0) + 1);
  }

  const firstTime = buckets.get('1') || 0;

  return el('div.card', {}, [
    el('div.card__header', {}, [
      el('div', {}, [
        el('div.card__title', { text: t('dashboard.effort') }),
        el('div.xs.dim', { text: t('dashboard.effortHint') }),
      ]),
      el('span.grow'),
      el('span.badge.badge--success', {
        text: t('dashboard.firstTime', { n: number(firstTime) }),
      }),
    ]),
    el('div.card__body', {}, barChart(
      [...buckets.entries()].map(([label, value]) => ({
        label,
        value,
        variant: label === '1' ? 'success' : undefined,
      })),
      { height: 170, label: t('dashboard.effort') },
    )),
  ]);
}

function difficultyCard(perExercise = []) {
  const order = ['easy', 'medium', 'hard'];
  const colors = {
    easy: 'var(--success)',
    medium: 'var(--warning)',
    hard: 'var(--danger)',
  };

  const solved = perExercise.filter((row) => row.solved);
  const segments = order.map((level) => ({
    label: t(`exercises.${level}`),
    value: solved.filter((row) => row.exercise?.difficulty === level).length,
    color: colors[level],
  }));

  const attempted = perExercise.length;

  return el('div.card', {}, [
    el('div.card__header', {}, [
      el('div', {}, [
        el('div.card__title', { text: t('dashboard.byDifficulty') }),
        el('div.xs.dim', { text: t('dashboard.byDifficultyHint') }),
      ]),
    ]),
    el('div.card__body', {}, solved.length > 0
      ? el('div.stack', {}, [
        donutChart(segments, { label: t('dashboard.solved'), size: 156 }),
        el('div', {}, [
          el('div.xs.dim', {
            style: { marginBlockEnd: 'var(--space-1)' },
            text: t('dashboard.attemptedSplit', {
              solved: number(solved.length), attempted: number(attempted),
            }),
          }),
          stackedBar([
            { label: t('dashboard.solved'), value: solved.length, color: 'var(--success)' },
            { label: t('dashboard.attempted'), value: attempted - solved.length, color: 'var(--border-strong)' },
          ], { label: t('dashboard.byDifficulty') }),
        ]),
      ])
      : emptyState({ title: t('dashboard.noSubmissionsYet'), iconName: 'target' })),
  ]);
}

function scoreTrendCard(timeline = []) {
  const points = timeline.map((entry, index) => ({
    label: entry.exercise?.title || `#${index + 1}`,
    value: entry.score,
  }));

  return el('div.card', {}, [
    el('div.card__header', {}, [
      el('div', {}, [
        el('div.card__title', { text: t('dashboard.scoreTrend') }),
        el('div.xs.dim', { text: t('dashboard.scoreTrendHint') }),
      ]),
    ]),
    el('div.card__body', {}, points.length
      ? lineChart(points, { label: t('dashboard.scoreTrend') })
      : emptyState({ title: t('dashboard.noSubmissionsYet'), hint: t('dashboard.noSubmissionsHint'), iconName: 'activity' })),
  ]);
}

function recentSubmissionsCard(recent = []) {
  return el('div.card', {}, [
    el('div.card__header', {}, [
      el('div.card__title', { text: t('dashboard.recentSubmissions') }),
      el('a.btn.btn--ghost.btn--sm', { href: href('/submissions') }, t('app.more')),
    ]),
    recent.length === 0
      ? el('div.card__body', {}, emptyState({
        title: t('dashboard.noSubmissionsYet'),
        hint: t('dashboard.noSubmissionsHint'),
        action: el('a.btn.btn--primary.btn--sm', { href: href('/exercises') }, t('exercises.title')),
      }))
      : el('div.card__body.card__body--flush', {}, el('div.table-wrap', { style: { border: 'none' } },
        el('table.table', {}, [
          el('thead', {}, el('tr', {}, [
            el('th', { text: t('submissions.exercise') }),
            el('th', { text: t('results.score') }),
            el('th', { text: t('submissions.submittedAt') }),
          ])),
          el('tbody', {}, recent.map((submission) => el('tr.is-clickable', {
            onclick: () => { window.location.hash = `/submissions/${submission.id}`; },
          }, [
            el('td', {}, el('div.truncate', { text: submission.exercise?.title || '—' })),
            el('td', {}, el(`span.badge.badge--${scoreVariant(submission.effectiveScore ?? submission.score)}`, {
              text: percent(submission.effectiveScore ?? submission.score),
            })),
            el('td.small.muted.nowrap', { text: relativeTime(submission.createdAt) }),
          ]))),
        ]))),
  ]);
}

function weakAreasCard(groups = []) {
  const rows = groups
    .filter((group) => group.attempts >= 2)
    .slice(0, 6)
    .map((group) => ({
      label: groupLabel(group.group),
      value: group.passRate,
      detail: `${number(group.passes)}/${number(group.attempts)}`,
      variant: group.passRate >= 80 ? 'success' : group.passRate >= 50 ? 'warning' : 'danger',
    }));

  return el('div.card', {}, [
    el('div.card__header', {}, el('div', {}, [
      el('div.card__title', { text: t('dashboard.weakAreas') }),
      el('div.xs.dim', { text: t('dashboard.weakAreasHint') }),
    ])),
    el('div.card__body', {}, rows.length
      ? barList(rows)
      : emptyState({
        title: t('dashboard.noWeakAreas'),
        hint: t('dashboard.noWeakAreasHint'),
        iconName: 'target',
      })),
  ]);
}

function nextUpCard(exercisesResponse, perExercise = []) {
  const solved = new Set(perExercise.filter((row) => row.solved).map((row) => row.exercise.id));
  const list = (Array.isArray(exercisesResponse) ? exercisesResponse : [])
    .filter((exercise) => !solved.has(exercise.id))
    .slice(0, 4);

  return el('div.card', {}, [
    el('div.card__header', {}, el('div.card__title', { text: t('dashboard.continueLearning') })),
    el('div.card__body.card__body--flush', {}, list.length
      ? el('div', {}, list.map((exercise) => el('a', {
        href: href(`/exercises/${exercise.slug || exercise.id}`),
        style: {
          display: 'flex',
          alignItems: 'center',
          gap: 'var(--space-3)',
          padding: 'var(--space-3) var(--space-5)',
          borderBottom: '1px solid var(--border-subtle)',
          color: 'inherit',
        },
      }, [
        scoreDial(exercise.myProgress?.bestScore ?? 0, { size: 'sm' }),
        el('div.grow', {}, [
          el('div.truncate.strong.small', { text: exercise.title }),
          el('div.xs.dim', {
            text: `${number(exercise.stats?.testCount || 0)} ${t('exercises.tests')}`,
          }),
        ]),
        icon('chevronRight', 16),
      ])))
      : el('div.card__body', {}, emptyState({
        title: t('dashboard.allSolved'),
        hint: t('dashboard.allSolvedHint'),
        iconName: 'award',
        action: el('a.btn.btn--secondary.btn--sm', { href: href('/exercises') }, t('exercises.title')),
      }))),
  ]);
}

function groupLabel(group) {
  const labels = { html: 'HTML', css: 'CSS', js: 'JavaScript', runtime: t('results.runtimeBadge'), other: t('app.unknown') };
  return labels[group] || group;
}

export async function renderHome(outlet) {
  if (isStaff()) {
    const { renderReports } = await import('./reports.js');
    return renderReports(outlet);
  }
  return renderDashboard(outlet);
}
