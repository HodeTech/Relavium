import { diagnosticLine, readDiagnosticLine, type DiagnosticRecord } from '@relavium/shared';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { digest, encoded, nonce } from './disk.js';
import type { Library } from './library.js';
import { check, hasLoss, MAX_WINDOW, type Recording, type Removal } from './schema.js';
import { isError, pageSize, reportText, type Evidence, type Selection } from './report.js';

function checkLine(event: DiagnosticRecord) {
  const text = diagnosticLine(event);
  check(text);
  return text;
}
function inspect(library: Library, record: Recording, visit: (record: DiagnosticRecord) => void) {
  const hash = createHash('sha256').update(encoded(record));
  let count = 0;
  let order = 0;
  let previousTime = 0;
  let gaps = hasLoss(record.lost);
  const inspectPart = (part: Recording['parts'][number]) => {
    const file = library.read(part);
    hash.update(encoded([part.id, file.body.length])).update(file.body);
    if (!file.intact) gaps = true;
    let start = 0;
    while (start < file.body.length) {
      const end = file.body.indexOf(10, start);
      if (end === -1) {
        gaps = true;
        break;
      }
      const row =
        end - start < 1024 ? readDiagnosticLine(file.body.toString('utf8', start, end)) : undefined;
      start = end + 1;
      if (!row || row.order <= order) {
        gaps = true;
        continue;
      }
      const at = Date.parse(row.utc);
      if (row.order !== order + 1 || at < previousTime) gaps = true;
      previousTime = at;
      order = row.order;
      count++;
      visit(row);
    }
  };
  for (const part of record.parts) inspectPart(part);
  const pending = library.data.pending;
  if (order !== record.order || (pending?.kind === 'log' && pending.recording === record.id))
    gaps = true;
  const unconfirmed = !record.closed;
  return { stamp: hash.digest('hex'), gaps, unconfirmed, count };
}

export function collection(lib: Library) {
  const logs = lib.data.recordings
    .map((rec) => ({
      id: rec.id,
      at: rec.last,
      bytes: rec.parts.reduce((sum, p) => sum + p.bytes, 0),
      closed: lib.isClosed(rec),
      unconfirmed: !rec.closed,
      lost: rec.lost,
    }))
    .sort((a, b) => b.at - a.at);
  const reports = lib.data.reports
    .map((r) => ({ name: r.name, at: r.at, bytes: r.bytes }))
    .sort((a, b) => b.at - a.at);
  return { logs, reports, uncertain: !!(lib.data.pending || lib.data.removing) };
}

export function incidents(lib: Library, id: string, offset: number) {
  const rec = lib.recording(id);
  // Keep only a fixed-size page while validating the complete recording.
  let latest: DiagnosticRecord | undefined;
  const page: DiagnosticRecord[] = [];
  let n = 0;
  const details = inspect(lib, rec, (event) => {
    if (isError(event)) latest = event;
    // Use a circular buffer for the last page in the usual case.
    if (offset === 0) page[n % pageSize] = event;
    else {
      // On an intact sequence the committed last ordinal predicts
      // the count. Keep at most one page during the validation pass.
      const rank = rec.order - 1 - n;
      if (rank >= offset && rank < offset + pageSize) page.push(event);
    }
    n++;
  });
  const total = details.count;
  if (offset > 0 && total !== rec.order) {
    // Gaps can change the rank. Revalidate only when the count differs.
    page.length = 0;
    let index = 0;
    const again = inspect(lib, rec, (event) => {
      const rank = total - 1 - index++;
      if (rank >= offset && rank < offset + pageSize) page.push(event);
    });
    check(again.stamp === details.stamp, 'changed');
  }
  page.sort((a, b) => b.order - a.order);
  return { ...details, latest: latest ? checkLine(latest) : null, lines: page.map(checkLine) };
}

export function preview(
  lib: Library,
  selected: Selection,
  stamp: string,
  name = 'support-' + nonce() + '.txt',
) {
  const record = lib.recording(selected.recording);
  const before: DiagnosticRecord[] = [];
  const chosen: DiagnosticRecord[] = [];
  let anchor: DiagnosticRecord | undefined;
  const half = Math.floor((MAX_WINDOW - 1) / 2);
  const retainBefore = (event: DiagnosticRecord) => {
    if (
      selected.scope === 'window' ||
      (selected.scope === 'operation' &&
        event.operation !== undefined &&
        event.operation === selected.operation)
    ) {
      before.push(event);
      if (before.length > half) before.shift();
    }
  };
  const chooseAnchor = (event: DiagnosticRecord) => {
    anchor = event;
    const at = Date.parse(event.utc);
    if (selected.scope === 'window')
      chosen.push(...before.filter((r) => Math.abs(at - Date.parse(r.utc)) <= 30000));
    if (selected.scope === 'operation') {
      check(event.operation !== undefined && event.operation === selected.operation, 'invalid');
      chosen.push(...before);
    }
    chosen.push(event);
  };
  const details = inspect(lib, record, (event) => {
    if (event.order < selected.order) return retainBefore(event);
    if (event.order === selected.order) return chooseAnchor(event);
    if (anchor && chosen.length < MAX_WINDOW) {
      if (selected.scope === 'operation' && event.operation === anchor.operation)
        chosen.push(event);
      if (
        selected.scope === 'window' &&
        Math.abs(Date.parse(event.utc) - Date.parse(anchor.utc)) <= 30000
      )
        chosen.push(event);
    }
  });
  check(anchor && stamp === details.stamp, 'changed');
  const output: Evidence = {
    lines: chosen.map(checkLine),
    environment: selected.environment,
    gaps: details.gaps,
    unconfirmed: details.unconfirmed,
    omitted: details.count - chosen.length,
  };
  const text = reportText(output);
  check(!lib.tx.read(true, name, false), 'changed');
  return {
    name,
    path: join(lib.tx.target.path, name),
    bytes: Buffer.byteLength(text),
    output,
    text,
  };
}

export function removal(lib: Library, item: Removal) {
  const target = lib.tx.target;
  if (item.kind === 'report') {
    const file = lib.report(item.item);
    check(lib.read(file).intact, 'changed');
    return {
      path: join(target.path, file.name),
      at: file.at,
      bytes: file.bytes,
      stamp: digest(encoded([target, file])),
    };
  }
  const record = lib.recording(item.item);
  check(lib.isClosed(record), 'closed');
  for (const file of record.parts) check(lib.read(file).intact, 'changed');
  return {
    path: target.path,
    at: record.last,
    bytes: record.parts.reduce((n, p) => n + p.bytes, 0),
    stamp: digest(encoded([target, record])),
  };
}
