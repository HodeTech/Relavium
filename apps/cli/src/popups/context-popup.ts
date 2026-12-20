import type { WithdrawalOutcome } from '../chat/instruction-session.js';
import type { ChordRefusal } from './popup-host.js';
import { UNDO_SCOPE } from '../undo/session.js';
import { INSTRUCTION_SKIP_LABEL, type InstructionSubject } from '../instructions/discover.js';
import type { InstructionConsentRequest } from '../instructions/loader.js';
import { keyToken } from '../render/tui/legend.js';
import { formatTokensCompact } from '../render/notation.js';
import {
  instructionApprovalDisclosure,
  instructionDiffCount,
  instructionDiffRows,
  instructionDisplayPath,
  instructionDisplayText,
  instructionModelPreview,
  instructionSize,
} from '../render/tui/instruction-consent-card.js';
import {
  MEMORY_OFF_CONTEXT,
  type ContextReading,
  type ContextRow,
  type ManagedContextRow,
} from './context-port.js';
import type { PopupContent, PopupListRow, PopupOrigin } from './frame-model.js';
import { POPUP_FLOOR, popupInnerWidth } from './geometry.js';
import type { PopupSpec, PopupStep } from './popup-reducer.js';
import { wrapPopupText } from './popup-text.js';

export const CONTEXT_STEP = { list: 0, detail: 1, withdraw: 2 } as const;
export const CONTEXT_LOADING: PopupContent = {
  kind: 'loading',
  what: 'Reading this chat’s instructions',
};
const RELOAD = { key: 'r', verb: 'reload' } as const;
export const CONTEXT_RETRY = [RELOAD];
export const CONTEXT_ENVIRONMENT = 'environment';
const COPY = { key: 'c', verb: 'copy report', short: 'copy' } as const;
const APPROVE = { key: 'a', verb: 'approve this text', short: 'approve' } as const;
const WITHDRAW = { key: 't', verb: 'withdraw approval', short: 'withdraw' } as const;
const LEDGER_UNREADABLE = 'Saved approvals could not be checked.';
const NUMBER = new Intl.NumberFormat('en-US');

function managedStatus(item: ManagedContextRow): string {
  return [
    item.status === 'not approved' ? 'not approved in this chat' : item.status,
    ...(item.exactSaved ? ['exact approval saved'] : []),
    ...(item.automatic !== undefined
      ? [sourceStatus(item.automatic)]
      : item.automaticAtLoad !== undefined
        ? ['auto-accepted at load · ' + NUMBER.format(item.automaticAtLoad) + ' changed lines']
        : []),
    ...(item.omitted
      ? ['omitted from request']
      : item.tokens === undefined
        ? []
        : [`~${formatTokensCompact(item.tokens)} tokens`]),
    ...(item.changed ? ['changed on disk'] : []),
  ].join(' · ');
}

export function managedContextControls(item: ManagedContextRow) {
  return [
    COPY,
    ...(item.automatic?.mayApprove === true ? [APPROVE] : []),
    ...(item.mayWithdraw ? [WITHDRAW] : []),
  ];
}

export function managedContextDetails(
  item: ManagedContextRow,
  reading: ContextReading,
): PopupContent {
  return {
    kind: 'report',
    page: true,
    lines: [
      instructionDisplayPath(item.source.path),
      managedStatus(item),
      ...(reading.ledgerUnreadable ? [LEDGER_UNREADABLE] : []),
      ...(item.source.includedFrom === undefined
        ? []
        : ['Included from ' + instructionDisplayPath(item.source.includedFrom)]),
      ...managedDrift(item.automatic, reading),
    ].flatMap((line) => wrapPopupText(line)),
  };
}

function managedDrift(row: ContextRow | undefined, reading: ContextReading): string[] {
  if (row === undefined || row.entry.source.kind !== 'source') return [];
  const lines = ['SHA-256 ' + row.entry.source.sha256.slice(0, 12)];
  if (row.diff?.kind === 'known') {
    lines.push(
      'Drift ' +
        instructionDiffCount(row.diff) +
        ' lines · limit ' +
        NUMBER.format(reading.driftLimit ?? 0),
    );
    if (row.diff.changed !== 0)
      lines.push('Loaded text since approval', ...instructionDiffRows(row.diff));
  } else if (!row.exact && row.baseline)
    lines.push('The approved copy is unavailable for comparison.');
  return lines;
}

