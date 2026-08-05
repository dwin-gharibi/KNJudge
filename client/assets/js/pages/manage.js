import { el, render, debounce } from '../core/dom.js';
import { t, getLocale } from '../core/i18n.js';
import { icon } from '../core/icons.js';
import api from '../core/api.js';
import { getCatalogue, getState } from '../core/store.js';
import { href, navigate } from '../core/router.js';
import { toast, confirm, modal, errorState, skeletonRows, emptyState, bindAsyncButton } from '../core/ui.js';
import { percent, number } from '../core/format.js';
import { pageHeader } from '../components/shell.js';
import { createEditor } from '../components/editor.js';
import { uploader } from '../components/uploader.js';
import { markdownEditor } from '../components/markdown-editor.js';

const label = (value) => (typeof value === 'string' ? value : value?.[getLocale()] || value?.en || '');

const textOf = (value) => {
  if (!value) return '';
  if (typeof value === 'string') return value;
  return Object.values(value).filter((entry) => typeof entry === 'string').join(' ');
};

export async function renderManage(outlet) {
  render(outlet, el('div.container', {}, [
    pageHeader({ title: t('manage.title'), subtitle: t('manage.subtitle') }),
    skeletonRows(5),
  ]));

  try {
    const exercises = await api.exercises.list({ published: undefined, limit: 100 });

    render(outlet, el('div.container', {}, [
      pageHeader({
        title: t('manage.title'),
        subtitle: t('manage.subtitle'),
        actions: [el('a.btn.btn--primary', { href: href('/manage/new') }, [
          icon('plus', 16), t('exercises.newExercise'),
        ])],
      }),
      exercises.length === 0
        ? emptyState({ title: t('exercises.empty'), iconName: 'layers' })
        : el('div.table-wrap', {}, el('table.table', {}, [
          el('thead', {}, el('tr', {}, [
            el('th', { text: t('manage.exerciseTitle') }),
            el('th', { text: t('exercises.difficulty') }),
            el('th', { text: t('manage.tests') }),
            el('th', { text: t('exercises.attempts') }),
            el('th', { text: t('results.score') }),
            el('th', { text: t('submissions.status') }),
            el('th', { text: '' }),
          ])),
          el('tbody', {}, exercises.map((exercise) => el('tr.is-clickable', {
            onclick: () => navigate(`/manage/${exercise.id}`),
          }, [
            el('td', {}, el('div.strong.truncate', { text: exercise.title })),
            el('td', {}, el(`span.badge.difficulty.difficulty--${exercise.difficulty}`, {}, [
              el('span.difficulty__dot'), t(`exercises.${exercise.difficulty}`),
            ])),
            el('td.tnum', { text: number(exercise.stats?.testCount || 0) }),
            el('td.tnum', { text: number(exercise.stats?.submissionCount || 0) }),
            el('td.tnum', { text: percent(exercise.stats?.averageScore || 0) }),
            el('td', {}, exercise.published
              ? el('span.badge.badge--success', { text: t('exercises.published') })
              : el('span.badge.badge--warning', { text: t('exercises.draft') })),
            el('td', {}, icon('chevronRight', 15)),
          ]))),
        ])),
    ]));
  } catch (error) {
    errorState(outlet, error, () => renderManage(outlet));
  }
}

