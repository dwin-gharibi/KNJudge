import { t } from './i18n.js';

const BASE = '/api';

let accessToken = null;
let refreshPromise = null;
const listeners = new Set();

export class ApiError extends Error {
  constructor(status, payload, requestId) {
    const body = payload?.error || {};
    super(body.message || `Request failed with status ${status}`);
    this.name = 'ApiError';
    this.status = status;
    this.code = body.code || 'UNKNOWN';
    this.details = body.details;
    this.requestId = requestId;
  }

  get fieldErrors() {
    if (!Array.isArray(this.details)) return {};
    return Object.fromEntries(this.details.map((detail) => [detail.field, detail.message]));
  }

  get friendlyMessage() {
    const byCode = {
      NETWORK_ERROR: t('errors.network'),
      UNAUTHENTICATED: t('errors.unauthorized'),
      NO_TOKEN: t('errors.unauthorized'),
      FORBIDDEN: t('errors.forbidden'),
      ROLE_NOT_ALLOWED: t('errors.forbidden'),
      INSUFFICIENT_RANK: t('errors.forbidden'),
      NOT_FOUND: t('errors.notFound'),
      RATE_LIMITED: t('errors.rateLimited'),
      INTERNAL_ERROR: t('errors.server'),
      VALIDATION_ERROR: t('errors.validation'),
    };
    return byCode[this.code] || this.message;
  }
}

export function setAccessToken(token) {
  accessToken = token || null;
  for (const listener of listeners) listener(accessToken);
}

export function getAccessToken() {
  return accessToken;
}

export function onTokenChange(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

async function request(path, options = {}) {
  const {
    method = 'GET',
    body,
    rawBody,
    auth = true,
    retryOnUnauthorized = true,
    signal,
    headers: extraHeaders = {},
  } = options;

  const headers = { Accept: 'application/json', ...extraHeaders };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (auth && accessToken) headers.Authorization = `Bearer ${accessToken}`;

  let response;
  try {
    response = await fetch(`${BASE}${path}`, {
      method,
      headers,
      credentials: 'same-origin',
      body: rawBody !== undefined ? rawBody : (body === undefined ? undefined : JSON.stringify(body)),
      signal,
    });
  } catch (error) {
    if (error.name === 'AbortError') throw error;
    throw new ApiError(0, { error: { code: 'NETWORK_ERROR', message: t('errors.network') } });
  }

  if (response.status === 204) return null;

  const requestId = response.headers.get('X-Request-Id');
  let payload = null;
  const contentType = response.headers.get('content-type') || '';
  if (contentType.includes('application/json')) {
    payload = await response.json().catch(() => null);
  }

  if (response.ok) return payload?.data ?? payload;

  const expiredToken = response.status === 401
    && ['TOKEN_EXPIRED', 'TOKEN_SUPERSEDED'].includes(payload?.error?.code);

  if (expiredToken && retryOnUnauthorized && auth && !path.startsWith('/auth/refresh')) {
    const refreshed = await refreshSession();
    if (refreshed) {
      return request(path, { ...options, retryOnUnauthorized: false });
    }
  }

  const error = new ApiError(response.status, payload, requestId);
  if (payload?.pagination) error.pagination = payload.pagination;
  throw error;
}

export function refreshSession() {
  if (refreshPromise) return refreshPromise;

  refreshPromise = fetch(`${BASE}/auth/refresh`, {
    method: 'POST',
    credentials: 'same-origin',
    headers: { Accept: 'application/json' },
  })
    .then(async (response) => {
      if (!response.ok) return false;
      const payload = await response.json().catch(() => null);
      const token = payload?.data?.accessToken;
      if (!token) return false;
      setAccessToken(token);
      return payload.data;
    })
    .catch(() => false)
    .finally(() => {
      refreshPromise = null;
    });

  return refreshPromise;
}

export function query(params = {}) {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === null || value === '') continue;
    search.set(key, String(value));
  }
  const text = search.toString();
  return text ? `?${text}` : '';
}

const get = (path, options) => request(path, { ...options, method: 'GET' });
const post = (path, body, options) => request(path, { ...options, method: 'POST', body });
const patch = (path, body, options) => request(path, { ...options, method: 'PATCH', body });
const put = (path, body, options) => request(path, { ...options, method: 'PUT', body });
const remove = (path, options) => request(path, { ...options, method: 'DELETE' });

