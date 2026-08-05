'use strict';

const MAX_CELLS = 4_000_000;

function toLines(text) {
  const normalised = String(text ?? '').replace(/\r\n?/g, '\n');
  if (normalised === '') return [];
  const lines = normalised.split('\n');
  if (lines[lines.length - 1] === '') lines.pop();
  return lines;
}

function diffLines(before, after) {
  const left = toLines(before);
  const right = toLines(after);

  let head = 0;
  while (head < left.length && head < right.length && left[head] === right[head]) head += 1;

  let tail = 0;
  while (
    tail < left.length - head
    && tail < right.length - head
    && left[left.length - 1 - tail] === right[right.length - 1 - tail]
  ) tail += 1;

  const leftMiddle = left.slice(head, left.length - tail);
  const rightMiddle = right.slice(head, right.length - tail);

  let middle;
  let truncated = false;
  if ((leftMiddle.length + 1) * (rightMiddle.length + 1) > MAX_CELLS) {
    truncated = true;
    middle = [
      ...leftMiddle.map((text) => ({ type: 'delete', text })),
      ...rightMiddle.map((text) => ({ type: 'insert', text })),
    ];
  } else {
    middle = alignMiddle(leftMiddle, rightMiddle);
  }

  const ops = [];
  let leftLine = 0;
  let rightLine = 0;

  const push = (type, text) => {
    if (type === 'equal') {
      leftLine += 1;
      rightLine += 1;
      ops.push({ type, text, leftLine, rightLine });
    } else if (type === 'delete') {
      leftLine += 1;
      ops.push({ type, text, leftLine, rightLine: null });
    } else {
      rightLine += 1;
      ops.push({ type, text, leftLine: null, rightLine });
    }
  };

  for (let index = 0; index < head; index += 1) push('equal', left[index]);
  for (const op of middle) push(op.type, op.text);
  for (let index = left.length - tail; index < left.length; index += 1) push('equal', left[index]);

  const stats = {
    added: ops.filter((op) => op.type === 'insert').length,
    removed: ops.filter((op) => op.type === 'delete').length,
    unchanged: ops.filter((op) => op.type === 'equal').length,
  };

  return { ops, stats, truncated };
}

function alignMiddle(left, right) {
  const rows = left.length;
  const columns = right.length;

  const width = columns + 1;
  const table = new Int32Array((rows + 1) * width);

  for (let row = rows - 1; row >= 0; row -= 1) {
    for (let column = columns - 1; column >= 0; column -= 1) {
      table[row * width + column] = left[row] === right[column]
        ? table[(row + 1) * width + (column + 1)] + 1
        : Math.max(table[(row + 1) * width + column], table[row * width + (column + 1)]);
    }
  }

  const ops = [];
  let row = 0;
  let column = 0;

  while (row < rows && column < columns) {
    if (left[row] === right[column]) {
      ops.push({ type: 'equal', text: left[row] });
      row += 1;
      column += 1;
    } else if (table[(row + 1) * width + column] >= table[row * width + (column + 1)]) {
      ops.push({ type: 'delete', text: left[row] });
      row += 1;
    } else {
      ops.push({ type: 'insert', text: right[column] });
      column += 1;
    }
  }
  while (row < rows) {
    ops.push({ type: 'delete', text: left[row] });
    row += 1;
  }
  while (column < columns) {
    ops.push({ type: 'insert', text: right[column] });
    column += 1;
  }

  return ops;
}

function toHunks(ops, context = 3) {
  const interesting = ops
    .map((op, index) => (op.type === 'equal' ? -1 : index))
    .filter((index) => index !== -1);

  if (interesting.length === 0) return [];

  const hunks = [];
  let start = Math.max(0, interesting[0] - context);
  let end = Math.min(ops.length - 1, interesting[0] + context);

  for (const index of interesting.slice(1)) {
    if (index - context <= end + 1) {
      end = Math.min(ops.length - 1, index + context);
    } else {
      hunks.push({ start, end, ops: ops.slice(start, end + 1) });
      start = Math.max(0, index - context);
      end = Math.min(ops.length - 1, index + context);
    }
  }
  hunks.push({ start, end, ops: ops.slice(start, end + 1) });

  return hunks;
}

module.exports = { diffLines, toHunks, toLines };
