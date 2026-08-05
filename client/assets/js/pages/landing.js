import { el, render } from '../core/dom.js';
import { t } from '../core/i18n.js';
import { icon, logo } from '../core/icons.js';
import api from '../core/api.js';
import { href } from '../core/router.js';
import { number } from '../core/format.js';
import { getState } from '../core/store.js';

export async function renderLanding(outlet) {
  render(outlet, page({ meta: getState().meta, stats: null }));

  try {
    const [meta, stats] = await Promise.all([
      getState().meta ? Promise.resolve(getState().meta) : api.meta.info(),
      api.get('/reports/public-stats', { auth: false }).catch(() => null),
    ]);
    render(outlet, page({ meta, stats }));
  } catch {
  }
}

function page({ meta, stats }) {
  const checkCount = meta?.assertionKinds?.length || 0;
  const siteName = meta?.settings?.branding?.siteName || t('app.name');

  return el('div.landing', {}, [
    header(siteName),
    hero({ stats, checkCount }),
    checkRibbon(meta, checkCount),
    howItWorks(),
    features(),
    trust(),
    callToAction(),
    footer({ siteName, meta }),
  ]);
}

function header(siteName) {
  return el('header.landing__bar', {}, el('div.landing__bar-inner', {}, [
    el('a.landing__brand', { href: href('/') }, [logo(34), el('span', { text: siteName })]),
    el('nav.landing__bar-actions', {}, [
      el('a.btn.btn--ghost', { href: href('/login') }, t('landing.signIn')),
      el('a.btn.btn--primary', { href: href('/register') }, t('landing.getStarted')),
    ]),
  ]));
}

function hero({ stats, checkCount }) {
  return el('section.landing__hero', {}, [
    el('div.landing__hero-glow', { 'aria-hidden': 'true' }),
    el('div.landing__inner', {}, [
      el('p.landing__badge', {}, [icon('zap', 14), t('landing.heroBadge')]),
      headline(t('landing.heroTitle')),
      el('p.landing__lead', { text: t('landing.heroBody') }),

      el('div.landing__actions', {}, [
        el('a.btn.btn--primary.btn--lg', { href: href('/register') }, [
          t('landing.getStarted'), icon('arrowRight', 16),
        ]),
        el('a.btn.btn--ghost.btn--lg', { href: href('/login') }, t('landing.signIn')),
      ]),

      productShot(),
      statStrip({ stats, checkCount }),
    ]),
  ]);
}

function productShot() {
  if (!window.matchMedia?.('(min-width: 720px)').matches) return null;

  return el('figure.landing__shot', {}, [
    el('div.landing__shot-chrome', { 'aria-hidden': 'true' }, [
      el('span.landing__shot-dot'),
      el('span.landing__shot-dot'),
      el('span.landing__shot-dot'),
    ]),
    el('img.landing__shot-image', {
      src: '/assets/img/preview-workspace.png',
      alt: t('landing.shotAlt'),
      loading: 'lazy',
      decoding: 'async',
      width: '1440',
      height: '900',
      onerror: (event) => event.currentTarget.closest('.landing__shot')?.remove(),
    }),
  ]);
}

function statStrip({ stats, checkCount }) {
  const tiles = [
    { value: stats?.exercises, label: t('landing.statExercises') },
    { value: checkCount || null, label: t('landing.statChecks') },
    { value: stats?.submissions, label: t('landing.statSubmissions') },
    { value: stats?.students, label: t('landing.statStudents') },
  ];

  return el('div.landing__stats', {}, tiles.map((tile) => el('div.landing__stat', {}, [
    el('div.landing__stat-value', { text: tile.value === null || tile.value === undefined ? '—' : number(tile.value) }),
    el('div.landing__stat-label', { text: tile.label }),
  ])));
}

function howItWorks() {
  const steps = [
    { iconName: 'send', title: t('landing.step1Title'), body: t('landing.step1Body') },
    { iconName: 'search', title: t('landing.step2Title'), body: t('landing.step2Body') },
    { iconName: 'monitor', title: t('landing.step3Title'), body: t('landing.step3Body') },
    { iconName: 'award', title: t('landing.step4Title'), body: t('landing.step4Body') },
  ];

  return el('section.landing__section', {}, el('div.landing__inner', {}, [
    sectionHeading(t('landing.howTitle'), t('landing.howSubtitle')),
    el('ol.landing__steps', {}, steps.map((step, index) => el('li.landing__step', {}, [
      el('div.landing__step-mark', {}, [
        el('span.landing__step-number', { text: String(index + 1) }),
        icon(step.iconName, 18),
      ]),
      el('div', {}, [
        el('h3.landing__step-title', { text: step.title }),
        el('p.landing__step-body', { text: step.body }),
      ]),
    ]))),
  ]));
}

