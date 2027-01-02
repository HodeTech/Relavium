import {
  pendingPrivateRelease,
  assertPrivateTerminalClear,
  restorePrivateReview,
  verifyPrivateOwner,
  type PrivateResumeReview,
  type PrivateDispatchRequest,
} from './private-resume.js';
import { privateAdmissionChecks, type PrivateTextRunPreparation } from './prepare-run.js';
import { tryReconcile } from '../history/reconcile-warning.js';
import { randomUUID } from 'node:crypto';
import { statSync } from 'node:fs';
import { setImmediate as yieldImmediate } from 'node:timers/promises';

import {
  EngineStateError,
  buildRunPlan,
  hasInactiveCheckpointRoute,
  budgetAllowancePricesMatch,
  isTransientEngineStateError,
  type CheckpointState,
  type Checkpointer,
  type RunHandle,
  type WorkflowDefinition,
  type WorkflowEngine,
} from '@relavium/core';
import {
  createEffectJournalPort,
  createEffectResumePort,
  createEffectJournalStore,
  createRunHistoryReader,
  createRunHistoryStore,
  createRunLeasePort,
  loadRunSnapshot,
  type Db,
  type RunHistoryStore,
  type RunLeaseSummary,
  type RunResumeSnapshot,
} from '@relavium/db';
import { prepareOutputCapPlan } from '@relavium/llm';
import { quoteScopedSpend } from '@relavium/llm/scoped-spending';
import {
  MaskedSecretSchema,
  WorkflowSnapshotSchema,
  type GateDecision,
  type MediaBilledModality,
  type RunStatus,
} from '@relavium/shared';

import { z } from 'zod';

import { onceEffortNotice, unpricedModelNote } from '../chat/effort-notice.js';
import {
  addRecoveredExposure,
  assertNoRunRouteRedispatch,
  restoreRunRouteExposure,
} from '../providers/route-spend-replay.js';
import {
  createReviewedModelResolver,
  reviewedRouteOptions,
} from '../providers/reviewed-model-resolver.js';
import { assertWorkflowCatalogValid } from '../commands/drive.js';
import type { ResolvedConfig } from '../config/resolve.js';
import { terminalOutboxPath } from '../history/open.js';
import { projectRootOf, recordedProjectRoot } from '../history/project-root.js';
import { readMcpRegistrations } from '../mcp/registrations.js';
import {
  buildEngine as defaultBuildEngine,
  type BuildEngineOptions,
} from '../engine/build-engine.js';
import { readHistoryCheckpoint, type ReviewedGate } from '../engine/checkpointer.js';
import { createCliHost } from '../engine/host.js';
import {
  connectWorkflowMcp,
  surfaceMcpSkipped,
  workflowDeclaresMcp,
  type StdioConsentGate,
  type WorkflowMcpRuntime,
} from '../engine/mcp-servers.js';
import { retainModelPlans } from '../engine/model-plan.js';
import { buildMediaEngineWiring, type MediaEngineWiring } from '../engine/media-wiring.js';
import { readBudgetPricingOverlay, readUserPricingOverlay } from '../engine/pricing-overlay.js';
import {
  createProviderResolver,
  retainUnavailableProviders,
  unavailableWorkflowProviderConnections,
  unavailableWorkflowAgents,
  type ProviderResolver,
} from '../engine/providers.js';
import { assertBudgetDecision, resumeCommandBase, selectBudgetGate } from '../gate/budget.js';
import { assertDecisionFitsGateType } from '../gate/decision.js';
import { acquireNativeResource } from '../process/acquire-native-resource.js';
import { interactiveReport } from '../process/terminal-display.js';
import { CliError } from '../process/errors.js';
import type { CliIo } from '../process/io.js';
import {
  nativeProcessesForInvocation,
  type NativeProcessController,
} from '../process/native-process-owner.js';
import type { GlobalOptions } from '../process/options.js';
import type { NoticeSurface } from '../render/notice-surface.js';
import { relaviumRunCommand } from '../render/run-command-text.js';
import { redactSourceExcerpt, sanitizeInline } from '../render/sanitize.js';
import { createMcpSecretResolver, type McpSecretResolver } from '../secrets/mcp-secret.js';
import type { RunLifetime } from './run-lifetime.js';
import { canBindMediaJobs } from './media-status.js';
import type { RunResources } from './run-resources.js';
import { verifyResumeCatalogContract } from './resume-catalog-contract.js';

/** How many held node ids the ADR-0074 §3 hold notice names before it elides — the same bound-the-diagnostic
 *  reasoning as `logs.ts`'s `MAX_REPORTED_SKIPS`: the COUNT is the signal, the first few ids are the lead. */
const MAX_REPORTED_HELD_NODES = 8;

/**
 * The ADR-0074 §3 hold notice — a resumed media job submitted by an older Relavium has no recorded cost
 * basis, so the cap holds new egress until it settles. Without the sentence a resume is an unexplained stall,
 * which is precisely what §3's observability clause forbids.
 *
 * SANITIZED and BOUNDED, like every other place a node id reaches this terminal. A node id is authored rather
 * than model-controlled, but `renderer.ts` runs `sanitizeInline` over one for the same reason — a workflow
 * YAML can arrive from anywhere — and an unbounded id list is not a diagnostic: the COUNT is the signal and
 * the first few ids are the lead (`logs.ts`'s `MAX_REPORTED_SKIPS`).
 *
 * Exported for its test. The engine sink that feeds it was DEAD until the wiring was fixed, so this line had
 * never rendered in production and nothing pinned it.
 */
export function legacyMediaJobHoldNotice(nodeIds: readonly string[]): string {
  const one = nodeIds.length === 1;
  const subject = one ? 'a media job' : `${nodeIds.length} media jobs`;
  const shown = nodeIds.slice(0, MAX_REPORTED_HELD_NODES).map((id) => sanitizeInline(id));
  const ids = nodeIds.length > shown.length ? `${shown.join(', ')}, …` : shown.join(', ');
  return (
    `note: holding new model calls until ${subject} submitted by an older version of Relavium ` +
    `settle${one ? 's' : ''} (node${one ? '' : 's'} ${ids}) — their cost was not ` +
    `recorded, so the budget cap cannot be applied until then\n`
  );
}

const TERMINAL_STATUSES: ReadonlySet<RunStatus> = new Set(['completed', 'failed', 'cancelled']);

/**
 * The `save_to` scope root for a resumed run: the ORIGINAL run's persisted `runs.project_root` when it still
 * exists on THIS machine AS A DIRECTORY — so a run started in dir A and resumed from B writes its deliverables
 * under A — else the resumer's cwd. The directory check (`statSync` with `throwIfNoEntry: false`, then
 * `isDirectory`; any other stat failure counts as "not a directory") keeps a cross-machine / CI resume, a deleted-or-moved original dir, OR a path now occupied by a
 * file (a non-dir would only fail the downstream `mkdir`/write with an opaque ENOTDIR) from being used as the jail
 * root; each falls back gracefully, as does a `null` (pre-column run). Known benign window: the dir is checked
 * here but `realpath`'d again at write time (media-write.ts), so a symlink-target swap in between changes only the
 * destination — the realpath+commonpath jail still holds, never escaping the root. A root that is not absolute is unrecorded, and a
 * resumer whose own directory IS the recorded root keeps its spelling of it (MVP-11 unit 7, round 2).
 */
