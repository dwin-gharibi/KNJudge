import { el, render, trapFocus, announce, on } from './dom.js';
import { t } from './i18n.js';
import { icon } from './icons.js';

const THEME_KEY = 'knjudge.theme';
const themeListeners = new Set();

export function getTheme() {
  try {
    return localStorage.getItem(THEME_KEY) || 'system';
  } catch {
    return 'system';
  }
}

export function setTheme(theme) {
  try {
    if (theme === 'system') localStorage.removeItem(THEME_KEY);
    else localStorage.setItem(THEME_KEY, theme);
  } catch {
  }
  applyTheme();
  for (const listener of themeListeners) listener(theme);
}

export function onThemeChange(listener) {
  themeListeners.add(listener);
  return () => themeListeners.delete(listener);
}

export function applyTheme() {
  const preference = getTheme();
  const root = document.documentElement;
  if (preference === 'system') {
    root.removeAttribute('data-theme');
  } else {
    root.setAttribute('data-theme', preference);
  }
  const effective = preference === 'system'
    ? (window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light')
    : preference;
  root.style.colorScheme = effective;
  return effective;
}

export function effectiveTheme() {
  const preference = getTheme();
  if (preference !== 'system') return preference;
  return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

let toastRegion = null;

function ensureToastRegion() {
  if (toastRegion?.isConnected) return toastRegion;
  toastRegion = el('div.toast-region', { role: 'region', 'aria-label': 'Notifications' });
  document.body.appendChild(toastRegion);
  return toastRegion;
}

export function toast({ title, message, variant = 'info', duration } = {}) {
  const region = ensureToastRegion();
  const timeout = duration ?? (variant === 'error' ? 7000 : 4000);

  const node = el(`div.toast.toast--${variant}`, { role: 'status' }, [
    el('div.toast__body', {}, [
      title ? el('div.toast__title', { text: title }) : null,
      message ? el('div.toast__message', { text: message }) : null,
    ]),
    el('button.toast__close', {
      type: 'button',
      'aria-label': t('app.close'),
      onclick: () => dismiss(),
    }, icon('x', 14)),
  ]);

  let timer;
  const dismiss = () => {
    clearTimeout(timer);
    node.classList.add('is-leaving');
    node.addEventListener('animationend', () => node.remove(), { once: true });
    setTimeout(() => node.remove(), 400);
  };

  region.appendChild(node);
  announce([title, message].filter(Boolean).join('. '), variant === 'error' ? 'assertive' : 'polite');

  if (timeout > 0) timer = setTimeout(dismiss, timeout);
  node.addEventListener('mouseenter', () => clearTimeout(timer));
  node.addEventListener('mouseleave', () => {
    if (timeout > 0) timer = setTimeout(dismiss, 1500);
  });

  return dismiss;
}

toast.success = (message, title) => toast({ variant: 'success', message, title });
toast.error = (message, title) => toast({ variant: 'error', message, title });
toast.warning = (message, title) => toast({ variant: 'warning', message, title });
toast.info = (message, title) => toast({ variant: 'info', message, title });

export function modal({ title, body, footer, wide = false, onClose, closeOnBackdrop = true }) {
  const titleId = `modal-title-${Math.random().toString(36).slice(2, 9)}`;

  const dialog = el(`div.modal${wide ? '.modal--wide' : ''}`, {
    role: 'dialog',
    'aria-modal': 'true',
    'aria-labelledby': titleId,
  }, [
    el('div.modal__header', {}, [
      el('h2.modal__title', { id: titleId, text: title }),
      el('button.btn.btn--ghost.btn--icon.btn--sm', {
        type: 'button',
        'aria-label': t('app.close'),
        onclick: () => close(),
      }, icon('x', 16)),
    ]),
    el('div.modal__body', {}, body),
    footer ? el('div.modal__footer', {}, footer) : null,
  ]);

  const backdrop = el('div.modal-backdrop', {
    onclick: (event) => {
      if (closeOnBackdrop && event.target === backdrop) close();
    },
  }, dialog);

  const releaseFocus = trapFocus(dialog, { onEscape: () => close() });
  const previousOverflow = document.body.style.overflow;
  document.body.style.overflow = 'hidden';
  document.body.appendChild(backdrop);

  let closed = false;
  function close() {
    if (closed) return;
    closed = true;
    releaseFocus();
    document.body.style.overflow = previousOverflow;
    backdrop.remove();
    onClose?.();
  }

  return { close, element: dialog };
}

export function confirm({ title, message, confirmLabel, cancelLabel, danger = false }) {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (value) => {
      if (settled) return;
      settled = true;
      handle.close();
      resolve(value);
    };

    const handle = modal({
      title: title || t('app.confirm'),
      body: el('p', { text: message }),
      footer: [
        el('button.btn.btn--secondary', {
          type: 'button',
          onclick: () => finish(false),
        }, cancelLabel || t('app.cancel')),
        el(`button.btn.${danger ? 'btn--danger' : 'btn--primary'}`, {
          type: 'button',
          autofocus: true,
          onclick: () => finish(true),
        }, confirmLabel || t('app.confirm')),
      ],
      onClose: () => finish(false),
    });
  });
}