function features() {
  const cards = [
    { iconName: 'layers', title: t('landing.f1Title'), body: t('landing.f1Body') },
    { iconName: 'play', title: t('landing.f2Title'), body: t('landing.f2Body') },
    { iconName: 'key', title: t('landing.f3Title'), body: t('landing.f3Body') },
    { iconName: 'chart', title: t('landing.f4Title'), body: t('landing.f4Body') },
    { iconName: 'globe', title: t('landing.f5Title'), body: t('landing.f5Body') },
    { iconName: 'shield', title: t('landing.f6Title'), body: t('landing.f6Body') },
  ];

  return el('section.landing__section.landing__section--tinted', {}, el('div.landing__inner', {}, [
    sectionHeading(t('landing.featuresTitle')),
    el('div.landing__features', {}, cards.map((card) => el('article.landing__feature', {}, [
      el('div.landing__feature-icon', {}, icon(card.iconName, 20)),
      el('h3.landing__feature-title', { text: card.title }),
      el('p.landing__feature-body', { text: card.body }),
    ]))),
  ]));
}

function checkRibbon(meta, checkCount) {
  const kinds = meta?.assertionKinds || [];
  if (kinds.length < 12) return null;
  const byGroup = new Map();
  for (const entry of kinds) {
    if (!byGroup.has(entry.group)) byGroup.set(entry.group, []);
    byGroup.get(entry.group).push(entry);
  }
  const picked = [];
  for (let index = 0; picked.length < 28; index += 1) {
    let added = false;
    for (const list of byGroup.values()) {
      if (!list[index]) continue;
      picked.push(list[index]);
      added = true;
      if (picked.length >= 28) break;
    }
    if (!added) break;
  }

  const chips = picked.map((entry) => el('span.landing__chip', {}, [
    el('span.landing__chip-dot', { 'data-group': entry.group }),
    el('span.landing__chip-label', { text: label(entry.label) }),
    el('code.landing__chip-kind', { text: entry.kind }),
  ]));

  return el('section.landing__section.landing__section--ribbon', {}, [
    el('div.landing__inner', {}, sectionHeading(
      t('landing.checksTitle'),
      t('landing.checksSubtitle', { n: number(checkCount) }),
    )),
    el('div.landing__ribbon', {}, [
      el('div.landing__ribbon-track', {}, chips),
      el('div.landing__ribbon-track', { 'aria-hidden': 'true' }, chips.map((chip) => chip.cloneNode(true))),
    ]),
  ]);
}

function label(value) {
  if (!value) return '';
  if (typeof value === 'string') return value;
  return value[document.documentElement.lang] || value.en || '';
}

function trust() {
  const cards = [
    { iconName: 'shield', title: t('landing.t1Title'), body: t('landing.t1Body') },
    { iconName: 'search', title: t('landing.t2Title'), body: t('landing.t2Body') },
    { iconName: 'key', title: t('landing.t3Title'), body: t('landing.t3Body') },
  ];

  return el('section.landing__section', {}, el('div.landing__inner', {}, [
    sectionHeading(t('landing.trustTitle')),
    el('div.landing__trust', {}, cards.map((card) => el('article.landing__promise', {}, [
      el('div.landing__promise-icon', {}, icon(card.iconName, 22)),
      el('h3.landing__promise-title', { text: card.title }),
      el('p.landing__promise-body', { text: card.body }),
    ]))),
  ]));
}

function headline(text) {
  const separator = text.includes('،') ? '،' : ',';
  const at = text.indexOf(separator);
  if (at === -1) return el('h1.landing__title', { text });

  return el('h1.landing__title', {}, [
    text.slice(0, at + 1),
    ' ',
    el('span.landing__title-accent', { text: text.slice(at + 1).trim() }),
  ]);
}

function callToAction() {
  return el('section.landing__section', {}, el('div.landing__inner', {}, [
    el('div.landing__cta', {}, [
      el('div.landing__cta-glow', { 'aria-hidden': 'true' }),
      el('h2.landing__cta-title', { text: t('landing.ctaTitle') }),
      el('p.landing__cta-body', { text: t('landing.ctaBody') }),
      el('div.landing__actions', {}, [
        el('a.btn.btn--primary.btn--lg', { href: href('/register') }, [
          t('landing.getStarted'), icon('arrowRight', 16),
        ]),
        el('a.btn.btn--ghost.btn--lg', { href: href('/login') }, t('landing.signIn')),
      ]),
      el('p.landing__cta-note', { text: t('landing.ctaNote') }),
    ]),
  ]));
}

function footer({ siteName, meta }) {
  const note = meta?.settings?.branding?.footerNote;
  const support = meta?.settings?.branding?.supportEmail;

  return el('footer.landing__footer', {}, el('div.landing__inner.landing__footer-inner', {}, [
    el('div.landing__footer-brand', {}, [logo(24), el('span', { text: siteName })]),
    el('p.landing__footer-note', { text: note || t('landing.footerNote') }),
    support ? el('a.landing__footer-link', { href: `mailto:${support}`, text: support }) : null,
    meta?.version ? el('span.landing__footer-version', { text: `v${meta.version}` }) : null,
  ]));
}

function sectionHeading(title, subtitle) {
  return el('div.landing__heading', {}, [
    el('h2.landing__heading-title', { text: title }),
    subtitle ? el('p.landing__heading-subtitle', { text: subtitle }) : null,
  ]);
}
