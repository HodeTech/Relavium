import { interactiveReport, terminalDisplay } from '../process/terminal-display.js';
import { shellPark } from '../render/run-result.js';
import { runWord } from '../render/run-words.js';
import type { LocalDbNoticeContext } from '../db/checkpoint-notice.js';
import { acquireCommandResource, type CommandLifetime } from '../process/command-lifetime.js';
import type { RunEvent, RunStatus } from '@relavium/shared';

import { MAX_RUN_LEASE_IDS } from '@relavium/db';
import type {
  Db,
  NativeCreditSpending,
  RunHistoryReader,
  RunRecord,
  RunStateEventsRead,
  StepRecord,
} from '@relavium/db';

import { loadResolvedConfig } from '../config/load.js';
import {
  decidedGateNodes,
  humanGateResumeHints,
  pendingParkDisplays,
  type DispatchHoldDisplay,
  type PendingGate,
  type PendingBudgetGate,
} from '../gate/pending.js';
import {
  budgetIdentifier,
  budgetPromptDetails,
  budgetPromptLabel,
  budgetResumeHints,
} from '../gate/budget.js';
import { CliError } from '../process/errors.js';
import { EXIT_CODES, type ExitCode } from '../process/exit-codes.js';
import type { CliIo } from '../process/io.js';
import type { GlobalOptions } from '../process/options.js';
import { writeRecordLines } from '../render/records.js';
import { openHistoryReader } from '../history/reader.js';
import { sanitizeInline, sanitizeUntrustedInline } from '../render/sanitize.js';
import { glyph, plainFormInForce, withGlyphForm } from '../render/tui/glyphs.js';
import { batchedStateEvents } from '../history/batched-state-events.js';
import { readPerRunOrDegrade } from '../history/per-run-read.js';
import { readRunUsageCoverage, UNVERIFIED_USAGE } from '../history/usage-coverage.js';
import { heldTerminalRunIds } from '../history/open.js';
import { readNativeCreditSpending } from '../providers/route-spend-replay.js';
import { shellTable } from '../render/shell-table.js';
import { relaviumRunCommand } from '../render/run-command-text.js';
import { formatDuration, formatNativeCreditSpending } from '../render/notation.js';

/** `relavium status [runId]` — one run, active or finished, instead of every active run (MVP-1). */
export interface StatusCommandArgs {
  readonly runId?: string;
}

export interface StatusCommandDeps {
  readonly commandLifetime?: CommandLifetime;
  readonly io: CliIo;
  readonly global: GlobalOptions;
  readonly openDb?: (
    homeDir: string,
    captureClose?: (close: () => void) => void,
    noticeContext?: LocalDbNoticeContext,
  ) => { db: Db; close: () => void };
  /** Injected in tests; production reads `~/.relavium/terminal-outbox.ndjson` through the file outbox. */
  readonly readTerminalOutbox?: (homeDir: string) => Promise<readonly RunEvent[]>;
}

/** A run in one of these already has its durable terminal; an outbox entry for it is stale, not held. */
const TERMINAL_STATUSES: ReadonlySet<RunStatus> = new Set<RunStatus>([
  'completed',
  'failed',
  'cancelled',
]);

interface ActiveRunStatus {
  readonly park?: ReturnType<typeof shellPark>;
  readonly nativeCredits: readonly NativeCreditSpending[];
  readonly run: RunRecord;
  readonly usage: ReturnType<typeof readRunUsageCoverage>;
  readonly usageUnavailable: boolean;
  /** `true` when this run's terminal is held in the outbox — its outcome is known but not yet durable. */
  readonly terminalHeld: boolean;
  readonly steps: readonly StepRecord[];
  readonly pendingGates: readonly PendingGate[];
  readonly pendingBudgetGates: readonly PendingBudgetGate[];
  readonly dispatchHold?: DispatchHoldDisplay;
  /** The nodes whose human gate was decided, read from the log (empty when it could not be read). */
  readonly decidedGateNodes: ReadonlySet<string>;
  /** `true` when this run's event log could not be read, so `pendingGates` is a stand-in (#W15-15). */
  readonly gatesUnavailable: boolean;
}

