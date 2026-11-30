import type { InstructionSession } from '../chat/instruction-session.js';
import type { InstructionSource } from '../instructions/discover.js';
import { savedInstructionConsent } from '../instructions/ledger.js';
import type { InstructionApproval } from '../instructions/ledger-records.js';
import type { InstructionLineDiff } from '../instructions/line-diff.js';
import type { InstructionEntry, InstructionSnapshot } from '../instructions/loader.js';

export interface ContextRow {
  readonly entry: InstructionEntry;
  readonly changed: boolean;
  readonly cut: boolean;
  readonly omitted: boolean;
  readonly mayApprove: boolean;
  readonly mayWithdraw: boolean;
  readonly exact?: InstructionApproval | undefined;
  readonly baseline?: InstructionApproval | undefined;
  readonly diff?: InstructionLineDiff | undefined;
}

export interface ContextReading {
  readonly snapshot: InstructionSnapshot | undefined;
  readonly rows: readonly ContextRow[];
  readonly budget: number | undefined;
  readonly driftLimit: number | undefined;
  readonly reconfirmDays: number;
  readonly totals: ReturnType<InstructionSession['facts']>['instructions'];
}

export interface ContextPort {
  readonly announce?: (text: string) => void;
  readonly read: () => Promise<ContextReading>;
  readonly reload: (beforeConsent: () => void) => Promise<void>;
  readonly approve: (
    source: InstructionSource,
    beforeConsent: () => void,
  ) => ReturnType<InstructionSession['approveCurrent']>;
  readonly withdraw: (source: InstructionSource) => boolean;
}

export function createContextPort(
  session: InstructionSession | undefined,
  publish?: () => void,
  announce?: (text: string) => void,
): ContextPort | undefined {
  if (session === undefined) return undefined;
  const { loader, option } = session;
  return {
    ...(announce === undefined ? {} : { announce }),
    read: async () => {
      await session.ready();
      const snapshot = loader.current();
      const included = new Map(snapshot?.budget?.parts.map((part) => [part.source, part]) ?? []);
      const disk = loader.diskVersions(option);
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
        const changed = loader.changedOnDisk(source, disk);
        const saved =
          snapshot?.ledger === undefined
            ? undefined
            : savedInstructionConsent(snapshot.ledger, source);
        const exact = saved?.approvals.findLast(
          ({ sha256, real }) => sha256 === source.sha256 && real === source.realDigest,
        );
        const baseline = saved?.baseline;
        const diff =
          entry.status === 'loaded' &&
          entry.verdict.kind === 'auto_accepted' &&
          baseline !== undefined
            ? (entry.verdict.diff ??
              loader.compareApproved(
                source,
                baseline.sha256,
                option.mode === 'off' ? 0 : option.config.silentDriftLines,
              ))
            : undefined;
        return {
          entry,
          changed,
          cut: part?.cut === true || session.wasShed(source),
          omitted: entry.status === 'loaded' && part === undefined,
          mayApprove:
            option.mode === 'interactive' &&
            !changed &&
            exact === undefined &&
            entry.status === 'loaded' &&
            (entry.verdict.kind === 'auto_accepted' || entry.verdict.kind === 'notify_only'),
          mayWithdraw: option.mode === 'interactive' && (saved?.withdrawableIds.length ?? 0) !== 0,
          exact,
          baseline,
          diff,
        };
      });
      return {
        snapshot,
        rows,
        budget: option.mode === 'off' ? undefined : option.config.maxTokens,
        driftLimit: option.mode === 'off' ? undefined : option.config.silentDriftLines,
        reconfirmDays: option.mode === 'off' ? 0 : option.config.reconfirmDays,
        totals: session.facts().instructions,
      };
    },
    reload: async (beforeConsent) => {
      await session.reload(beforeConsent);
      publish?.();
    },
    approve: async (source, beforeConsent) => {
      if (option.mode !== 'interactive') return 'stale';
      const result = await session.approveCurrent(source, (request, signal) => {
        beforeConsent();
        return option.confirm(request, signal);
      });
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