export function resolveSaveToRoot(projectRoot: string | null, resumerCwd: string): string {
  // A stored root that is not an absolute path (`.`, written before roots were canonical) names no directory: read against this
  // process's cwd it would jail the resumed run to wherever the resumer happens to stand. It is unrecorded, as `null` is.
  const recorded = recordedProjectRoot(projectRoot);
  if (recorded === undefined) return resumerCwd;
  // A run records its directory's canonical spelling. A resumer standing in that very directory keeps its own spelling of it, the one its
  // filesystem floor was admitted with (a lexical spelling only ever adds views to the floor, ADR-0105), as the run's first leg did.
  if (projectRootOf(resumerCwd) === recorded) return resumerCwd;
  return isExistingDirectory(recorded) ? recorded : resumerCwd;
}

/**
 * Whether `path` is a directory on this machine. `throwIfNoEntry: false` hides only ENOENT; a recorded root under a file (ENOTDIR), behind an
 * unreadable parent (EACCES), too long (ENAMETOOLONG) or on a lost mount (EIO) still throws, and a resume must not die on it: any failure to
 * stat the root means this machine cannot use it, which is the same answer as "not there".
 */
function isExistingDirectory(path: string): boolean {
  try {
    return statSync(path, { throwIfNoEntry: false })?.isDirectory() === true;
  } catch {
    return false;
  }
}

/**
 * Resume the run from its checkpoint, mapping a typed engine refusal (e.g. `workflow_mismatch` on a corrupt
 * store) to a clean exit-2 invocation fault rather than an unhandled crash — surfaced with the engine's reason.
 */
async function resumeOrFail(
  engine: WorkflowEngine,
  params: Parameters<WorkflowEngine['resumeFromCheckpoint']>[0],
  conflict: () => string,
): Promise<RunHandle> {
  try {
    return await engine.resumeFromCheckpoint(params);
  } catch (err) {
    if (err instanceof EngineStateError) {
      // A TRANSIENT refusal gets its own code, and therefore its own exit code (ADR-0079 §7). Another
      // process is running this gate right now; the caller should retry shortly, not conclude the command
      // was malformed. Every other engine-state refusal is a permanent invocation fault.
      const code = isTransientEngineStateError(err) ? 'run_owned_elsewhere' : 'invalid_invocation';
      if (code === 'run_owned_elsewhere' && params.gateId)
        throw new CliError(code, conflict(), { cause: err });
      throw new CliError(code, `cannot resume run ${params.runId}: ${err.message}`, {
        cause: err,
      });
    }
    throw err;
  }
}

/** Build only a copyable invocation; input-provided decisions require a different transport. */
function formatResumeInvocation(
  commandBase: string | undefined,
  kind: 'human' | 'budget',
  decision: GateDecision,
): string | undefined {
  if (commandBase === undefined || decision.decision === 'input_provided') return undefined;
  let flag: string;
  if (kind === 'budget') {
    flag =
      decision.decision === 'rejected'
        ? '--abort'
        : `--approve-amount ${decision.approvedAmountMicrocents}`;
  } else {
    flag = decision.decision === 'rejected' ? '--reject' : '--approve';
  }
  return `${commandBase} ${flag}`;
}

/** What every request to `resumeRun` carries: the run, and whether the host will supply its `secret` inputs. */
interface ResumeRunRequestBase {
  readonly runId: string;
  /** Whether the host will supply the run's `secret` inputs; a secret-bearing run refuses without it. */
  readonly secretStdin?: boolean | undefined;
}

/** Answer a parked gate: the run, the gate it names, and the decision the host already holds. */
export interface ResumeGateRunRequest extends ResumeRunRequestBase {
  readonly reviewedGate?: ReviewedGate | undefined;
  /** Which pending gate to resolve (required only when more than one is pending). */
  readonly gate?: string | undefined;
  readonly kind: 'human' | 'budget';
  readonly decision: GateDecision;
}

/**
 * Continue a run that is parked on media jobs and on nothing else
 * ([ADR-0139](../../../../docs/decisions/0139-a-workflow-run-is-hosted-inside-the-home.md) §3): no gate, no decision and no budget
 * approval, because there is none to give. It re-attaches the jobs the log recorded; it submits nothing again.
 */
export interface ResumeMediaRunRequest extends ResumeRunRequestBase {
  readonly kind: 'media';
}

/** What a host asks `resumeRun` to resume. */
export type ResumeRunRequest = ResumeGateRunRequest | ResumeMediaRunRequest;

/** The fixed refusals of a media continue; each is the whole message and carries nothing the log holds. */
export const MEDIA_RESUME_REFUSALS = Object.freeze({
  notParked: 'The run is not parked.',
  pendingGate:
    'The run is waiting for a decision, not only for media jobs: answer its gate or its budget gate.',
  noMediaJobs: 'The run is not waiting for media jobs.',
  liveLease: 'That run is being continued by another process.',
});

/** The injectable services a resume uses. Every member is the one `GateCommandDeps` already carries. */
export interface ResumeRunDeps {
  readonly io: CliIo;
  /** Where the warnings a leg writes to {@link io} are READ: the shell names shell commands, a hosted leg names the Home's actions. REQUIRED (see `PrepareRunDeps`). */
  readonly noticeSurface: NoticeSurface;
  readonly global: Pick<GlobalOptions, 'cwd'> & Partial<Pick<GlobalOptions, 'configPath' | 'json'>>;
  readonly buildEngine?: (options?: BuildEngineOptions) => Promise<WorkflowEngine>;
  readonly providers?: ProviderResolver;
  /** After selection/amount refusal, production reads providers from the command's existing db. */
  readonly resolveKeys?: (db: Db) => {
    readonly providers: ProviderResolver;
    readonly mcpSecretResolver: McpSecretResolver;
  };
  readonly startMcpClient?: typeof import('@relavium/mcp').startMcpClient;
  readonly mcpSecretResolver?: McpSecretResolver;
}

/** The host's already-loaded configuration: a resume never loads it, so a host cannot disagree with it. */
export interface ResumeRunHost {
  readonly config: ResolvedConfig;
  readonly homeDir: string;
}

/**
 * The prompts and the database a resume may need, as ports. The shell supplies the clack, stdin and
 * `history.db` implementations; the Home supplies its own native prompts and its one open connection
 * ([ADR-0139](../../../../docs/decisions/0139-a-workflow-run-is-hosted-inside-the-home.md) §1, §2).
 */
export interface ResumeRunPorts {
  /** Only a live, attended chat owner can supply this review. */
  readonly privateReview?: PrivateResumeReview;
  /** Open the history database. The host's `captureClose` custody applies, exactly as for any native resource. */
  readonly openDb: (captureClose: (close: () => void) => void) => {
    readonly db: Db;
    readonly close: () => void;
  };
  /**
   * The values for the run's masked `secret` slots, by name. Called only after the selection, the decision
   * and the price pre-check passed and only for a run that has masked slots and a host that said it will
   * supply them. Receives the copyable invocation the refusals name, when one exists, and the declared
   * masked slot names, so a host can validate what it collected before it answers. The names are the ones
   * `resumeRun` itself checks the answer against afterwards; the shell's reader ignores them.
   */
  readonly secretInputs: (context: {
    readonly resumeInvocation: string | undefined;
    /** The names of the run's masked `secret` slots, frozen: a port cannot change what its answer is checked against. */
    readonly maskedSlots: readonly string[];
  }) => Promise<Readonly<Record<string, string>>>;
  /** The MCP stdio consent gate, built at the point the connector's options are assembled. */
  readonly consentGate: (homeDir: string) => StdioConsentGate;
  /**
   * The commit point of the leg ([ADR-0139](../../../../docs/decisions/0139-a-workflow-run-is-hosted-inside-the-home.md) §4, §5), called
   * once, after the last checkpoint and immediately before the engine is asked to resume the run, with no await between. Up to here a
   * stop is a refusal that leaves the run exactly as it was; from here the engine has taken the run (a cancel during its preparation
   * writes `run:cancelled`, which nothing can undo), so a host that ties a flow's cancel to this leg lets go of it HERE: the flow that
   * asked may close, and the leg that started is a started leg. A stop of the leg itself (the Home leaving) is not a cancel of a flow
   * and still reaches the engine. The shell passes none.
   */
  readonly commit?: (() => void) | undefined;
}

