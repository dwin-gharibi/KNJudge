import { el, render } from '../core/dom.js';
import { t } from '../core/i18n.js';
import { icon } from '../core/icons.js';
import api from '../core/api.js';
import { isStaff, getUser } from '../core/store.js';
import { href } from '../core/router.js';
import { emptyState, errorState, skeletonRows, toast, confirm } from '../core/ui.js';
import { percent, number, dateTime, relativeTime, scoreVariant } from '../core/format.js';
import { pageHeader } from '../components/shell.js';
import { renderResults } from '../components/results.js';
import { codeBlock } from '../components/highlight.js';
import { lineChart } from '../components/charts.js';
import { prose } from '../components/markdown.js';
import { languageOf } from '../components/file-store.js';

export async function renderMySubmissions(outlet) {
  render(outlet, el('div.container', {}, [
    pageHeader({ title: t('submissions.title'), subtitle: t('submissions.subtitle') }),
    skeletonRows(6),
  ]));

  try {
    const submissions = await api.submissions.mine({ limit: 50 });

    render(outlet, el('div.container', {}, [
      pageHeader({ title: t('submissions.title'), subtitle: t('submissions.subtitle') }),
      submissions.length === 0
        ? emptyState({
          title: t('submissions.empty'),
          hint: t('submissions.emptyHint'),
          action: el('a.btn.btn--primary', { href: href('/exercises') }, t('exercises.title')),
          iconName: 'inbox',
        })
        : submissionsTable(submissions, { showStudent: false }),
    ]));
  } catch (error) {
    errorState(outlet, error, () => renderMySubmissions(outlet));
  }
}

export function submissionsTable(submissions, { showStudent = false } = {}) {
  return el('div.table-wrap', {}, el('table.table', {}, [
    el('thead', {}, el('tr', {}, [
      showStudent ? el('th', { text: t('submissions.student') }) : null,
      el('th', { text: t('submissions.exercise') }),
      el('th', { text: t('submissions.revision') }),
      el('th', { text: t('results.score') }),
      el('th', { text: t('results.coverage') }),
      el('th', { text: t('submissions.submittedAt') }),
      el('th', { text: '' }),
    ])),
    el('tbody', {}, submissions.map((submission) => {
      const score = submission.effectiveScore ?? submission.score;
      return el('tr.is-clickable', {
        onclick: () => { window.location.hash = `/submissions/${submission.id}`; },
      }, [
        showStudent
          ? el('td', {}, el('div.row', {}, [
            el('div.avatar.avatar--sm', {
              style: { '--avatar-hue': String(submission.student?.avatarSeed ?? 232) },
              text: (submission.student?.name || '?').slice(0, 1),
            }),
            el('div', {}, [
              el('div.small.truncate', { text: submission.student?.name || '—' }),
              submission.student?.studentId
                ? el('div.xs.dim.mono', { text: submission.student.studentId })
                : null,
            ]),
          ]))
          : null,
        el('td', {}, el('div.truncate', { text: submission.exercise?.title || '—' })),
        el('td.tnum', { text: `#${number(submission.revision)}` }),
        el('td', {}, el(`span.badge.badge--${scoreVariant(score)}`, { text: percent(score) })),
        el('td.tnum.small.muted', { text: percent(submission.coverage) }),
        el('td.small.muted.nowrap', { title: dateTime(submission.createdAt), text: relativeTime(submission.createdAt) }),
        el('td', {}, el('div.row', { style: { gap: 'var(--space-1)' } }, [
          submission.late ? el('span.badge.badge--warning', { text: t('submissions.late') }) : null,
          submission.hasFeedback ? el('span.badge.badge--info', {}, icon('message', 11)) : null,
          icon('chevronRight', 15),
        ])),
      ]);
    })),
  ]));
}

