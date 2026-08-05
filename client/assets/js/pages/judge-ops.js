import { el, render } from '../core/dom.js';
import { t } from '../core/i18n.js';
import { icon } from '../core/icons.js';
import api from '../core/api.js';
import { href } from '../core/router.js';
import { toast, errorState, skeletonCards, emptyState, bindAsyncButton } from '../core/ui.js';
import { number, relativeTime, duration } from '../core/format.js';
import { pageHeader } from '../components/shell.js';

const REFRESH_MS = 10_000;

export async function renderJudgeOps(outlet) {
  render(outlet, el('div.container', {}, [
    pageHeader({ title: t('judgeOps.title'), subtitle: t('judgeOps.subtitle') }),
    skeletonCards(3),
  ]));

  let timer = null;
  const stop = () => {
    if (timer) clearInterval(timer);
    timer = null;
  };

  const root = el('div');
  let status = null;
  let jobs = [];

  async function load({ quiet = false } = {}) {
    try {
      [status, jobs] = await Promise.all([api.judge.status(), api.judge.jobs({ limit: 100 })]);
      paint();
    } catch (error) {
      stop();
      if (!quiet) errorState(outlet, error, () => renderJudgeOps(outlet));
    }
  }

  function paint() {
    render(root, [
      status.uncoveredJudges?.length ? uncoveredBanner(status.uncoveredJudges) : null,
      fleetTiles(status),
      el('div.grid.grid--2', { style: { marginBlockStart: 'var(--space-4)' } }, [
        workersCard(status),
        dispatchCard(status),
      ]),
      jobsCard(jobs, () => load()),
    ]);
  }

  const refreshButton = el('button.btn.btn--ghost.btn--sm', { type: 'button' }, [icon('refresh', 15), t('app.refresh')]);
  const reapButton = el('button.btn.btn--ghost.btn--sm', { type: 'button' }, [icon('history', 15), t('judgeOps.reapStale')]);

  bindAsyncButton(refreshButton, () => load());
  bindAsyncButton(reapButton, async () => {
    const outcome = await api.judge.reap();
    toast.success(t('judgeOps.reaped', {
      requeued: number(outcome.requeued ?? 0),
      failed: number(outcome.failed ?? 0),
    }));
    await load();
  });

  render(outlet, el('div.container', {}, [
    pageHeader({
      title: t('judgeOps.title'),
      subtitle: t('judgeOps.subtitle'),
      actions: [reapButton, refreshButton],
    }),
    root,
  ]));

  await load();
  timer = setInterval(() => load({ quiet: true }), REFRESH_MS);

  return stop;
}

function uncoveredBanner(judges) {
  return el('div.alert.alert--warning', {}, [
    el('span.alert__icon', {}, icon('alertTriangle', 18)),
    el('div.alert__body', {}, [
      el('div.alert__title', { text: t('judgeOps.uncovered', { judges: judges.join(', ') }) }),
      el('p.xs', { style: { margin: 0 }, text: t('judgeOps.uncoveredHint') }),
    ]),
  ]);
}

function fleetTiles(status) {
  const byStatus = status.queue?.byStatus || {};
  const tiles = [
    { label: t('judgeOps.workersOnline'), value: status.online || 0, iconName: 'zap' },
    { label: t('judgeOps.capacity'), value: status.capacity || 0, iconName: 'layers' },
    { label: t('judgeOps.queued'), value: (byStatus.queued || 0) + (byStatus.claimed || 0), iconName: 'clock' },
    { label: t('judgeOps.running'), value: byStatus.running || 0, iconName: 'play' },
    { label: t('judgeOps.failed'), value: byStatus.failed || 0, iconName: 'x' },
    { label: t('judgeOps.done'), value: byStatus.succeeded || 0, iconName: 'check' },
  ];

  return el('div.stat-grid.stat-grid--compact', {}, tiles.map((tile) => el('div.stat', {}, [
    el('div.stat__label', {}, [icon(tile.iconName, 14), tile.label]),
    el('div.stat__value', { text: number(tile.value) }),
  ])));
}

