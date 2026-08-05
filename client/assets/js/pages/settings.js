import { el, render } from '../core/dom.js';
import { t, getLocale } from '../core/i18n.js';
import { icon } from '../core/icons.js';
import api from '../core/api.js';
import { toast, errorState, skeletonCards, bindAsyncButton } from '../core/ui.js';
import { relativeTime } from '../core/format.js';
import { pageHeader } from '../components/shell.js';

export async function renderSettings(outlet) {
  render(outlet, el('div.container', {}, [
    pageHeader({ title: t('settings.title'), subtitle: t('settings.subtitle') }),
    skeletonCards(4),
  ]));

  let payload;
  try {
    payload = await api.admin.settings();
  } catch (error) {
    errorState(outlet, error, () => renderSettings(outlet));
    return;
  }

  let saved = structuredClone(payload.settings);
  const draft = structuredClone(payload.settings);

  const set = (section, key, value) => {
    draft[section][key] = value;
    refreshSaveState();
  };

  const saveButton = el('button.btn.btn--primary', { type: 'button' }, [icon('save', 16), t('app.save')]);
  const dirtyBadge = el('span.badge.badge--warning.hidden', { text: '•' });

  function diff() {
    const patch = {};
    for (const section of Object.keys(draft)) {
      if (section === 'updatedAt') continue;
      const changed = {};
      for (const [key, value] of Object.entries(draft[section])) {
        if (JSON.stringify(value) !== JSON.stringify(saved[section]?.[key])) changed[key] = value;
      }
      if (Object.keys(changed).length > 0) patch[section] = changed;
    }
    return patch;
  }

  function refreshSaveState() {
    const dirty = Object.keys(diff()).length > 0;
    saveButton.disabled = !dirty;
    dirtyBadge.classList.toggle('hidden', !dirty);
  }

  bindAsyncButton(saveButton, async () => {
    const patch = diff();
    if (Object.keys(patch).length === 0) return;

    const response = await api.admin.updateSettings(patch);
    saved = structuredClone(response.settings);
    Object.assign(draft, structuredClone(response.settings));

    toast.success(patch.branding ? t('settings.savedNeedsReload') : t('settings.saved'));
    refreshSaveState();
  });

  render(outlet, el('div.container', {}, [
    pageHeader({
      title: t('settings.title'),
      subtitle: t('settings.subtitle'),
      actions: [dirtyBadge, saveButton],
    }),

    payload.settings.updatedAt
      ? el('p.xs.dim', { style: { marginBlockEnd: 'var(--space-4)' } },
        t('settings.lastChanged', { when: relativeTime(payload.settings.updatedAt) }))
      : null,

    el('div.grid.grid--2', {}, [
      brandingCard(draft, set),
      accountsCard(draft, set, payload.roles),
    ]),
    el('div.grid.grid--2', { style: { marginBlockStart: 'var(--space-4)' } }, [
      gradingCard(draft, set),
      judgingCard(draft, set, payload.judges),
    ]),
    featuresCard(draft, set),
  ]));

  refreshSaveState();
}

function card(title, iconName, children) {
  return el('section.card', {}, [
    el('div.card__header', {}, el('div.card__title', {}, [icon(iconName, 16), title])),
    el('div.card__body.stack', {}, children),
  ]);
}

function brandingCard(draft, set) {
  const swatch = el('code.settings__hex', { text: draft.branding.accentColour });

  return card(t('settings.branding'), 'edit', [
    field(t('settings.siteName'), textInput(draft.branding.siteName, (value) => set('branding', 'siteName', value), { maxlength: 60 })),
    field(t('settings.taglineFa'), textInput(draft.branding.tagline.fa, (value) => {
      draft.branding.tagline = { ...draft.branding.tagline, fa: value };
      set('branding', 'tagline', draft.branding.tagline);
    }, { maxlength: 160, dir: 'rtl' })),
    field(t('settings.taglineEn'), textInput(draft.branding.tagline.en, (value) => {
      draft.branding.tagline = { ...draft.branding.tagline, en: value };
      set('branding', 'tagline', draft.branding.tagline);
    }, { maxlength: 160, dir: 'ltr' })),
    field(t('settings.accentColour'), el('div.row', { style: { gap: 'var(--space-2)' } }, [
      el('input.input', {
        type: 'color',
        value: normaliseHex(draft.branding.accentColour),
        style: { width: '52px', padding: '2px', flex: '0 0 auto' },
        oninput: (event) => {
          swatch.textContent = event.target.value;
          set('branding', 'accentColour', event.target.value);
        },
      }),
      swatch,
    ])),
    field(t('settings.supportEmail'), textInput(draft.branding.supportEmail, (value) => set('branding', 'supportEmail', value), { type: 'email', dir: 'ltr' })),
    field(t('settings.footerNote'), textInput(draft.branding.footerNote, (value) => set('branding', 'footerNote', value), { maxlength: 300 })),
  ]);
}