export async function renderExerciseEditor(outlet, { params }) {
  const isNew = !params.id || params.id === 'new';
  render(outlet, el('div.container', {}, skeletonRows(6)));

  let exercise = {
    title: '', summary: '', description: '', difficulty: 'easy', tags: [],
    starter: { html: '', css: '', javascript: '' },
    solution: { html: '', css: '', javascript: '' },
    editors: { html: true, css: true, javascript: true },
    scorePolicy: 'verified-only', maxSubmissions: 0, allowLateSubmissions: true, dueAt: null,
    published: false,
  };
  let tests = [];

  if (!isNew) {
    try {
      const [detail, testList] = await Promise.all([
        api.exercises.get(params.id),
        api.exercises.tests(params.id),
      ]);
      exercise = detail.exercise;
      tests = testList.tests;
    } catch (error) {
      errorState(outlet, error, () => renderExerciseEditor(outlet, { params }));
      return;
    }
  }

  const fields = {
    title: input({ value: exercise.title, required: true }),
    summary: input({ value: exercise.summary }),
    description: textarea({ value: exercise.description, rows: 8 }),
    difficulty: select({
      value: exercise.difficulty,
      options: ['easy', 'medium', 'hard'].map((level) => ({ value: level, label: t(`exercises.${level}`) })),
    }),
    tags: input({ value: (exercise.tags || []).join(', '), placeholder: 'html, css, flexbox' }),
    maxSubmissions: input({ value: String(exercise.maxSubmissions ?? 0), type: 'number', min: '0', max: '200' }),
    dueAt: input({
      value: exercise.dueAt ? new Date(exercise.dueAt).toISOString().slice(0, 16) : '',
      type: 'datetime-local',
    }),
    allowLateSubmissions: checkbox({ checked: exercise.allowLateSubmissions !== false, label: t('manage.allowLate') }),
    scorePolicy: select({
      value: exercise.scorePolicy,
      options: [
        { value: 'verified-only', label: t('manage.scorePolicyVerified') },
        { value: 'combined', label: t('manage.scorePolicyCombined') },
      ],
    }),
  };

  const starterEditors = codeTabs(exercise.starter);
  const solutionEditors = codeTabs(exercise.solution || {});
  const statement = statementEditor(exercise.description || '');

  const judgePicker = judgeEditor(exercise.judge || { type: 'static', config: {} });
  const submissionMode = select({
    value: exercise.submissionMode || 'editor',
    options: [
      { value: 'editor', label: t('authoring.modeEditor') },
      { value: 'upload', label: t('authoring.modeUpload') },
      { value: 'both', label: t('authoring.modeBoth') },
    ],
  });
  const starterArchive = uploader({
    purpose: 'exercise-starter',
    assetId: exercise.starterAsset || null,
  });
  const solutionArchive = uploader({
    purpose: 'exercise-solution',
    assetId: exercise.solutionAsset || null,
  });

  const testsHost = el('div');

  function collect() {
    return {
      title: fields.title.value.trim(),
      summary: fields.summary.value.trim(),
      description: statement.value,
      difficulty: fields.difficulty.value,
      tags: fields.tags.value.split(',').map((tag) => tag.trim()).filter(Boolean),
      starter: starterEditors.values(),
      solution: solutionEditors.values(),
      maxSubmissions: Number(fields.maxSubmissions.value) || 0,
      dueAt: fields.dueAt.value ? new Date(fields.dueAt.value).toISOString() : null,
      allowLateSubmissions: fields.allowLateSubmissions.checked,
      scorePolicy: fields.scorePolicy.value,
      submissionMode: submissionMode.value,
      judge: judgePicker.value,
      starterAsset: starterArchive.value,
      solutionAsset: solutionArchive.value,
    };
  }

  async function save() {
    const payload = collect();
    if (payload.title.length < 3) {
      toast.error(t('validation.minLength', { n: 3 }));
      fields.title.focus();
      return;
    }
    try {
      if (isNew) {
        const created = await api.exercises.create(payload);
        toast.success(t('manage.created'));
        navigate(`/manage/${created.exercise.id}`);
      } else {
        await api.exercises.update(exercise.id, payload);
        toast.success(t('manage.updated'));
      }
    } catch (error) {
      const fieldErrors = error.fieldErrors || {};
      const first = Object.entries(fieldErrors)[0];
      toast.error(first ? `${first[0]}: ${first[1]}` : error.friendlyMessage);
    }
  }

  render(outlet, el('div.container', {}, [
    pageHeader({
      title: isNew ? t('exercises.newExercise') : exercise.title,
      subtitle: isNew ? t('manage.subtitle') : exercise.slug,
      back: { path: '/manage', label: t('manage.title') },
      actions: [
        !isNew ? el('a.btn.btn--ghost', { href: href(`/exercises/${exercise.slug || exercise.id}`) }, [
          icon('eye', 16), t('exercises.viewDetails'),
        ]) : null,
        !isNew ? el('button.btn.btn--secondary', {
          type: 'button',
          onclick: async (event) => {
            const button = event.currentTarget;
            button.disabled = true;
            try {
              const result = await api.exercises.validate(exercise.id, solutionEditors.values());
              if (result.valid) {
                toast.success(t('manage.validationPassed'));
              } else {
                toast.error(t('manage.validationFailed', { n: result.failing.length }));
                showValidationDetail(result);
              }
            } catch (error) {
              toast.error(error.friendlyMessage);
            } finally {
              button.disabled = false;
            }
          },
        }, [icon('shield', 16), t('manage.validate')]) : null,
        !isNew ? el('button.btn.btn--secondary', {
          type: 'button',
          onclick: async (event) => {
            const button = event.currentTarget;
            button.disabled = true;
            try {
              const updated = await api.exercises.setPublished(exercise.id, !exercise.published);
              exercise.published = updated.exercise.published;
              toast.success(exercise.published ? t('manage.published') : t('manage.unpublished'));
              renderExerciseEditor(outlet, { params });
            } catch (error) {
              toast.error(error.code === 'NO_TESTS' ? t('manage.publishNeedsTests') : error.friendlyMessage);
            } finally {
              button.disabled = false;
            }
          },
        }, [icon(exercise.published ? 'eyeOff' : 'eye', 16),
          exercise.published ? t('manage.unpublish') : t('manage.publish')]) : null,
        !isNew ? regradeButton(exercise) : null,
        !isNew ? duplicateButton(exercise) : null,
        el('button.btn.btn--primary', { type: 'button', onclick: save }, [icon('save', 16), t('app.save')]),
      ].filter(Boolean),
    }),

    el('div.grid.grid--sidebar-right', {}, [
      el('div.stack', {}, [
        card(t('manage.basics'), el('div.stack', {}, [
          labelled(t('manage.exerciseTitle'), fields.title, true),
          labelled(t('manage.exerciseSummary'), fields.summary),
          el('div.grid', { style: { gridTemplateColumns: '1fr 1fr' } }, [
            labelled(t('exercises.difficulty'), fields.difficulty),
            labelled(t('exercises.tags'), fields.tags),
          ]),
        ])),

        card(t('authoring.statement'), statement.element, t('authoring.statementHint')),

        card(t('manage.starterCode'), starterEditors.element),
        card(t('manage.solutionCode'), solutionEditors.element, t('manage.solutionHint')),

        !isNew ? el('div', {}, testsHost) : el('div.alert', {}, [
          el('span.alert__icon', {}, icon('info', 16)),
          el('div.alert__body', { text: t('manage.publishNeedsTests') }),
        ]),
      ]),

      el('div.stack', {}, [
        card(t('authoring.judge'), el('div.stack', {}, [
          judgePicker.element,
          labelled(t('authoring.submissionMode'), submissionMode),
        ]), t('authoring.judgeHint')),

        card(t('authoring.starterArchive'), el('div.stack', {}, [
          starterArchive.element,
          el('p.field__hint', { text: t('authoring.starterHint') }),
        ])),

        card(t('authoring.solutionArchive'), solutionArchive.element, t('manage.solutionHint')),

        card(t('manage.settings'), el('div.stack', {}, [
          labelled(t('manage.maxSubmissions'), fields.maxSubmissions),
          labelled(t('manage.dueAt'), fields.dueAt),
          fields.allowLateSubmissions.element,
          labelled(t('manage.scorePolicy'), fields.scorePolicy, false, t('manage.scorePolicyHint')),
        ])),
      ]),
    ]),
  ]));

  if (!isNew) renderTests();

  function renderTests() {
    render(testsHost, testsCard(exercise, tests, async () => {
      const refreshed = await api.exercises.tests(exercise.id);
      tests = refreshed.tests;
      renderTests();
    }));
  }
}

