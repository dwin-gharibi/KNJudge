import { el, render, debounce } from '../core/dom.js';
import { t } from '../core/i18n.js';
import { icon } from '../core/icons.js';
import api from '../core/api.js';
import { isStaff, getUser } from '../core/store.js';
import { href, navigate, currentLocation } from '../core/router.js';
import { emptyState, errorState, skeletonCards, toast, confirm } from '../core/ui.js';
import { number, dateTime } from '../core/format.js';
import { pageHeader } from '../components/shell.js';
import { scoreDial } from '../components/charts.js';
import { prose } from '../components/markdown.js';
import { uploader } from '../components/uploader.js';
import { renderResults } from '../components/results.js';

const DIFFICULTIES = ['easy', 'medium', 'hard'];

export function exerciseCard(exercise) {
  const progress = exercise.myProgress;
  const solved = progress?.solved;

  return el('a.card.card--interactive.exercise-card', {
    href: href(`/exercises/${exercise.slug || exercise.id}`),
    style: { color: 'inherit', textDecoration: 'none' },
  }, [
    el('div.exercise-card__body', {}, [
      el('div.exercise-card__top', {}, [
        el('div.grow', {}, [
          el('div.exercise-card__title', { text: exercise.title }),
          el('div.row', { style: { gap: 'var(--space-2)', marginTop: 'var(--space-2)' } }, [
            el(`span.badge.difficulty.difficulty--${exercise.difficulty}`, {}, [
              el('span.difficulty__dot'),
              t(`exercises.${exercise.difficulty}`),
            ]),
            !exercise.published ? el('span.badge.badge--warning', { text: t('exercises.draft') }) : null,
            exercise.dueAt && new Date(exercise.dueAt) < new Date()
              ? el('span.badge.badge--danger', { text: t('exercises.overdue') })
              : null,
          ]),
        ]),
        progress && progress.attempts > 0
          ? scoreDial(progress.bestScore ?? 0, { size: 'sm' })
          : null,
      ]),

      exercise.summary ? el('p.exercise-card__summary.clamp-2', { text: exercise.summary }) : null,

      exercise.tags?.length
        ? el('div.exercise-card__tags', {}, exercise.tags.slice(0, 4).map(
          (tag) => el('span.chip', { text: tag }),
        ))
        : null,
    ]),

    el('div.exercise-card__meta', {}, [
      el('span.exercise-card__meta-item', {}, [
        icon('check', 13), `${number(exercise.stats?.testCount || 0)} ${t('exercises.tests')}`,
      ]),
      el('span.exercise-card__meta-item', {}, [
        icon('users', 13), `${number(exercise.stats?.solverCount || 0)} ${t('exercises.solvers')}`,
      ]),
      el('span.grow'),
      solved
        ? el('span.badge.badge--success', {}, [icon('check', 12), t('exercises.solved')])
        : progress?.attempts
          ? el('span.badge.badge--info', { text: t('exercises.inProgress') })
          : el('span.badge', { text: t('exercises.notAttempted') }),
    ]),
  ]);
}

