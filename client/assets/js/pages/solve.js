import { el, render, on, debounce, downloadFile } from '../core/dom.js';
import { t } from '../core/i18n.js';
import { icon } from '../core/icons.js';
import api from '../core/api.js';
import { href } from '../core/router.js';
import { toast, confirm, errorState, spinner, celebrate } from '../core/ui.js';
import { number, clock } from '../core/format.js';
import { createEditor, editorStatusBar } from '../components/editor.js';
import { createSandbox, collectRuntimeObservations } from '../components/sandbox.js';
import { prose } from '../components/markdown.js';
import { renderResults } from '../components/results.js';
import { createFileManager } from '../components/file-manager.js';
import {
  createFileStore, treeFromSources, languageOf, ENTRY_HTML,
} from '../components/file-store.js';

const DRAFT_PREFIX = 'knjudge.draft.';
const DRAFT_VERSION = 2;
const MAX_OPEN_TABS = 8;

export async function renderSolve(outlet, { params }) {
  render(outlet, el('div.container', {}, el('div.skeleton', { style: { height: '70vh' } })));

  let exercise;
  try {
    ({ exercise } = await api.exercises.get(params.id));
  } catch (error) {
    errorState(outlet, error, () => renderSolve(outlet, { params }));
    return undefined;
  }

  const draftKey = `${DRAFT_PREFIX}${exercise.id}`;
  const startedAt = Date.now();

  const starterTree = exercise.starterFiles?.length
    ? exercise.starterFiles
    : treeFromSources(exercise.starter || {}, { editors: exercise.editors });

  const store = createFileStore(loadDraft(draftKey) || starterTree);

  const viewState = new Map();
  let openTabs = [ENTRY_HTML].filter((path) => store.has(path));
  if (openTabs.length === 0) openTabs = [store.sortedPaths()[0]];
  let activePath = openTabs[0];
  const unsaved = new Set();

  const sandbox = createSandbox();
  const resultsPane = el('div.workspace__pane-body');
  const editorHost = el('div.workspace__editor');
  const tabStrip = el('div.editor-tabs', { role: 'tablist', 'aria-label': t('files.openFiles') });
  const draftStatus = el('span.xs.dim', { text: t('workspace.autosaved') });

  const saveDraft = debounce(() => {
    try {
      localStorage.setItem(draftKey, JSON.stringify({ version: DRAFT_VERSION, files: store.toJSON() }));
      unsaved.clear();
      fileManager.markDirty(unsaved);
      draftStatus.textContent = t('workspace.autosaved');
    } catch {
      draftStatus.textContent = t('workspace.draftFull');
    }
  }, 800);

  const refreshPreview = debounce(() => {
    sandbox.preview(store.toSources(), { files: store.toJSON() }).catch(() => {});
  }, 350);

  const editor = createEditor({
    language: languageOf(activePath),
    path: activePath,
    value: store.get(activePath) ?? '',
    onInput: (text) => {
      store.write(activePath, text);
      unsaved.add(activePath);
      fileManager.markDirty(unsaved);
      draftStatus.textContent = t('workspace.unsaved');
      saveDraft();
      refreshPreview();
    },
    shortcuts: {
      'mod+enter': () => runTests(),
      'mod+shift+enter': () => submit(),
      'mod+s': () => {
        saveDraft.flush();
        toast.info(t('workspace.autosaved'));
      },
      'mod+b': () => toggleFilePanel(),
    },
  });

  const fileManager = createFileManager({
    store,
    onOpen: (path, { renamedFrom } = {}) => {
      if (renamedFrom) {
        viewState.set(path, viewState.get(renamedFrom) || {});
        viewState.delete(renamedFrom);
        openTabs = openTabs.map((tab) => (tab === renamedFrom ? path : tab));
        if (unsaved.delete(renamedFrom)) unsaved.add(path);
      }
      openFile(path);
      saveDraft();
      refreshPreview();
    },
    onActivePathChange: () => {},
  });

  function openFile(path) {
    if (!store.has(path)) return;
    if (path !== activePath) {
      viewState.set(activePath, editor.getState());
      activePath = path;
    }

    if (!openTabs.includes(path)) {
      openTabs.push(path);
      if (openTabs.length > MAX_OPEN_TABS) openTabs.shift();
    }

    editor.setModel({
      path,
      language: languageOf(path),
      value: store.get(path) ?? '',
      state: viewState.get(path),
    });
    fileManager.setActive(path);
    paintTabs();
    editor.focus();
  }

  function closeTab(path) {
    if (openTabs.length <= 1) return;
    openTabs = openTabs.filter((tab) => tab !== path);
    if (activePath === path) openFile(openTabs[openTabs.length - 1]);
    else paintTabs();
  }

  function paintTabs() {
    render(tabStrip, openTabs.map((path) => {
      const name = path.split('/').pop();
      const selected = path === activePath;
      return el(`button.editor-tab${selected ? '.is-active' : ''}`, {
        type: 'button',
        role: 'tab',
        'aria-selected': String(selected),
        title: path,
        onclick: () => openFile(path),
        onauxclick: (event) => {
          if (event.button === 1) {
            event.preventDefault();
            closeTab(path);
          }
        },
      }, [
        el(`span.editor-tab__dot.editor-tab__dot--${languageOf(path)}`),
        el('span.truncate', { text: name }),
        unsaved.has(path) ? el('span.editor-tab__dirty') : null,
        openTabs.length > 1
          ? el('span.editor-tab__close', {
            role: 'button',
            tabindex: '-1',
            'aria-label': `${t('app.close')} ${name}`,
            onclick: (event) => {
              event.stopPropagation();
              closeTab(path);
            },
          }, icon('x', 11))
          : null,
      ]);
    }));
  }

  const runButton = el('button.btn.btn--secondary', {
    type: 'button',
    onclick: () => runTests(),
  }, [icon('play', 16), el('span.btn__label', { text: t('workspace.run') })]);

  const sampleCount = (exercise.tests || []).filter((test) => test.sample).length;
  const sampleButton = sampleCount > 0
    ? el('button.btn.btn--ghost.hide-sm', {
      type: 'button',
      onclick: () => runTests({ samplesOnly: true }),
    }, [icon('check', 16), `${t('workspace.runSamples')} (${number(sampleCount)})`])
    : null;

  const submitButton = el('button.btn.btn--primary', {
    type: 'button',
    onclick: () => submit(),
  }, [icon('send', 16), el('span.btn__label', { text: t('workspace.submit') })]);

  let busy = false;
  let viewCodeLink = null;

  function setBusy(state, label) {
    busy = state;
    runButton.disabled = state;
    submitButton.disabled = state;
    if (sampleButton) sampleButton.disabled = state;
    if (state) {
      render(label === 'submit' ? submitButton : runButton, spinner(14),
        el('span.btn__label', {
          text: label === 'submit' ? t('workspace.submitting') : t('workspace.running'),
        }));
    } else {
      render(runButton, icon('play', 16), el('span.btn__label', { text: t('workspace.run') }));
      render(submitButton, icon('send', 16), el('span.btn__label', { text: t('workspace.submit') }));
    }
  }

  async function runTests({ samplesOnly = false } = {}) {
    if (busy) return;
    setBusy(true, samplesOnly ? 'samples' : 'run');
    render(resultsPane, el('div.card__body', {}, el('div.row', { style: { justifyContent: 'center' } }, [
      spinner(18), el('span.small.muted', { text: t('workspace.running') }),
    ])));

    try {
      const payload = { ...store.toSources(), files: store.toJSON() };
      const report = await api.exercises.dryRun(exercise.id, payload, { samplesOnly });

      let results = report.results;
      const runtimeTests = report.runtimePlan?.tests || [];

      if (runtimeTests.length > 0) {
        render(resultsPane, el('div.card__body', {}, el('div.row', { style: { justifyContent: 'center' } }, [
          spinner(18), el('span.small.muted', { text: t('workspace.runtimePending') }),
        ])));

        const observations = await collectRuntimeObservations({
          sandbox, sources: payload, tests: runtimeTests,
        }).catch(() => []);

        results = mergeLocalRuntime(results, runtimeTests, observations);
      }

      const summary = resummarise(report, results);

      renderResults(resultsPane, {
        score: summary.score,
        verifiedScore: report.verifiedScore,
        coverage: summary.coverage,
        totals: summary.totals,
        results,
        diagnostics: report.diagnostics,
        analysis: report.analysis,
      }, { dryRun: true });

      revealResults();
      toast.info(samplesOnly
        ? t('workspace.samplesDone', {
          passed: number(summary.totals.passed),
          total: number(summary.totals.total),
        })
        : t('workspace.dryRunDone'));
    } catch (error) {
      errorState(resultsPane, error, runTests);
    } finally {
      setBusy(false);
      refreshPreview.flush();
    }
  }

  async function submit() {
    if (busy) return;
    setBusy(true, 'submit');

    try {
      const sources = store.toSources();
      const payload = { ...sources, files: store.toJSON(), timeSpentMs: Date.now() - startedAt };
      const response = await api.exercises.submit(exercise.id, payload);
      let submission = response.submission;

      renderResults(resultsPane, submission, { dryRun: false });

      const plan = response.runtimePlan;
      if (plan && plan.tests?.length > 0) {
        toast.info(t('workspace.runtimePending'));
        const observations = await collectRuntimeObservations({
          sandbox, sources, tests: plan.tests,
        }).catch(() => []);

        const updated = await api.submissions.runTests(plan.submissionId, observations);
        submission = updated.submission;
        renderResults(resultsPane, submission, { dryRun: false });
        toast.success(t('workspace.runtimeDone'));
      }

      revealResults();
      toast.success(t('workspace.submitted'));
      if ((submission.effectiveScore ?? submission.score) >= 100) celebrate();

      try {
        localStorage.removeItem(draftKey);
      } catch {
      }

      const link = el('a.btn.btn--ghost.btn--sm', {
        href: href(`/submissions/${submission.id}`),
      }, t('submissions.viewCode'));
      if (viewCodeLink) viewCodeLink.replaceWith(link);
      else submitButton.after(link);
      viewCodeLink = link;
    } catch (error) {
      toast.error(error.friendlyMessage);
      if (error.code === 'SUBMISSION_LIMIT_REACHED' || error.code === 'DEADLINE_PASSED') {
        submitButton.disabled = true;
      }
    } finally {
      setBusy(false);
      refreshPreview.flush();
    }
  }

  function revealResults() {
    const box = resultsPane.getBoundingClientRect();
    const visible = box.top >= 0 && box.top < window.innerHeight * 0.75;
    if (visible) return;
    resultsPane.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }

  const CONSOLE_LIMIT = 200;
  const consoleBody = el('div.console__body');
  const consoleCount = el('span.badge.badge--info.hidden');
  let consoleLines = 0;

  function clearConsole() {
    consoleLines = 0;
    consoleCount.classList.add('hidden');
    render(consoleBody, el('div.console__empty', { text: t('workspace.consoleEmpty') }));
  }

  function appendConsole({ level, text }) {
    if (consoleLines === 0) consoleBody.replaceChildren();
    consoleLines += 1;
    consoleCount.textContent = number(consoleLines);
    consoleCount.classList.remove('hidden');

    consoleBody.append(el(`div.console__line.console__line--${level}`, {}, [
      el('span.console__level', { text: level }),
      el('span.console__text', { text }),
    ]));
    while (consoleBody.childElementCount > CONSOLE_LIMIT) consoleBody.firstElementChild.remove();
    consoleBody.scrollTop = consoleBody.scrollHeight;
  }

  clearConsole();
  sandbox.onConsole(appendConsole);

  const consolePanel = el('details.console', {}, [
    el('summary.console__summary', {}, [
      icon('terminal', 14),
      el('span', { text: t('workspace.console') }),
      consoleCount,
      el('span.grow'),
      el('button.btn.btn--ghost.btn--sm', {
        type: 'button',
        onclick: (event) => {
          event.preventDefault();
          event.stopPropagation();
          clearConsole();
        },
      }, t('workspace.consoleClear')),
    ]),
    consoleBody,
  ]);

  let picking = false;
  const pickButton = el('button.btn.btn--ghost.btn--icon.btn--sm', {
    type: 'button',
    'aria-pressed': 'false',
    'aria-label': t('workspace.pickElement'),
    'data-tooltip': t('workspace.pickElement'),
    onclick: () => {
      picking = !picking;
      pickButton.setAttribute('aria-pressed', String(picking));
      pickButton.classList.toggle('is-active', picking);
      sandbox.setPicking(picking).catch(() => {});
    },
  }, icon('crosshair', 15));

  sandbox.onPick((selector) => {
    picking = false;
    pickButton.setAttribute('aria-pressed', 'false');
    pickButton.classList.remove('is-active');
    if (!selector) return;
    navigator.clipboard?.writeText(selector).catch(() => {});
    toast.success(t('workspace.pickedSelector', { selector }));
  });

  let device = 'full';
  const previewHost = el('div.workspace__pane-body', {}, [sandbox.element, consolePanel]);

  function setDevice(next) {
    device = next;
    sandbox.element.classList.remove('preview--phone', 'preview--tablet');
    if (next !== 'full') sandbox.element.classList.add(`preview--${next}`);
    for (const button of deviceButtons) {
      button.setAttribute('aria-pressed', String(button.dataset.device === next));
    }
  }

  const deviceButtons = [
    { key: 'full', iconName: 'monitor', label: t('workspace.deviceFull') },
    { key: 'tablet', iconName: 'tablet', label: t('workspace.deviceTablet') },
    { key: 'phone', iconName: 'smartphone', label: t('workspace.devicePhone') },
  ].map((option) => el('button.segmented__option', {
    type: 'button',
    dataset: { device: option.key },
    'aria-pressed': String(option.key === device),
    'aria-label': option.label,
    'data-tooltip': option.label,
    onclick: () => setDevice(option.key),
  }, icon(option.iconName, 15)));

  let timerHandle = null;
  const timerNode = el('span.timer', { hidden: !exercise.dueAt });

  if (exercise.dueAt) {
    const update = () => {
      const remaining = new Date(exercise.dueAt).getTime() - Date.now();
      timerNode.classList.toggle('timer--urgent', remaining > 0 && remaining < 3600_000);
      timerNode.classList.toggle('timer--warning', remaining >= 3600_000 && remaining < 86_400_000);
      render(timerNode, icon('clock', 13), remaining <= 0 ? t('exercises.overdue') : clock(remaining));
    };
    update();
    timerHandle = setInterval(update, 1000);
  }

  const editorPane = el('div.workspace__pane.workspace__pane--editor', {}, [
    el('div.workspace__pane-header', {}, [
      el('button.btn.btn--ghost.btn--icon.btn--sm', {
        type: 'button',
        'data-tooltip': t('files.toggle'),
        'aria-label': t('files.toggle'),
        onclick: () => toggleFilePanel(),
      }, icon('sidebar', 15)),
      tabStrip,
      el('span.grow'),
      el('span.xs.dim.hide-md', { text: `⌘/Ctrl + ↵ · ${t('workspace.shortcutRun')}` }),
    ]),
    el('div.workspace__editor-grid', {}, [
      fileManager.element,
      el('div.workspace__editor-column', {}, [editorHost, editorStatusBar(editor)]),
    ]),
  ]);

  function toggleFilePanel() {
    const collapsed = editorPane.classList.toggle('is-files-collapsed');
    try {
      localStorage.setItem('knjudge.workspace.files', collapsed ? 'closed' : 'open');
    } catch {
    }
  }

  try {
    if (localStorage.getItem('knjudge.workspace.files') === 'closed') {
      editorPane.classList.add('is-files-collapsed');
    }
  } catch {
  }

  let statementOpen = false;
  try {
    statementOpen = localStorage.getItem('knjudge.workspace.statement') === 'open';
  } catch {
  }

  const statementCard = exercise.description
    ? el('details.card.workspace__statement', {
      open: statementOpen,
      ontoggle: (event) => {
        try {
          localStorage.setItem('knjudge.workspace.statement', event.target.open ? 'open' : 'closed');
        } catch {
        }
      },
    }, [
      el('summary.card__header', {}, [
        el('div.card__title', {}, [icon('book', 15), t('exercises.statement')]),
        el('span.grow'),
        el('span.xs.dim.hide-sm', { text: t('workspace.statementHint') }),
        icon('chevronDown', 15),
      ]),
      el('div.card__body', {}, prose(exercise.description)),
    ])
    : null;

  render(outlet, el('div.container.container--wide', {}, [
    el('div.page-header', {}, [
      el('div.grow', { style: { minWidth: 0 } }, [
        el('a.btn.btn--ghost.btn--sm', {
          href: href(`/exercises/${exercise.slug || exercise.id}`),
          style: { marginInlineStart: 'calc(var(--space-3) * -1)' },
        }, [icon('chevronRight', 15), t('app.back')]),
        el('h1.page-header__title.truncate', { text: exercise.title }),
      ]),
      el('div.page-header__actions', {}, [
        timerNode,
        draftStatus,
        el('button.btn.btn--ghost.btn--icon', {
          type: 'button',
          'data-tooltip': t('workspace.reset'),
          'aria-label': t('workspace.reset'),
          onclick: async () => {
            const confirmed = await confirm({
              title: t('workspace.reset'),
              message: t('workspace.resetConfirm'),
              danger: true,
            });
            if (!confirmed) return;
            store.replaceAll(starterTree);
            viewState.clear();
            openTabs = [store.sortedPaths()[0]];
            openFile(openTabs[0]);
            saveDraft();
            refreshPreview();
          },
        }, icon('refresh', 16)),
        el('button.btn.btn--ghost.btn--icon', {
          type: 'button',
          'data-tooltip': t('app.export'),
          'aria-label': t('app.export'),
          onclick: () => {
            const { html, css, javascript } = store.toSources();
            downloadFile(
              `${exercise.slug || 'exercise'}.html`,
              buildStandaloneHtml(exercise.title, html, css, javascript),
              'text/html;charset=utf-8',
            );
          },
        }, icon('download', 16)),
        sampleButton,
        runButton,
        submitButton,
      ]),
    ]),

    statementCard,

    el('div.workspace', {}, [
      editorPane,
      el('div.workspace__right', {}, [
        el('div.workspace__pane', {}, [
          el('div.workspace__pane-header', {}, [
            el('span.small.strong', { text: t('workspace.preview') }),
            el('span.grow'),
            el('div.segmented.hide-sm', {}, deviceButtons),
            pickButton,
            el('button.btn.btn--ghost.btn--icon.btn--sm', {
              type: 'button',
              'aria-label': t('workspace.reloadPreview'),
              'data-tooltip': t('workspace.reloadPreview'),
              onclick: () => refreshPreview.flush(),
            }, icon('refresh', 15)),
          ]),
          previewHost,
        ]),

        el('div.workspace__pane', {}, [
          el('div.workspace__pane-header', {}, [
            el('span.small.strong', { text: t('workspace.results') }),
            el('span.grow'),
            el('span.xs.dim.hide-sm', { text: t('workspace.sandboxNote') }),
          ]),
          resultsPane,
        ]),
      ]),
    ]),
  ]));

  render(editorHost, editor.element);
  openFile(activePath);
  paintTabs();

  render(resultsPane, el('div.card__body', {}, el('div.empty', {}, [
    el('div.empty__icon', {}, icon('play', 48)),
    el('div.empty__title', { text: t('workspace.run') }),
    el('p.small', { text: '⌘/Ctrl + ↵' }),
  ])));

  refreshPreview.flush();

  const releaseKeys = on(window, 'keydown', (event) => {
    if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') {
      event.preventDefault();
      if (event.shiftKey) submit();
      else runTests();
    }
  });

  return () => {
    releaseKeys();
    if (timerHandle) clearInterval(timerHandle);
    saveDraft.cancel();
    refreshPreview.cancel();
    sandbox.destroy();
    editor.destroy();
  };
}


