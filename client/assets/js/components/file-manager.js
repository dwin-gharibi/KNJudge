import { el, render, delegate } from '../core/dom.js';
import { t } from '../core/i18n.js';
import { icon } from '../core/icons.js';
import { prompt, confirm, toast } from '../core/ui.js';
import { extensionOf, languageOf, validatePath, ENTRY_HTML } from './file-store.js';

const REASON_KEY = {
  empty: 'files.errorEmpty',
  tooLong: 'files.errorTooLong',
  absolute: 'files.errorRelative',
  traversal: 'files.errorRelative',
  tooDeep: 'files.errorTooDeep',
  characters: 'files.errorCharacters',
  extension: 'files.errorExtension',
  duplicate: 'files.errorDuplicate',
  tooMany: 'files.errorTooMany',
  entry: 'files.errorEntry',
  missing: 'files.errorMissing',
};

const DOT_CLASS = {
  html: 'file-dot--html',
  css: 'file-dot--css',
  javascript: 'file-dot--js',
  json: 'file-dot--json',
  markdown: 'file-dot--md',
};

export function explain(reason) {
  return t(REASON_KEY[reason] || 'files.errorCharacters');
}

export function createFileManager({ store, onOpen, onActivePathChange, readOnly = false }) {
  const tree = el('div.file-tree', { role: 'tree', 'aria-label': t('files.title') });
  let active = ENTRY_HTML;
  let dirty = new Set();

  const newFileButton = el('button.btn.btn--ghost.btn--icon.btn--sm', {
    type: 'button',
    'data-tooltip': t('files.newFile'),
    'aria-label': t('files.newFile'),
    onclick: () => createFile(),
  }, icon('filePlus', 15));

  const newFolderButton = el('button.btn.btn--ghost.btn--icon.btn--sm', {
    type: 'button',
    'data-tooltip': t('files.newFolder'),
    'aria-label': t('files.newFolder'),
    onclick: () => createFile({ folder: true }),
  }, icon('folderPlus', 15));

  const header = el('div.file-panel__header', {}, [
    el('span.file-panel__title', {}, [icon('folder', 14), t('files.title')]),
    el('span.grow'),
    readOnly ? null : newFileButton,
    readOnly ? null : newFolderButton,
  ]);

  const element = el('div.file-panel', {}, [header, tree]);

  async function createFile({ folder = false } = {}) {
    const suggestion = folder ? 'components/card.css' : 'about.html';
    const value = await prompt({
      title: folder ? t('files.newFolder') : t('files.newFile'),
      message: folder ? t('files.newFolderHint') : t('files.newFileHint'),
      placeholder: suggestion,
      confirmLabel: t('files.create'),
      validate: (candidate) => {
        const check = validatePath(candidate, { existing: store.paths() });
        return check.ok ? null : explain(check.reason);
      },
    });
    if (!value) return;

    const outcome = store.create(value, scaffoldFor(value));
    if (!outcome.ok) {
      toast.error(explain(outcome.reason));
      return;
    }
    setActive(outcome.path);
    onOpen?.(outcome.path);
  }

  async function renameFile(path) {
    const value = await prompt({
      title: t('files.rename'),
      message: t('files.renameHint'),
      value: path,
      confirmLabel: t('files.rename'),
      validate: (candidate) => {
        const check = validatePath(candidate, { existing: store.paths(), self: path });
        return check.ok ? null : explain(check.reason);
      },
    });
    if (!value || value === path) return;

    const outcome = store.rename(path, value);
    if (!outcome.ok) {
      toast.error(explain(outcome.reason));
      return;
    }
    if (active === path) setActive(outcome.path);
    onOpen?.(outcome.path, { renamedFrom: path });
  }

  async function removeFile(path) {
    const confirmed = await confirm({
      title: t('files.delete'),
      message: t('files.deleteConfirm', { path }),
      confirmLabel: t('files.delete'),
      danger: true,
    });
    if (!confirmed) return;

    const outcome = store.remove(path);
    if (!outcome.ok) {
      toast.error(explain(outcome.reason));
      return;
    }
    if (active === path) {
      const next = store.sortedPaths()[0];
      setActive(next);
      onOpen?.(next);
    }
    render();
  }

  function duplicateFile(path) {
    const outcome = store.duplicate(path);
    if (!outcome.ok) {
      toast.error(explain(outcome.reason));
      return;
    }
    setActive(outcome.path);
    onOpen?.(outcome.path);
  }

  function setActive(path) {
    active = path;
    onActivePathChange?.(path);
    paint();
  }

  function markDirty(paths) {
    dirty = new Set(paths);
    paint();
  }

  function paint() {
    const grouped = new Map();
    for (const path of store.sortedPaths()) {
      const slash = path.lastIndexOf('/');
      const folder = slash === -1 ? '' : path.slice(0, slash);
      if (!grouped.has(folder)) grouped.set(folder, []);
      grouped.get(folder).push(path);
    }

    const nodes = [];
    for (const [folder, paths] of grouped) {
      if (folder) {
        nodes.push(el('div.file-tree__folder', { role: 'none' }, [
          icon('folder', 13),
          el('span.truncate', { text: folder, title: folder }),
        ]));
      }
      for (const path of paths) nodes.push(fileRow(path, Boolean(folder)));
    }
    render(tree, nodes);
  }

  function fileRow(path, nested) {
    const name = path.split('/').pop();
    const language = languageOf(path);

    const open = () => {
      setActive(path);
      onOpen?.(path);
    };

    const action = (label, iconName, handler) => el('button.btn.btn--ghost.btn--icon.btn--xs', {
      type: 'button',
      'aria-label': `${label} ${name}`,
      'data-tooltip': label,
      onclick: (event) => {
        event.stopPropagation();
        handler(path);
      },
    }, icon(iconName, 13));

    return el(`div.file-tree__row${path === active ? '.is-active' : ''}${nested ? '.is-nested' : ''}`, {
      role: 'treeitem',
      'aria-selected': String(path === active),
      dataset: { path },
      onclick: open,
    }, [
      el('button.file-tree__open', {
        type: 'button',
        title: path,
        tabindex: '0',
        onclick: (event) => {
          event.stopPropagation();
          open();
        },
      }, [
        el(`span.file-dot.${DOT_CLASS[language] || 'file-dot--md'}`),
        el('span.file-tree__name.truncate', { text: name }),
        dirty.has(path) ? el('span.file-tree__dirty', { title: t('workspace.unsaved') }) : null,
      ]),
      readOnly ? null : el('div.file-tree__actions', {}, [
        action(t('files.rename'), 'edit', renameFile),
        action(t('files.duplicate'), 'copy', duplicateFile),
        path === ENTRY_HTML ? null : action(t('files.delete'), 'trash', removeFile),
      ]),
    ]);
  }

  delegate(tree, 'keydown', '.file-tree__row', (event, row) => {
    if (!['ArrowDown', 'ArrowUp'].includes(event.key)) return;
    event.preventDefault();
    const rows = [...tree.querySelectorAll('.file-tree__row')];
    const index = rows.indexOf(row);
    const next = rows[index + (event.key === 'ArrowDown' ? 1 : -1)];
    if (!next) return;
    const path = next.dataset.path;
    setActive(path);
    onOpen?.(path);
    next.querySelector('.file-tree__open')?.focus();
  });

  store.onChange(paint);
  paint();

  return {
    element,
    setActive,
    markDirty,
    refresh: paint,
    createFile,
    get active() {
      return active;
    },
  };
}