export async function renderSubmissionDetail(outlet, { params }) {
  render(outlet, el('div.container', {}, skeletonRows(4)));

  try {
    const { submission } = await api.submissions.get(params.id);

    const exerciseRef = submission.exercise?.slug || submission.exercise?.id || submission.exercise;
    const exercise = exerciseRef
      ? await api.exercises.get(exerciseRef).then((payload) => payload.exercise).catch(() => null)
      : null;

    const user = getUser();
    const staff = isStaff();
    const isOwner = String(submission.student?.id || submission.student) === String(user?.id);

    const resultsHost = el('div.card', {});
    renderResults(resultsHost, submission, { dryRun: false });

    let history = [];
    if (isOwner) {
      const all = await api.submissions.mine({ limit: 100 }).catch(() => []);
      history = all
        .filter((entry) => String(entry.exercise?.id || entry.exercise) === String(submission.exercise?.id || submission.exercise))
        .sort((a, b) => a.revision - b.revision);
    }

    render(outlet, el('div.container', {}, [
      pageHeader({
        title: submission.exercise?.title || t('submissions.title'),
        subtitle: `${t('submissions.revision')} #${number(submission.revision)} · ${dateTime(submission.createdAt)}`,
        back: staff && !isOwner
          ? { path: '/review', label: t('review.title') }
          : { path: '/submissions', label: t('submissions.title') },
        actions: [
          submission.exercise?.slug || submission.exercise?.id
            ? el('a.btn.btn--secondary', {
              href: href(`/solve/${submission.exercise.slug || submission.exercise.id}`),
            }, [icon('play', 16), t('exercises.solve')])
            : null,
          staff
            ? el('button.btn.btn--secondary', {
              type: 'button',
              onclick: async (event) => {
                const button = event.currentTarget;
                const proceed = await confirm({
                  title: t('review.regrade'),
                  message: t('review.regradeConfirm'),
                  confirmLabel: t('review.regrade'),
                });
                if (!proceed) return;
                button.disabled = true;
                try {
                  await api.submissions.runTests(submission.id, []);
                  toast.success(t('review.regraded'));
                  renderSubmissionDetail(outlet, { params });
                } catch (error) {
                  toast.error(error.friendlyMessage);
                } finally {
                  button.disabled = false;
                }
              },
            }, [icon('refresh', 16), t('review.regrade')])
            : null,
        ].filter(Boolean),
      }),

      statementCard(exercise),

      el('div.grid.grid--sidebar-right', {}, [
        el('div.stack', {}, [
          resultsHost,
          submission.revision > 1 ? comparePanel(submission) : null,
          sourcesCard(submission.sources, submission.files),
        ]),

        el('div.stack', {}, [
          metaCard(submission),
          submission.feedback ? feedbackCard(submission.feedback) : null,
          staff ? feedbackEditor(submission, outlet, params) : null,
          history.length > 1 ? historyCard(history, submission.id) : null,
        ]),
      ]),
    ]));
  } catch (error) {
    errorState(outlet, error, () => renderSubmissionDetail(outlet, { params }));
  }
}

function statementCard(exercise) {
  if (!exercise?.description) return null;

  return el('details.card.submission__statement', { open: true }, [
    el('summary.card__header', {}, [
      el('div.card__title', {}, [icon('book', 15), t('exercises.statement')]),
      el('span.grow'),
      icon('chevronDown', 15),
    ]),
    el('div.card__body', {}, prose(exercise.description)),
  ]);
}

function sourcesCard(sources = {}, files) {
  const entries = Array.isArray(files) && files.length > 0
    ? files.filter((file) => file && typeof file.path === 'string')
    : [
      { path: 'index.html', content: sources.html },
      { path: 'styles.css', content: sources.css },
      { path: 'app.js', content: sources.javascript },
    ].filter((file) => (file.content || '').trim());

  if (entries.length === 0) return null;

  let active = entries[0].path;
  const body = el('div.card__body.card__body--flush');

  const tabs = el('div.tabs.tabs--scroll', { role: 'tablist' }, entries.map((file) => el('button.tab', {
    type: 'button',
    role: 'tab',
    title: file.path,
    'aria-selected': String(file.path === active),
    onclick: () => {
      active = file.path;
      for (const [index, entry] of entries.entries()) {
        tabs.children[index].setAttribute('aria-selected', String(entry.path === active));
      }
      show();
    },
  }, file.path)));

  function show() {
    const file = entries.find((entry) => entry.path === active) || entries[0];
    render(body, el('div.submission__code', {},
      codeBlock(file.content || '', languageOf(file.path), { showLines: true })));
  }

  show();

  return el('div.card', {}, [
    el('div.card__header', {}, [
      el('div.card__title', { text: t('submissions.viewCode') }),
      el('span.grow'),
      el('span.xs.dim', { text: t('files.fileCount', { n: number(entries.length) }) }),
    ]),
    tabs,
    body,
  ]);
}

