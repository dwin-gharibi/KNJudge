import { el, render } from '../core/dom.js';
import { t } from '../core/i18n.js';
import { icon } from '../core/icons.js';
import { href } from '../core/router.js';

export function renderError(outlet, error) {
  if (!outlet) return;
  render(outlet, el('div.container.container--narrow', {}, el('div.empty', {
    style: { paddingBlock: 'var(--space-16)' },
  }, [
    el('div.empty__icon', {}, icon('alertTriangle', 56)),
    el('h1.empty__title', { text: error?.friendlyMessage || t('app.somethingWentWrong') }),
    el('p.small', { text: t('app.tryAgainLater') }),
    error?.requestId ? el('p.xs.dim.mono', { text: error.requestId }) : null,
    el('div.row', { style: { justifyContent: 'center' } }, [
      el('button.btn.btn--secondary', {
        type: 'button',
        onclick: () => window.location.reload(),
      }, t('app.retry')),
      el('a.btn.btn--primary', { href: href('/') }, t('app.goHome')),
    ]),
  ])));
}
