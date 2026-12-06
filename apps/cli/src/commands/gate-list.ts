import type { LocalDbNoticeContext } from '../db/checkpoint-notice.js';
import { acquireCommandResource, type CommandLifetime } from '../process/command-lifetime.js';
import type { Db, RunHistoryReader } from '@relavium/db';

import { loadResolvedConfig } from '../config/load.js';
import { pendingParkDisplays, type PendingGate } from '../gate/pending.js';
import { CliError } from '../process/errors.js';
import { EXIT_CODES, type ExitCode } from '../process/exit-codes.js';
import type { CliIo } from '../process/io.js';
import type { GlobalOptions } from '../process/options.js';
import { writeRecordLines } from '../render/records.js';
import { openHistoryReader } from '../history/reader.js';
import { sanitizeInline, sanitizeUntrustedInline } from '../render/sanitize.js';
import { batchedStateEvents } from '../history/batched-state-events.js';
import { readPerRunOrDegrade } from '../history/per-run-read.js';

/** How many unreadable run ids the #W15-15 warning names before it elides — same bound-the-diagnostic
 *  reasoning as `logs.ts`'s `MAX_REPORTED_SKIPS`. */
const MAX_REPORTED_UNREADABLE = 8;

/** A pending gate row tagged with its run id — the listing unit (`gate list` JSON record + human line). */
type GateRow = PendingGate & { readonly runId: string };

export interface GateListCommandArgs {
  /** Optional: list the pending gates of ONE run; omitted ⇒ every paused run. */
  readonly runId?: string;
}

export interface GateListCommandDeps {
  readonly commandLifetime?: CommandLifetime;
  readonly io: CliIo;
  readonly global: GlobalOptions;
  readonly openDb?: (
    homeDir: string,
    captureClose?: (close: () => void) => void,
    noticeContext?: LocalDbNoticeContext,
  ) => { db: Db; close: () => void };
}

/**
 * The `relavium gate list [<runId>]` core (**2.I**) — list the pending human gates across all paused runs, or
 * of one run, so an operator can pick the `gateId` to pass to `relavium gate <runId> --gate <gateId>` (the
 * multi-gate discovery surface the 2.G `gate` command's `--gate` requirement points at). It rests on the SAME
 * `pendingParkDisplays` reconstruction the resume path uses, so the two cannot disagree on the FOLD (they deliberately differ on the READ — ADR-0075 makes the resume refuse a log a display still shows, so a discovery surface may list a gate `relavium gate` will decline); budget gates are
 * excluded (that is `relavium budget resume`). An unknown `runId` is an invalid invocation (exit `2`).
 * Admission-held runs retain their gates, but those gates are not available to answer while the hold remains.
 *
 * `--json` is one record per line (ADR-0049). Two shapes share that stream: a pending-gate row
 * (`{ runId, gateId, nodeId, gateType, message, expiresAt? }`) and, for a run whose event log could not be
 * read or is held, a marker (`{ runId, unavailable: 'corrupt_event_log' | 'dispatch_held' }`) — no `gateId`, so a consumer selecting gates
 * is unaffected while a careful one can tell "damaged" from "none" (#W15-15).
 */
export function gateListCommand(args: GateListCommandArgs, deps: GateListCommandDeps): ExitCode {
  const { homeDir } = loadResolvedConfig({
    cwd: deps.global.cwd,
    configPath: deps.global.configPath,
  });
  const { reader, close } = acquireCommandResource(deps.commandLifetime, (captureClose) =>
    openHistoryReader(homeDir, deps.openDb, captureClose, {
      io: deps.io,
      invocation: deps.commandLifetime?.invocation,
    }),
  );
  try {
    // Per-run isolation (`readPerRunOrDegrade`) for the no-arg ALL-RUNS form: one damaged run used to abort the
    // whole listing. With an explicit `runId` there is only one run, so degrading would silently answer "no
    // gates" for a run the user named — that must still fail loudly, and it does (the throw propagates).
    const runIds = targetRunIds(reader, args.runId);
    // The all-runs form reads every run's state events in batches; a run with no healthy batched answer falls
    // back to its own per-run read below, so a damaged run keeps the degradation it always had.
    const batched = args.runId === undefined ? batchedStateEvents(reader, runIds) : undefined;
    const rows: GateRow[] = [];
    const unreadableRunIds: string[] = [];
    const heldRunIds: string[] = [];
    const gather = (runId: string, pending: ReturnType<typeof pendingParkDisplays>): void => {
      if (pending.dispatchHold !== undefined) heldRunIds.push(runId);
      else rows.push(...pending.pendingGates.map((gate): GateRow => ({ runId, ...gate })));
    };
    for (const runId of runIds) {
      const read = () => pendingParkDisplays(reader.loadRunEvents(runId));
      if (args.runId !== undefined) {
        gather(runId, read());
        continue;
      }
      const healthy = batched?.get(runId);
      const result = readPerRunOrDegrade<ReturnType<typeof pendingParkDisplays> | undefined>(
        undefined,
        () =>
          healthy !== undefined && 'events' in healthy
            ? pendingParkDisplays(healthy.events)
            : read(),
      );
      // #W15-15: a degraded run used to contribute nothing and say nothing, so "No pending human gates."
      // covered a run whose gates had been LOST. Both output modes now name it.
      if (result.degraded) unreadableRunIds.push(runId);
      if (result.value !== undefined) gather(runId, result.value);
    }

    if (deps.global.json) {
      // One extra record per unreadable run, on the SAME one-record-per-line stream (ADR-0049). It carries no
      // `gateId`, so a consumer selecting gates is unaffected while a careful one can tell "damaged" from
      // "none". A stderr-only note (the `logs --json` precedent) would have kept stdout pure but left the
      // machine contract silently short of gates, which is the defect itself.
      writeRecordLines(deps.io, [
        ...rows,
        ...unreadableRunIds.map((runId) => ({ runId, unavailable: 'corrupt_event_log' })),
        ...heldRunIds.map((runId) => ({ runId, unavailable: 'dispatch_held' })),
      ]);
      return EXIT_CODES.success;
    }
    renderUnreadableRuns(deps.io, unreadableRunIds);
    for (const runId of heldRunIds)
      deps.io.writeOut(
        `Run ${sanitizeInline(runId)} is paused for model admission review; pending gates are not available to answer. Review closure in Home, Runs > Active (a: all).\n`,
      );
    if (rows.length > 0 || heldRunIds.length === 0) renderGateRows(deps.io, rows, args.runId);
    return EXIT_CODES.success;
  } finally {
    if (deps.commandLifetime === undefined) close();
  }
}

