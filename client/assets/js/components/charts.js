import { el, svg } from '../core/dom.js';
import { percent, number } from '../core/format.js';

const PADDING = { top: 12, right: 12, bottom: 26, left: 34 };

export function lineChart(points, { height = 190, max = 100, label = '' } = {}) {
  if (!points || points.length === 0) return emptyChart();

  const width = 640;
  const plotWidth = width - PADDING.left - PADDING.right;
  const plotHeight = height - PADDING.top - PADDING.bottom;
  const ceiling = Math.max(max, ...points.map((point) => point.value)) || 1;

  const x = (index) => PADDING.left + (points.length === 1
    ? plotWidth / 2
    : (index / (points.length - 1)) * plotWidth);
  const y = (value) => PADDING.top + plotHeight - (Math.max(0, value) / ceiling) * plotHeight;

  const path = points.map((point, index) => `${index === 0 ? 'M' : 'L'}${x(index).toFixed(1)},${y(point.value).toFixed(1)}`).join(' ');
  const area = `${path} L${x(points.length - 1).toFixed(1)},${(PADDING.top + plotHeight).toFixed(1)} L${x(0).toFixed(1)},${(PADDING.top + plotHeight).toFixed(1)} Z`;

  const gridLines = [0, 0.25, 0.5, 0.75, 1].map((ratio) => {
    const lineY = PADDING.top + plotHeight * (1 - ratio);
    return [
      svg('line.chart__grid-line', {
        x1: PADDING.left, y1: lineY, x2: width - PADDING.right, y2: lineY,
      }),
      svg('text.chart__axis-label', {
        x: PADDING.left - 6, y: lineY + 3, 'text-anchor': 'end',
      }, String(Math.round(ceiling * ratio))),
    ];
  });

  return el('figure', { style: { margin: 0 } }, [
    svg('svg.chart', {
      viewBox: `0 0 ${width} ${height}`,
      preserveAspectRatio: 'none',
      role: 'img',
      'aria-label': label || 'chart',
      style: 'width:100%;height:' + height + 'px',
    }, [
      svg('defs', {}, svg('linearGradient', { id: 'chart-gradient', x1: 0, y1: 0, x2: 0, y2: 1 }, [
        svg('stop', { offset: '0%', 'stop-color': 'currentColor', 'stop-opacity': 0.8 }),
        svg('stop', { offset: '100%', 'stop-color': 'currentColor', 'stop-opacity': 0 }),
      ])),
      ...gridLines.flat(),
      svg('path.chart__area', { d: area, style: 'color: var(--accent)' }),
      svg('path.chart__line', { d: path, pathLength: 1 }),
      ...points.map((point, index) => svg('circle.chart__point', {
        cx: x(index),
        cy: y(point.value),
        r: points.length > 40 ? 2 : 3.5,
        style: `animation-delay:${Math.min(900, 300 + index * (600 / Math.max(1, points.length)))}ms`,
      }, svg('title', {}, `${point.label}: ${percent(point.value)}`))),
    ]),
    el('figcaption.sr-only', {
      text: points.map((point) => `${point.label}: ${point.value}`).join(', '),
    }),
  ]);
}

export function barChart(bars, { height = 190, label = '' } = {}) {
  if (!bars || bars.length === 0) return emptyChart();

  const width = 640;
  const plotWidth = width - PADDING.left - PADDING.right;
  const plotHeight = height - PADDING.top - PADDING.bottom;
  const ceiling = Math.max(1, ...bars.map((bar) => bar.value));

  const slot = plotWidth / bars.length;
  const barWidth = Math.max(3, Math.min(42, slot * 0.66));

  const labelEvery = Math.ceil(bars.length / 12);

  return el('figure', { style: { margin: 0 } }, [
    svg('svg.chart', {
      viewBox: `0 0 ${width} ${height}`,
      preserveAspectRatio: 'none',
      role: 'img',
      'aria-label': label || 'chart',
      style: 'width:100%;height:' + height + 'px',
    }, [
      ...[0, 0.5, 1].map((ratio) => {
        const lineY = PADDING.top + plotHeight * (1 - ratio);
        return [
          svg('line.chart__grid-line', { x1: PADDING.left, y1: lineY, x2: width - PADDING.right, y2: lineY }),
          svg('text.chart__axis-label', { x: PADDING.left - 6, y: lineY + 3, 'text-anchor': 'end' },
            String(Math.round(ceiling * ratio))),
        ];
      }).flat(),
      ...bars.map((bar, index) => {
        const barHeight = (bar.value / ceiling) * plotHeight;
        const barX = PADDING.left + slot * index + (slot - barWidth) / 2;
        const barY = PADDING.top + plotHeight - barHeight;
        return svg(`rect.chart__bar${bar.variant ? `.chart__bar--${bar.variant}` : ''}`, {
          x: barX,
          y: barY,
          width: barWidth,
          height: Math.max(1, barHeight),
          style: `animation-delay:${Math.min(500, index * (400 / Math.max(1, bars.length)))}ms`,
        }, svg('title', {}, `${bar.label}: ${number(bar.value)}`));
      }),
      ...bars.map((bar, index) => (index % labelEvery === 0
        ? svg('text.chart__axis-label', {
          x: PADDING.left + slot * index + slot / 2,
          y: height - 8,
          'text-anchor': 'middle',
        }, bar.label)
        : null)).filter(Boolean),
    ]),
    el('figcaption.sr-only', { text: bars.map((bar) => `${bar.label}: ${bar.value}`).join(', ') }),
  ]);
}

