import type { InstructionSkipReason, InstructionSource } from '../instructions/discover.js';
import { formatTokensCompact } from '../render/notation.js';
import {
  instructionDiffCount,
  instructionDiffRows,
  instructionDisplayText,
  instructionSize,
} from '../render/tui/instruction-consent-card.js';
import type { ContextReading, ContextRow } from './context-port.js';
import type { PopupContent, PopupListRow, PopupOrigin } from './frame-model.js';
import type { PopupSpec } from './popup-reducer.js';

export const CONTEXT_STEP = { list: 0, detail: 1, withdraw: 2 } as const;
export const CONTEXT_LOADING: PopupContent = {
  kind: 'loading',
  what: 'Reading this chat’s instructions',
};
const RELOAD = { key: 'r', verb: 'reload' } as const;
const COPY = { key: 'c', verb: 'copy report' } as const;
const APPROVE = { key: 'a', verb: 'approve this text', short: 'approve' } as const;
const WITHDRAW = { key: 't', verb: 'withdraw approval', short: 'withdraw' } as const;
const NUMBER = new Intl.NumberFormat('en-US');

const SKIPPED: Readonly<Record<InstructionSkipReason, string>> = {
  by_choice: 'by choice',
  not_approved: 'not approved (headless)',
  revoked: 'revoked',
  unreadable: 'unreadable',
  not_regular: 'not a regular file',
  too_large: 'too large',
  not_text: 'not text',
  outside_root: 'outside project',
  empty: 'empty',
  changed_while_reading: 'changed while reading',
  bad_header: 'bad header',
  over_budget: 'no room in the budget',
  off: 'off',
};

export function contextHeading(reading: ContextReading): string {
  const { snapshot, totals, budget } = reading;
  if (snapshot?.off === 'by_choice') return 'Instructions off for this chat (--no-instructions).';
  if (snapshot?.off === 'disabled') return 'Instructions off in your global settings.';
  if (snapshot?.off === 'not_applicable' || snapshot === undefined)
    return 'Instructions are unavailable for this chat.';
  if (reading.rows.length === 0) return 'Instructions · none found';
  const fraction =
    budget === undefined
      ? NUMBER.format(totals.tokens)
      : `${NUMBER.format(totals.tokens)} / ${NUMBER.format(budget)}`;
  return `Instructions · ${NUMBER.format(totals.sources)} loaded · ${fraction} estimated tokens`;
}

function sourceStatus(row: ContextRow): string {
  if (row.entry.status === 'skipped') {
    return row.entry.reason === 'revoked'
      ? 'withdrawn · asks next time'
      : `skipped · ${SKIPPED[row.entry.reason]}`;
  }
  if (row.omitted) return 'skipped · no room in the budget';
  const { verdict } = row.entry;
  let base: string;
  switch (verdict.kind) {
    case 'approved':
      base = 'approved';
      break;
    case 'notify_only':
      base = row.exact === undefined ? 'yours' : 'yours · approved for headless';
      break;
    case 'trusted_by_flag':
      base = 'trusted by flag';
      break;
    case 'auto_accepted':
      base =
        row.diff?.kind === 'known'
          ? `auto-accepted ${instructionDiffCount(row.diff)}`
          : `auto-accepted · ${NUMBER.format(verdict.changed)} changed lines`;
  }
  return row.cut ? `${base} · cut from ${formatTokensCompact(row.entry.source.tokens)}` : base;
}

function statusSuffix(row: ContextRow): string {
  return `${sourceStatus(row)}${row.changed ? ' · changed on disk' : ''}`;
}