function scaffoldFor(path) {
  const name = path.split('/').pop();
  switch (extensionOf(path)) {
    case 'html':
    case 'htm':
      return `<!DOCTYPE html>\n<html lang="en">\n<head>\n  <meta charset="UTF-8">\n  <meta name="viewport" content="width=device-width, initial-scale=1">\n  <title>${name}</title>\n</head>\n<body>\n\n</body>\n</html>\n`;
    case 'css':
      return `/* ${name} */\n`;
    case 'js':
    case 'mjs':
      return `// ${name}\n`;
    case 'json':
      return '{\n  \n}\n';
    default:
      return '';
  }
}

export function createFileBrowser({ files, onOpen, active }) {
  const tree = el('div.file-tree', { role: 'tree', 'aria-label': t('files.title') });
  let selected = active || files[0]?.path;

  function paint() {
    render(tree, files.map((file) => el(
      `div.file-tree__row${file.path === selected ? '.is-active' : ''}`,
      { role: 'treeitem', 'aria-selected': String(file.path === selected), dataset: { path: file.path } },
      el('button.file-tree__open', {
        type: 'button',
        title: file.path,
        onclick: () => {
          selected = file.path;
          paint();
          onOpen?.(file.path);
        },
      }, [
        el(`span.file-dot.${DOT_CLASS[languageOf(file.path)] || 'file-dot--md'}`),
        el('span.file-tree__name.truncate', { text: file.path }),
      ]),
    )));
  }

  paint();

  return {
    element: el('div.file-panel', {}, [
      el('div.file-panel__header', {}, [
        el('span.file-panel__title', {}, [icon('folder', 14), t('files.title')]),
      ]),
      tree,
    ]),
    get active() {
      return selected;
    },
  };
}