/**
 * Name the runs whose gates could not be read, on **stderr** so the human listing on stdout stays pipeable
 * (#W15-15). Bounded like `logs.ts`'s skipped-row note: the COUNT is the signal, the first few ids are the
 * lead. No remedy is offered because the CLI genuinely has none for a damaged row — naming the run is what
 * makes it diagnosable, and what lets a user restore just that history DB from a backup.
 */
function renderUnreadableRuns(io: CliIo, runIds: readonly string[]): void {
  if (runIds.length === 0) return;
  // SANITIZED like `legacyMediaJobHoldNotice`: a run id is a DB value with no CHECK behind it, and this is a
  // terminal write.
  const shown = runIds.slice(0, MAX_REPORTED_UNREADABLE).map((id) => sanitizeInline(id));
  const ids = runIds.length > shown.length ? `${shown.join(', ')}, …` : shown.join(', ');
  const one = runIds.length === 1;
  io.writeErr(
    `warning: ${runIds.length} run${one ? '' : 's'} could not be read, so ${one ? 'its' : 'their'} ` +
      `pending gates are NOT listed below (${ids}).\n`,
  );
}

/**
 * The run ids to scan for pending gates: every paused run (only a `paused` run can hold a pending human gate —
 * persisting a `human_gate:paused` event folds the run's status to `paused`, run-history-store applyDerived),
 * or the one requested run. An unknown requested `runId` is an invalid invocation (exit `2`).
 */
function targetRunIds(reader: RunHistoryReader, runId: string | undefined): string[] {
  if (runId === undefined) {
    return reader
      .listActiveRuns()
      .filter((run) => run.status === 'paused')
      .map((run) => run.id);
  }
  const run = reader.loadRun(runId);
  if (run === undefined) {
    throw new CliError('invalid_invocation', `no run found with id ${runId}`);
  }
  // Only a `paused` run is read (don't replay a whole event log only to find no gate); the empty result yields the
  // clear "no pending" message. `statusCommand` differs: it shows nothing for a finished run, but reads the gates of
  // a `running` one too, which a crash between a gate's authority and its pause can leave holding one.
  return run.status === 'paused' ? [run.id] : [];
}

/** Render the pending-gate rows as one terse line each (or a clear empty message scoped to the query). */
function renderGateRows(io: CliIo, rows: readonly GateRow[], runId: string | undefined): void {
  if (rows.length === 0) {
    io.writeOut(
      runId === undefined
        ? 'No pending human gates.\n'
        : `Run ${sanitizeInline(runId)} has no pending human gate.\n`,
    );
    return;
  }
  io.writeOut(`Pending human gates (${rows.length}):\n`);
  for (const row of rows) {
    // Same untrusted `human_gate:paused.message` as `status.ts` — see the note there (the `--json` rows keep it as stored).
    const message = row.message === '' ? '' : `  "${sanitizeUntrustedInline(row.message)}"`;
    // The ids are history.db values too, with no CHECK behind them, and this is a terminal write.
    io.writeOut(
      `  ${sanitizeInline(row.runId)}  ${sanitizeInline(row.gateId)}  ${row.gateType}  ` +
        `node=${sanitizeInline(row.nodeId)}${message}\n`,
    );
  }
}