function testsCard(exercise, tests, reload) {
  const totalWeight = tests.filter((test) => test.active).reduce((sum, test) => sum + test.weight, 0);

  return el('div.card', {}, [
    el('div.card__header', {}, [
      el('div', {}, [
        el('div.card__title', {}, [t('manage.tests'), ' ', el('span.badge', { text: number(tests.length) })]),
        el('div.xs.dim', { text: `${t('results.weight')}: ${number(totalWeight)} · ${t('manage.reorderHint')}` }),
      ]),
      el('button.btn.btn--primary.btn--sm', {
        type: 'button',
        onclick: () => openTestModal({ exercise, reload }),
      }, [icon('plus', 15), t('manage.addTest')]),
    ]),
    tests.length === 0
      ? el('div.card__body', {}, emptyState({ title: t('workspace.noTests'), iconName: 'check' }))
      : el('div.card__body.card__body--flush', {}, el('div.results__list', {}, tests.map((test, index) => (
        el('div.result', {}, el('div.result__head', { style: { cursor: 'default' } }, [
          el('span.result__icon', {
            style: { background: test.active ? 'var(--accent)' : 'var(--text-tertiary)' },
            text: String(index + 1),
          }),
          el('div.grow', {}, [
            el('div.result__title', {}, [
              test.title,
              test.hidden ? el('span.badge', {}, [icon('lock', 10), t('manage.hidden')]) : null,
              test.mode === 'runtime' ? el('span.badge.badge--info', { text: t('results.runtimeBadge') }) : null,
              !test.active ? el('span.badge.badge--warning', { text: t('app.no') }) : null,
            ]),
            el('div.result__desc.mono', { text: test.kind }),
          ]),
          el('span.result__weight', { text: `×${number(test.weight)}` }),
          el('div.row', { style: { gap: '2px' } }, [
            el('button.btn.btn--ghost.btn--icon.btn--sm', {
              type: 'button',
              'aria-label': t('manage.moveUp'),
              disabled: index === 0,
              onclick: async () => {
                const order = tests.map((entry) => entry.id);
                [order[index - 1], order[index]] = [order[index], order[index - 1]];
                await api.exercises.reorderTests(exercise.id, order);
                reload();
              },
            }, icon('arrowUp', 14)),
            el('button.btn.btn--ghost.btn--icon.btn--sm', {
              type: 'button',
              'aria-label': t('manage.moveDown'),
              disabled: index === tests.length - 1,
              onclick: async () => {
                const order = tests.map((entry) => entry.id);
                [order[index + 1], order[index]] = [order[index], order[index + 1]];
                await api.exercises.reorderTests(exercise.id, order);
                reload();
              },
            }, icon('arrowDown', 14)),
            el('button.btn.btn--ghost.btn--icon.btn--sm', {
              type: 'button',
              'aria-label': t('app.edit'),
              onclick: () => openTestModal({ exercise, test, reload }),
            }, icon('edit', 14)),
            el('button.btn.btn--ghost.btn--icon.btn--sm', {
              type: 'button',
              'aria-label': t('app.delete'),
              style: { color: 'var(--danger-text)' },
              onclick: async () => {
                const confirmed = await confirm({
                  title: t('app.delete'),
                  message: t('manage.deleteTestConfirm'),
                  danger: true,
                });
                if (!confirmed) return;
                await api.tests.remove(test.id);
                toast.success(t('manage.testDeleted'));
                reload();
              },
            }, icon('trash', 14)),
          ]),
        ]))
      )))),
  ]);
}