/**
 * The `relavium status` core (**2.I**) — show the active/paused runs (`listActiveRuns`) and each run's per-node
 * step status (`loadStepExecutions`). For a run paused at a human gate it also surfaces the pending `gateId`(s)
 * with gate type + node id, so an operator can pass the right one to `relavium gate <runId> --gate <gateId>`
 * (canonical: [commands.md](../../../docs/reference/cli/commands.md)). `--json` emits one record per run.
 * Framework-free. With a `runId` it shows that one run, active or finished; without, every active run.
 */
export async function statusCommand(
  deps: StatusCommandDeps,
  args: StatusCommandArgs = {},
): Promise<ExitCode> {
  const { homeDir } = loadResolvedConfig({
    cwd: deps.global.cwd,
    configPath: deps.global.configPath,
  });
  const { db, reader, close } = acquireCommandResource(deps.commandLifetime, (captureClose) =>
    openHistoryReader(homeDir, deps.openDb, captureClose, {
      io: deps.io,
      invocation: deps.commandLifetime?.invocation,
    }),
  );
  // Runs whose TERMINAL is held in the outbox (ADR-0078 §4/§5) — read, never drained.
  //
  // A run in that state is still `running` in the derived projection, so it appears here as an ordinary
  // active run with nothing saying its outcome is already known. Exit code 5 tells a script to read
  // `relavium status <runId>`, and a review found that instruction could never resolve on its own: status
  // itself never drains (only a later `run`, `gate`, `budget resume` or Home open does). A user who does the
  // natural thing — ask for status again — would see the same stale truth. Naming the state here is what makes
  // the documented remedy actionable.
  //
  // Only for a run that is still non-terminal. In the reconcile race (commands.md, exit 5) the reconciler's
  // `run:failed` is durable and the run's own refused terminal is ALSO held; that entry is stale, and the next
  // drain drops it rather than landing it. Calling such a run "finished, not durable yet" would be false.
  //
  // READ-ONLY, deliberately. Draining is a write that claims a run lease; a status read must not take
  // ownership of a run another process may be finishing right now.
  try {
    const held = await heldTerminalRunIds(homeDir, deps.readTerminalOutbox);
    if (!held)
      deps.io.writeErr(
        'Warning: terminal outbox unavailable; held terminal status could not be verified.\n',
      );
    const live = !deps.global.json && interactiveReport(deps.io);
    // Compare lease expiry at snapshot creation, before replay. A long read
    // cannot see a subsequent renewal or the owner's terminal event.
    const statuses = db.transaction(() => {
      const snapshotTime = Date.now();
      const runs =
        args.runId === undefined ? reader.listActiveRuns() : [requireRun(reader, args.runId)];
      // The all-runs form reads every active run's state events in batches (see gatesOf for the per-run fallback).
      const ids = runs.map((run) => run.id);
      const batched = args.runId === undefined ? batchedStateEvents(reader, ids) : undefined;
      const owned = new Set<string>();
      if (live) {
        for (let offset = 0; offset < ids.length; offset += MAX_RUN_LEASE_IDS) {
          const leases = reader.loadRunLeases(ids.slice(offset, offset + MAX_RUN_LEASE_IDS));
          for (const [id, lease] of leases) if (lease.expiresAt > snapshotTime) owned.add(id);
        }
      }
      return runs.map((run): ActiveRunStatus => {
        let steps: readonly StepRecord[] = [];
        const usage = readPerRunOrDegrade(
          {
            totalCostMicrocents: run.totalCostMicrocents,
            usageCoverage: UNVERIFIED_USAGE,
            unpricedCalls: 0,
            nodes: new Map(),
          },
          () =>
            readRunUsageCoverage(reader, run.id, (snapshot) => {
              steps = snapshot;
            }),
        );
        // A strict read's step amounts and usage fold share one SQLite snapshot. On a damaged log,
        // retain discoverable step detail with explicitly unverified coverage, never the partial fold.
        if (usage.degraded) steps = reader.loadStepExecutions(run.id);
        return {
          run,
          usage: usage.value,
          nativeCredits: readNativeCreditSpending(db, 'run', run.id),
          usageUnavailable: usage.degraded,
          terminalHeld: held?.has(run.id) === true && !TERMINAL_STATUSES.has(run.status),
          steps,
          // Native authority and companion crash prefixes can leave either active status with pending gates.
          // Per-run isolation (`readPerRunOrDegrade`): one damaged row in one run must not blank the whole list.
          // The degradation travels WITH the value (#W15-15) — an empty `pendingGates` on a damaged run would
          // otherwise read as "this run has no gates" when the truth is "its gates could not be read".
          // A FINISHED run (`status <runId>`) has nothing pending, whatever its log left open: a run cancelled or
          // failed while a gate waited never resolves that gate: `gate` / `budget resume` answer it with an exit-0
          // `nothing to resume`, and `gate list` skips it.
          ...gatesOf(
            reader,
            run,
            TERMINAL_STATUSES.has(run.status),
            batched?.get(run.id),
            owned.has(run.id),
          ),
        };
      });
    });

    if (deps.global.json) {
      writeRecordLines(deps.io, statuses.map(toJson));
      return EXIT_CODES.success;
    }

    if (statuses.length === 0) {
      deps.io.writeOut('No active runs.\n');
      return EXIT_CODES.success;
    }
    const plain = !deps.global.color || !(deps.global.terminal ?? terminalDisplay(deps.io)).unicode;
    for (const status of statuses) {
      withGlyphForm(plain, () => {
        renderRun(deps.io, status, held !== undefined);
      });
    }
    return EXIT_CODES.success;
  } finally {
    if (deps.commandLifetime === undefined) close();
  }
}