export async function renderExercises(outlet) {
  const { queryParams } = currentLocation();
  const filters = {
    search: queryParams.search || '',
    difficulty: queryParams.difficulty || '',
    tag: queryParams.tag || '',
    page: Number(queryParams.page) || 1,
  };

  const grid = el('div');

  const searchInput = el('input.input', {
    type: 'search',
    value: filters.search,
    placeholder: t('exercises.searchPlaceholder'),
    'aria-label': t('app.search'),
    style: { maxWidth: '320px' },
  });

  const applyFilters = () => {
    const params = new URLSearchParams();
    if (searchInput.value.trim()) params.set('search', searchInput.value.trim());
    if (filters.difficulty) params.set('difficulty', filters.difficulty);
    if (filters.tag) params.set('tag', filters.tag);
    const query = params.toString();
    navigate(`/exercises${query ? `?${query}` : ''}`, { replace: true });
  };

  searchInput.addEventListener('input', debounce(applyFilters, 350));

  const difficultyChips = el('div.row.wrap', { style: { gap: 'var(--space-1)' } }, [
    el('button.chip', {
      type: 'button',
      'aria-pressed': String(!filters.difficulty),
      onclick: () => {
        filters.difficulty = '';
        applyFilters();
      },
    }, t('app.all')),
    ...DIFFICULTIES.map((level) => el('button.chip', {
      type: 'button',
      'aria-pressed': String(filters.difficulty === level),
      onclick: () => {
        filters.difficulty = filters.difficulty === level ? '' : level;
        applyFilters();
      },
    }, t(`exercises.${level}`))),
  ]);

  render(outlet, el('div.container', {}, [
    pageHeader({
      title: t('exercises.title'),
      subtitle: t('exercises.subtitle'),
      actions: isStaff()
        ? [el('a.btn.btn--primary', { href: href('/manage/new') }, [icon('plus', 16), t('exercises.newExercise')])]
        : [],
    }),
    el('div.row.wrap', { style: { marginBlockEnd: 'var(--space-5)', gap: 'var(--space-3)' } }, [
      searchInput,
      difficultyChips,
      filters.tag
        ? el('button.chip', {
          type: 'button',
          'aria-pressed': 'true',
          onclick: () => {
            filters.tag = '';
            applyFilters();
          },
        }, [filters.tag, icon('x', 11)])
        : null,
    ]),
    grid,
  ]));

  render(grid, skeletonCards(6));

  try {
    const exercises = await api.exercises.list({
      search: filters.search || undefined,
      difficulty: filters.difficulty || undefined,
      tag: filters.tag || undefined,
      page: filters.page,
      limit: 24,
    });

    render(grid, exercises.length === 0
      ? emptyState({
        title: t('exercises.empty'),
        hint: t('exercises.emptyHint'),
        iconName: 'search',
      })
      : el('div.grid.grid--cards.stagger', {}, exercises.map(exerciseCard)));
  } catch (error) {
    errorState(grid, error, () => renderExercises(outlet));
  }
}