async function openTestModal({ exercise, test, reload }) {
  const catalogue = await getCatalogue();

  let selectedKind = test?.kind || catalogue[0].kind;
  let config = test?.config ? { ...test.config } : {};

  const titleInput = input({ value: test?.title || '', required: true });
  const descriptionInput = input({ value: test?.description || '' });
  const weightInput = input({ value: String(test?.weight ?? 1), type: 'number', min: '0.1', max: '100', step: '0.5' });
  const hiddenInput = checkbox({ checked: Boolean(test?.hidden), label: t('manage.hidden') });
  const sampleInput = checkbox({ checked: Boolean(test?.sample), label: t('manage.sample') });
  const activeInput = checkbox({ checked: test?.active !== false, label: t('manage.active') });

  sampleInput.input.addEventListener('change', () => {
    if (sampleInput.checked) hiddenInput.input.checked = false;
  });
  hiddenInput.input.addEventListener('change', () => {
    if (hiddenInput.checked) sampleInput.input.checked = false;
  });

  const configHost = el('div.stack');
  const kindHost = el('div.assertion-list');
  const searchInput = input({ type: 'search', placeholder: t('manage.assertionSearch') });
  const searchCount = el('span.xs.dim');
  let query = '';

  searchInput.addEventListener('input', debounce(() => {
    query = searchInput.value;
    renderKindPicker();
  }, 90));

  function haystackOf(entry) {
    const fields = (entry.fields || []).map((field) => [
      textOf(field.label),
      (field.options || []).map((option) => `${option.value} ${textOf(option.label)}`).join(' '),
    ].join(' '));

    return [
      entry.kind,
      entry.group,
      entry.mode,
      textOf(entry.label),
      textOf(entry.description),
      ...fields,
    ].join(' ').toLowerCase();
  }

  function renderKindPicker() {
    const terms = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
    const matched = terms.length
      ? catalogue.filter((entry) => {
        const haystack = haystackOf(entry);
        return terms.every((term) => haystack.includes(term));
      })
      : catalogue;

    const visible = matched.some((entry) => entry.kind === selectedKind)
      ? matched
      : [...catalogue.filter((entry) => entry.kind === selectedKind), ...matched];

    searchCount.textContent = terms.length
      ? t('manage.assertionMatches', { n: number(matched.length), total: number(catalogue.length) })
      : t('manage.assertionTotal', { n: number(catalogue.length) });

    const grouped = visible.reduce((groups, entry) => {
      (groups[entry.group] ||= []).push(entry);
      return groups;
    }, {});

    const scrollTop = kindHost.scrollTop;

    const emptyNote = matched.length ? null : el('p.dim.sm.assertion-empty', {
      text: t('manage.assertionNoMatch', { query: query.trim() }),
    });

    render(kindHost, [emptyNote, ...Object.entries(grouped).map(([group, entries]) => el('div', {}, [
      el('div.sidebar__section', { text: group.toUpperCase() }),
      el('div.assertion-picker', {}, entries.map((entry) => el('button.assertion-option', {
        type: 'button',
        'aria-pressed': String(entry.kind === selectedKind),
        onclick: () => {
          if (entry.kind === selectedKind) return;
          selectedKind = entry.kind;
          config = {};
          renderKindPicker();
          renderConfig();
          if (!titleInput.value.trim()) titleInput.value = label(entry.label);
        },
      }, [
        el('div.assertion-option__name', {}, [
          label(entry.label),
          entry.mode === 'runtime' ? el('span.badge.badge--info', { text: t('results.runtimeBadge') }) : null,
        ]),
        el('div.assertion-option__desc.clamp-2', { text: label(entry.description) }),
        el('div.assertion-option__kind', { text: entry.kind }),
      ]))),
    ]))]);

    kindHost.scrollTop = scrollTop;
  }

  function renderConfig() {
    const definition = catalogue.find((entry) => entry.kind === selectedKind);
    if (!definition) return;

    const controls = definition.fields.map((fieldSchema) => {
      const current = config[fieldSchema.name] ?? fieldSchema.default;

      if (fieldSchema.type === 'boolean') {
        const control = checkbox({ checked: Boolean(current), label: label(fieldSchema.label) });
        control.input.addEventListener('change', () => { config[fieldSchema.name] = control.checked; });
        return control.element;
      }

      if (fieldSchema.type === 'select') {
        const control = select({
          value: current,
          options: fieldSchema.options.map((option) => ({ value: option.value, label: label(option.label) })),
        });
        control.addEventListener('change', () => {
          config[fieldSchema.name] = control.value;
          renderConfig();
        });
        return labelled(label(fieldSchema.label), control, fieldSchema.required, label(fieldSchema.help));
      }

      if (fieldSchema.type === 'string[]') {
        const value = Array.isArray(current) ? current.join(', ') : String(current || '');
        const control = input({ value, placeholder: fieldSchema.options?.slice(0, 3).map((o) => o.value).join(', ') });
        control.addEventListener('input', () => {
          config[fieldSchema.name] = control.value.split(',').map((entry) => entry.trim()).filter(Boolean);
        });
        return labelled(label(fieldSchema.label), control, fieldSchema.required, label(fieldSchema.help));
      }

      if (fieldSchema.type === 'steps') {
        return stepsEditor(fieldSchema, config);
      }

      if (fieldSchema.type === 'text') {
        const control = textarea({ value: String(current ?? ''), rows: 4 });
        control.addEventListener('input', () => { config[fieldSchema.name] = control.value; });
        return labelled(label(fieldSchema.label), control, fieldSchema.required, label(fieldSchema.help));
      }

      const control = input({
        value: current === undefined || current === null ? '' : String(current),
        type: fieldSchema.type === 'number' ? 'number' : 'text',
        placeholder: fieldSchema.placeholder,
        min: fieldSchema.min,
        max: fieldSchema.max,
        mono: fieldSchema.type === 'selector' || fieldSchema.type === 'regex',
      });
      control.addEventListener('input', () => {
        config[fieldSchema.name] = fieldSchema.type === 'number'
          ? (control.value === '' ? undefined : Number(control.value))
          : control.value;
      });
      return labelled(label(fieldSchema.label), control, fieldSchema.required, label(fieldSchema.help));
    });

    render(configHost, [
      el('div.alert', {}, [
        el('span.alert__icon', {}, icon('info', 15)),
        el('div.alert__body', { text: label(definition.description) }),
      ]),
      ...controls,
      previewRow(),
    ]);
  }

  function previewRow() {
    const output = el('div.xs.dim');
    return el('div', {}, [
      el('button.btn.btn--secondary.btn--sm', {
        type: 'button',
        onclick: async () => {
          try {
            const result = await api.tests.preview({
              kind: selectedKind,
              config,
              title: titleInput.value || 'preview',
              html: exercise.solution?.html || exercise.starter?.html || '',
              css: exercise.solution?.css || exercise.starter?.css || '',
              javascript: exercise.solution?.javascript || exercise.starter?.javascript || '',
            });
            const passed = result.result.passed;
            render(output, el(passed ? 'span' : 'span', {
              style: { color: passed ? 'var(--success-text)' : 'var(--danger-text)' },
              text: `${passed ? '✓' : '✕'} ${passed ? t('manage.previewPassed') : t('manage.previewFailed')} — ${result.result.actual}`,
            }));
          } catch (error) {
            const first = Object.entries(error.fieldErrors || {})[0];
            render(output, el('span', {
              style: { color: 'var(--danger-text)' },
              text: first ? `${first[0]}: ${first[1]}` : error.friendlyMessage,
            }));
          }
        },
      }, [icon('play', 14), t('manage.previewTest')]),
      el('div', { style: { marginTop: 'var(--space-2)' } }, output),
    ]);
  }

  renderKindPicker();
  renderConfig();

  const handle = modal({
    title: test ? t('manage.editTest') : t('manage.addTest'),
    wide: true,
    body: el('div.stack', {}, [
      labelled(t('manage.testTitle'), titleInput, true),
      labelled(t('manage.testDescription'), descriptionInput),
      el('div.grid', { style: { gridTemplateColumns: '110px repeat(3, 1fr)' } }, [
        labelled(t('manage.weight'), weightInput),
        hiddenInput.element,
        sampleInput.element,
        activeInput.element,
      ]),
      el('div.field__hint', { text: t('manage.sampleHint') }),
      el('div.assertion-editor', {}, [
        el('div.assertion-editor__pick', {}, [
          el('div.assertion-search', {}, [
            el('div.field__label', { text: t('manage.assertionKind') }),
            searchCount,
          ]),
          searchInput,
          kindHost,
        ]),
        el('div.assertion-editor__config', {}, configHost),
      ]),
    ]),
    footer: [
      el('button.btn.btn--secondary', { type: 'button', onclick: () => handle.close() }, t('app.cancel')),
      el('button.btn.btn--primary', {
        type: 'button',
        onclick: async (event) => {
          const button = event.currentTarget;
          button.disabled = true;
          const payload = {
            title: titleInput.value.trim(),
            description: descriptionInput.value.trim(),
            kind: selectedKind,
            config,
            weight: Number(weightInput.value) || 1,
            hidden: hiddenInput.checked,
            sample: sampleInput.checked,
            active: activeInput.checked,
          };
          try {
            if (test) await api.tests.update(test.id, payload);
            else await api.exercises.createTest(exercise.id, payload);
            toast.success(test ? t('manage.testUpdated') : t('manage.testCreated'));
            handle.close();
            reload();
          } catch (error) {
            const first = Object.entries(error.fieldErrors || {})[0];
            toast.error(first ? `${first[0]}: ${first[1]}` : error.friendlyMessage);
          } finally {
            button.disabled = false;
          }
        },
      }, t('app.save')),
    ],
  });
}

