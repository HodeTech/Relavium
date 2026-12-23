import type { SkillPopupRow, SkillWithdrawal } from './skills-port.js';
import type { InstructionSession, WithdrawalOutcome } from '../chat/instruction-session.js';
import type { InstructionSource, InstructionSubject } from '../instructions/discover.js';
import { savedInstructionConsent, type InstructionLedgerRead } from '../instructions/ledger.js';
import type { InstructionApproval } from '../instructions/ledger-records.js';
import type { InstructionLineDiff } from '../instructions/line-diff.js';
import {
  measureInstructions,
  type InstructionConsentDelegate,
  type InstructionEntry,
  type InstructionSnapshot,
} from '../instructions/loader.js';
import { activeKey, activeSource, sameActiveVersion } from '../skills/active.js';

function completeWithdrawal(
  session: InstructionSession,
  source: InstructionSubject,
  reviewed: readonly string[],
  publish?: () => void,
): WithdrawalOutcome {
  const outcome = session.withdraw(source, reviewed);
  if (outcome !== true) return outcome;
  try {
    publish?.();
    return true;
  } catch {
    return 'refresh_failed';
  }
}

// Resolve only the visible detail. Rendering a catalog must never scan the
// ledger for each row. Revalidate the selected version and the approval IDs
// under the same writer used by /context before appending any withdrawal.
export function skillWithdrawal(
  session: InstructionSession | undefined,
  entry: SkillPopupRow,
  publish?: () => void,
): SkillWithdrawal | undefined {
  if (
    session?.option.mode !== 'interactive' ||
    'builtin' in entry ||
    (!('manifest' in entry) && !('file' in entry))
  )
    return;
  const source = activeSource(entry);
  const { withdrawalIds: ids, mayWithdraw } = withdrawalEvidence(
    session,
    session.loader.readConsent(),
    source,
  );
  if (!mayWithdraw) return;
  return {
    source,
    withdraw: () => {
      const inventory = session.loader.current()?.skills;
      const current = [...(inventory?.skills ?? []), ...(inventory?.rules ?? [])].find(
        (item) => item.path === source.path && ('manifest' in item || 'file' in item),
      );
      if (!current || (!('manifest' in current) && !('file' in current))) return false;
      const observed = activeSource(current);
      if (
        observed.layer !== source.layer ||
        observed.ledgerPath !== source.ledgerPath ||
        !sameActiveVersion(source, observed)
      )
        return false;
      return completeWithdrawal(session, source, ids, publish);
    },
  };
}

export const MEMORY_OFF_CONTEXT = 'Memory is off for this chat. No workspace context is sent.';

export function approvalWriteNotice(result: 'full' | 'unavailable'): string {
  return result === 'full'
    ? 'Approval log is full. Approval was not saved.'
    : 'Approval unconfirmed. Check log access and /context.';
}

export interface ContextRow {
  readonly entry: InstructionEntry;
  readonly changed: boolean;
  readonly cut: boolean;
  readonly omitted: boolean;
  readonly parentSkipped?: true;
  readonly mayApprove: boolean;
  readonly withdrawalIds?: readonly string[];
  readonly mayWithdraw: boolean;
  readonly withdrawalPending?: true | undefined;
  readonly exact?: InstructionApproval | undefined;
  readonly baseline?: InstructionApproval | undefined;
  readonly diff?: InstructionLineDiff | undefined;
  readonly modelText?: string | undefined;
  readonly modelBodyLength?: number | undefined;
  readonly modelTokens?: number | undefined;
  readonly diskDiff?: () => InstructionLineDiff | undefined;
}

export interface ContextReading {
  /** The read for this report can differ from the held guidance snapshot. */
  readonly ledgerUnreadable?: boolean;
  readonly undo?: ReturnType<import('../undo/session.js').ChatUndo['describe']> | undefined;
  readonly skills?:
    | ReturnType<import('../chat/request-context-port.js').ChatRequestContext['skillFacts']>
    | undefined;
  readonly notes?:
    | ReturnType<import('../chat/request-context-port.js').ChatRequestContext['noteFacts']>
    | undefined;
  readonly memoryOff?: true | undefined;
  readonly environment?: { readonly body: string; readonly tokens: number } | undefined;
  readonly snapshot: InstructionSnapshot | undefined;
  readonly rows: readonly ContextRow[];
  readonly budget: number | undefined;
  readonly driftLimit: number | undefined;
  readonly reconfirmDays: number;
  readonly totals: ReturnType<InstructionSession['facts']>['instructions'];
  readonly managed?: readonly ManagedContextRow[];
}

export interface ManagedContextRow {
  /** Only review disk bytes if they still match the held version. */
  readonly automatic?: ContextRow | undefined;
  readonly exactSaved?: boolean;
  readonly automaticAtLoad?: number | undefined;
  readonly source: InstructionSubject;
  readonly status: 'active' | 'on request' | 'on a match' | 'not approved';
  readonly tokens: number | undefined;
  readonly changed: boolean;
  readonly withdrawalIds?: readonly string[];
  readonly mayWithdraw: boolean;
  readonly omitted: boolean;
}