function loadDraft(key) {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (typeof parsed !== 'object' || parsed === null) return null;

    if (Array.isArray(parsed.files)) {
      return parsed.files.filter((file) => file && typeof file.path === 'string');
    }

    return treeFromSources({
      html: typeof parsed.html === 'string' ? parsed.html : '',
      css: typeof parsed.css === 'string' ? parsed.css : '',
      javascript: typeof parsed.javascript === 'string' ? parsed.javascript : '',
    });
  } catch {
    return null;
  }
}

function mergeLocalRuntime(results, runtimeTests, observations) {
  const byTest = new Map(observations.map((entry) => [String(entry.test), entry]));
  const configByTest = new Map(runtimeTests.map((test) => [String(test.id), test.config]));
  const kindByTest = new Map(runtimeTests.map((test) => [String(test.id), test.kind]));

  return results.map((result) => {
    if (result.mode !== 'runtime' || !result.pending) return result;
    const observation = byTest.get(String(result.test));
    if (!observation) return result;

    const config = configByTest.get(String(result.test)) || {};
    const kind = kindByTest.get(String(result.test)) || result.kind;
    const verdict = judgeLocally(config, observation, kind);

    return {
      ...result,
      pending: false,
      skipped: false,
      verified: false,
      source: 'sandbox',
      passed: verdict.passed,
      actual: verdict.actual,
    };
  });
}