function stepsEditor(fieldSchema, config) {
  const source = Array.isArray(config[fieldSchema.name]) && config[fieldSchema.name].length
    ? config[fieldSchema.name]
    : (fieldSchema.default || [{ action: 'click', selector: '' }]);
  const steps = source.map((step) => ({ ...step }));
  config[fieldSchema.name] = steps;

  const host = el('div.steps-editor');

  function draw() {
    render(host, [
      ...steps.map((step, index) => {
        const action = select({
          value: step.action,
          options: fieldSchema.actions.map((entry) => ({ value: entry.value, label: label(entry.label) })),
        });
        action.addEventListener('change', () => {
          step.action = action.value;
          draw();
        });

        const definition = fieldSchema.actions.find((entry) => entry.value === step.action) || {};

        const selector = input({ value: step.selector || '', placeholder: '#button', mono: true });
        selector.addEventListener('input', () => { step.selector = selector.value; });

        const value = input({ value: step.value || '', placeholder: t('app.optional') });
        value.addEventListener('input', () => { step.value = value.value; });

        return el('div.step-row', {}, [
          action,
          definition.needsSelector ? selector : el('span.xs.dim', { text: '—' }),
          definition.needsValue ? value : el('span.xs.dim', { text: '—' }),
          el('button.btn.btn--ghost.btn--icon.btn--sm', {
            type: 'button',
            'aria-label': t('app.delete'),
            disabled: steps.length === 1,
            onclick: () => {
              steps.splice(index, 1);
              draw();
            },
          }, icon('x', 14)),
        ]);
      }),
      el('button.btn.btn--secondary.btn--sm', {
        type: 'button',
        onclick: () => {
          steps.push({ action: 'click', selector: '' });
          draw();
        },
      }, [icon('plus', 14), t('manage.addStep')]),
    ]);
  }

  draw();
  return labelled(label(fieldSchema.label), host, true, label(fieldSchema.help));
}

