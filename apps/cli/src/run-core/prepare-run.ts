import { assertPrivateEffort } from '../authoring/private-effort.js';
import { CompositionPrompts, type CompositionInteraction } from './composition-prompts.js';
import { reviewTreeClosure } from './composition-close.js';
import { treeReview } from './composition-review.js';
import { compositionRoute, prepareCompositionRun } from './composition-run.js';
import { readCompositionTree } from '../workflows/composition-files.js';
import { tryReconcile } from '../history/reconcile-warning.js';
import { classified, incident } from '../diagnostics/source.js';
import {
  assertAuthoredLaunchIdentity,
  observePathIdentity,
  samePathIdentity,
  type AuthoredLaunchIdentity,
} from './artifact-identity.js';
import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import {
  isIssuedPrivateSourceForRun,
  type PrivateRunSourceStore,
  type PrivateTemporaryRunSource,
} from '../authoring/private-run-source.js';
import { inspectMarkedTextProfile, verifiedOfficialTextRoute } from './marked-text-facts.js';

import { freshCompositionIssue } from '@relavium/core';
import {
  createClosedRunHandle,
  type EffectCorrelation,
  parseWorkflow,
  resolveAndValidateWorkflowInputs,
  type RunHandle,
  type WorkflowDefinition,
  type WorkflowEngine,
  WorkflowParseError,
} from '@relavium/core';
import {
  compositionInvocationDigest,
  matchingCompositionRoots,
  createEffectJournalPort,
  createEffectJournalStore,
  createProviderStore,
  createEffectResumePort,
  createRunLeasePort,
  createPrivateRunCustody,
  type Db,
} from '@relavium/db';
import {
  CATALOG_ADMISSION_VERSIONS,
  isBuiltInLlmProviderId,
  type MediaBilledModality,
} from '@relavium/shared';

import {
  advisoryLines,
  checkAuthoredWorkflow,
  checkAuthoredWorkflowToolArms,
  resolveAuthoredWorkflow,
} from '../authoring/preflight.js';
import { warnSnapshotLiterals } from '../authoring/snapshot-notice.js';
import { onceEffortNotice, unpricedModelNote } from '../chat/effort-notice.js';
import {
  assertOrdinaryInputsAllowed,
  inputAdmissionMessage,
  resolveInputs,
} from '../commands/inputs.js';
import { assertWorkflowCatalogValid } from '../commands/drive.js';
import type { LocalDbNoticeContext } from '../db/checkpoint-notice.js';
import { loadResolvedConfig } from '../config/load.js';
import type { ResolvedConfig } from '../config/resolve.js';
import {
  buildEngine as defaultBuildEngine,
  type BuildEngineOptions,
} from '../engine/build-engine.js';
import { createCliHost } from '../engine/host.js';
import {
  connectWorkflowMcp,
  type StdioConsentGate,
  surfaceMcpSkipped,
  workflowDeclaresMcp,
} from '../engine/mcp-servers.js';
import { retainModelPlans } from '../engine/model-plan.js';
import { buildMediaEngineWiring } from '../engine/media-wiring.js';
import { readUserPricingOverlay } from '../engine/pricing-overlay.js';
import {
  assertRequiredProviderConnections,
  createProviderResolver,
  neededProviderIds,
  providerModelAvailable,
  retainUnavailableProviders,
  unavailableWorkflowProviderConnections,
  unavailableWorkflowAgents,
  type ProviderResolver,
} from '../engine/providers.js';
import type { OpenedHistory } from '../history/open.js';
import { projectRootOf } from '../history/project-root.js';
import { acquireNativeResource } from '../process/acquire-native-resource.js';
import { CliError } from '../process/errors.js';
import type { CliIo } from '../process/io.js';
import { nativeProcessesForInvocation } from '../process/native-process-owner.js';
import type { GlobalOptions } from '../process/options.js';
import { storageBoundaryError } from '../process/owned-storage.js';
import { sourceLabel } from '../process/source-label.js';
import type { NoticeSurface } from '../render/notice-surface.js';
import { createMcpSecretResolver, type McpSecretResolver } from '../secrets/mcp-secret.js';
import { resolveWorkflowSource } from '../workflows/resolve.js';
import type { RunResources } from './run-resources.js';
import type { RunLifetime } from './run-lifetime.js';
import { assertWorkflowSourceDigest } from './source-digest.js';

/** What a second `PreparedRun.start()` says: a host bug, so fixed text that names the misuse and carries no stored value. */
export const PREPARED_RUN_REUSED =
  'a PreparedRun was reused: its start ran twice; prepare one run for each start';

/**
 * Parse the workflow, turning an authored fault into the surface's typed exit-2 invocation error.
 *
 * A `WorkflowParseError` is the author's problem and reads as one; anything else is a bug in the engine and
 * rethrows verbatim rather than being relabelled as an invalid invocation.
 */
function parseOrRefuse(yaml: string, source: string): WorkflowDefinition {
  try {
    return parseWorkflow(yaml, { source });
  } catch (err) {
    if (err instanceof WorkflowParseError) {
      throw classified(
        'validation_failed',
        new CliError('invalid_invocation', err.message, { cause: err }),
      );
    }
    throw err;
  }
}

/**
 * What a start says when the project's file scope is not the one the person confirmed. It carries no path and no value, and names the
 * remedy the digest refusal names: the confirmation is built again from what is there now.
 */
export const FS_SCOPE_CHANGED =
  "The project's file scope changed after you confirmed. Open the list again.";

