'use strict';

function prefixOf(layer) {
  if (layer.regexp?.fast_slash) return '';

  const source = layer.regexp?.source || '';
  const match = source.match(/^\^((?:\\\/|[^\\])*?)\\\/\?\(\?=/);
  if (!match) return '';

  return match[1]
    .replace(/\\\//g, '/')
    .replace(/\\\./g, '.');
}

function listRoutes(app) {
  const found = new Set();

  const walk = (stack, prefix) => {
    for (const layer of stack || []) {
      if (layer.route) {
        const full = `${prefix}${layer.route.path}`.replace(/\/{2,}/g, '/') || '/';
        for (const method of Object.keys(layer.route.methods)) {
          if (method === '_all') continue;
          found.add(`${method.toUpperCase()} ${full}`);
        }
      } else if (layer.handle?.stack) {
        walk(layer.handle.stack, prefix + prefixOf(layer));
      }
    }
  };

  walk(app._router?.stack, '');

  return [...found].sort().map((entry) => {
    const [method, path] = entry.split(' ');
    return { method, path };
  });
}

function samePath(a, b) {
  const normalise = (path) => path.replace(/:[A-Za-z0-9_]+/g, ':x').replace(/\/+$/, '') || '/';
  return normalise(a) === normalise(b);
}

module.exports = { listRoutes, samePath };