function showValidationDetail(result) {
  const handle = modal({
    title: t('manage.validate'),
    body: el('div.stack', {}, [
      el('div.alert.alert--danger', {}, [
        el('span.alert__icon', {}, icon('alertTriangle', 16)),
        el('div.alert__body', {}, [
          el('div.alert__title', { text: t('manage.validationFailed', { n: result.failing.length }) }),
          el('div', { text: t('manage.validationHint') }),
        ]),
      ]),
      ...result.failing.map((failure) => el('div.card', {}, el('div.card__body', {}, [
        el('div.strong.small', { text: failure.title }),
        el('div.xs.dim.mono', { text: failure.kind }),
        el('div.xs', { style: { marginTop: 'var(--space-2)' } }, [
          el('div', {}, [el('span.dim', { text: `${t('results.expected')}: ` }), failure.expected]),
          el('div', {}, [el('span.dim', { text: `${t('results.actual')}: ` }), failure.actual]),
        ]),
      ]))),
    ]),
    footer: [el('button.btn.btn--primary', { type: 'button', onclick: () => handle.close() }, t('app.close'))],
  });
}

function input({ value = '', type = 'text', placeholder, required, min, max, step, mono } = {}) {
  return el(`input.input${mono ? '.input--mono' : ''}`, {
    type, value, placeholder, required, min, max, step,
  });
}

