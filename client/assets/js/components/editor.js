import { el, on, debounce } from '../core/dom.js';
import { highlight } from './highlight.js';
import { t } from '../core/i18n.js';
import { icon } from '../core/icons.js';

const INDENT = '  ';

const LINE_COMMENT = {
  javascript: { line: '//' },
  js: { line: '//' },
  json: { line: '//' },
  css: { block: ['/*', '*/'] },
  html: { block: ['<!--', '-->'] },
  markdown: { block: ['<!--', '-->'] },
};

export function createEditor({
  language = 'html',
  value = '',
  placeholder = '',
  readOnly = false,
  path = '',
  onChange,
  onInput,
  shortcuts = {},
} = {}) {
  const gutter = el('div.editor__gutter', { 'aria-hidden': 'true' });
  const highlightLayer = el('pre.editor__highlight', { 'aria-hidden': 'true' });
  const activeLine = el('div.editor__active-line', { 'aria-hidden': 'true' });

  const input = el('textarea.editor__input', {
    value,
    placeholder,
    spellcheck: 'false',
    autocapitalize: 'off',
    autocomplete: 'off',
    autocorrect: 'off',
    'aria-label': path ? `${path} editor` : `${language} editor`,
    readOnly,
    wrap: 'off',
  });

  const canvas = el('div.editor__canvas', {}, [activeLine, highlightLayer, input]);
  const scroll = el('div.editor__scroll', {}, [gutter, canvas]);
  const find = createFindBar(input, () => repaint());
  const root = el('div.editor', {}, [find.element, scroll]);

  const current = { language, path, lines: 1 };

  const status = { line: 1, column: 1, lines: 1, characters: value.length, selected: 0 };
  const statusListeners = new Set();

  function repaint() {
    const text = input.value;
    highlightLayer.replaceChildren(highlight(text, current.language));
    if (text.endsWith('\n')) highlightLayer.appendChild(document.createTextNode(' '));

    const lineCount = text.split('\n').length;
    if (lineCount !== current.lines) {
      gutter.replaceChildren(...Array.from({ length: lineCount }, (_unused, index) => (
        el('span.editor__line-no', { text: String(index + 1), dataset: { line: index + 1 } })
      )));
      current.lines = lineCount;
    }
    status.lines = lineCount;
    status.characters = text.length;
    find.refresh();
  }

  function updateCursorStatus() {
    const upToCaret = input.value.slice(0, input.selectionStart);
    const lines = upToCaret.split('\n');
    status.line = lines.length;
    status.column = lines[lines.length - 1].length + 1;
    status.selected = Math.abs(input.selectionEnd - input.selectionStart);

    activeLine.style.setProperty('--line', String(status.line - 1));
    const previous = gutter.querySelector('.is-active');
    if (previous) previous.classList.remove('is-active');
    gutter.children[status.line - 1]?.classList.add('is-active');

    for (const listener of statusListeners) listener({ ...status });
  }

  const notifyChange = debounce((text) => onChange?.(text), 400);

  function emit() {
    onInput?.(input.value);
    notifyChange(input.value);
  }

  on(input, 'input', () => {
    repaint();
    updateCursorStatus();
    emit();
  });

  on(input, 'click', updateCursorStatus);
  on(input, 'keyup', updateCursorStatus);
  on(input, 'select', updateCursorStatus);
  on(input, 'focus', () => root.classList.add('is-focused'));
  on(input, 'blur', () => root.classList.remove('is-focused'));

  on(input, 'keydown', (event) => {
    const mod = event.ctrlKey || event.metaKey;
    const combo = `${mod ? 'mod+' : ''}${event.altKey ? 'alt+' : ''}${event.shiftKey ? 'shift+' : ''}${event.key.toLowerCase()}`;

    if (shortcuts[combo]) {
      event.preventDefault();
      shortcuts[combo]();
      return;
    }

    if (combo === 'mod+f') {
      event.preventDefault();
      find.open();
      return;
    }

    if (readOnly) return;

    if (combo === 'mod+/' || combo === 'mod+shift+7') {
      event.preventDefault();
      toggleComment();
      return;
    }

    if (combo === 'alt+arrowup' || combo === 'alt+arrowdown') {
      event.preventDefault();
      moveLines(combo.endsWith('up') ? -1 : 1);
      return;
    }

    if (combo === 'alt+shift+arrowdown' || combo === 'alt+shift+arrowup') {
      event.preventDefault();
      duplicateLines();
      return;
    }

    if (event.key === 'Home' && !mod) {
      const lineStart = input.value.lastIndexOf('\n', input.selectionStart - 1) + 1;
      const line = input.value.slice(lineStart, input.value.indexOf('\n', lineStart) === -1
        ? undefined
        : input.value.indexOf('\n', lineStart));
      const firstGlyph = lineStart + (/^[\t ]*/.exec(line) || [''])[0].length;
      const target = input.selectionStart === firstGlyph ? lineStart : firstGlyph;
      event.preventDefault();
      if (event.shiftKey) input.selectionStart = target;
      else input.selectionStart = input.selectionEnd = target;
      updateCursorStatus();
      return;
    }

    if (event.key === 'Tab') {
      event.preventDefault();
      if (event.shiftKey) outdent();
      else if (input.selectionStart !== input.selectionEnd) indent();
      else insert(INDENT);
      return;
    }

    if (event.key === 'Enter') {
      const before = input.value.slice(0, input.selectionStart);
      const currentLine = before.slice(before.lastIndexOf('\n') + 1);
      const leading = (/^[\t ]*/.exec(currentLine) || [''])[0];
      const opensBlock = /[{[(]\s*$/.test(currentLine) || /<[a-zA-Z][^>]*>\s*$/.test(currentLine);
      const after = input.value.slice(input.selectionEnd);
      const closesNext = /^\s*([}\])]|<\/)/.test(after);

      if (leading || opensBlock) {
        event.preventDefault();
        if (opensBlock && closesNext) {
          insert(`\n${leading}${INDENT}\n${leading}`);
          input.selectionStart = input.selectionEnd -= leading.length + 1;
        } else {
          insert(`\n${leading}${opensBlock ? INDENT : ''}`);
        }
        repaint();
        updateCursorStatus();
      }
      return;
    }

    const PAIRS = { '(': ')', '[': ']', '{': '}', '"': '"', "'": "'", '`': '`' };
    const CLOSERS = new Set(Object.values(PAIRS));

    if (PAIRS[event.key]) {
      if (input.selectionStart !== input.selectionEnd) {
        const { selectionStart, selectionEnd } = input;
        const selected = input.value.slice(selectionStart, selectionEnd);
        event.preventDefault();
        insert(event.key + selected + PAIRS[event.key]);
        input.selectionStart = selectionStart + 1;
        input.selectionEnd = selectionStart + 1 + selected.length;
        repaint();
        return;
      }

      const next = input.value[input.selectionStart] || '';
      const isQuote = ['"', "'", '`'].includes(event.key);
      if (!isQuote || /[\s>)\]},;]|^$/.test(next)) {
        event.preventDefault();
        insert(event.key + PAIRS[event.key]);
        input.selectionStart = input.selectionEnd = input.selectionStart - 1;
        repaint();
        return;
      }
    }

    if (CLOSERS.has(event.key)
      && input.selectionStart === input.selectionEnd
      && input.value[input.selectionStart] === event.key) {
      event.preventDefault();
      input.selectionStart = input.selectionEnd = input.selectionStart + 1;
      updateCursorStatus();
      return;
    }

    if (event.key === 'Backspace' && input.selectionStart === input.selectionEnd) {
      const before = input.value[input.selectionStart - 1];
      const after = input.value[input.selectionStart];
      if (PAIRS[before] && PAIRS[before] === after) {
        event.preventDefault();
        input.selectionStart -= 1;
        input.selectionEnd += 1;
        insert('');
        repaint();
        return;
      }
      const lineStart = input.value.lastIndexOf('\n', input.selectionStart - 1) + 1;
      const prefix = input.value.slice(lineStart, input.selectionStart);
      if (prefix.length > 0 && /^ +$/.test(prefix) && prefix.length % INDENT.length === 0) {
        event.preventDefault();
        input.selectionStart -= INDENT.length;
        insert('');
        repaint();
      }
    }
  });

  function insert(text) {
    input.focus();
    if (!document.execCommand || !document.execCommand('insertText', false, text)) {
      const { selectionStart, selectionEnd, value: currentValue } = input;
      input.value = currentValue.slice(0, selectionStart) + text + currentValue.slice(selectionEnd);
      input.selectionStart = input.selectionEnd = selectionStart + text.length;
    }
    emit();
  }

  function indent() {
    transformSelectedLines((line) => INDENT + line);
  }

  function outdent() {
    transformSelectedLines((line) => line.replace(new RegExp(`^( {1,${INDENT.length}}|\t)`), ''));
  }

  function selectedLineRange() {
    const { selectionStart, selectionEnd, value: currentValue } = input;
    const start = currentValue.lastIndexOf('\n', selectionStart - 1) + 1;
    const endIndex = currentValue.indexOf('\n', selectionEnd);
    return { start, end: endIndex === -1 ? currentValue.length : endIndex };
  }

  function transformSelectedLines(transform) {
    const { start, end } = selectedLineRange();
    const block = input.value.slice(start, end);
    const transformed = block.split('\n').map(transform).join('\n');

    input.selectionStart = start;
    input.selectionEnd = end;
    insert(transformed);
    input.selectionStart = start;
    input.selectionEnd = start + transformed.length;
    repaint();
    updateCursorStatus();
  }

  function toggleComment() {
    const syntax = LINE_COMMENT[current.language] || LINE_COMMENT.javascript;
    const { start, end } = selectedLineRange();
    const block = input.value.slice(start, end);

    if (syntax.line) {
      const lines = block.split('\n');
      const meaningful = lines.filter((line) => line.trim());
      const allCommented = meaningful.length > 0
        && meaningful.every((line) => line.trimStart().startsWith(syntax.line));
      transformSelectedLines((line) => {
        if (!line.trim()) return line;
        if (allCommented) return line.replace(new RegExp(`^(\\s*)${escapeRegExp(syntax.line)} ?`), '$1');
        return line.replace(/^(\s*)/, `$1${syntax.line} `);
      });
      return;
    }

    const [open, close] = syntax.block;
    const trimmed = block.trim();
    const wrapped = trimmed.startsWith(open) && trimmed.endsWith(close);
    const next = wrapped
      ? block.replace(open, '').replace(new RegExp(`${escapeRegExp(close)}\\s*$`), '').trim()
      : `${open} ${block} ${close}`;

    input.selectionStart = start;
    input.selectionEnd = end;
    insert(next);
    repaint();
    updateCursorStatus();
  }

  function moveLines(direction) {
    const { start, end } = selectedLineRange();
    const text = input.value;
    const block = text.slice(start, end);

    if (direction < 0) {
      if (start === 0) return;
      const previousStart = text.lastIndexOf('\n', start - 2) + 1;
      const previous = text.slice(previousStart, start - 1);
      input.selectionStart = previousStart;
      input.selectionEnd = end;
      insert(`${block}\n${previous}`);
      input.selectionStart = previousStart;
      input.selectionEnd = previousStart + block.length;
    } else {
      if (end >= text.length) return;
      const nextEnd = text.indexOf('\n', end + 1);
      const nextStop = nextEnd === -1 ? text.length : nextEnd;
      const next = text.slice(end + 1, nextStop);
      input.selectionStart = start;
      input.selectionEnd = nextStop;
      insert(`${next}\n${block}`);
      const shifted = start + next.length + 1;
      input.selectionStart = shifted;
      input.selectionEnd = shifted + block.length;
    }
    repaint();
    updateCursorStatus();
  }

  function duplicateLines() {
    const { start, end } = selectedLineRange();
    const block = input.value.slice(start, end);
    input.selectionStart = input.selectionEnd = end;
    insert(`\n${block}`);
    input.selectionStart = end + 1;
    input.selectionEnd = end + 1 + block.length;
    repaint();
    updateCursorStatus();
  }

  repaint();
  updateCursorStatus();

  return {
    element: root,
    textarea: input,

    get language() {
      return current.language;
    },

    get path() {
      return current.path;
    },

    get value() {
      return input.value;
    },

    set value(next) {
      input.value = next ?? '';
      repaint();
      updateCursorStatus();
    },

    setValue(next) {
      this.value = next;
    },

    setModel({ path: nextPath = '', language: nextLanguage = 'html', value: nextValue = '', state } = {}) {
      current.path = nextPath;
      current.language = nextLanguage;
      current.lines = -1;
      input.value = nextValue ?? '';
      input.setAttribute('aria-label', nextPath ? `${nextPath} editor` : `${nextLanguage} editor`);
      repaint();

      const selection = Math.min(state?.selectionStart ?? 0, input.value.length);
      input.selectionStart = selection;
      input.selectionEnd = Math.min(state?.selectionEnd ?? selection, input.value.length);
      scroll.scrollTop = state?.scrollTop ?? 0;
      scroll.scrollLeft = state?.scrollLeft ?? 0;
      updateCursorStatus();
    },

    getState() {
      return {
        selectionStart: input.selectionStart,
        selectionEnd: input.selectionEnd,
        scrollTop: scroll.scrollTop,
        scrollLeft: scroll.scrollLeft,
      };
    },

    focus() {
      input.focus();
    },

    setReadOnly(flag) {
      input.readOnly = flag;
      root.classList.toggle('editor--readonly', Boolean(flag));
    },

    onStatus(listener) {
      statusListeners.add(listener);
      listener({ ...status });
      return () => statusListeners.delete(listener);
    },

    getStatus() {
      return { ...status };
    },

    openFind: find.open,
    refresh: repaint,
    flush: () => notifyChange.flush(input.value),

    destroy() {
      notifyChange.cancel();
      statusListeners.clear();
      find.destroy();
    },
  };
}