/** What a host asks `prepareRun` to start: the workflow to resolve and the raw `name=value` inputs. */
export interface PrepareRunRequest {
  /** A path, an id or a slug, resolved against the project and the home exactly as `relavium run` does. */
  readonly workflow: string;
  /** The parsed `--input` arguments, before they are coerced against the declared inputs. */
  readonly rawInputs: Readonly<Record<string, string>>;
  /**
   * The digest (`workflowSourceDigest`) of the workflow text a person confirmed before this start. Absent, this digest binds no workflow text: the
   * shell commands pass neither digest and behave as they always did. Present, the text this start reads must have exactly that digest, or the
   * start is refused (`WORKFLOW_SOURCE_CHANGED`) before the workflow is parsed and before the first workflow-related effect (the secret
   * port, keys, MCP consent and connect, the history and its lease, the engine). The configuration load and the host's own leg owner
   * come first.
   *
   * The separately supplied reference digest binds external-agent files even without the source digest.
   * A supplied source digest also binds the absence of references when no reference digest is supplied.
   * The source digest does not bind
   * the project files `.relavium/project.toml` and `.relavium/workspace.toml` (read after the confirmation; they set `[defaults].fs_scope`
   * and add `mcp_servers` registrations), the global configuration, the consent grant log, the keychain, the pricing and catalog rows, or
   * the MCP tool lists discovered at connect time. A changed MCP command still meets the consent gate: consent is fingerprinted on the declaration.
   */
  readonly expectedSourceDigest?: string | undefined;
  readonly expectedReferenceDigest?: string | undefined;
  readonly expectedArtifactIdentity?: AuthoredLaunchIdentity | undefined;
  /**
   * The file scope tier (`[defaults].fs_scope`, `sandboxed` when none is set) a person confirmed before this start, because it was named
   * in what they confirmed. Absent, nothing is bound. Present, the tier THIS start resolves must be the same one, or the start is refused
   * ({@link FS_SCOPE_CHANGED}) before the workflow is parsed and before the first workflow-related effect, as the digest is. It binds the
   * tier only: the rest of the project files stay as {@link expectedSourceDigest} describes.
   */
  readonly expectedFsScope?: NonNullable<ResolvedConfig['fsScope']> | undefined;
}

/** Only a host-issued, associated reviewed source can use this preparation arm. */
export interface PrivateTextRunPreparation {
  readonly runId: string;
  readonly source: PrivateTemporaryRunSource;
  readonly minimumAuthority?: number;
  readonly approvalCeiling?: number;
  readonly store: PrivateRunSourceStore;
}

function assertFreshPrivateLaunch(input: PrivateTextRunPreparation): void {
  const { options } = input.store;
  options.assertAdmitting();
  if (
    !options.canPrepare() ||
    (input.approvalCeiling !== undefined &&
      input.approvalCeiling > (options.currentMaximum?.() ?? Number.MAX_SAFE_INTEGER)) ||
    (input.minimumAuthority !== undefined &&
      (!Number.isSafeInteger(input.minimumAuthority) ||
        input.minimumAuthority <= 0 ||
        input.minimumAuthority > (options.currentMaximum?.() ?? Number.MAX_SAFE_INTEGER)))
  )
    throw new CliError(
      'invalid_invocation',
      'Private workflow preparation is unavailable in the current mode.',
    );
  let sameWorkspace = false;
  try {
    sameWorkspace = samePathIdentity(
      observePathIdentity(options.workspaceDir(), 'directory'),
      input.source.binding.workspace,
    );
  } catch {
    // Unavailable workspace is not positive launch authority.
  }
  if (!sameWorkspace)
    throw new CliError(
      'invalid_invocation',
      'The reviewed workspace changed. Review the draft again.',
    );
}

function refreshPrivateText(input: PrivateTextRunPreparation): PrivateTemporaryRunSource {
  if (!isIssuedPrivateSourceForRun(input.source, input.runId))
    throw new CliError(
      'invalid_invocation',
      'The private source has not been reviewed and associated.',
    );
  const current = input.store.reopenAssociated(
    input.source.artifactId,
    input.source.digest,
    input.runId,
  );
  if (
    !isIssuedPrivateSourceForRun(current, input.runId) ||
    current.content !== input.source.content ||
    current.definitionJson !== input.source.definitionJson ||
    !isDeepStrictEqual(current.binding, input.source.binding)
  )
    throw new CliError(
      'invalid_invocation',
      'The reviewed private source changed. Review it again.',
    );
  return current;
}

/** The injectable services a start uses. Every member is the one `RunCommandDeps` already carries. */
export interface PrepareRunDeps {
  readonly io: CliIo;
  /**
   * Where the warnings a leg writes to {@link io} are READ: the shell (`relavium run`) names shell commands, the Home's hosted leg turns
   * every line into a notice inside the TUI and names its own actions ([ADR-0145](../../../../docs/decisions/0145-the-cli-has-one-surface-language.md)
   * §6, MVP-11 OD-20). REQUIRED, so a host that forgets it fails the typecheck instead of printing a command that does not exist there.
   */
  readonly noticeSurface: NoticeSurface;
  readonly global: Pick<GlobalOptions, 'cwd' | 'configPath'> & Partial<Pick<GlobalOptions, 'json'>>;
  /**
   * The operator home the configuration is loaded from (`~/.relavium` lives under it). Absent, the OS home: that is what the shell uses.
   * A host that was handed one (the Home's tests) forwards it, so a start reads the same home a resume does and no test needs a module
   * mock to keep a start off the real one.
   */
  readonly home?: string | undefined;
  readonly buildEngine?: (options?: BuildEngineOptions) => Promise<WorkflowEngine>;
  readonly providers?: ProviderResolver;
  /** Construct key/provider services only after complete pure input admission. */
  readonly resolveKeys?: () => {
    readonly providers: ProviderResolver;
    readonly mcpSecretResolver: McpSecretResolver;
  };
  readonly openRunStore?: (
    workflow: WorkflowDefinition,
    homeDir: string,
    projectRoot: string,
    captureClose?: (close: () => void) => void,
    noticeContext?: LocalDbNoticeContext,
  ) => OpenedHistory;
  readonly startMcpClient?: typeof import('@relavium/mcp').startMcpClient;
  readonly mcpSecretResolver?: McpSecretResolver;
}

/**
 * The prompts a start may need, as ports. The shell supplies the clack and stdin implementations; the Home
 * supplies its own native ones ([ADR-0139](../../../../docs/decisions/0139-a-workflow-run-is-hosted-inside-the-home.md) §1).
 */
