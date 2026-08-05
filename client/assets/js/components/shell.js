import { el, render, on, qs } from '../core/dom.js';
import { t, getLocale, setLocale, availableLocales, isRtl } from '../core/i18n.js';
import { icon, logo } from '../core/icons.js';
import { getUser, isAtLeast, logout, subscribe } from '../core/store.js';
import { navigate, href, onRouteChange, currentLocation } from '../core/router.js';
import { getTheme, setTheme, effectiveTheme, toast } from '../core/ui.js';
import { initials } from '../core/format.js';
import api from '../core/api.js';

function navigationModel() {
  return [
    {
      section: t('nav.sections.learn'),
      items: [
        { path: '/', label: t('nav.dashboard'), iconName: 'dashboard' },
        { path: '/exercises', label: t('nav.exercises'), iconName: 'code' },
        { path: '/submissions', label: t('nav.mySubmissions'), iconName: 'list' },
        { path: '/progress', label: t('nav.progress'), iconName: 'activity' },
        { path: '/leaderboard', label: t('nav.leaderboard'), iconName: 'trophy' },
      ],
    },
    {
      section: t('nav.sections.teach'),
      minRole: 'ta',
      items: [
        { path: '/manage', label: t('nav.manage'), iconName: 'layers', minRole: 'ta' },
        { path: '/review', label: t('nav.review'), iconName: 'message', minRole: 'ta' },
        { path: '/reports', label: t('nav.reports'), iconName: 'chart', minRole: 'ta' },
        { path: '/gradebook', label: t('nav.gradebook'), iconName: 'award', minRole: 'ta' },
      ],
    },
    {
      section: t('nav.sections.admin'),
      minRole: 'admin',
      items: [
        { path: '/admin/users', label: t('nav.users'), iconName: 'users', minRole: 'admin' },
        { path: '/admin/judge', label: t('nav.judgeFleet'), iconName: 'zap', minRole: 'admin' },
        { path: '/admin/settings', label: t('nav.settings'), iconName: 'settings', minRole: 'admin' },
        { path: '/admin/audit', label: t('nav.auditLog'), iconName: 'shield', minRole: 'admin' },
      ],
    },
  ];
}

let elements = null;

export function mountShell(root) {
  const outlet = el('main#main.main', { tabindex: '-1' });

  const sidebarNav = el('nav.sidebar__nav', { 'aria-label': t('nav.dashboard') });
  const sidebarFooter = el('div.sidebar__footer');

  const sidebar = el('aside#sidebar.sidebar', {}, [
    el('a.sidebar__brand', { href: href('/') }, [
      logo(32),
      el('div', {}, [
        el('div.sidebar__name', { text: t('app.name') }),
        el('div.sidebar__tagline', { text: t('app.tagline') }),
      ]),
    ]),
    sidebarNav,
    sidebarFooter,
  ]);

  const topbarTitle = el('div.topbar__title.truncate');
  const topbarActions = el('div.topbar__actions');

  const topbar = el('header.topbar', {}, [
    el('button.btn.btn--ghost.btn--icon.topbar__toggle', {
      type: 'button',
      'aria-label': t('nav.dashboard'),
      'aria-expanded': 'false',
      onclick: () => toggleDrawer(),
    }, icon('menu', 20)),
    topbarTitle,
    topbarActions,
  ]);

  const app = el('div.app', {}, [sidebar, topbar, outlet]);
  render(root, el('a.skip-link', { href: '#main' }, t('app.skipToContent')), app);

  elements = { app, sidebar, sidebarNav, sidebarFooter, topbar, topbarTitle, topbarActions, outlet, root };

  renderSidebar();
  renderTopbarActions();

  subscribe(() => {
    renderSidebar();
    renderTopbarActions();
  });
  onRouteChange((route) => {
    highlightActiveLink();
    topbarTitle.textContent = route?.title ? t(route.title) : '';
    document.title = route?.title ? `${t(route.title)} · ${t('app.name')}` : t('app.name');
    closeDrawer();
  });

  const media = window.matchMedia('(min-width: 901px)');
  media.addEventListener('change', (event) => {
    if (event.matches) closeDrawer();
  });

  return outlet;
}

export function setShellVisible(visible) {
  if (!elements) return;
  elements.app.classList.toggle('app--bare', !visible);
  elements.sidebar.classList.toggle('hidden', !visible);
  elements.topbar.classList.toggle('hidden', !visible);
}

export function getOutlet() {
  return elements?.outlet;
}