function metaCard(submission) {
  const rows = [
    [t('submissions.automaticScore'), percent(submission.score)],
    [t('results.verifiedScore'), percent(submission.verifiedScore)],
    submission.feedback?.scoreOverride !== null && submission.feedback?.scoreOverride !== undefined
      ? [t('submissions.scoreOverride'), percent(submission.feedback.scoreOverride)]
      : null,
    [t('submissions.effectiveScore'), percent(submission.effectiveScore ?? submission.score)],
    [t('results.coverage'), percent(submission.coverage)],
    [t('submissions.status'), submission.status],
    submission.timeSpentMs ? [t('workspace.timeSpent'), Math.round(submission.timeSpentMs / 60000) + 'm'] : null,
    submission.late ? [t('submissions.late'), t('app.yes')] : null,
  ].filter(Boolean);

  return el('div.card', {}, [
    el('div.card__header', {}, el('div.card__title', { text: t('results.score') })),
    el('div.card__body.stack', { style: { gap: 'var(--space-2)' } }, rows.map(([label, value]) => (
      el('div.row-between', {}, [
        el('span.small.muted', { text: label }),
        el('span.small.strong', { text: String(value) }),
      ])
    ))),
  ]);
}

function feedbackCard(feedback) {
  if (!feedback?.body) return null;
  return el('div.card', {}, [
    el('div.card__header', {}, el('div.card__title', {}, [icon('message', 15), ' ', t('submissions.feedback')])),
    el('div.card__body', {}, [
      el('p.small', { text: feedback.body, style: { whiteSpace: 'pre-wrap' } }),
      el('div.xs.dim', {
        style: { marginTop: 'var(--space-3)' },
        text: relativeTime(feedback.updatedAt || feedback.createdAt),
      }),
    ]),
  ]);
}

function feedbackEditor(submission, outlet, params) {
  const body = el('textarea.textarea', {
    rows: 4,
    placeholder: t('review.feedbackBody'),
    value: submission.feedback?.body || '',
  });
  const override = el('input.input', {
    type: 'number',
    min: '0',
    max: '100',
    step: '0.5',
    placeholder: t('review.overrideHint'),
    value: submission.feedback?.scoreOverride ?? '',
  });

  return el('div.card', {}, [
    el('div.card__header', {}, el('div.card__title', { text: t('review.writeFeedback') })),
    el('form.card__body.stack', {
      onsubmit: async (event) => {
        event.preventDefault();
        const button = event.target.querySelector('button[type=submit]');
        button.disabled = true;
        try {
          await api.submissions.feedback(submission.id, {
            body: body.value,
            scoreOverride: override.value === '' ? undefined : Number(override.value),
          });
          toast.success(t('review.saved'));
          renderSubmissionDetail(outlet, { params });
        } catch (error) {
          toast.error(error.friendlyMessage);
        } finally {
          button.disabled = false;
        }
      },
    }, [
      el('div.field', {}, [el('label.field__label', { text: t('review.feedbackBody') }), body]),
      el('div.field', {}, [
        el('label.field__label', { text: t('review.overrideScore') }),
        override,
        el('div.field__hint', { text: t('review.overrideHint') }),
      ]),
      el('button.btn.btn--primary.btn--block', { type: 'submit' }, [icon('save', 16), t('app.save')]),
    ]),
  ]);
}

function historyCard(history, currentId) {
  return el('div.card', {}, [
    el('div.card__header', {}, el('div', {}, [
      el('div.card__title', { text: t('submissions.history') }),
      el('div.xs.dim', { text: t('submissions.compareHint') }),
    ])),
    el('div.card__body', {}, [
      lineChart(history.map((entry) => ({
        label: `#${entry.revision}`,
        value: entry.effectiveScore ?? entry.score,
      })), { height: 140 }),
      el('div.timeline', { style: { marginTop: 'var(--space-4)' } }, history.map((entry) => (
        el('div.timeline__item', {}, [
          el('div.timeline__marker', {}, [
            el(`div.timeline__dot${(entry.effectiveScore ?? entry.score) >= 100 ? '.timeline__dot--pass' : (entry.effectiveScore ?? entry.score) > 0 ? '' : '.timeline__dot--fail'}`),
            el('div.timeline__line'),
          ]),
          el('a.timeline__content', {
            href: href(`/submissions/${entry.id}`),
            style: { color: 'inherit' },
          }, [
            el('div.row-between', {}, [
              el('span.small.strong', {
                text: `#${number(entry.revision)}`,
                style: entry.id === currentId ? { color: 'var(--accent-text)' } : {},
              }),
              el(`span.badge.badge--${scoreVariant(entry.effectiveScore ?? entry.score)}`, {
                text: percent(entry.effectiveScore ?? entry.score),
              }),
            ]),
            el('div.xs.dim', { text: relativeTime(entry.createdAt) }),
          ]),
        ])
      ))),
    ]),
  ]);
}