export interface PrepareRunPorts {
  readonly tree?:
    | {
        readonly producer: 'run' | 'home';
        readonly open: () => CompositionInteraction | undefined;
        readonly protect?: (id: string) => void;
      }
    | undefined;
  /**
   * The declared `secret` inputs, by name, once the workflow has parsed and the ordinary inputs were admitted.
   * `{}` when the host supplies none. A host that consumed a stream for them is also the host that must not
   * prompt afterwards: it builds {@link PrepareRunPorts.consentGate} accordingly.
   */
  readonly secretInputs: (
    workflow: WorkflowDefinition,
  ) => Promise<Readonly<Record<string, string>>>;
  /** The MCP stdio consent gate, built at the point the connector's options are assembled. */
  readonly consentGate: (homeDir: string) => StdioConsentGate;
  /**
   * The commit point of the leg, called once by {@link PreparedRun.start} after its last checkpoint and immediately before the engine
   * starts the run, with no await between. A host that ties a flow's cancel to the leg lets go of it here (see
   * `ResumeRunPorts.commit`, where the point is not optional in effect: a resume's engine takes the run before it returns). The shell
   * passes none.
   */
  readonly commit?: (() => void) | undefined;
}

/** A start that is ready: the engine is built and reconciled, and nothing has been started yet. */
export interface PreparedRun {
  readonly tree?: CompositionPrompts;
  readonly resumeTree?: (() => Promise<RunHandle>) | undefined;
  readonly pending?: readonly import('@relavium/shared').HumanGatePausedEvent[];
  readonly engine: WorkflowEngine;
  /** The augmented workflow the store froze and the engine will run: the one executed graph. */
  readonly workflow: WorkflowDefinition;
  /** The durable history this run writes, absent on the in-memory embedding path. */
  readonly history: OpenedHistory | undefined;
  /** The global content-addressed store root, present exactly when durable history is. */
  readonly mediaCasRoot: string | undefined;
  readonly mediaGcGraceMs: ResolvedConfig['mediaGcGraceMs'];
  /** Only the operator's paint preferences cross into the shell renderer. */
  readonly displayPreferences: Pick<ResolvedConfig, 'terminalPalette' | 'reduceMotion'>;
  /**
   * Start the prepared workflow on the prepared engine and adopt its handle: the one place the start options are written. A
   * preparation starts ONE run: a second call throws an `internal` error ({@link PREPARED_RUN_REUSED}) and starts nothing,
   * whatever the first call did.
   */
  readonly start: () => RunHandle;
}

/**
 * **A confirmed start runs the file that was confirmed** (LAUNCH-5), under the file scope that was named. Checked on the very text parsed
 * after it, so there is no second read between the check and the parse. What precedes it: the host's leg owner (registered by the host
 * before `prepareRun`, and retired on a refusal) and the configuration load (which may tighten the global config file's mode). What
 * follows it, and so does not happen for a refused start: the parse, the secret port, key resolution, the MCP consent card and spawn,
 * opening the history, the engine, `reconcile` and the lease.
 */
function assertConfirmedStart(
  request: PrepareRunRequest,
  config: ResolvedConfig,
  yaml: string,
): void {
  if (request.expectedSourceDigest !== undefined)
    assertWorkflowSourceDigest(request.expectedSourceDigest, yaml);
  // The scope named in the confirmation is the scope this start runs under: a project file that changed in between is a different run.
  if (
    request.expectedFsScope !== undefined &&
    (config.fsScope ?? 'sandboxed') !== request.expectedFsScope
  )
    throw new CliError('invalid_invocation', FS_SCOPE_CHANGED);
}

/**
 * Open the durable history behind the lifetime's checkpoints, classifying only this open operation as a storage fault (engine and work
 * faults keep their own boundary). `undefined` when the deps carry no store opener (the in-memory embedding path).
 */
function openHistory(
  deps: PrepareRunDeps,
  lifetime: RunLifetime,
  resources: RunResources,
  runWorkflow: WorkflowDefinition,
  homeDir: string,
): OpenedHistory | undefined {
  const openRunStore = deps.openRunStore;
  if (openRunStore === undefined) return undefined;
  // The root the run records is the directory's canonical identity, the one every "this directory" reader compares with; the run itself
  // still works in `deps.global.cwd` as spelled, the path its filesystem floor keeps.
  const projectRoot = projectRootOf(deps.global.cwd);
  try {
    return acquireNativeResource(
      (captureClose) =>
        openRunStore(runWorkflow, homeDir, projectRoot, captureClose, {
          io: deps.io,
          invocation: lifetime.invocation,
        }),
      {
        assertAdmitting: () => lifetime.checkpoint(),
        captureClose: (close) => {
          resources.captureHistoryClose(close);
        },
        cleanupUncertain: (cause) => lifetime.cleanupFailed(cause),
        isStoppedFailure: (cause) => lifetime.isStoppedFailure(cause),
      },
    );
  } catch (err) {
    // Classify only this open operation; engine/work faults retain their own boundary.
    if (lifetime.isStoppedFailure(err)) throw err;
    throw storageBoundaryError(err);
  }
}

/** What `durableEngineOptions` is built from. */
interface DurableWiringInput {
  /** The options of a run with no durable history: the providers, the tool environment, the notices and the MCP arm. */
  readonly base: BuildEngineOptions;
  readonly history: OpenedHistory;
  readonly def: WorkflowDefinition;
  readonly config: ResolvedConfig;
  readonly homeDir: string;
  readonly cwd: string;
  readonly lifetime: RunLifetime;
  readonly io: CliIo;
}

/**
 * The engine options of a run whose history is durable: the effect journal and its read half, the durable host with its lease and
 * outbox, the media wiring and the user-pricing overlay, over the base options. `mediaCasRoot` is hoisted for the run-end host media GC
 * the host runs.
 *
 * Media host-wiring (2.S): the SAME `~/.relavium/history.db` connection backs the `model_catalog` reader (→ `resolveMediaSurface`
 * routing) + the `media_references` retention junction, and the host gets the global CAS root (`~/.relavium/media/`) + the
 * project-relative `save_to` root (`.relavium/runs/`). Absent (the in-memory unit/harness path) ⇒ no media ports, so a media-producing
 * run fails loud — never a silent leak. The per-modality `media_cost_estimate` default folds in from config.
 */