function accountsCard(draft, set, roles = []) {
  return card(t('settings.authentication'), 'users', [
    field(t('settings.registrationMode'), selectInput(
      [
        { value: 'open', label: t('settings.registrationOpen') },
        { value: 'invite-only', label: t('settings.registrationInvite') },
        { value: 'closed', label: t('settings.registrationClosed') },
      ],
      draft.auth.registrationMode,
      (value) => set('auth', 'registrationMode', value),
    )),
    field(t('settings.defaultRole'), selectInput(
      roles.map((role) => ({ value: role.key, label: labelOf(role.label) || role.key })),
      draft.auth.defaultRole,
      (value) => set('auth', 'defaultRole', value),
    )),
    field(t('settings.defaultLocale'), selectInput(
      [{ value: 'fa', label: 'فارسی' }, { value: 'en', label: 'English' }],
      draft.auth.defaultLocale,
      (value) => set('auth', 'defaultLocale', value),
    )),
    toggle(t('settings.allowSelfEnrolment'), draft.auth.allowSelfEnrolment, (value) => set('auth', 'allowSelfEnrolment', value)),
    field(t('settings.sessionIdleMinutes'), numberInput(draft.auth.sessionIdleMinutes, (value) => set('auth', 'sessionIdleMinutes', value), { min: 0, max: 10080 })),
  ]);
}

function gradingCard(draft, set) {
  return card(t('settings.grading'), 'award', [
    field(t('settings.defaultScorePolicy'), selectInput(
      [
        { value: 'verified-only', label: t('settings.policyVerified') },
        { value: 'combined', label: t('settings.policyCombined') },
      ],
      draft.grading.defaultScorePolicy,
      (value) => set('grading', 'defaultScorePolicy', value),
    )),
    field(t('settings.defaultMaxSubmissions'), numberInput(draft.grading.defaultMaxSubmissions, (value) => set('grading', 'defaultMaxSubmissions', value), { min: 0, max: 1000 })),
    toggle(t('settings.defaultAllowLate'), draft.grading.defaultAllowLate, (value) => set('grading', 'defaultAllowLate', value)),
    field(
      t('settings.latePenalty'),
      numberInput(draft.grading.latePenaltyPercentPerDay, (value) => set('grading', 'latePenaltyPercentPerDay', value), { min: 0, max: 100 }),
      t('settings.latePenaltyHint'),
    ),
    toggle(t('settings.showHiddenTestTitles'), draft.grading.showHiddenTestTitles, (value) => set('grading', 'showHiddenTestTitles', value)),
    toggle(t('settings.revealSolutionAfterPass'), draft.grading.revealSolutionAfterPass, (value) => set('grading', 'revealSolutionAfterPass', value)),
  ]);
}