function renderSidebar() {
  if (!elements) return;
  const user = getUser();

  const groups = navigationModel()
    .filter((group) => !group.minRole || isAtLeast(group.minRole))
    .map((group) => [
      group.section ? el('div.sidebar__section', { text: group.section }) : null,
      ...group.items
        .filter((item) => !item.minRole || isAtLeast(item.minRole))
        .map((item) => el('a.nav-link', {
          href: href(item.path),
          dataset: { path: item.path },
        }, [
          el('span.nav-link__icon', {}, icon(item.iconName, 18)),
          el('span.truncate', { text: item.label }),
        ])),
    ]);

  render(elements.sidebarNav, groups);
  highlightActiveLink();

  render(elements.sidebarFooter, user
    ? el('button.user-card', {
      type: 'button',
      onclick: () => navigate('/profile'),
      'aria-label': t('nav.profile'),
    }, [
      el('div.avatar', {
        style: { '--avatar-hue': String(user.avatarSeed ?? 232) },
        text: initials(user.name),
        'aria-hidden': 'true',
      }),
      el('div.grow', {}, [
        el('div.user-card__name.truncate', { text: user.name }),
        el('div.user-card__role', { text: t(`roles.${user.role}`) }),
      ]),
      icon('chevronRight', 15),
    ])
    : el('a.btn.btn--primary.btn--block', { href: href('/login') }, t('auth.signIn')));
}

function renderTopbarActions() {
  if (!elements) return;
  const user = getUser();

  render(elements.topbarActions, [
    languageToggle(),
    themeToggle(),
    user
      ? el('button.btn.btn--ghost.btn--icon', {
        type: 'button',
        'aria-label': t('nav.logout'),
        'data-tooltip': t('nav.logout'),
        onclick: async () => {
          await logout();
          toast.info(t('auth.loggedOut'));
          navigate('/login');
        },
      }, icon('logout', 18))
      : null,
  ]);
}

function languageToggle() {
  const locales = availableLocales();
  const current = getLocale();
  const next = locales[(locales.findIndex((entry) => entry.code === current) + 1) % locales.length];

  return el('button.btn.btn--ghost.btn--sm', {
    type: 'button',
    'aria-label': `${t('profile.language')}: ${next.name}`,
    'data-tooltip': next.name,
    onclick: () => {
      if (getUser()) api.auth.updateProfile({ locale: next.code }).catch(() => {});
      setLocale(next.code);
    },
  }, [icon('globe', 16), el('span', { text: current.toUpperCase() })]);
}

function themeToggle() {
  const modes = ['light', 'dark', 'system'];
  const current = getTheme();
  const next = modes[(modes.indexOf(current) + 1) % modes.length];
  const iconName = effectiveTheme() === 'dark' ? 'moon' : 'sun';

  return el('button.btn.btn--ghost.btn--icon', {
    type: 'button',
    'aria-label': `${t('profile.theme')}: ${t(`profile.theme${next[0].toUpperCase()}${next.slice(1)}`)}`,
    'data-tooltip': t(`profile.theme${next[0].toUpperCase()}${next.slice(1)}`),
    onclick: () => {
      setTheme(next);
      renderTopbarActions();
    },
  }, icon(iconName, 18));
}

function highlightActiveLink() {
  if (!elements) return;
  const { path } = currentLocation();
  for (const link of elements.sidebarNav.querySelectorAll('.nav-link')) {
    const target = link.dataset.path;
    const active = target === '/'
      ? path === '/'
      : path === target || path.startsWith(`${target}/`);
    link.classList.toggle('is-active', active);
    if (active) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  }
}

let backdrop = null;
let releaseDrawerKeys = null;

function toggleDrawer() {
  if (!elements) return;
  if (elements.sidebar.classList.contains('is-open')) closeDrawer();
  else openDrawer();
}

function openDrawer() {
  if (!elements) return;
  elements.sidebar.classList.add('is-open');
  qs('.topbar__toggle')?.setAttribute('aria-expanded', 'true');
  backdrop = el('div.sidebar-backdrop', { onclick: closeDrawer });
  document.body.appendChild(backdrop);
  releaseDrawerKeys = on(document, 'keydown', (event) => {
    if (event.key === 'Escape') closeDrawer();
  });
}

function closeDrawer() {
  if (!elements) return;
  elements.sidebar.classList.remove('is-open');
  qs('.topbar__toggle')?.setAttribute('aria-expanded', 'false');
  backdrop?.remove();
  backdrop = null;
  releaseDrawerKeys?.();
  releaseDrawerKeys = null;
}

export function pageHeader({ title, subtitle, actions, back }) {
  return el('div.page-header', {}, [
    el('div', {}, [
      back
        ? el('a.btn.btn--ghost.btn--sm', {
          href: href(back.path),
          style: { marginBottom: 'var(--space-2)', marginInlineStart: 'calc(var(--space-3) * -1)' },
        }, [icon(isRtl() ? 'arrowRight' : 'arrowLeft', 15), back.label])
        : null,
      el('h1.page-header__title', { text: title }),
      subtitle ? el('p.page-header__subtitle', { text: subtitle }) : null,
    ]),
    actions && actions.length ? el('div.page-header__actions', {}, actions) : null,
  ]);
}