/** The run `status <runId>` names, active or finished (soft-deleted excluded), as `logs` resolves it. */
function requireRun(reader: RunHistoryReader, runId: string): RunRecord {
  const run = reader.loadRun(runId);
  if (run === undefined) {
    throw new CliError('invalid_invocation', `no run found with id ${runId}`);
  }
  return run;
}

interface RunGates {
  readonly park?: ReturnType<typeof shellPark>;
  readonly pendingGates: readonly PendingGate[];
  readonly pendingBudgetGates: readonly PendingBudgetGate[];
  readonly dispatchHold?: DispatchHoldDisplay;
  readonly decidedGateNodes: ReadonlySet<string>;
}

/**
 * Read a run's log once for its gates: what is pending, and which gates were decided. An active run may hold pending
 * gates even with a running projection (a companion crash). A finished run has nothing pending (see the call site),
 * so an unreadable log costs it only the decided-gate labels and raises no `gatesUnavailable`.
 */
function gatesOf(
  reader: RunHistoryReader,
  run: RunRecord,
  finished: boolean,
  healthy?: RunStateEventsRead,
  liveLease = false,
): RunGates & { gatesUnavailable: boolean } {
  const read = readPerRunOrDegrade<RunGates>(
    { pendingGates: [], pendingBudgetGates: [], decidedGateNodes: new Set() },
    () => {
      // A healthy batched answer serves the fold; anything else is the per-run read, with its own degradation.
      const events =
        healthy !== undefined && 'events' in healthy
          ? healthy.events
          : reader.loadRunEvents(run.id);
      const pending = finished
        ? { pendingGates: [], pendingBudgetGates: [] }
        : pendingParkDisplays(events);
      return {
        ...pending,
        park: shellPark(events, liveLease),
        decidedGateNodes: decidedGateNodes(events),
      };
    },
  );
  return { ...read.value, gatesUnavailable: !finished && read.degraded };
}

