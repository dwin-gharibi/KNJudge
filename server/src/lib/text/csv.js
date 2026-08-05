'use strict';

const DEFAULT_LIMITS = Object.freeze({
  maxRows: 5000,
  maxColumns: 60,
  maxCellLength: 2000,
});

function parseRows(text, limits = {}) {
  const { maxRows, maxColumns, maxCellLength } = { ...DEFAULT_LIMITS, ...limits };

  let input = String(text || '');
  if (input.charCodeAt(0) === 0xfeff) input = input.slice(1);

  const rows = [];
  let row = [];
  let cell = '';
  let quoted = false;
  let index = 0;

  const endCell = () => {
    if (cell.length > maxCellLength) cell = cell.slice(0, maxCellLength);
    row.push(cell);
    cell = '';
    if (row.length > maxColumns) throw new Error(`a row has more than ${maxColumns} columns`);
  };
  const endRow = () => {
    endCell();
    if (!(row.length === 1 && row[0] === '')) rows.push(row);
    row = [];
    if (rows.length > maxRows) throw new Error(`more than ${maxRows} rows`);
  };

  while (index < input.length) {
    const character = input[index];

    if (quoted) {
      if (character === '"') {
        if (input[index + 1] === '"') { cell += '"'; index += 2; continue; }
        quoted = false;
        index += 1;
        continue;
      }
      cell += character;
      index += 1;
      continue;
    }

    if (character === '"' && cell === '') { quoted = true; index += 1; continue; }
    if (character === ',') { endCell(); index += 1; continue; }
    if (character === '\r') {
      endRow();
      index += input[index + 1] === '\n' ? 2 : 1;
      continue;
    }
    if (character === '\n') { endRow(); index += 1; continue; }

    cell += character;
    index += 1;
  }

  if (cell !== '' || row.length > 0) endRow();

  return rows;
}

function parseCsv(text, { required = [], known = null, ...limits } = {}) {
  const errors = [];
  let rows;
  try {
    rows = parseRows(text, limits);
  } catch (error) {
    return { rows: [], headers: [], errors: [{ line: 0, message: error.message }] };
  }

  if (rows.length === 0) {
    return { rows: [], headers: [], errors: [{ line: 0, message: 'the file is empty' }] };
  }

  const headers = rows[0].map((header) => header.trim().toLowerCase().replace(/\s+/g, ''));

  for (const column of required) {
    if (!headers.includes(column)) {
      errors.push({ line: 1, message: `a "${column}" column is required; found: ${headers.join(', ') || '(none)'}` });
    }
  }
  if (known) {
    const unknown = headers.filter((header) => header && !known.includes(header));
    if (unknown.length > 0) {
      errors.push({ line: 1, message: `unrecognised column(s): ${unknown.join(', ')}` });
    }
  }
  if (errors.length > 0) return { rows: [], headers, errors };

  const parsed = [];
  for (let index = 1; index < rows.length; index += 1) {
    const line = index + 1;
    const cells = rows[index];
    if (cells.every((cell) => cell.trim() === '')) continue;

    const record = { __line: line };
    headers.forEach((header, column) => {
      if (header) record[header] = (cells[column] ?? '').trim();
    });
    parsed.push(record);
  }

  return { rows: parsed, headers, errors };
}

function looksLikeFormula(value) {
  return /^[=+\-@\t\r]/.test(value);
}

function escapeCell(value) {
  let cell = value === null || value === undefined ? '' : String(value);

  if (looksLikeFormula(cell)) cell = `'${cell}`;

  if (/[",\r\n]/.test(cell)) return `"${cell.replace(/"/g, '""')}"`;
  return cell;
}

function toCsv(headers, rows, { bom = true } = {}) {
  const lines = [headers.map(escapeCell).join(',')];

  for (const row of rows) {
    const cells = Array.isArray(row) ? row : headers.map((header) => row[header]);
    lines.push(cells.map(escapeCell).join(','));
  }

  const body = `${lines.join('\r\n')}\r\n`;
  return bom ? `﻿${body}` : body;
}

module.exports = { parseCsv, parseRows, toCsv, escapeCell, looksLikeFormula };
