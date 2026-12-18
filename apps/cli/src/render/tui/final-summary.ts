import { RUN_WORD } from '../run-words.js';
import { formatProducedMedia, NODE_STATUS_ROLE } from './format.js';
import { plainFormInForce, statusCell, STATUS_WORD_WIDTH, wordOf } from './glyphs.js';
import { formatDuration, shortId } from '../notation.js';
import { receiptParts, RunReceiptText } from '../receipt-text.js';
import { displayWidth } from './viewport.js';
import { homeRailWidth } from './home-layout.js';
import { nodeSuffix } from './projection.js';
import { runFailureRows } from './run-failure.js';
import type { RunViewState } from './run-view-model.js';
import { resumeCommandBase } from '../../gate/budget.js';
import { displayRunId, relaviumRunCommand } from '../../home/hosted-run-terminal.js';
import { formatRunOutputs } from '../run-outputs.js';
import { sanitizeInline, sanitizeUntrustedInline } from '../sanitize.js';

const emptyReceipts = new RunReceiptText().snapshot();
const grouped = new Intl.NumberFormat('en-US');

/** Completed steps omit failed attempts, retries and cache meters. Only
 * show those separate counters as a fallback, never as receipt totals. */
function runUsage(state: RunViewState, plain: boolean): string[] {
  const receipts = state.receipts ?? emptyReceipts;
  const parts = receiptParts(
    receipts,
    state.usageCoverage,
    state.summary?.totalCostMicrocents ??
      (state.cumulativeCostMicrocents > 0 || state.receipts
        ? state.cumulativeCostMicrocents
        : undefined),
    state.unpricedCalls ?? 0,
    {
      gap: state.gapDetected,
      live: state.summary === undefined,
    },
  );
  const steps = state.summary?.totalTokens;
  if (
    steps &&
    !receipts.settled.calls &&
    !receipts.partial.calls &&
    [steps.input, steps.output].every((n) => Number.isSafeInteger(n) && n >= 0) &&
    (steps.input > 0 || steps.output > 0)
  ) {
    parts[0] =
      'Completed steps ' +
      grouped.format(steps.input) +
      ' in / ' +
      grouped.format(steps.output) +
      ' out';
  }
  return plain ? parts.map((part) => part.replaceAll(' · ', ' | ')) : parts;
}

/** Keep the coverage facts together. Remove the estimate before shortening
 * a warning. Treat a run identifier as an optional label, never a prefix
 * able to push the accounting row past the right edge. */
export function runFooter(state: RunViewState, width: number, plain: boolean): string {
  const parts = runUsage(state, plain);
  const separator = plain ? ' | ' : ' · ';
  const full = parts.join(separator);
  if (displayWidth(full) <= width) {
    const id = state.runId;
    if (!id || !/^[a-zA-Z0-9_.:-]+$/u.test(id)) return full;
    for (const label of [id, shortId(id)]) {
      if (label.length > width) continue; // ASCII only
      const row = 'run ' + label + separator + full;
      if (displayWidth(row) <= width) return row;
    }
    return full;
  }
  const coverage = state.usageCoverage;
  const warnings = [];
  if (coverage?.unverified !== false) warnings.push('unverified');
  if (coverage?.pendingInvocations) warnings.push('pending');
  if (coverage?.unknownCalls) warnings.push('unknown');
  if (state.gapDetected || (state.receipts && !state.receipts.hasBasis && !warnings.length))
    warnings.push('incomplete');
  if (Math.max(state.unpricedCalls ?? 0, state.receipts?.unpriced ?? 0))
    warnings.push('price unknown');
  const short = [parts[0], ...warnings].join(separator);
  if (displayWidth(short) <= width) return short;
  const warning = 'Usage ' + warnings.join(', ');
  if (warnings.length && displayWidth(warning) <= width) return warning;
  return ['Usage incomplete', 'Incomplete', ''].find((text) => displayWidth(text) <= width) ?? '';
}

/** The scrollback summary has no terminal width. Keep every estimate with
 * its label and every warning intact at the smallest supported width. */
function summaryRows(parts: readonly string[], separator: string): string[] {
  const rows: string[] = [];
  const width = homeRailWidth(80);
  for (const part of parts) {
    const last = rows.at(-1);
    if (last !== undefined && displayWidth(last + separator + part) <= width)
      rows[rows.length - 1] = last + separator + part;
    else rows.push(part);
  }
  return rows;
}

/**
 * Render the **persistent** final summary the `ink` renderer writes after it unmounts (workstream **2.E**).
 * The live `ink` frames are ephemeral (re-painted in place); this plain-text block is written once to
 * stdout after unmount so it survives in the terminal scrollback. Pure (no `ink`/React) so it is unit-tested
 * directly. Plain text by design — no ANSI — so it reads correctly under `--no-color` and in a captured log.
 */