export function barList(rows, { max = 100, formatValue = percent } = {}) {
  if (!rows || rows.length === 0) return emptyChart();

  const ceiling = Math.max(max, ...rows.map((row) => row.value)) || 1;

  return el('div.bar-list', {}, rows.map((row) => el('div.bar-list__row', {}, [
    el('div.bar-list__head', {}, [
      el('span.truncate', { text: row.label, title: row.label }),
      el('span.bar-list__value', { text: row.detail ? `${formatValue(row.value)} · ${row.detail}` : formatValue(row.value) }),
    ]),
    el('div.progress', {
      role: 'meter',
      'aria-valuenow': String(Math.round(row.value)),
      'aria-valuemin': '0',
      'aria-valuemax': String(Math.round(ceiling)),
      'aria-label': row.label,
    }, el(`div.progress__bar${row.variant ? `.progress__bar--${row.variant}` : ''}`, {
      style: { width: `${Math.max(0, Math.min(100, (row.value / ceiling) * 100))}%` },
    })),
  ])));
}

export function scoreDial(value, { size = 'md', label = '', color } = {}) {
  const clamped = Math.max(0, Math.min(100, Number(value) || 0));
  const dialColor = color || (clamped >= 100 ? 'var(--success)'
    : clamped >= 70 ? 'var(--accent)'
      : clamped >= 40 ? 'var(--warning)' : 'var(--danger)');

  const dial = el(`div.score-dial${size === 'sm' ? '.score-dial--sm' : ''}`, {
    style: { '--value': '0', '--dial-color': dialColor },
    role: 'meter',
    'aria-valuenow': String(Math.round(clamped)),
    'aria-valuemin': '0',
    'aria-valuemax': '100',
    'aria-label': label || `Score ${Math.round(clamped)}%`,
  }, [
    el('div.score-dial__value', { text: '0' }),
    label ? el('div.score-dial__label', { text: label }) : null,
  ]);

  const readout = dial.firstChild;
  requestAnimationFrame(() => {
    dial.style.setProperty('--value', String(clamped));
    countUp(readout, clamped);
  });

  return dial;
}

export function countUp(node, target, { duration = 900, decimals = 0 } = {}) {
  const end = Number(target) || 0;
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches || end === 0) {
    node.textContent = end.toFixed(decimals);
    return;
  }

  const started = performance.now();
  const tick = (now) => {
    const progress = Math.min(1, (now - started) / duration);
    const eased = 1 - (1 - progress) ** 3;
    node.textContent = (end * eased).toFixed(decimals);
    if (progress < 1) requestAnimationFrame(tick);
    else node.textContent = end.toFixed(decimals);
  };
  requestAnimationFrame(tick);
}

export function sparkline(values, { width = 88, height = 24 } = {}) {
  const points = (values || []).map(Number).filter(Number.isFinite);
  if (points.length < 2) return el('span.dim', { text: '—' });

  const max = Math.max(...points, 1);
  const min = Math.min(...points, 0);
  const range = max - min || 1;

  const path = points.map((value, index) => {
    const x = (index / (points.length - 1)) * (width - 2) + 1;
    const y = height - 1 - ((value - min) / range) * (height - 2);
    return `${index === 0 ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`;
  }).join(' ');

  return svg('svg', {
    width, height, viewBox: `0 0 ${width} ${height}`, 'aria-hidden': 'true',
    style: 'overflow:visible;vertical-align:middle',
  }, [
    svg('path', {
      d: path, fill: 'none', stroke: 'var(--accent)', 'stroke-width': 1.6,
      'stroke-linecap': 'round', 'stroke-linejoin': 'round',
    }),
    svg('circle', {
      cx: width - 1,
      cy: height - 1 - ((points[points.length - 1] - min) / range) * (height - 2),
      r: 2,
      fill: 'var(--accent)',
    }),
  ]);
}

