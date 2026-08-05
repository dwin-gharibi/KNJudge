import { el, render, on, debounce } from '../core/dom.js';
import { t } from '../core/i18n.js';
import { icon } from '../core/icons.js';
import { renderMarkdown } from './markdown.js';

const ACTIONS = [
  { key: 'bold', iconName: 'bold', kind: 'wrap', before: '**', after: '**', shortcut: 'b' },
  { key: 'italic', iconName: 'italic', kind: 'wrap', before: '_', after: '_', shortcut: 'i' },
  { key: 'code', iconName: 'code', kind: 'wrap', before: '`', after: '`' },
  { key: 'heading', iconName: 'heading', kind: 'line', prefix: '## ' },
  { key: 'quote', iconName: 'quote', kind: 'line', prefix: '> ' },
  { key: 'bullet', iconName: 'list', kind: 'line', prefix: '- ' },
  { key: 'ordered', iconName: 'listOrdered', kind: 'line', prefix: '1. ' },
  { key: 'link', iconName: 'link', kind: 'wrap', before: '[', after: '](https://)', shortcut: 'k' },
  { key: 'codeBlock', iconName: 'terminal', kind: 'block', text: '\n```html\n\n```\n', caretOffset: -5 },
  { key: 'table', iconName: 'table', kind: 'block', text: '\n| ستون ۱ | ستون ۲ |\n| --- | --- |\n|  |  |\n' },
];

export function markdownEditor(initial = '', { rows = 16, onChange } = {}) {
  const area = el('textarea.textarea.mono.md-editor__input', { rows, value: initial });
  const preview = el('div.prose.md-editor__preview');
  const host = el('div.md-editor', { 'data-mode': 'write' });

  const repaint = () => render(preview, renderMarkdown(area.value));
  const repaintSoon = debounce(repaint, 120);

  function insert(text) {
    area.focus();
    if (!document.execCommand || !document.execCommand('insertText', false, text)) {
      const { selectionStart: start, selectionEnd: end } = area;
      area.value = area.value.slice(0, start) + text + area.value.slice(end);
      area.selectionStart = area.selectionEnd = start + text.length;
      area.dispatchEvent(new Event('input', { bubbles: true }));
    }
  }

  function select(start, end = start) {
    area.selectionStart = start;
    area.selectionEnd = end;
  }

  function apply(action) {
    const { selectionStart: start, selectionEnd: end } = area;
    const selected = area.value.slice(start, end);

    if (action.kind === 'wrap') {
      const outer = area.value.slice(start - action.before.length, end + action.after.length);
      if (outer === action.before + selected + action.after) {
        select(start - action.before.length, end + action.after.length);
        insert(selected);
        select(start - action.before.length, end - action.before.length);
      } else {
        insert(action.before + selected + action.after);
        if (selected) select(start + action.before.length, end + action.before.length);
        else select(start + action.before.length);
      }
    } else if (action.kind === 'line') {
      const from = area.value.lastIndexOf('\n', start - 1) + 1;
      const toIndex = area.value.indexOf('\n', end);
      const to = toIndex === -1 ? area.value.length : toIndex;
      const lines = area.value.slice(from, to).split('\n');
      const allPrefixed = lines.every((line) => line.startsWith(action.prefix));
      const next = lines
        .map((line) => (allPrefixed ? line.slice(action.prefix.length) : action.prefix + line))
        .join('\n');
      select(from, to);
      insert(next);
      select(from, from + next.length);
    } else {
      insert(action.text);
      if (action.caretOffset) select(area.selectionStart + action.caretOffset);
    }

    repaintSoon();
    onChange?.(area.value);
  }

  on(area, 'keydown', (event) => {
    const mod = event.ctrlKey || event.metaKey;

    if (mod && !event.altKey) {
      const action = ACTIONS.find((entry) => entry.shortcut === event.key.toLowerCase());
      if (action) {
        event.preventDefault();
        apply(action);
        return;
      }
    }

    if (event.key === 'Enter' && !event.shiftKey && !mod) {
      const before = area.value.slice(0, area.selectionStart);
      const line = before.slice(before.lastIndexOf('\n') + 1);
      const match = /^(\s*)([-*+]|\d+\.)\s+(.*)$/.exec(line);
      if (!match) return;

      const [, indent, marker, content] = match;
      event.preventDefault();

      if (!content.trim()) {
        select(area.selectionStart - line.length, area.selectionStart);
        insert('');
        return;
      }

      const next = /^\d+\./.test(marker)
        ? `${parseInt(marker, 10) + 1}.`
        : marker;
      insert(`\n${indent}${next} `);
      repaintSoon();
    }
  });

  on(area, 'input', () => {
    repaintSoon();
    onChange?.(area.value);
  });

  const toolbar = el('div.md-editor__toolbar', { role: 'toolbar', 'aria-label': t('authoring.mdToolbar') }, [
    ...ACTIONS.map((action) => el('button.md-editor__tool', {
      type: 'button',
      title: t(`authoring.md${action.key[0].toUpperCase()}${action.key.slice(1)}`)
        + (action.shortcut ? ` (Ctrl+${action.shortcut.toUpperCase()})` : ''),
      'aria-label': t(`authoring.md${action.key[0].toUpperCase()}${action.key.slice(1)}`),
      onmousedown: (event) => {
        event.preventDefault();
        apply(action);
      },
    }, icon(action.iconName, 15))),

    el('div.grow'),

    el('div.segmented.md-editor__modes', {}, ['write', 'split', 'preview'].map((mode) => el('button.segmented__option', {
      type: 'button',
      'aria-pressed': String(mode === 'write'),
      onclick: (event) => {
        for (const button of event.currentTarget.parentElement.children) {
          button.setAttribute('aria-pressed', String(button === event.currentTarget));
        }
        host.dataset.mode = mode;
        if (mode !== 'write') repaint();
      },
    }, t(`authoring.${mode}`)))),
  ]);

  render(host, [toolbar, el('div.md-editor__panes', {}, [area, preview])]);
  repaint();

  return {
    element: host,
    get value() {
      return area.value;
    },
    set value(next) {
      area.value = next;
      repaint();
    },
  };
}