export type ResumeRunResult =
  /** A doubled decision (the run finished, or the gate was already resolved): a no-op, never a double advance. */
  | { readonly kind: 'settled'; readonly message: string }
  | {
      readonly kind: 'resumed';
      readonly engine: WorkflowEngine;
      readonly handle: RunHandle;
      readonly db: Db;
      readonly mediaCasRoot: string | undefined;
    };

/** What the stages of one resume share: the arguments `resumeRun` was called with, and the one fact derived from them. */
interface ResumeContext {
  readonly runId: string;
  readonly deps: ResumeRunDeps;
  readonly host: ResumeRunHost;
  readonly ports: ResumeRunPorts;
  readonly lifetime: RunLifetime;
  readonly resources: RunResources;
  readonly nativeProcesses: NativeProcessController | undefined;
}

/** The run this process rebuilt from its durable record, before any decision about it is taken. */
interface ParkedRun {
  readonly db: Db;
  readonly snapshot: RunResumeSnapshot;
  readonly workflow: WorkflowDefinition;
  readonly store: RunHistoryStore;
  readonly checkpointer: Checkpointer;
  readonly checkpoint: CheckpointState;
  readonly liveLease: RunLeaseSummary | undefined;
}

/** The one gate a request decides, with the request that carries its decision. A media continue decides none. */
interface GateAnswer {
  readonly request: ResumeGateRunRequest;
  readonly gateId: string;
}

/** What a request resolved to: a run with nothing left to decide, or the answer (a media continue has none) to carry on with. */
type ResumeDisposition =
  | { readonly kind: 'settled'; readonly message: string }
  | { readonly kind: 'proceed'; readonly answer: GateAnswer | undefined };

/** The provider resolver and MCP secret resolver a host's key resolution produced for this run's database. */
type ResumeKeys = ReturnType<NonNullable<ResumeRunDeps['resolveKeys']>>;

/**
 * The shared cross-process resume core ([ADR-0139](../../../../docs/decisions/0139-a-workflow-run-is-hosted-inside-the-home.md)
 * §1) — the only path that resumes a run: `relavium gate`, `relavium budget resume` and, from step 3, the Home.
 *
 * It runs in a **fresh process** from the original run, so it rebuilds the run's `WorkflowDefinition` and inputs
 * from the durable snapshot (2.H), reconstructs the checkpoint from the persisted event log, selects the gate or
 * budget decision and checks it against the gate's type or frozen allowance, refuses a stale quote before any
 * secret, key or MCP work, re-supplies the secrets, reconnects MCP with the preserved grants, builds the engine
 * and calls `engine.resumeFromCheckpoint`. Nothing is driven: the host does that with the returned handle.
 *
 * The order is the contract (ADR-0083 §6, ADR-0097): every refusal that needs no service happens first, and
 * what it acquires is registered in `resources` for the host to release.
 */
export async function resumeRun(
  request: ResumeRunRequest | PrivateDispatchRequest,
  deps: ResumeRunDeps,
  host: ResumeRunHost,
  ports: ResumeRunPorts,
  lifetime: RunLifetime,
  resources: RunResources,
): Promise<ResumeRunResult> {
  const { runId } = request;
  const ctx: ResumeContext = {
    runId,
    deps,
    host,
    ports,
    lifetime,
    resources,
    nativeProcesses: nativeProcessesForInvocation(lifetime.invocation),
  };
  const reviewed =
    request.kind === 'media' || request.kind === 'private-dispatch'
      ? undefined
      : request.reviewedGate;
  const checkReviewedGate = () => {
    if (
      reviewed &&
      (request.kind !== 'human' ||
        reviewed.runId !== request.runId ||
        reviewed.gateId !== request.gate)
    )
      throw new CliError('invalid_invocation', 'The gate changed. Review it again.');
  };
  checkReviewedGate();
  // A local producer publishes run:paused before finishing its lease release.
  // Let that turn drain before taking the read snapshot. A different process
  // that still owns the run must keep exclusive authority.
  await yieldImmediate();
  const parked = loadParkedRun(ctx, reviewed);
  const { db, workflow, snapshot } = parked;
  const hold =
    request.kind === 'private-dispatch' ? parked.checkpoint.pendingDispatchHold : undefined;
  const released = request.kind === 'private-dispatch' && pendingPrivateRelease(parked.checkpoint);
  if (
    request.kind === 'private-dispatch' &&
    (!ports.privateReview ||
      parked.liveLease ||
      (!released && (!hold || hold.sequenceNumber !== ports.privateReview.lastSequenceNumber)))
  )
    throw new CliError(
      'invalid_invocation',
      'Inspect the current private suspension before continuing.',
    );
  const disposition: ResumeDisposition =
    request.kind === 'private-dispatch'
      ? { kind: 'proceed', answer: undefined }
      : decideResume(parked, request, ctx);
  if (disposition.kind === 'settled') return disposition;

  // Unmarked CLI history identifies the job, but cannot prove the account.
  // Check before secret prompts, provider setup and opening any tool server.
  // Core repeats the binding against the actual checkpoint under the lease.
  if (!canBindMediaJobs(runId, parked.checkpoint.pendingMediaJobs, deps.providers)) {
    throw new CliError(
      'invalid_invocation',
      'This run remains parked. Verify the original provider account and job status before starting a new run.',
    );
  }

  // From here on a request either decides one gate (`answer` is set) or continues the media park (it is not): everything below that is
  // about a gate, a decision or a budget approval is asked of `answer` alone, so a media continue passes none of it and adds none of it.
  const { answer } = disposition;
  const resumeInvocation = resumeInvocationFor(answer, runId);
  const rejectsBudget =
    answer?.request.kind === 'budget' && answer.request.decision.decision === 'rejected';
  const admission = verifyResumeCatalogContract(snapshot, parked.checkpoint, rejectsBudget);
  if (
    !rejectsBudget &&
    workflow.workflow.nodes.some((node) => node.type === 'condition') &&
    hasInactiveCheckpointRoute(buildRunPlan(workflow), parked.checkpoint)
  )
    throw new CliError(
      'invalid_invocation',
      'A stored step has no active route. The run remains parked.',
    );
  // Only the originating chat can carry the exact private receipt through
  // scheduler admission. No legacy fallback for an attested history.
  const privateText = ports.privateReview
    ? restorePrivateReview(ctx, parked, ports.privateReview, request, rejectsBudget)
    : undefined;
  if (!rejectsBudget && admission === 'candidate-aware' && !privateText)
    throw new CliError(
      'invalid_invocation',
      'Reopen the originating chat and use /author → Private work. The run remains parked.',
    );
  const frozenInputs = parseInputs(snapshot.inputJson, runId);
  const inputs =
    ports.privateReview || request.kind === 'private-dispatch'
      ? frozenInputs
      : await resolveSecretInputs(frozenInputs, request, ports, resumeInvocation);
  lifetime.checkpoint();
  // A budget rejection is fatal and dispatches no agent: it needs no provider key and no tool server. A media continue DOES dispatch
  // (it polls the job's provider and runs what follows), so it resolves exactly what a gate answer resolves.
  const keys = rejectsBudget || privateText ? undefined : deps.resolveKeys?.(db);
  lifetime.checkpoint();
  const resolver = retainModelPlans(
    deps.providers ?? keys?.providers ?? createProviderResolver(deps.io.env),
  );
  const unavailable = rejectsBudget
    ? undefined
    : unavailableWorkflowProviderConnections(workflow, resolver);
  const providers =
    unavailable === undefined
      ? resolver
      : retainUnavailableProviders(resolver, unavailable.values());
  // Media host-wiring (2.S), the SAME helper `run` uses: a gate-resumed run that produces media must wire the
  // same CAS + retention + catalog as the original run (else it would be silently text-only). The checkpointer
  // stays. `save_to`'s scope root is the ORIGINAL run's project root when it still exists here (see
  // resolveSaveToRoot), else the resumer's cwd — so a same-machine resume writes under the original dir, while
  // a resume on a different machine / after that dir was deleted falls back gracefully instead of failing.
  const saveToRoot = resolveSaveToRoot(snapshot.projectRoot, deps.global.cwd);
  const wiring = buildMediaEngineWiring(
    db,
    host.homeDir,
    saveToRoot,
    host.config,
    lifetime.notification((m: string) => deps.io.writeErr(`${m}\n`)),
    providers.endpointKind,
  );
  // D15 catalog load-check on the resume path too (the SAME helper `run` uses) — re-validate the snapshot's
  // authored `output_modalities` against the CURRENT catalog, so a model that lost a capability between the
  // original run and this resume is rejected consistently (exit 2), not silently routed at runtime.
  // Rejecting a budget dispatches no model. Recovery of accepted jobs checks
  // status access on the recorded provider, independently of generation rights.
  if (!rejectsBudget)
    assertWorkflowCatalogValid(workflow, wiring.workflowModelCatalog, {
      legacyModalityAdmission: true,
      pollingMediaNodeIds: new Set(parked.checkpoint.pendingMediaJobs.map((job) => job.nodeId)),
      settledNodeIds: new Set(
        [...parked.checkpoint.nodeStates].flatMap(([id, state]) =>
          state.status === 'completed' || state.status === 'failed' || state.status === 'skipped'
            ? [id]
            : [],
        ),
      ),
      customRoute: (provider) => providers.endpointKind?.(provider) === 'custom',
    });
  // A budget rejection dispatches no agent. On continuation keep the frozen
  // grants for disconnected agents while acquiring tools only for viable plans.
  const skipAgents =
    unavailable === undefined ? undefined : unavailableWorkflowAgents(workflow, unavailable);
  const mcpRuntime =
    !privateText && skipAgents !== undefined && workflowDeclaresMcp(workflow, skipAgents)
      ? await connectResumeMcp(ctx, {
          workflow,
          saveToRoot,
          keys,
          skipAgents,
          snapshot: parked.snapshot,
        })
      : undefined;

  const engine = await buildResumeEngine(ctx, {
    privateText,
    parked,
    saveToRoot,
    wiring,
    mcpRuntime,
    providers,
  });
  lifetime.adoptEngine(engine, runId);
  // Same reconcile as the `run` path (ADR-0078 §4/§5, ADR-0079 §7) — a gate resume is equally "the next
  // `relavium` start", and it is the one a user reaches for after seeing the `durabilityUncertain` exit code
  // on a gated run. The run this command resumes is parked at its gate, so `reconcile()` leaves it alone.
  lifetime.checkpoint();
  await tryReconcile(
    (onRecoveryIncomplete) => engine.reconcile(onRecoveryIncomplete),
    lifetime.notification((text: string) => deps.io.writeErr('warning: ' + text + '\n')),
  );
  lifetime.checkpoint();
  // THE COMMIT POINT (H1): the last checkpoint is behind us and the engine is next, so nothing may stop the leg between the two.
  ports.commit?.();
  const handle = await resumeOrFail(
    engine,
    {
      runId,
      eventConsumption: 'iterated',
      workflow,
      inputs,
      ...(hold === undefined ? {} : { dispatchHoldSequenceNumber: hold.sequenceNumber }),
      ...(privateText?.approvalCeiling === undefined
        ? {}
        : { approvalCeilingMicrocents: privateText.approvalCeiling }),
      ...(released ? { releasedDispatchSequenceNumber: parked.checkpoint.lastSequenceNumber } : {}),
      // A media continue names neither: the engine then re-attaches the parked jobs and refuses a run that also waits on a gate.
      ...(answer === undefined ? {} : { gateId: answer.gateId, decision: answer.request.decision }),
    },
    () => ownershipChanged(parked, ctx),
  );
  lifetime.adoptHandle(handle);
  return { kind: 'resumed', engine, handle, db, mediaCasRoot: wiring.media.casRoot };
}

