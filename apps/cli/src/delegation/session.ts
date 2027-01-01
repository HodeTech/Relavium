import { unwiredEffectJournal } from '@relavium/shared';
import type { ResolvedChatConfig } from '../config/resolve.js';
import type { FsPathPolicy } from '../engine/tool-host/fs-policy.js';
import type { NativeProcessController } from '../process/native-process-owner.js';
import type { ProviderResolver } from '../engine/providers.js';
import type { SessionWorkOwner } from '../chat/session-work-owner.js';
import { noInstructions } from '../instructions/options.js';
import type {
  buildChatSession,
  BuiltChatSession,
  DelegatedUsageWriter,
} from '../chat/session-host.js';
import type { AgentDefinition, AskUserDelegate } from '@relavium/core';
import type { ReviewedModelDeployment } from '@relavium/shared/provider-definition';
import type { DelegationDelegates } from './port.js';

type BindWorkerUsage = NonNullable<import('./host.js').DelegatedChildSession['bindWorkerUsage']>;

export interface DelegationSessionFactoryOptions {
  readonly buildSession: typeof buildChatSession;
  readonly parentUsage?: DelegatedUsageWriter | undefined;
  readonly reviewedPricing?: DelegatedUsageWriter['resolvePrice'];
  readonly invocationInputs?: Readonly<Record<string, string>>;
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
    readonly singleRead?: import('./single-read.js').SingleRead;
    readonly maxCostMicrocents: number | undefined;
    readonly modelDeployment?: ReviewedModelDeployment;
    readonly onListenerError: (note: string) => void;
    readonly askUser?: AskUserDelegate;
    readonly delegation?: DelegationDelegates;
  },
) => Promise<BuiltChatSession & { readonly bindWorkerUsage: BindWorkerUsage }> {
  return async (agent, child) => {
    const parent = options.parentUsage;
    if (parent === undefined)
      throw new Error('Durable usage for the delegated request is unavailable.');
    const built = await options.buildSession({
      delegationParent: parent,
      ...(options.invocationInputs ? { invocationInputs: options.invocationInputs } : {}),
      ...(parent.maxTokensEstimate === undefined
        ? {}
        : { maxTokensEstimate: parent.maxTokensEstimate }),
      ...((options.reviewedPricing ?? parent.resolvePrice) === undefined
        ? {}
        : { resolvePrice: options.reviewedPricing ?? parent.resolvePrice }),
      requestContext: 'none',
      instructions: noInstructions,
      oneShot: true,
      // A worker may never get a follow-up. Compact on demand before a real send,
      // where an uncertain summary also stops that turn and its queue (ADR-0211).
      afterTurnCompaction: false,
      agent,
      ...(child.modelDeployment === undefined ? {} : { modelDeployment: child.modelDeployment }),
      agentRef: undefined,
      cwd: options.cwd,
      projectConfigDir: options.projectConfigDir,
      operatorHomeDir: options.homeDir,
      chat: {
        ...options.chat,
        maxCostMicrocents: child.maxCostMicrocents,
        ...(child.maxCostMicrocents === undefined ? {} : { onExceed: 'fail', strictCostCap: true }),
      },
      providers: options.providers,
      now: options.now,
      uuid: options.uuid,
      ...(child.askUser === undefined ? {} : { askUser: child.askUser }),
      ...(child.delegation === undefined ? {} : { delegation: child.delegation }),
      ...(child.singleRead && { singleRead: child.singleRead }),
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
    // The root remains the sole charge owner. Use the same invocation at route dispatch,
    // parent settlement and any late receipt, including priced attempts.
    let origin: (() => import('@relavium/db').ChildAssignment) | undefined;
    let bound = false;
    const bindWorkerUsage: BindWorkerUsage = (workerId, assignment, immediate) => {
      if (bound) throw new Error('A worker cannot change its accounting parent.');
      bound = true;
      const owner = parent.bindChild?.({
        workerId,
        childRunId: built.sessionId,
        ...(immediate ? { parent: immediate } : {}),
      });
      if (owner) origin = () => ({ owner, assignment: assignment() });
      return owner;
    };
    built.attachUsageWriter({
      // Start this new worker's display coverage empty. The root still issues
      // every invocation and owns all durable accounting, including late receipts.
      initialCoverage: () => ({
        coverage: { unverified: false, pendingInvocations: 0, unknownCalls: 0 },
        models: [],
        started: true,
        highWater: 0,
      }),
      begin: (draft) => (origin ? parent.begin(draft, origin()) : parent.begin(draft)),
      disposition: parent.disposition,
      record: parent.record,
    });
    built.governor?.attachConservativeWriter((commitment) =>
      parent.governor === undefined
        ? parent.persistCommitment(commitment)
        : parent.governor.flushBudgetCommitments(),
    );
    return Object.assign(built, { bindWorkerUsage });
  };
}
