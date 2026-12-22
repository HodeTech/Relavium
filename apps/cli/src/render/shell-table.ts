import type { CliIo } from '../process/io.js';
import { sanitizeInline } from './sanitize.js';
import { displayWidth, padTo } from './tui/viewport.js';

export function reportColumns(io: CliIo) {
  const columns = io.nativeStdout?.columns ?? Number(io.env['COLUMNS']);
  return Number.isSafeInteger(columns) && columns > 0 ? Math.min(300, columns) : 80;
}

/** A streaming table. Mask sensitive data before passing fields in.
 * Strip terminal controls field by field even on the stacked path.
 * A long value gets its own line and stays available to copy. */
export function shellTableLine(
  io: CliIo,
  columns: readonly (readonly [label: string, width: number])[],
  indent = '  ',
) {
  const available = reportColumns(io);
  const widths = columns.map(([label, width]) => Math.max(displayWidth(label), width));
  const fixed = displayWidth(indent) + widths.reduce((n, w) => n + w + 2, 0) - 2;
  const horizontal = fixed <= available;
  const stackedLabel = Math.max(0, ...columns.map(([label]) => displayWidth(label)));
  const line = (cells: readonly string[]) =>
    indent +
    cells
      .map((cell, i) => (i === cells.length - 1 ? cell : padTo(cell, widths[i] ?? 0)))
      .join('  ')
      .trimEnd() +
    '\n';
  let opened = false;
  return (row: readonly string[]) => {
    if (row.length !== columns.length) throw new Error('Check the number of report fields.');
    const cells = row.map(sanitizeInline);
    const flat = horizontal && cells.every((cell, i) => displayWidth(cell) <= (widths[i] ?? 0));
    if (flat) {
      const heading = opened ? '' : line(columns.map(([label]) => label));
      opened = true;
      return heading + line(cells);
    }
    opened = false;
    const rows = columns.map(([label], i) => {
      const prefix = indent + (i ? '  ' : '') + padTo(label, stackedLabel) + '  ';
      const value = cells[i] ?? '';
      return displayWidth(prefix) + displayWidth(value) <= available
        ? prefix + value
        : prefix.trimEnd() + '\n' + indent + '  ' + value;
    });
    return rows.join('\n') + '\n';
  };
}
export function shellTable(
  io: CliIo,
  columns: readonly (readonly [label: string, width: number])[],
  indent = '  ',
) {
  const line = shellTableLine(io, columns, indent);
  return (row: readonly string[]) => io.writeOut(line(row));
}

/** Wrap at field boundaries so a long revision stays copyable. */
export function shellDetails(io: CliIo, fields: readonly string[]) {
  const width = reportColumns(io);
  const rows: string[] = [];
  let row = '';
  for (const field of fields) {
    const cell = sanitizeInline(field);
    const joined = row + ' - ' + cell;
    if (row && displayWidth(joined) <= width) row = joined;
    else {
      if (row) rows.push(row);
      row = '    ' + cell;
    }
  }
  if (row) rows.push(row);
  return rows.map((value) => '\n' + value).join('');
}