/**
 * Open the history database and rebuild the run from it: the frozen snapshot, the workflow it holds, and the checkpoint folded fresh from the
 * persisted event log. Every refusal here (no such run, no resumable state) leaves the run exactly as it was.
 */
function loadParkedRun(ctx: ResumeContext, reviewed?: ReviewedGate): ParkedRun {
  const { runId, ports, lifetime, resources } = ctx;
  lifetime.checkpoint();
  const opened = acquireNativeResource((captureClose) => ports.openDb(captureClose), {
    assertAdmitting: () => lifetime.checkpoint(),
    captureClose: (close) => {
      resources.captureHistoryClose(close);
    },
    cleanupUncertain: (cause) => lifetime.cleanupFailed(cause),
    isStoppedFailure: (cause) => lifetime.isStoppedFailure(cause),
  });
  const snapshot = loadRunSnapshot(opened.db, runId);
  if (snapshot === undefined) {
    throw new CliError('invalid_invocation', `no run found with id ${runId}`);
  }

  const workflow = parseSnapshot(snapshot.workflowDefinitionSnapshot, runId);

  // The workflow-scoped store records the NEW resume events (persist-before-deliver) and resolves the
  // workflow id for the engine's identity guard; the checkpointer reconstructs the paused state from the log.
  // `projectRoot` is intentionally OMITTED here: the engine never re-emits `run:started` on resume, so the only
  // consumer of `deps.projectRoot` (the run:started insert) is unreachable — the original run already persisted
  // `runs.project_root` at its start, and this resume READS it back via `snapshot.projectRoot` above.
  const store = createRunHistoryStore(opened.db, {
    uuid: () => randomUUID(),
    now: () => Date.now(),
    workflow: {
      slug: workflow.workflow.id,
      name: workflow.workflow.name ?? workflow.workflow.id,
      definitionJson: snapshot.workflowDefinitionSnapshot,
    },
  });
  let admissionSequence: number | undefined;
  const loadVerified = (id: string) => {
    const current = readHistoryCheckpoint(store, id, reviewed);
    if (current === undefined) return undefined;
    const row = loadRunSnapshot(opened.db, id);
    if (
      row === undefined ||
      row.workflowDefinitionSnapshot !== snapshot.workflowDefinitionSnapshot ||
      row.inputJson !== snapshot.inputJson ||
      row.projectRoot !== snapshot.projectRoot ||
      row.catalogAdmissionVersion !== snapshot.catalogAdmissionVersion ||
      row.privateAuthorityBindingJson !== snapshot.privateAuthorityBindingJson ||
      row.triggerMetadata !== snapshot.triggerMetadata
    )
      throw new CliError(
        'invalid_invocation',
        'The frozen run record changed. Open the run again.',
      );
    // Even an unknown-version budget rejection must prove row/event agreement.
    verifyResumeCatalogContract(row, current, true);
    if (ports.privateReview) {
      verifyPrivateOwner(opened.db, ports.privateReview, id, current.lastSequenceNumber);
      // The second load is under the lease, after the ordinary reconcile pass.
      if (admissionSequence !== undefined && !current.pendingDispatchHold)
        assertPrivateTerminalClear(ports.privateReview, id);
    }
    // The first read selects the leg; the engine subsequently loads under its
    // lease. A changed checkpoint can change a budget rejection into ordinary
    // continuation. A marked leg cannot switch to fresh dispatch.
    if (row.catalogAdmissionVersion !== null) {
      if (admissionSequence !== undefined && admissionSequence !== current.lastSequenceNumber)
        throw new CliError('invalid_invocation', 'The run advanced. Open it again.');
      admissionSequence = current.lastSequenceNumber;
    }
    const scopedExposure = restoreRunRouteExposure(opened.db, id, current.lastSequenceNumber);
    return scopedExposure === 0
      ? current
      : {
          ...current,
          conservativeCostMicrocents: addRecoveredExposure(
            current.conservativeCostMicrocents,
            scopedExposure,
          ),
        };
  };
  // A second read under the engine lease is always for execution. It must
  // independently refuse an uncertain send, whatever the earlier read saw.
  const checkpointer: Checkpointer = {
    load: async (id) => {
      const current = loadVerified(id);
      if (current) assertNoRunRouteRedispatch(opened.db, id, current);
      return await Promise.resolve(current);
    },
  };
  // A completed owner can publish the terminal events and release its lease
  // between two reads. Never pair an in-flight checkpoint with that later
  // lease state. Keep this a synchronous read transaction, before any prompt.
  const parked = opened.db.transaction(() => {
    // Compare the lease at snapshot creation. A long fold cannot see renewals.
    const liveLease = readLiveLease(opened.db, runId, Date.now());
    const checkpoint = loadVerified(runId);
    if (checkpoint === undefined)
      throw new CliError('invalid_invocation', `run ${runId} has no resumable state`);
    if (!liveLease) assertNoRunRouteRedispatch(opened.db, runId, checkpoint);
    return {
      db: opened.db,
      snapshot,
      workflow,
      store,
      checkpointer,
      checkpoint,
      liveLease,
    };
  });
  lifetime.checkpoint();
  return parked;
}

