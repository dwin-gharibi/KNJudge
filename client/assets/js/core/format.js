import { getIntlLocale, getLocale, t } from './i18n.js';

export function number(value, options = {}) {
  if (value === null || value === undefined || Number.isNaN(Number(value))) return '—';
  return new Intl.NumberFormat(getIntlLocale(), options).format(Number(value));
}

export function percent(value, { decimals = 1 } = {}) {
  if (value === null || value === undefined) return '—';
  const rounded = Math.round(Number(value) * 10 ** decimals) / 10 ** decimals;
  return `${number(rounded, { maximumFractionDigits: decimals })}%`;
}

export function dateTime(value, options = {}) {
  if (!value) return '—';
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  return new Intl.DateTimeFormat(getIntlLocale(), {
    dateStyle: 'medium',
    timeStyle: 'short',
    ...options,
  }).format(date);
}

export function dateOnly(value) {
  return dateTime(value, { dateStyle: 'medium', timeStyle: undefined });
}

export function relativeTime(value) {
  if (!value) return '—';
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return '—';

  const deltaSeconds = Math.round((date.getTime() - Date.now()) / 1000);
  const past = deltaSeconds <= 0;
  const seconds = Math.abs(deltaSeconds);

  if (seconds < 10) return t('app.justNow');

  const units = [
    { limit: 60, size: 1, past: 'time.secondsAgo', future: 'time.inSeconds' },
    { limit: 3600, size: 60, past: 'time.minutesAgo', future: 'time.inMinutes' },
    { limit: 86400, size: 3600, past: 'time.hoursAgo', future: 'time.inHours' },
    { limit: 2592000, size: 86400, past: 'time.daysAgo', future: 'time.inDays' },
    { limit: 31536000, size: 2592000, past: 'time.monthsAgo', future: 'time.inDays' },
    { limit: Infinity, size: 31536000, past: 'time.yearsAgo', future: 'time.inDays' },
  ];

  const unit = units.find((entry) => seconds < entry.limit);
  const amount = Math.max(1, Math.floor(seconds / unit.size));
  return t(past ? unit.past : unit.future, { n: number(amount) });
}

export function duration(ms) {
  if (ms === null || ms === undefined) return '—';
  const value = Number(ms);
  if (!Number.isFinite(value) || value < 0) return '—';
  if (value < 1000) return t('format.ms', { n: number(Math.round(value)) });
  if (value < 60_000) return t('format.seconds', { n: number(Math.round(value / 100) / 10) });

  const totalMinutes = Math.floor(value / 60_000);
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  if (hours === 0) return t('format.minutes', { n: number(minutes) });
  return t('format.hoursMinutes', { h: number(hours), m: number(minutes) });
}

export function clock(ms) {
  const total = Math.max(0, Math.floor(Number(ms) / 1000));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = total % 60;
  const pad = (n) => String(n).padStart(2, '0');
  const text = hours > 0 ? `${pad(hours)}:${pad(minutes)}:${pad(seconds)}` : `${pad(minutes)}:${pad(seconds)}`;
  return getLocale() === 'fa'
    ? text.replace(/\d/g, (digit) => '۰۱۲۳۴۵۶۷۸۹'[Number(digit)])
    : text;
}

export function bytes(value) {
  const size = Number(value) || 0;
  if (size < 1024) return `${number(size)} B`;
  if (size < 1024 * 1024) return `${number(Math.round(size / 102.4) / 10)} KB`;
  return `${number(Math.round(size / 104857.6) / 10)} MB`;
}

export function initials(name) {
  const text = String(name || '').trim();
  if (!text) return '?';
  const parts = text.split(/\s+/).filter(Boolean);
  if (parts.length === 1) return parts[0].slice(0, 1).toUpperCase();
  return (parts[0].slice(0, 1) + parts[parts.length - 1].slice(0, 1)).toUpperCase();
}

export function scoreColor(score) {
  const value = Number(score) || 0;
  if (value >= 100) return 'var(--success)';
  if (value >= 70) return 'var(--accent)';
  if (value >= 40) return 'var(--warning)';
  return 'var(--danger)';
}

export function scoreVariant(score) {
  const value = Number(score) || 0;
  if (value >= 100) return 'success';
  if (value >= 70) return 'accent';
  if (value >= 40) return 'warning';
  return 'danger';
}

export function csvCell(value) {
  const text = value === null || value === undefined ? '' : String(value);
  if (/[",\n\r]/.test(text)) return `"${text.replace(/"/g, '""')}"`;
  return text;
}

export function toCsv(rows, columns) {
  const header = columns.map((column) => csvCell(column.label)).join(',');
  const body = rows.map((row) => columns
    .map((column) => csvCell(typeof column.value === 'function' ? column.value(row) : row[column.key]))
    .join(','));
  return `﻿${[header, ...body].join('\r\n')}`;
}
