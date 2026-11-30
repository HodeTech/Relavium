import type { InstructionSession } from '../chat/instruction-session.js';
import type { InstructionSource } from '../instructions/discover.js';
import { savedInstructionConsent } from '../instructions/ledger.js';
import type { InstructionApproval } from '../instructions/ledger-records.js';
import type { InstructionLineDiff } from '../instructions/line-diff.js';
import {
  measureInstructions,
  type InstructionConsentDelegate,
  type InstructionEntry,
  type InstructionSnapshot,
} from '../instructions/loader.js';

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
}

export interface ContextPort {
  readonly read: () => Promise<ContextReading>;
  readonly reload: (beforeConsent: () => void) => Promise<void>;
  readonly approve: (
    source: InstructionSource,
    confirm: InstructionConsentDelegate,
    signal: AbortSignal,
  ) => ReturnType<InstructionSession['approveCurrent']>;
  readonly withdraw: (source: InstructionSource) => boolean;
}

export function createContextPort(
  session: InstructionSession | undefined,
  publish?: () => void,
  memoryOff?: boolean,
  notes?: { readonly reload: () => void; readonly facts: () => ContextReading['notes'] },
  skills?: () => ContextReading['skills'],
): ContextPort | undefined {
  if (session === undefined)
    return memoryOff === true
      ? {
          read: () =>
            Promise.resolve({
              memoryOff: true,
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
      const disk = loader.diskSources(option);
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
        snapshot,
        rows,
        environment: { body: session.environmentBody, tokens: facts.environmentTokens },
        budget: option.mode === 'off' ? undefined : option.config.maxTokens,
        driftLimit: option.mode === 'off' ? undefined : option.config.silentDriftLines,
        reconfirmDays: option.mode === 'off' ? 0 : option.config.reconfirmDays,
        totals: facts.instructions,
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
