import { el } from '../core/dom.js';
import { t } from '../core/i18n.js';

const RUNNER_URL = '/sandbox/runner.html';
const CHANNEL = 'knjudge-sandbox';

let nonceCounter = 0;
const nextNonce = () => `n${Date.now().toString(36)}-${(nonceCounter += 1)}`;

export function createSandbox({ bootTimeoutMs = 8000 } = {}) {
  const frame = el('iframe.preview__frame', {
    src: RUNNER_URL,
    title: t('workspace.preview'),
    sandbox: 'allow-scripts',
    loading: 'eager',
  });

  const element = el('div.preview', {}, [
    frame,
    el('div.preview__badge', { text: 'sandbox', title: t('workspace.sandboxNote') }),
  ]);

  let booted = false;
  const bootPromise = new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      if (!booted) reject(new Error('Sandbox failed to start'));
    }, bootTimeoutMs);

    const onMessage = (event) => {
      if (event.source !== frame.contentWindow) return;
      if (event.data?.channel !== CHANNEL) return;
      if (event.data.type !== 'booted') return;
      booted = true;
      clearTimeout(timer);
      window.removeEventListener('message', onMessage);
      resolve();
    };
    window.addEventListener('message', onMessage);

    frame.addEventListener('load', () => {
      setTimeout(() => {
        if (!booted) {
          booted = true;
          clearTimeout(timer);
          window.removeEventListener('message', onMessage);
          resolve();
        }
      }, 120);
    }, { once: true });
  });

  function post(payload) {
    frame.contentWindow?.postMessage({ channel: CHANNEL, ...payload }, '*');
  }

  function waitFor(type, nonce, timeoutMs) {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        window.removeEventListener('message', onMessage);
        reject(new Error(t('errors.sandboxTimeout')));
      }, timeoutMs);

      const onMessage = (event) => {
        if (event.source !== frame.contentWindow) return;
        const data = event.data;
        if (!data || data.channel !== CHANNEL) return;
        if (data.type !== type || data.nonce !== nonce) return;
        clearTimeout(timer);
        window.removeEventListener('message', onMessage);
        resolve(data);
      };
      window.addEventListener('message', onMessage);
    });
  }

  const consoleListeners = new Set();
  const pickListeners = new Set();

  const onLiveMessage = (event) => {
    if (event.source !== frame.contentWindow) return;
    const data = event.data;
    if (!data || data.channel !== CHANNEL) return;

    if (data.type === 'console') {
      for (const listener of consoleListeners) listener({ level: data.level, text: data.text });
    }
    if (data.type === 'picked') {
      for (const listener of pickListeners) listener(data.selector);
    }
  };
  window.addEventListener('message', onLiveMessage);

  return {
    element,
    frame,
    onConsole(listener) {
      consoleListeners.add(listener);
      return () => consoleListeners.delete(listener);
    },
    onPick(listener) {
      pickListeners.add(listener);
      return () => pickListeners.delete(listener);
    },
    async setPicking(on) {
      await bootPromise;
      post({ type: 'pick', on: Boolean(on), nonce: nextNonce() });
    },
    async preview(sources, { files } = {}) {
      await bootPromise;
      post({ type: 'render', nonce: nextNonce(), mode: 'preview', sources, files });
    },
    async runTests(sources, tests, { timeoutMs } = {}) {
      await bootPromise;
      if (!Array.isArray(tests) || tests.length === 0) return [];

      const nonce = nextNonce();
      const budget = timeoutMs ?? Math.min(
        30_000,
        3000 + tests.reduce((total, test) => total + (test.config?.timeoutMs || 2000), 0),
      );

      const pending = waitFor('results', nonce, budget);
      post({ type: 'render', nonce, mode: 'test', sources, tests });

      const message = await pending;
      return Array.isArray(message.results) ? message.results : [];
    },

    async collectErrors(sources, { timeoutMs = 6000 } = {}) {
      await bootPromise;
      const nonce = nextNonce();
      const pending = waitFor('errors', nonce, timeoutMs);
      post({ type: 'render', nonce, mode: 'errors', sources });
      const message = await pending;
      return Array.isArray(message.errors) ? message.errors : [];
    },

    destroy() {
      window.removeEventListener('message', onLiveMessage);
      consoleListeners.clear();
      pickListeners.clear();
      frame.remove();
    },
  };
}

export async function collectRuntimeObservations({ sandbox, sources, tests }) {
  if (!Array.isArray(tests) || tests.length === 0) return [];

  const behaviourTests = tests.filter((test) => test.kind === 'runtime.behavior');
  const errorTests = tests.filter((test) => test.kind === 'runtime.no-errors');

  const observations = [];

  if (behaviourTests.length > 0) {
    const results = await sandbox.runTests(sources, behaviourTests);
    observations.push(...results);
  }

  if (errorTests.length > 0) {
    const errors = await sandbox.collectErrors(sources);
    for (const test of errorTests) {
      observations.push({ test: test.id, observed: {}, errors });
    }
  }

  return observations;
}