export function contextHeading(reading: ContextReading): string {
  if (reading.memoryOff === true) return MEMORY_OFF_CONTEXT;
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
    if (row.entry.reason === 'revoked') {
      return row.exact === undefined
        ? 'withdrawn from this chat'
        : 'withdrawn from this chat · approved again';
    }
    return `skipped · ${INSTRUCTION_SKIP_LABEL[row.entry.reason]}`;
  }
  if (row.omitted) return 'skipped · no room in the budget';
  const { verdict } = row.entry;
  let base: string;
  switch (verdict.kind) {
    case 'approved':
      base = row.exact === undefined ? 'approved at load' : 'approved';
      break;
    case 'notify_only':
      base = row.exact === undefined ? 'yours' : 'yours · approved for headless';
      break;
    case 'trusted_by_flag':
      base = 'trusted by flag';
      break;
    case 'auto_accepted':
      if (row.exact !== undefined) {
        base = 'auto-accepted at load · approved now';
        break;
      }
      base =
        row.baseline?.id === verdict.baselineId && row.diff?.kind === 'known'
          ? `auto-accepted ${instructionDiffCount(row.diff)}`
          : `auto-accepted at load · ${NUMBER.format(verdict.changed)} changed lines`;
  }
  return row.cut ? `${base} · cut from ${formatTokensCompact(row.entry.source.tokens)}` : base;
}

function statusSuffix(row: ContextRow): string {
  const pending = row.withdrawalPending === true ? ' · withdrawal unverified' : '';
  return `${sourceStatus(row)}${row.changed ? ' · changed on disk' : ''}` + pending;
}

export function contextList(reading: ContextReading): PopupContent {
  const header = contextHeading(reading);
  const location =
    reading.snapshot?.root?.via === 'none' ? 'This is not a project folder.' : undefined;
  if (
    reading.rows.length === 0 &&
    reading.environment === undefined &&
    reading.notes === undefined &&
    reading.undo === undefined &&
    reading.skills === undefined
  )
    return { kind: 'report', lines: location === undefined ? [header] : [header, location] };
  const rows: PopupListRow[] = [{ id: 'header', label: header, section: true, enabled: false }];
  if (reading.ledgerUnreadable)
    rows.push({ id: 'ledger', label: LEDGER_UNREADABLE, section: true, enabled: false });
  if (location !== undefined)
    rows.push({ id: 'location', label: location, section: true, enabled: false });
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
      label: instructionDisplayPath(source.path),
      detail:
        row.modelTokens === undefined
          ? statusSuffix(row)
          : `${statusSuffix(row)} · ~${formatTokensCompact(row.modelTokens)} tokens`,
      enterVerb: 'details',
      controls,
    });
  }
  if (reading.notes !== undefined) {
    const { global, project, inbox, tokens, stale, omitted, form } = reading.notes;
    rows.push({
      id: 'notes',
      label: `Notes · ${project} project · ${global} global · ${inbox} waiting`,
      detail: [
        `~${formatTokensCompact(tokens)} tokens`,
        ...(form === 'none' ? [] : [form === 'full' ? 'full text' : 'summaries']),
        ...(stale === 0 ? [] : [`${stale} stale`]),
        ...(omitted === 0 ? [] : [`${omitted} omitted`]),
        '/notes',
      ].join(' · '),
      enabled: false,
    });
  }
  if (reading.skills !== undefined) {
    const { catalog, shortened, omitted, active, activeRules, activeOmitted, invalid, limited } =
      reading.skills;
    rows.push({
      id: 'skills',
      label: `Skills · ${catalog} listed · ${active} active items`,
      detail: [
        ...(shortened > 0 ? [`${shortened} descriptions shortened`] : []),
        ...(omitted > 0 ? [`${omitted} omitted`] : []),
        ...(activeRules > 0 ? [`${activeRules} active rules`] : []),
        ...(activeOmitted.size > 0
          ? [`${activeOmitted.size} active items omitted from request`]
          : []),
        ...(invalid > 0 ? [`${invalid} invalid`] : []),
        ...(limited ? ['scan limit reached'] : []),
        '/skills',
      ].join(' · '),
      enabled: false,
    });
  }
  if ((reading.snapshot?.includeIssues ?? 0) > 0)
    rows.push({
      id: 'include-issues',
      label: `${reading.snapshot?.includeIssues} includes could not be loaded.`,
      section: true,
      enabled: false,
    });
  for (const [index, item] of (reading.managed ?? []).entries()) {
    rows.push({
      id: 'managed-' + index,
      label: instructionDisplayPath(item.source.path),
      detail: managedStatus(item),
      enterVerb: 'details',
      controls: [RELOAD, ...managedContextControls(item)],
    });
  }
  if (reading.undo !== undefined) {
    const { status, files, turns, bytes, retentionDays, maxSessionMb } = reading.undo;
    rows.push({
      id: 'undo',
      label: `Undo ${status} · ${turns} turn(s) · ${files} change(s) · ${NUMBER.format(bytes)} saved bytes`,
      section: true,
      enabled: false,
    });
    for (const [index, line] of wrapPopupText(UNDO_SCOPE).entries())
      rows.push({ id: `undo-scope-${index}`, label: line, section: true, enabled: false });
    rows.push({
      id: 'undo-retention',
      label: `Copies kept up to ${retentionDays} days · ${maxSessionMb} MiB per chat`,
      section: true,
      enabled: false,
    });
    if (reading.undo.cleanupIncomplete)
      rows.push({
        id: 'undo-cleanup',
        label: 'Undo cleanup will continue on a later start.',
        section: true,
        enabled: false,
      });
  }
  if (reading.environment !== undefined)
    rows.push({
      id: CONTEXT_ENVIRONMENT,
      label: 'Environment',
      detail: `~${formatTokensCompact(reading.environment.tokens)} tokens`,
      enterVerb: 'details',
      controls: [RELOAD, COPY],
    });
  return { kind: 'list', rows };
}

