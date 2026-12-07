import { unwiredEffectJournal } from '@relavium/shared';
import type { ResolvedChatConfig } from '../config/resolve.js';
import type { FsPathPolicy } from '../engine/tool-host/fs-policy.js';
import type { NativeProcessController } from '../process/native-process-owner.js';
import type { ProviderResolver } from '../engine/providers.js';
import type { SessionWorkOwner } from '../chat/session-work-owner.js';
import { noInstructions } from '../instructions/options.js';
import {
  buildChatSession,
  type BuiltChatSession,
  type DelegatedUsageWriter,
} from '../chat/session-host.js';
import type { AgentDefinition, AskUserDelegate } from '@relavium/core';
import type { ReviewedModelDeployment } from '@relavium/shared/provider-definition';
import type { UsageInvocation } from '@relavium/shared';
import type { DelegationDelegates } from './port.js';

export interface DelegationSessionFactoryOptions {
  readonly buildSession: typeof buildChatSession;
  readonly parentUsage?: DelegatedUsageWriter | undefined;
  readonly cwd: string;
  readonly projectConfigDir: string | undefined;
  readonly homeDir: string;
  readonly providers: ProviderResolver;
  readonly chat: ResolvedChatConfig;
  readonly fsPolicy?: FsPathPolicy;
  readonly nativeProcesses?: NativeProcessController;
  readonly workOwner?: SessionWorkOwner;
  readonly now: () => number;
  readonly uuid: () => string;
}

/**
 * Build a child `AgentSession` with the parent host's platform capabilities and none of its authority.
 *
 * A delegated child is deliberately a **one-shot-shaped** session: no instruction loading, no notes, no undo,
 * no MCP spawning and no output store. It receives its own tool registry and fs jail from the same
 * configuration, and the host has already clamped its grant to the read-only floor plus, when depth remains,
 * its own delegation delegates, or a relayed `ask_user` when the host wired one. Its `chat` config carries only
 * a per-child money cap; the agent's own model/provider are authoritative.
 */
export function createDelegationSessionFactory(options: DelegationSessionFactoryOptions): (
  agent: AgentDefinition,
  child: {
    readonly maxCostMicrocents: number | undefined;
    readonly modelDeployment?: ReviewedModelDeployment;
    readonly onListenerError: (note: string) => void;
    readonly askUser?: AskUserDelegate;
    readonly delegation?: DelegationDelegates;
  },
) => Promise<BuiltChatSession> {
  return async (agent, child) => {
    const built = await options.buildSession({
      requestContext: 'none',
      instructions: noInstructions,
      oneShot: true,
      agent,
      ...(child.modelDeployment === undefined ? {} : { modelDeployment: child.modelDeployment }),
      agentRef: undefined,
      cwd: options.cwd,
      projectConfigDir: options.projectConfigDir,
      operatorHomeDir: options.homeDir,
      chat:
        child.maxCostMicrocents === undefined
          ? options.chat
          : { ...options.chat, maxCostMicrocents: child.maxCostMicrocents },
      providers: options.providers,
      now: options.now,
      uuid: options.uuid,
      ...(child.askUser === undefined ? {} : { askUser: child.askUser }),
      ...(child.delegation === undefined ? {} : { delegation: child.delegation }),
      disableMcp: true,
      outputStoreFactory: () => Promise.resolve(undefined),
      onListenerError: child.onListenerError,
      ...(options.fsPolicy === undefined ? {} : { fsPolicy: options.fsPolicy }),
      ...(options.workOwner === undefined ? {} : { workOwner: options.workOwner }),
      ...(options.nativeProcesses === undefined
        ? {}
        : { nativeProcesses: options.nativeProcesses }),
    });
    // A child has no persister. It still needs a monotonic durable-effect identity for every turn, and a
    // journal port that REFUSES (rather than silently allowing) an effect the read-only delegation floor
    // should never produce. A host-owned counter is the minimum honest allocator for this in-memory lifetime.
    let effectTurn = 0;
    built.attachEffectTurnAllocator(() => {
      effectTurn += 1;
      return effectTurn;
    });
    built.attachEffectJournal(() => unwiredEffectJournal());
    // Provider-managed attempts borrow the parent's durable usage ledger without creating a child session.
    const parentUsage = options.parentUsage;
    const parentReceipts = new WeakSet<UsageInvocation>();
    let usageOrdinal = 0;
    built.attachUsageWriter({
      initialCoverage: () => undefined,
      begin: async (draft) => {
        if (draft.providerManaged === true) {
          if (parentUsage === undefined)
            throw new Error('Durable usage for the delegated request is unavailable.');
          const invocation = await parentUsage.begin(draft);
          parentReceipts.add(invocation);
          return invocation;
        }
        return {
          producerId: `delegated:${built.sessionId}`,
          ordinal: ++usageOrdinal,
          dispatchId: built.sessionId,
          round: draft.round,
          chainAttempt: draft.chainAttempt,
        };
      },
      disposition: (draft) => {
        if (parentReceipts.has(draft.invocation)) return parentUsage?.disposition(draft);
        return undefined;
      },
      record: (draft) => {
        if (draft.invocation !== undefined && parentReceipts.has(draft.invocation))
          return parentUsage?.record(draft);
        return undefined;
      },
    });
    return built;
  };
}
