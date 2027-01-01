import {
  createRunHistoryReader,
  loadRunSnapshot,
  privateInvocationDigest,
  type PrivateRunReceipt,
} from '@relavium/db';
import { isUsageCoverageComplete } from '@relavium/shared';
import { readRunUsageCoverage } from '../history/usage-coverage.js';
import { scrubLeaves } from '../render/output-masking.js';
import { redactSourceExcerpt } from '../render/sanitize.js';
import type { PrivateWork } from './private-work.js';
import { excludesInputValues, type KeptPrivateResult } from './private-results.js';
import { privateDelivery } from './private-delivery.js';

const unavailable = {
  reason:
    'Only complete, unmasked answers without original input values can be attached. Check the answer and usage.',
};

export function reviewAgentAnswer(work: PrivateWork, row: KeptPrivateResult, live: boolean) {
  const { operationId, status, text, clipped, usageComplete, transferable } = row.display;
  const selection = work.selection;
  if (
    !selection ||
    status !== 'completed' ||
    clipped ||
    !usageComplete ||
    !transferable ||
    redactSourceExcerpt(text) !== text
  )
    return unavailable;
  return selection.privateResult('agent', operationId, text, () => {
    if (work.selection !== selection) return false;
    const current = live
      ? work.result
      : work.kept.results().find((r) => r.display.operationId === operationId);
    return (
      current?.digest === row.digest &&
      current.display.operationId === operationId &&
      current.display.text === text &&
      !current.display.clipped
    );
  });
}

function unmasked(value: unknown, inputs: unknown) {
  let allowed = true;
  scrubLeaves(
    value,
    (item) => {
      if (redactSourceExcerpt(item) !== item || !excludesInputValues(item, inputs)) allowed = false;
      return item;
    },
    () => {
      allowed = false;
    },
    new Set(),
  );
  return allowed;
}

/** Only the terminal output is eligible. Do not use a prompt, step,
 * history preview or historical invocation to build an attachment. */
function workflowText(work: PrivateWork, row: PrivateRunReceipt, encoded: string) {
  const { runId } = row;
  const db = work.db;
  return db.transaction(() => {
    const { detail } = work.inspect(row);
    if (row.state !== 'entered' || detail?.status !== 'completed' || detail.outputJson !== encoded)
      return;
    const snapshot = loadRunSnapshot(db, runId);
    if (!snapshot?.privateAuthorityBindingJson) return;
    const inputs: unknown = JSON.parse(snapshot.inputJson);
    if (
      privateInvocationDigest(snapshot.privateAuthorityBindingJson, inputs) !== row.invocationDigest
    )
      return;
    const reader = createRunHistoryReader(db);
    const usage = readRunUsageCoverage(reader, runId);
    if (usage.unpricedCalls || !isUsageCoverageComplete(usage.usageCoverage)) return;
    const delivery = privateDelivery(reader, runId, encoded);
    if (delivery.warning || !delivery.verified) return;
    const outputs: unknown = JSON.parse(encoded);
    if (
      !outputs ||
      typeof outputs !== 'object' ||
      Array.isArray(outputs) ||
      !unmasked(outputs, inputs)
    )
      return;
    const values: unknown[] = Object.values(outputs);
    if (!values.length) return;
    const text = values.length === 1 && typeof values[0] === 'string' ? values[0] : encoded;
    if (!text.trim() || redactSourceExcerpt(text) !== text || !excludesInputValues(text, inputs))
      return;
    return text;
  });
}

export function reviewWorkflowAnswer(
  work: PrivateWork,
  row: PrivateRunReceipt,
  encoded: string | null,
) {
  const selection = work.selection;
  if (!selection || !encoded) return unavailable;
  try {
    const text = workflowText(work, row, encoded);
    if (!text) return unavailable;
    return selection.privateResult(
      'workflow',
      row.runId,
      text,
      () => work.selection === selection && workflowText(work, row, encoded) === text,
    );
  } catch {
    return unavailable;
  }
}