export const CONTEXT_CONTROLS = [RELOAD, COPY] as const;

export function contextDetailControls(row?: ContextRow) {
  return [
    COPY,
    ...(row?.mayApprove === true ? [APPROVE] : []),
    ...(row?.mayWithdraw === true ? [WITHDRAW] : []),
  ];
}

export function contextCopy(reading: ContextReading): readonly string[] {
  return [
    contextHeading(reading),
    ...(reading.ledgerUnreadable ? [LEDGER_UNREADABLE] : []),
    ...(reading.snapshot?.root?.via === 'none' ? ['This is not a project folder.'] : []),
    ...reading.rows.map((row) => {
      const { source } = row.entry;
      const identifier =
        source.kind === 'source'
          ? ` · ${source.sha256} · ${NUMBER.format(source.tokens)} estimated tokens`
          : '';
      const sent = row.modelTokens === undefined ? '' : ` · ${NUMBER.format(row.modelTokens)} sent`;
      return `${instructionDisplayPath(source.path)} · ${statusSuffix(row)}${identifier}${sent}`;
    }),
    ...(reading.managed ?? []).map(
      (item) => `${instructionDisplayPath(item.source.path)} · ${managedStatus(item)}`,
    ),
    ...(reading.environment === undefined
      ? []
      : [`Environment · ${NUMBER.format(reading.environment.tokens)} estimated tokens`]),
  ];
}

export function contextEnvironmentDetails(environment: NonNullable<ContextReading['environment']>) {
  return {
    kind: 'report',
    lines: [
      `Environment · ${NUMBER.format(environment.tokens)} estimated tokens`,
      'These host facts travel with the request to your model provider.',
      ...environment.body
        .split('\n')
        .flatMap((line) => wrapPopupText(instructionDisplayText(line))),
    ],
  } as const satisfies PopupContent;
}

export function contextDetail(row: ContextRow, reading: ContextReading): PopupContent {
  const { source } = row.entry;
  const lines = [instructionDisplayPath(source.path), statusSuffix(row)];
  if (source.kind === 'source') {
    if (source.linkTarget !== undefined)
      lines.push(`Resolves to ${instructionDisplayPath(source.linkTarget)}`);
    lines.push(
      `SHA-256 ${source.sha256.slice(0, 12)}`,
      `${instructionSize(source.bytes.length)} · ${NUMBER.format(source.tokens)} estimated tokens`,
    );
    if (row.modelTokens !== undefined && row.cut)
      lines.push(`Sent ${NUMBER.format(row.modelTokens)} estimated tokens after the cut`);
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
    if (reading.ledgerUnreadable) lines.push(LEDGER_UNREADABLE);
    if (row.diff?.kind === 'known') {
      lines.push(
        `Drift ${instructionDiffCount(row.diff)} lines · limit ${NUMBER.format(reading.driftLimit ?? 0)}`,
      );
      if (row.diff.changed !== 0)
        lines.push('Loaded text since approval', ...instructionDiffRows(row.diff));
    } else if (
      !row.exact &&
      row.baseline &&
      row.entry.status === 'loaded' &&
      row.entry.verdict.kind === 'auto_accepted'
    ) {
      lines.push('The approved copy is unavailable for comparison.');
    }
    const diskDiff = row.diskDiff?.();
    if (diskDiff?.kind === 'known' && diskDiff.changed !== 0)
      lines.push('Disk text since approval', ...instructionDiffRows(diskDiff));
    else if (row.changed && diskDiff?.kind === 'unknown')
      lines.push('Disk edits exceed the bounded comparison.');
    if (row.modelText !== undefined && row.modelBodyLength !== undefined) {
      const body = instructionModelPreview(source, row.modelBodyLength);
      const marker = row.modelText.slice(row.modelBodyLength);
      lines.push('', 'Model-bound text', ...(body + marker).split('\n'));
    } else if (row.entry.status === 'loaded') {
      lines.push('This file’s text is outside the current request budget.');
    }
  }
  return {
    kind: 'report',
    lines: lines.flatMap((line) => wrapPopupText(instructionDisplayText(line))),
  };
}