/** One active run as a machine record: identity + status + per-node steps + any pending human gates. */
function toJson(status: ActiveRunStatus): unknown {
  return {
    runId: status.run.id,
    workflowId: status.run.workflowId,
    status: status.run.status,
    totalCostMicrocents: status.usage.totalCostMicrocents,
    ...(status.nativeCredits.length === 0 ? {} : { nativeCredits: status.nativeCredits }),
    usageCoverage: status.usage.usageCoverage,
    unpricedCalls: status.usage.unpricedCalls,
    ...(status.usageUnavailable
      ? { usageUnavailable: true, usageUnavailableReason: 'unreadable_event_log' }
      : {}),
    // The run's outcome is already known and only its durable record is missing — the exit-5 state. A
    // machine consumer needs this to tell "still working" from "finished, not yet recorded".
    terminalHeld: status.terminalHeld,
    startedAt: status.run.startedAt ?? null,
    steps: status.steps.map((step) => ({
      nodeId: step.nodeId,
      nodeType: step.nodeType,
      status: step.status,
      attemptNumber: step.attemptNumber,
      startedAt: step.startedAt ?? null,
      completedAt: step.completedAt ?? null,
      durationMs: step.durationMs ?? null,
      costMicrocents: step.costMicrocents,
      usageCoverage: status.usage.nodes.get(step.nodeId) ?? UNVERIFIED_USAGE,
    })),
    // Present ONLY when the log could not be read, so a
    // careful one can tell a damaged run from a run with nothing pending (#W15-15).
    ...(status.gatesUnavailable
      ? { gatesUnavailable: true, gatesUnavailableReason: 'corrupt_event_log' }
      : {}),
    ...(status.dispatchHold === undefined ? {} : { dispatchHold: status.dispatchHold }),
    pendingBudgetGates: status.pendingBudgetGates.map((gate) => ({
      gateId: budgetIdentifier(gate.gateId),
      nodeId: budgetIdentifier(gate.nodeId),
      allowance: gate.allowance,
      ...(gate.expiresAt === undefined ? {} : { expiresAt: gate.expiresAt }),
    })),
    pendingGates: status.pendingGates.map((gate) => ({
      gateId: gate.gateId,
      nodeId: gate.nodeId,
      gateType: gate.gateType,
      message: gate.message,
      ...(gate.expiresAt === undefined ? {} : { expiresAt: gate.expiresAt }),
    })),
  };
}

/**
 * A step's human label; `--json` keeps the recorded status. No `node:completed` closes a human gate's step row,
 * though the engine marks the gate vertex completed when it is decided, so a decided gate prints `completed`. Any
 * other step still `running` under a finished run never finished: a run terminal does not close its row.
 */
function shownStepStatus(
  step: StepRecord,
  finished: boolean,
  decided: ReadonlySet<string>,
): string {
  if (step.status !== 'running') return step.status;
  if (step.nodeType === 'human_in_the_loop' && decided.has(step.nodeId)) return 'completed';
  return finished ? 'stopped' : step.status;
}