export function upload(file, { purpose, onProgress, signal } = {}) {
  const form = new FormData();
  form.append('purpose', purpose);
  form.append('file', file, file.name);

  onProgress?.(null);

  return request('/assets', { method: 'POST', rawBody: form, signal });
}

export async function download(path, filename) {
  const response = await fetch(`${BASE}${path}`, {
    headers: accessToken ? { Authorization: `Bearer ${accessToken}` } : {},
    credentials: 'same-origin',
  });

  if (!response.ok) {
    const payload = await response.json().catch(() => null);
    throw new ApiError(response.status, payload, response.headers.get('X-Request-Id'));
  }

  const blob = await response.blob();
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);
}

export const api = {
  raw: request,
  get,
  post,
  patch,
  delete: remove,

  upload,
  download,

  meta: {
    info: () => get('/meta', { auth: false }),
    health: () => get('/health', { auth: false }),
    catalogue: () => get('/tests/catalogue', { auth: false }),
    settings: () => get('/settings', { auth: false }),
  },

  auth: {
    register: (payload) => post('/auth/register', payload, { auth: false }),
    login: (payload) => post('/auth/login', payload, { auth: false }),
    logout: (payload = {}) => post('/auth/logout', payload),
    me: () => get('/auth/me'),
    updateProfile: (payload) => patch('/auth/me', payload),
    changePassword: (payload) => post('/auth/change-password', payload),
    sessions: () => get('/auth/sessions'),
  },

  exercises: {
    list: (params) => get(`/exercises${query(params)}`),
    get: (id) => get(`/exercises/${encodeURIComponent(id)}`),
    create: (payload) => post('/exercises', payload),
    update: (id, payload) => patch(`/exercises/${encodeURIComponent(id)}`, payload),
    setPublished: (id, published) => patch(`/exercises/${encodeURIComponent(id)}/publish`, { published }),
    remove: (id, { force = false } = {}) => remove(`/exercises/${encodeURIComponent(id)}${force ? '?force=true' : ''}`),
    validate: (id, payload = {}) => post(`/exercises/${encodeURIComponent(id)}/validate`, payload),
    regrade: (id) => post(`/exercises/${encodeURIComponent(id)}/regrade`, {}),
    duplicate: (id, payload = {}) => post(`/exercises/${encodeURIComponent(id)}/duplicate`, payload),

    tests: (id) => get(`/exercises/${encodeURIComponent(id)}/tests`),
    createTest: (id, payload) => post(`/exercises/${encodeURIComponent(id)}/tests`, payload),
    reorderTests: (id, order) => patch(`/exercises/${encodeURIComponent(id)}/tests/reorder`, { order }),

    submit: (id, payload) => post(`/exercises/${encodeURIComponent(id)}/submissions`, payload),
    dryRun: (id, payload, { samplesOnly = false } = {}) => post(
      `/exercises/${encodeURIComponent(id)}/dry-run${samplesOnly ? '?samples=true' : ''}`,
      payload,
    ),
    submissions: (id, params) => get(`/exercises/${encodeURIComponent(id)}/submissions${query(params)}`),
  },

  tests: {
    update: (id, payload) => patch(`/tests/${encodeURIComponent(id)}`, payload),
    remove: (id) => remove(`/tests/${encodeURIComponent(id)}`),
    preview: (payload) => post('/tests/preview', payload),
  },

  submissions: {
    mine: (params) => get(`/submissions/me${query(params)}`),
    get: (id) => get(`/submissions/${encodeURIComponent(id)}`),
    compare: (id, against) => get(`/submissions/${encodeURIComponent(id)}/compare${query({ against })}`),
    runTests: (id, observations) => post(`/submissions/${encodeURIComponent(id)}/run-tests`, { observations }),
    feedback: (id, payload) => patch(`/submissions/${encodeURIComponent(id)}/feedback`, payload),
    remove: (id) => remove(`/submissions/${encodeURIComponent(id)}`),
  },

  reports: {
    exercises: (params) => get(`/reports/exercises${query(params)}`),
    submissions: (params) => get(`/reports/submissions${query(params)}`),
    users: (params) => get(`/reports/users${query(params)}`),
    leaderboard: (params) => get(`/reports/leaderboard${query(params)}`),
    me: (params) => get(`/reports/me${query(params)}`),
    gradebook: (params) => get(`/reports/gradebook${query(params)}`),
    gradebookCsv: (params) => download(
      `/reports/gradebook.csv${query(params)}`,
      `gradebook-${new Date().toISOString().slice(0, 10)}.csv`,
    ),
  },

  assets: {
    get: (id) => get(`/assets/${encodeURIComponent(id)}`),
    entries: (id) => get(`/assets/${encodeURIComponent(id)}/entries`),
    remove: (id) => remove(`/assets/${encodeURIComponent(id)}`),
    downloadUrl: (id) => `${BASE}/assets/${encodeURIComponent(id)}/download`,
    save: (id, filename) => download(`/assets/${encodeURIComponent(id)}/download`, filename),
  },

  people: {
    list: (params) => get(`/people${query(params)}`),
    get: (id) => get(`/people/${encodeURIComponent(id)}`),
    create: (payload) => post('/people', payload),
    update: (id, payload) => patch(`/people/${encodeURIComponent(id)}`, payload),
    setRole: (id, role) => patch(`/people/${encodeURIComponent(id)}/role`, { role }),
    setStatus: (id, status) => patch(`/people/${encodeURIComponent(id)}/status`, { status }),
    resetPassword: (id, payload = {}) => post(`/people/${encodeURIComponent(id)}/reset-password`, payload),
    remove: (id) => remove(`/people/${encodeURIComponent(id)}`),
    importCsv: (payload, { dryRun = false } = {}) => post(`/people/import${dryRun ? '?dryRun=true' : ''}`, payload),

    invitations: (params) => get(`/people/invitations${query(params)}`),
    invite: (payload) => post('/people/invitations', payload),
    revokeInvitation: (id) => remove(`/people/invitations/${encodeURIComponent(id)}`),
    previewInvitation: (token) => get(`/people/invitations/${encodeURIComponent(token)}/preview`, { auth: false }),
  },

  roles: {
    list: () => get('/roles'),
    get: (key) => get(`/roles/${encodeURIComponent(key)}`),
    catalogue: () => get('/roles/catalogue'),
    create: (payload) => post('/roles', payload),
    update: (key, payload) => patch(`/roles/${encodeURIComponent(key)}`, payload),
    remove: (key) => remove(`/roles/${encodeURIComponent(key)}`),
  },

  groups: {
    list: (params) => get(`/groups${query(params)}`),
    get: (id) => get(`/groups/${encodeURIComponent(id)}`),
    mine: () => get('/groups/mine'),
    join: (code) => post('/groups/join', { code }),
    create: (payload) => post('/groups', payload),
    update: (id, payload) => patch(`/groups/${encodeURIComponent(id)}`, payload),
    remove: (id) => remove(`/groups/${encodeURIComponent(id)}`),
    addMembers: (id, members) => post(`/groups/${encodeURIComponent(id)}/members`, { members }),
    removeMember: (id, userId) => remove(`/groups/${encodeURIComponent(id)}/members/${encodeURIComponent(userId)}`),
    setExercises: (id, exercises) => put(`/groups/${encodeURIComponent(id)}/exercises`, { exercises }),
  },

  judge: {
    status: () => get('/judge/status'),
    jobs: (params) => get(`/judge/jobs${query(params)}`),
    job: (id) => get(`/judge/jobs/${encodeURIComponent(id)}`),
    retry: (id) => post(`/judge/jobs/${encodeURIComponent(id)}/retry`, {}),
    reap: () => post('/judge/reap', {}),
  },

  admin: {
    stats: () => get('/admin/stats'),
    users: (params) => get(`/admin/users${query(params)}`),
    user: (id) => get(`/admin/users/${encodeURIComponent(id)}`),
    createUser: (payload) => post('/admin/users', payload),
    setRole: (id, role) => patch(`/admin/users/${encodeURIComponent(id)}/role`, { role }),
    setStatus: (id, status) => patch(`/admin/users/${encodeURIComponent(id)}/status`, { status }),
    auditLogs: (params) => get(`/admin/audit-logs${query(params)}`),
    settings: () => get('/admin/settings'),
    updateSettings: (payload) => patch('/admin/settings', payload),
  },
};

export default api;
