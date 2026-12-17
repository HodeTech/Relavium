import type { SkillPopupRow, SkillWithdrawal } from './skills-port.js';
import type { InstructionSession } from '../chat/instruction-session.js';
import type { InstructionSource, InstructionSubject } from '../instructions/discover.js';
import { savedInstructionConsent } from '../instructions/ledger.js';
import type { InstructionApproval } from '../instructions/ledger-records.js';
import type { InstructionLineDiff } from '../instructions/line-diff.js';
import {
  measureInstructions,
  type InstructionConsentDelegate,
  type InstructionEntry,
  type InstructionSnapshot,
} from '../instructions/loader.js';
import { activeKey, activeSource, sameActiveVersion } from '../skills/active.js';

// Resolve only the visible detail. Rendering a catalog must never scan the
// ledger for each row. Revalidate the selected version and the approval IDs
// under the same writer used by /context before appending any withdrawal.
export function skillWithdrawal(
  session: InstructionSession | undefined,
  entry: SkillPopupRow,
  publish?: () => void,
): SkillWithdrawal | undefined {
  if (
    !session ||
    session.option.mode !== 'interactive' ||
    'builtin' in entry ||
    (!('manifest' in entry) && !('file' in entry))
  )
    return;
  const source = activeSource(entry);
  const ledger = session.loader.readConsent();
  if (ledger.kind !== 'ready') return;
  const ids = savedInstructionConsent(ledger, source)?.withdrawableIds ?? [];
  if (!ids.length && !session.loader.withdrawalPending(source)) return;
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
      const confirmed = session.withdraw(source, ids);
      if (confirmed) publish?.();
      return confirmed;
    },
  };
}

export const MEMORY_OFF_CONTEXT = 'Memory is off for this chat. No workspace context is sent.';

export interface ContextRow {
  readonly entry: InstructionEntry;
  readonly changed: boolean;
  readonly cut: boolean;
  readonly omitted: boolean;
  readonly mayApprove: boolean;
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
  readonly source: InstructionSubject;
  readonly status: 'active' | 'on request' | 'on a match' | 'not approved';
  readonly tokens: number | undefined;
  readonly changed: boolean;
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
  readonly withdraw: (source: InstructionSubject) => boolean;
}

function managedSources(
  session: InstructionSession,
  snapshot: InstructionSnapshot | undefined,
  disk: ReadonlyMap<string, InstructionSource>,
  omitted: ReadonlySet<string>,
): readonly ManagedContextRow[] {
  if (snapshot?.skills === undefined) return [];
  const active = session.activeSources();
  const byPath = new Map(active.map((item) => [item.path, item]));
  const consent = session.loader.readConsent();
  const mayWithdraw = (source: InstructionSubject) =>
    session.option.mode === 'interactive' &&
    ((savedInstructionConsent(consent, source)?.withdrawableIds.length ?? 0) > 0 ||
      session.loader.withdrawalPending(source));
  const rows: ManagedContextRow[] = [];
  for (const item of [...snapshot.skills.skills, ...snapshot.skills.rules]) {
    if (!('manifest' in item) && (!('file' in item) || item.header.mode === 'always')) continue;
    const source = activeSource(item);
    const held = byPath.get(item.path);
    const observed = disk.get(item.path);
    rows.push({
      source,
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
      mayWithdraw: mayWithdraw(source),
    });
  }
  for (const item of active) {
    if (item.kind === 'nested_instruction') {
      const observed = disk.get(item.path);
      rows.push({
        source: item,
        status: 'active',
        tokens: item.tokens,
        omitted: omitted.has(activeKey(item)),
        changed: observed === undefined || !sameActiveVersion(item, observed),
        mayWithdraw: mayWithdraw(item),
      });
    }
    for (const fragment of item.included) {
      const observed = disk.get(fragment.subject.path);
      rows.push({
        source: fragment.subject,
        status: 'active',
        tokens: fragment.tokens,
        omitted: omitted.has(activeKey(item)),
        changed:
          observed === undefined ||
          observed.sha256 !== fragment.sha256 ||
          observed.realDigest !== fragment.realDigest,
        mayWithdraw: mayWithdraw(fragment.subject),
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
      status: session.loader.isAdmittedInclude(source) ? 'on request' : 'not approved',
      tokens: undefined,
      changed:
        observed === undefined ||
        observed.sha256 !== source.sha256 ||
        observed.realDigest !== source.realDigest,
      mayWithdraw: mayWithdraw(source),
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
        const saved =
          snapshot?.ledger === undefined
            ? undefined
            : savedInstructionConsent(snapshot.ledger, source);
        const exact = saved?.approvals.findLast(
          ({ sha256, real }) => sha256 === source.sha256 && real === source.realDigest,
        );
        const baseline = saved?.baseline;
        const activeApproval = exact ?? baseline;
        const withdrawalPending = loader.withdrawalPending(source);
        const changedSource = disk.get(source.path);
        const driftLimit = option.mode === 'off' ? 0 : option.config.silentDriftLines;
        const diff =
          entry.status === 'loaded' &&
          entry.verdict.kind === 'auto_accepted' &&
          baseline !== undefined
            ? (entry.verdict.diff ?? loader.compareApproved(source, baseline.sha256, driftLimit))
            : undefined;
        return {
          entry,
          changed,
          cut: part?.cut === true || shed,
          omitted: entry.status === 'loaded' && part === undefined,
          mayApprove:
            option.mode === 'interactive' &&
            !withdrawalPending &&
            !changed &&
            exact === undefined &&
            entry.status === 'loaded' &&
            (entry.verdict.kind === 'auto_accepted' || entry.verdict.kind === 'notify_only'),
          mayWithdraw:
            option.mode === 'interactive' &&
            (withdrawalPending || (saved?.withdrawableIds.length ?? 0) !== 0),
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
        managed: managedSources(session, snapshot, disk, facts.skills.activeOmitted),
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
    withdraw: (source) => {
      const confirmed = session.withdraw(source);
      if (confirmed) publish?.();
      return confirmed;
    },
  };
}