export interface ContextPort {
  readonly read: () => Promise<ContextReading>;
  readonly reload: (beforeConsent: () => void) => Promise<void>;
  readonly approve: (
    source: InstructionSource,
    confirm: InstructionConsentDelegate,
    signal: AbortSignal,
  ) => ReturnType<InstructionSession['approveCurrent']>;
  readonly withdraw: (source: InstructionSubject, reviewed: readonly string[]) => WithdrawalOutcome;
}

function withdrawalEvidence(
  session: InstructionSession,
  consent: InstructionLedgerRead,
  source: InstructionSubject,
) {
  const withdrawalIds = savedInstructionConsent(consent, source)?.withdrawableIds ?? [];
  return {
    withdrawalIds,
    mayWithdraw:
      session.option.mode === 'interactive' &&
      consent.kind === 'ready' &&
      (withdrawalIds.length > 0 || session.loader.withdrawalPending(source)),
  };
}

function managedSources(
  session: InstructionSession,
  snapshot: InstructionSnapshot | undefined,
  disk: ReadonlyMap<string, InstructionSource>,
  omitted: ReadonlySet<string>,
  consent: InstructionLedgerRead,
): readonly ManagedContextRow[] {
  if (snapshot?.skills === undefined) return [];
  const active = session.activeSources();
  const byPath = new Map(active.map((item) => [item.path, item]));

  function decision(
    source: InstructionSubject & Pick<InstructionSource, 'sha256' | 'realDigest'>,
  ): Pick<ManagedContextRow, 'automatic' | 'automaticAtLoad' | 'exactSaved'> {
    const verdict = session.loader.automaticDecision(source);
    const current = disk.get(source.path);
    if (current?.ledgerPath !== source.ledgerPath || !sameActiveVersion(source, current))
      return { automaticAtLoad: verdict?.changed };
    const limit = session.option.mode === 'off' ? 0 : session.option.config.silentDriftLines;
    const comparison = session.loader.approvalComparison(current, verdict, consent, limit);
    if (verdict === undefined) return { exactSaved: comparison.exact !== undefined };
    return {
      automatic: {
        entry: { status: 'loaded', source: current, verdict },
        ...comparison,
        changed: false,
        cut: false,
        omitted: false,
        mayWithdraw: false,
        mayApprove: session.option.mode === 'interactive' && comparison.exact === undefined,
      },
    };
  }

  const rows: ManagedContextRow[] = [];
  for (const item of [...snapshot.skills.skills, ...snapshot.skills.rules]) {
    if (!('manifest' in item) && (!('file' in item) || item.header.mode === 'always')) continue;
    const source = activeSource(item);
    const held = byPath.get(item.path);
    const observed = disk.get(item.path);
    rows.push({
      source,
      ...decision(source),
      status:
        held !== undefined
          ? 'active'
          : item.status === 'not_approved'
            ? 'not approved'
            : 'file' in item && item.header.mode === 'scoped'
              ? 'on a match'
              : 'on request',
      tokens: held?.tokens,
      omitted: held !== undefined && omitted.has(activeKey(held)),
      changed: observed === undefined || !sameActiveVersion(source, observed),
      ...withdrawalEvidence(session, consent, source),
    });
  }
  for (const item of active) {
    if (item.kind === 'nested_instruction') {
      const observed = disk.get(item.path);
      rows.push({
        source: item,
        ...decision(item),
        status: 'active',
        tokens: item.tokens,
        omitted: omitted.has(activeKey(item)),
        changed: observed === undefined || !sameActiveVersion(item, observed),
        ...withdrawalEvidence(session, consent, item),
      });
    }
    for (const fragment of item.included) {
      const observed = disk.get(fragment.subject.path);
      rows.push({
        source: fragment.subject,
        ...decision({
          ...fragment.subject,
          sha256: fragment.sha256,
          realDigest: fragment.realDigest,
        }),
        status: 'active',
        tokens: fragment.tokens,
        omitted: omitted.has(activeKey(item)),
        changed:
          observed === undefined ||
          observed.sha256 !== fragment.sha256 ||
          observed.realDigest !== fragment.realDigest,
        ...withdrawalEvidence(session, consent, fragment.subject),
      });
    }
  }
  const shownIncludes = new Set([
    ...snapshot.entries.flatMap(({ source }) =>
      source.kind === 'source' && source.includedFrom !== undefined
        ? [source.rootKey + '\0' + source.path + '\0' + source.includedFrom]
        : [],
    ),
    ...rows.flatMap(({ source }) =>
      source.includedFrom === undefined
        ? []
        : [source.rootKey + '\0' + source.path + '\0' + source.includedFrom],
    ),
  ]);
  for (const source of snapshot.discoveredIncludes ?? []) {
    if (shownIncludes.has(source.rootKey + '\0' + source.path + '\0' + source.includedFrom))
      continue;
    const observed = disk.get(source.path);
    rows.push({
      source,
      ...decision(source),
      status: session.loader.isAdmittedInclude(source) ? 'on request' : 'not approved',
      tokens: undefined,
      changed:
        observed === undefined ||
        observed.sha256 !== source.sha256 ||
        observed.realDigest !== source.realDigest,
      ...withdrawalEvidence(session, consent, source),
      omitted: false,
    });
  }
  return rows;
}