const CHANGE_LABELS = () => ({
  fixed: { label: t('submissions.changeFixed'), variant: 'success', iconName: 'check' },
  broken: { label: t('submissions.changeBroken'), variant: 'danger', iconName: 'x' },
  'still-failing': { label: t('submissions.changeStillFailing'), variant: 'warning', iconName: 'minus' },
  'still-passing': { label: t('submissions.changeStillPassing'), variant: null, iconName: 'check' },
  added: { label: t('submissions.changeAdded'), variant: 'info', iconName: 'plus' },
  removed: { label: t('submissions.changeRemoved'), variant: null, iconName: 'trash' },
  unknown: { label: t('submissions.changeUnknown'), variant: null, iconName: 'clock' },
});

function comparePanel(submission) {
  const body = el('div.card__body', {}, el('p.small.dim', { text: t('app.loading') }));
  const card = el('div.card', {}, [
    el('div.card__header', {}, el('div.card__title', {}, [
      icon('history', 16), t('submissions.compare'),
    ])),
    body,
  ]);

  api.submissions.compare(submission.id)
    .then((comparison) => render(body, compareBody(comparison)))
    .catch((error) => {
      render(body, el('p.small.dim', {
        text: error.code === 'NO_PREVIOUS_SUBMISSION'
          ? t('submissions.compareNone')
          : error.friendlyMessage,
      }));
    });

  return card;
}

function compareBody(comparison) {
  const delta = comparison.scoreDelta;
  const deltaBadge = el('span.badge', {
    class: delta > 0 ? 'badge--success' : delta < 0 ? 'badge--danger' : null,
    text: delta > 0
      ? t('submissions.scoreUp', { n: percent(delta) })
      : delta < 0
        ? t('submissions.scoreDown', { n: percent(Math.abs(delta)) })
        : t('submissions.scoreSame'),
  });

  const labels = CHANGE_LABELS();
  const notable = comparison.verdicts.filter((entry) => entry.change !== 'still-passing');
  const steady = comparison.verdicts.length - notable.length;

  return [
    el('div.row.wrap.compare__summary', {}, [
      el('span.small.strong', {
        text: t('submissions.compareTitle', {
          a: number(comparison.before.revision),
          b: number(comparison.after.revision),
        }),
      }),
      deltaBadge,
      el('span.xs.dim', {
        text: `${percent(comparison.before.score)} → ${percent(comparison.after.score)}`,
      }),
    ]),

    el('h3.compare__heading', { text: t('submissions.whatChanged') }),

    notable.length === 0
      ? el('p.small.dim', { text: t('submissions.changeStillPassing') })
      : el('ul.compare__verdicts', {}, notable.map((entry) => {
        const meta = labels[entry.change] || labels.unknown;
        return el('li.compare__verdict', {}, [
          el('span.badge', { class: meta.variant ? `badge--${meta.variant}` : null }, [
            icon(meta.iconName, 11), meta.label,
          ]),
          el('span.compare__verdict-title.truncate', {
            text: entry.hidden ? t('results.hiddenTest') : entry.title,
          }),
          el('span.xs.dim', { text: `×${number(entry.weight)}` }),
        ]);
      })),

    steady > 0
      ? el('p.xs.dim', { text: `${t('submissions.changeStillPassing')}: ${number(steady)}` })
      : null,

    ...['html', 'css', 'javascript'].map((language) => diffSection(language, comparison.sources[language])),
  ];
}

function diffSection(language, source) {
  const heading = el('div.compare__file', {}, [
    el('span.mono.xs', { text: language }),
    source.changed
      ? el('span.compare__counts', {}, [
        el('span.compare__added', { text: t('submissions.linesAdded', { n: number(source.stats.added) }) }),
        el('span.compare__removed', { text: t('submissions.linesRemoved', { n: number(source.stats.removed) }) }),
      ])
      : el('span.xs.dim', { text: t('submissions.noSourceChange') }),
  ]);

  if (!source.changed) return el('div.compare__section', {}, heading);

  return el('div.compare__section', {}, [
    heading,
    source.truncated ? el('p.xs.dim', { text: t('submissions.diffTruncated') }) : null,
    ...source.hunks.map((hunk) => el('table.diff', {}, el('tbody', {}, hunk.ops.map((op) => (
      el('tr', { class: `diff__row--${op.type}` }, [
        el('td.diff__gutter', { text: op.leftLine === null ? '' : String(op.leftLine) }),
        el('td.diff__gutter', { text: op.rightLine === null ? '' : String(op.rightLine) }),
        el('td.diff__marker', { text: op.type === 'insert' ? '+' : op.type === 'delete' ? '−' : ' ' }),
        el('td.diff__code', { text: op.text || ' ' }),
      ])
    ))))),
  ]);
}
