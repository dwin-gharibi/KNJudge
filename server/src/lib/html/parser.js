'use strict';

const { tokenize, VOID_ELEMENTS } = require('./tokenizer');
const { ElementNode, TextNode, CommentNode, DoctypeNode, DocumentNode } = require('./dom');

const IMPLICIT_CLOSERS = new Map([
  ['li', new Set(['li'])],
  ['dt', new Set(['dt', 'dd'])],
  ['dd', new Set(['dt', 'dd'])],
  ['p', new Set([
    'address', 'article', 'aside', 'blockquote', 'details', 'div', 'dl',
    'fieldset', 'figcaption', 'figure', 'footer', 'form', 'h1', 'h2', 'h3',
    'h4', 'h5', 'h6', 'header', 'hr', 'main', 'nav', 'ol', 'p', 'pre',
    'section', 'table', 'ul',
  ])],
  ['option', new Set(['option', 'optgroup'])],
  ['optgroup', new Set(['optgroup'])],
  ['thead', new Set(['tbody', 'tfoot'])],
  ['tbody', new Set(['tbody', 'tfoot'])],
  ['tfoot', new Set(['tbody'])],
  ['tr', new Set(['tr'])],
  ['td', new Set(['td', 'th', 'tr'])],
  ['th', new Set(['td', 'th', 'tr'])],
]);

const SELF_NESTING_FORBIDDEN = new Set(['p', 'li', 'a', 'button', 'form', 'label']);

function parseHtml(html, options = {}) {
  const maxNodes = options.maxNodes ?? 20_000;
  const document = new DocumentNode();
  const { tokens, truncated } = tokenize(html, { maxTokens: maxNodes * 3 });
  const stack = [document];
  const diagnostics = document.diagnostics;
  let nodeCount = 0;

  const top = () => stack[stack.length - 1];

  const addDiagnostic = (severity, code, message, position) => {
    if (diagnostics.length >= 200) return;
    diagnostics.push({ severity, code, message, position });
  };

  for (const token of tokens) {
    if (nodeCount >= maxNodes) {
      document.stats.truncated = true;
      addDiagnostic('warning', 'DOCUMENT_TRUNCATED',
        `Document exceeded the ${maxNodes} node limit and was truncated for grading.`, token.start);
      break;
    }

    switch (token.type) {
      case 'doctype': {
        const node = new DoctypeNode(token.data);
        node.sourceStart = token.start;
        node.sourceEnd = token.end;
        top().appendChild(node);
        if (!document.doctype) document.doctype = node;
        nodeCount += 1;
        break;
      }

      case 'comment': {
        const node = new CommentNode(token.data);
        node.sourceStart = token.start;
        node.sourceEnd = token.end;
        top().appendChild(node);
        document.stats.comments += 1;
        nodeCount += 1;
        break;
      }

      case 'text': {
        const parent = top();
        const isStructural = parent.type === 'document'
          || (parent.type === 'element' && (parent.tagName === 'html' || parent.tagName === 'head'));
        if (isStructural && token.data.trim() === '') break;

        const node = new TextNode(token.data, { rawText: Boolean(token.rawText) });
        node.sourceStart = token.start;
        node.sourceEnd = token.end;
        parent.appendChild(node);
        document.stats.textNodes += 1;
        nodeCount += 1;
        break;
      }

      case 'startTag': {
        const tagName = token.name;

        closeImplicitly(stack, tagName, addDiagnostic, token.start);

        const element = new ElementNode(tagName, token.attributes);
        element.sourceStart = token.start;
        element.sourceEnd = token.end;
        element.selfClosing = Boolean(token.selfClosing);
        top().appendChild(element);
        document.stats.elements += 1;
        nodeCount += 1;

        const isVoid = VOID_ELEMENTS.has(tagName);
        if (!isVoid && !token.selfClosing) {
          stack.push(element);
        } else if (!isVoid && token.selfClosing) {
          addDiagnostic('info', 'NON_VOID_SELF_CLOSED',
            `<${tagName} /> is treated as an open tag in HTML; only void elements may self-close.`,
            token.start);
        }
        break;
      }

      case 'endTag': {
        const tagName = token.name;
        if (VOID_ELEMENTS.has(tagName)) {
          addDiagnostic('warning', 'END_TAG_FOR_VOID',
            `</${tagName}> is not allowed: <${tagName}> is a void element.`, token.start);
          break;
        }

        let matchIndex = -1;
        for (let i = stack.length - 1; i > 0; i -= 1) {
          if (stack[i].tagName === tagName) {
            matchIndex = i;
            break;
          }
        }

        if (matchIndex === -1) {
          addDiagnostic('warning', 'UNMATCHED_END_TAG',
            `Closing tag </${tagName}> has no matching opening tag.`, token.start);
          break;
        }

        for (let i = stack.length - 1; i > matchIndex; i -= 1) {
          addDiagnostic('warning', 'UNCLOSED_ELEMENT',
            `<${stack[i].tagName}> was closed implicitly by </${tagName}>.`, stack[i].sourceStart);
        }
        stack[matchIndex].sourceEnd = token.end;
        stack.length = matchIndex;
        break;
      }

      default:
        break;
    }
  }

  for (let i = stack.length - 1; i > 0; i -= 1) {
    addDiagnostic('warning', 'UNCLOSED_ELEMENT',
      `<${stack[i].tagName}> was never closed.`, stack[i].sourceStart);
  }

  document.stats.truncated = document.stats.truncated || truncated;
  return document;
}

function closeImplicitly(stack, incomingTag, addDiagnostic, position) {
  let guard = 0;
  while (stack.length > 1 && guard < 64) {
    guard += 1;
    const current = stack[stack.length - 1];
    if (current.type !== 'element') break;

    const closers = IMPLICIT_CLOSERS.get(current.tagName);
    const closedByRule = closers?.has(incomingTag);
    const closedBySelfNesting = SELF_NESTING_FORBIDDEN.has(current.tagName) && current.tagName === incomingTag;

    if (!closedByRule && !closedBySelfNesting) break;

    if (closedBySelfNesting && !closedByRule) {
      addDiagnostic('info', 'IMPLICIT_CLOSE',
        `<${current.tagName}> cannot contain another <${incomingTag}>; the outer one was closed implicitly.`,
        position);
    }
    stack.pop();
  }
}

module.exports = { parseHtml };
