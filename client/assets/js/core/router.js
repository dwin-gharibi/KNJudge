import { getState, subscribe, isAtLeast } from './store.js';

const routes = [];
let notFoundHandler = null;
let currentRoute = null;
let outlet = null;
let disposeCurrent = null;
let runToken = 0;
let hasRenderedOnce = false;
let lastAnnounced = null;
const changeListeners = new Set();

function compile(path) {
  const keys = [];
  const pattern = path
    .replace(/\/$/, '')
    .replace(/[.+?^${}()|[\]\\]/g, '\\$&')
    .replace(/:(\w+)/g, (match, key) => {
      keys.push(key);
      return '([^/]+)';
    })
    .replace(/\*/g, '.*');
  return { pattern: new RegExp(`^${pattern || '/'}/?$`), keys };
}

export function route(path, route_) {
  const { pattern, keys } = compile(path);
  routes.push({ pattern, keys, route: { path, ...route_ } });
}

export function notFound(handler) {
  notFoundHandler = handler;
}

export function onRouteChange(listener) {
  changeListeners.add(listener);
  return () => changeListeners.delete(listener);
}

export function currentLocation() {
  const raw = window.location.hash.slice(1) || '/';
  const [path, search = ''] = raw.split('?');
  return {
    path: path.replace(/\/+$/, '') || '/',
    queryParams: Object.fromEntries(new URLSearchParams(search)),
  };
}

export function getCurrentRoute() {
  return currentRoute;
}

export function navigate(path, { replace = false } = {}) {
  const target = path.startsWith('#') ? path : `#${path}`;
  if (window.location.hash === target) {
    resolve();
    return;
  }
  if (replace) {
    const url = `${window.location.pathname}${window.location.search}${target}`;
    window.history.replaceState(null, '', url);
    resolve();
  } else {
    window.location.hash = target;
  }
}

export function href(path) {
  return `#${path}`;
}

async function resolve() {
  const state = getState();
  if (!state.ready) return;

  const { path, queryParams } = currentLocation();
  const match = routes
    .map((entry) => ({ entry, result: entry.pattern.exec(path) }))
    .find(({ result }) => result !== null);

  if (!match) {
    await runRoute({ path, render: notFoundHandler, title: 'Not found' }, {}, queryParams);
    return;
  }

  const { entry, result } = match;
  const params = Object.fromEntries(entry.keys.map((key, index) => [
    key,
    decodeURIComponent(result[index + 1]),
  ]));

  const definition = entry.route;

  if (definition.guestOnly && state.user) {
    navigate('/', { replace: true });
    return;
  }
  if (definition.requiresAuth && !state.user) {
    const target = encodeURIComponent(path + (Object.keys(queryParams).length
      ? `?${new URLSearchParams(queryParams)}`
      : ''));
    navigate(`/login?next=${target}`, { replace: true });
    return;
  }
  if (definition.minRole && !isAtLeast(definition.minRole)) {
    navigate('/forbidden', { replace: true });
    return;
  }

  await runRoute(definition, params, queryParams);
}

async function runRoute(definition, params, queryParams) {
  const token = ++runToken;

  if (typeof disposeCurrent === 'function') {
    try {
      disposeCurrent();
    } catch (error) {
      console.error('[router] cleanup failed', error);
    }
    disposeCurrent = null;
  }

  currentRoute = { ...definition, params, queryParams };
  for (const listener of changeListeners) listener(currentRoute);

  if (!definition.render) return;

  const view = document.createElement('div');
  view.className = 'route-view';
  outlet.replaceChildren(view);

  try {
    const cleanup = await definition.render({ params, queryParams, outlet: view, route: currentRoute });
    if (typeof cleanup === 'function') {
      if (token === runToken) {
        disposeCurrent = cleanup;
      } else {
        try {
          cleanup();
        } catch (cleanupError) {
          console.error('[router] stale cleanup failed', cleanupError);
        }
      }
    }
  } catch (error) {
    console.error('[router] render failed', error);
    const { renderError } = await import('../pages/error.js');
    renderError(view, error);
  }

  if (token !== runToken) return;

  window.scrollTo({ top: 0, behavior: 'instant' });

  const key = `${currentRoute?.path || ''}|${JSON.stringify(params || {})}`;
  if (hasRenderedOnce && key !== lastAnnounced) {
    const heading = outlet?.querySelector('h1, [data-autofocus]');
    if (heading) {
      heading.setAttribute('tabindex', '-1');
      heading.classList.add('is-route-focus');
      heading.addEventListener('blur', () => heading.classList.remove('is-route-focus'), { once: true });
      heading.focus({ preventScroll: true });
    }
  }
  lastAnnounced = key;
  hasRenderedOnce = true;
}

export function start(container) {
  outlet = container;
  window.addEventListener('hashchange', resolve);
  let lastUserId = null;
  let lastReady = false;
  subscribe((state) => {
    const userId = state.user?.id ?? null;
    if (state.ready !== lastReady || userId !== lastUserId) {
      lastReady = state.ready;
      lastUserId = userId;
      resolve();
    }
  });
  resolve();
}

export { resolve as refresh };
