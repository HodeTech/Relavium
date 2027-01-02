import { runHeadline, runContinuation, type RecordingNotice } from '../run-result.js';
import { formatProducedMedia, NODE_STATUS_ROLE } from './format.js';
import { plainFormInForce, statusCell, STATUS_WORD_WIDTH, wordOf } from './glyphs.js';
import { formatDuration, shortId } from '../notation.js';
import { receiptParts, RunReceiptText } from '../receipt-text.js';
import { displayWidth } from './viewport.js';
import { homeRailWidth } from './home-layout.js';
import { nodeSuffix } from './projection.js';
import { runFailureRows } from './run-failure.js';
import type { NodeView, RunViewState } from './run-view-model.js';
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
      live: state.summary === undefined || state.summary.outcome === 'paused',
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
    const withRunId = () => {
      const id = state.runId;
      if (!id || !/^[a-zA-Z0-9_.:-]+$/u.test(id)) return full;
      for (const label of [id, shortId(id)]) {
        if (label.length > width) continue; // ASCII only
        const row = 'run ' + label + separator + full;
        if (displayWidth(row) <= width) return row;
      }
      return full;
    };
    return withRunId();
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
export function summaryRows(parts: readonly string[], separator: string): string[] {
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
export function renderFinalSummary(state: RunViewState, notice?: RecordingNotice): string {
  const summary = state.summary;
  const separator = plainFormInForce() ? ' | ' : ' · ';
  const lines: string[] = [];

  if (notice === 'missing-terminal')
    return 'Run ended without a confirmed result. Check the run log and any external changes before retrying.\n';
  if (notice === 'taken-over') {
    const rows = ['Run belongs to another process. This view is out of date.'];
    if (state.runId !== undefined)
      rows.push(...runContinuation(state.runId, undefined, [], plainFormInForce()));
    return rows.join('\n') + '\n';
  }
  const headline =
    runHeadline(summary, separator) +
    (notice === 'unconfirmed' ? separator + 'recording unconfirmed' : '');
  const meta = [headline];
  if (summary?.durationMs !== undefined) {
    meta.push(formatDuration(summary.durationMs));
  }
  const plain = plainFormInForce();
  lines.push(...summaryRows([...meta, ...runUsage(state, plain)], separator));

  if (state.childrenSummary) lines.push(...state.childrenSummary.map((row) => sanitizeInline(row)));
  // The run id `logs`, `status` and `gate` accept (MVP-A2), with the command that continues from here.
  if (state.runId !== undefined) {
    lines.push(
      ...runContinuation(
        state.runId,
        notice === 'unconfirmed' || (state.childrenSummary && summary?.outcome === 'paused')
          ? undefined
          : summary,
        [...state.pendingHumanGates, ...state.pendingBudgetNotices],
        plain,
      ),
    );
  }

  if (state.childrenSummary && summary?.outcome === 'paused')
    lines.push('  Open the same workflow with the same inputs to continue or close it.');
  if (summary?.errorMessage !== undefined) {
    // A summary error occupies ONE structural row. Collapse line/column separators as well as terminal
    // controls, so provider/model text cannot forge a believable node-status row beneath the headline.
    // It is untrusted text (a provider or tool diagnostic), so its secret shapes are masked first.
    lines.push(`  ${sanitizeUntrustedInline(summary.errorMessage)}`);
  }

  const appendNodeResults = () => {
    for (const id of state.nodeOrder) {
      const node = state.nodes[id];
      if (node === undefined) {
        continue;
      }
      lines.push(finalNodeRow(id, node, summary, plain));
      if (node.status === 'completed' && node.nodeType === 'agent') {
        for (const line of node.deliveryLines ?? ['delivery unknown']) lines.push('    ' + line);
      }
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
  };
  appendNodeResults();

  // The workflow's outputs (MVP-A1) — bounded and sanitized by the shared formatter, last so they read as the
  // run's result rather than as one more node row.
  if (summary?.outcome === 'completed' && summary.outputs !== undefined) {
    lines.push(...formatRunOutputs(summary.outputs, '  ', state.runId, undefined, plain, notice));
  }

  // Keep the cause and next action visible even after a long list of siblings.
  lines.push(...runFailureRows(state, plain));
  return `${lines.join('\n')}\n`;
}

/** An interrupted node may have no outcome. Report the run boundary,
 * leaving the node's effects and any gate answer unspecified. */
function finalNodeRow(
  id: string,
  node: NodeView,
  summary: RunViewState['summary'],
  plain: boolean,
) {
  let role = NODE_STATUS_ROLE[node.status];
  let suffix = nodeSuffix(node, plain);
  if (
    summary &&
    (node.status === 'running' || node.status === 'retrying' || node.status === 'pending')
  ) {
    const parked = summary.outcome === 'paused';
    role = parked ? 'paused' : 'ended';
    suffix = parked ? '' : ' - no final result recorded';
  }
  return `  ${statusCell(role)} ${wordOf(role).padEnd(STATUS_WORD_WIDTH)} ${sanitizeInline(id)}${sanitizeInline(suffix)}`;
}