function durableEngineOptions(input: DurableWiringInput): {
  readonly engineOptions: BuildEngineOptions;
  readonly mediaCasRoot: string | undefined;
} {
  const { base, history, def, config, homeDir, cwd, lifetime, io } = input;
  const wiring = buildMediaEngineWiring(
    history.db,
    homeDir,
    cwd,
    config,
    lifetime.notification((m: string) => io.writeErr(`${m}\n`)),
    base.providers?.endpointKind,
  );
  // D15 load-check (ADR-0044 §2 / ADR-0045 §1): an incapable / malformed-generative authored `output_modalities`
  // fails fast at LOAD (exit 2), not only at the runtime FallbackChain pre-skip. `gate` runs the SAME check
  // (drive.ts), so a fresh run and a resume reject consistently.
  // Check the exact effective graph, including discovered MCP tool grants, before execution.
  assertWorkflowCatalogValid(def, wiring.workflowModelCatalog, {
    customRoute: (provider) => base.providers?.endpointKind?.(provider) === 'custom',
  });
  // The ADR-0065 §2 user-pricing overlay (2.5.G S10), read from the SAME durable `history.db` — so a
  // workflow using a user-priced model is enforced by `budget.max_cost_microcents` (pre-egress) + priced in
  // realized cost (the agent node). Only wired on this durable-history branch: the in-memory unit/harness
  // path has no db, hence no user rows. An empty map (no user rows) is harmless (fills nothing). Non-fatal:
  // a corrupt provider/catalog row degrades to an empty overlay, never failing the run over a pricing read.
  const resolvePrice = readUserPricingOverlay(history.db);
  return {
    mediaCasRoot: wiring.media.casRoot,
    engineOptions: {
      ...base,
      // The durable effect journal (ADR-0080), built per node from the run correlation the engine supplies.
      // A FACTORY because the correlation differs per node and per retry attempt, and only the run loop
      // knows both — the same reason the realized-cost ledger is threaded this way.
      effectJournal: (correlation: EffectCorrelation) =>
        createEffectJournalPort(
          createEffectJournalStore(history.db, { uuid: randomUUID, now: Date.now }),
          correlation,
          { providerAttempt: 1, toolCallId: 'run' },
        ),
      // …and its READ half. `relavium run` reaches the gate through its own budget-approval resume, so a
      // write-only wiring here would record effects it could never enforce.
      effectResume: createEffectResumePort(
        createEffectJournalStore(history.db, { uuid: randomUUID, now: Date.now }),
      ),
      host: createCliHost(history.store, {
        operatorHomeDir: homeDir,
        media: wiring.media,
        // ADR-0078 §4: a terminal the store refuses is held in a SEPARATE FILE beside history.db. Wiring
        // the real path here is what makes the guarantee exist on the shipping surface — the in-memory
        // reference the host defaults to survives nothing, which is fatal in a one-shot CLI process.
        terminalOutboxPath: history.terminalOutboxPath,
        // ADR-0079: the DURABLE lease, built from the same store the run persists to — the in-memory
        // reference the host defaults to guards nothing across processes, which is the whole point here.
        runLeases: createRunLeasePort(history.store),
      }),
      resolveMediaSurface: wiring.resolveMediaSurface,
      ...(wiring.maxTokensEstimate === undefined
        ? {}
        : { maxTokensEstimate: wiring.maxTokensEstimate }),
      ...(wiring.mediaCostEstimate === undefined
        ? {}
        : { mediaCostEstimate: wiring.mediaCostEstimate }),
      ...(resolvePrice.size === 0 ? {} : { resolvePrice }),
    },
  };
}

function assertPrivatePreparationContext(
  request: PrepareRunRequest,
  deps: PrepareRunDeps,
  config: ResolvedConfig,
  homeDir: string,
  privateText: PrivateTextRunPreparation,
  privateSource: PrivateTemporaryRunSource,
): void {
  if (
    request.expectedArtifactIdentity !== undefined ||
    request.expectedReferenceDigest !== undefined ||
    (config.fsScope ?? 'sandboxed') !== 'sandboxed' ||
    projectRootOf(deps.global.cwd) !== privateSource.binding.workspace.path ||
    deps.providers === undefined ||
    projectRootOf(homeDir) !== projectRootOf(privateText.store.options.home)
  )
    throw new CliError(
      'invalid_invocation',
      'The approved private workspace, scope or route is unavailable.',
    );
}

export function assertPrivateDefinition(
  privateSource: PrivateTemporaryRunSource,
  authored: WorkflowDefinition,
  resolver: ProviderResolver | undefined,
  homeDir: string,
): void {
  if (resolver === undefined)
    throw new CliError('invalid_invocation', 'A verified private route is required.');
  const inspected = inspectMarkedTextProfile(privateSource.content, homeDir, resolver);
  if (
    authored.workflow.nodes.some(
      (node) => node.type === 'human_gate' && node.timeout_action === 'approve',
    ) ||
    inspected.parsed.kind !== 'workflow' ||
    JSON.stringify(authored) !== privateSource.definitionJson ||
    !isDeepStrictEqual(inspected.routes, privateSource.binding.routes)
  )
    throw new CliError(
      'invalid_invocation',
      'The private definition or route changed. Review it again.',
    );
}