export function contextApprovalSpec(
  request: InstructionConsentRequest,
  origin: PopupOrigin,
  skills = false,
): PopupSpec | undefined {
  if (
    request.purpose !== 'approve_current' ||
    request.questions.length === 0 ||
    (!skills && request.questions.length !== 1)
  )
    return undefined;
  const width = popupInnerWidth(POPUP_FLOOR.columns, 'standard');
  const lines = [
    ...request.questions.flatMap((question) => [
      ...instructionApprovalDisclosure({ ...request, questions: [question] }, width),
      'SHA-256',
      ...wrapPopupText(question.source.sha256, width),
    ]),
    ...(request.ledgerUnreadable ? [LEDGER_UNREADABLE] : []),
  ];
  const steps: PopupStep[] = [];
  // These short pages fit both hosts at the terminal floor. The host verifies their actual fit.
  for (let start = 0; start < lines.length; start += 4) {
    steps.push({
      name: 'Review',
      content: { kind: 'report', lines: lines.slice(start, start + 4) },
      enter: start + 4 < lines.length ? 'next page' : 'continue',
      wholeReport: true,
      exitVerb: start === 0 ? 'cancel' : 'back',
    });
  }
  steps.push({
    name: 'Approve',
    content: {
      kind: 'report',
      lines: skills
        ? [
            request.questions.length === 1
              ? 'Save approval for the exact file and target.'
              : 'Save each file and its target as a separate approval.',
            'Headless runs can use this version.',
            'Skills give guidance. They approve no command.',
          ]
        : [
            'Save approval for the exact file and target you reviewed.',
            'Approval covers the whole file, including any budget cuts.',
            'Headless runs can use this version without asking.',
          ],
    },
    holds: 'chord',
    chord: { verb: 'approve', deny: 'cancel' },
  });
  return {
    id: 'context-approve',
    title: skills ? 'Approve Skills or rules' : 'Approve instructions',
    origin,
    steps,
  };
}

export function withdrawalNotice(outcome: WithdrawalOutcome): string {
  if (outcome === 'stale') return 'Approvals changed. Review the source again.';
  if (outcome === 'full') return 'Approval history full. Nothing withdrawn.';
  if (outcome === 'refresh_failed') return 'Withdrawn. Refresh failed. Reload in /context.';
  return outcome ? 'Instruction approval withdrawn.' : 'Withdrawal unverified. Check /context.';
}

export function withdrawalRefused(reason: ChordRefusal): string {
  return reason === 'typed'
    ? 'Kept. Press an arrow, then ' + keyToken('t') + ' to retry.'
    : 'Kept. Press ' + keyToken('t') + ', wait, then ' + keyToken('Enter') + '.';
}

export function withdrawInstructionLine(source: InstructionSubject): PopupContent {
  const width = popupInnerWidth(POPUP_FLOOR.columns, 'standard');
  return {
    kind: 'report',
    lines: [
      instructionDisplayPath(source.path),
      source.layer === 'global' && source.includedFrom === undefined
        ? 'Headless runs skip this file without approval or explicit trust. Interactive chats still use it.'
        : 'This chat will drop the file before its next turn. A new load will ask for approval.',
    ].flatMap((line) => wrapPopupText(line, width)),
  };
}

export function contextSpec(origin: PopupOrigin): PopupSpec {
  return {
    id: 'context',
    title: '/context',
    origin,
    rail: 'path',
    steps: [
      {
        name: 'Instructions',
        content: CONTEXT_LOADING,
        controls: [],
        legendKeep: ['Enter', 'a', 't'],
      },
      {
        name: 'Details',
        legendKeep: ['a', 't'],
        closeGivesWay: true,
        content: { kind: 'report', lines: [] },
        back: CONTEXT_STEP.list,
      },
      {
        name: 'Withdraw approval',
        content: { kind: 'report', lines: [] },
        back: CONTEXT_STEP.list,
        holds: 'chord',
        chord: { verb: 'withdraw', key: 'enter', armedBy: 't' },
        exitVerb: 'cancel',
      },
    ],
  };
}