/** The selection a request makes over the checkpoint: the media park, the one budget gate, or the one human gate. */
function selectForRequest(
  checkpoint: CheckpointState,
  request: ResumeRunRequest,
): GateSelection | MediaSelection {
  if (request.kind === 'media') return selectMediaPark(checkpoint);
  if (request.kind === 'budget') return selectBudgetGate(checkpoint, request.gate);
  return selectGate(checkpoint, checkpoint.runStatus, request.gate);
}

/** The gate answer a selection yields, or none: a media continue decides no gate. */
function answerFor(
  request: ResumeRunRequest,
  selection: GateSelection | MediaSelection,
): GateAnswer | undefined {
  if (request.kind === 'media' || selection.kind !== 'resume') return undefined;
  return { request, gateId: selection.gateId };
}

/**
 * Select the gate (or the media park) the request names and refuse what cannot proceed: an invalid selection, a media park another process
 * is working now, a decision that does not fit its gate, a stale budget quote. Every refusal here needs no secret, key or tool server.
 */
function decideResume(
  parked: ParkedRun,
  request: ResumeRunRequest,
  ctx: ResumeContext,
): ResumeDisposition {
  // The reconstructed `checkpoint.runStatus` is the authoritative run state (folded fresh from the event log
  // right here), so it drives the terminal/idempotency decision — not the `runs.status` column, which a
  // racing process could have advanced between the snapshot read and now (and which the engine would then
  // surface as a closed-handle resume → a misleading exit 1).
  const selection = selectForRequest(parked.checkpoint, request);
  if (selection.kind === 'invalid') {
    throw new CliError('invalid_invocation', selection.message);
  }
  if (selection.kind === 'idempotent') {
    // A doubled decision (run finished / gate already resolved) — a clean no-op, NOT a double-advance.
    const others = parked.checkpoint.pendingGates;
    if (
      request.kind !== 'media' &&
      others.length &&
      parked.checkpoint.runStatus === 'paused' &&
      (ctx.deps.noticeSurface === 'tui' ||
        (!ctx.deps.global.json && interactiveReport(ctx.deps.io)))
    )
      return {
        kind: 'settled',
        message: selection.message + '. ' + gateProgress(ctx, parked.checkpoint, parked.liveLease),
      };
    return { kind: 'settled', message: selection.message };
  }

  // The live owner handles dispatch. A pending sibling must wait, including
  // when runs.status still reads paused. Never take secrets or start a server.
  if (parked.liveLease) {
    const message =
      request.kind === 'media'
        ? MEDIA_RESUME_REFUSALS.liveLease
        : gateProgress(ctx, parked.checkpoint, parked.liveLease);
    if (request.kind !== 'media') throw new GateOwnedBeforeSubmission(message);
    throw new CliError('run_owned_elsewhere', message);
  }

  const answer = answerFor(request, selection);
  if (answer !== undefined) assertAnswerAdmissible(parked, answer, ctx);
  return { kind: 'proceed', answer };
}

/** A decision must fit its gate's type, and an approved budget must still match the current prices the frozen quote was made from. */
function assertAnswerAdmissible(parked: ParkedRun, answer: GateAnswer, ctx: ResumeContext): void {
  const { request: given, gateId } = answer;
  const pending = parked.checkpoint.pendingGates.find((entry) => entry.gateId === gateId);
  if (given.kind !== 'budget') {
    assertDecisionFitsGateType(parked.workflow, pending?.nodeId, given.decision);
    return;
  }
  assertBudgetDecision(pending?.allowance, given.decision);
  // Recorded priced quantities let stale rates refuse before secrets/key-resolver construction/MCP.
  // A match grants nothing; the later full preparation reads a fresh price snapshot again.
  const { env } = ctx.deps.io;
  const cwd = resolveSaveToRoot(parked.snapshot.projectRoot, ctx.deps.global.cwd);
  if (
    given.decision.decision === 'approved' &&
    pending?.allowance?.kind === 'frozen' &&
    !budgetAllowancePricesMatch(
      pending.allowance.quote,
      readBudgetPricingOverlay(parked.db),
      (entry, frozen) => {
        const resolve = createReviewedModelResolver({
          ...reviewedRouteOptions(ctx.host.homeDir, cwd, env),
          workflow: true,
          env,
        });
        const adapter = resolve(entry.provider, entry.model);
        if (adapter === undefined) return false;
        const plan = prepareOutputCapPlan({
          provider: entry.provider,
          model: entry.model,
          endpoint: 'custom',
          maxTokens: frozen.outputLimit,
          providerOptions: undefined,
        });
        const scope = quoteScopedSpend(
          adapter,
          { model: entry.model, messages: [], maxTokens: frozen.outputLimit },
          plan,
          {
            kind: 'run',
            id: ctx.runId,
            runNodeId: pending.nodeId,
            runStartedAt: parked.checkpoint.startedAtMs,
          },
        );
        return (
          scope?.routeKey === frozen.routeKey &&
          scope.priceSha256 === frozen.priceSha256 &&
          scope.reserved === frozen.microcents &&
          scope.inputLimit === frozen.inputLimit &&
          scope.outputLimit === frozen.outputLimit
        );
      },
    )
  )
    throw new CliError(
      'invalid_invocation',
      'the frozen budget quote no longer matches current pricing; reject this gate and start a new run',
    );
}

/** The copyable shell invocation for an answer. A media continue has none: the shell never continues a media park (a product decision, not this core's). */
function resumeInvocationFor(answer: GateAnswer | undefined, runId: string): string | undefined {
  if (answer === undefined) return undefined;
  return formatResumeInvocation(
    resumeCommandBase(answer.request.kind, runId, answer.gateId),
    answer.request.kind,
    answer.request.decision,
  );
}

const runMcpNetworkBindings = z.object({
  mcpNetworkBindingsV1: z
    .array(z.tuple([z.string().min(1), z.string().regex(/^[a-f0-9]{64}$/u)]))
    .min(1)
    .max(512),
});