function escapeRegExp(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function createFindBar(input, repaint) {
  const field = el('input.input.input--sm', {
    type: 'search',
    placeholder: t('workspace.findPlaceholder'),
    'aria-label': t('workspace.find'),
    spellcheck: 'false',
  });
  const count = el('span.xs.dim.tnum', { text: '0/0' });

  let matches = [];
  let index = -1;

  const element = el('div.editor__find', { hidden: true }, [
    icon('search', 14),
    field,
    count,
    el('button.btn.btn--ghost.btn--icon.btn--sm', {
      type: 'button', 'aria-label': t('workspace.findPrevious'), onclick: () => step(-1),
    }, icon('chevronUp', 14)),
    el('button.btn.btn--ghost.btn--icon.btn--sm', {
      type: 'button', 'aria-label': t('workspace.findNext'), onclick: () => step(1),
    }, icon('chevronDown', 14)),
    el('button.btn.btn--ghost.btn--icon.btn--sm', {
      type: 'button', 'aria-label': t('app.close'), onclick: () => close(),
    }, icon('x', 14)),
  ]);

  function scan() {
    const needle = field.value;
    matches = [];
    if (needle) {
      const haystack = input.value.toLowerCase();
      const lower = needle.toLowerCase();
      let at = haystack.indexOf(lower);
      while (at !== -1 && matches.length < 2000) {
        matches.push(at);
        at = haystack.indexOf(lower, at + Math.max(1, lower.length));
      }
    }
    if (index >= matches.length) index = matches.length - 1;
    count.textContent = `${matches.length ? index + 1 : 0}/${matches.length}`;
  }

  function step(direction) {
    scan();
    if (matches.length === 0) return;
    index = (index + direction + matches.length) % matches.length;
    const at = matches[index];
    input.focus();
    input.setSelectionRange(at, at + field.value.length);
    count.textContent = `${index + 1}/${matches.length}`;
  }

  on(field, 'input', () => { index = -1; scan(); });
  on(field, 'keydown', (event) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      step(event.shiftKey ? -1 : 1);
    }
    if (event.key === 'Escape') {
      event.preventDefault();
      close();
    }
  });

  function open() {
    element.hidden = false;
    const selected = input.value.slice(input.selectionStart, input.selectionEnd);
    if (selected && !selected.includes('\n')) field.value = selected;
    index = -1;
    scan();
    field.focus();
    field.select();
  }

  function close() {
    element.hidden = true;
    input.focus();
    repaint();
  }

  return {
    element,
    open,
    close,
    refresh: () => { if (!element.hidden) scan(); },
    destroy: () => { matches = []; },
  };
}

export function editorStatusBar(editor) {
  const position = el('span.tnum');
  const counts = el('span.tnum');
  const languageLabel = el('span.editor-status__lang');
  const bar = el('div.editor-status', {}, [
    languageLabel,
    position,
    el('span.grow'),
    counts,
  ]);

  editor.onStatus((status) => {
    languageLabel.textContent = editor.language.toUpperCase();
    position.textContent = status.selected
      ? `${status.line}:${status.column} (${status.selected})`
      : `${status.line}:${status.column}`;
    counts.textContent = `${t('workspace.lines', { n: status.lines })} · ${t('workspace.chars', { n: status.characters })}`;
  });

  return bar;
}