export function createContextPort(
  session: InstructionSession | undefined,
  publish?: () => void,
  memoryOff?: boolean,
  notes?: { readonly reload: () => void; readonly facts: () => ContextReading['notes'] },
  skills?: () => ContextReading['skills'],
  undo?: () => ContextReading['undo'],
): ContextPort | undefined {
  if (session === undefined)
    return memoryOff === true || undo !== undefined
      ? {
          read: () =>
            Promise.resolve({
              ...(memoryOff === true ? { memoryOff: true as const } : {}),
              undo: undo?.(),
              snapshot: undefined,
              rows: [],
              budget: undefined,
              driftLimit: undefined,
              reconfirmDays: 0,
              totals: measureInstructions(undefined, new Set()),
            }),
          reload: () => Promise.resolve(),
          approve: () => Promise.resolve('skipped'),
          withdraw: () => false,
        }
      : undefined;
  const { loader, option } = session;
  return {
    read: async () => {
      await session.ready();
      const snapshot = loader.current();
      const consent: InstructionLedgerRead =
        option.mode === 'interactive'
          ? loader.readConsent()
          : (snapshot?.ledger ?? { kind: 'unavailable' });
      const parentSkipped = new Set(snapshot?.budget?.parentSkipped);
      const included = new Map(snapshot?.budget?.parts.map((part) => [part.source, part]) ?? []);
      const nested = session.activeSources().flatMap((entry) => {
        if (entry.kind !== 'nested_instruction') return [];
        const source = session.readNestedForReport(entry.path);
        return source === undefined ? [] : [source];
      });
      const disk = loader.diskSources(option, nested);
      const entries = [...(snapshot?.entries ?? [])].sort(
        (a, b) => b.source.depth - a.source.depth,
      );
      const rows = entries.map((entry): ContextRow => {
        const { source } = entry;
        if (source.kind === 'skipped')
          return {
            entry,
            changed: false,
            cut: false,
            omitted: false,
            mayApprove: false,
            mayWithdraw: false,
          };
        const part = included.get(source);
        const shed = session.wasShed(source);
        const changed = loader.changedOnDisk(source, disk);
        const driftLimit = option.mode === 'off' ? 0 : option.config.silentDriftLines;
        const { exact, baseline, diff } = loader.approvalComparison(
          source,
          entry.status === 'loaded' ? entry.verdict : undefined,
          consent,
          driftLimit,
        );
        const activeApproval = exact ?? baseline;
        const withdrawalPending = loader.withdrawalPending(source);
        const changedSource = disk.get(source.path);
        return {
          entry,
          changed,
          cut: part?.cut === true || shed,
          omitted: entry.status === 'loaded' && part === undefined,
          ...(parentSkipped.has(source) ? { parentSkipped: true as const } : {}),
          mayApprove:
            option.mode === 'interactive' &&
            !withdrawalPending &&
            !changed &&
            exact === undefined &&
            entry.status === 'loaded' &&
            (entry.verdict.kind === 'auto_accepted' || entry.verdict.kind === 'notify_only'),
          ...withdrawalEvidence(session, consent, source),
          ...(withdrawalPending ? { withdrawalPending: true } : {}),
          exact,
          baseline,
          diff,
          modelText: shed ? undefined : part?.text,
          modelBodyLength: shed ? undefined : part?.bodyLength,
          modelTokens: shed ? undefined : part?.textTokens,
          ...(changed && activeApproval !== undefined && changedSource !== undefined
            ? {
                diskDiff: () =>
                  loader.compareApproved(changedSource, activeApproval.sha256, driftLimit),
              }
            : {}),
        };
      });
      const facts = session.facts();
      return {
        ledgerUnreadable: option.mode === 'interactive' && consent.kind === 'unavailable',
        ...(notes === undefined ? {} : { notes: notes.facts() }),
        ...(skills === undefined ? {} : { skills: skills() }),
        undo: undo?.(),
        snapshot,
        rows,
        environment: { body: session.environmentBody, tokens: facts.environmentTokens },
        budget: option.mode === 'off' ? undefined : option.config.maxTokens,
        driftLimit: option.mode === 'off' ? undefined : option.config.silentDriftLines,
        reconfirmDays: option.mode === 'off' ? 0 : option.config.reconfirmDays,
        totals: facts.instructions,
        managed: managedSources(session, snapshot, disk, facts.skills.activeOmitted, consent),
      };
    },
    reload: async (beforeConsent) => {
      notes?.reload();
      await session.reload(beforeConsent);
      publish?.();
    },
    approve: async (source, confirm, signal) => {
      if (option.mode !== 'interactive') return 'stale';
      const result = await session.approveCurrent(source, confirm, signal);
      if (result === 'saved') publish?.();
      return result;
    },
    withdraw: (source, reviewed) => completeWithdrawal(session, source, reviewed, publish),
  };
}
