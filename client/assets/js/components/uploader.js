import { el, render } from '../core/dom.js';
import { t } from '../core/i18n.js';
import { icon } from '../core/icons.js';
import api from '../core/api.js';
import { toast } from '../core/ui.js';
import { bytes } from '../core/format.js';
import { getState } from '../core/store.js';

export function uploader({ purpose, assetId = null, accept = '.zip,application/zip', archiveOnly = true, onChange }) {
  const host = el('div.uploader');
  const input = el('input', {
    type: 'file',
    accept,
    class: 'sr-only',
    onchange: (event) => {
      const [file] = event.target.files || [];
      if (file) start(file);
      event.target.value = '';
    },
  });

  let current = assetId;
  let busy = false;

  const maxBytes = () => getState().meta?.limits?.maxUploadBytes || 8 * 1024 * 1024;

  function emit(id) {
    current = id;
    onChange?.(id);
  }

  async function start(file) {
    if (busy) return;

    if (file.size > maxBytes()) {
      toast.error(t('authoring.fileTooLarge', { limit: bytes(maxBytes()) }));
      return;
    }
    if (archiveOnly && !/\.zip$/i.test(file.name)) {
      toast.error(t('authoring.notAnArchive'));
      return;
    }

    busy = true;
    paintProgress(0, file.name);

    try {
      const asset = await api.upload(file, {
        purpose,
        onProgress: (ratio) => paintProgress(ratio, file.name),
      });
      emit(asset.id);
      await paintAsset(asset);
      toast.success(t('authoring.uploaded'));
    } catch (error) {
      toast.error(error.friendlyMessage || error.message);
      paintEmpty();
    } finally {
      busy = false;
    }
  }

  function paintEmpty() {
    render(host, input, el('button.uploader__drop', {
      type: 'button',
      onclick: () => input.click(),
      ondragover: (event) => {
        event.preventDefault();
        host.firstElementChild?.classList?.add('uploader__drop--over');
      },
      ondragleave: () => host.querySelector('.uploader__drop')?.classList.remove('uploader__drop--over'),
      ondrop: (event) => {
        event.preventDefault();
        const [file] = event.dataTransfer?.files || [];
        if (file) start(file);
      },
    }, [
      icon('upload', 22),
      el('span.uploader__label', { text: t('authoring.dropOrBrowse') }),
      el('span.uploader__limit', { text: bytes(maxBytes()) }),
    ]));
  }

  function paintProgress(ratio, filename) {
    const known = typeof ratio === 'number' && Number.isFinite(ratio);
    const percentage = known ? Math.round(ratio * 100) : null;

    render(host, input, el('div.uploader__progress', {}, [
      el('div.uploader__progress-head', {}, [
        el('span.truncate', { text: filename }),
        el('span.mono.xs', { text: known ? `${percentage}%` : t('authoring.uploading') }),
      ]),
      el('div.uploader__bar', {
        role: 'progressbar',
        'aria-label': t('authoring.uploading'),
        'aria-valuemin': '0',
        'aria-valuemax': '100',
        ...(known ? { 'aria-valuenow': String(percentage) } : {}),
      }, el('div.uploader__bar-fill', {
        class: known ? null : 'uploader__bar-fill--indeterminate',
        style: known ? { width: `${percentage}%` } : null,
      })),
    ]));
  }

  async function paintAsset(asset) {
    const entries = asset.archive?.entries || [];

    render(host, input, el('div.uploader__file', {}, [
      el('div.uploader__file-head', {}, [
        el('span.uploader__file-icon', {}, icon('archive', 18)),
        el('div.uploader__file-meta', {}, [
          el('span.uploader__file-name.truncate', { text: asset.filename }),
          el('span.xs.dim', {
            text: [
              bytes(asset.size),
              asset.archive?.entryCount ? t('authoring.entries', { n: asset.archive.entryCount }) : null,
            ].filter(Boolean).join(' · '),
          }),
        ]),
        el('div.row', { style: { gap: 'var(--space-1)' } }, [
          el('button.btn.btn--ghost.btn--sm', { type: 'button', onclick: () => input.click() }, t('authoring.replace')),
          el('button.btn.btn--ghost.btn--sm', {
            type: 'button',
            onclick: () => {
              emit(null);
              paintEmpty();
            },
          }, [icon('x', 14), t('authoring.remove')]),
        ]),
      ]),
      entries.length > 0
        ? el('ul.uploader__entries', {}, entries.slice(0, 24).map((entry) => el('li', {}, [
          el('span.mono.xs.truncate', { text: entry.name || entry.path }),
          el('span.xs.dim', { text: bytes(entry.size || 0) }),
        ])))
        : null,
      entries.length > 24
        ? el('p.xs.dim', { text: t('authoring.entries', { n: entries.length - 24 }) })
        : null,
    ]));
  }

  if (current) {
    paintEmpty();
    api.assets.get(current).then(paintAsset).catch(() => paintEmpty());
  } else {
    paintEmpty();
  }

  return {
    element: host,
    get value() {
      return current;
    },
  };
}
