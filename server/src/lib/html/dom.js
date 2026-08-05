'use strict';

const TOKEN_LIST_ATTRIBUTES = new Set(['class', 'rel', 'ping', 'headers', 'sandbox', 'accesskey']);
const NON_RENDERED = new Set(['script', 'style', 'template', 'noscript']);

let nodeCounter = 0;

class Node {
  constructor(type) {
    this.nodeId = (nodeCounter = (nodeCounter + 1) % Number.MAX_SAFE_INTEGER);
    this.type = type;
    this.parent = null;
    this.children = [];
    this.sourceStart = 0;
    this.sourceEnd = 0;
  }

  appendChild(child) {
    child.parent = this;
    this.children.push(child);
    return child;
  }

  get elementChildren() {
    return this.children.filter((child) => child.type === 'element');
  }

  get firstElementChild() {
    return this.children.find((child) => child.type === 'element') || null;
  }

  get elementIndex() {
    if (!this.parent) return 0;
    return this.parent.elementChildren.indexOf(this);
  }

  get textContent() {
    if (this.type === 'text') return this.data;
    if (this.type === 'comment' || this.type === 'doctype') return '';
    let out = '';
    for (const child of this.children) {
      if (child.type === 'element' && NON_RENDERED.has(child.tagName)) continue;
      out += child.textContent;
    }
    return out;
  }

  get visibleText() {
    return this.textContent.replace(/\s+/g, ' ').trim();
  }

  *walk() {
    yield this;
    for (const child of this.children) yield* child.walk();
  }

  *descendants() {
    for (const child of this.children) {
      if (child.type === 'element') yield child;
      yield* child.descendants();
    }
  }

  *ancestors() {
    let current = this.parent;
    while (current) {
      yield current;
      current = current.parent;
    }
  }
}

class ElementNode extends Node {
  constructor(tagName, attributes = []) {
    super('element');
    this.tagName = tagName;
    this.attributes = new Map();
    this.selfClosing = false;
    for (const attribute of attributes) {
      if (!this.attributes.has(attribute.name)) {
        this.attributes.set(attribute.name, attribute.value === null ? '' : attribute.value);
      }
    }
  }

  hasAttribute(name) {
    return this.attributes.has(String(name).toLowerCase());
  }

  getAttribute(name) {
    const value = this.attributes.get(String(name).toLowerCase());
    return value === undefined ? null : value;
  }

  get id() {
    return this.getAttribute('id') || '';
  }

  tokenList(name = 'class') {
    const value = this.getAttribute(name);
    if (!value) return [];
    if (!TOKEN_LIST_ATTRIBUTES.has(name) && name !== 'class') return [value];
    return value.split(/\s+/).filter(Boolean);
  }

  get classList() {
    return this.tokenList('class');
  }

  hasClass(className) {
    return this.classList.includes(className);
  }

  describe() {
    const id = this.id ? `#${this.id}` : '';
    const classes = this.classList.length ? `.${this.classList.join('.')}` : '';
    return `${this.tagName}${id}${classes}`;
  }
}

class TextNode extends Node {
  constructor(data, { rawText = false } = {}) {
    super('text');
    this.data = data;
    this.rawText = rawText;
  }
}

class CommentNode extends Node {
  constructor(data) {
    super('comment');
    this.data = data;
  }

  get textContent() {
    return '';
  }
}

class DoctypeNode extends Node {
  constructor(data) {
    super('doctype');
    this.data = data;
  }

  get textContent() {
    return '';
  }
}

class DocumentNode extends Node {
  constructor() {
    super('document');
    this.diagnostics = [];
    this.stats = { elements: 0, textNodes: 0, comments: 0, truncated: false };
    this.doctype = null;
  }

  get documentElement() {
    return this.children.find((child) => child.type === 'element' && child.tagName === 'html')
      || this.children.find((child) => child.type === 'element')
      || null;
  }
}

module.exports = {
  Node,
  ElementNode,
  TextNode,
  CommentNode,
  DoctypeNode,
  DocumentNode,
  NON_RENDERED,
};
