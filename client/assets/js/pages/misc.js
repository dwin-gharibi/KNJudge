import { el, render, debounce } from '../core/dom.js';
import { t } from '../core/i18n.js';
import { icon } from '../core/icons.js';
import api from '../core/api.js';
import { getUser, setUser } from '../core/store.js';
import { href, navigate, currentLocation } from '../core/router.js';
import { toast, confirm, errorState, skeletonRows, emptyState, getTheme, setTheme } from '../core/ui.js';
import { percent, number, dateTime, relativeTime, initials, duration } from '../core/format.js';
import { pageHeader } from '../components/shell.js';
import { submissionsTable } from './submissions.js';
import { availableLocales, getLocale, setLocale } from '../core/i18n.js';

export async function renderReview(outlet) {
  const { queryParams } = currentLocation();
  let exerciseId = queryParams.exercise || '';
  let onlyLatest = queryParams.onlyLatest !== 'false';

  const listHost = el('div');

  render(outlet, el('div.container', {}, [
    pageHeader({ title: t('review.title'), subtitle: t('review.subtitle') }),
    listHost,
  ]));
  render(listHost, skeletonRows(5));

  let exercises = [];
  try {
    exercises = await api.exercises.list({ limit: 100 });
  } catch (error) {
    errorState(listHost, error, () => renderReview(outlet));
    return;
  }

  if (!exerciseId && exercises.length > 0) exerciseId = exercises[0].id;

  const selector = el('select.select', { style: { maxWidth: '340px' } },
    exercises.map((exercise) => el('option', {
      value: exercise.id,
      selected: exercise.id === exerciseId,
    }, exercise.title)));
  selector.value = exerciseId;
  selector.addEventListener('change', () => {
    exerciseId = selector.value;
    load();
  });

  const latestToggle = el('label.checkbox', {}, [
    el('input', {
      type: 'checkbox',
      checked: onlyLatest,
      onchange: (event) => {
        onlyLatest = event.target.checked;
        load();
      },
    }),
    t('review.onlyLatest'),
  ]);

  async function load() {
    render(listHost, [
      el('div.row.wrap', { style: { marginBlockEnd: 'var(--space-4)', gap: 'var(--space-3)' } }, [
        selector, latestToggle,
      ]),
      skeletonRows(5),
    ]);

    if (!exerciseId) {
      render(listHost, emptyState({ title: t('review.selectExercise'), iconName: 'message' }));
      return;
    }

    try {
      const submissions = await api.exercises.submissions(exerciseId, {
        onlyLatest: onlyLatest ? 'true' : undefined,
        limit: 100,
      });

      render(listHost, [
        el('div.row.wrap', { style: { marginBlockEnd: 'var(--space-4)', gap: 'var(--space-3)' } }, [
          selector, latestToggle,
          el('span.grow'),
          el('span.small.muted', { text: `${number(submissions.length)} ${t('dashboard.submissions')}` }),
        ]),
        submissions.length === 0
          ? emptyState({ title: t('review.empty'), iconName: 'inbox' })
          : submissionsTable(submissions, { showStudent: true }),
      ]);
    } catch (error) {
      errorState(listHost, error, load);
    }
  }

  load();
}