function textarea({ value = '', rows = 4, placeholder } = {}) {
  return el('textarea.textarea', { rows, placeholder, value });
}

function select({ value, options = [] } = {}) {
  const node = el('select.select', {}, options.map((option) => el('option', {
    value: option.value,
    selected: String(option.value) === String(value),
  }, option.label)));
  node.value = value;
  return node;
}

function checkbox({ checked = false, label: labelText = '' } = {}) {
  const box = el('input', { type: 'checkbox', checked });
  const element = el('label.checkbox', {}, [box, labelText]);
  return {
    element,
    input: box,
    get checked() {
      return box.checked;
    },
  };
}

function regradeButton(exercise) {
  const button = el('button.btn.btn--secondary', { type: 'button', title: t('manage.regradeHint') }, [
    icon('refresh', 16), t('manage.regrade'),
  ]);

  bindAsyncButton(button, async () => {
    const proceed = await confirm({
      title: t('manage.regrade'),
      message: `${t('manage.regradeConfirm')}\n\n${t('manage.regradeHint')}`,
      confirmLabel: t('manage.regrade'),
    });
    if (!proceed) return;

    const outcome = await api.exercises.regrade(exercise.id);
    if (outcome.changed === 0) {
      toast.info(t('manage.regradeNone', { total: number(outcome.total) }));
    } else {
      toast.success(t('manage.regradeDone', {
        changed: number(outcome.changed),
        total: number(outcome.total),
      }));
    }
  });

  return button;
}

function duplicateButton(exercise) {
  const button = el('button.btn.btn--ghost', { type: 'button', title: t('manage.duplicateHint') }, [
    icon('copy', 16), t('manage.duplicate'),
  ]);

  bindAsyncButton(button, async () => {
    const copy = await api.exercises.duplicate(exercise.id);
    toast.success(t('manage.duplicated', { n: number(copy.tests) }));
    navigate(`/manage/${copy.exercise.id}`);
  });

  return button;
}

