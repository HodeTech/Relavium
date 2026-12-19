import { classified, propagateFailure } from '../diagnostics/source.js';
import { shellTable } from '../render/shell-table.js';
import { interactiveReport } from '../process/terminal-display.js';
import { lstatSync } from 'node:fs';
import { join } from 'node:path';
import { createModelDiagnosticStore, openReadOnlyClient } from '@relavium/db';
import { resolveHomeDir } from '../config/load.js';
import { globalConfigDir } from '../config/paths.js';
import { CliError } from '../process/cli-error.js';
import { withSynchronousResource } from '../process/synchronous-resource.js';
import { diagnosticSummary, type DiagnosticRow } from '../providers/model-diagnostic.js';
import { writeRecordLines } from '../render/records.js';
import { sanitizeUntrustedInline } from '../render/sanitize.js';
import type { CommandInput, DispatchContext } from './input.js';

function readPage(ctx: DispatchContext, page: number) {
  const file = join(globalConfigDir(resolveHomeDir({})), 'history.db');
  const stat = lstatSync(file, { throwIfNoEntry: false });
  if (!stat) return { rows: [], more: false };
  if (!stat.isFile())
    throw new CliError('invalid_invocation', 'Model check history needs a regular local database.');
  return withSynchronousResource(
    ctx.invocation,
    (captureClose) => {
      const opened = openReadOnlyClient(file);
      const close = () => opened.sqlite.close();
      captureClose(close);
      return { db: opened.db, close };
    },
    ({ db }) => createModelDiagnosticStore(db).history(page - 1),
  );
}

// Deliberately project public receipt fields. The joined reservation includes
// private authority, economic inputs and other details that stay in the store.
function record(row: DiagnosticRow, nextPage: number | null) {
  const {
    provider,
    model,
    id,
    operation,
    startedAt,
    finishedAt,
    bindingRevision,
    routeKey,
    status,
    billing,
    usage,
    attempt,
  } = row;
  const counts =
    usage?.kind === 'complete' ? usage.usage : usage?.kind === 'partial' ? usage.known : undefined;
  return {
    id,
    operation,
    provider: sanitizeUntrustedInline(provider),
    model: sanitizeUntrustedInline(model),
    routeFingerprint: routeKey.slice(0, 12),
    bindingRevision,
    startedAt,
    finishedAt,
    status,
    billing,
    usage:
      usage === null
        ? null
        : {
            kind: usage.kind,
            inputTokens: counts?.inputTokens ?? null,
            outputTokens: counts?.outputTokens ?? null,
          },
    charge:
      attempt === null
        ? null
        : {
            status: attempt.status,
            unit: sanitizeUntrustedInline(attempt.unit),
            scale: attempt.scale,
            reserved: attempt.reserved,
            realized: attempt.realized,
          },
    nextPage,
  };
}

export function providerChecksCommand(input: CommandInput, ctx: DispatchContext): 0 {
  const raw = input.options['page'] ?? '1';
  if (typeof raw !== 'string' || !/^[1-9][0-9]{0,8}$/u.test(raw))
    throw new CliError('invalid_invocation', 'Use a positive page number, such as --page 2.');
  const page = Number(raw);
  let history;
  try {
    history = readPage(ctx, page);
  } catch (error) {
    classified('storage_failed', error);
    if (error instanceof CliError) throw error;
    throw propagateFailure(
      new CliError(
        'invalid_invocation',
        'Cannot read model checks. Open Home to check the local history before trying again.',
      ),
    );
  }
  const { rows, more } = history;
  const next = more ? page + 1 : null;
  const results = rows.map((row) => record(row, next));
  if (ctx.global.json) writeRecordLines(ctx.io, results);
  else {
    if (!rows.length)
      ctx.io.writeOut(
        page === 1
          ? 'No model checks recorded. Saving a key runs no test.\n'
          : 'No checks on this page. Try --page 1.\n',
      );
    const table = interactiveReport(ctx.io)
      ? shellTable(ctx.io, [
          ['Model', 24],
          ['Check', 16],
          ['Started', 24],
          ['Binding', 8],
        ])
      : undefined;
    for (const row of rows) {
      const date = new Date(row.startedAt).toJSON() ?? 'Unknown date';
      if (table) {
        table([
          sanitizeUntrustedInline(row.provider + '/' + row.model),
          row.operation,
          date,
          String(row.bindingRevision),
        ]);
        ctx.io.writeOut(
          '    Route fingerprint ' + sanitizeUntrustedInline(row.routeKey.slice(0, 12)) + '\n',
        );
      } else
        ctx.io.writeOut(
          sanitizeUntrustedInline(
            `${date} · ${row.operation} · ${row.provider}/${row.model} · route ${row.routeKey.slice(0, 12)} · binding ${row.bindingRevision}`,
          ) + '\n',
        );
      ctx.io.writeOut('  ' + sanitizeUntrustedInline(diagnosticSummary(row)) + '\n');
    }
    if (rows.some(({ status }) => status === 'pending' || status === 'unknown'))
      ctx.io.writeOut('Check the account before sending another request.\n');
    if (next !== null) ctx.io.writeOut(`More checks · relavium provider checks --page ${next}\n`);
  }
  return 0;
}