function readFrozenMcpNetworkBindings(metadata: string | undefined): ReadonlyMap<string, string> {
  if (metadata === undefined) return new Map();
  try {
    const { mcpNetworkBindingsV1: entries } = runMcpNetworkBindings.parse(JSON.parse(metadata));
    const bindings = new Map(entries);
    if (bindings.size === entries.length) return bindings;
  } catch {
    // An absent, unknown or damaged record carries no authority.
  }
  return new Map();
}

/** Reconnect the workflow's MCP servers with the preserved grants; the runtime is registered in `resources` for the host to release. */
async function connectResumeMcp(
  ctx: ResumeContext,
  input: {
    readonly workflow: WorkflowDefinition;
    readonly saveToRoot: string;
    readonly keys: ResumeKeys | undefined;
    readonly skipAgents: ReadonlySet<string>;
    readonly snapshot: RunResumeSnapshot;
  },
): Promise<WorkflowMcpRuntime | undefined> {
  const { runId, deps, host, ports, lifetime, resources, nativeProcesses } = ctx;
  const frozenNetworkBindings = readFrozenMcpNetworkBindings(input.snapshot.triggerMetadata);
  const originalRoot = input.snapshot.projectRoot;
  const canonical =
    deps.global.configPath === undefined &&
    frozenNetworkBindings.size > 0 &&
    originalRoot !== null &&
    isExistingDirectory(originalRoot) &&
    projectRootOf(input.saveToRoot) === originalRoot;
  const registrations = canonical
    ? readMcpRegistrations({ cwd: input.saveToRoot, home: host.homeDir }).map(
        ({ registration }) => registration,
      )
    : host.config.mcpServers;
  const mcpRuntime = await resources.connectMcp(() =>
    connectWorkflowMcp(input.workflow, {
      ...(host.config.chat.commandIsolation === 'isolated' ? { requireIsolation: true } : {}),
      ...(nativeProcesses === undefined ? {} : { nativeProcesses }),
      cwd: input.saveToRoot,
      preserveFrozenGrants: true,
      skipAgents: input.skipAgents,
      connectSignal: lifetime.signal,
      assertAdmitting: () => lifetime.checkpoint(),
      onFailure: (cause) => {
        if (!lifetime.isStoppedFailure(cause)) lifetime.failure(cause);
      },
      onCloseError: resources.reportMcpCloseFailure,
      budget: lifetime.invocation.registry.budget,
      work: resources.mcpWork,
      registrations,
      frozenNetworkBindings,
      ...(canonical ? { networkRegistrationHome: host.homeDir } : {}),
      resolveSecret:
        deps.mcpSecretResolver ??
        input.keys?.mcpSecretResolver ??
        createMcpSecretResolver(deps.io.env),
      artifact: `frozen run ${runId}`,
      consentGate: ports.consentGate(host.homeDir),
      ...(deps.startMcpClient === undefined ? {} : { startMcpClient: deps.startMcpClient }),
    }),
  );
  lifetime.checkpoint();
  if (mcpRuntime !== undefined) surfaceMcpSkipped(deps.io, mcpRuntime.client.skipped);
  return mcpRuntime;
}

/** Build the engine this leg resumes the run on, wired exactly as the original run's engine was. */
async function buildResumeEngine(
  ctx: ResumeContext,
  input: {
    readonly privateText: PrivateTextRunPreparation | undefined;
    readonly parked: ParkedRun;
    readonly saveToRoot: string;
    readonly wiring: MediaEngineWiring;
    readonly mcpRuntime: WorkflowMcpRuntime | undefined;
    readonly providers: ProviderResolver;
  },
): Promise<WorkflowEngine> {
  const { deps, host, lifetime, nativeProcesses } = ctx;
  const { parked, saveToRoot, wiring, mcpRuntime, providers } = input;
  const { db, store, checkpointer } = parked;
  lifetime.checkpoint();
  function resumeAccess() {
    if (input.privateText) return privateAdmissionChecks(input.privateText, providers, db);
    if (parked.snapshot.catalogAdmissionVersion !== null) return {};
    // 2.5.A (ADR-0055): wire the SAME read+write fs + process ToolHost the `relavium run` path wires, jailed
    // to the ORIGINAL run's project root (`saveToRoot` — the original `runs.project_root` when it still exists
    // on this machine, else the resumer's cwd, exactly like the `save_to` root) at the resolved `fs_scope`. So a
    // tool-using agent node on the FAR side of a human gate reads/writes the ORIGINAL project context
    // (checkpoint/resume parity), not the gate caller's directory, and not `tool_unavailable`.
    return {
      toolEnv: {
        operatorHomeDir: host.homeDir,
        workspaceDir: saveToRoot,
        commandIsolation: host.config.chat.commandIsolation,
        extraInstructionPaths: host.config.instructions.extraFiles,
        fsScopeTier: host.config.fsScope ?? 'sandboxed',
        ...(nativeProcesses === undefined ? {} : { nativeProcesses }),
      },
    } as const;
  }
  // The ADR-0065 §2 user-pricing overlay (2.5.G S10) — read from the SAME durable `history.db`, so the resumed
  // workflow's post-gate continuation enforces `budget.max_cost_microcents` on a user-priced model exactly like
  // the original `run` did (pre-egress + realized). Without it a gated run would silently uncap that model on the
  // far side of the gate — the very ADR-0064 §6 gap this closes. Non-fatal read (an empty map ⇒ no user pricing).
  const resolvePrice = readUserPricingOverlay(db);
  lifetime.checkpoint();
  return (deps.buildEngine ?? defaultBuildEngine)({
    ...(deps.global.json ? { includeAttemptEvidence: false } : {}),
    ...(mcpRuntime === undefined
      ? {}
      : {
          mcp: {
            toolDefs: mcpRuntime.client.toolDefs,
            capability: mcpRuntime.client.capability,
          },
        }),
    // The durable effect journal (ADR-0080). A gate resume runs the FAR side of a human gate, which is
    // precisely where a tool-using agent node does its work — leaving it unwired refused every effectful
    // tool on exactly the path the gate exists to enable.
    effectJournal: (correlation) =>
      createEffectJournalPort(
        createEffectJournalStore(db, { uuid: randomUUID, now: Date.now }),
        correlation,
        { providerAttempt: 1, toolCallId: 'gate' },
      ),
    // …and its READ half. THIS is the gate's home surface: a gate resume is the canonical "the process
    // died mid-node and came back" case, which is exactly what effect-journal.md §4 exists to refuse.
    effectResume: createEffectResumePort(
      createEffectJournalStore(db, { uuid: randomUUID, now: Date.now }),
    ),
    providers,
    // ADR-0071 §6: the far side of a gate re-runs agent nodes, so an authored tier the bound model rejects is
    // withheld here too — and this surface has no other safety net (no picker, no footer, no client-side check).
    // stderr, never stdout (`--json`).
    onEffortWithheld: onceEffortNotice(
      lifetime.notification((note: string) => deps.io.writeErr(`warning: ${note}\n`)),
    ),
    noticeSurface: deps.noticeSurface,
    // ADR-0071 §K7: a resumed agent node on an unpriced model degrades to `allow`, so `budget.max_cost_microcents`
    // did not apply to it — say so on stderr (never stdout, `--json`). `budget.strict_cost_cap` blocks instead.
    onUnpriced: lifetime.notification(
      (model: string, capMicrocents: number, modalities?: readonly MediaBilledModality[]) =>
        deps.io.writeErr(
          `warning: ${unpricedModelNote(model, capMicrocents, 'budget.strict_cost_cap', modalities, deps.noticeSurface)}\n`,
        ),
    ),
    // ADR-0074 §3: new egress is HELD while a resumed media job submitted by an older Relavium settles — its
    // cost basis was not recorded, so the cap cannot be trusted until the job reports its real charge. Say so,
    // or a resume looks like an unexplained stall. stderr, never stdout (`--json` stays a pure event stream).
    // stderr, never stdout, so `--json` stays a pure event stream. The SENTENCE is
    // {@link legacyMediaJobHoldNotice} so it can be pinned directly — this sink reached the terminal for the
    // first time only when the engine wiring was fixed, and nothing had ever rendered it.
    onLegacyMediaJobHold: lifetime.notification((nodeIds: readonly string[]) => {
      deps.io.writeErr(legacyMediaJobHoldNotice(nodeIds));
    }),
    ...resumeAccess(),
    host: createCliHost(store, {
      operatorHomeDir: host.homeDir,
      checkpointer,
      media: wiring.media,
      // Same outbox as the  path, and it must be the SAME FILE: a gate resume settles a run whose
      // terminal a different process may already have failed to write (ADR-0078 §4).
      terminalOutboxPath: terminalOutboxPath(host.homeDir),
      // Same durable lease as the `run` path — a gate resume is exactly where two processes contend.
      runLeases: createRunLeasePort(store),
    }),
    resolveMediaSurface: wiring.resolveMediaSurface,
    ...(wiring.maxTokensEstimate === undefined
      ? {}
      : { maxTokensEstimate: wiring.maxTokensEstimate }),
    ...(wiring.mediaCostEstimate === undefined
      ? {}
      : { mediaCostEstimate: wiring.mediaCostEstimate }),
    ...(resolvePrice.size === 0 ? {} : { resolvePrice }),
  });
}