export async function renderLeaderboard(outlet) {
  render(outlet, el('div.container', {}, [
    pageHeader({ title: t('leaderboard.title'), subtitle: t('leaderboard.subtitle') }),
    skeletonRows(8),
  ]));

  try {
    const report = await api.reports.leaderboard({ limit: 50 });
    const me = getUser();

    render(outlet, el('div.container', {}, [
      pageHeader({
        title: t('leaderboard.title'),
        subtitle: t('leaderboard.subtitle'),
        actions: [
          el('span.badge.badge--accent.badge--lg', {
            text: report.myRank ? t('leaderboard.yourRank', { rank: number(report.myRank) }) : t('leaderboard.unranked'),
          }),
        ],
      }),
      report.leaderboard.length === 0
        ? emptyState({ title: t('leaderboard.empty'), iconName: 'trophy' })
        : el('div.table-wrap', {}, el('table.table', {}, [
          el('thead', {}, el('tr', {}, [
            el('th', { text: t('leaderboard.rank') }),
            el('th', { text: t('leaderboard.student') }),
            el('th', { text: t('leaderboard.solved') }),
            el('th', { text: t('leaderboard.attempted') }),
            el('th', { text: t('leaderboard.totalScore') }),
            el('th', { title: t('leaderboard.efficiencyHint'), text: t('leaderboard.efficiency') }),
            el('th', { title: t('leaderboard.averageTimeHint'), text: t('leaderboard.averageTime') }),
          ])),
          el('tbody', {}, report.leaderboard.map((row) => el(
            `tr.leaderboard__row${String(row.student.id) === String(me?.id) ? '.is-me' : ''}`,
            {},
            [
              el('td', {}, el(`div.leaderboard__rank${row.rank <= 3 ? `.leaderboard__rank--${row.rank}` : ''}`, {
                text: number(row.rank),
              })),
              el('td', {}, el('div.row', {}, [
                el('div.avatar.avatar--sm', {
                  style: { '--avatar-hue': String(row.student.avatarSeed ?? 232) },
                  text: initials(row.student.name),
                }),
                el('span.truncate', { text: row.student.name }),
              ])),
              el('td.tnum.strong', { text: number(row.solved) }),
              el('td.tnum.muted', { text: number(row.attempted) }),
              el('td.tnum', { text: number(row.totalScore) }),
              el('td.tnum.muted', { text: number(row.efficiency) }),
              el('td.tnum.muted', { text: row.averageTimeMs ? duration(row.averageTimeMs) : '—' }),
            ],
          ))),
        ])),
    ]));
  } catch (error) {
    errorState(outlet, error, () => renderLeaderboard(outlet));
  }
}

export async function renderAdminUsers(outlet) {
  const listHost = el('div');
  const search = el('input.input', {
    type: 'search',
    placeholder: t('app.search'),
    'aria-label': t('app.search'),
    style: { maxWidth: '280px' },
  });

  render(outlet, el('div.container', {}, [
    pageHeader({ title: t('admin.title'), subtitle: t('admin.subtitle') }),
    el('div.row.wrap', { style: { marginBlockEnd: 'var(--space-4)' } }, [search]),
    listHost,
  ]));

  async function load() {
    render(listHost, skeletonRows(8));
    try {
      const [stats, users] = await Promise.all([
        api.admin.stats(),
        api.admin.users({ search: search.value.trim() || undefined, limit: 100 }),
      ]);

      render(listHost, [
        statsTiles(stats),
        el('div.table-wrap', { style: { marginBlockStart: 'var(--space-5)' } }, el('table.table', {}, [
          el('thead', {}, el('tr', {}, [
            el('th', { text: t('auth.name') }),
            el('th', { text: t('admin.role') }),
            el('th', { text: t('admin.status') }),
            el('th', { text: t('dashboard.submissions') }),
            el('th', { text: t('admin.lastLogin') }),
            el('th', { text: '' }),
          ])),
          el('tbody', {}, users.map((user) => userRow(user, load))),
        ])),
      ]);
    } catch (error) {
      errorState(listHost, error, load);
    }
  }

  search.addEventListener('input', debounce(load, 350));
  load();
}

function statsTiles(stats) {
  const tiles = [
    { label: t('admin.users'), value: number(stats.users.total), iconName: 'users' },
    { label: t('exercises.published'), value: number(stats.exercises.published), iconName: 'code' },
    { label: t('admin.drafts'), value: number(stats.exercises.drafts), iconName: 'fileText' },
    { label: t('dashboard.submissions'), value: number(stats.submissions.total), iconName: 'send' },
    { label: t('dashboard.averageScore'), value: percent(stats.submissions.averageScore), iconName: 'award' },
    { label: t('admin.failedLogins'), value: number(stats.security.failedLoginsLast24h), iconName: 'shield' },
  ];
  return el('div.stat-grid', {}, tiles.map((tile) => el('div.stat', {}, [
    el('div.stat__label', {}, [icon(tile.iconName, 14), tile.label]),
    el('div.stat__value', { text: tile.value }),
  ])));
}