function judgeEditor(initial) {
  const judges = getState().meta?.judges || [];
  let type = initial?.type || 'static';
  const config = { ...(initial?.config || {}) };

  const configHost = el('div.stack');
  const noteHost = el('div');

  const picker = select({
    value: type,
    options: judges.map((judge) => ({ value: judge.key, label: label(judge.label) })),
  });
  picker.addEventListener('change', () => {
    type = picker.value;
    paint();
  });

  function whereNote(judge) {
    if (!judge) return null;
    const text = {
      api: t('authoring.runsOnApi'),
      browser: t('authoring.runsInBrowser'),
      worker: t('authoring.runsInWorker'),
    }[judge.where];

    return el('div.alert', {
      class: judge.executesStudentCode ? 'alert--warning' : 'alert--success',
    }, [
      el('span.alert__icon', {}, icon(judge.executesStudentCode ? 'zap' : 'shield', 16)),
      el('div.alert__body', {}, [
        el('div.alert__title', { text }),
        el('p.xs', { style: { margin: 0 }, text: label(judge.description) }),
      ]),
    ]);
  }

  function paint() {
    const judge = judges.find((entry) => entry.key === type);
    render(noteHost, whereNote(judge));

    const fieldSchema = judge?.fields || [];
    render(configHost, fieldSchema.map((schema) => {
      const control = judgeField(schema, config);
      return labelled(label(schema.label) || schema.name, control, schema.required, label(schema.hint));
    }));
  }

  paint();

  return {
    element: el('div.stack', {}, [picker, noteHost, configHost]),
    get value() {
      const judge = judges.find((entry) => entry.key === type);
      const cleaned = {};
      for (const schema of judge?.fields || []) {
        if (config[schema.name] !== undefined && config[schema.name] !== '') {
          cleaned[schema.name] = config[schema.name];
        }
      }
      return { type, config: cleaned };
    },
  };
}

function judgeField(schema, config) {
  if (schema.type === 'asset') {
    const control = uploader({
      purpose: 'judge-bundle',
      assetId: config[schema.name] || null,
      onChange: (id) => {
        config[schema.name] = id;
      },
    });
    return control.element;
  }

  if (schema.type === 'select') {
    const control = select({
      value: config[schema.name] ?? schema.default,
      options: (schema.options || []).map((option) => ({
        value: option.value,
        label: label(option.label) || option.value,
      })),
    });
    control.addEventListener('change', () => {
      config[schema.name] = control.value;
    });
    return control;
  }

  const control = input({
    value: String(config[schema.name] ?? schema.default ?? ''),
    type: schema.type === 'number' ? 'number' : 'text',
    min: schema.min,
    max: schema.max,
    mono: schema.type !== 'number',
  });
  control.addEventListener('input', () => {
    config[schema.name] = schema.type === 'number' ? Number(control.value) : control.value;
  });
  return control;
}

function statementEditor(initial) {
  return markdownEditor(initial, { rows: 16 });
}

function labelled(labelText, control, required = false, hint) {
  return el('div.field', {}, [
    el('label.field__label', {}, [labelText, required ? el('span.required', { text: '*' }) : null]),
    control,
    hint ? el('div.field__hint', { text: hint }) : null,
  ]);
}

function card(title, body, hint) {
  return el('div.card', {}, [
    el('div.card__header', {}, el('div', {}, [
      el('div.card__title', { text: title }),
      hint ? el('div.xs.dim', { text: hint }) : null,
    ])),
    el('div.card__body', {}, body),
  ]);
}

function codeTabs(sources = {}) {
  const panes = [
    { key: 'html', label: 'HTML', language: 'html' },
    { key: 'css', label: 'CSS', language: 'css' },
    { key: 'javascript', label: 'JS', language: 'javascript' },
  ];

  let active = 'html';
  const editors = {};
  const host = el('div', { style: { height: '280px' } });

  for (const pane of panes) {
    editors[pane.key] = createEditor({ language: pane.language, value: sources[pane.key] || '' });
  }

  const tabs = el('div.editor-tabs', { role: 'tablist' }, panes.map((pane) => el(`button.editor-tab.editor-tab--${pane.key === 'javascript' ? 'js' : pane.key}`, {
    type: 'button',
    role: 'tab',
    'aria-selected': String(pane.key === active),
    onclick: () => {
      active = pane.key;
      for (const [index, entry] of panes.entries()) {
        tabs.children[index].setAttribute('aria-selected', String(entry.key === active));
      }
      render(host, editors[active].element);
      editors[active].refresh();
    },
  }, [el('span.editor-tab__dot'), pane.label])));

  render(host, editors[active].element);

  return {
    element: el('div', {}, [tabs, el('div', { style: { marginTop: 'var(--space-2)' } }, host)]),
    values: () => ({
      html: editors.html.value,
      css: editors.css.value,
      javascript: editors.javascript.value,
    }),
  };
}