/** Render one run's status block: a header line, its per-node steps, then any pending gates. */
function renderRun(io: CliIo, status: ActiveRunStatus, outboxKnown: boolean): void {
  const live = interactiveReport(io);
  const held = live && status.terminalHeld;
  const separator = live ? '-' : '—';
  // Every identifier here is read back from history.db, so each is printed one-line with controls stripped, as
  // the gate message below is (the run path writes only validated ids, but the file is the trust boundary).
  const finished = TERMINAL_STATUSES.has(status.run.status);
  const timedOut = live && !finished && status.park?.timedOut === true;
  const inactive = held || timedOut;
  const label = live && !finished && status.park ? status.park.label : runWord(status.run.status);
  const resolveShown = () => {
    if (held) return 'finished - recording pending';
    if (live && !finished && !outboxKnown) return 'last recorded state: ' + label;
    return label;
  };
  const shown = resolveShown();
  io.writeOut(
    `run ${sanitizeInline(status.run.id)} ${separator} ${sanitizeInline(shown)} (workflow ${sanitizeInline(status.run.workflowId)})\n`,
  );
  if (status.usageUnavailable) {
    io.writeOut(
      `  ${glyph('warning')} usage coverage unavailable ${separator} this run's event log could not be read\n`,
    );
  }
  if (interactiveReport(io)) renderDuration(io, status, finished, inactive);
  for (const credit of status.nativeCredits)
    io.writeOut('  ' + formatNativeCreditSpending(credit, plainFormInForce()) + '\n');
  renderSteps(io, status, finished || inactive);
  if (status.terminalHeld) {
    // The run reads `running` because its terminal never became durable; without this line the exit-5
    // instruction ("re-check `relavium status`") has nothing to show the user on the re-check.
    io.writeOut(
      `  ${glyph('warning')} this run has FINISHED ${separator} its terminal is held in the outbox and is not durable yet.\n` +
        '    Recovery is attempted by `relavium run`, `relavium gate`, `relavium budget resume` and opening the\n' +
        '    `relavium` Home; the next one retries it.\n',
    );
  }
  if (inactive) return;
  if (
    live &&
    !outboxKnown &&
    (status.pendingGates.length || status.pendingBudgetGates.length || status.dispatchHold)
  ) {
    io.writeOut('  Gate state unconfirmed. Recheck status before deciding.\n');
    return;
  }
  if (status.gatesUnavailable) {
    // NOT silence (#W15-15). Without this line a run whose gates were lost to a damaged `run_events` row
    // rendered identically to a paused run with nothing pending — the reader's own listing being the place
    // they would come to find out which run is broken.
    io.writeOut(
      `  ${glyph('warning')} pending gates unavailable ${separator} this run's event log could not be read\n`,
    );
  }
  if (status.dispatchHold !== undefined) {
    const hold = status.dispatchHold;
    io.writeOut(
      `  ${glyph('paused')} model admission needs review ${separator} ${sanitizeInline(hold.reason)}\n` +
        `    affected nodes: ${hold.nodes.map((node) => sanitizeInline(node.nodeId)).join(', ')}\n` +
        '    Work retained; continuation is unavailable in this build. Review closure in Home, Runs > Active (a: all).\n',
    );
    return;
  }
  renderPendingGates(io, status);
}

function renderDuration(
  io: CliIo,
  status: ActiveRunStatus,
  finished: boolean,
  inactive: boolean,
): void {
  const start = Date.parse(status.run.startedAt ?? '');
  const end = finished ? Date.parse(status.run.completedAt ?? '') : Date.now();
  // Wall timestamps may be coarser than the recorded run duration.
  // Prefer the measured interval used in logs and the terminal receipt.
  const resolveElapsed = () => {
    if (status.usage.completedDurationMs !== undefined && finished && !inactive)
      return 'Duration ' + formatDuration(status.usage.completedDurationMs);
    if (Number.isSafeInteger(end - start) && end >= start && !inactive)
      return (finished ? 'Duration ' : 'Elapsed ') + formatDuration(end - start);
    return 'Duration not recorded';
  };
  const elapsed = resolveElapsed();
  const usageNotes = () => {
    if (inactive) return ['Recorded usage only'];
    if (finished) return [];
    return ['Not final'];
  };
  io.writeOut(
    '  ' +
      [
        elapsed,
        ...usageNotes(),
        ...(status.usage.summary ? [status.usage.summary.replaceAll(' · ', ' - ')] : []),
      ].join(' - ') +
      '\n',
  );
  if (finished) io.writeOut('  Inspect with ' + relaviumRunCommand('logs', status.run.id) + '\n');
}