function resolvePreparationSource(
  request: PrepareRunRequest,
  deps: PrepareRunDeps,
  loaded: Pick<ReturnType<typeof loadResolvedConfig>, 'config' | 'projectConfigDir' | 'homeDir'>,
  privateText?: PrivateTextRunPreparation,
) {
  const { config, projectConfigDir, homeDir } = loaded;
  const privateSource = privateText === undefined ? undefined : refreshPrivateText(privateText);
  if (privateText !== undefined) assertFreshPrivateLaunch(privateText);
  if (privateText !== undefined && privateSource !== undefined)
    assertPrivatePreparationContext(request, deps, config, homeDir, privateText, privateSource);
  // Never send a private pathname through the ordinary project resolver.
  const source =
    privateSource === undefined
      ? resolveWorkflowSource(request.workflow, {
          cwd: deps.global.cwd,
          projectConfigDir,
          homeDir,
        })
      : { path: privateSource.binding.source.path, yaml: privateSource.content };

  assertConfirmedStart(request, config, source.yaml);
  if (request.expectedArtifactIdentity !== undefined)
    assertAuthoredLaunchIdentity(request.expectedArtifactIdentity, source.path, deps.global.cwd);

  const authored = parseOrRefuse(
    source.yaml,
    privateSource === undefined
      ? sourceLabel(deps.global.cwd, source.path)
      : 'reviewed private workflow',
  );
  if (authored.workflow.nodes.some((node) => node.type === 'subworkflow')) {
    if (
      privateSource !== undefined ||
      request.expectedArtifactIdentity ||
      request.expectedReferenceDigest ||
      deps.global.json
    )
      throw new CliError(
        'invalid_invocation',
        'A workflow tree requires a fresh interactive project review.',
      );
    return { privateSource, source, authored, def: authored };
  }
  if (privateSource !== undefined)
    assertPrivateDefinition(privateSource, authored, deps.providers, homeDir);
  const prepared =
    privateSource === undefined
      ? resolveAuthoredWorkflow(authored, source.path, homeDir)
      : { definition: authored, referenceDigest: undefined };
  if (
    (request.expectedSourceDigest !== undefined || request.expectedReferenceDigest !== undefined) &&
    request.expectedReferenceDigest !== prepared.referenceDigest
  ) {
    throw new CliError(
      'invalid_invocation',
      'A referenced agent changed after you confirmed. Open the list again.',
    );
  }
  const def = prepared.definition;
  return { privateSource, source, authored, def };
}

export function privateAdmissionChecks(
  privateText: PrivateTextRunPreparation,
  providers: ProviderResolver,
  db: Db | undefined,
): Required<Pick<BuildEngineOptions, 'checkPrivateContinuation' | 'checkDispatchAdmission'>> {
  const current = (runId: string) => {
    try {
      if (!db || privateText.runId !== runId || privateText.store.options.canDispatch?.() === false)
        return false;
      assertFreshPrivateLaunch(privateText);
      const source = refreshPrivateText(privateText);
      createPrivateRunCustody(db).assertEntered(
        {
          runId,
          ownerSessionId: privateText.store.options.ownerSessionId,
          artifactId: source.artifactId,
        },
        source.binding,
        source.definitionJson,
      );
      return source.binding.routes.every((route) =>
        isDeepStrictEqual(verifiedOfficialTextRoute(providers, route.provider, route.model), route),
      );
    } catch {
      return false;
    }
  };
  return {
    checkPrivateContinuation: current,
    checkDispatchAdmission: (_nodeId, agentConfig, candidate) => {
      try {
        if (!current(privateText.runId)) return 'authority_changed';
        const agent = agentConfig.resolvedAgent;
        if (
          agent === undefined ||
          (agent.tools?.length ?? 0) !== 0 ||
          (agentConfig.node.tools?.length ?? 0) !== 0
        )
          return 'authority_changed';
        const model = candidate?.model ?? agentConfig.node.model ?? agent.model;
        const provider = candidate?.provider ?? agent.provider;
        assertPrivateEffort(
          provider,
          model,
          agent.reasoning_effort,
          agentConfig.node.max_tokens ?? agent.max_tokens,
        );
        const route = verifiedOfficialTextRoute(providers, provider, model);
        return route !== undefined &&
          privateText.source.binding.routes.some((approved) => isDeepStrictEqual(approved, route))
          ? true
          : 'route_changed';
      } catch {
        return 'authority_changed';
      }
    },
  };
}

/**
 * The part of `relavium run` that does not depend on how the process is hosted
 * ([ADR-0139](../../../../docs/decisions/0139-a-workflow-run-is-hosted-inside-the-home.md) §1): resolve and
 * validate the workflow, admit the inputs and secrets, pre-flight the keys and the catalog, connect the MCP
 * servers behind the consent gate, open the durable history, build the engine and reconcile.
 *
 * The order is the contract: every refusal that needs no service happens before any key, MCP client, store
 * or engine exists, and the history is opened only after the MCP connect because it freezes the augmented
 * definition. What it acquires is registered in `resources`; the caller releases that in its own `finally`.
 */