export function prompt({
  title, message, value = '', placeholder = '', confirmLabel, cancelLabel, validate,
} = {}) {
  return new Promise((resolve) => {
    const error = el('div.field__error', { hidden: true });
    const input = el('input.input', {
      value,
      placeholder,
      autocomplete: 'off',
      spellcheck: 'false',
      autofocus: true,
      'aria-label': title || t('app.confirm'),
    });

    let settled = false;
    const finish = (result) => {
      if (settled) return;
      settled = true;
      handle.close();
      resolve(result);
    };

    const check = () => {
      const problem = validate ? validate(input.value.trim()) : null;
      if (problem) {
        error.textContent = problem;
        error.hidden = false;
        input.setAttribute('aria-invalid', 'true');
      } else {
        error.hidden = true;
        input.removeAttribute('aria-invalid');
      }
      submit.disabled = Boolean(problem) || !input.value.trim();
      return !problem;
    };

    const submit = el('button.btn.btn--primary', {
      type: 'submit',
    }, confirmLabel || t('app.confirm'));

    const form = el('form.stack', {
      onsubmit: (event) => {
        event.preventDefault();
        if (check() && input.value.trim()) finish(input.value.trim());
      },
    }, [
      message ? el('p.small.muted', { text: message }) : null,
      input,
      error,
    ]);

    on(input, 'input', check);

    const handle = modal({
      title: title || t('app.confirm'),
      body: form,
      footer: [
        el('button.btn.btn--secondary', {
          type: 'button',
          onclick: () => finish(null),
        }, cancelLabel || t('app.cancel')),
        submit,
      ],
      onClose: () => finish(null),
    });

    on(submit, 'click', (event) => {
      event.preventDefault();
      if (check() && input.value.trim()) finish(input.value.trim());
    });

    check();
    requestAnimationFrame(() => {
      input.focus();
      input.select();
    });
  });
}

export function spinner(size = 16) {
  return el('span.btn__spinner', {
    style: { width: `${size}px`, height: `${size}px` },
    'aria-hidden': 'true',
  });
}

export function skeletonCards(count = 6) {
  return el('div.grid.grid--cards', {}, Array.from({ length: count }, () => (
    el('div.card', {}, el('div.card__body', {}, [
      el('div.skeleton.skeleton--title'),
      el('div.skeleton.skeleton--text', { style: { width: '100%' } }),
      el('div.skeleton.skeleton--text', { style: { width: '78%' } }),
      el('div.skeleton.skeleton--text', { style: { width: '45%', marginTop: '12px' } }),
    ]))
  )));
}

export function skeletonRows(count = 5) {
  return el('div.stack', {}, Array.from({ length: count }, () => (
    el('div.skeleton', { style: { height: '46px' } })
  )));
}

export function emptyState({ title, hint, action, iconName = 'inbox' }) {
  return el('div.empty', {}, [
    el('div.empty__icon', {}, icon(iconName, 52)),
    el('div.empty__title', { text: title }),
    hint ? el('p.small', { text: hint }) : null,
    action || null,
  ]);
}

export function errorState(container, error, onRetry) {
  render(container, el('div.empty', {}, [
    el('div.empty__icon', {}, icon('alert-triangle', 52)),
    el('div.empty__title', { text: error?.friendlyMessage || t('app.somethingWentWrong') }),
    el('p.small', { text: t('app.tryAgainLater') }),
    error?.requestId ? el('p.xs.dim.mono', { text: error.requestId }) : null,
    onRetry ? el('button.btn.btn--secondary', { type: 'button', onclick: onRetry }, t('app.retry')) : null,
  ]));
}

export function installRipples() {
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;

  document.addEventListener('pointerdown', (event) => {
    const button = event.target.closest?.('.btn');
    if (!button || button.disabled) return;

    const rect = button.getBoundingClientRect();
    button.style.setProperty('--ripple-x', `${event.clientX - rect.left}px`);
    button.style.setProperty('--ripple-y', `${event.clientY - rect.top}px`);

    button.classList.remove('is-rippling');
    void button.offsetWidth;
    button.classList.add('is-rippling');

    button.addEventListener('animationend', () => {
      button.classList.remove('is-rippling');
    }, { once: true });
  }, { passive: true });
}

const CONFETTI_COLOURS = ['#5b6cff', '#9b5bff', '#27ae60', '#f2c14e', '#ef6461', '#3fb8af'];

export function celebrate({ pieces = 44, duration = 2600 } = {}) {
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;

  const layer = el('div.confetti', { 'aria-hidden': 'true' });

  for (let index = 0; index < pieces; index += 1) {
    layer.appendChild(el('div.confetti__piece', {
      style: {
        insetInlineStart: `${Math.random() * 100}%`,
        background: CONFETTI_COLOURS[index % CONFETTI_COLOURS.length],
        '--fall-duration': `${1.6 + Math.random() * 1.4}s`,
        '--fall-delay': `${Math.random() * 0.5}s`,
        '--spin': `${360 + Math.random() * 720}deg`,
        width: `${6 + Math.random() * 6}px`,
        height: `${10 + Math.random() * 8}px`,
      },
    }));
  }

  document.body.appendChild(layer);
  setTimeout(() => layer.remove(), duration + 600);
}

export function bindAsyncButton(button, action, { busyLabel } = {}) {
  const originalChildren = [...button.childNodes];
  let busy = false;

  return on(button, 'click', async (event) => {
    if (busy || button.disabled) return;
    busy = true;
    button.setAttribute('aria-busy', 'true');
    button.classList.add('is-busy');
    render(button, spinner(14), busyLabel || null);
    try {
      await action(event);
    } catch (error) {
      toast.error(error?.friendlyMessage || String(error?.message || error));
    } finally {
      busy = false;
      button.removeAttribute('aria-busy');
      button.classList.remove('is-busy');
      render(button, ...originalChildren);
    }
  });
}