function resummarise(report, results) {
  const totals = { total: results.length, passed: 0, failed: 0, skipped: 0, pending: 0 };
  let runtimeEarned = 0;

  for (const result of results) {
    if (result.pending) totals.pending += 1;
    if (result.skipped && !result.pending) totals.skipped += 1;
    else if (result.passed) totals.passed += 1;
    else if (!result.pending) totals.failed += 1;
    if (result.mode === 'runtime' && result.passed && !result.pending && !result.sample) {
      runtimeEarned += Number(result.weight) || 0;
    }
  }

  const decided = totals.total - totals.pending;
  const weights = report.weights || {};
  const earned = report.earned || {};
  const combined = report.scorePolicy === 'combined'
    && Number.isFinite(weights.scored)
    && Number.isFinite(earned.verified);

  return {
    totals,
    coverage: percentage(totals.passed, decided),
    score: combined ? percentage(earned.verified + runtimeEarned, weights.scored) : report.score,
  };
}

function percentage(earned, total) {
  if (!total || total <= 0) return 0;
  return Math.round((earned / total) * 10000) / 100;
}

function judgeLocally(config, observation, kind) {
  if (kind === 'runtime.no-errors') {
    const errors = observation.errors || [];
    return { passed: errors.length === 0, actual: errors.length === 0 ? '✓' : errors[0] };
  }
  if (observation.error) {
    return { passed: false, actual: observation.error };
  }
  const observed = observation.observed || {};

  if (config.assertType === 'count') {
    const count = Number(observed.count ?? 0);
    return { passed: count === Number(config.assertValue), actual: `${count}` };
  }
  if (config.assertType === 'exists') {
    return { passed: Boolean(observed.exists), actual: observed.exists ? '✓' : '✗' };
  }
  if (observed.exists === false) {
    return { passed: false, actual: '—' };
  }

  const left = String(observed.value ?? '').replace(/\s+/g, ' ').trim().toLowerCase();
  const right = String(config.assertValue ?? '').replace(/\s+/g, ' ').trim().toLowerCase();
  const passed = {
    equals: left === right,
    contains: right !== '' && left.includes(right),
    'not-contains': !left.includes(right),
    'starts-with': left.startsWith(right),
    'ends-with': left.endsWith(right),
    'non-empty': left !== '',
    matches: (() => {
      try {
        return new RegExp(config.assertValue, 'i').test(String(observed.value ?? ''));
      } catch {
        return false;
      }
    })(),
  }[config.assertMode] ?? false;

  return { passed, actual: JSON.stringify(String(observed.value ?? '').slice(0, 120)) };
}

export function buildStandaloneHtml(title, html, css, javascript) {
  if (/<html/i.test(html)) {
    let output = html;
    if (css.trim()) {
      output = /<\/head>/i.test(output)
        ? output.replace(/<\/head>/i, `<style>\n${css}\n</style>\n</head>`)
        : `<style>\n${css}\n</style>\n${output}`;
    }
    if (javascript.trim()) {
      output = /<\/body>/i.test(output)
        ? output.replace(/<\/body>/i, `<script>\n${javascript}\n<\u002Fscript>\n</body>`)
        : `${output}\n<script>\n${javascript}\n<\u002Fscript>`;
    }
    return output;
  }

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title.replace(/[<>&]/g, '')}</title>
<style>
${css}
</style>
</head>
<body>
${html}
<script>
${javascript}
<\/script>
</body>
</html>`;
}