function userRow(user, reload) {
  const me = getUser();
  const isSelf = String(user.id) === String(me?.id);

  const roleSelect = el('select.select.select--sm', {
    style: { minWidth: '150px' },
    disabled: isSelf,
    onchange: async (event) => {
      const role = event.target.value;
      try {
        await api.admin.setRole(user.id, role);
        toast.success(t('admin.roleChanged'));
        reload();
      } catch (error) {
        toast.error(error.friendlyMessage);
        event.target.value = user.role;
      }
    },
  }, ['student', 'ta', 'instructor', 'admin'].map((role) => el('option', {
    value: role,
    selected: role === user.role,
  }, t(`roles.${role}`))));
  roleSelect.value = user.role;

  return el('tr', {}, [
    el('td', {}, el('div.row', {}, [
      el('div.avatar.avatar--sm', {
        style: { '--avatar-hue': String(user.avatarSeed ?? 232) },
        text: initials(user.name),
      }),
      el('div', {}, [
        el('div.small.strong.truncate', { text: user.name }),
        el('div.xs.dim.mono', { text: user.email }),
      ]),
    ])),
    el('td', {}, roleSelect),
    el('td', {}, user.status === 'active'
      ? el('span.badge.badge--success', { text: t('admin.active') })
      : el('span.badge.badge--danger', { text: t('admin.suspended') })),
    el('td.tnum', { text: number(user.activity?.submissions || 0) }),
    el('td.small.muted.nowrap', { text: user.lastLoginAt ? relativeTime(user.lastLoginAt) : t('app.never') }),
    el('td', {}, el('button.btn.btn--ghost.btn--sm', {
      type: 'button',
      disabled: isSelf,
      style: user.status === 'active' ? { color: 'var(--danger-text)' } : {},
      onclick: async () => {
        const suspend = user.status === 'active';
        const confirmed = await confirm({
          title: suspend ? t('admin.suspend') : t('admin.activate'),
          message: `${user.name} — ${user.email}`,
          danger: suspend,
        });
        if (!confirmed) return;
        try {
          await api.admin.setStatus(user.id, suspend ? 'suspended' : 'active');
          toast.success(t('admin.statusChanged'));
          reload();
        } catch (error) {
          toast.error(error.friendlyMessage);
        }
      },
    }, user.status === 'active' ? t('admin.suspend') : t('admin.activate'))),
  ]);
}

export async function renderAuditLog(outlet) {
  render(outlet, el('div.container', {}, [
    pageHeader({ title: t('admin.auditLog'), subtitle: t('admin.auditSubtitle') }),
    skeletonRows(10),
  ]));

  try {
    const logs = await api.admin.auditLogs({ limit: 100 });

    render(outlet, el('div.container', {}, [
      pageHeader({ title: t('admin.auditLog'), subtitle: t('admin.auditSubtitle') }),
      logs.length === 0
        ? emptyState({ title: '—', iconName: 'shield' })
        : el('div.table-wrap', {}, el('table.table', {}, [
          el('thead', {}, el('tr', {}, [
            el('th', { text: t('admin.when') }),
            el('th', { text: t('admin.actor') }),
            el('th', { text: t('admin.action') }),
            el('th', { text: t('admin.entity') }),
            el('th', { text: 'IP' }),
          ])),
          el('tbody', {}, logs.map((entry) => el('tr', {}, [
            el('td.small.muted.nowrap', { title: dateTime(entry.createdAt), text: relativeTime(entry.createdAt) }),
            el('td', {}, entry.actorName
              ? el('div', {}, [
                el('div.small', { text: entry.actorName }),
                el('div.xs.dim', { text: t(`roles.${entry.actorRole}`) || entry.actorRole }),
              ])
              : el('span.dim.small', { text: '—' })),
            el('td', {}, el('span.badge', {
              class: `badge ${entry.action.includes('failed') ? 'badge--danger' : entry.action.includes('delete') ? 'badge--warning' : ''}`,
              text: entry.action,
            })),
            el('td.xs.mono.dim', { text: entry.entityType ? `${entry.entityType}:${String(entry.entityId).slice(-6)}` : '—' }),
            el('td.xs.mono.dim', { text: entry.ip || '—' }),
          ]))),
        ])),
    ]));
  } catch (error) {
    errorState(outlet, error, () => renderAuditLog(outlet));
  }
}