/** One row per recorded step, or a line saying no node ran (or none has yet, on an active run). */
function renderSteps(io: CliIo, status: ActiveRunStatus, finished: boolean): void {
  if (status.steps.length === 0) {
    io.writeOut(finished ? '  (no node ran)\n' : '  (no node activity recorded yet)\n');
  }
  const row = interactiveReport(io)
    ? shellTable(io, [
        ['Node', 28],
        ['Type', 22],
        ['Status', 18],
      ])
    : undefined;
  const waiting = new Map(
    [...status.pendingGates, ...status.pendingBudgetGates].map((gate) => [
      gate.nodeId,
      !status.park?.wait && status.park?.ids.has(gate.gateId) ? 'paused' : 'waiting',
    ]),
  );
  const writeStep = (step: ActiveRunStatus['steps'][number]) => {
    // A history.db value: text SQLite keeps as text but JavaScript reads as a number past 1 ('\u30002\f') must not
    // reach the terminal raw.
    const attempt =
      Number.isSafeInteger(step.attemptNumber) && step.attemptNumber > 1
        ? ` (attempt ${step.attemptNumber})`
        : '';
    const shown = shownStepStatus(step, finished, status.decidedGateNodes);
    if (row) {
      // A waiting branch can still have live siblings. Its stored
      // running step survives the aggregate pause and the answer.
      const state = shown === 'running' ? (waiting.get(step.nodeId) ?? shown) : shown;
      row([
        step.nodeId,
        step.nodeType === 'human_in_the_loop' ? 'Human gate' : step.nodeType,
        state + attempt,
      ]);
      return;
    }
    io.writeOut(
      `  ${sanitizeInline(shown).padEnd(9)} ${sanitizeInline(step.nodeId)} [${sanitizeInline(step.nodeType)}]${attempt}\n`,
    );
  };
  for (const step of status.steps) writeStep(step);
}

/** Each pending budget gate, then each pending human gate, with the commands that continue it. */
function renderPendingGates(io: CliIo, status: ActiveRunStatus): void {
  const style = interactiveReport(io) ? 'describe' : 'commands';
  const separator = style === 'describe' ? '-' : '—';
  const waiting = (gateId: string) => {
    if (style !== 'describe' || (!status.park?.wait && status.park?.ids.has(gateId))) return false;
    io.writeOut(
      '    ' + (status.park?.wait ?? 'Pause not confirmed. Check status before deciding.') + '\n',
    );
    return true;
  };
  const renderBudgetGate = (gate: ActiveRunStatus['pendingBudgetGates'][number]) => {
    const gateId = budgetIdentifier(gate.gateId);
    io.writeOut(
      `  ${glyph('paused')} pending budget gate ${gateId} at ${budgetIdentifier(gate.nodeId)} ${separator} ${budgetPromptLabel(gate.allowance)}\n`,
    );
    for (const detail of budgetPromptDetails(gate.allowance)) io.writeOut(`    ${detail}\n`);
    if (waiting(gate.gateId)) return;
    for (const hint of budgetResumeHints(status.run.id, gate.gateId, gate.allowance, style))
      io.writeOut(`    ${hint}\n`);
  };
  for (const gate of status.pendingBudgetGates) renderBudgetGate(gate);
  for (const gate of status.pendingGates) {
    // The SAME `human_gate:paused.message` the interactive prompt sanitizes (`clack-prompter.ts`), and it is
    // `resolveTemplate(node.message_template, …)` — i.e. interpolated upstream NODE OUTPUT, the most
    // model-controlled string in the product. The TUI leaf was hardened; this command leaf was not, so a
    // pasted OSC 52 / OSC 8 / CSI payload reached the terminal intact here (G34/#57's class). It also carries
    // what an upstream node printed, so it goes through the same untrusted-text floor the TUI card uses
    // (`sanitizeUntrustedInline`: secrets masked, then controls stripped), not the controls-only `sanitizeInline`.
    // The `--json` record keeps the message as stored: that is the machine contract (ADR-0049).
    const message =
      gate.message === '' ? '' : ` ${separator} "${sanitizeUntrustedInline(gate.message)}"`;
    io.writeOut(
      `  ${glyph('paused')} pending gate ${sanitizeInline(gate.gateId)} (${gate.gateType}) at ${sanitizeInline(gate.nodeId)}${message}\n`,
    );
    // The command that continues it: a resumed run's final summary sends a gate it cannot classify here.
    if (waiting(gate.gateId)) continue;
    for (const hint of humanGateResumeHints(status.run.id, gate.gateId, gate.gateType, style))
      io.writeOut(`    ${hint}\n`);
  }
}
