import { el, frag } from '../core/dom.js';
import { highlight } from './highlight.js';

const SAFE_PROTOCOL = /^(https?:|mailto:|#|\/)/i;

export function renderMarkdown(source) {
  const text = String(source ?? '').replace(/\r\n?/g, '\n');
  const lines = text.split('\n');
  const blocks = [];

  let index = 0;
  while (index < lines.length) {
    const line = lines[index];

    const fence = /^```(\w*)\s*$/.exec(line.trim());
    if (fence) {
      const language = fence[1] || '';
      const body = [];
      index += 1;
      while (index < lines.length && !/^```\s*$/.test(lines[index].trim())) {
        body.push(lines[index]);
        index += 1;
      }
      index += 1;
      const code = body.join('\n');
      blocks.push(el('pre', {}, el('code', {},
        language ? highlight(code, normaliseLanguage(language)) : document.createTextNode(code))));
      continue;
    }

    const heading = /^(#{1,6})\s+(.*)$/.exec(line);
    if (heading) {
      const level = Math.min(6, heading[1].length + 1);
      blocks.push(el(`h${level}`, {}, inline(heading[2])));
      index += 1;
      continue;
    }

    if (/^\s*([-*_])(?:\s*\1){2,}\s*$/.test(line)) {
      blocks.push(el('hr'));
      index += 1;
      continue;
    }

    if (/^\s*>\s?/.test(line)) {
      const body = [];
      while (index < lines.length && /^\s*>\s?/.test(lines[index])) {
        body.push(lines[index].replace(/^\s*>\s?/, ''));
        index += 1;
      }
      blocks.push(el('blockquote', {}, renderMarkdown(body.join('\n'))));
      continue;
    }

    if (/^\s*([-*+]|\d+[.)])\s+/.test(line)) {
      const ordered = /^\s*\d+[.)]\s+/.test(line);
      const items = [];
      while (index < lines.length && /^\s*([-*+]|\d+[.)])\s+/.test(lines[index])) {
        const content = [lines[index].replace(/^\s*([-*+]|\d+[.)])\s+/, '')];
        index += 1;
        while (index < lines.length
          && lines[index].trim() !== ''
          && !/^\s*([-*+]|\d+[.)])\s+/.test(lines[index])
          && /^\s{2,}/.test(lines[index])) {
          content.push(lines[index].trim());
          index += 1;
        }
        items.push(el('li', {}, inline(content.join(' '))));
      }
      blocks.push(el(ordered ? 'ol' : 'ul', {}, items));
      continue;
    }

    if (line.trim() === '') {
      index += 1;
      continue;
    }

    const paragraph = [];
    while (index < lines.length
      && lines[index].trim() !== ''
      && !/^(#{1,6}\s|```|\s*>|\s*([-*+]|\d+[.)])\s)/.test(lines[index])) {
      paragraph.push(lines[index]);
      index += 1;
    }
    blocks.push(el('p', {}, inline(paragraph.join('\n'))));
  }

  return frag(blocks);
}

function normaliseLanguage(language) {
  const value = language.toLowerCase();
  if (value === 'js' || value === 'javascript') return 'javascript';
  if (value === 'css') return 'css';
  return 'html';
}

function inline(text) {
  const nodes = [];
  const source = String(text ?? '');
  let buffer = '';
  let index = 0;

  const flush = () => {
    if (buffer) {
      nodes.push(document.createTextNode(buffer));
      buffer = '';
    }
  };

  while (index < source.length) {
    const rest = source.slice(index);

    const code = /^`([^`]+)`/.exec(rest);
    if (code) {
      flush();
      nodes.push(el('code', { text: code[1] }));
      index += code[0].length;
      continue;
    }

    const link = /^\[([^\]]*)\]\(([^)\s]+)(?:\s+"([^"]*)")?\)/.exec(rest);
    if (link) {
      flush();
      const [, label, url, title] = link;
      if (SAFE_PROTOCOL.test(url)) {
        nodes.push(el('a', {
          href: url,
          title: title || null,
          ...(url.startsWith('http') ? { target: '_blank', rel: 'noopener noreferrer' } : {}),
        }, inline(label)));
      } else {
        nodes.push(document.createTextNode(link[0]));
      }
      index += link[0].length;
      continue;
    }

    const bold = /^(\*\*|__)(.+?)\1/.exec(rest);
    if (bold) {
      flush();
      nodes.push(el('strong', {}, inline(bold[2])));
      index += bold[0].length;
      continue;
    }

    const italic = /^(\*|_)([^*_]+?)\1/.exec(rest);
    if (italic) {
      flush();
      nodes.push(el('em', {}, inline(italic[2])));
      index += italic[0].length;
      continue;
    }

    if (source[index] === '\n') {
      flush();
      nodes.push(el('br'));
      index += 1;
      continue;
    }

    buffer += source[index];
    index += 1;
  }

  flush();
  return nodes;
}

export function prose(source) {
  return el('div.prose', {}, renderMarkdown(source));
}