export function contextList(reading: ContextReading): PopupContent {
  const header = contextHeading(reading);
  if (reading.rows.length === 0) return { kind: 'report', lines: [header] };
  const rows: PopupListRow[] = [{ id: 'header', label: header, section: true, enabled: false }];
  if (reading.snapshot?.chainCut === true)
    rows.push({
      id: 'chain',
      label: 'Showing the 32 directories closest to this chat.',
      section: true,
      enabled: false,
    });
  for (const [index, row] of reading.rows.entries()) {
    const { source } = row.entry;
    const controls = [RELOAD, ...contextDetailControls(row)];
    rows.push({
      id: String(index),
      label: instructionDisplayText(source.path),
      detail: statusSuffix(row),
      enterVerb: 'details',
      controls,
    });
  }
  return { kind: 'list', rows };
}

export const CONTEXT_CONTROLS = [RELOAD, COPY] as const;

export function contextDetailControls(row: ContextRow) {
  return [COPY, ...(row.mayApprove ? [APPROVE] : []), ...(row.mayWithdraw ? [WITHDRAW] : [])];
}

export function contextCopy(reading: ContextReading): readonly string[] {
  return [
    contextHeading(reading),
    ...reading.rows.map((row) => {
      const { source } = row.entry;
      const identifier =
        source.kind === 'source'
          ? ` · ${source.sha256} · ${NUMBER.format(source.tokens)} estimated tokens`
          : '';
      return `${instructionDisplayText(source.path)} · ${statusSuffix(row)}${identifier}`;
    }),
  ];
}

export function contextDetail(row: ContextRow, reading: ContextReading): PopupContent {
  const { source } = row.entry;
  const lines = [instructionDisplayText(source.path), statusSuffix(row)];
  if (source.kind === 'source') {
    if (source.linkTarget !== undefined)
      lines.push(`Resolves to ${instructionDisplayText(source.linkTarget)}`);
    lines.push(
      `SHA-256 ${source.sha256.slice(0, 12)}`,
      `${instructionSize(source.bytes.length)} · ${NUMBER.format(source.tokens)} estimated tokens`,
    );
    const approval = row.exact ?? row.baseline;
    if (approval !== undefined) {
      lines.push(`Approved ${approval.ts.slice(0, 10)} · ${approval.sha256.slice(0, 12)}`);
      if (reading.reconfirmDays > 0 && source.layer !== 'global') {
        const renewal = new Date(Date.parse(approval.ts) + reading.reconfirmDays * 86_400_000);
        if (Number.isFinite(renewal.getTime()))
          lines.push(`Asks after ${renewal.toISOString().slice(0, 10)} or on risky changes`);
      }
    }
    if (row.changed)
      lines.push('Changed on disk. Reload from the report to consider the new text.');
    if (row.diff?.kind === 'known') {
      lines.push(
        `Drift ${instructionDiffCount(row.diff)} lines · limit ${NUMBER.format(reading.driftLimit ?? 0)}`,
      );
      if (row.diff.changed !== 0) lines.push('Since approval', ...instructionDiffRows(row.diff));
    } else if (row.entry.status === 'loaded' && row.entry.verdict.kind === 'auto_accepted') {
      lines.push('The approved copy is unavailable for comparison.');
    }
  }
  return { kind: 'report', lines };
}

export function withdrawInstructionLine(source: InstructionSource): PopupContent {
  return {
    kind: 'report',
    lines: [
      instructionDisplayText(source.path),
      source.layer === 'global'
        ? 'Future headless runs will ask for a fresh approval. Interactive chats still use your global instructions.'
        : 'This chat will drop the file before its next turn. A new load will ask for approval.',
    ],
  };
}

export function contextSpec(origin: PopupOrigin): PopupSpec {
  return {
    id: 'context',
    title: '/context',
    origin,
    rail: 'path',
    steps: [
      { name: 'Instructions', content: CONTEXT_LOADING, controls: [] },
      { name: 'Details', content: { kind: 'report', lines: [] }, back: CONTEXT_STEP.list },
      {
        name: 'Withdraw approval',
        content: { kind: 'report', lines: [] },
        back: CONTEXT_STEP.list,
        holds: 'chord',
        chord: { verb: 'withdraw', key: 'enter' },
        exitVerb: 'cancel',
      },
    ],
  };
}
