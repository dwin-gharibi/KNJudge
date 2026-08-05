const MAX_FILES = 60;
const MAX_PATH = 120;
const MAX_DEPTH = 6;

export const ENTRY_HTML = 'index.html';
export const ENTRY_CSS = 'styles.css';
export const ENTRY_JS = 'app.js';

const LANGUAGE_BY_EXTENSION = {
  html: 'html',
  htm: 'html',
  css: 'css',
  js: 'javascript',
  mjs: 'javascript',
  json: 'json',
  md: 'markdown',
  txt: 'markdown',
  svg: 'html',
};

export function extensionOf(path) {
  const name = String(path).split('/').pop() || '';
  const dot = name.lastIndexOf('.');
  return dot === -1 ? '' : name.slice(dot + 1).toLowerCase();
}

export function languageOf(path) {
  return LANGUAGE_BY_EXTENSION[extensionOf(path)] || 'markdown';
}

export function isEditable(path) {
  return Object.prototype.hasOwnProperty.call(LANGUAGE_BY_EXTENSION, extensionOf(path));
}

export function validatePath(path, { existing = [], self = null } = {}) {
  const value = String(path || '').trim().replace(/^\.\//, '');

  if (!value) return { ok: false, reason: 'empty' };
  if (value.length > MAX_PATH) return { ok: false, reason: 'tooLong' };
  if (value.startsWith('/') || /^[a-zA-Z]:/.test(value)) return { ok: false, reason: 'absolute' };
  if (value.split('/').some((part) => part === '..' || part === '.')) return { ok: false, reason: 'traversal' };
  if (value.split('/').length > MAX_DEPTH) return { ok: false, reason: 'tooDeep' };
  if (!/^[\w.\- /]+$/.test(value)) return { ok: false, reason: 'characters' };
  if (value.endsWith('/') || value.includes('//')) return { ok: false, reason: 'characters' };
  if (!extensionOf(value)) return { ok: false, reason: 'extension' };
  if (!isEditable(value)) return { ok: false, reason: 'extension' };

  const clash = existing.some((other) => other.toLowerCase() === value.toLowerCase() && other !== self);
  if (clash) return { ok: false, reason: 'duplicate' };

  return { ok: true, path: value };
}

export function createFileStore(initial = [], { maxFiles = MAX_FILES } = {}) {
  const files = new Map();
  const listeners = new Set();

  for (const file of normaliseInput(initial)) files.set(file.path, file.content);
  if (files.size === 0) files.set(ENTRY_HTML, '');

  function emit(event) {
    for (const listener of listeners) listener(event);
  }

  function list() {
    return [...files.entries()].map(([path, content]) => ({
      path,
      content,
      language: languageOf(path),
    }));
  }

  function sortedPaths() {
    const priority = (path) => (path === ENTRY_HTML ? 0 : path === ENTRY_CSS ? 1 : path === ENTRY_JS ? 2 : 3);
    return [...files.keys()].sort((a, b) => (
      priority(a) - priority(b) || a.localeCompare(b, 'en')
    ));
  }

  const store = {
    list,
    sortedPaths,

    get size() {
      return files.size;
    },

    has(path) {
      return files.has(path);
    },

    get(path) {
      return files.get(path);
    },

    paths() {
      return [...files.keys()];
    },

    write(path, content) {
      if (!files.has(path)) return false;
      if (files.get(path) === content) return false;
      files.set(path, content);
      emit({ type: 'write', path });
      return true;
    },

    create(path, content = '') {
      const check = validatePath(path, { existing: [...files.keys()] });
      if (!check.ok) return check;
      if (files.size >= maxFiles) return { ok: false, reason: 'tooMany' };
      files.set(check.path, content);
      emit({ type: 'create', path: check.path });
      return { ok: true, path: check.path };
    },

    rename(from, to) {
      if (!files.has(from)) return { ok: false, reason: 'missing' };
      const check = validatePath(to, { existing: [...files.keys()], self: from });
      if (!check.ok) return check;
      if (check.path === from) return { ok: true, path: from };

      const rebuilt = [...files.entries()].map(([path, content]) => (
        path === from ? [check.path, content] : [path, content]
      ));
      files.clear();
      for (const [path, content] of rebuilt) files.set(path, content);

      emit({ type: 'rename', from, path: check.path });
      return { ok: true, path: check.path };
    },

    remove(path) {
      if (!files.has(path)) return { ok: false, reason: 'missing' };
      if (path === ENTRY_HTML) return { ok: false, reason: 'entry' };
      files.delete(path);
      emit({ type: 'remove', path });
      return { ok: true, path };
    },

    duplicate(path) {
      if (!files.has(path)) return { ok: false, reason: 'missing' };
      const extension = extensionOf(path);
      const base = path.slice(0, path.length - extension.length - 1);
      let candidate = `${base}-copy.${extension}`;
      let counter = 2;
      while (files.has(candidate)) {
        candidate = `${base}-copy-${counter}.${extension}`;
        counter += 1;
      }
      return store.create(candidate, files.get(path));
    },

    replaceAll(next) {
      files.clear();
      for (const file of normaliseInput(next)) files.set(file.path, file.content);
      if (files.size === 0) files.set(ENTRY_HTML, '');
      emit({ type: 'replace' });
    },

    toSources() {
      const html = files.get(ENTRY_HTML) ?? firstOfExtension(files, 'html') ?? '';

      const cssFiles = sortedPaths().filter((path) => extensionOf(path) === 'css');
      const jsFiles = sortedPaths()
        .filter((path) => ['js', 'mjs'].includes(extensionOf(path)))
        .sort((a, b) => (a === ENTRY_JS ? 1 : 0) - (b === ENTRY_JS ? 1 : 0));

      return {
        html,
        css: concat(cssFiles, files, (path) => `/* ${path} */`),
        javascript: concat(jsFiles, files, (path) => `/* ${path} */`),
      };
    },

    toJSON() {
      return sortedPaths().map((path) => ({ path, content: files.get(path) }));
    },

    onChange(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };

  return store;
}

function concat(paths, files, banner) {
  if (paths.length === 0) return '';
  if (paths.length === 1) return files.get(paths[0]) ?? '';
  return paths
    .map((path) => `${banner(path)}\n${files.get(path) ?? ''}`)
    .join('\n\n')
    .trim();
}

function firstOfExtension(files, extension) {
  for (const path of files.keys()) if (extensionOf(path) === extension) return files.get(path);
  return undefined;
}

function normaliseInput(input) {
  const entries = Array.isArray(input)
    ? input
    : Object.entries(input || {}).map(([path, content]) => ({ path, content }));

  const seen = new Set();
  const output = [];
  for (const entry of entries) {
    const path = String(entry?.path || '').trim().replace(/^\.\//, '');
    if (!path || seen.has(path)) continue;
    const check = validatePath(path, { existing: [] });
    if (!check.ok) continue;
    seen.add(path);
    output.push({ path: check.path, content: typeof entry.content === 'string' ? entry.content : '' });
  }
  return output;
}

export function treeFromSources(sources = {}, { editors } = {}) {
  const files = [];
  const enabled = (key) => editors?.[key] !== false;

  files.push({ path: ENTRY_HTML, content: sources.html || '' });
  if (enabled('css') && (sources.css || sources.css === '')) {
    files.push({ path: ENTRY_CSS, content: sources.css || '' });
  }
  if (enabled('javascript') && (sources.javascript || sources.javascript === '')) {
    files.push({ path: ENTRY_JS, content: sources.javascript || '' });
  }
  return files;
}