export async function renderExerciseDetail(outlet, { params }) {
  render(outlet, el('div.container', {}, skeletonCards(2)));

  try {
    const [{ exercise }, testsResponse] = await Promise.all([
      api.exercises.get(params.id),
      api.exercises.tests(params.id).catch(() => ({ tests: [], totalWeight: 0 })),
    ]);

    const progress = exercise.myProgress;
    const staff = isStaff();
    const tests = testsResponse.tests || [];

    render(outlet, el('div.container', {}, [
      pageHeader({
        title: exercise.title,
        subtitle: exercise.summary,
        back: { path: '/exercises', label: t('exercises.title') },
        actions: [
          staff
            ? el('a.btn.btn--secondary', { href: href(`/manage/${exercise.id}`) }, [icon('edit', 16), t('app.edit')])
            : null,
          exercise.starterAsset
            ? el('button.btn.btn--ghost', {
              type: 'button',
              onclick: () => api.assets.save(exercise.starterAsset, 'init.zip')
                .catch((error) => toast.error(error.friendlyMessage)),
            }, [icon('download', 16), t('exercises.downloadStarter')])
            : null,
          exercise.submissionMode !== 'upload'
            ? el('a.btn.btn--primary', { href: href(`/solve/${exercise.slug || exercise.id}`) }, [
              icon('play', 16), t('exercises.solve'),
            ])
            : null,
        ].filter(Boolean),
      }),

      el('div.grid.grid--sidebar-right', {}, [
        el('div.stack', {}, [
          el('div.card', {}, [
            el('div.card__header', {}, el('div.card__title', { text: t('exercises.statement') })),
            el('div.card__body', {}, prose(exercise.description || exercise.summary || '—')),
          ]),

          exercise.submissionMode === 'upload' || exercise.submissionMode === 'both'
            ? projectSubmitCard(exercise)
            : null,

          el('div.card', {}, [
            el('div.card__header', {}, [
              el('div.card__title', { text: t('manage.tests') }),
              el('span.badge', { text: `${number(tests.length)} · ${number(testsResponse.totalWeight || 0)} ${t('results.weight')}` }),
            ]),
            el('div.card__body.card__body--flush', {}, tests.length
              ? el('div.results__list', {}, tests.map((test) => el('div.result', {},
                el('div.result__head', { style: { cursor: 'default' } }, [
                  el('div.result__icon', {
                    style: { background: test.hidden ? 'var(--text-tertiary)' : 'var(--accent)' },
                  }, test.hidden ? icon('lock', 11) : icon('check', 11)),
                  el('div.grow', {}, [
                    el('div.result__title', {}, [
                      test.hidden ? t('results.hiddenTest') : test.title,
                      test.mode === 'runtime'
                        ? el('span.badge.badge--info', { text: t('results.runtimeBadge') })
                        : null,
                    ]),
                    test.description ? el('div.result__desc', { text: test.description }) : null,
                  ]),
                  el('span.result__weight', { text: `×${number(test.weight)}` }),
                ]))))
              : el('div.card__body', {}, el('p.small.dim.center', { text: t('workspace.noTests') }))),
          ]),
        ]),

        el('div.stack', {}, [
          progress
            ? el('div.card', {}, [
              el('div.card__header', {}, el('div.card__title', { text: t('exercises.yourBest') })),
              el('div.card__body.center', {}, [
                el('div.row', { style: { justifyContent: 'center' } },
                  scoreDial(progress.bestScore ?? 0, { label: t('results.score') })),
                el('p.small.muted', {
                  style: { marginTop: 'var(--space-3)' },
                  text: `${number(progress.attempts)} ${t('exercises.attempts')}`,
                }),
                progress.remainingSubmissions !== null && progress.remainingSubmissions !== undefined
                  ? el('p.xs.dim', { text: t('exercises.submissionsLeft', { n: number(progress.remainingSubmissions) }) })
                  : el('p.xs.dim', { text: t('exercises.unlimitedSubmissions') }),
              ]),
            ])
            : null,

          el('div.card', {}, [
            el('div.card__header', {}, el('div.card__title', { text: t('app.more') })),
            el('div.card__body.stack', { style: { gap: 'var(--space-3)' } }, [
              detailRow(t('exercises.difficulty'), t(`exercises.${exercise.difficulty}`)),
              detailRow(t('exercises.tests'), number(exercise.stats?.testCount || 0)),
              detailRow(t('exercises.attempts'), number(exercise.stats?.submissionCount || 0)),
              detailRow(t('exercises.solvers'), number(exercise.stats?.solverCount || 0)),
              detailRow(
                t('exercises.dueAt'),
                exercise.dueAt ? dateTime(exercise.dueAt) : t('exercises.noDeadline'),
              ),
              detailRow(
                t('manage.allowLate'),
                exercise.allowLateSubmissions ? t('exercises.lateAllowed') : t('exercises.lateBlocked'),
              ),
              exercise.tags?.length
                ? el('div', {}, [
                  el('div.xs.dim', { text: t('exercises.tags') }),
                  el('div.row.wrap', { style: { gap: 'var(--space-1)', marginTop: 'var(--space-1)' } },
                    exercise.tags.map((tag) => el('a.chip', { href: href(`/exercises?tag=${encodeURIComponent(tag)}`) }, tag))),
                ])
                : null,
            ]),
          ]),

          staff ? staffActionsCard(exercise, outlet) : null,
        ]),
      ]),
    ]));
  } catch (error) {
    errorState(outlet, error, () => renderExerciseDetail(outlet, { params }));
  }
}

function detailRow(label, value) {
  return el('div.row-between', {}, [
    el('span.small.muted', { text: label }),
    el('span.small.strong', { text: String(value) }),
  ]);
}

