import { el, render, qs } from '../core/dom.js';
import { t } from '../core/i18n.js';
import { icon, logo } from '../core/icons.js';
import { login, register } from '../core/store.js';
import { navigate, href, currentLocation } from '../core/router.js';
import { toast, spinner } from '../core/ui.js';
import { setShellVisible } from '../components/shell.js';

function field({ name, label, type = 'text', autocomplete, required = false, hint, placeholder }) {
  const errorId = `${name}-error`;
  const input = el('input.input', {
    id: name,
    name,
    type: type === 'password' ? 'password' : type,
    autocomplete,
    placeholder,
    required,
    'aria-describedby': hint ? `${name}-hint` : undefined,
  });

  const error = el('div.field__error', { id: errorId, hidden: true });

  const wrapper = el('div.field', {}, [
    el('label.field__label', { for: name }, [
      label,
      required ? el('span.required', { text: '*', 'aria-hidden': 'true' }) : null,
    ]),
    type === 'password' ? passwordWrapper(input) : input,
    hint ? el('div.field__hint', { id: `${name}-hint`, text: hint }) : null,
    error,
  ]);

  return {
    element: wrapper,
    input,
    get value() {
      return input.value;
    },
    setError(message) {
      if (message) {
        input.setAttribute('aria-invalid', 'true');
        input.setAttribute('aria-describedby', errorId);
        render(error, icon('alertTriangle', 12), message);
        error.hidden = false;
      } else {
        input.removeAttribute('aria-invalid');
        error.hidden = true;
        render(error);
      }
    },
  };
}

function passwordWrapper(input) {
  const toggle = el('button.btn.btn--ghost.btn--icon.btn--sm', {
    type: 'button',
    'aria-label': t('auth.password'),
    style: {
      position: 'absolute',
      insetInlineEnd: '4px',
      insetBlockStart: '50%',
      transform: 'translateY(-50%)',
    },
    onclick: () => {
      const visible = input.type === 'text';
      input.type = visible ? 'password' : 'text';
      render(toggle, icon(visible ? 'eye' : 'eyeOff', 15));
      input.focus();
    },
  }, icon('eye', 15));

  return el('div', { style: { position: 'relative' } }, [input, toggle]);
}

function heroPanel() {
  const points = t('auth.heroPoints');
  return el('div.auth__aside', {}, [
    el('div.row', { style: { gap: 'var(--space-3)' } }, [
      logo(40),
      el('div', {}, [
        el('div', { class: 'strong', style: { fontSize: 'var(--text-lg)' }, text: t('app.name') }),
        el('div.small.muted', { text: t('app.tagline') }),
      ]),
    ]),
    el('h2.auth__headline', { text: t('auth.heroHeadline') }),
    el('p.auth__lede', { text: t('auth.heroLede') }),
    el('div.auth__points', {}, (Array.isArray(points) ? points : []).map((point) => (
      el('div.auth__point', {}, [
        el('span.auth__point-icon', {}, icon('check', 20)),
        el('span', { text: point }),
      ])
    ))),
  ]);
}

function authLayout(formNode) {
  return el('div.auth', {}, [heroPanel(), el('div.auth__main', {}, formNode)]);
}