export function renderFinalSummary(state: RunViewState): string {
  const summary = state.summary;
  const separator = plainFormInForce() ? ' | ' : ' · ';
  const lines: string[] = [];

  const headline = ((): string => {
    switch (summary?.outcome) {
      case 'completed':
        return 'run ' + RUN_WORD.completed;
      case 'failed': {
        const code =
          summary.errorCode === undefined ? '' : ` (${sanitizeInline(summary.errorCode)})`;
        return `run ${RUN_WORD.failed}${code}`;
      }
      case 'cancelled':
        return 'run ' + RUN_WORD.cancelled;
      case 'paused': {
        if (summary.dispatchBlocked === true)
          return 'run ' + RUN_WORD.paused + separator + 'model admission needs review';
        const gates =
          summary.pausedGateIds === undefined || summary.pausedGateIds.length === 0
            ? ''
            : ` at gate ${summary.pausedGateIds.map(sanitizeInline).join(', ')}`;
        return `run ${RUN_WORD.paused}${gates}`;
      }
      default:
        return 'run ' + RUN_WORD.ended;
    }
  })();

  const meta = [headline];
  if (summary?.durationMs !== undefined) {
    meta.push(formatDuration(summary.durationMs));
  }
  const plain = plainFormInForce();
  lines.push(...summaryRows([...meta, ...runUsage(state, plain)], separator));

  // The run id `logs`, `status` and `gate` accept (MVP-A2), with the command that continues from here.
  if (state.runId !== undefined) {
    lines.push(...continuationLines(state, state.runId));
  }

  if (summary?.errorMessage !== undefined) {
    // A summary error occupies ONE structural row. Collapse line/column separators as well as terminal
    // controls, so provider/model text cannot forge a believable node-status row beneath the headline.
    // It is untrusted text (a provider or tool diagnostic), so its secret shapes are masked first.
    lines.push(`  ${sanitizeUntrustedInline(summary.errorMessage)}`);
  }

  for (const id of state.nodeOrder) {
    const node = state.nodes[id];
    if (node === undefined) {
      continue;
    }
    // Reuse the live view's suffix logic (one source of truth) — completed→duration, failed→error code, etc.
    const role = NODE_STATUS_ROLE[node.status];
    lines.push(
      `  ${statusCell(role)} ${wordOf(role).padEnd(STATUS_WORD_WIDTH)} ${sanitizeInline(id)}${sanitizeInline(nodeSuffix(node, plain))}`,
    );
  }

  // The run's media deliverables — the durable handle per produced artifact (never bytes), attributed to its
  // node, so they survive in the scrollback after the live frames clear (the cross-surface handle acceptance).
  if (state.producedMedia.length > 0) {
    lines.push('  produced media:');
    for (const media of state.producedMedia) {
      lines.push(
        `    ${sanitizeInline(formatProducedMedia(media))} (${sanitizeInline(media.nodeId)})`,
      );
    }
  }

  // The workflow's outputs (MVP-A1) — bounded and sanitized by the shared formatter, last so they read as the
  // run's result rather than as one more node row.
  if (summary?.outcome === 'completed' && summary.outputs !== undefined) {
    lines.push(...formatRunOutputs(summary.outputs, '  ', state.runId, undefined, plain));
  }

  // Keep the cause and next action visible even after a long list of siblings.
  lines.push(...runFailureRows(state, plain));
  return `${lines.join('\n')}\n`;
}

/**
 * The run id line, with the command that continues from the outcome: `relavium logs` for a run that ended, and for a
 * paused run the command for what it is parked on — `relavium gate` for a human gate, `relavium budget resume` for a
 * budget gate (which `gate` declines), and `relavium status` for a run parked on a media job only.
 *
 * A gate is classified only from what THIS stream announced. A resumed run (`relavium gate`, `budget resume`) re-parks
 * on the gates its engine restored from the checkpoint without announcing them again, so such a gate could be either
 * kind; `relavium status` reads the whole log and prints the command for each one.
 */
function continuationLines(state: RunViewState, runId: string): string[] {
  // The id in prose has no backtick, and a command that carries it is written only for an id the shell takes as one plain word
  // (`relaviumRunCommand`, the Home's own check): a run id comes from a stream or a database row, and a copied `relavium logs x; rm -rf ~`
  // would run its tail. A real id is a UUID, which passes both unchanged.
  const id = displayRunId(runId);
  const prefix = `  run id ${id} ${plainFormInForce() ? '-' : '—'}`;
  const status = relaviumRunCommand('status', runId);
  if (state.summary?.outcome !== 'paused') {
    return [`${prefix} replay with ${relaviumRunCommand('logs', runId)}`];
  }
  if (state.summary.dispatchBlocked === true)
    return [`${prefix} work retained; check it with ${status} before continuing`];
  const parked = state.summary.pausedGateIds ?? [];
  const budgetGates = new Set(
    state.pendingBudgetNotices.filter((gate) => gate.runId === runId).map((gate) => gate.gateId),
  );
  const humanGates = new Set(
    state.pendingHumanGates.filter((gate) => gate.runId === runId).map((gate) => gate.gateId),
  );
  const lines: string[] = [];
  if (parked.some((gateId) => humanGates.has(gateId))) {
    lines.push(`${prefix} resume with ${relaviumRunCommand('gate', runId)}`);
  }
  for (const gateId of parked.filter((parkedId) => budgetGates.has(parkedId))) {
    // The same shell-inert check the plain renderer and `status` apply before printing a copyable command.
    const command = resumeCommandBase('budget', runId, gateId);
    lines.push(
      command === undefined
        ? `${prefix} a budget gate is waiting: ${status} shows how to approve or abort it`
        : `${prefix} approve or abort the budget gate with \`${command}\` (${status} shows the amount)`,
    );
  }
  if (parked.some((gateId) => !humanGates.has(gateId) && !budgetGates.has(gateId))) {
    lines.push(
      `${prefix} ${status} shows each gate it is parked on and the command that continues it`,
    );
  } else if (lines.length === 0) {
    lines.push(`${prefix} check it with ${status}`);
  }
  return lines;
}
