import { route, notFound, start, navigate } from './core/router.js';
import { bootstrap, isStaff, isAuthenticated } from './core/store.js';
import { applyToDocument, onLocaleChange, t } from './core/i18n.js';
import { applyTheme, toast, installRipples } from './core/ui.js';
import { mountShell, setShellVisible } from './components/shell.js';
import { qs } from './core/dom.js';

route('/', {
  title: 'nav.dashboard',
  render: async ({ outlet }) => {
    if (!isAuthenticated()) {
      document.title = t('app.name');
      setShellVisible(false);
      const { renderLanding } = await import('./pages/landing.js');
      return renderLanding(outlet);
    }
    setShellVisible(true);
    const { renderHome } = await import('./pages/dashboard.js');
    return renderHome(outlet);
  },
});

route('/login', {
  title: 'auth.signIn',
  guestOnly: true,
  bare: true,
  render: async ({ outlet }) => {
    const { renderLogin } = await import('./pages/auth.js');
    return renderLogin(outlet);
  },
});

route('/register', {
  title: 'auth.signUp',
  guestOnly: true,
  bare: true,
  render: async ({ outlet }) => {
    const { renderRegister } = await import('./pages/auth.js');
    return renderRegister(outlet);
  },
});

route('/exercises', {
  title: 'exercises.title',
  requiresAuth: true,
  render: async ({ outlet }) => {
    const { renderExercises } = await import('./pages/exercises.js');
    return renderExercises(outlet);
  },
});

route('/exercises/:id', {
  title: 'exercises.viewDetails',
  requiresAuth: true,
  render: async ({ outlet, params }) => {
    const { renderExerciseDetail } = await import('./pages/exercises.js');
    return renderExerciseDetail(outlet, { params });
  },
});

route('/solve/:id', {
  title: 'exercises.solve',
  requiresAuth: true,
  render: async ({ outlet, params }) => {
    const { renderSolve } = await import('./pages/solve.js');
    return renderSolve(outlet, { params });
  },
});

route('/submissions', {
  title: 'submissions.title',
  requiresAuth: true,
  render: async ({ outlet }) => {
    const { renderMySubmissions } = await import('./pages/submissions.js');
    return renderMySubmissions(outlet);
  },
});

route('/submissions/:id', {
  title: 'submissions.title',
  requiresAuth: true,
  render: async ({ outlet, params }) => {
    const { renderSubmissionDetail } = await import('./pages/submissions.js');
    return renderSubmissionDetail(outlet, { params });
  },
});

route('/progress', {
  title: 'nav.progress',
  requiresAuth: true,
  render: async ({ outlet }) => {
    const { renderProgress } = await import('./pages/reports.js');
    return renderProgress(outlet);
  },
});

route('/leaderboard', {
  title: 'leaderboard.title',
  requiresAuth: true,
  render: async ({ outlet }) => {
    const { renderLeaderboard } = await import('./pages/misc.js');
    return renderLeaderboard(outlet);
  },
});

route('/manage', {
  title: 'manage.title',
  requiresAuth: true,
  minRole: 'ta',
  render: async ({ outlet }) => {
    const { renderManage } = await import('./pages/manage.js');
    return renderManage(outlet);
  },
});

route('/manage/:id', {
  title: 'manage.title',
  requiresAuth: true,
  minRole: 'ta',
  render: async ({ outlet, params }) => {
    const { renderExerciseEditor } = await import('./pages/manage.js');
    return renderExerciseEditor(outlet, { params });
  },
});

route('/review', {
  title: 'review.title',
  requiresAuth: true,
  minRole: 'ta',
  render: async ({ outlet }) => {
    const { renderReview } = await import('./pages/misc.js');
    return renderReview(outlet);
  },
});

route('/reports', {
  title: 'reports.title',
  requiresAuth: true,
  minRole: 'ta',
  render: async ({ outlet }) => {
    const { renderReports } = await import('./pages/reports.js');
    return renderReports(outlet);
  },
});

route('/gradebook', {
  title: 'gradebook.title',
  requiresAuth: true,
  minRole: 'ta',
  render: async ({ outlet }) => {
    const { renderGradebook } = await import('./pages/gradebook.js');
    return renderGradebook(outlet);
  },
});

route('/admin/settings', {
  title: 'settings.title',
  requiresAuth: true,
  minRole: 'admin',
  render: async ({ outlet }) => {
    const { renderSettings } = await import('./pages/settings.js');
    return renderSettings(outlet);
  },
});

route('/admin/judge', {
  title: 'nav.judgeFleet',
  requiresAuth: true,
  minRole: 'admin',
  render: async ({ outlet }) => {
    const { renderJudgeOps } = await import('./pages/judge-ops.js');
    return renderJudgeOps(outlet);
  },
});

route('/admin/users', {
  title: 'admin.title',
  requiresAuth: true,
  minRole: 'admin',
  render: async ({ outlet }) => {
    const { renderAdminUsers } = await import('./pages/misc.js');
    return renderAdminUsers(outlet);
  },
});

route('/admin/audit', {
  title: 'admin.auditLog',
  requiresAuth: true,
  minRole: 'admin',
  render: async ({ outlet }) => {
    const { renderAuditLog } = await import('./pages/misc.js');
    return renderAuditLog(outlet);
  },
});

route('/profile', {
  title: 'nav.profile',
  requiresAuth: true,
  render: async ({ outlet }) => {
    const { renderProfile } = await import('./pages/misc.js');
    return renderProfile(outlet);
  },
});

route('/forbidden', {
  title: 'errors.forbidden',
  render: async ({ outlet }) => {
    const { renderForbidden } = await import('./pages/misc.js');
    return renderForbidden(outlet);
  },
});

notFound(async ({ outlet }) => {
  const { renderNotFound } = await import('./pages/misc.js');
  return renderNotFound(outlet);
});

async function main() {
  applyToDocument();
  applyTheme();
  installRipples();

  window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', applyTheme);

  const root = qs('#root');
  const outlet = mountShell(root);

  onLocaleChange(() => {
    window.location.reload();
  });

  const { onRouteChange } = await import('./core/router.js');
  onRouteChange((current) => setShellVisible(!current?.bare));

  await bootstrap();
  start(outlet);

  window.addEventListener('unhandledrejection', (event) => {
    const reason = event.reason;
    if (reason?.name === 'ApiError' && reason.status === 401) return;
    console.error('[app] unhandled rejection', reason);
    toast.error(reason?.friendlyMessage || t('app.somethingWentWrong'));
  });

  document.body.dataset.appReady = 'true';
}

main().catch((error) => {
  console.error('[app] failed to start', error);
  const root = qs('#root');
  if (root) {
    root.textContent = '';
    const message = document.createElement('div');
    message.style.cssText = 'padding:3rem;text-align:center;font-family:system-ui';
    message.textContent = 'KNJudge failed to start. Check the console for details.';
    root.appendChild(message);
  }
});

export { navigate, isStaff };