function emptyChart() {
  return el('div.empty', { style: { padding: 'var(--space-8)' } },
    el('p.small.dim', { text: '—' }));
}

export function donutChart(segments, { size = 168, thickness = 22, label = '', centre } = {}) {
  const parts = (segments || []).filter((segment) => Number(segment.value) > 0);
  const total = parts.reduce((sum, segment) => sum + Number(segment.value), 0);

  if (total === 0) return emptyChart();

  const radius = (size - thickness) / 2;
  const circumference = 2 * Math.PI * radius;
  let offset = 0;

  const rings = parts.map((segment, index) => {
    const fraction = Number(segment.value) / total;
    const arc = fraction * circumference;
    const ring = svg('circle.chart__donut-arc', {
      cx: size / 2,
      cy: size / 2,
      r: radius,
      fill: 'none',
      stroke: segment.color || 'var(--accent)',
      'stroke-width': thickness,
      'stroke-dasharray': `${arc.toFixed(2)} ${(circumference - arc).toFixed(2)}`,
      'stroke-dashoffset': (-offset).toFixed(2),
      'stroke-linecap': parts.length === 1 ? 'round' : 'butt',
      style: `animation-delay:${index * 90}ms`,
    }, svg('title', {}, `${segment.label}: ${number(segment.value)} (${percent((fraction * 100).toFixed(1))})`));
    offset += arc;
    return ring;
  });

  return el('div.donut', {}, [
    el('div.donut__ring', {}, [
      svg('svg', {
        viewBox: `0 0 ${size} ${size}`,
        width: size,
        height: size,
        role: 'img',
        'aria-label': label || 'donut chart',
        style: 'transform: rotate(-90deg)',
      }, [
        svg('circle', {
          cx: size / 2, cy: size / 2, r: radius, fill: 'none',
          stroke: 'var(--bg-inset)', 'stroke-width': thickness,
        }),
        ...rings,
      ]),
      el('div.donut__centre', {}, [
        el('div.donut__total', { text: centre ?? number(total) }),
        label ? el('div.donut__label', { text: label }) : null,
      ]),
    ]),
    el('div.donut__legend', {}, parts.map((segment) => el('div.donut__legend-row', {}, [
      el('span.donut__swatch', { style: { background: segment.color || 'var(--accent)' } }),
      el('span.truncate', { text: segment.label }),
      el('span.donut__legend-value.tnum', { text: number(segment.value) }),
    ]))),
  ]);
}

export function heatmap(days, { weeks = 18, label = '' } = {}) {
  const counts = new Map((days || []).map((day) => [day.date, day.count]));

  const end = new Date();
  end.setHours(0, 0, 0, 0);
  end.setDate(end.getDate() - end.getDay() + 6);

  const cells = [];
  const total = weeks * 7;
  let max = 0;
  for (const [, count] of counts) max = Math.max(max, count);

  for (let index = total - 1; index >= 0; index -= 1) {
    const date = new Date(end);
    date.setDate(end.getDate() - index);
    const key = date.toISOString().slice(0, 10);
    const count = counts.get(key) || 0;
    cells.push({ key, count, date });
  }

  const level = (count) => {
    if (count === 0) return 0;
    if (max <= 1) return 4;
    return Math.min(4, Math.ceil((count / max) * 4));
  };

  return el('div.heatmap', { role: 'img', 'aria-label': label || 'activity calendar' }, [
    el('div.heatmap__grid', {}, cells.map((cell) => el('span.heatmap__cell', {
      dataset: { level: String(level(cell.count)) },
      title: `${cell.key}: ${number(cell.count)}`,
    }))),
    el('div.heatmap__scale', {}, [
      el('span.xs.dim', { text: 'less' }),
      ...[0, 1, 2, 3, 4].map((step) => el('span.heatmap__cell', { dataset: { level: String(step) } })),
      el('span.xs.dim', { text: 'more' }),
    ]),
  ]);
}

export function stackedBar(segments, { label = '', height = 10 } = {}) {
  const parts = (segments || []).filter((segment) => Number(segment.value) > 0);
  const total = parts.reduce((sum, segment) => sum + Number(segment.value), 0);
  if (total === 0) return el('div.stacked-bar.stacked-bar--empty', { 'aria-hidden': 'true' });

  return el('div.stacked-bar', {
    role: 'img',
    'aria-label': label || parts.map((part) => `${part.label}: ${part.value}`).join(', '),
    style: { height: `${height}px` },
  }, parts.map((segment) => el('span.stacked-bar__part', {
    style: {
      width: `${((Number(segment.value) / total) * 100).toFixed(2)}%`,
      background: segment.color || 'var(--accent)',
    },
    title: `${segment.label}: ${number(segment.value)}`,
  })));
}