function workersCard(status) {
  const workers = status.workers || [];

  return el('section.card', {}, [
    el('div.card__header', {}, el('div.card__title', {}, [icon('monitor', 16), t('judgeOps.workers')])),
    el('div.card__body', {}, workers.length === 0
      ? emptyState({
        title: t('judgeOps.noWorkers'),
        hint: t('judgeOps.noWorkersHint'),
        iconName: 'monitor',
      })
      : el('div.table-wrap', {}, el('table.table', {}, [
        el('thead', {}, el('tr', {}, [
          el('th', {}, t('judgeOps.worker')),
          el('th', {}, t('judgeOps.judges')),
          el('th', {}, t('judgeOps.load')),
          el('th', {}, t('judgeOps.completed')),
          el('th', {}, t('judgeOps.lastSeen')),
        ])),
        el('tbody', {}, workers.map((worker) => el('tr', { class: worker.alive ? null : 'row--muted' }, [
          el('td', {}, [
            el('div.row', { style: { gap: 'var(--space-2)', alignItems: 'center' } }, [
              el('span.status-dot', { class: worker.alive ? 'status-dot--online' : 'status-dot--offline', 'aria-hidden': 'true' }),
              el('span.mono.xs', { text: worker.workerId }),
            ]),
            worker.hostname ? el('div.xs.dim', { text: worker.hostname }) : null,
          ]),
          el('td', {}, el('div.row.wrap', { style: { gap: '4px' } },
            (worker.judges || []).map((judge) => el('span.badge', { text: judge })))),
          el('td', { text: `${number(worker.currentJobs || 0)} / ${number(worker.concurrency || 0)}` }),
          el('td', {}, [
            el('span', { text: number(worker.stats?.succeeded || 0) }),
            worker.stats?.failed
              ? el('span.xs', { style: { color: 'var(--danger-text)' }, text: ` +${number(worker.stats.failed)}` })
              : null,
          ]),
          el('td', { text: worker.lastSeenAt ? relativeTime(worker.lastSeenAt) : t('app.never') }),
        ]))),
      ]))),
  ]);
}

function dispatchCard(status) {
  const dispatch = status.dispatch || {};
  const rows = [
    [t('judgeOps.driver'), dispatch.driver || 'mongo'],
    [t('judgeOps.healthy'), dispatch.healthy === false ? t('app.no') : t('app.yes')],
    [t('judgeOps.stream'), dispatch.stream || '—'],
    [t('judgeOps.group'), dispatch.group || '—'],
    [t('judgeOps.pending'), dispatch.pending === undefined ? '—' : number(dispatch.pending)],
  ];

  return el('section.card', {}, [
    el('div.card__header', {}, el('div.card__title', {}, [icon('send', 16), t('judgeOps.dispatch')])),
    el('div.card__body', {}, [
      el('dl.kv', {}, rows.flatMap(([key, value]) => [
        el('dt', { text: key }),
        el('dd.mono.xs', { text: String(value) }),
      ])),
      el('p.xs.dim', {
        style: { marginBlockStart: 'var(--space-3)' },
        text: dispatch.driver === 'redis' ? t('judgeOps.redisHint') : t('judgeOps.mongoHint'),
      }),
    ]),
  ]);
}

function jobsCard(jobs, reload) {
  const STATUS_VARIANT = {
    queued: null, running: 'badge--info', succeeded: 'badge--success',
    failed: 'badge--danger', cancelled: 'badge--warning',
  };

  return el('section.card', { style: { marginBlockStart: 'var(--space-4)' } }, [
    el('div.card__header', {}, el('div.card__title', {}, [icon('list', 16), t('judgeOps.recentJobs')])),
    el('div.card__body', {}, jobs.length === 0
      ? emptyState({ title: t('judgeOps.noJobs'), iconName: 'inbox' })
      : el('div.table-wrap', {}, el('table.table', {}, [
        el('thead', {}, el('tr', {}, [
          el('th', {}, t('judgeOps.judge')),
          el('th', {}, t('admin.status')),
          el('th', {}, t('judgeOps.attempts')),
          el('th', {}, t('judgeOps.durationCol')),
          el('th', {}, t('judgeOps.createdCol')),
          el('th', {}, ''),
        ])),
        el('tbody', {}, jobs.map((job) => el('tr', {}, [
          el('td', {}, [
            el('span.badge', { text: job.judge }),
            job.error
              ? el('div.xs.truncate', { style: { color: 'var(--danger-text)' }, title: job.error, text: job.error })
              : null,
          ]),
          el('td', {}, el('span.badge', { class: STATUS_VARIANT[job.status], text: job.status })),
          el('td', { text: `${job.attempts}/${job.maxAttempts}` }),
          el('td', { text: job.durationMs ? duration(job.durationMs) : '—' }),
          el('td', { text: relativeTime(job.createdAt) }),
          el('td', {}, el('div.row', { style: { gap: 'var(--space-1)' } }, [
            el('a.btn.btn--ghost.btn--sm', { href: href(`/submissions/${job.submission}`) }, t('app.more')),
            job.status === 'failed' ? retryButton(job, reload) : null,
          ])),
        ]))),
      ]))),
  ]);
}

function retryButton(job, reload) {
  const button = el('button.btn.btn--ghost.btn--sm', { type: 'button' }, [icon('refresh', 13), t('app.retry')]);
  bindAsyncButton(button, async () => {
    await api.judge.retry(job.id);
    await reload();
  });
  return button;
}