export async function renderProfile(outlet) {
  const user = getUser();
  if (!user) {
    navigate('/login');
    return;
  }

  const name = el('input.input', { value: user.name });
  const studentId = el('input.input', { value: user.studentId || '' });

  const currentPassword = el('input.input', { type: 'password', autocomplete: 'current-password' });
  const newPassword = el('input.input', { type: 'password', autocomplete: 'new-password' });

  render(outlet, el('div.container.container--narrow', {}, [
    pageHeader({ title: t('profile.title'), subtitle: t('profile.subtitle') }),

    el('div.card', {}, [
      el('div.card__body', {}, el('div.row', { style: { gap: 'var(--space-4)' } }, [
        el('div.avatar.avatar--xl', {
          style: { '--avatar-hue': String(user.avatarSeed ?? 232) },
          text: initials(user.name),
        }),
        el('div', {}, [
          el('h2', { text: user.name }),
          el('div.small.muted.mono', { text: user.email }),
          el('div.row', { style: { marginTop: 'var(--space-2)' } }, [
            el('span.badge.badge--accent', { text: t(`roles.${user.role}`) }),
            user.studentId ? el('span.badge', { text: user.studentId }) : null,
          ]),
        ]),
      ])),
    ]),

    el('form.card', {
      style: { marginBlockStart: 'var(--space-4)' },
      onsubmit: async (event) => {
        event.preventDefault();
        try {
          const updated = await api.auth.updateProfile({
            name: name.value.trim(),
            studentId: studentId.value.trim(),
          });
          setUser(updated.user);
          toast.success(t('profile.updated'));
        } catch (error) {
          toast.error(error.friendlyMessage);
        }
      },
    }, [
      el('div.card__header', {}, el('div.card__title', { text: t('profile.title') })),
      el('div.card__body.stack', {}, [
        el('div.field', {}, [el('label.field__label', { text: t('profile.displayName') }), name]),
        el('div.field', {}, [el('label.field__label', { text: t('auth.studentId') }), studentId]),
        el('div.field', {}, [
          el('label.field__label', { text: t('profile.language') }),
          el('div.segmented', {}, availableLocales().map((locale) => el('button.segmented__option', {
            type: 'button',
            'aria-pressed': String(locale.code === getLocale()),
            onclick: () => {
              api.auth.updateProfile({ locale: locale.code }).catch(() => {});
              setLocale(locale.code);
            },
          }, locale.name))),
        ]),
        el('div.field', {}, [
          el('label.field__label', { text: t('profile.theme') }),
          el('div.segmented', {}, [
            { key: 'light', label: t('profile.themeLight') },
            { key: 'dark', label: t('profile.themeDark') },
            { key: 'system', label: t('profile.themeSystem') },
          ].map((option) => el('button.segmented__option', {
            type: 'button',
            'aria-pressed': String(option.key === getTheme()),
            onclick: (event) => {
              setTheme(option.key);
              for (const sibling of event.currentTarget.parentElement.children) {
                sibling.setAttribute('aria-pressed', String(sibling === event.currentTarget));
              }
            },
          }, option.label))),
        ]),
      ]),
      el('div.card__footer', {}, el('button.btn.btn--primary', { type: 'submit' }, t('app.save'))),
    ]),

    el('form.card', {
      style: { marginBlockStart: 'var(--space-4)' },
      onsubmit: async (event) => {
        event.preventDefault();
        try {
          await api.auth.changePassword({
            currentPassword: currentPassword.value,
            newPassword: newPassword.value,
          });
          toast.success(t('auth.passwordChanged'));
          currentPassword.value = '';
          newPassword.value = '';
        } catch (error) {
          toast.error(error.friendlyMessage);
        }
      },
    }, [
      el('div.card__header', {}, el('div.card__title', {}, [icon('lock', 15), ' ', t('profile.security')])),
      el('div.card__body.stack', {}, [
        el('div.field', {}, [el('label.field__label', { text: t('auth.currentPassword') }), currentPassword]),
        el('div.field', {}, [
          el('label.field__label', { text: t('auth.newPassword') }),
          newPassword,
          el('div.field__hint', { text: t('validation.passwordWeak') }),
        ]),
      ]),
      el('div.card__footer', {}, el('button.btn.btn--secondary', { type: 'submit' }, t('auth.changePassword'))),
    ]),
  ]));
}

export function renderNotFound(outlet) {
  render(outlet, el('div.container.container--narrow', {}, el('div.empty', {
    dataset: { page: 'not-found' },
    style: { paddingBlock: 'var(--space-20)' },
  }, [
    el('div.empty__icon', {}, icon('search', 56)),
    el('h1.empty__title', { text: t('app.notFoundTitle') }),
    el('p', { text: t('app.notFoundBody') }),
    el('a.btn.btn--primary', { href: href('/') }, t('app.goHome')),
  ])));
}

export function renderForbidden(outlet) {
  render(outlet, el('div.container.container--narrow', {}, el('div.empty', {
    dataset: { page: 'forbidden' },
    style: { paddingBlock: 'var(--space-20)' },
  }, [
    el('div.empty__icon', {}, icon('lock', 56)),
    el('h1.empty__title', { text: t('errors.forbidden') }),
    el('a.btn.btn--primary', { href: href('/') }, t('app.goHome')),
  ])));
}