export function renderLogin(outlet) {
  setShellVisible(false);
  document.title = `${t('auth.signIn')} · ${t('app.name')}`;

  const email = field({
    name: 'email',
    label: t('auth.email'),
    type: 'email',
    autocomplete: 'username',
    required: true,
    placeholder: 'you@example.com',
  });
  const password = field({
    name: 'password',
    label: t('auth.password'),
    type: 'password',
    autocomplete: 'current-password',
    required: true,
  });

  const submit = el('button.btn.btn--primary.btn--lg.btn--block', { type: 'submit' }, t('auth.signIn'));
  const formError = el('div.alert.alert--danger', { role: 'alert', hidden: true });

  const form = el('form.auth__form', {
    novalidate: true,
    onsubmit: async (event) => {
      event.preventDefault();
      formError.hidden = true;
      email.setError(null);
      password.setError(null);

      let valid = true;
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email.value.trim())) {
        email.setError(t('validation.email'));
        valid = false;
      }
      if (!password.value) {
        password.setError(t('validation.required'));
        valid = false;
      }
      if (!valid) return;

      submit.disabled = true;
      render(submit, spinner(15), t('app.loading'));
      try {
        const session = await login({ email: email.value.trim(), password: password.value });
        toast.success(t('auth.welcomeBack', { name: session.user.name }));
        const next = currentLocation().queryParams.next;
        navigate(next ? decodeURIComponent(next) : '/', { replace: true });
      } catch (error) {
        const fieldErrors = error.fieldErrors || {};
        if (fieldErrors.email) email.setError(fieldErrors.email);
        if (fieldErrors.password) password.setError(fieldErrors.password);
        if (!fieldErrors.email && !fieldErrors.password) {
          render(formError, icon('alertTriangle', 16), error.friendlyMessage);
          formError.hidden = false;
        }
      } finally {
        submit.disabled = false;
        render(submit, t('auth.signIn'));
      }
    },
  }, [
    el('div', {}, [
      el('h1', { text: t('auth.signInTitle') }),
      el('p.muted.small', { text: t('auth.signInSubtitle'), style: { marginTop: 'var(--space-1)' } }),
    ]),
    formError,
    email.element,
    password.element,
    submit,
    el('p.small.center.muted', {}, [
      `${t('auth.noAccount')} `,
      el('a', { href: href('/register') }, t('auth.createOne')),
    ]),
  ]);

  render(outlet, authLayout(form));
  qs('#email', outlet)?.focus();

  return () => setShellVisible(true);
}

export function renderRegister(outlet) {
  setShellVisible(false);
  document.title = `${t('auth.signUp')} · ${t('app.name')}`;

  const name = field({
    name: 'name', label: t('auth.name'), autocomplete: 'name', required: true,
  });
  const email = field({
    name: 'email', label: t('auth.email'), type: 'email', autocomplete: 'username', required: true,
  });
  const studentId = field({
    name: 'studentId', label: t('auth.studentId'), autocomplete: 'off', hint: t('app.optional'),
  });
  const password = field({
    name: 'password',
    label: t('auth.password'),
    type: 'password',
    autocomplete: 'new-password',
    required: true,
    hint: t('validation.passwordWeak'),
  });

  const submit = el('button.btn.btn--primary.btn--lg.btn--block', { type: 'submit' }, t('auth.signUp'));
  const formError = el('div.alert.alert--danger', { role: 'alert', hidden: true });

  const form = el('form.auth__form', {
    novalidate: true,
    onsubmit: async (event) => {
      event.preventDefault();
      formError.hidden = true;
      for (const control of [name, email, studentId, password]) control.setError(null);

      let valid = true;
      if (name.value.trim().length < 2) {
        name.setError(t('validation.minLength', { n: 2 }));
        valid = false;
      }
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email.value.trim())) {
        email.setError(t('validation.email'));
        valid = false;
      }
      if (password.value.length < 8 || !/[a-zA-Z]/.test(password.value) || !/\d/.test(password.value)) {
        password.setError(t('validation.passwordWeak'));
        valid = false;
      }
      if (!valid) return;

      submit.disabled = true;
      render(submit, spinner(15), t('app.loading'));
      try {
        await register({
          name: name.value.trim(),
          email: email.value.trim(),
          password: password.value,
          studentId: studentId.value.trim() || undefined,
        });
        toast.success(t('auth.accountCreated'));
        navigate('/', { replace: true });
      } catch (error) {
        const fieldErrors = error.fieldErrors || {};
        let handled = false;
        for (const [key, control] of Object.entries({ name, email, studentId, password })) {
          if (fieldErrors[key]) {
            control.setError(fieldErrors[key]);
            handled = true;
          }
        }
        if (error.code === 'EMAIL_TAKEN') {
          email.setError(error.message);
          handled = true;
        }
        if (!handled) {
          render(formError, icon('alertTriangle', 16), error.friendlyMessage);
          formError.hidden = false;
        }
      } finally {
        submit.disabled = false;
        render(submit, t('auth.signUp'));
      }
    },
  }, [
    el('div', {}, [
      el('h1', { text: t('auth.signUpTitle') }),
      el('p.muted.small', { text: t('auth.signUpSubtitle'), style: { marginTop: 'var(--space-1)' } }),
    ]),
    formError,
    name.element,
    email.element,
    studentId.element,
    password.element,
    submit,
    el('p.small.center.muted', {}, [
      `${t('auth.haveAccount')} `,
      el('a', { href: href('/login') }, t('auth.signInInstead')),
    ]),
  ]);

  render(outlet, authLayout(form));
  qs('#name', outlet)?.focus();

  return () => setShellVisible(true);
}

export { field };