function projectSubmitCard(exercise) {
  const resultsPane = el('div');
  const control = uploader({ purpose: 'submission-archive' });

  const submitButton = el('button.btn.btn--primary', { type: 'button' }, [
    icon('send', 16), t('exercises.submitProject'),
  ]);
  const openSubmission = el('a.btn.btn--ghost.hidden');

  submitButton.addEventListener('click', async () => {
    if (!control.value) {
      toast.error(t('exercises.uploadFirst'));
      return;
    }

    submitButton.disabled = true;
    try {
      const response = await api.exercises.submit(exercise.id, { archive: control.value });

      renderResults(resultsPane, response.submission, { dryRun: false });

      openSubmission.href = href(`/submissions/${response.submission.id}`);
      openSubmission.replaceChildren(icon('eye', 15), document.createTextNode(t('submissions.viewCode')));
      openSubmission.classList.remove('hidden');

      if (response.judgeJob) toast.info(t('exercises.queuedForWorker'));
      else toast.success(t('workspace.submitted'));
    } catch (error) {
      toast.error(error.friendlyMessage);
    } finally {
      submitButton.disabled = false;
    }
  });

  return el('div.card', {}, [
    el('div.card__header', {}, [
      el('div.card__title', {}, [icon('upload', 16), t('exercises.submitProject')]),
      exercise.judge?.type && exercise.judge.type !== 'static'
        ? el('span.badge.badge--info', { text: t('exercises.judgedBy', { judge: exercise.judge.type }) })
        : null,
    ]),
    el('div.card__body.stack', {}, [
      el('p.small.muted', { text: t('exercises.submitProjectHint') }),
      control.element,
      el('div.row', { style: { justifyContent: 'flex-end', gap: 'var(--space-2)' } }, [
        openSubmission, submitButton,
      ]),
      resultsPane,
    ]),
  ]);
}

function staffActionsCard(exercise, outlet) {
  const user = getUser();
  const canDelete = user?.role === 'admin' || String(exercise.author?.id || exercise.author) === String(user?.id);

  return el('div.card', {}, [
    el('div.card__header', {}, el('div.card__title', { text: t('nav.manage') })),
    el('div.card__body.stack', {}, [
      el('button.btn.btn--secondary.btn--block', {
        type: 'button',
        onclick: async () => {
          try {
            const result = await api.exercises.validate(exercise.id, {});
            if (result.valid) toast.success(t('manage.validationPassed'));
            else toast.error(t('manage.validationFailed', { n: result.failing.length }));
          } catch (error) {
            toast.error(error.friendlyMessage);
          }
        },
      }, [icon('shield', 16), t('manage.validate')]),

      el('button.btn.btn--secondary.btn--block', {
        type: 'button',
        onclick: async () => {
          try {
            const updated = await api.exercises.setPublished(exercise.id, !exercise.published);
            toast.success(updated.exercise.published ? t('manage.published') : t('manage.unpublished'));
            renderExerciseDetail(outlet, { params: { id: exercise.id } });
          } catch (error) {
            toast.error(error.friendlyMessage);
          }
        },
      }, [icon(exercise.published ? 'eyeOff' : 'eye', 16),
        exercise.published ? t('manage.unpublish') : t('manage.publish')]),

      el('a.btn.btn--secondary.btn--block', {
        href: href(`/review?exercise=${exercise.id}`),
      }, [icon('message', 16), t('nav.review')]),

      canDelete
        ? el('button.btn.btn--ghost.btn--block', {
          type: 'button',
          style: { color: 'var(--danger-text)' },
          onclick: async () => {
            const confirmed = await confirm({
              title: t('manage.deleteExercise'),
              message: t('manage.deleteConfirm'),
              danger: true,
              confirmLabel: t('app.delete'),
            });
            if (!confirmed) return;
            try {
              await api.exercises.remove(exercise.id);
              toast.success(t('manage.deleted'));
              navigate('/exercises');
            } catch (error) {
              toast.error(error.friendlyMessage);
            }
          },
        }, [icon('trash', 16), t('app.delete')])
        : null,
    ]),
  ]);
}