/** The chosen gate, or a typed disposition: an idempotent no-op (exit 0) or an invalid invocation (exit 2). */
type GateSelection =
  | { readonly kind: 'resume'; readonly gateId: string }
  | { readonly kind: 'idempotent'; readonly message: string }
  | { readonly kind: 'invalid'; readonly message: string };

/**
 * Choose which gate to resume — or report an idempotent no-op / invalid invocation. Budget gates
 * (`isBudgetGate`) are excluded: they are the `relavium budget resume` surface (ADR-0028), not a human gate.
 * Auto-fills when exactly one human gate is pending; requires `--gate` to disambiguate more than one.
 */
export function selectGate(
  checkpoint: CheckpointState,
  status: RunStatus,
  requested: string | undefined,
): GateSelection {
  if (TERMINAL_STATUSES.has(status)) {
    return { kind: 'idempotent', message: `run ${status}; nothing to resume` };
  }
  const pending = checkpoint.pendingGates.filter((gate) => !gate.isBudgetGate);
  const resolved = new Set(checkpoint.resolvedGateIds);
  for (const budget of checkpoint.resolvedBudgetGateIds ?? []) resolved.delete(budget);

  if (requested !== undefined) {
    if (pending.some((gate) => gate.gateId === requested)) {
      return { kind: 'resume', gateId: requested };
    }
    if (resolved.has(requested)) {
      return {
        kind: 'idempotent',
        message: `gate ${sanitizeInline(requested)} already resolved`,
      };
    }
    return {
      kind: 'invalid',
      message: `no pending gate ${requested} on run${pendingList(pending)}`,
    };
  }
  if (pending.length === 0) {
    return resolved.size > 0
      ? { kind: 'idempotent', message: 'the run has no pending human gate (already resolved)' }
      : { kind: 'invalid', message: 'the run is not paused at a human gate' };
  }
  const [only, ...rest] = pending;
  if (rest.length === 0 && only !== undefined) {
    return { kind: 'resume', gateId: only.gateId }; // exactly one human gate pending → auto-fill
  }
  return {
    kind: 'invalid',
    message: `more than one gate is pending — pass --gate <gateId>:${pendingList(pending)}`,
  };
}

/** What a media continue resolved to: the park to continue, or a disposition that ends the request. */
type MediaSelection =
  | Exclude<GateSelection, { readonly kind: 'resume' }>
  | { readonly kind: 'media' };

/**
 * Whether `checkpoint` is a media-only park a continue may re-attach: a run that already ended is the same clean no-op a doubled decision
 * is; anything else must be PARKED, with no gate or budget gate open (those need a decision no continue carries) and at least one media
 * job in flight. It reads the checkpoint this process folded BEFORE it holds the lease, so it is a refusal that costs nothing and not a
 * guarantee: the engine reads the checkpoint again under the lease and checks the same facts (`run_not_paused`,
 * `pending_gate_requires_decision`).
 */
export function selectMediaPark(checkpoint: CheckpointState): MediaSelection {
  if (TERMINAL_STATUSES.has(checkpoint.runStatus)) {
    return { kind: 'idempotent', message: `run ${checkpoint.runStatus}; nothing to resume` };
  }
  if (checkpoint.runStatus !== 'paused')
    return { kind: 'invalid', message: MEDIA_RESUME_REFUSALS.notParked };
  if (checkpoint.pendingGates.length > 0)
    return { kind: 'invalid', message: MEDIA_RESUME_REFUSALS.pendingGate };
  if (checkpoint.pendingMediaJobs.length === 0)
    return { kind: 'invalid', message: MEDIA_RESUME_REFUSALS.noMediaJobs };
  return { kind: 'media' };
}

/**
 * Refuse a continue of a run whose lease another process holds and has not let expire. It reads the ownership row the Active tab reads for
 * stalled runs (`loadRunLeases`) and writes nothing; it is an early, cheap refusal and not a guarantee, because the lease can be taken
 * between this read and the engine's acquire, which stays the authority and refuses the same way (`run_owned_elsewhere`).
 */
function readLiveLease(db: Db, runId: string, nowMs: number): RunLeaseSummary | undefined {
  const lease = createRunHistoryReader(db).loadRunLeases([runId]).get(runId);
  return lease !== undefined && lease.expiresAt > nowMs ? lease : undefined;
}

// Keep the holder and retry guidance a gate answer gets on losing the
// engine's acquire (ADR-0079). Use the same snapshot as the early refusal.
// Only the pre-dispatch lease check can attest that no answer was sent.
export class GateOwnedBeforeSubmission extends CliError {
  constructor(message: string) {
    super('run_owned_elsewhere', message);
  }
}

// A lease can renew, so this is the time to check again, not a promise.
// A snapshot is advisory. Another process may already be advancing it.
// A lost lease never licenses a replay and no draft or answer is echoed.
function gateProgress(ctx: ResumeContext, checkpoint?: CheckpointState, lease?: RunLeaseSummary) {
  const refresh = 'Refresh with ' + relaviumRunCommand('status', ctx.runId) + '.';
  const pending = checkpoint?.pendingGates;
  const shown = pending
    ?.slice(0, 4)
    .map(
      (gate) =>
        (gate.isBudgetGate ? 'budget ' : 'gate ') +
        (/^[a-zA-Z0-9_.:-]{1,160}$/u.test(gate.gateId)
          ? redactSourceExcerpt(gate.gateId)
          : '(see run)'),
    );
  const state = pending?.length
    ? 'Pending at last check (' +
      pending.length +
      ') · ' +
      shown?.join(', ') +
      (pending.length > 4 ? ' …' : '') +
      '.'
    : 'Verify which decisions remain.';
  if (ctx.deps.noticeSurface === 'tui') {
    const count = pending ? ` · ${pending.length} pending` : '';
    return [
      `Refresh /workflows${count}.`,
      lease ? gateOwnerNotice(lease, true) : undefined,
      state,
      'Answer only a gate still pending.',
    ]
      .filter(Boolean)
      .join(' ');
  }
  return [
    lease ? gateOwnerNotice(lease) : undefined,
    state,
    refresh,
    'Answer only a gate still pending.',
  ]
    .filter(Boolean)
    .join(' ');
}