function judgingCard(draft, set, judges = []) {
  const enabled = new Set(draft.judging.enabledJudges);

  const switches = el('div.stack', { style: { gap: 'var(--space-2)' } }, judges.map((judge) => {
    const checkbox = el('input', {
      type: 'checkbox',
      checked: enabled.has(judge.key),
      onchange: (event) => {
        if (event.target.checked) enabled.add(judge.key);
        else enabled.delete(judge.key);
        set('judging', 'enabledJudges', [...enabled]);
      },
    });

    return el('label.settings__judge', {}, [
      checkbox,
      el('span.settings__judge-body', {}, [
        el('span.settings__judge-name', { text: labelOf(judge.label) || judge.key }),
        el('span.settings__judge-meta', {}, [
          el('span.badge', { class: judge.verified ? 'badge--success' : 'badge--warning' },
            judge.verified ? t('authoring.verified') : t('authoring.unverified')),
          judge.executesStudentCode
            ? el('span.badge.badge--danger', {}, [icon('zap', 11), t('settings.executesCode')])
            : null,
        ]),
      ]),
    ]);
  }));

  return card(t('settings.judging'), 'zap', [
    field(t('settings.enabledJudges'), switches, t('settings.enabledJudgesHint')),
    field(t('settings.defaultTimeout'), numberInput(draft.judging.defaultTimeoutMs, (value) => set('judging', 'defaultTimeoutMs', value), { min: 1000, max: 900000, step: 1000 })),
    field(t('settings.maxConcurrentJobs'), numberInput(draft.judging.maxConcurrentJobs, (value) => set('judging', 'maxConcurrentJobs', value), { min: 1, max: 256 })),
    field(t('settings.jobRetryLimit'), numberInput(draft.judging.jobRetryLimit, (value) => set('judging', 'jobRetryLimit', value), { min: 0, max: 10 })),
    field(t('settings.workerHeartbeat'), numberInput(draft.judging.workerHeartbeatTimeoutMs, (value) => set('judging', 'workerHeartbeatTimeoutMs', value), { min: 5000, max: 3600000, step: 1000 })),
    field(t('settings.keepArtifacts'), numberInput(draft.judging.keepArtifactsDays, (value) => set('judging', 'keepArtifactsDays', value), { min: 0, max: 365 })),
  ]);
}

function featuresCard(draft, set) {
  const items = [
    ['leaderboard', t('settings.featureLeaderboard')],
    ['publicLanding', t('settings.featurePublicLanding')],
    ['groups', t('settings.featureGroups')],
    ['uploads', t('settings.featureUploads')],
    ['gradebook', t('settings.featureGradebook')],
  ];

  return el('section.card', { style: { marginBlockStart: 'var(--space-4)' } }, [
    el('div.card__header', {}, el('div.card__title', {}, [icon('settings', 16), t('settings.features')])),
    el('div.card__body.settings__features', {}, items.map(([key, label]) => (
      toggle(label, draft.features[key], (value) => set('features', key, value))
    ))),
  ]);
}

function field(label, control, hint) {
  return el('div.field', {}, [
    el('label.field__label', { text: label }),
    control,
    hint ? el('div.field__hint', { text: hint }) : null,
  ]);
}

function textInput(value, onChange, { type = 'text', maxlength, dir } = {}) {
  return el('input.input', {
    type,
    value: value ?? '',
    maxlength,
    dir,
    oninput: (event) => onChange(event.target.value),
  });
}

function numberInput(value, onChange, { min, max, step = 1 } = {}) {
  return el('input.input', {
    type: 'number',
    value: String(value ?? 0),
    min,
    max,
    step,
    oninput: (event) => {
      const parsed = Number(event.target.value);
      if (!Number.isFinite(parsed)) return;
      onChange(Math.min(max ?? Infinity, Math.max(min ?? -Infinity, parsed)));
    },
  });
}

function selectInput(options, value, onChange) {
  const select = el('select.select', { onchange: (event) => onChange(event.target.value) },
    options.map((option) => el('option', { value: option.value }, option.label)));
  select.value = value;
  return select;
}

function toggle(label, value, onChange) {
  return el('label.checkbox', {}, [
    el('input', { type: 'checkbox', checked: Boolean(value), onchange: (event) => onChange(event.target.checked) }),
    label,
  ]);
}

function labelOf(label) {
  if (!label) return '';
  if (typeof label === 'string') return label;
  return label[getLocale()] || label.en || label.fa || '';
}

function normaliseHex(value) {
  const text = String(value || '').trim();
  if (/^#[0-9a-fA-F]{6}$/.test(text)) return text.toLowerCase();
  if (/^#[0-9a-fA-F]{3}$/.test(text)) {
    return `#${text.slice(1).split('').map((character) => character + character).join('')}`.toLowerCase();
  }
  return '#5b6cff';
}
