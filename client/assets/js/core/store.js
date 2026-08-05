import api, { setAccessToken } from './api.js';
import { setLocale, getLocale, hasExplicitLocale } from './i18n.js';

const listeners = new Set();

const state = {
  user: null,
  ready: false,
  meta: null,
  catalogue: null,
};

function emit() {
  for (const listener of listeners) listener(state);
}

export function subscribe(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function getState() {
  return state;
}

export function getUser() {
  return state.user;
}

export function isAuthenticated() {
  return Boolean(state.user);
}

export function hasRole(...roles) {
  return Boolean(state.user && roles.flat().includes(state.user.role));
}

const RANK = { student: 0, ta: 1, instructor: 2, admin: 3 };

export function isAtLeast(role) {
  if (!state.user) return false;
  return (RANK[state.user.role] ?? -1) >= (RANK[role] ?? 99);
}

export function isStaff() {
  return isAtLeast('ta');
}

export function setUser(user) {
  state.user = user || null;
  if (user?.locale && user.locale !== getLocale() && !hasExplicitLocale()) {
    setLocale(user.locale, { explicit: false });
  }
  emit();
}

export async function bootstrap() {
  try {
    const { refreshSession } = await import('./api.js');
    const session = await refreshSession();

    if (session && session.user) {
      setUser(session.user);
    } else {
      setUser(null);
    }
  } catch {
    setUser(null);
  } finally {
    state.ready = true;
    emit();
  }

  api.meta.info().then((meta) => {
    state.meta = meta;
    emit();
  }).catch(() => {});
}

export async function login(credentials) {
  const session = await api.auth.login(credentials);
  setAccessToken(session.accessToken);
  setUser(session.user);
  return session;
}

export async function register(payload) {
  const session = await api.auth.register(payload);
  setAccessToken(session.accessToken);
  setUser(session.user);
  return session;
}

export async function logout() {
  try {
    await api.auth.logout();
  } catch {
  }
  setAccessToken(null);
  setUser(null);
}

export async function getCatalogue() {
  if (state.catalogue) return state.catalogue;
  const response = await api.meta.catalogue();
  state.catalogue = response.catalogue;
  return state.catalogue;
}