function ownershipChanged(parked: ParkedRun, ctx: ResumeContext) {
  const notice = 'Run ownership changed. ';
  try {
    return parked.db.transaction(() => {
      const lease = readLiveLease(parked.db, ctx.runId, Date.now());
      return notice + gateProgress(ctx, readHistoryCheckpoint(parked.store, ctx.runId), lease);
    });
  } catch {
    return notice + gateProgress(ctx);
  }
}

function gateOwnerNotice(lease: RunLeaseSummary, compact = false): string {
  const owner = /^[a-zA-Z0-9_-]{1,64}$/u.test(lease.ownerId)
    ? ` (held by ${redactSourceExcerpt(lease.ownerId)})`
    : '';
  const seconds = Math.max(0, Math.ceil((lease.expiresAt - Date.now()) / 1000));
  if (compact) return `another process owns this run. Check again in ${String(seconds)}s.${owner}`;
  return `another process owns this run${owner} — check again in ${String(seconds)}s or when it finishes.`;
}

function pendingList(pending: readonly { readonly gateId: string }[]): string {
  return pending.length === 0 ? '' : ` (pending: ${pending.map((gate) => gate.gateId).join(', ')})`;
}

/** Validate frozen JSON against the historical contract; new author-only rules never rewrite a parked run. */
function parseSnapshot(snapshotJson: string, runId: string): WorkflowDefinition {
  try {
    return WorkflowSnapshotSchema.parse(JSON.parse(snapshotJson));
  } catch (err) {
    throw new CliError(
      'invalid_invocation',
      `the stored workflow snapshot for run ${runId} could not be parsed`,
      { cause: err },
    );
  }
}

/** A non-null, non-array object — the shape a run's restored inputs must have (a guard, so no `as` cast). */
function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Restore the run's inputs from the frozen `input_json`. A corrupt / non-object value is an exit-2 fault
 * (matching {@link parseSnapshot}) — never a silent `{}`, which would resume with every `{{ inputs.x }}`
 * evaluating to `undefined` and fail confusingly at a downstream node instead of cleanly up front.
 */
function parseInputs(inputJson: string, runId: string): Record<string, unknown> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(inputJson);
  } catch (err) {
    throw new CliError(
      'invalid_invocation',
      `the stored inputs for run ${runId} could not be parsed`,
      { cause: err },
    );
  }
  if (!isPlainObject(parsed)) {
    throw new CliError(
      'invalid_invocation',
      `the stored inputs for run ${runId} are not a JSON object`,
    );
  }
  return parsed; // narrowed by isPlainObject — no cast
}

/**
 * How many names a refusal lists before the rest become a count — the convention this file already uses for
 * held nodes. A malformed paste on the SECRET channel would otherwise produce a stderr line as long as the
 * payload, echoing whatever the user pasted.
 */
const MAX_REPORTED_SECRET_NAMES = 8;

function nameList(names: readonly string[]): string {
  return names.length <= MAX_REPORTED_SECRET_NAMES
    ? names.join(', ')
    : `${names.slice(0, MAX_REPORTED_SECRET_NAMES).join(', ')}, and ${String(names.length - MAX_REPORTED_SECRET_NAMES)} more`;
}

/** The remedy a refusal names for a run whose secrets were not supplied; the shell's own reader reuses it. */
export function secretPipeHint(resumeInvocation: string | undefined): string {
  return resumeInvocation === undefined
    ? 'Re-run the same decision with the recorded run and gate IDs and --secret-stdin, supplying name=value lines on stdin.'
    : "Pipe the run's secret inputs as name=value lines on stdin — e.g. " +
        `\`printf 'api_key=%s\\n' "$VALUE" | ${resumeInvocation} --secret-stdin\` ` +
        '(a credential is never passed as an argument).';
}

/**
 * Re-supply the run's `secret` inputs, or refuse the resume
 * ([ADR-0083](../../../../docs/decisions/0083-input-admission-and-a-resume-that-verifies-its-own-identity.md)
 * §6).
 *
 * The durable record holds a `secret` input as `{ secret: true, ref }` and nothing else — there is no
 * credential in it to restore. Passing the placeholder through would let a post-gate `{{ inputs.<secret> }}`
 * evaluate to a marker object; the engine refuses that outright (`secret_input_missing`), and this refuses it
 * earlier with a message that names the remedy.
 *
 * **`name=value` lines on stdin, behind an explicit `--secret-stdin`.** The flag is what keeps the command
 * from blocking on a pipe nobody attached, and the VALUES never appear in argv, where a credential leaks to
 * `ps`, shell history and CI logs. The name in the line is not itself a secret, and carrying it there rather
 * than in a repeated flag removes the order dependency that would silently swap two credentials.
 *
 * Every masked slot must be supplied and nothing else may be. This function checks only the NAMES: a missing
 * slot and an unexpected one (refused without reflecting its untrusted bytes). A blank value is NOT checked
 * here — the refusal lives in the shell's `parseSecretLines`, because the engine would accept `''` as
 * "re-supplied" and a blank line in a piped heredoc is the likeliest way to produce one by accident. A host
 * port other than the CLI's (the Home's) must therefore refuse a blank value itself.
 */
async function resolveSecretInputs(
  inputs: Record<string, unknown>,
  request: ResumeRunRequest,
  ports: ResumeRunPorts,
  resumeInvocation: string | undefined,
): Promise<Record<string, unknown>> {
  const masked = Object.keys(inputs).filter(
    (key) => MaskedSecretSchema.safeParse(inputs[key]).success,
  );
  if (masked.length === 0) {
    if (request.secretStdin === true) {
      throw new CliError(
        'invalid_invocation',
        `run ${request.runId} has no \`secret\` inputs to re-supply — drop --secret-stdin.`,
      );
    }
    return inputs;
  }
  if (request.secretStdin !== true) {
    // A media continue has no gate to name and no shell command to copy (`secretPipeHint` speaks of both): it says what is missing and stops.
    const remedy = request.kind === 'media' ? '' : ` ${secretPipeHint(resumeInvocation)}`;
    throw new CliError(
      'invalid_invocation',
      `run ${request.runId} needs its \`secret\` input(s) [${masked.join(', ')}] re-supplied to ${request.kind === 'media' ? 'continue' : 'resume'} — ` +
        `they are never persisted.${remedy}`,
    );
  }
  const supplied = await ports.secretInputs({
    resumeInvocation,
    maskedSlots: Object.freeze([...masked]),
  });
  const missing = masked.filter((name) => !Object.hasOwn(supplied, name));
  if (missing.length > 0) {
    throw new CliError(
      'invalid_invocation',
      `stdin did not supply the \`secret\` input(s) [${nameList(missing)}] this run needs.`,
    );
  }
  const unexpected = Object.keys(supplied).filter((name) => !masked.includes(name));
  if (unexpected.length > 0) {
    throw new CliError(
      'invalid_invocation',
      `stdin supplied a name that run ${request.runId} has no \`secret\` slot for.`,
    );
  }
  // A fresh null-prototype map, filled from the restored inputs and then the re-supplied secrets — never a
  // spread of a `JSON.parse` result into a `{}`, which would put an input named `__proto__` through the
  // prototype setter (ADR-0083 §7, the same hazard the engine's own accumulators avoid).
  const merged: Record<string, unknown> = Object.create(null) as Record<string, unknown>;
  for (const key of Object.keys(inputs)) merged[key] = inputs[key];
  for (const key of Object.keys(supplied)) merged[key] = supplied[key];
  return merged;
}