export async function prepareRun(
  request: PrepareRunRequest,
  deps: PrepareRunDeps,
  ports: PrepareRunPorts,
  lifetime: RunLifetime,
  resources: RunResources,
  privateText?: PrivateTextRunPreparation,
): Promise<PreparedRun> {
  const { rawInputs } = request;
  const nativeProcesses = nativeProcessesForInvocation(lifetime.invocation);
  const build = deps.buildEngine ?? defaultBuildEngine;

  // Config (2.B) — a malformed layer surfaces as exit 2; the project dir powers id/slug discovery,
  // homeDir locates `~/.relavium/history.db` (2.H).
  const { config, projectConfigDir, homeDir } = loadResolvedConfig({
    cwd: deps.global.cwd,
    configPath: deps.global.configPath,
    ...(deps.home === undefined ? {} : { home: deps.home }),
  });

  const { privateSource, source, authored, def } = resolvePreparationSource(
    request,
    deps,
    { config, projectConfigDir, homeDir },
    privateText,
  );
  assertOrdinaryInputsAllowed(def, rawInputs);
  const tree = def.workflow.nodes.some((node) => node.type === 'subworkflow');
  if (tree && (!ports.tree || privateSource || privateText))
    throw new CliError(
      'invalid_invocation',
      'Launch the project workflow interactively to review all calls.',
    );
  const secretInputs = privateSource === undefined && !tree ? await ports.secretInputs(def) : {};
  lifetime.checkpoint();
  const admitted = resolveAndValidateWorkflowInputs(
    def,
    resolveInputs(def, rawInputs, secretInputs),
  );
  if (!admitted.ok) {
    // Core owns every value contract; raw names were refused above. Never attach caller payload/cause.
    throw new CliError('invalid_invocation', inputAdmissionMessage(admitted.issues));
  }
  const inputs = admitted.inputs;
  if (tree && ports.tree) {
    const interaction = ports.tree.open();
    if (!interaction)
      throw new CliError('invalid_invocation', 'The workflow tree needs an interactive terminal.');
    const history = openHistory(deps, lifetime, resources, def, homeDir);
    if (!history)
      throw new CliError('invalid_invocation', 'A workflow tree requires durable history.');
    const prices = readUserPricingOverlay(history.db);
    const inventory =
      deps.providers ??
      createProviderResolver(deps.io.env, undefined, {
        providerStore: createProviderStore(history.db, { uuid: randomUUID, now: Date.now }),
      });
    const reviewed = await readCompositionTree({
      identifyRetained: true,
      cwd: deps.global.cwd,
      homeDir,
      source: source.path,
      text: source.yaml,
      interactive: true,
      producer: ports.tree.producer,
      maxTokensEstimate: config.maxTokensEstimate,
      route: (_file, _node, route) => compositionRoute(inventory, route, prices),
    });
    lifetime.checkpoint();
    const matching = matchingCompositionRoots(
      history.db,
      reviewed.workspace,
      compositionInvocationDigest(
        reviewed.planDigest,
        reviewed.workspace,
        JSON.stringify(reviewed.plan.definition),
        inputs,
      ),
    );
    let reopen: string | undefined;
    let closing: Awaited<ReturnType<typeof reviewTreeClosure>> | undefined;
    if (matching.length) {
      const choices = [
        { label: 'Cancel', value: 'cancel' },
        ...matching.slice(0, 50).flatMap((item) => {
          const name =
            item.runId + ' · ' + item.status + ' · ' + new Date(item.startedAt ?? 0).toISOString();
          return [
            ...(item.status === 'paused' || item.status === 'running'
              ? [{ label: 'Continue ' + name, value: item.runId }]
              : []),
            { label: 'Close unfinished work · ' + name, value: 'close/' + item.runId },
          ];
        }),
        { label: 'Start a separate run with new charges', value: 'new' },
      ];
      const choose = interaction.choose;
      if (!choose)
        throw new CliError(
          'invalid_invocation',
          'Review unfinished work before starting a separate run.',
        );
      const answer = await lifetime.terminal.runPrompt(() => choose(choices, lifetime.signal));
      lifetime.checkpoint();
      if (!answer || answer === 'cancel' || !choices.some((c) => c.value === answer))
        throw new CliError('invalid_invocation', 'No workflow selected.');
      if (answer.startsWith('close/')) {
        reopen = answer.slice(6);
        closing = await reviewTreeClosure(
          history.db,
          reviewed.workspace,
          reopen,
          history.terminalOutboxPath,
        );
      } else if (answer !== 'new') reopen = answer;
    }
    const issue = freshCompositionIssue(reviewed.plan);
    if (issue && !reopen && !closing) throw new CliError('invalid_invocation', issue.message);
    const card = treeReview(reviewed, inputs, prices, config.maxTokensEstimate);
    const selection =
      closing?.card ??
      (reopen
        ? {
            message: 'Continue this reviewed workflow tree?',
            action: 'Continue',
            details: ['Root run ' + reopen, ...card.details],
          }
        : card);
    const accepted = await lifetime.terminal.runPrompt(() =>
      interaction.review(selection, lifetime.signal),
    );
    lifetime.checkpoint();
    if (!accepted || !reviewed.current())
      throw new CliError(
        'invalid_invocation',
        'Workflow tree not started. Review the current project files to continue.',
      );
    const keys = closing || deps.providers ? undefined : deps.resolveKeys?.();
    const providers = deps.providers ?? keys?.providers ?? inventory;
    const prompts = new CompositionPrompts(interaction.prompter);
    const enabled = () =>
      !lifetime.stopped && projectRootOf(deps.global.cwd) === reviewed.workspace;
    const ready = await prepareCompositionRun(
      {
        db: history.db,
        reviewed,
        homeDir,
        inputs,
        current: enabled,
        providers,
        prices,
        maxTokensEstimate: config.maxTokensEstimate,
        gate: prompts.ask,
        report: prompts.report,
        terminalOutboxPath: history.terminalOutboxPath,
        ...(ports.tree.protect ? { protect: ports.tree.protect } : {}),
        notify: {
          noticeSurface: deps.noticeSurface,
          onEffortWithheld: onceEffortNotice(
            lifetime.notification((note: string) => deps.io.writeErr('warning: ' + note + '\n')),
          ),
          onUnpriced: lifetime.notification(
            (model: string, cap: number, modalities?: readonly MediaBilledModality[]) =>
              deps.io.writeErr(
                'warning: ' +
                  unpricedModelNote(
                    model,
                    cap,
                    'budget.strict_cost_cap',
                    modalities,
                    deps.noticeSurface,
                  ) +
                  '\n',
              ),
          ),
        },
      },
      reopen,
    );
    lifetime.adoptEngine(ready.engine, reopen);
    lifetime.checkpoint();
    return {
      engine: ready.engine,
      tree: prompts,
      pending: ready.pending,
      ...(reopen
        ? {
            resumeTree: async () => {
              lifetime.checkpoint();
              ports.tree?.protect?.(reopen);
              ports.commit?.();
              const handle =
                closing && reopen
                  ? createClosedRunHandle(reopen, 'iterated', await closing.close(lifetime.signal))
                  : await ready.begin();
              lifetime.adoptHandle(handle);
              return handle;
            },
          }
        : {}),
      workflow: def,
      history: { ...history, store: ready.store },
      mediaCasRoot: undefined,
      mediaGcGraceMs: config.mediaGcGraceMs,
      displayPreferences: {
        terminalPalette: config.terminalPalette,
        reduceMotion: config.reduceMotion,
      },
      start: () => {
        lifetime.checkpoint();
        ports.commit?.();
        const handle = ready.start();
        lifetime.adoptHandle(handle);
        return handle;
      },
    };
  }
  warnSnapshotLiterals(def, deps.io);
  checkAuthoredWorkflowToolArms(def);
  // Resolve the actual adapter snapshot after complete input admission, before key probes or MCP.
  lifetime.checkpoint();
  const keys = privateSource === undefined ? deps.resolveKeys?.() : undefined;
  lifetime.checkpoint();
  // Preserve injected precedence, sharing the admitted run's resolver with provider preflight.
  const resolver = retainModelPlans(
    deps.providers ?? keys?.providers ?? createProviderResolver(deps.io.env),
  );
  const advisories = checkAuthoredWorkflow(
    def,
    homeDir,
    (provider) => resolver.endpointKind?.(provider) === 'custom',
    (provider, model) =>
      !isBuiltInLlmProviderId(provider) && providerModelAvailable(resolver, provider, model),
  );
  const unavailable = unavailableWorkflowProviderConnections(def, resolver);
  assertRequiredProviderConnections(
    def,
    unavailable,
    advisories,
    deps.noticeSurface === 'tui' ? 'home' : 'shell',
  );
  const providers = retainUnavailableProviders(resolver, unavailable.values());
  if (advisories.length) incident('authoring_advisory');
  for (const line of advisoryLines(advisories)) deps.io.writeErr(line);
  lifetime.checkpoint();

  // Pre-flight provider keys: surface a missing key for an inline agent's PRIMARY provider as a clean
  // exit-2 invocation error (with the RELAVIUM_<PROVIDER>_API_KEY hint) BEFORE the engine starts, rather
  // than letting it surface mid-run as run:failed (exit 1) with the hint possibly lost. Scoped to keys
  // that are guaranteed needed (see neededProviderIds): a fallback-chain or `$ref` agent's key is
  // conditional and still surfaces at runtime, so the pre-flight never false-fails a valid run. The key
  // is read only to confirm presence here — never logged, stored, or rendered.
  for (const id of neededProviderIds(authored, def, providers)) {
    lifetime.checkpoint();
    providers.keyFor(id);
  }

  // Inbound MCP (2.R Step 3b): aggregate the `mcp_servers` declared by the workflow's INLINE agents, start
  // them fail-loud (a connect/discovery failure is an exit-2 CliError, cause stripped), and rewrite the
  // workflow so each inline agent's grant includes ONLY its own servers' discovered tools. `undefined` ⇒ no
  // inline agent declared a server. The spawned children are torn down by the host's release.
  const skipAgents = unavailableWorkflowAgents(def, unavailable);
  const mcpRuntime =
    privateSource === undefined && workflowDeclaresMcp(def, skipAgents)
      ? await resources.connectMcp(() =>
          connectWorkflowMcp(def, {
            ...(config.chat.commandIsolation === 'isolated' ? { requireIsolation: true } : {}),
            skipAgents,
            ...(nativeProcesses === undefined ? {} : { nativeProcesses }),
            cwd: deps.global.cwd,
            connectSignal: lifetime.signal,
            assertAdmitting: () => lifetime.checkpoint(),
            onFailure: (cause) => {
              if (!lifetime.isStoppedFailure(cause)) lifetime.failure(cause);
            },
            onCloseError: resources.reportMcpCloseFailure,
            budget: lifetime.invocation.registry.budget,
            work: resources.mcpWork,
            resolveSecret:
              deps.mcpSecretResolver ??
              keys?.mcpSecretResolver ??
              createMcpSecretResolver(deps.io.env),
            registrations: config.mcpServers,
            ...(deps.global.configPath === undefined ? { networkRegistrationHome: homeDir } : {}),
            // The file that declared them, for the prompt — the imported-artifact case naming its own file (§7).
            artifact: source.path,
            // **Consent before any spawn** (ADR-0084 §1). Injectable so a fixture drives it without a terminal;
            // the host's port owns the default, so an un-wired test path is a decision rather than an accident.
            consentGate: ports.consentGate(homeDir),
            ...(deps.startMcpClient === undefined ? {} : { startMcpClient: deps.startMcpClient }),
          }),
        )
      : undefined;
  lifetime.checkpoint();
  if (mcpRuntime !== undefined) surfaceMcpSkipped(deps.io, mcpRuntime.client.skipped);
  const runWorkflow = mcpRuntime?.workflow ?? def;

  // Durable history (2.H): open `~/.relavium/history.db` and run THIS workflow on a host backed by the
  // SQLite `RunStore`, so every node-boundary/terminal event is persisted before delivery (ADR-0036).
  // Tests and the 2.K harness omit `openRunStore` → the in-memory default host, no DB touched. `close()`
  // releases the connection at run end (the host's release). A persist failure rejects out of the engine
  // (ADR-0050 fatal posture).
  //
  // **Opened with `runWorkflow`, and opened HERE, after the MCP connect** (ADR-0083 §5). The store freezes
  // its argument into `runs.workflow_definition_snapshot` — the graph a resume rebuilds the run from — and
  // this used to be handed `def`, the PRE-augmentation workflow, while the engine below started on the
  // augmented one. On every workflow with `mcp_servers` the two differed, so the durable record of "the
  // exact graph that ran" recorded a graph that did not run. MCP-discovered tool grants are part of
  // workflow identity: a server that returns a different tool set on resume IS a divergence, and it can
  // only be seen if what was frozen is what was executed.
  lifetime.checkpoint();
  const opened = openHistory(deps, lifetime, resources, runWorkflow, homeDir);
  if (mcpRuntime !== undefined && mcpRuntime.networkBindings.size > 0)
    opened?.store.armMcpNetworkBindings(mcpRuntime.networkBindings);
  if (privateSource !== undefined && opened === undefined)
    throw new CliError('invalid_invocation', 'A private run requires durable history.');

  const mcpOption =
    mcpRuntime === undefined
      ? {}
      : {
          mcp: {
            toolDefs: mcpRuntime.client.toolDefs,
            capability: mcpRuntime.client.capability,
          },
        };

  // Media host-wiring (2.S): when durable history is open, the SAME `~/.relavium/history.db` connection
  // backs the `model_catalog` reader (→ `resolveMediaSurface` routing) + the `media_references` retention
  // junction, and the host gets the global CAS root (`~/.relavium/media/`) + the project-relative `save_to`
  // root (`.relavium/runs/`). Absent (the in-memory unit/harness path) ⇒ no media ports, so a media-producing
  // run fails loud — never a silent leak. The per-modality `media_cost_estimate` default folds in from config.
  // 2.5.A (ADR-0055): wire the read+write fs + process ToolHost arms, jailed to the launch cwd at the
  // resolved `[defaults].fs_scope` (default sandboxed). The factory feeds BOTH this run path and the chat
  // path, so a workflow's read_file / write_file / run_command / git_status work (the MCP arm merges on top).
  const toolEnv = {
    ...(nativeProcesses === undefined ? {} : { nativeProcesses }),
    operatorHomeDir: homeDir,
    workspaceDir: deps.global.cwd,
    commandIsolation: config.chat.commandIsolation,
    extraInstructionPaths: config.instructions.extraFiles,
    fsScopeTier: config.fsScope ?? 'sandboxed',
  };
  // ADR-0071 §6: an authored `reasoning_effort` the bound model does not accept is WITHHELD — and reported. To
  // STDERR, never stdout: `--json` owns stdout, and a warning line in the middle of the machine-readable stream
  // would be a parse error for whatever is consuming the run. Silence was the alternative, and it is worse: the
  // run succeeds, the knob does nothing, and the bill arrives at the provider's default tier.
  // `onceEffortNotice`: the gate is consulted on EVERY agent-node execution, so an agent inside a `loop` would
  // otherwise print the same warning on every iteration. A withheld tier is a standing condition, not an event.
  const onEffortWithheld = onceEffortNotice(
    lifetime.notification((note: string): void => deps.io.writeErr(`warning: ${note}\n`)),
  );
  // ADR-0071 §K7: a turn ran on a model we could not price, so `budget.max_cost_microcents` did not apply. The
  // governor already dedups per model. STDERR, never stdout (`--json`). `budget.strict_cost_cap` blocks instead.
  const onUnpriced = lifetime.notification(
    (model: string, capMicrocents: number, modalities?: readonly MediaBilledModality[]): void =>
      deps.io.writeErr(
        `warning: ${unpricedModelNote(model, capMicrocents, 'budget.strict_cost_cap', modalities, deps.noticeSurface)}\n`,
      ),
  );
  const baseOptions: BuildEngineOptions = {
    providers,
    ...(privateText === undefined
      ? { toolEnv }
      : privateAdmissionChecks(privateText, providers, opened?.db)),
    onEffortWithheld,
    noticeSurface: deps.noticeSurface,
    onUnpriced,
    ...mcpOption,
  };
  const durable =
    opened === undefined
      ? undefined
      : durableEngineOptions({
          base: baseOptions,
          history: opened,
          def: runWorkflow,
          config,
          homeDir,
          cwd: deps.global.cwd,
          lifetime,
          io: deps.io,
        });
  const engineOptions = durable?.engineOptions ?? baseOptions;
  const mediaCasRoot = durable?.mediaCasRoot;
  lifetime.checkpoint();
  const engine = await build(
    deps.global.json ? { ...engineOptions, includeAttemptEvidence: false } : engineOptions,
  );
  lifetime.adoptEngine(engine);
  lifetime.checkpoint();
  // **Reconcile before starting (ADR-0078 §4/§5, ADR-0079 §7; 2.6.G liveness).** This is "the next
  // `relavium` start" that the `durabilityUncertain` exit code tells the user to wait for: `reconcile()`
  // first drains the terminal outbox (`~/.relavium/terminal-outbox.ndjson`), then settles every run a dead
  // process left `running` as `run:failed` (`effect_needs_attention` for an unresolved external effect, else
  // `budget_exceeded` after a recorded budget rejection, else `internal`). It leaves alone a run parked at a
  // gate, a run younger than one lease TTL and a run whose lease is live — another process is executing it. Best-effort — a run that cannot start because an unrelated run could not be repaired
  // would be the wrong trade.
  await tryReconcile(
    (onRecoveryIncomplete) => engine.reconcile(onRecoveryIncomplete),
    lifetime.notification((text: string) => deps.io.writeErr('warning: ' + text + '\n')),
  );
  let started = false;
  return {
    engine,
    workflow: runWorkflow,
    history: opened,
    mediaCasRoot,
    mediaGcGraceMs: config.mediaGcGraceMs,
    displayPreferences: {
      terminalPalette: config.terminalPalette,
      reduceMotion: config.reduceMotion,
    },
    start: () => {
      // One preparation, one run (the `RunResources` rule: a reuse is a host bug, named by fixed text). The flag is set before anything
      // else can throw, so a start that failed (a stop, a plan refusal) cannot be retried into a second leg off the same engine,
      // lease and frozen definition.
      if (started) throw new CliError('internal', PREPARED_RUN_REUSED);
      started = true;
      if (request.expectedArtifactIdentity !== undefined)
        assertAuthoredLaunchIdentity(
          request.expectedArtifactIdentity,
          source.path,
          deps.global.cwd,
        );
      // The AUGMENTED workflow — the same one the store froze above, so the durable snapshot and the executed
      // graph are one thing rather than two that happen to be close.
      // Validate discovered tool grants before starting (ADR-0094). Agents
      // with disconnected routes keep their pending grants and cannot dispatch
      // through this host. A new host must resolve their connection and tools.
      lifetime.checkpoint();
      if (privateText !== undefined) {
        const current = refreshPrivateText(privateText);
        assertFreshPrivateLaunch(privateText);
        if (opened === undefined || JSON.stringify(runWorkflow) !== current.definitionJson)
          throw new CliError(
            'invalid_invocation',
            'The private run could not attest its exact frozen graph.',
          );
        opened.store.armCatalogAdmission({
          version: CATALOG_ADMISSION_VERSIONS.textData,
          definitionJson: current.definitionJson,
          privateAuthority: current.binding,
          privateOwner: {
            ownerSessionId: privateText.store.options.ownerSessionId,
            artifactId: current.artifactId,
            runId: privateText.runId,
          },
        });
      }
      ports.commit?.();
      const handle = engine.start({
        workflow: runWorkflow,
        eventConsumption: 'iterated',
        inputs,
        planOptions: { toolGrantsFinal: true, pendingMcpGrantAgentIds: skipAgents },
        ...(privateText === undefined
          ? {}
          : {
              catalogAdmissionVersion: CATALOG_ADMISSION_VERSIONS.textData,
              admittedRunId: privateText.runId,
            }),
      });
      lifetime.adoptHandle(handle);
      return handle;
    },
  };
}
