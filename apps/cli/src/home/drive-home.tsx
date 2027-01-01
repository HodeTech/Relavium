import { PrivateExitReport } from '../authoring/private-delivery.js';
import { withDiagnosticStatus } from '../render/tui/diagnostic-status.js';
import { diagnosticsAccess } from '../diagnostics/entry.js';
import { chatHistoryTitlePolicy } from '../chat/session-title.js';
import { savedChatActions } from './saved-chat-actions.js';
import { seedMeter } from '../render/usage-summary.js';
import { startDisplay } from '../render/surface-display.js';
import { paintRoot } from '../render/tui/text.js';
import { withoutLegacyMouse } from '../render/tui/legacy-mouse.js';
import { ModelChoiceChangedError } from '../popups/model-confirmation.js';
import { CHAT_KEYBOARD_OPTIONS } from '../render/tui/composer-keyboard.js';
import { createAuthoringPort, runAuthoringFlow } from '../authoring/flow.js';
import type { SavedDraft } from '../authoring/draft.js';
import type { WorkflowRunRequest } from '../authoring/workflow-tool.js';
import { defaultChatModel, resolveChatAgent } from '../chat/agent-source.js';
import { installedNetworkProfiles } from '../web/installed-profiles.js';
import { homeWebRecipients } from './network-recipients.js';
import { inferProviderFromModel } from '../chat/default-agent.js';
import type { ProjectConfinementObservation } from '../engine/tool-host/confinement/macos-current-project.js';
import { createSessionConfinement } from '../engine/tool-host/confinement/provider.js';
import { homeConfinementReadiness } from './home-confinement.js';
import type { NotesExportAttention } from '../notes/notices.js';
import { ChatNotes } from '../notes/port.js';
import { openNotes } from '../popups/notes-port.js';
import { createSkillImportPort, openSkills } from '../popups/skills-port.js';
import { scanSkills } from '../skills/scan.js';
import { settleSkillsScan } from '../skills/inventory.js';
import { resolveWorkRoot } from '../config/work-root.js';
import {
  applyProjectModelDefault,
  modelScopeDefaults,
  saveProjectModelDefault,
} from '../config/project-model-default.js';
import type { PopupWorkOwner } from '../popups/popup-work.js';
import { EgressWorkScope } from '../engine/egress-work.js';
import type { LocalDbNoticeContext } from '../db/checkpoint-notice.js';
import { runHomeProjectInit } from './project-init.js';
import { prepareInstructionInit } from '../instructions/init.js';
import {
  RESUME_ANOTHER_DIRECTORY,
  RESUME_RESTORING,
  RESUME_STEP,
  resumePopup,
  runSessionPicker,
  type SessionPickerMemory,
  sameSelectedChat,
} from './session-picker.js';
import type { FramedFlow } from './framed-flow.js';
import { isDefaultModelCancelled, withDefaultModelCard } from '../chat/default-model-save.js';
import { prepareRestoredHistory, retryRestoredHistory } from '../chat/restore-history.js';
import { visibleResumeTarget, resumeHint } from '../chat/resume-hint.js';
import { createNodeFsCapability } from '../engine/tool-host/fs.js';
import {
  checkedPolicyDirectory,
  fsPolicyHasExternalRoots,
  fsPolicyWorkspace,
} from '../engine/tool-host/fs-policy.js';
import { ownSessionSubscriber } from '../chat/session-presentation.js';
import { SessionControlWrites } from '../chat/session-control-writes.js';
import { SessionHomeLifetime } from './session-home-lifetime.js';
import type { SessionHostOwner } from '../chat/session-host-owner.js';
import type { SessionWorkOwner } from '../chat/session-work-owner.js';
import { createOwnedSessionConsentGate } from '../chat/session-consent.js';
import { SessionInkMount } from '../chat/session-ink-mount.js';
import { SessionInkInput } from '../chat/session-ink-input.js';
import { SessionTerminalOwner } from '../chat/session-terminal-owner.js';
import { SessionViewLifetime } from '../chat/session-view-lifetime.js';
import { nativeProcessesForInvocation } from '../process/native-process-owner.js';
import type { CliInvocation } from '../process/invocation.js';
import { tryCall } from '../process/attempt.js';
import { onHomeReadyForUpdates } from './background-updates.js';
import { closeQuietly, warnTeardown } from '../process/close-quietly.js';
import { COMPACTION_UNKNOWN_WINDOW_NOTICE } from '../chat/repl-info.js';
import { randomUUID } from 'node:crypto';

import {
  createEffectJournalPort,
  createEffectJournalStore,
  createHistoryArchiveStore,
  createChatHistoryStore,
  createActivityHistoryStore,
  createWorkflowHistoryStore,
  createSessionUsageStore,
  createProviderStore,
  createRunHistoryReader,
  createRunPinStore,
  loadRunSnapshot,
} from '@relavium/db';
import {
  deepStructuralEquals,
  isBuiltInLlmProviderId,
  RUN_LEASE_TTL_MS,
  type AgentSessionRecord,
  type ReasoningEffort,
  type RunStatus,
} from '@relavium/shared';
import { render } from 'ink';
import { createElement } from 'react';

import type { ReseatTarget } from '../commands/chat.js';
import { ABORTED_EFFECT_ATTENTION_NOTICE, transcriptBoundFor } from '../chat/terminal-state.js';
import { createConsentGate } from '../engine/mcp-consent-gate.js';
import { createConsentPrompter } from '../mcp/consent-prompt.js';
import type {
  buildChatSession,
  buildResumedChatSession,
  BuildChatSessionOptions,
  BuiltChatSession,
  ChatBudgetWarning,
} from '../chat/session-host.js';
import { createDelegationPort, type DelegationPort } from '../delegation/port.js';
import { delegationLimits } from '../delegation/driver-limits.js';
import { createDelegationSessionFactory } from '../delegation/session.js';
import { type ChatRequestContext } from '../chat/request-context-port.js';
import type { ChatUndo } from '../undo/session.js';
import { assembleDoctorProbes } from '../chat/doctor-host.js';
import { onceEffortNotice } from '../chat/effort-notice.js';
import { reconcileResumedSessionEffects, type NoticeFlush } from '../engine/effect-retention.js';
import { displayRoots } from '../render/display-roots.js';
import { displayPath } from '../render/notation.js';
import { flowText } from '../render/tui/flow-text.js';
import { sanitizeInline } from '../render/sanitize.js';
import { noticeSurfaceOf } from '../render/surface.js';
import type { DoctorProbes } from '../chat/doctor.js';
import {
  createSessionPersister,
  makeCatalogIdResolver,
  type SessionPersister,
} from '../chat/persister.js';
import type { loadChatConfig } from '../config/load.js';
import {
  McpRegistrationCollisionError,
  requiresVerifiedChatPricing,
  type ResolvedChatConfig,
  chatDriverPreferenceFields,
} from '../config/resolve.js';
import { autoRisksMemberOf } from '../chat/auto-risks-store.js';
import { IGNORED_DOMAINS, loadInitialChatConfig } from '../chat/chat-http.js';
import { createStartingModeRuntime, startingModeConfigObserver } from '../chat/starting-mode.js';
import { readStartupDefault } from '../chat/startup-default.js';
import { activateStartingModeHint } from '../chat/starting-mode-hint.js';
import { admitFsInvocation, admitChatFsPolicy } from '../engine/tool-host/fs-admission.js';
import { faultForTranscript } from '../config/config-error-text.js';
import { ConfigError } from '../config/errors.js';
import {
  ConfigSymlinkError,
  ConfigWriteRefusedError,
  prepareGlobalPreferences,
  type PreparedConfigWrite,
  type ConfigWriteResult,
} from '../config/write.js';
import {
  applyInvocationDefault,
  type InvocationModelDefault,
} from '../config/invocation-default.js';
import { legacyDefaultModel } from '../engine/chat-model-membership.js';
import { createModelCatalogPort } from '../engine/model-catalog-port.js';
import { readUserPricingOverlay } from '../engine/pricing-overlay.js';
import { clampChatTier } from '../engine/tool-host/assemble.js';
import {
  createProviderResolver,
  retainConnection,
  providerEndpointContext,
  providerHasKey,
  providerModelAvailable,
  releaseCoversTurnProbe,
  bindSessionModelDeployment,
  reviewedModelSatisfiesChatCap,
  type ProviderResolver,
} from '../engine/providers.js';
import {
  hasLocalReviewedConnection,
  prepareReviewedProviderRegistry,
} from '../providers/connection-inventory.js';
import { loadSessionSpendSnapshot } from '../providers/route-spend-replay.js';
import { createStandardEnvKeyPolicy } from '../engine/standard-env-policy.js';
import {
  createNativePromptChannel,
  NativePromptVisibilityRefusedError,
} from '../render/tui/native-prompt-channel.js';
import { createChordHistory } from '../render/tui/chord-guard.js';
import { openDoctor, type DoctorKeySample, type DoctorPort } from '../popups/doctor-port.js';
import { openHomePopup } from '../popups/home-port.js';
import { openReport } from '../popups/report-port.js';
import { openSettings } from '../popups/settings-port.js';
import { freshTitleGeneration, titleOperator } from '../chat/title-operator.js';
import { chatTitleRecipient } from '../providers/route-spending.js';
import { createOperatorSettingsPort } from '../popups/operator-settings-port.js';
import { openUnreadableRun } from '../popups/unreadable-run-port.js';
import { createNotificationChannel, type NotificationSource } from '../popups/notifications.js';
import { createPopupHost, type PopupHost } from '../popups/popup-host.js';
import { nativePromptFits } from '../render/tui/native-prompt-acknowledgement.js';
import {
  createProviderSetupCoordinator,
  keyCheckTimedOut,
  sampleProviderSetup,
} from './provider-setup.js';
import { createPortableProviderSetup } from './portable-provider-setup.js';
import type { OnboardingDefaultResult } from '../onboarding/wizard.js';
import {
  openSessionStore,
  sessionWriterFor,
  type OpenedSessionStore,
  type SessionWriterResume,
} from '../history/session-open.js';
import { activityHistoryLabel, consistentHistoryWorkers } from '../chat/session-activity.js';
import {
  sessionWriterClaims,
  sessionWriterHeld,
  hostedRunHeld,
  reserveHostedRun,
  reserveHistoryWriter,
} from '../history/session-writer.js';
import { CliError, toCliError } from '../process/errors.js';
import { acknowledgeWrite, type CliIo } from '../process/io.js';
import { EXIT_CODES, type ExitCode } from '../process/exit-codes.js';
import type { GlobalOptions } from '../process/options.js';
import { detectOutputMode, isCiEnv } from '../process/output-mode.js';
import { createMcpSecretResolver, type McpSecretResolver } from '../secrets/mcp-secret.js';
import { createOsKeychainStore } from '../secrets/os-keychain.js';
import { findProjectConfigDir, globalConfigDir, projectStateRoot } from '../config/paths.js';
import { reviewedRouteOptions } from '../providers/reviewed-model-resolver.js';
import { createPermissionsPort } from '../permissions/chat-permissions.js';
import type { KeychainStore } from '../secrets/keychain.js';
import { createChatStore, type ChatStoreController } from '../render/tui/chat-store.js';
import { askUserOption, createAskUserPort } from '../chat/ask-user-port.js';
import { instructionsOptionFor } from '../instructions/options.js';
import { assertRenderStoreAgree, type TranscriptEntry } from '../render/tui/session-view-model.js';
import { lazyMentionReader, scopedMentionReader } from './mention-reader.js';
import {
  createHomeController,
  homeOverlayFlags,
  type HomeChatSession,
  type HomeController,
  type HomeControllerState,
  type HomeConnectionIssue,
  type HomeModelsPort,
} from '../render/tui/home-controller.js';
import { keyToken } from '../render/tui/legend.js';
import { overlayOwnsKeyboard } from '../render/tui/overlay-flags.js';
import {
  DISABLE_MOUSE,
  ENABLE_MOUSE,
  homeAfterInkEnter,
  SHOW_CURSOR,
} from '../render/alt-screen.js';
import { nodeCreateTempDocument, createNodeSpawnEditor } from '../render/editor.js';
import { inkOwnedTerminal, type HatchDeps } from '../render/hatches.js';
import { nodeWaitForContinue, nodeWriteOut } from '../render/scrollback.js';
import { copyToClipboard, type ClipboardOutcome } from '../render/clipboard.js';
import {
  createSuspendPort,
  defaultJobControlLifecycle,
  suspendFullScreen,
  wireJobControl,
  type JobControlLifecycle,
} from '../render/suspend.js';
import { DISABLE_BRACKETED_PASTE } from '../render/tui/home-input.js';
import { RootApp, type RootAppProps } from '../render/tui/home-app.js';
import { FORCE_TEARDOWN_MS, FRAME_MS } from '../render/tui/tui-constants.js';
import { createActiveReader } from '../history/active-source.js';
import { createHistorySource } from '../history/history-source.js';
import { createNodeDetailLoader } from '../history/node-detail-source.js';
import { createRunDetailLoader } from '../history/run-detail-source.js';
import {
  createChangeProbe,
  dataVersionOf,
  readSnapshotOf,
  type ChangeToken,
} from '../history/change-probe.js';
import {
  listHistoryTerminals,
  readHeldTerminalRunIds,
  historyTerminalStamp,
} from '../engine/terminal-outbox.js';
import { terminalOutboxPath } from '../history/open.js';
import { createRunViewFeed } from '../render/tui/run-view-feed.js';
import { readParkedRuns } from '../render/tui/home-attention.js';
import { createGateResumer } from '../render/tui/run-card-model.js';
import { createHomeStore } from './home-store.js';
import type { HomeStatusReader } from './home-status-facts.js';
import { nextChatFacts, nextChatSettings, statusDirectory } from './next-chat-facts.js';
import { RunHost } from './run-host.js';
import { createHostedActivityPort } from './hosted-activity.js';
import { runMediaContinue } from './media-continue.js';
import { reviewDispatchAbandon } from './dispatch-abandon.js';
import { readRunGates } from './run-gates.js';
import { homeComposition } from './composition-card.js';
import { createNativeConsentPrompter } from './consent-card.js';
import { resolveHomeChatAgent, type HomeAgentRequest, type HomeChatAgent } from './agent-start.js';
import { reviewerFactsOf } from '../chat/reviewer-control.js';
import { createAgentsPort } from './agents-port.js';
import { createDefinedPort, createExportPort } from './defined-port.js';
import { createPinPort } from './pin-port.js';
import { createProjectCatalog, createRunLaunch } from './run-launch.js';
import { runExportCard } from '../render/tui/export-card.js';
import { createImportPort } from './import-port.js';
import { runImportCard } from '../render/tui/import-card.js';
import { createPricingPort } from './pricing-port.js';
import { runPricingCard } from '../render/tui/pricing-card.js';
import { defaultSubscribeSignals } from '../process/signals.js';

/**
 * `driveHome` — the imperative entry behind a bare `relavium` in a TTY (2.5.B / [ADR-0054](../../../../docs/decisions/0054-cli-bare-invocation-interactive-home.md)).
 * It opens the durable `history.db` ONCE, wires the {@link createHomeStore} read seam + the {@link createHomeController}
 * session state machine, and mounts the single-ink tree {@link RootApp}. The per-chat build is deferred to a submit
 * (`startChat`) so the strip shows immediately and a slow/failed build degrades to a loading state / a Home banner.
 *
 * Process lifetime lives here (the controller owns the session lifetime):
 * - **Signals** — one handler for SIGINT(2)/SIGTERM(15)/SIGHUP(1)/SIGQUIT(3), covering the Home, the in-Home chat,
 *   and MCP teardown: a clean Home exit (a second Ctrl+C inside the arming window, or Ctrl+D / EOF on an empty prompt) resolves exit 0; an EXTERNAL signal unmounts ink,
 *   tears the live chat down (bounded so a stuck MCP teardown can't hang), closes the db, and exits with the
 *   conventional `128+signo` (`130` SIGINT / `143` SIGTERM / `129` SIGHUP / `131` SIGQUIT) so a shell pipeline still
 *   sees the interruption. A chat's own exit-code-4 is consumed by the controller loop, never leaked. Behind all of
 *   them sits a synchronous `process.on('exit')` net, the last chance to restore the terminal (2.6.F Step 6f).
 * - **Bracketed paste** — DECSET 2004 is enabled on mount and disabled on every exit path, so a pasted multi-line
 *   block is bracketed literal text (no embedded newline submits early); the controller strips the markers.
 */
export interface HomeDeps {
  /** Explicit host capability for the attended comparison trial. Never read from the project. */
  readonly comparisonPilot?: 6 | 20;
  readonly integrationPilot?: import('../chat/integration-host.js').IntegrationPilot;
  readonly releasePilot?: import('../chat/release-host.js').ReleasePilot;
  readonly comparisonRootCheck?: true;
  readonly networkReview?: import('../mcp/network-review.js').NetworkReviewAccess;
  /** Open the `/permissions` popup as the run's whole job (a bare `relavium permissions` on a terminal, ADR-0137 §3,
   *  ADR-0140 §1): the Home ends with success when the popup is closed. Absent ⇒ the ordinary Home. */
  readonly openPermissions?: boolean;
  /** Explicit home override for hermetic embeddings and tests. */
  readonly homeDir?: string;
  /** Explicit output resource factory for hermetic embeddings and tests. */
  readonly outputStoreFactory?: Parameters<typeof buildChatSession>[0]['outputStoreFactory'];
  /** The same bootstrap invocation used by the guarded lazy route. */
  readonly invocation?: CliInvocation;
  readonly io: CliIo;
  readonly global: GlobalOptions;
  readonly providers?: ProviderResolver;
  readonly keychain?: KeychainStore;
  /** Injectable session builder (tests inject a scripted provider via `providers`). Default {@link buildChatSession}. */
  readonly buildSession?: typeof buildChatSession;
  /** Injectable RESUMED-session builder — used by the in-Home `/models` reseat (ADR-0059). Default {@link buildResumedChatSession}. */
  readonly buildResumedSession?: typeof buildResumedChatSession;
  /** Injectable session-store opener (tests pass an in-memory store). Default {@link openSessionStore}. */
  readonly openSessionStore?: (
    homeDir: string,
    captureClose?: (close: () => void) => void,
    noticeContext?: LocalDbNoticeContext,
  ) => OpenedSessionStore;
  readonly mcpSecretResolver?: McpSecretResolver;
  /**
   * The Home's workflow-run host ([ADR-0139](../../../../docs/decisions/0139-a-workflow-run-is-hosted-inside-the-home.md) §2, §6).
   * Injectable for tests; absent, it is built over the Home's own `history.db` connection. It is closed BEFORE the shared
   * database, so a leg's MCP clients, departure and owner finish while the connection is still open.
   */
  readonly run?: RunHost;
  /** The `/doctor` probes (2.5.C S5) — production assembles the real probes; a test injects a fake. */
  readonly doctorProbes?: DoctorProbes;
  /**
   * Whether the Home opens its first-run provider setup BY ITSELF when no provider is usable (ADR-0146 §6, read by `mayOfferFirstRunSetup`).
   * `'off'` keeps it closed: an embedding or a test that drives a keyless Home for something else (`/providers`, the keyless `Enter` and
   * the doctor's hand-off still open it). Absent ⇒ `'automatic'`, production's.
   */
  readonly firstRunSetup?: 'automatic' | 'off';
  readonly now?: () => number;
  readonly uuid?: () => string;
  /** Injectable ink mount + the terminal-size seam (tests drive `RootApp` props without a real TTY). `opts` carries
   *  the resolved rendering decisions (2.6.F, ADR-0068 §e) so an injected mount shares the production
   *  ownership of Ink's `alternateScreen` and `interactive` options. */
  readonly render?: (
    props: RootAppProps,
    opts: { readonly alternateScreen: boolean; readonly interactive: boolean },
  ) => Pick<ReturnType<typeof render>, 'unmount' | 'waitUntilRenderFlush' | 'waitUntilExit'>;
  /**
   * Whether a change of the Home's page slides (MVP-11 unit 7): absent or `true`, it does in the alternate screen (inline the pages always swap).
   * `false` swaps them in the alternate screen too: for an embedding that drives the controller's keys with no renderer to show the frames
   * between (a journey test), where the keys after a page key would otherwise wait for the slide's arrival.
   */
  readonly pageSlide?: boolean | undefined;
  readonly getSize?: () => { cols: number; rows: number };
  readonly subscribeResize?: (onResize: () => void) => () => void;
  /** Subscribe to SIGINT(2)/SIGTERM(15)/SIGHUP(1)/SIGQUIT(3); returns an unsubscribe. Default registers on `process`. */
  readonly subscribeSignals?: (onSignal: (signo: number) => void) => () => void;
  /** POSIX SIGTSTP/SIGCONT seam. Separate from termination signals: a job stop is reversible and MUST NOT exit. */
  readonly jobControlLifecycle?: JobControlLifecycle;
  /** Register a synchronous `process.on('exit')` net; returns a remover. Default registers on `process`. The LAST
   *  chance to restore the terminal when something calls `process.exit()` past the `finally` (2.6.F Step 6f). */
  readonly subscribeProcessExit?: (onExit: () => void) => () => void;
  /** Exit the process (tests inject a capture; production `process.exit`). */
  readonly exit?: (code: number) => void;
  /** Write a terminal control sequence (the bracketed-paste DECSET toggles). Default `process.stdout`. */
  readonly writeControl?: (sequence: string) => void;
}

/**
 * The default external-signal source. **Moved to `process/signals.ts`** so the one-shot commands' MCP
 * teardown guard can reuse the ONE subscription without value-importing this Ink/React module
 * ([ADR-0088](../../../../docs/decisions/0088-the-mcp-boundary-is-hostile.md) §1.3); re-exported here because
 * this file's own tests and callers address it by this name.
 */
export { defaultSubscribeSignals };

/** The default `process.on('exit')` net — synchronous by definition, which is why the restore it runs must be too. */
export function defaultSubscribeProcessExit(onExit: () => void): () => void {
  process.on('exit', onExit);
  return () => process.removeListener('exit', onExit);
}

/**
 * What the Home says to a message sent in a chat whose provider has no usable key. A sentence that names a key writes it by the legend's
 * bracket rule ([ADR-0145](../../../../docs/decisions/0145-the-cli-has-one-surface-language.md) §3); exported so the legend golden records what
 * the host shows. (What a resume says is in `session-picker.ts`: `RESUME_RESTORING` and `RESUME_ANOTHER_DIRECTORY`, which the golden records too.)
 */
export const NO_USABLE_KEY_NOTICE = `This session’s provider has no usable key. Go back to the Home (${keyToken('Ctrl+C')} twice) and use /providers to connect it, or use /models to switch provider.`;

/** The agent a chat is built with: the session's own when it rebinds one, else the definition a `c` read (with its file for the consent prompt), else none. */
function boundAgentOptions(
  bound: Pick<BuiltChatSession, 'agent' | 'modelOrigin' | 'context'> | undefined,
  resolvedAgent: HomeChatAgent | undefined,
): Pick<
  BuildChatSessionOptions,
  'agent' | 'mcpArtifact' | 'boundModelOrigin' | 'boundBuiltInChat'
> {
  if (bound !== undefined)
    return {
      agent: bound.agent,
      boundModelOrigin: bound.modelOrigin ?? 'repository',
      ...(bound.context.builtInChat === true ? { boundBuiltInChat: true } : {}),
    };
  if (resolvedAgent === undefined) return {};
  return { agent: resolvedAgent.agent, mcpArtifact: resolvedAgent.artifact };
}

/**
 * Whether the first-run setup that opens by itself may open over the Home now (ADR-0146 §6): over an empty Home and nothing else, so no chat or
 * build, no draft in the composer, and nothing that owns the keyboard (a palette, a picker, a screen, a card, a popup, a setup the person
 * opened). A terminal that grows while the person is already typing or in a screen must not have a popup land on that. Only over the landing
 * (page 1), and never while the pages slide (MVP-11 unit 7): the work page's rows are a place the person went to on purpose.
 */
export function homeClearForFirstRun(state: HomeControllerState, popupOpen: boolean): boolean {
  return (
    state.mode === 'home' &&
    !state.snapshot.unavailable &&
    state.homePage === 'start' &&
    state.slide === undefined &&
    state.input.text === '' &&
    !overlayOwnsKeyboard({ ...homeOverlayFlags(state), popup: popupOpen })
  );
}

export async function driveHome(deps: HomeDeps): Promise<ExitCode> {
  // Ownerless embeddings retain their original cause/cleanup contract. The product boundary
  // always supplies the original invocation and normalizes before returning to its pure entry.
  if (deps.invocation === undefined) return driveHomeBody(deps);
  try {
    const ownership = new SessionHomeLifetime(deps.invocation, deps.subscribeSignals);
    return await ownership.execute(() => driveHomeBody(deps, ownership));
  } catch (cause) {
    throw toCliError(cause);
  }
}

async function driveHomeBody(deps: HomeDeps, ownership?: SessionHomeLifetime): Promise<ExitCode> {
  const profiles =
    deps.networkReview?.profiles ?? installedNetworkProfiles(deps.io, deps.global).networkProfiles;
  const nativeProcesses = nativeProcessesForInvocation(deps.invocation);
  const notesPopupWork = new EgressWorkScope();
  const notesPopupOwner: PopupWorkOwner = {
    enter: (operation) => {
      const run = () => notesPopupWork.retainWork(operation);
      return ownership === undefined ? run() : ownership.surface.work.enter(run);
    },
    failure: (cause) => ownership?.surface.work.failure(cause),
  };
  const grants = admitFsInvocation(deps.global);
  const now = deps.now ?? Date.now;
  const uuid = deps.uuid ?? randomUUID;
  let initialConfig: ReturnType<typeof loadChatConfig>;
  let pages: import('../web/page-permissions.js').PageLaunch | undefined;
  try {
    const startingConfig = loadInitialChatConfig(
      {
        cwd: deps.global.cwd,
        configPath: deps.global.configPath,
        ...(deps.homeDir === undefined ? {} : { home: deps.homeDir }),
      },
      !!profiles?.pages,
    );
    ({ loaded: initialConfig, pages } =
      startingConfig instanceof Promise ? await startingConfig : startingConfig);
  } catch (cause) {
    if (!(cause instanceof McpRegistrationCollisionError) || deps.global.configPath !== undefined)
      throw cause;
    throw new CliError(
      'invalid_invocation',
      cause.message + ' Use relavium mcp list to review the registrations.',
    );
  }
  const { config, projectConfigDir, homeDir, globalConfig, globalConfigPath } = initialConfig;
  const global = startDisplay(deps.io, deps.global, config);
  deps = { ...deps, global };
  const fsPolicy = admitChatFsPolicy(grants, deps.global.cwd, config.chat.extraRoots);
  const here = fsPolicyWorkspace(fsPolicy);
  let confinedOutput: ReturnType<typeof createNodeFsCapability> | undefined;
  const startingModes = createStartingModeRuntime(initialConfig, true, undefined, pages);
  const homeConfinement = homeConfinementReadiness(
    here,
    config.chat,
    () => startingModes.read(checkedPolicyDirectory(fsPolicy, deps.global.cwd)).config.chat,
    (chat, currentProjectObservation) =>
      createSessionConfinement({
        currentProjectObservation,
        workspace: here,
        home: homeDir,
        operatorConfigPath: deps.global.configPath === undefined ? undefined : globalConfigPath,
        commandIsolation: chat.commandIsolation ?? 'standard',
        discoveredInstructionPaths: () =>
          startingModes.read(checkedPolicyDirectory(fsPolicy, deps.global.cwd)).config.instructions
            .extraFiles,
        preference: chat.confinement,
        nodeTestOptIn: chat.nodeTestConfinement,
        currentProject: true,
        nativeProcesses,
        hasExtraFilesystemRoots: () => fsPolicyHasExternalRoots(fsPolicy),
        linuxFs: () =>
          (confinedOutput ??= createNodeFsCapability({
            workspaceDir: here,
            operatorHomeDir: homeDir,
            ...(nativeProcesses === undefined ? {} : { nativeProcesses }),
            tier: 'sandboxed',
            readOnly: false,
          })),
      }),
  );
  let confinementCheck: ReturnType<typeof setImmediate> | undefined;
  let landingNotes: { config: typeof config.notes; notes: ChatNotes } | undefined;
  const configReadObserver = startingModeConfigObserver(startingModes.authority);
  // "This directory", ONCE (MVP-11 unit 7, round 2): the canonical spelling of the directory the Home was opened in, the very root a run
  // records (`projectRootOf`) and the `working_dir` a chat records. Every reader that asks whether a run is this directory's (the lists,
  // the parked rows and their cards, the History and Active tabs, the popups' catalogue, `r`, the run host's resume) compares a run's root with this
  // text, never with `deps.global.cwd` as it was typed (`.`, `work/`, a symlink, a case variant).
  // One chord history for every card the Home shows (ADR-0139 §4): the MCP consent card (this channel), the gate and budget cards and the
  // exit guard (the controller). What one answered, the next is locked against, so a key held through an answer cannot answer the next card.
  const chordHistory = createChordHistory();
  const privateExits = new PrivateExitReport();
  let launchAuthored: ((draft: SavedDraft) => Promise<string>) | undefined;
  let launchWorkflowImpl: ((request: WorkflowRunRequest) => Promise<string>) | undefined;
  const nativePrompt = createNativePromptChannel({ history: chordHistory });
  // The Home's one notification channel and its popup host (ADR-0148 §2): the popup host is built once the renderer is known (a popup is an
  // overlay in the alternate screen and a block in the flow inline), on the SAME chord history, which the chat stores share too, so a key
  // typed into a popup is seen by the guards of any card that opens next.
  const notifications = createNotificationChannel({
    inline: global.display.snapshot().mode === 'inline',
  });
  // What the Home itself says on that channel (its `announce`, a provider run's last word) carries this as its source, so the controller can
  // withdraw it when a chat comes in front: the Home's words are not the chat's (MVP-11 unit 7, round 1: CO76). No popup is this source.
  const homeAnnouncements: NotificationSource = {};
  // A delayed compatibility notice belongs to one HTTP refresh. A subsequent
  // build or Web access read replaces it even while another message has the row.
  const restartAnnouncements: NotificationSource = {};
  const stopWatchingRestarts = startingModes.observeHttp(() =>
    notifications.discard(restartAnnouncements),
  );
  let popups: PopupHost | undefined;
  // The `/doctor` popup's host identity (ADR-0148 §8): one per Home, so a completed deep result and a deep run in flight are the Home's,
  // whether the popup was opened on the landing or in a chat it hosts.
  const doctorScope = {};
  let lastSavedSessionId: string | undefined;
  // An ended chat can return to the landing before its asynchronous cleanup finishes.
  const retiringChats = new Map<string, number>();
  const chatPreferences = new WeakMap<HomeChatSession, () => string>();
  type ChatWriter = {
    readonly retain: () => () => void;
    readonly terminal: () => AgentSessionRecord | undefined;
  };
  const chatWriterClaims = new WeakMap<HomeChatSession, ChatWriter>();
  // The Home's one prompt flow. A flow's card note is not kept as a Home notice any more (ADR-0148 §6, MVP-11 unit 6): the provider popup ends
  // in its Done step or one notification, so nothing a step said outlives it.
  const promptFlow = { ...nativePrompt.flow };
  const keyPolicy = createStandardEnvKeyPolicy(globalConfig?.preferences);
  let invocationDefault: InvocationModelDefault | undefined;
  let nextModel: InvocationModelDefault | undefined;
  // One OS-keychain accessor shared by the provider key resolver (2.C) + the MCP named-secret resolver (2.R) — the
  // Home's composition-root wiring, mirroring `dispatch.ts`'s `keyResolvers` for the named commands. WITHOUT the
  // keychain the Home defaulted to an ENV-ONLY resolver, so a key stored in the OS keychain (the normal
  // `relavium provider add` path) was invisible → a `provider_auth` error on the first Home-chat turn, even though
  // `relavium chat` (which IS keychain-wired via dispatch) worked. `createOsKeychainStore()` reads nothing until a
  // key is actually resolved (the default agent has no MCP servers, so the MCP resolver stays inert), so building
  // it here is side-effect-free; a test injects `providers` and never reaches the keychain.
  const keychain = deps.keychain ?? createOsKeychainStore();
  const mcpSecretResolver =
    deps.mcpSecretResolver ?? createMcpSecretResolver(deps.io.env, keychain);
  const opened =
    ownership === undefined
      ? (deps.openSessionStore ?? openSessionStore)(homeDir, undefined, {
          io: deps.io,
          invocation: deps.invocation,
        })
      : ownership.acquireStore((captureClose) =>
          (deps.openSessionStore ?? openSessionStore)(homeDir, captureClose, {
            io: deps.io,
            invocation: deps.invocation,
          }),
        );
  // The provider resolver + `/doctor` probes are built INSIDE the try below — once `opened.db` + the `providerStore`
  // exist — so the resolver is STORE-AWARE (a custom `base_url` rebinds to its validated endpoint, 2.5.G S9); a test
  // still injects `deps.providers` / `deps.doctorProbes` to bypass the keychain/network.

  // The cleanup scope opens as soon as the db handle is held, so an init fault AFTER this point (a failed
  // homeStore wire, a control write, a signal registration) still closes the shared db ONCE and restores the
  // terminal state (DISABLE bracketed paste + unmount) rather than leaking the handle / leaving the mode on.
  let instance:
    | Pick<ReturnType<typeof render>, 'unmount' | 'waitUntilRenderFlush' | 'waitUntilExit'>
    | undefined;
  let ownedMount: SessionInkMount | undefined;
  let ownedJob: SessionTerminalOwner | undefined;
  let homeInputSealed = false;
  /** Cancels the wait for room that the automatic first-run setup is in while the terminal is below the minimum (see `onRendererReady`). */
  let stopWaitingForRoom: (() => void) | undefined;
  let stopHomeInput = (): void => {
    homeInputSealed = true;
    promptFlow.cancel();
  };
  let rendererActive = true;
  let flushVisible: NoticeFlush | undefined;
  let controller: HomeController | undefined;
  let runHost: RunHost | undefined = deps.run;
  // A store update alone is not visibility proof (it may be hidden, scrolled away or replaced).
  // Keep one content-free terminal fallback until its actual delivery is acknowledged.
  type AttentionNotice = typeof ABORTED_EFFECT_ATTENTION_NOTICE | NotesExportAttention;
  const effectAttentionPending = new Set<AttentionNotice>();
  let effectAttentionDeliveryFailure: CliError | undefined;
  const recordEffectAttention = (message: AttentionNotice): void => {
    effectAttentionPending.add(message);
    if (!rendererActive || controller === undefined) return;
    const current = controller.getSnapshot();
    if (current.mode === 'chat' && current.session !== undefined)
      current.session.store.notice(message);
    else controller.setProviderState(current.keyless, message);
  };
  const noteEffectAttention = (): void => recordEffectAttention(ABORTED_EFFECT_ATTENTION_NOTICE);
  const flushEffectAttention = async (): Promise<void> => {
    if (effectAttentionPending.size === 0) return;
    try {
      const batch = [...effectAttentionPending];
      const deliver = () => deps.io.writeErrAcknowledged(`${batch.join('\n')}\n`);
      await (ownership === undefined ? deliver() : ownership.surface.work.work.retainWork(deliver));
      for (const message of batch) effectAttentionPending.delete(message);
    } catch (cause) {
      effectAttentionDeliveryFailure = new CliError('output_unavailable', '', { cause });
      ownership?.surface.work.failure(effectAttentionDeliveryFailure);
    }
  };
  let unsubscribeSignals: (() => void) | undefined;
  let unsubscribeProcessExit: (() => void) | undefined;
  let disposeJobControl: (() => void) | undefined;
  const writerClaims = sessionWriterClaims(
    (id) => controller?.heldChatIds?.().includes(id) === true,
    (id) => retiringChats.has(id),
    (id) => controller?.getSnapshot().session?.sessionId === id,
    (release) => closeQuietly(deps.io, 'persister', release),
  );
  let stopWatchingClaims: (() => void) | undefined;
  let dbClosed = false;
  const finishHistory = (): void => {
    stopWatchingClaims?.();
    stopWatchingClaims = undefined;
    writerClaims.close();
    lastSavedSessionId = visibleResumeTarget(
      lastSavedSessionId,
      (id) => opened.store.loadSession(id) !== undefined,
    );
  };
  const closeDb = (): void => {
    if (dbClosed) return;
    dbClosed = true;
    finishHistory();
    closeQuietly(deps.io, 'session store', () => opened.close());
  };
  const controls =
    ownership === undefined
      ? undefined
      : new SessionControlWrites({
          invocation: ownership.surface.invocation,
          write: (text) => deps.io.writeOutAcknowledged(text),
          failure: ownership.surface.work.cleanupUncertain,
          parent: ownership.surface.work.work,
        });
  const writeControl = (sequence: string): void | Promise<void> => {
    if (controls !== undefined) return controls.write(sequence);
    if (deps.writeControl !== undefined) deps.writeControl(sequence);
    else process.stdout.write(sequence);
  };

  /**
   * Undo every terminal mode this command turned on, in reverse order: unmount ink FIRST (leaving raw mode and the
   * alternate buffer), then disable bracketed paste (DECSET 2004, enabled by ink 7's `usePaste`) and mouse reporting
   * (DECSET 1002+1006, ours). Both writes are unconditional — a disable is a no-op when the mode was never enabled.
   * BEST-EFFORT by contract: it swallows its own throw so a faulty terminal can never skip the caller's session
   * teardown + db close (the `finally`) nor the bounded teardown + exit (the signal handler). Shared by EVERY path
   * (the `finally`, the signal handler, and the `process.on('exit')` net), so they can never drift.
   *
   * IDEMPOTENT: the nets deliberately overlap, and `unmount()` on an already-unmounted tree plus a second `DISABLE`
   * write would be harmless but noisy. The latch makes "call it from wherever, as often as you like" the contract.
   */
  // Each step latches INDEPENDENTLY, and only after it SUCCEEDS. A single latch set before the writes would let one
  // transient fault (an EIO on a half-dead TTY unmounting ink, an EPIPE on a `writeControl`) mark the terminal
  // "restored" and every later net (the signal handler, the `process.on('exit')` net, the `finally`) decline to retry
  // — stranding mouse reporting / bracketed paste on the user's shell. This is the same discipline `alt-screen.ts`'s
  // `restore()` applies (2.6.F Step 6h). Each swallows its own throw so teardown + exit/close still run.
  let unmounted = false;
  let pasteDisabled = false;
  let mouseDisabled = false;
  const restoreTerminalControls = (): void => {
    if (!unmounted) {
      try {
        instance?.unmount(); // restore the terminal from raw mode BEFORE anything else
        unmounted = true;
      } catch {
        // a later net retries
      }
    }
    if (!pasteDisabled) {
      try {
        void writeControl(DISABLE_BRACKETED_PASTE);
        pasteDisabled = true;
      } catch {
        // a later net retries
      }
    }
    if (!mouseDisabled) {
      try {
        void writeControl(DISABLE_MOUSE); // restore native mouse text-selection (no-op if never enabled)
        mouseDisabled = true;
      } catch {
        // a later net retries
      }
    }
  };

  // The ADR-0068 §e hatch ports (2.6.F Step 5d). `RootApp` attaches ink's `suspendTerminal` to the port on mount;
  // `wireHomeChatSession` hands these ports to `createChatLineHandler` — the SAME builder `relavium chat` uses — so
  // `/scrollback` and `/edit` are literally the same code on both surfaces. Unlike the chat, the bare Home mounts ink
  // with `alternateScreen: true`, so ink itself toggles DECSET-1049 across a suspension; only the mouse is ours.
  const suspendPort = ownership?.suspendPort ?? createSuspendPort();
  let altScreenActive = false; // assigned once the render mode resolves; read LAZILY by `terminal()` below
  let mouseActive = false; // ditto — `--no-mouse` / `[preferences].mouse = false` leaves the alt buffer mouse-less
  // Whether the mouse is captured RIGHT NOW. Distinct from `mouseActive` (the resolved mode) since Step 6g: the Home
  // landing gives the mouse back to the emulator, and a suspension must not "restore" a mode that is not on.
  let mouseCaptured = false;
  // ONE clipboard closure over the SAME control-write sink as the alt-buffer + mouse toggles (Step 6). `/copy` (via
  // `hatchPorts`) and copy-on-select (via `RootApp`'s `clipboard` prop, when enabled) both use it.
  const clipboard = (text: string): Promise<ClipboardOutcome> =>
    copyToClipboard(
      {
        writeControl: (sequence) => {
          if (controls !== undefined) return controls.write(sequence);
          if (deps.writeControl !== undefined) return Promise.resolve(deps.writeControl(sequence));
          return acknowledgeWrite(process.stdout, sequence);
        },
        env: deps.io.env,
      },
      text,
    );
  const hatchPorts: Omit<HatchDeps, 'transcript' | 'note'> = {
    suspendPort,
    writeControl,
    // `inkOwnedTerminal` (not `hoistedTerminal`): this surface mounts ink with `alternateScreen: true`, so ink toggles
    // DECSET-1049 across the suspension and only the mouse is ours. Both read lazily — set at mount. `mouseActive` is
    // separate from `altActive` because `--no-mouse` decouples them (Step 5e).
    terminal: inkOwnedTerminal(
      () => altScreenActive,
      () => mouseCaptured,
      () => (ownership === undefined ? process.stdout.columns : deps.io.nativeStdout?.columns),
    ),
    clipboard,
    dump: {
      writeOut:
        ownership === undefined
          ? nodeWriteOut(process.stdout)
          : (text) => deps.io.writeOutAcknowledged(text),
      waitForContinue:
        ownership === undefined
          ? nodeWaitForContinue(process.stdin)
          : () => {
              if (deps.io.nativeStdin === undefined) throw new CliError('cli_internal', '');
              return nodeWaitForContinue(
                deps.io.nativeStdin,
                process,
                ownership.surface.work.signal,
              )();
            },
    },
    editor: {
      env: deps.io.env,
      spawnEditor: createNodeSpawnEditor(nativeProcesses, ownership?.surface.work.failure),
      createTempDocument: (contents) =>
        nodeCreateTempDocument(
          contents,
          ownership?.surface.work.failure,
          ownership?.surface.work.cleanupUncertain,
        ),
      onDisposeFailed: (path, error) => {
        if (ownership !== undefined) {
          ownership.surface.work.cleanupUncertain(error);
          if (ownership.surface.invocation.registry.budget.remainingMs() !== 0)
            void ownership.surface.work.work
              .retainWork(() =>
                deps.io.writeErrAcknowledged(
                  'warning: transcript temporary cleanup could not be acknowledged.\n',
                ),
              )
              .catch(ownership.surface.work.failure);
          return;
        }
        deps.io.writeErr(
          `warning: transcript temp file teardown failed (${path}): ${
            error instanceof Error ? error.message : String(error)
          }\n`,
        );
      },
    },
  };
  // Keep the last synchronous restore net until actual final output acknowledgement, even after stop.
  const setupView =
    ownership === undefined ? undefined : new SessionViewLifetime(ownership.surface.work, false);
  const stopProviderSetup = (): void => promptFlow.cancel();
  ownership?.surface.work.signal.addEventListener('abort', stopProviderSetup, { once: true });

  let result: ExitCode;
  try {
    const runReader = createRunHistoryReader(opened.db);
    const homeStore = createHomeStore({
      sessions: opened.store,
      runs: runReader,
      // The Home lists THIS directory only (MVP-11 unit 7): its runs by the root a run records and its sessions by the workspace a chat
      // records, one canonical value (`here`), the directory `/resume` calls "this directory" and the root the parked rows, the `/workflows` popup's catalogue
      // and the History tabs use. Another directory's work stays in `/resume` (Tab) and `/history`.
      projectRoot: here,
      workingDir: here,
      // The failed-run window's clock (a failed run is under Attention for seven days).
      now,
    });

    // The `/models` catalog port (2.5.G S7, ADR-0064) — built over the ONE already-open db handle (`opened.db`, the
    // same `history.db` the catalog cache shares, ADR-0050) + the Home's provider resolver, so the picker reads the
    // merged catalog + runs the (long-lived-process-safe) TTL background refresh + writes the next session's default.
    const storeDeps = { uuid, now };
    const providerStore = createProviderStore(opened.db, storeDeps);
    const preparedRegistry = prepareReviewedProviderRegistry(opened.db);
    if (preparedRegistry !== undefined) {
      await preparedRegistry;
      ownership?.surface.work.assertAdmitting();
    }
    // The STORE-AWARE provider resolver (2.5.G S9, ADR-0065 §4) — built from `providerStore` so a stored custom
    // `base_url` rebinds its adapter to the SSRF-validated endpoint, for the Home's chat turns + the catalog refresh.
    const providers =
      deps.providers ??
      createProviderResolver(deps.io.env, keychain, {
        providerStore,
        standardEnvPolicy: keyPolicy,
        credentialSurface: 'home',
        reviewedRoutes: reviewedRouteOptions(homeDir, deps.global.cwd, deps.io.env),
      });
    // The workflow-run host, over the SAME open connection the Home reads and writes: a hosted leg never opens or
    // closes a second one (ADR-0139 §2). Nothing is registered, built or read until a run is started. Its MCP consent
    // prompt is the Home's native card on the one prompt flow (ADR-0139 §4): the only prompt a hosted leg can open, and
    // it answers only while the launch flow holds that flow open (with none open it refuses, which is the safe answer).
    // The live output of a hosted leg: the leg's one event reader folds into a run store, and the run view mounts `RunApp` over it.
    // The Active tab's change token (ADR-0140 §2): `PRAGMA data_version` of this connection, which does not move for the leg's own writes,
    // and an in-process generation the leg's event reader bumps for every event it sees, which does.
    const changeProbe = createChangeProbe(dataVersionOf(opened.db));
    const refreshHistory = () => {
      changeProbe.bump();
      controller?.refreshChatHistory?.();
    };
    const runFeed = createRunViewFeed({
      display: global.display,
      color: () => deps.global.color,
      onEvent: changeProbe.bump,
    });
    const hostedRuns: RunHost = (runHost ??= new RunHost({
      invocation: deps.invocation,
      io: deps.io,
      global: deps.global,
      db: opened.db,
      // The home the Home's own configuration was loaded from (the override, or the OS's), so a hosted leg reads the same files.
      homeDir,
      providers,
      mcpSecretResolver,
      tree: homeComposition(promptFlow, nativePrompt.ui),
      consent: createNativeConsentPrompter(promptFlow),
      renderer: runFeed.renderer,
      // The runs it answers are this directory's, by the one root the lists use; its legs still work in the cwd as spelled.
      projectRoot: here,
    }));
    const historyControls = {
      ...chatHistoryTitlePolicy,
      now,
      uuid,
      heldSessions: () =>
        new Set([...retiringChats.keys(), ...(controller?.heldChatIds?.() ?? [])]),
      writerHeld: (id: string, phase?: 'preview') =>
        sessionWriterHeld(globalConfigDir(homeDir), id, phase),
      reserveWriter: (id: string) => reserveHistoryWriter(globalConfigDir(homeDir), id),
      reserveRun: (id: string) => reserveHostedRun(globalConfigDir(homeDir), id),
      runHeld: (id: string, phase?: 'preview') =>
        hostedRunHeld(globalConfigDir(homeDir), id, phase),
      heldRuns: () => {
        const held = new Set(readHeldTerminalRunIds(terminalOutboxPath(homeDir)));
        const { active, last } = hostedRuns.snapshot();
        if (active?.runId !== undefined) held.add(active.runId);
        if (last?.retirement === 'retained') held.add(last.runId);
        return held;
      },
    };
    // Only availability and source labels cross the UI boundary. A timeout is never proof that a key is missing.
    let keySample: readonly DoctorKeySample[] = [];
    let observations: ReturnType<typeof sampleProviderSetup> = [];
    let selectedChat = () => applyProjectModelDefault(initialConfig, opened.db).config.chat;
    const defaultChatAvailable = (
      hasNativeConnection: boolean,
      checked?: ReturnType<typeof sampleProviderSetup>,
    ): boolean => {
      const chat = selectedChat();
      const next = nextChatSettings(chat, config.chat);
      const { defaultProvider, defaultModel, defaultDeployment } = next;
      if (defaultModel === undefined && hasNativeConnection) {
        const starter = defaultChatModel({
          defaultModel,
          ...(defaultProvider === undefined ? {} : { defaultProvider }),
          hasKey: (id) => keySample.some((entry) => entry.id === id && entry.usable),
        });
        return (
          keySample.some((entry) => entry.id === starter.provider && entry.usable) &&
          (!requiresVerifiedChatPricing(chat) ||
            reviewedModelSatisfiesChatCap(providers, defaultDeployment))
        );
      }
      if (defaultModel === undefined) return false;
      // A complete quick check already sampled each built-in. Keep this
      // view local to the Home banner. Launch still resolves a fresh route.
      const display =
        checked && ((id: string) => checked.find((entry) => entry.id === id)?.availability);
      const legacy =
        defaultProvider === undefined
          ? legacyDefaultModel(defaultModel, homeDir, providers, display)
          : undefined;
      const model = legacy?.modelId ?? defaultModel;
      const provider = defaultProvider ?? legacy?.provider ?? inferProviderFromModel(model);
      return (
        provider !== undefined &&
        (!requiresVerifiedChatPricing(chat) ||
          reviewedModelSatisfiesChatCap(providers, defaultDeployment)) &&
        (display && isBuiltInLlmProviderId(provider)
          ? display(provider)?.status === 'usable'
          : providerModelAvailable(
              bindSessionModelDeployment(providers, defaultDeployment),
              provider,
              model,
            ))
      );
    };
    const sampleProviderState = (checked?: ReturnType<typeof sampleProviderSetup>) => {
      let connectionIssue: HomeConnectionIssue | undefined;
      try {
        observations = checked ?? sampleProviderSetup(providers);
      } catch (cause) {
        if (!keyCheckTimedOut(cause)) throw cause;
        observations = [];
        connectionIssue = 'unchecked';
      }
      keySample = observations.map(({ id, availability }) => ({
        id,
        status: availability.status,
        usable: availability.status === 'usable',
      }));
      const hasNativeConnection = keySample.some((entry) => entry.usable);
      let defaultAvailable = false;
      if (connectionIssue === 'unchecked')
        return { keyless: true, modelSetupRequired: false, connectionIssue };
      try {
        defaultAvailable = defaultChatAvailable(hasNativeConnection, checked);
      } catch (cause) {
        if (cause instanceof CliError && cause.code === 'invalid_invocation')
          defaultAvailable = false;
        else if (cause instanceof ConfigError) connectionIssue = 'unchecked';
        else throw cause;
      }
      if (defaultAvailable)
        return { keyless: false, modelSetupRequired: false, connectionIssue: undefined };
      const hasConnection =
        hasNativeConnection ||
        hasLocalReviewedConnection(opened.db, now(), globalConfigDir(homeDir), deps.io.env);
      if (!hasConnection && connectionIssue === undefined) {
        connectionIssue =
          (
            [
              'present-standard-not-allowed',
              'repair-required',
              'ineligible-custom-endpoint',
              'unavailable',
            ] as const
          ).find((issue) => observations.some((entry) => entry.availability.status === issue)) ??
          'missing';
      }
      return { keyless: !hasConnection, modelSetupRequired: hasConnection, connectionIssue };
    };
    let providerState = sampleProviderState();
    const refreshProviderState = () => {
      providerState = sampleProviderState();
      return providerState;
    };
    const assertHomeAdmitting = (): void => {
      ownership?.surface.work.assertAdmitting();
      if (homeInputSealed || !rendererActive)
        throw new CliError('invalid_invocation', 'Home is closing.');
    };
    const publishPreference = async (
      prepared: PreparedConfigWrite,
      assertAdmitting: () => void,
    ): Promise<ConfigWriteResult> => {
      for (;;) {
        assertAdmitting();
        const native = nativePrompt.ui.getSnapshot().active;
        if (prepared.rewriteNeeded || native) {
          // A rewrite is published only behind its disclosure on the open card or popup (ADR-0148 §6): with none open there is nowhere to
          // draw it that is not a Home notice (residue), so the write is refused, as it is when nothing can be drawn at all.
          if (flushVisible === undefined || !native)
            throw new CliError(
              'output_unavailable',
              'The config rewrite notice could not be displayed.',
            );
          await flushVisible(() => {
            const notice =
              'Saving preferences rewrites the global config and removes its comments and ordering.';
            if (prepared.rewriteNeeded) promptFlow.note(notice);
            else promptFlow.busy('Saving preferences…');
          });
        }
        const snapshot = native ? nativePrompt.ui.getSnapshot() : undefined;
        const assertPublication = (): void => {
          assertAdmitting();
          if (snapshot !== undefined) nativePrompt.ui.assertVisible(snapshot);
        };
        try {
          return prepared.publish(assertPublication);
        } catch (cause) {
          if (!(cause instanceof NativePromptVisibilityRefusedError)) throw cause;
          // The temp was removed before the writer refused publication. Wait for
          // current visible evidence again; cancellation still owns the flow.
        }
      }
    };
    const writeStarterDefault = async (
      model: string,
      provider: Parameters<ProviderResolver['keyFor']>[0],
      assertAdmitting: () => void = assertHomeAdmitting,
      // The setup run's view of its own writes: a config the run created a moment before draws no rewrite notice (W7 item 5).
      runWrite: (prepared: PreparedConfigWrite) => PreparedConfigWrite = (prepared) => prepared,
      deployment?: ReseatTarget['deployment'],
    ): Promise<OnboardingDefaultResult> => {
      for (;;) {
        try {
          const saved = await publishPreference(
            runWrite(
              prepareGlobalPreferences(
                {
                  defaultModel: model,
                  defaultProvider: provider,
                  ...(deployment === undefined ? {} : { defaultDeployment: deployment }),
                },
                homeDir,
                deps.global.configPath === undefined ? undefined : globalConfigPath,
                configReadObserver,
                deps.global.cwd,
              ),
            ),
            assertAdmitting,
          );
          invocationDefault = undefined;
          return { kind: 'saved', durability: saved.durability };
        } catch (cause) {
          assertAdmitting();
          if (!(cause instanceof ConfigError) && !(cause instanceof ConfigWriteRefusedError))
            throw cause;
          const refused = cause instanceof ConfigWriteRefusedError;
          promptFlow.note(
            cause instanceof ConfigSymlinkError
              ? 'Config is a symbolic link. Edit it manually or replace it with a regular file.'
              : 'Provider source is ready, but the default could not be saved.',
          );
          const choice = await promptFlow.select({
            message: 'How would you like to continue?',
            options: [
              ...(refused ? [] : [{ value: 'retry', label: 'Retry saving' }]),
              { value: 'once', label: `Use ${model} for this invocation only` },
              { value: 'cancel', label: 'Cancel' },
            ],
          });
          if (choice === 'retry') continue;
          if (choice === 'once') {
            assertAdmitting();
            invocationDefault = {
              model,
              provider,
              ...(deployment === undefined ? {} : { deployment }),
            };
            return { kind: 'ephemeral' };
          }
          promptFlow.cancel();
          return { kind: 'cancelled' };
        }
      }
    };
    const modelCatalog = createModelCatalogPort({
      db: opened.db,
      providers,
      now,
      directory: globalConfigDir(homeDir),
      requiresVerifiedPricing: () => {
        try {
          return requiresVerifiedChatPricing(selectedChat());
        } catch (error) {
          if (!(error instanceof ConfigError)) throw error;
          return requiresVerifiedChatPricing(config.chat);
        }
      },
      uuid,
      ...(ownership === undefined ? {} : { workOwner: ownership.surface.work }),
    });
    const diagnostics = {
      db: opened.db,
      requiresVerifiedPrice: () => requiresVerifiedChatPricing(selectedChat()),
    };
    const providerSetup = createProviderSetupCoordinator({
      diagnostics,
      configReadObserver,
      cwd: deps.global.cwd,
      flow: promptFlow,
      resolver: providers,
      policy: keyPolicy,
      globalConfig,
      globalConfigPath,
      globalConfigIsDefault: deps.global.configPath === undefined,
      home: homeDir,
      assertAdmitting: assertHomeAdmitting,
      endpointContext: (id) => providerEndpointContext(providers, id),
      portable: createPortableProviderSetup({
        db: opened.db,
        home: homeDir,
        cwd: deps.global.cwd,
        now,
        env: deps.io.env,
        providers,
        requiresVerifiedPricing: () => requiresVerifiedChatPricing(selectedChat()),
        catalogMirror: () => startingModes.read(deps.global.cwd).globalConfig?.catalog?.mirror_url,
        ...(ownership === undefined ? {} : { egressWork: ownership.surface.work.work }),
        writeDefault: (model, provider, admit, deployment) =>
          writeStarterDefault(model, provider, admit, undefined, deployment),
        size: () => getSize(),
      }),
      publishPreference,
      // The Home draws the setup as its `/providers` popup (ADR-0148 §1, ADR-0146 §6) and remembers a skip of the automatic first run.
      popup: true,
      rememberSkip: true,
      sample: {
        cached: () => observations,
        plain: deps.global.display?.snapshot().plainGlyphs ?? !deps.global.color,
        chord: promptFlow.chord,
      },
      references: (provider) => {
        const prefs = startingModes.read(deps.global.cwd).globalConfig?.preferences;
        const next = nextChatSettings(selectedChat(), config.chat);
        const saved =
          prefs?.default_provider ??
          (prefs?.default_model ? inferProviderFromModel(prefs.default_model) : undefined);
        const current =
          next.defaultProvider ??
          (next.defaultModel
            ? inferProviderFromModel(next.defaultModel)
            : keySample.find((item) => item.usable)?.id);
        const match = (id: string | undefined) => {
          if (id === undefined) return 'unknown';
          if (id === provider) return 'this provider';
          return 'other provider';
        };
        const globalReference =
          prefs?.default_model === undefined && prefs?.default_provider === undefined
            ? 'unset'
            : match(saved);
        return 'Global default · ' + globalReference + ' / Next chat · ' + match(current);
      },
      archiveNativeConnection: providerStore.archive,
      nativeModels: { ...modelCatalog, saveDefault: writeStarterDefault },
      wizard: {
        store: providerStore,
        keychain,
        io: deps.io,
        ...(ownership === undefined ? {} : { workOwner: ownership.surface.work }),
        writeDefaultModel: writeStarterDefault,
      },
    });
    let providerRun: Promise<void> | undefined;
    /**
     * The one first-run offer that opens by itself, spent (ADR-0146 §6): it opened, or a provider run of any kind (the explicit list, a
     * `/providers`, a skip) has finished, so a terminal that grows later does not open it over a person who has already been there.
     */
    let automaticSetupStarted = false;
    const openProviders = (
      mode: 'automatic' | 'explicit',
      intro?: string,
      preferredProvider?: string,
      catalogUpdateRoute?: string,
    ): Promise<void> => {
      if (providerRun !== undefined) return providerRun;
      const operation = async (): Promise<void> => {
        try {
          const result = await providerSetup.run(
            mode,
            intro,
            preferredProvider,
            catalogUpdateRoute,
          );
          if (homeInputSealed || result.sampleOnly) return;
          const next = refreshProviderState();
          controller?.setProviderState(
            next.keyless,
            undefined,
            next.modelSetupRequired,
            next.connectionIssue,
          );
          // What the popup did not say itself (a skip, a setup that could not show its Done step) is ONE notification on the Home's channel,
          // never a Home notice or a transcript line (ADR-0148 §6).
          if (result.notice !== undefined) notifications.notify(result.notice, homeAnnouncements);
        } finally {
          automaticSetupStarted = true; // finished, however it ended: the offer that waited for room is not spent a second time (round 2, K4)
        }
      };
      const run = operation();
      providerRun = run;
      void run.then(
        () => {
          if (providerRun === run) providerRun = undefined;
        },
        () => {
          if (providerRun === run) providerRun = undefined;
        },
      );
      return run;
    };

    // The Home's `/doctor` probes (built here, over the store-aware resolver), for the Home's `/doctor` popup below. The zero-config
    // default agent has no `mcp_servers`, and the Home has no session, so the popup's deep tier shows no MCP rows here.
    const doctorProbes =
      deps.doctorProbes ??
      assembleDoctorProbes({
        display: deps.global.display,
        noticeSurface: noticeSurfaceOf('home'), // the Home is a TTY surface: `/import`, never a shell command
        confinement: homeConfinement,
        readConfig: () => {
          startingModes.read(deps.global.cwd);
        },
        instructions: {
          cwd: deps.global.cwd,
          home: homeDir,
          config: () => startingModes.read(deps.global.cwd).config.instructions,
          skillsEnabled: () => startingModes.read(deps.global.cwd).config.skills.enabled,
        },
        operatorHomeDir: homeDir,
        ...(ownership === undefined ? {} : { workOwner: ownership.surface.work }),
        cwd: deps.global.cwd,
        ...(deps.global.configPath === undefined ? {} : { configPath: deps.global.configPath }),
        resolver: providers,
      });
    // The Home's `/doctor` popup (ADR-0148 §8): the same probes, no MCP rows (the Home has no session), the Home's owner and clipboard.
    const homeDoctor: DoctorPort = {
      diagnostics,
      scope: doctorScope,
      surface: 'home',
      resultKey: 'home',
      probes: doctorProbes,
      ...(ownership === undefined ? {} : { workOwner: ownership.surface.work }),
      clipboard,
      cachedKeys: () => keySample,
      checkedKeys: (checked) => {
        if (homeInputSealed) return;
        providerState =
          checked === undefined
            ? { keyless: true, modelSetupRequired: false, connectionIssue: 'unchecked' }
            : sampleProviderState(checked);
        controller?.setProviderState(
          providerState.keyless,
          undefined,
          providerState.modelSetupRequired,
          providerState.connectionIssue,
        );
      },
      plainGlyphs: deps.global.display?.snapshot().plainGlyphs ?? !deps.global.color,
      // The doctor's remedy is a HAND-OFF (maintainer, 2026-11-25; MVP-11 unit 6): `Enter` on a failing key row closes the doctor and opens
      // `/providers` on the Home, through the Home's own opening gate (a refusal is one notification); `Esc` there returns to the Home. The
      // provider popup cannot be the doctor's child: the channel's flow is a sheet source that would close every open popup unanswered.
      openRemedy: (remedy, context) => {
        if (remedy.kind !== 'providers' || controller === undefined) return false;
        context.close();
        controller.openProviderSetup();
        return true;
      },
    };
    // The `✓`-marked current default is the EFFECTIVE default — `[chat].default_model` resolves project → workspace
    // → global `[preferences].default_model` (ADR-0063 §1). It is re-read FRESH from disk each call (not the loaded
    // `config` snapshot) so it reflects a same-session `/models` write AND a project/workspace override AND an edit
    // from another terminal; a config edited to malformed mid-session degrades to `undefined` rather than crashing
    // the picker. Cheap (a few small file reads) and only called on a picker open / accept, never per keystroke.
    // The EFFECTIVE `[chat]` block (project → workspace → global) — the shared read LOGIC (not a cached instance)
    // behind the model + effort readers, so a bare-Home picker open does up to two cheap reads (currentDefault +
    // currentEffort), never per-keystroke. A strict reload failure revokes startup auto and is shown by its owner.
    const effectiveLocalChat = (
      loaded: ReturnType<typeof loadChatConfig>,
      selection: InvocationModelDefault | undefined,
    ) => {
      if (selection !== undefined) {
        return {
          ...loaded.config.chat,
          defaultModel: selection.model,
          defaultProvider: selection.provider,
          defaultDeployment: selection.deployment,
          reasoningEffort: selection.reasoningEffort ?? loaded.config.chat.reasoningEffort,
          defaultModelSource: 'none' as const,
        };
      }
      return applyProjectModelDefault(applyInvocationDefault(loaded, invocationDefault), opened.db)
        .config.chat;
    };
    const readEffectiveChat = (): ReturnType<typeof loadChatConfig>['config']['chat'] =>
      effectiveLocalChat(startingModes.read(deps.global.cwd), nextModel);
    selectedChat = readEffectiveChat;
    // Setup on the bare Home has no session yet. Only use an explicit,
    // locally resolved selection. Never probe keys to guess a recipient.
    const networkReview =
      deps.networkReview ??
      (profiles
        ? {
            profiles,
            tty: profiles.tty ?? {},
            recipients: () => {
              if (!profiles.current()) return undefined;
              return homeWebRecipients(
                nextChatSettings(readEffectiveChat(), config.chat),
                homeDir,
                providers,
              );
            },
          }
        : undefined);
    const readEffectiveDefault = (): string | undefined => readEffectiveChat().defaultModel;
    const readEffectiveEffort = (): ReasoningEffort | undefined =>
      readEffectiveChat().reasoningEffort;
    // The `/models` catalog port (ADR-0064 §10) — the SHARED load/refresh + key-aware merge trio (the SAME one the
    // chat reseat picker uses, ADR-0059), over the ONE open db + the store-aware resolver. The Home layers its own
    // accept action on top: `currentDefault`/`currentEffort` (the ✓ markers) + `writeDefault` (the next-session
    // default model + its effort tier, ADR-0063 §1 · ADR-0066 §6).
    const models: HomeModelsPort = {
      ...modelCatalog,
      currentDefault: readEffectiveDefault,
      readDefaults: (cwd = deps.global.cwd) => {
        const loaded = startingModes.read(cwd);
        return modelScopeDefaults(
          applyInvocationDefault(loaded, invocationDefault),
          opened.db,
          nextModel === undefined ? undefined : effectiveLocalChat(loaded, nextModel),
        );
      },
      notesForNewChats: () => startingModes.read(deps.global.cwd).config.notes.indexTokens > 0,
      currentDefaultProvider: () => readEffectiveChat().defaultProvider,
      currentDefaultDeployment: () => readEffectiveChat().defaultDeployment,
      saveProjectDefault: (choice, expected, cwd = deps.global.cwd) => {
        assertHomeAdmitting();
        return saveProjectModelDefault(opened.db, cwd, homeDir, choice, expected);
      },
      useNext: (choice) => {
        assertHomeAdmitting();
        nextModel = {
          provider: choice.provider,
          model: choice.modelId,
          ...(choice.reasoningEffort === undefined
            ? {}
            : { reasoningEffort: choice.reasoningEffort }),
          ...(choice.deployment === undefined ? {} : { deployment: choice.deployment }),
        };
        return true;
      },
      currentEffort: readEffectiveEffort,
      // Write to the SAME file the picker re-reads + the started session resolves (honors `--config`), so a `/models`
      // write is never a silent no-op to a different file (2.5.G S7). The effort rides the SAME atomic write; an
      // absent `reasoningEffort` (a non-reasoning model) leaves any prior effort default unchanged.
      writeDefault: async (
        modelId,
        provider,
        reasoningEffort,
        chatDirectory,
        deployment,
        assertCurrent,
      ) => {
        ownership?.surface.work.assertAdmitting();
        try {
          const prepared = prepareGlobalPreferences(
            {
              defaultModel: modelId,
              defaultProvider: provider,
              ...(deployment === undefined ? {} : { defaultDeployment: deployment }),
              ...(reasoningEffort === undefined ? {} : { reasoningEffort }),
            },
            homeDir,
            deps.global.configPath === undefined ? undefined : globalConfigPath,
            configReadObserver,
            chatDirectory === undefined || chatDirectory === deps.global.cwd
              ? deps.global.cwd
              : [deps.global.cwd, chatDirectory],
            assertCurrent,
          );
          // A plain Home picker write needs the same real disclosure evidence as setup, without adding another confirmation or terminal
          // owner: a rewrite is published behind the card the stand-alone chat's writer uses (`withDefaultModelCard`), a new file with none.
          const assertPublishing = (signal?: AbortSignal): void => {
            ownership?.surface.work.assertAdmitting();
            if (homeInputSealed) throw new CliError('invalid_invocation', 'Home is closing.');
            signal?.throwIfAborted();
          };
          const saved = prepared.rewriteNeeded
            ? await withDefaultModelCard(promptFlow, (signal) =>
                publishPreference(prepared, () => {
                  assertPublishing(signal);
                }),
              )
            : await publishPreference(prepared, () => {
                assertPublishing();
              });
          invocationDefault = undefined;
          return saved;
        } catch (cause) {
          if (!(cause instanceof ModelChoiceChangedError) && !isDefaultModelCancelled(cause))
            ownership?.surface.work.failure(cause);
          throw cause;
        }
      },
    };

    // What the landing's status line says about the NEXT chat (ADR-0146 §2), from the SAME sources a new chat starts from: the effective `[chat]`
    // block read fresh (`readEffectiveChat`'s own read, with the model this invocation chose), the startup snapshot as the fallback, the starting
    // mode `startChat` resolves, and the Home's cached key sample (never the keychain: the controller reads this at its refresh events and never
    // on a draw). A strict reload that fails throws, and the controller then drops the facts (the line is blank until a read succeeds): that
    // reload has revoked the starting mode's authority, and a line that kept `auto mode` would say what the next chat will not do.
    const statusLabel = statusDirectory(deps.global.cwd, homeDir);
    const statusFacts: HomeStatusReader = {
      read: () => {
        const start = startingModes.resolve(deps.global.cwd);
        const effective = effectiveLocalChat(start.loaded, nextModel);
        const settings = nextChatSettings(effective, config.chat);
        return nextChatFacts({
          settings,
          effortTiers:
            settings.defaultDeployment && settings.reasoningEffort
              ? providers.inspectModelEffort?.(settings.defaultDeployment)
              : undefined,
          mode: start.startingMode.mode,
          hasKey: (id) => keySample.some((entry) => entry.id === id && entry.usable),
          directory: statusLabel,
        });
      },
    };

    const closeFailedUnownedBuild = async (built: BuiltChatSession): Promise<void> => {
      try {
        built.session.cancel();
      } catch {
        warnTeardown(deps.io, 'chat host');
      }
      try {
        await built.whenHostSafeToClose();
      } catch {
        // A secondary close failure cannot hide the construction fault.
        warnTeardown(deps.io, 'chat host');
      } finally {
        await built.closeMcp?.().catch(() => warnTeardown(deps.io, 'MCP'));
        await built.closeOutputStore?.().catch(() => warnTeardown(deps.io, 'output store'));
      }
    };

    // The SHARED HomeChatSession wiring over a built (FRESH or RESUMED) session + its view store — the persister,
    // the shared line handler (owns the ADR-0057 mode floor), the stream subscription + frame, the mention/shell
    // ports, and the bounded teardown. Used by startChat (fresh) and reseatChat (the ADR-0059 model switch), so the
    // in-Home chat wiring has ONE home. `open` opens a FRESH session (`session.start()`); a RESUMED session already
    // landed at idle, so it stays `false` and seeds the persister past its last durable sequence.
    const superseded = () =>
      new CliError('invalid_invocation', 'A newer chat selection superseded this one.');
    // A build's transcript carries the restart notice only once that view is
    // activated. Until then a discarded candidate owes it to the surviving UI.
    const unpublishedRestarts = new WeakMap<HomeChatSession, () => boolean>();
    const announceRestart = (current?: () => boolean): void => {
      if (rendererActive && !homeInputSealed && current?.())
        notifications.notify(IGNORED_DOMAINS, restartAnnouncements);
    };
    type ChatRuntime = typeof import('./chat-runtime.js');
    const wireHomeChatSession = async (
      { buildChatSession, createChatLineHandler }: ChatRuntime,
      built: BuiltChatSession,
      store: ChatStoreController,
      opts: {
        readonly open: boolean;
        readonly driverChat: ResolvedChatConfig;
        readonly driverLimits: ReturnType<typeof delegationLimits>;
        readonly current: () => boolean;
        readonly usedNext?: InvocationModelDefault | undefined;
        readonly initialSequenceNumber?: number;
        readonly writerResume?: SessionWriterResume;
        readonly retainWriterForReseat?: () => () => void;
        /** The port whose delegates the build already captured (a restore); absent ⇒ this call creates and binds one. */
        readonly delegationPort?: DelegationPort;
      },
    ): Promise<HomeChatSession> => {
      let frame: ReturnType<typeof setInterval> | undefined;
      let unsubscribe: (() => void) | undefined;
      let persister: SessionPersister | undefined;
      let view: ReturnType<SessionHomeLifetime['view']> | undefined;
      try {
        built.workOwner?.assertAdmitting();
        ownership?.surface.work.assertAdmitting();
        if (!opts.current()) throw superseded();
        const delegationPort = opts.delegationPort ?? createDelegationPort();
        // Surface any config-level MCP tools the build skipped through the chat's ⚠ warnings channel (NOT stderr,
        // which would corrupt the live TUI) — parity with `relavium chat`'s surfaceMcpSkipped. It holds for the whole session (the tool stays
        // skipped), so it is not consumed by the first message the way a turn's warning is.
        for (const tool of built.mcpSkipped) {
          store.note(
            `MCP tool '${tool.name}' (server '${tool.server}') skipped — ${tool.reason}`,
            'session',
          );
        }
        // The chat's `/doctor` probes reflect THIS session's MCP status (derived from `built`, not the Home defaults).
        const chatDoctorProbes =
          deps.doctorProbes ??
          assembleDoctorProbes({
            display: deps.global.display,
            noticeSurface: noticeSurfaceOf('home-chat'), // the Home-hosted chat is read in the TUI
            readConfig: () => {
              startingModes.read(built.context.workingDir);
            },
            instructions: {
              cwd: built.context.workingDir,
              home: homeDir,
              config: () => config.instructions,
              session: built.instructions,
            },
            operatorHomeDir: homeDir,
            ...(built.workOwner === undefined ? {} : { workOwner: built.workOwner }),
            cwd: deps.global.cwd,
            ...(deps.global.configPath === undefined ? {} : { configPath: deps.global.configPath }),
            resolver: providers,
            agentMcpServers: built.agent.mcp_servers ?? [],
            wiredTools: () => built.wiredTools,
            mcpSkipped: built.mcpSkipped,
            mcpAttachmentObservations: built.mcpAttachmentObservations,
            confinement: built.confinement,
            modelDeployment: built.context.modelDeployment,
            boundToolSupport: built.boundToolSupport,
            connectionNeedsReapply: built.connectionNotice !== undefined,
            reviewer: () => reviewerFactsOf(built, store.reviewerState),
          });
        // Acquire-then-guard: once the subscription + frame interval exist, a throw in the remaining wiring must
        // reclaim them — and any spawned MCP child — rather than leak the timer/subscription (chatCommand's guard).
        const sendGuard = (release?: {
          provider: string;
          model: string;
          resolver: ProviderResolver;
        }): string | undefined => {
          built.workOwner?.assertAdmitting();
          ownership?.surface.work.assertAdmitting();
          if (built.connectionNotice !== undefined) return built.connectionNotice;
          if (
            release &&
            providers === release.resolver &&
            built.hasTurnCredential &&
            releaseCoversTurnProbe(
              providers,
              built.hasTurnCredential,
              release.provider,
              release.model,
            )
          )
            return undefined;
          if (built.hasTurnCredential !== undefined)
            return built.hasTurnCredential() ? undefined : NO_USABLE_KEY_NOTICE;
          return providerModelAvailable(
            bindSessionModelDeployment(providers, built.context.modelDeployment),
            built.agent.provider,
            built.agent.model,
          )
            ? undefined
            : NO_USABLE_KEY_NOTICE;
        };
        const initialKeyRefusal = sendGuard();
        if (!opts.open && initialKeyRefusal !== undefined) store.notice(initialKeyRefusal);
        view = built.workOwner === undefined ? undefined : ownership?.view(built.workOwner);
        view?.acquire(() => () => closeQuietly(deps.io, 'tool previews', store.sealToolPreviews));
        const writer = sessionWriterFor(opened, built.sessionId, opts.writerResume);
        const retainForReseat = opts.retainWriterForReseat;
        const claim =
          retainForReseat ??
          (writer.claimSessionWriter === undefined
            ? undefined
            : writerClaims.retain(built.sessionId, writer.claimSessionWriter));
        let terminal: AgentSessionRecord | undefined;
        persister = createSessionPersister(
          {
            onTerminalWrite: (record) => {
              terminal = record;
            },
            onUsageSnapshot: store.stageUsage,
            usageStore: createSessionUsageStore(opened.db),
            mode: opts.open ? 'fresh' : 'adopt',
            titleGeneration: opts.open
              ? freshTitleGeneration(opened.db, globalConfigPath, built.titleRecipient)
              : undefined,
            ...writer,
            ...(claim === undefined ? {} : { claimSessionWriter: claim }),
            attachUsageWriter: built.attachUsageWriter,
            governor: built.governor,
            attachDurabilityProbe: built.attachDurabilityProbe,
            attachEffectTurnAllocator: built.attachEffectTurnAllocator,
            store: opened.store,
            handle: built.handle,
            sessionId: built.sessionId,
            agent: built.agent,
            context: built.context,
            now,
            uuid,
            // ADR-0059 per-message/session model attribution — resolve a model string → its `model_catalog.id` over
            // the SAME db (the Home's catalog is the one the picker refreshes), degrading to NULL when uncataloged.
            resolveModelCatalogId: makeCatalogIdResolver(opened.db, { uuid, now }, built.agent),
            // A RESUMED session continues the durable transcript past its last sequence number; a fresh one starts at 0.
            ...(opts.initialSequenceNumber === undefined
              ? {}
              : { initialSequenceNumber: opts.initialSequenceNumber }),
          },
          built.hostOwner,
        );
        // The durable effect journal (ADR-0080), wired where `history.db` is open. Without it every
        // effectful tool on the bare-`relavium` Home — `!ls`, an appending `write_file`, a non-GET
        // `http_request`, every MCP tool — is refused, which is exactly what a review found here.
        built.attachEffectJournal((correlation) =>
          createEffectJournalPort(createEffectJournalStore(opened.db, { uuid, now }), correlation, {
            providerAttempt: 1,
            toolCallId: 'home',
          }),
        );
        // createChatLineHandler owns the mode control (ADR-0057/0116): it applies the resolved starting mode → the
        // fail-closed approval regime — BEFORE the session opens, so the full-capability host is never live without it.
        const handler = createChatLineHandler(
          {
            built,
            opened,
            store,
            persister,
            doctorProbes: chatDoctorProbes,
            modelCatalog: { ...modelCatalog, boundModel: built.agent.model },
            driverLimits: opts.driverLimits,
            startingModes,
            sendGuard,
            authoringServices: { providers, mcpSecretResolver },
            delegation: {
              port: delegationPort,
              buildSession: createDelegationSessionFactory({
                parentUsage: built.delegatedUsage,
                buildSession: deps.buildSession ?? buildChatSession,
                cwd: built.context.workingDir,
                projectConfigDir: currentProjectConfigDir(),
                homeDir,
                providers,
                chat: {
                  ...config.chat,
                  ...chatDriverPreferenceFields(opts.driverChat, config.chat),
                  fsScope: built.context.fsScopeTier,
                },
                now,
                uuid,
                ...(built.fsPolicy === undefined ? {} : { fsPolicy: built.fsPolicy }),
                ...(nativeProcesses === undefined ? {} : { nativeProcesses }),
                ...(built.workOwner === undefined ? {} : { workOwner: built.workOwner }),
              }),
              projectConfigDir: currentProjectConfigDir(),
              homeDir,
              providers,
              ...delegationLimits(opts.driverChat),
            },
          },
          {
            ...deps,
            inlineTitleNotices: !altScreenActive,
            privateExits,
            hostedBusy: () => {
              const snapshot = hostedRuns.snapshot();
              return snapshot.launching || !!snapshot.active;
            },
            surface: 'home-chat', // `/help` and the unknown-slash hint list this chat's own commands, as its palette does
            hatchPorts,
            // The `/mode` popup's `[s]` (ADR-0148 §3, §6; MVP-11 unit 8, OD-25): the startup-default writer's own flow on the Home's native
            // prompt, framed as the popup's confirmation (`Mode · Confirm · Done`), while this conversation is the one in front; what it came
            // to is returned for the popup to say or draw, and a fault after it is this chat's work owner's. Loaded when first asked for.
            autoRisks: autoRisksMemberOf(
              startingModes,
              () => built.context.workingDir,
              () =>
                flowText(
                  displayPath(
                    startingModes.configPath,
                    displayRoots(built.context.workingDir, homeDir),
                  ),
                ),
            ),
            saveStartupDefault: async (mode, inChat, acceptRisks) => {
              const { saveChatStartupDefault } = await import('../popups/mode-startup.js');
              return saveChatStartupDefault(
                {
                  runtime: startingModes,
                  cwd: built.context.workingDir,
                  interactive: true,
                  flow: promptFlow,
                  ...(acceptRisks === true ? { acceptRisks } : {}),
                  target: flowText(
                    displayPath(
                      startingModes.configPath,
                      displayRoots(built.context.workingDir, homeDir),
                    ),
                  ),
                  failure: (cause) => built.workOwner?.failure(cause),
                  assertAdmitting: () => {
                    assertHomeAdmitting();
                    built.workOwner?.assertAdmitting();
                    if (controller?.getSnapshot().session?.sessionId !== built.sessionId)
                      throw new CliError(
                        'invalid_invocation',
                        'This conversation is no longer active.',
                      );
                  },
                  publish: publishPreference,
                },
                mode,
                inChat,
              );
            },
            notesFlow: nativePrompt.flow,
            launchAuthored,
            launchWorkflow: async (request) => {
              if (launchWorkflowImpl === undefined)
                throw new CliError('invalid_invocation', 'Workflow launch is unavailable.');
              return launchWorkflowImpl(request);
            },
            onInterruptedNotesExport: recordEffectAttention,
            readStartupDefault: () => readStartupDefault(startingModes, built.context.workingDir),
          },
        );
        const {
          processLine,
          cancelOnce,
          shouldStop,
          stopReason,
          onAbort,
          onModeChange,
          onSetEffort,
          reports,
          settings,
          setAnnouncer,
          resumeAfterFailedClear,
          delegationHost,
          closeDelegations,
          releaseActivityHistory,
        } = handler;
        // The session's announcements (its typed settings, its mode control and its settings popups) are the Home's own notifications
        // (ADR-0148 §2, §6): raised with no popup as their source, so a setting's word outlives the popup that applied it, and never written
        // into the transcript or the Home's notice. Unbound when this chat is torn down.
        const bindAnnouncer = (): void =>
          setAnnouncer((text, topic) => {
            notifications.notify(text, undefined, topic);
          });
        // Subscribe the view store BEFORE opening the session so the synchronous session:started is observed.
        const subscribeView = (): (() => void) =>
          built.handle.subscribe(
            ownSessionSubscriber(built.hostOwner?.work, (event) => store.apply(event)),
          );
        const startFrame = (): (() => void) => {
          frame = setInterval(
            () => store.tick(altScreenActive && !deps.global.display?.snapshot().reduceMotion),
            FRAME_MS,
          );
          frame.unref();
          return () => clearInterval(frame);
        };
        if (view === undefined) {
          unsubscribe = subscribeView();
          startFrame();
        } else {
          view.acquire(subscribeView);
          view.acquire(startFrame);
        }
        const persistence = persister;
        const startPersistence = (): void => {
          built.workOwner?.assertAdmitting();
          ownership?.surface.work.assertAdmitting();
          if (!opts.current()) throw superseded();
          persistence.start();
          bindAnnouncer();
        };
        if (retainForReseat === undefined) startPersistence();
        // For a reseat, the prior host still holds the same claim.
        const homeActivityHistory = handler.activityHistory;
        // Open a FRESH session; a RESUMED session already landed at idle inside AgentSession.resume — start() would
        // throw and re-emitting session:started would double a terminal-less lifecycle event.
        if (opts.open) built.session.start();
        else if (
          built.notes === undefined &&
          (built.instructions === undefined || built.instructions.option.mode === 'off')
        )
          void built.announceContextLoaded?.();
        // The `@`-mention completion reader (2.5.D, ADR-0061): a READ-ONLY fs jail at the session's fs-scope tier, from the one factory the
        // Home's own prompts use too (`mention-reader.ts`).
        const mentionReader = scopedMentionReader({
          operatorHomeDir: homeDir,
          fsScopeTier: built.context.fsScopeTier,
          workspaceDir: built.context.workingDir,
          fsPolicy: built.fsPolicy,
        });
        // The `!`-shell runner (2.5.D step 5, ADR-0061) — a thin wrapper over the session's `runUserCommand`.
        const runShellCommand = (
          command: string,
          args: readonly string[],
        ): ReturnType<typeof built.session.runUserCommand> => {
          if (built.undo?.busy === true)
            return Promise.resolve({
              kind: 'failed',
              message: 'Undo is still applying file changes.',
            });
          return built.workOwner === undefined
            ? built.session.runUserCommand(command, args)
            : built.workOwner.enter(() => built.session.runUserCommand(command, args));
        };
        const ownedTeardown =
          built.hostOwner === undefined
            ? undefined
            : (): Promise<void> => {
                view?.release();
                return built.hostOwner?.work.close() ?? Promise.resolve();
              };
        const finishTeardown = async (): Promise<void> => {
          setAnnouncer(undefined);
          await closeDelegations();
          if (ownedTeardown !== undefined) return ownedTeardown();
          cancelOnce(); // the session's sole terminal — persister marks the row 'ended'
          closeQuietly(deps.io, 'tool previews', store.sealToolPreviews);
          clearInterval(frame);
          unsubscribe?.();
          try {
            await built.whenHostSafeToClose();
          } finally {
            try {
              closeQuietly(deps.io, 'persister', () => persister?.close());
            } finally {
              await built.closeMcp?.().catch(() => warnTeardown(deps.io, 'MCP'));
              await built.closeOutputStore?.().catch(() => warnTeardown(deps.io, 'output store')); // best-effort; never orphan a spawned stdio child
            }
          }
        };
        let teardownWork: Promise<void> | undefined;
        const teardown = (): Promise<void> => {
          if (teardownWork !== undefined) return teardownWork;
          const restart = unpublishedRestarts.get(chat);
          unpublishedRestarts.delete(chat);
          const id = built.sessionId;
          retiringChats.set(id, (retiringChats.get(id) ?? 0) + 1);
          teardownWork = Promise.resolve()
            .then(finishTeardown)
            .finally(releaseActivityHistory)
            .then(() => {
              const count = retiringChats.get(id) ?? 1;
              if (count === 1) retiringChats.delete(id);
              else retiringChats.set(id, count - 1);
              writerClaims.prune();
            });
          announceRestart(restart);
          return teardownWork;
        };
        const chat: HomeChatSession = {
          toolChoice: built.toolChoice,
          buildCurrent: opts.current,
          clear: (signal) => startChat(built, undefined, signal),
          resumeAfterFailedClear,
          store,
          processLine: async (...args) => {
            try {
              await processLine(...args);
            } finally {
              if (persister?.durabilityFailure !== undefined) {
                if (lastSavedSessionId === built.sessionId) lastSavedSessionId = undefined;
              } else if (persister?.hasSavedTurns === true) lastSavedSessionId = built.sessionId;
            }
          },
          shouldStop,
          stopReason,
          sessionId: built.sessionId,
          ...(built.requestContextState === undefined
            ? {}
            : { requestContextState: built.requestContextState }),
          ...(built.undo === undefined ? {} : { undo: built.undo }),
          ...(built.projectConfinementObservation === undefined
            ? {}
            : { projectConfinementObservation: built.projectConfinementObservation }),
          provider: built.agent.provider,
          ...(built.context.modelDeployment === undefined
            ? {}
            : { modelDeployment: built.context.modelDeployment }),
          toolFreeReseat: built.context.builtInChat !== true && built.wiredTools?.length === 0,
          boundToolSupport: built.boundToolSupport,
          connectionNeedsReapply: built.connectionNotice !== undefined,
          teardown,
          ...(retainForReseat === undefined
            ? {}
            : {
                startReseated: async (drain) => {
                  const release = retainForReseat();
                  try {
                    if (!(await drain())) return false;
                    startPersistence();
                    return true;
                  } finally {
                    release();
                  }
                },
              }),
          onActivated: (isActive: () => boolean) => {
            unpublishedRestarts.delete(chat);
            if (isActive() && opts.usedNext !== undefined && nextModel === opts.usedNext)
              nextModel = undefined;
            if (
              isActive() &&
              persister?.hasSavedTurns === true &&
              persister.durabilityFailure === undefined
            )
              lastSavedSessionId = built.sessionId;
            const activate = async () => {
              if (!opts.open)
                await reconcileResumedSessionEffects({
                  io: deps.io,
                  ...(built.workOwner === undefined ? {} : { owner: built.workOwner }),
                  db: opened.db,
                  sessionId: built.sessionId,
                  sanitize: sanitizeInline,
                  deliverNotice: (text) => store.notice(text),
                  isActive: () => rendererActive && isActive(),
                  flushNotice: async (publish) => {
                    if (flushVisible === undefined) throw new Error('Home renderer is not ready.');
                    await flushVisible(publish);
                  },
                });
              if (built.startingMode !== undefined && flushVisible !== undefined)
                await activateStartingModeHint({
                  runtime: startingModes,
                  cwd: built.context.workingDir,
                  selection: built.startingMode,
                  currentMode: () => store.getSnapshot().mode,
                  notice: (text) => store.notice(text),
                  flushNotice: flushVisible,
                  isActive: () => rendererActive && isActive(),
                  assertAdmitting: () => {
                    assertHomeAdmitting();
                    built.workOwner?.assertAdmitting();
                  },
                });
              if (
                isActive() &&
                (built.notes !== undefined ||
                  (built.instructions !== undefined && built.instructions.option.mode !== 'off'))
              ) {
                await flushVisible?.();
                if (isActive()) void built.announceContextLoaded?.();
              }
            };
            return built.workOwner === undefined
              ? activate()
              : built.workOwner.enter(async () => {
                  await activate();
                });
          },
          onAbort,
          onModeChange,
          // ADR-0066 §5: the in-Home `/models` effort sub-step + `/effort` push the SESSION override (no reseat).
          onSetEffort,
          // Phase 2.6.N: the agents dock and its stop action read this chat's own host. Absent when this surface
          // did not wire delegation, and the dock then draws nothing.
          ...(delegationHost === undefined ? {} : { delegationHost }),
          // ADR-0148 §10: `/agent`, `/cost`, `/workflows` and `/help` open report popups over THIS session (a reseat or a `/clear` wires a
          // new chat, so a new port): its bound agent, its cost, its project's catalog and the keys of a chat.
          ...(reports === undefined
            ? {}
            : {
                reports: {
                  ...reports,
                  surface: 'home-chat' as const,
                  activity: createHostedActivityPort({
                    offline: built.confinement?.offline?.activity,
                    host: hostedRuns,
                    db: opened.db,
                    flow: nativePrompt.flow,
                    assertAdmitting: assertHomeAdmitting,
                    notice: (message) => notifications.notify(message, homeAnnouncements),
                    ...(homeActivityHistory === undefined
                      ? {}
                      : {
                          delegations: homeActivityHistory.delegations,
                          ...(homeActivityHistory.inline === undefined
                            ? {}
                            : { inline: homeActivityHistory.inline }),
                          history: homeActivityHistory.history,
                        }),
                  }),
                  ...(built.workOwner === undefined ? {} : { workOwner: built.workOwner }),
                  // `[c] copy` rides the Home's one clipboard closure, as `/copy` and the doctor's `[c]` do.
                  clipboard,
                  plainGlyphs: deps.global.display?.snapshot().plainGlyphs ?? !deps.global.color,
                },
              }),
          // ADR-0148 §3, §6: the settings popups (`/mode`, `/effort`, `/models`, `/permissions`: ADR-0137 §2 as a popup, over this session's
          // own approvals) open over THIS session, applying through its own setters and announcing on the Home's
          // channel.
          ...(settings === undefined
            ? {}
            : {
                settings: {
                  ...settings,
                  surface: 'home-chat' as const,
                  ...(built.workOwner === undefined ? {} : { workOwner: built.workOwner }),
                },
              }),
          // ADR-0148 §8: `/doctor` opens the popup over this chat, with THIS session's read-only MCP report and owner.
          doctor: {
            diagnostics,
            scope: doctorScope,
            surface: 'home-chat',
            resultKey: built.sessionId,
            probes: chatDoctorProbes,
            ...(built.workOwner === undefined ? {} : { workOwner: built.workOwner }),
            clipboard,
            cachedKeys: () => keySample,
            plainGlyphs: deps.global.display?.snapshot().plainGlyphs ?? !deps.global.color,
          },
          ...(mentionReader === undefined ? {} : { mentionReader }),
          runShellCommand,
        };
        if (built.preferenceDirectory) chatPreferences.set(chat, built.preferenceDirectory);
        if (claim !== undefined)
          chatWriterClaims.set(chat, { retain: claim, terminal: () => terminal });
        return chat;
      } catch (err) {
        closeQuietly(deps.io, 'tool previews', store.sealToolPreviews);
        if (built.workOwner !== undefined) {
          built.workOwner.failure(err);
          view?.release();
          throw err;
        }
        clearInterval(frame); // reclaim whatever the wiring managed to acquire before the throw
        unsubscribe?.();
        await closeFailedUnownedBuild(built);
        closeQuietly(deps.io, 'persister', () => persister?.close());
        throw err;
      }
    };

    // The project's `.relavium/` directory, found afresh on every call (a `/init` in this Home is seen at once): the catalog of `/run`, the
    // agents of `/agents` and the read an agent's `c` makes of its file, all go through this.
    const currentProjectConfigDir = (): string | undefined => {
      try {
        return findProjectConfigDir(deps.global.cwd, homeDir);
      } catch {
        return undefined; // a home that cannot be resolved safely: there is no project to offer
      }
    };
    // Build + wire + START a fresh chat session (the controller sends the first message on transition).
    const constructChat = (
      factory: (host?: SessionHostOwner) => Promise<HomeChatSession>,
    ): Promise<HomeChatSession> =>
      ownership === undefined ? factory() : ownership.hosts.construct(factory);
    const startChat = (
      bound?: Pick<
        BuiltChatSession,
        'agent' | 'context' | 'fsPolicy' | 'undo' | 'modelOrigin' | 'preferenceDirectory'
      >,
      agentRequest?: HomeAgentRequest,
      clearSignal?: AbortSignal,
    ): Promise<HomeChatSession> =>
      constructPendingChat(clearSignal, async (host, refresh, check) => {
        const cwd = bound?.preferenceDirectory?.() ?? bound?.context.workingDir ?? deps.global.cwd;
        const start = refresh(cwd);
        const runtime = await import('./chat-runtime.js');
        check(start);
        const { buildChatSession, budgetWarningText, deferChatKeyProbe } = runtime;
        // An agent of the project (`c` on its detail, ADR-0140 §3): its file is read ONCE, through the catalog's hardened single-file read, and
        // before anything is built; the definition that read produced is what is bound, and the file is never read again. A file that
        // vanished, is refused by that read (a link out of the project, a FIFO), no longer parses, or is no longer the definition the
        // detail was drawn from stops here with a fixed reason. The Home adds no authority: the session is bound to that definition's own
        // grant, the MCP consent gate below is the one every path uses (its card names the file), and every tool call still asks (ADR-0057).
        const resolvedAgent =
          agentRequest === undefined
            ? undefined
            : resolveHomeChatAgent(agentRequest, {
                cwd,
                projectConfigDir: currentProjectConfigDir(),
                homeDir,
                hasKey: (id, model) =>
                  deferChatKeyProbe(id, model, providers) ||
                  providerModelAvailable(providers, id, model),
              });
        // `altScreenActive` is assigned when the render mode resolves, BEFORE the first submit that calls this. The
        // full-screen viewport can hold a whole answer; the inline `<Static>` path keeps its trailing tail (ADR-0068
        // Decision (c)). Read lazily, like the hatch ports, so the mode is the LIVE one.
        const store = createChatStore(
          deps.global.color,
          undefined,
          transcriptBoundFor(altScreenActive),
          { history: chordHistory },
        );
        // TRIPWIRE (2.6.C): the store's transcript bound and the renderer both derive from `altScreenActive`, so they
        // agree BY CONSTRUCTION here — this pins that, loudly, if a future edit ever gives them separate sources.
        assertRenderStoreAgree(altScreenActive, store.getSnapshot().state.transcriptBound);
        // The ADR-0065 §2 user-pricing overlay (2.5.G S10), read FRESH per chat from the SAME `history.db` (empty map
        // on a read fault). The USER outranks the catalog (ADR-0071 §1).
        const resolvePrice = readUserPricingOverlay(opened.db);
        // Re-read the EFFECTIVE `[chat]` FRESH per chat (not the load-once `config` snapshot) so a same-session
        // `/models` write — the model (2.5.G S7) + its effort (ADR-0066 §6) — lights up the next chat. Read it ONCE:
        // the model and the provider persisted WITH it (ADR-0059) must come from the SAME snapshot, or a fresh model
        // paired with a stale startup provider dials the wrong adapter → 404 (review M5). So couple them — when the
        // fresh read supplies a model, take ITS provider (undefined ⇒ infer from the model id, NEVER back-filled from
        // startup); only with no fresh model (a genuinely unset default) fall back
        // to the startup PAIR. The other `[chat]` settings keep the startup snapshot.
        // The same rule the Home's status line reads (`nextChatSettings`), so the line says what this chat is built from.
        const usedNext = bound === undefined && agentRequest === undefined ? nextModel : undefined;
        const effectiveChat = effectiveLocalChat(start.loaded, usedNext);
        const nextChat = nextChatSettings(effectiveChat, config.chat);
        const { defaultModel, defaultProvider, defaultModelSource } = nextChat;
        // The Home is always a terminal with a person at it: it can always ask (ADR-0132).
        const askPort = createAskUserPort();
        askPort.bind(store);
        const delegationPort = createDelegationPort();
        // A `/clear` rebinds the agent the session already holds; `c` binds the definition the one read above produced. Neither reads a file, and
        // the file's path rides with the second so the consent prompt names it (ADR-0084 §7).
        const boundAgent = boundAgentOptions(bound, resolvedAgent);
        const build = (workOwner?: SessionWorkOwner) =>
          (deps.buildSession ?? buildChatSession)({
            requestContext: 'chat',
            ...(clearSignal === undefined ? {} : { mcpConnectSignal: clearSignal }),
            notesConfig: start.loaded.config.notes,
            undoConfig: start.loaded.config.undo,
            deferInstructionsUntilPaint: true,
            instructions: instructionsOptionFor(
              start.loaded.config.instructions,
              {},
              askPort.instructions,
              start.loaded.config.skills,
            ),
            onRequestContextFault: (notice) => {
              store.notice(notice);
            },
            onRequestContextSent: (notice, summary) => {
              store.notice(notice, undefined, summary);
            },
            ...(profiles ? { networkProfiles: profiles } : {}),
            startingMode: start.startingMode,
            ...askUserOption(askPort, true),
            delegation: delegationPort.delegates,
            operatorHomeDir: homeDir,
            operatorConfigPath:
              deps.global.configPath === undefined ? undefined : start.loaded.globalConfigPath,
            ...(deps.outputStoreFactory === undefined
              ? {}
              : { outputStoreFactory: deps.outputStoreFactory }),
            ...(workOwner === undefined ? {} : { workOwner }),
            ...(nativeProcesses === undefined ? {} : { nativeProcesses }),
            // Consent before any stdio MCP spawn (ADR-0084 §1) — the Home opens an agent like every other path.
            consentGate:
              workOwner === undefined
                ? createConsentGate({
                    io: deps.io,
                    global: deps.global,
                    homeDir,
                    prompt: createConsentPrompter(),
                  })
                : createOwnedSessionConsentGate(
                    { io: deps.io, global: deps.global, homeDir },
                    workOwner,
                  ),
            fsPolicy: bound?.fsPolicy ?? fsPolicy,
            chat: {
              ...config.chat,
              ...chatDriverPreferenceFields(start.loaded.config.chat),
              defaultMode: start.loaded.config.chat.defaultMode,
              defaultModeSource: start.loaded.config.chat.defaultModeSource,
              promptCache: start.loaded.config.chat.promptCache,
              ...(bound === undefined ? {} : { fsScope: bound.context.fsScopeTier }),
              defaultModel,
              defaultProvider,
              defaultDeployment: nextChat.defaultDeployment,
              defaultModelSource,
              reviewer: effectiveChat.reviewer,
              reasoningEffort: nextChat.reasoningEffort,
            },
            ...(config.maxTokensEstimate === undefined
              ? {}
              : { maxTokensEstimate: config.maxTokensEstimate }),
            ...boundAgent,
            ...(bound?.context.modelDeployment === undefined
              ? {}
              : { modelDeployment: bound.context.modelDeployment }),
            agentRef: undefined,
            cwd,
            projectConfigDir,
            now,
            uuid,
            providers,
            mcpSecretResolver,
            mcpRegistrations: start.loaded.config.mcpServers,
            ...(resolvePrice.size === 0 ? {} : { resolvePrice }),
            // Into the chat's TRANSCRIPT, never raw stderr. `relavium chat` routes this through `emitLiveNotice` for
            // exactly this reason (Step-4b-3 Sonnet fix): a raw write lands on the alt buffer, where ink's next frame
            // overwrites it — the user is warned about their spend on a line that survives a single frame.
            onBudgetWarning: (warning) => store.notice(budgetWarningText(warning)),
            onCompactionStart: async ({ windowUnknown, signal }) => {
              if (!windowUnknown || signal.aborted) return;
              if (!rendererActive || flushVisible === undefined)
                throw new Error('Home renderer is not ready.');
              await flushVisible(() => {
                if (signal.aborted) return;
                const visibleStore = store;
                if (!rendererActive || visibleStore === undefined)
                  throw new Error('Home renderer is not ready.');
                visibleStore.notice(COMPACTION_UNKNOWN_WINDOW_NOTICE);
              });
              if (!signal.aborted && !rendererActive)
                throw new Error('Home renderer is not ready.');
            },
            // Same channel, same reason (ADR-0071 §6): a tier the bound model will not take is withheld at send, and
            // saying so on raw stderr would land on the alt buffer for one frame. `onceEffortNotice` keeps a standing
            // condition — a stale `off` on a model that cannot disable thinking — from repeating every single turn.
            onEffortWithheld: onceEffortNotice((note) => store.notice(note)),
            noticeSurface: noticeSurfaceOf('home-chat'), // the Home's chat has /models and /pricing: its remedies name them, never a shell command
            onEffectAttention: noteEffectAttention,
            onListenerError: (note) => store.notice(note),
            onUnpriced: (note) => store.notice(note),
          });
        const built = host === undefined ? await build() : await host.build(build);
        host?.work.assertAdmitting();
        ownership?.surface.work.assertAdmitting();
        if ((bound?.undo?.describe().files ?? 0) > 0)
          store.notice('Resume the previous chat and open /undo to see its covered changes.');
        return wireHomeChatSession(runtime, built, store, {
          driverChat: start.loaded.config.chat,
          driverLimits: delegationLimits(start.loaded.config.chat, start.loaded),
          open: true,
          delegationPort,
          current: () => !clearSignal?.aborted && start.current(),
          usedNext,
        });
      });

    // Reseat the in-Home chat onto a NEW model (ADR-0059) — the counterpart of the standalone `chat` reseat. Reload
    // the current session's transcript from the SHARED db and prepare a model-swapped agent (dropping
    // the original fallback_chain), carrying the text-only transcript + cumulative cost/turns; a NEW instance,
    // honoring ADR-0024's one-model-per-lifetime rule. The controller drains the old writer before adopting the row.
    const resumeCancelled = new CliError('invalid_invocation', 'Session restoration cancelled.');
    const constructPendingChat = async (
      signal: AbortSignal | undefined,
      factory: (
        host: SessionHostOwner | undefined,
        refresh: (
          cwd: string,
          mode?: ReseatTarget['refreshTools'],
        ) => ReturnType<typeof startingModes.forBuild>,
        check: (start: ReturnType<typeof startingModes.forBuild>) => void,
      ) => Promise<HomeChatSession>,
    ): Promise<HomeChatSession> => {
      let restart: (() => boolean) | undefined;
      const refresh = (cwd: string, mode?: ReseatTarget['refreshTools']) =>
        startingModes.forBuild(
          cwd,
          (current) => {
            restart = current;
          },
          mode,
        );
      let pendingWork: SessionWorkOwner | undefined;
      try {
        const candidate = await constructChat(async (host) => {
          // Refresh before even a warm import. A cancellation in this turn
          // cannot leave a removed domain active in the retained chat.
          const check = (start: ReturnType<typeof startingModes.forBuild>) => {
            if (signal?.aborted) throw resumeCancelled;
            host?.work.assertAdmitting();
            assertHomeAdmitting();
            if (!start.current()) throw superseded();
          };
          if (signal === undefined) return factory(host, refresh, check);
          pendingWork = host?.work;
          const cancelPending = (): void => host?.cancel();
          signal.addEventListener('abort', cancelPending, { once: true });
          try {
            if (signal.aborted) {
              cancelPending();
              throw resumeCancelled;
            }
            return await factory(host, refresh, check);
          } finally {
            signal.removeEventListener('abort', cancelPending);
          }
        });
        if (restart) unpublishedRestarts.set(candidate, restart);
        return candidate;
      } catch (cause) {
        // The refresh belongs to this invocation. Its old transcript may already
        // be retiring, so use the same host channel as an unpublished candidate.
        announceRestart(restart);
        // Only this replacement owner's stop is benign; unrelated faults keep their original disposition.
        if (signal?.aborted && pendingWork?.isStoppedFailure(cause)) {
          assertHomeAdmitting();
          throw resumeCancelled;
        }
        throw cause;
      }
    };
    const restoreChat = async (
      sessionId: string,
      target: ReseatTarget | undefined,
      carriedTranscript: readonly TranscriptEntry[],
      initialRestore = false,
      preloaded?: ReturnType<typeof loadSessionSpendSnapshot>,
      restoreSignal?: AbortSignal,
      contextState?: ChatRequestContext,
      retainedUndo?: ChatUndo,
      retainedProjectConfinement?: ProjectConfinementObservation,
      previousWriter?: ChatWriter,
      preferenceDirectory?: () => string,
    ): Promise<HomeChatSession> =>
      constructPendingChat(restoreSignal, async (host, refresh, check) => {
        const loaded = preloaded ?? loadSessionSpendSnapshot(opened.db, opened.store, sessionId);
        const retainedDirectory = preferenceDirectory?.();
        const initialDirectory =
          retainedDirectory ??
          (target?.refreshTools && loaded ? loaded.session.context.workingDir : deps.global.cwd);
        let start = refresh(initialDirectory, target?.refreshTools);
        const runtime = await import('./chat-runtime.js');
        check(start);
        const { buildResumedChatSession, budgetWarningText, swapAgentModel } = runtime;
        if (target?.connectionCurrent?.() === false)
          throw new CliError(
            'invalid_invocation',
            'The selected connection changed. Review the account in /models.',
          );
        if (loaded === undefined || loaded.session.agentSnapshot === undefined) {
          throw new CliError(
            'invalid_invocation',
            `cannot switch model: session ${sessionId} could not be reloaded for reseat`,
          );
        }
        const newAgent =
          target === undefined || target.refreshTools !== undefined
            ? loaded.session.agentSnapshot
            : swapAgentModel(
                loaded.session.agentSnapshot,
                target.modelId,
                target.provider,
                target.reasoningEffort,
              );
        const record: AgentSessionRecord = {
          ...loaded.session,
          agentSnapshot: newAgent,
          context:
            target === undefined || target.refreshTools !== undefined
              ? loaded.session.context
              : {
                  ...loaded.session.context,
                  modelDeployment: target.deployment,
                  fallbackDestinations: undefined,
                },
        };
        if (retainedDirectory === undefined && record.context.workingDir !== initialDirectory)
          start = refresh(record.context.workingDir, target?.refreshTools);
        const resolvePrice = readUserPricingOverlay(opened.db);
        // The store's SEED comes from the build (it needs `built.resumeState`), so it cannot exist before the build —
        // yet a governor/effort callback could fire DURING it. Every notice sink here goes through this one indirection:
        // render into the transcript once the store exists, otherwise BUFFER (review M5/bot) and flush after the store
        // is wired. The old fallback wrote to stderr, which on the alt-screen renderer ink's next frame erases — so a
        // withheld-effort notice that fired mid-build was lost, and `onceEffortNotice` had already marked it delivered
        // (never to repeat). `onBudgetWarning` alone used to be guarded; the other two closed over the later `const
        // store` and would TDZ-crash under the same condition it was protected against.
        const storeRef: { current?: ChatStoreController } = {};
        const askPort = createAskUserPort();
        const delegationPort = createDelegationPort();
        const pendingNotes: { text: string; summary: string | undefined }[] = [];
        const noteToStore = (text: string, summary?: string): undefined => {
          if (storeRef.current !== undefined) storeRef.current.notice(text, undefined, summary);
          else pendingNotes.push({ text, summary });
        };
        const noteBudget = (warning: ChatBudgetWarning): void =>
          noteToStore(budgetWarningText(warning));
        const build = (workOwner?: SessionWorkOwner) =>
          (deps.buildResumedSession ?? buildResumedChatSession)({
            ...(preferenceDirectory === undefined
              ? {}
              : { retainedPreferenceDirectory: preferenceDirectory }),
            reseated: target !== undefined && target.refreshTools === undefined,
            requestContext: 'chat',
            notesConfig: start.loaded.config.notes,
            undoConfig: start.loaded.config.undo,
            deferInstructionsUntilPaint: true,
            instructions: instructionsOptionFor(
              start.loaded.config.instructions,
              {},
              askPort.instructions,
              start.loaded.config.skills,
            ),
            ...(contextState === undefined ? {} : { requestContextState: contextState }),
            ...(retainedUndo === undefined ? {} : { retainedUndo }),
            ...(retainedProjectConfinement === undefined ? {} : { retainedProjectConfinement }),
            onRequestContextFault: noteToStore,
            onRequestContextSent: noteToStore,
            ...(profiles ? { networkProfiles: profiles } : {}),
            startingMode: start.startingMode,
            ...askUserOption(askPort, true),
            delegation: delegationPort.delegates,
            operatorHomeDir: homeDir,
            operatorConfigPath:
              deps.global.configPath === undefined ? undefined : start.loaded.globalConfigPath,
            ...(deps.outputStoreFactory === undefined
              ? {}
              : { outputStoreFactory: deps.outputStoreFactory }),
            ...(workOwner === undefined ? {} : { workOwner }),
            ...(nativeProcesses === undefined ? {} : { nativeProcesses }),
            chat: {
              ...config.chat,
              ...chatDriverPreferenceFields(start.loaded.config.chat),
              defaultModel: start.loaded.config.chat.defaultModel,
              defaultProvider: start.loaded.config.chat.defaultProvider,
              defaultModelSource: start.loaded.config.chat.defaultModelSource,
              reviewer: start.loaded.config.chat.reviewer,
              defaultMode: start.loaded.config.chat.defaultMode,
              defaultModeSource: start.loaded.config.chat.defaultModeSource,
              promptCache: start.loaded.config.chat.promptCache,
            },
            fsPolicy,
            ...(config.maxTokensEstimate === undefined
              ? {}
              : { maxTokensEstimate: config.maxTokensEstimate }),
            consentGate:
              workOwner === undefined
                ? createConsentGate({
                    io: deps.io,
                    global: deps.global,
                    homeDir,
                    prompt: createConsentPrompter(),
                  })
                : createOwnedSessionConsentGate(
                    { io: deps.io, global: deps.global, homeDir },
                    workOwner,
                  ),
            record,
            deferMissingKey: initialRestore,
            recoveredRouteExposure: loaded.recoveredRouteExposure,
            ...(restoreSignal === undefined ? {} : { mcpConnectSignal: restoreSignal }),
            messages: loaded.messages,
            now,
            providers:
              target?.connectionCurrent === undefined
                ? providers
                : retainConnection(providers, target.provider, target.connectionCurrent),
            mcpSecretResolver,
            mcpRegistrations: start.loaded.config.mcpServers,
            ...(resolvePrice.size === 0 ? {} : { resolvePrice }),
            onBudgetWarning: noteBudget,
            onCompactionStart: async ({ windowUnknown, signal }) => {
              if (!windowUnknown || signal.aborted) return;
              if (!rendererActive || flushVisible === undefined)
                throw new Error('Home renderer is not ready.');
              await flushVisible(() => {
                if (signal.aborted) return;
                const visibleStore = storeRef.current;
                if (!rendererActive || visibleStore === undefined)
                  throw new Error('Home renderer is not ready.');
                visibleStore.notice(COMPACTION_UNKNOWN_WINDOW_NOTICE);
              });
              if (!signal.aborted && !rendererActive)
                throw new Error('Home renderer is not ready.');
            },
            // A RESEAT binds a different model — precisely when a tier that was fine a moment ago stops being accepted.
            // Through `noteToStore`, like every sink here, so none can TDZ on the store declared below.
            onEffortWithheld: onceEffortNotice(noteToStore),
            noticeSurface: noticeSurfaceOf('home-chat'),
            onEffectAttention: noteEffectAttention,
            onListenerError: noteToStore,
            onUnpriced: noteToStore,
          });
        const built = host === undefined ? await build() : await host.build(build);
        let transferred = false;
        try {
          host?.work.assertAdmitting();
          ownership?.surface.work.assertAdmitting();
          if (!start.current()) throw superseded();
          if (target?.refreshTools !== undefined && target.reasoningEffort !== undefined)
            built.session.setReasoningEffort(target.reasoningEffort);
          if (restoreSignal?.aborted) {
            throw resumeCancelled;
          }
          // Seed the view store with the carried model + cost/turns — a resumed session never re-emits session:started,
          // so without this the footer shows nothing until the first new turn (mirrors chatResumeCommand).
          const costs = opened.store.loadSessionCostBreakdown(built.sessionId);
          const store = createChatStore(
            deps.global.color,
            {
              agentRef: built.agent.id,
              model: built.agent.model,
              // The amount and its qualifiers share this read even if another live host settled during build.
              cumulativeCostMicrocents: costs.totalCostMicrocents,
              meter: seedMeter(costs.rows),
              usageCoverage: costs.coverage,
              unpricedCalls: costs.rows.reduce((sum, row) => sum + row.unpricedCalls, 0),
              turnCount: built.resumeState.turnCount,
              // The OUTGOING store's rendered conversation (2.6.C / F1). On the full-screen renderer the store IS the
              // scrollback, so a reseat that seeded `[]` blanked the screen. The gate drops this on the inline renderer,
              // where ink's `<Static>` already printed the lines and re-seeding would double-print them.
              transcript: carriedTranscript,
              ...(initialRestore
                ? { initialRestore: true }
                : {
                    reseatReason:
                      target?.refreshTools === undefined ? 'model switch' : 'tool refresh',
                  }),
            },
            transcriptBoundFor(altScreenActive),
            { history: chordHistory },
          );
          // TRIPWIRE (2.6.C): the store's transcript bound and the renderer both derive from `altScreenActive`, so they
          // agree BY CONSTRUCTION here — this pins that, loudly, if a future edit ever gives them separate sources.
          assertRenderStoreAgree(altScreenActive, store.getSnapshot().state.transcriptBound);
          storeRef.current = store; // from here a budget warning renders in the transcript, not on the alt buffer
          askPort.bind(store);
          // Flush any notice that fired DURING the build (an effort-withheld or unpriced note on the reseated model)
          // into the transcript now that the store exists — it would otherwise have been written to erased stderr.
          for (const { text, summary } of pendingNotes) store.notice(text, undefined, summary);
          pendingNotes.length = 0;
          transferred = true;
          return await wireHomeChatSession(runtime, built, store, {
            driverChat: start.loaded.config.chat,
            driverLimits: delegationLimits(start.loaded.config.chat, start.loaded),
            open: false,
            // The picker releases its signal on successful close, before adoption.
            // Only the controller's model switch owns a signal across publication.
            current: initialRestore
              ? start.current
              : () => !restoreSignal?.aborted && start.current(),
            initialSequenceNumber: built.nextSequenceNumber,
            writerResume: {
              spend: built.resumeState,
              nextSequence: built.nextSequenceNumber,
              // Read only under the retained claim, after startReseated has
              // drained the prior writer. Never borrow the timestamp from
              // the row being verified. Ordinary resumes use the original.
              get observed() {
                if (!previousWriter) return loaded;
                const ended = previousWriter.terminal();
                if (ended?.id !== sessionId || ended.status !== 'ended')
                  throw new CliError(
                    'invalid_invocation',
                    'The previous chat did not finish saving.',
                  );
                const { context } = loaded.session;
                return {
                  messages: loaded.messages,
                  session: {
                    ...loaded.session,
                    updatedAt: ended.updatedAt,
                    status: ended.status,
                    // Resuming pre-2.5.A history narrows full access to
                    // project scope, even before another turn is written.
                    context:
                      context.fsScopeTier === 'full' && ended.context.fsScopeTier === 'project'
                        ? { ...context, fsScopeTier: ended.context.fsScopeTier }
                        : context,
                  },
                };
              },
            },
            ...(previousWriter === undefined
              ? {}
              : { retainWriterForReseat: previousWriter.retain }),
            delegationPort,
          });
        } catch (cause) {
          if (!transferred && host === undefined) await closeFailedUnownedBuild(built);
          throw cause;
        }
      });

    const reseatChat = async (
      sessionId: string,
      target: ReseatTarget,
      transcript: readonly TranscriptEntry[],
      contextState?: ChatRequestContext,
      undo?: ChatUndo,
      projectConfinementObservation?: ProjectConfinementObservation,
      swapSignal?: AbortSignal,
    ) => {
      const previous = controller?.getSnapshot().session;
      if (previous?.sessionId !== sessionId)
        throw new CliError('invalid_invocation', 'This conversation is no longer active.');
      undo?.holdForReseat();
      try {
        const replacement = await restoreChat(
          sessionId,
          target,
          transcript,
          false,
          undefined,
          swapSignal,
          contextState,
          undo,
          projectConfinementObservation,
          chatWriterClaims.get(previous),
          chatPreferences.get(previous),
        );
        if (replacement.undo !== undo) await undo?.abandonReseat();
        return replacement;
      } catch (error) {
        await undo?.abandonReseat();
        throw error;
      }
    };
    /** The `/resume` popup while the controller holds it open ({@link resumeFrame}): the picker and the restore are its two stages. */
    let resumeFlow: FramedFlow | undefined;
    const resumeMemory: SessionPickerMemory = {};
    /**
     * `/resume` as ONE popup (ADR-0148 §1, MVP-11 unit 6): the controller runs its resume's stages (the picker, the check that the session is
     * not the one open, the restore) inside this frame, so nothing closes between the picker and the restore and the popup's opening settle runs
     * once. The frame is the Home's channel framed by `resumePopup`, its origin the surface `/resume` was typed on. It resolves only once the
     * frame is closed and the channel idle: the controller adopts the restored conversation only then, because its activation waits until a
     * disclosure is visible, and a wait on this popup would be aborted by its own close (`resume-real-channel.test.ts`).
     */
    const resumeFrame = async (
      origin: 'home' | 'chat',
      run: () => Promise<void>,
    ): Promise<void> => {
      const framed = resumePopup(promptFlow, origin);
      framed.begin();
      resumeFlow = framed;
      try {
        await run();
      } finally {
        resumeFlow = undefined;
        delete resumeMemory.confirmed;
        await framed.end();
      }
    };
    const resumeChat = async (
      sessionId: string,
    ): Promise<HomeChatSession | { readonly notice: string } | undefined> => {
      assertHomeAdmitting();
      let restart: (() => boolean) | undefined;
      try {
        const requested = startingModes.forBuild(deps.global.cwd, (current) => {
          restart = current;
        });
        const loaded = loadSessionSpendSnapshot(opened.db, opened.store, sessionId);
        // What a resume that cannot start says, in one notification (54 columns): the popup closes on it (ADR-0148 §6).
        if (loaded === undefined || loaded.session.agentSnapshot === undefined)
          return { notice: 'This saved session is unavailable.' };
        // Discovery scope never grants authority. Check the canonical context, not the indexed picker column.
        if (loaded.session.context.workingDir !== fsPolicyWorkspace(fsPolicy))
          return { notice: RESUME_ANOTHER_DIRECTORY };
        if (resumeMemory.confirmed && !sameSelectedChat(resumeMemory, loaded.session, opened.db))
          return { notice: resumeMemory.notice ?? 'Saved chat changed. Choose again in /resume.' };
        // The restore is the `/resume` popup's second step (MVP-11 unit 6): inside the one frame the controller holds from the picker to here
        // (`resumeFrame`), or a frame of its own when it is asked directly. Its wait and its retry question are drawn there, `Esc` cancels it.
        const flow = resumeFlow ?? resumePopup(promptFlow, 'home');
        const signal = flow.begin();
        try {
          const restoring = flow.at(RESUME_STEP.restore);
          restoring.busy(RESUME_RESTORING);
          const transcript = await prepareRestoredHistory({
            record: loaded.session,
            messages: loaded.messages,
            memory: loaded.session.agentSnapshot.memory,
            transcriptBound: transcriptBoundFor(altScreenActive),
            readDisplay: (sequences, finish) =>
              opened.store.loadUserDisplayTexts(sessionId, sequences, finish),
            assertAdmitting: assertHomeAdmitting,
            retry: () => retryRestoredHistory(flow),
          });
          if (transcript === undefined) return undefined;
          assertHomeAdmitting();
          // The retry question's sentence belongs to it, not to the wait that follows.
          flow.note('');
          restoring.busy(RESUME_RESTORING);
          if (!requested.current()) throw superseded();
          // A retry can keep the prompt open while another process changes the target.
          if (resumeMemory.confirmed) {
            const current = opened.store.loadSession(sessionId);
            if (!current?.agentSnapshot || !sameSelectedChat(resumeMemory, current, opened.db))
              return {
                notice: resumeMemory.notice ?? 'Saved chat changed. Choose again in /resume.',
              };
          }
          const built = await restoreChat(sessionId, undefined, transcript, true, loaded, signal);
          if (signal.aborted) {
            await built.teardown();
            return undefined;
          }
          assertHomeAdmitting();
          return built;
        } catch (cause) {
          if (signal.aborted && cause === resumeCancelled) {
            assertHomeAdmitting();
            return undefined;
          }
          throw cause;
        } finally {
          await flow.end();
        }
      } finally {
        // A restore starts its own generation. Only an early exit still owns this check.
        announceRestart(restart);
      }
    };

    const getSize =
      deps.getSize ??
      (() => ({
        cols: (ownership === undefined ? process.stdout : deps.io.nativeStdout)?.columns ?? 80,
        rows: (ownership === undefined ? process.stdout : deps.io.nativeStdout)?.rows ?? 24,
      }));
    const subscribeResize =
      deps.subscribeResize ??
      ((onResize: () => void) => {
        const output = ownership === undefined ? process.stdout : deps.io.nativeStdout;
        if (output === undefined) throw new CliError('cli_internal', '');
        output.on('resize', onResize);
        return () => output.off('resize', onResize);
      });
    const exitProcess = deps.exit ?? ((code: number) => process.exit(code));

    // One external-signal lifecycle covering the Home, the in-Home chat, and MCP teardown.
    //
    // This is deliberately established BEFORE the awaits that precede the mount (the run reconciliation below): a
    // signal arriving while one is pending must still restore the terminal / close the db, rather than falling
    // through a listener-free window (#50). `controller` is optional below, so the pre-mount path is safe.
    let signaled = false;
    const onSignal = (signo: number): void => {
      // A KEYBOARD Ctrl-C during a `/scrollback` or `/edit` hatch arrives here as a REAL SIGINT: the suspension turns
      // raw mode OFF, so the kernel resumes translating Ctrl-C. The hatch owns the terminal — `nodeWaitForContinue`
      // resolves on that same SIGINT, and `$EDITOR` receives it directly. Tearing the Home down here would exit
      // BEHIND the suspension's back: its `reclaim` re-emits ENABLE_MOUSE on the way out, and the latched
      // `restoreTerminalControls` would never run again, stranding DECSET 1002+1006 on the user's shell.
      // `relavium chat` has gated this since Step 5d (`onSigintGated`, chat-ink.tsx); the Home never did.
      // Only SIGINT: an EXTERNAL kill (TERM/HUP/QUIT) must still tear down, suspended or not.
      if (signo === 2 && suspendPort.isSuspended()) return;
      if (signaled) {
        exitProcess(128 + signo); // a second signal forces an immediate exit (a teardown ignoring the abort)
        return;
      }
      signaled = true;
      // Disarm the reversible handoff BEFORE the permanent teardown writes terminal state. In particular, a late
      // SIGCONT must not resolve an old suspension and re-enable mouse/raw/1049 after this path has restored shell
      // custody (TERM/HUP/QUIT while stopped is the adversarial case).
      disposeJobControl?.();
      // Best-effort terminal restore — it swallows its own throw, so it can NOT skip scheduling the bounded
      // teardown + exit below (else an external signal could neither close the db nor exit).
      restoreTerminalControls();
      // The bound is REFERENCED until the race settles so the exit is guaranteed even if teardown hangs; it is
      // cleared the instant the race resolves so a fast teardown (the common case) neither waits nor dangles.
      let bound: ReturnType<typeof setTimeout> | undefined;
      const bounded = new Promise<void>((resolve) => {
        bound = setTimeout(resolve, FORCE_TEARDOWN_MS);
      });
      void Promise.race([controller?.teardownActive() ?? Promise.resolve(), bounded])
        .catch(() => undefined) // a teardown rejection must never skip the close + exit (no unhandled rejection)
        .finally(() => {
          if (bound !== undefined) clearTimeout(bound);
          // exitProcess MUST always run — guard the db close so a (effectively non-throwing) close fault can never
          // strand the process without exiting.
          try {
            // A hosted leg the host gave up on may still be writing to the shared database: as at the clean exit below, the handle is
            // left to the process's exit, which follows at once (ADR-0139 §6).
            if (runHost?.abandoned !== true && !privateExits.abandoned) closeDb();
          } finally {
            exitProcess(128 + signo); // conventional 128+signo: 130 (SIGINT) / 143 (SIGTERM)
          }
        });
    };
    if (ownership === undefined)
      unsubscribeSignals = (deps.subscribeSignals ?? defaultSubscribeSignals)(onSignal);
    // The LAST net. `onSignal` covers the catchable kills; this covers everything that reaches Node's `'exit'` without
    // unwinding our `finally` — a `process.exit()` from a nested command, an uncaught throw, an unhandled rejection.
    // It must be synchronous, which `restoreTerminalControls` is; the latch makes the overlap with the other nets free.
    const registerExitNet = () =>
      (deps.subscribeProcessExit ?? defaultSubscribeProcessExit)(() => {
        if (ownership !== undefined) {
          // Process death permits finite captured restoration only. Never start an async
          // delivery or treat this last retry as positive terminal/database acknowledgement.
          try {
            disposeJobControl?.();
          } catch {
            /* No asynchronous recovery during process exit. */
          }
          try {
            instance?.unmount();
          } catch {
            /* Other finite restoration still runs. */
          }
          try {
            deps.io.nativeStdin?.setRawMode(false);
          } catch {
            /* Attempt the captured output too. */
          }
          try {
            deps.io.nativeStdout?.write(DISABLE_BRACKETED_PASTE + DISABLE_MOUSE + SHOW_CURSOR);
          } catch {
            /* The process is already exiting. */
          }
          return;
        }
        disposeJobControl?.();
        restoreTerminalControls();
      });
    if (setupView === undefined) unsubscribeProcessExit = registerExitNet();
    else setupView.acquire(registerExitNet);

    // SIGTSTP/SIGCONT are a SEPARATE, reversible lifecycle. `suspendFullScreen` gives Ink ownership of raw mode and
    // Home's alt buffer while it temporarily releases our live mouse capture; on SIGCONT Ink restores both and forces
    // a redraw. It never reaches the termination handler above, so it cannot close the db or end a live chat.
    const jobNative: { binding?: ReturnType<typeof wireJobControl> } = {};
    const createJob = () =>
      wireJobControl({
        ...(ownership === undefined
          ? {}
          : {
              adopt: (binding: ReturnType<typeof wireJobControl>) => {
                jobNative.binding = binding;
              },
              onFailure: ownership.surface.work.cleanupUncertain,
            }),
        suspendPort,
        lifecycle: deps.jobControlLifecycle ?? defaultJobControlLifecycle,
        run: (suspendTerminal, waitForContinue) =>
          suspendFullScreen(
            {
              suspendTerminal,
              writeControl,
              // Home mounts Ink with its OWN alternate-screen render option. `suspendFullScreen` must never double
              // toggle 1049 here, even on an inline Home where `altActive` is false.
              inkOwnsAltScreen: true,
              altActive: altScreenActive,
              mouseActive: mouseCaptured,
            },
            waitForContinue,
          ),
        // With no Ink tree (before the mount, after the unmount) there is no terminal state of the Home's to release; an owned Home
        // still lets its entered control writes land before the process stops, and after it continues.
        ...(controls === undefined
          ? {}
          : {
              releaseWithoutInkAcknowledged: async () => {
                await controls.joinEntered();
                return true;
              },
              reclaimWithoutInkAcknowledged: async () => {
                await controls.joinEntered();
              },
            }),
      });
    let jobControl: ReturnType<typeof wireJobControl>;
    if (ownership === undefined) jobControl = createJob();
    else {
      ownedJob = new SessionTerminalOwner(
        ownership.surface.invocation,
        ownership.surface.work.assertAdmitting,
        ownership.surface.work.failure,
      );
      jobControl = ownedJob.acquire((creation) => {
        creation.adopt({
          seal: () => jobNative.binding?.dispose(),
          release: () => {
            if (jobNative.binding === undefined) throw new CliError('cli_internal', '');
            return jobNative.binding.finish();
          },
        });
        return createJob();
      });
    }
    disposeJobControl = jobControl.dispose;

    // **Liveness (2.6.G, #229): settle what a dead process left `running` before the first read of the runs**,
    // so the first frame does not show a crashed run as `running` once its dead owner's lease has expired
    // (until then the lease still claims it, and it reads `running` for up to a minute). Here, after the signal
    // and exit nets (#50): an await before mount must not open a listener-free window. Best-effort and never rejects. The opener supplies it, so the database and the outbox belong to
    // one home; an injected test store has none and mounts without the extra turn.
    if (opened.reconcileInterruptedRuns !== undefined) {
      await opened.reconcileInterruptedRuns((text) =>
        notifications.notify(text, homeAnnouncements),
      );
    }

    ownership?.surface.work.assertAdmitting();
    // Bracketed paste (DECSET 2004) is enabled by ink 7's `usePaste` on mount (home-app.tsx). The defensive
    // `DISABLE_BRACKETED_PASTE` writes in `restoreTerminalControls` are belt-and-suspenders (usePaste also
    // disables on unmount) so an external signal can never leave the terminal in bracketed-paste mode.

    // Keep the buffer and pointer decisions pinned across renderer replacement.
    const display = global.display.snapshot();
    const outputMode = detectOutputMode({
      stdoutIsTty: deps.io.stdoutIsTty,
      json: deps.global.json,
      ci: isCiEnv(deps.io.env),
    });
    result = await new Promise<ExitCode>((resolve, reject) => {
      stopHomeInput = (): void => {
        if (homeInputSealed) return;
        homeInputSealed = true;
        stopWaitingForRoom?.();
        promptFlow.cancel();
        rendererActive = false;
        flushVisible = undefined;
        ownership?.releaseViews();
        if (controller !== undefined)
          void controller
            .teardownActive()
            .catch((cause: unknown) => ownership?.surface.work.failure(cause));
        resolve(EXIT_CODES.success);
      };
      // `/run`: the picker, the form and the confirmation on the native prompt flow, then the host's single-flight start
      // (ADR-0139 §2, §7). The catalog finds the project directory afresh, so a `/init` in this Home is seen at once.
      const launchCatalog = createProjectCatalog({
        cwd: deps.global.cwd,
        projectConfigDir: currentProjectConfigDir,
        homeDir,
        // The configuration a start loads, so the file scope the confirmation names is the one the start resolves.
        configPath: deps.global.configPath,
      });
      const runLaunch = createRunLaunch({
        flow: promptFlow,
        host: hostedRuns,
        catalog: launchCatalog,
        assertAdmitting: assertHomeAdmitting,
      });
      launchAuthored = async (draft) => {
        const fromChat = controller?.getSnapshot().mode === 'chat';
        const before = hostedRuns.snapshot();
        let newRunId: string | undefined;
        const message = await runLaunch.open(draft.slug, draft.display, {
          expectedSourceDigest: draft.digest,
          expectedArtifactIdentity: draft.identity,
          requireSandboxed: draft.generated,
          leaveOnBack: true,
          onStarted: (runId) => {
            newRunId = runId;
          },
        });
        if (fromChat && newRunId !== undefined) {
          // The explicit launch has committed. Keep the Home's existing run
          // owner, release the chat composer, and let /activity inspect it.
          controller?.afterAuthoredLaunch(before);
          return 'Workflow started · /activity to watch, read the result or stop it.';
        }
        if (newRunId !== undefined) controller?.afterAuthoredLaunch(before);
        if (message !== '') notifications.notify(message, homeAnnouncements);
        return message;
      };
      // A model-requested run (2.6.O safe precursor): the same launch machine, with the operator's confirmation
      // and input form, and the same Home ownership hand-off as an authored launch. The model supplied only a
      // catalog slug; no path, secret or input reaches this call.
      launchWorkflowImpl = async (request: WorkflowRunRequest) => {
        const fromChat = controller?.getSnapshot().mode === 'chat';
        const before = hostedRuns.snapshot();
        let newRunId: string | undefined;
        const message = await runLaunch.open(request.workflow, undefined, {
          ...request.review,
          leaveOnBack: true,
          onStarted: (runId) => {
            newRunId = runId;
          },
        });
        if (newRunId !== undefined) controller?.afterAuthoredLaunch(before);
        if (fromChat && newRunId !== undefined)
          return 'Workflow started · /activity to watch, read the result or stop it.';
        if (message !== '') notifications.notify(message, homeAnnouncements);
        return message;
      };
      const homeAuthoring = createAuthoringPort(
        {
          providers,
          onInterruptedSave: (message) => notifications.notify(message, homeAnnouncements),
          readOperator: () => startingModes.read(deps.global.cwd).globalConfig,
          cwd: deps.global.cwd,
          home: homeDir,
          configPath: deps.global.configPath,
          route: () => {
            const chat = readEffectiveChat();
            const agent = resolveChatAgent(undefined, {
              providers,
              cwd: deps.global.cwd,
              homeDir,
              projectConfigDir: currentProjectConfigDir(),
              defaultModel: chat.defaultModel,
              ...(chat.defaultProvider === undefined
                ? {}
                : { defaultProvider: chat.defaultProvider }),
              ...(chat.reasoningEffort === undefined
                ? {}
                : { reasoningEffort: chat.reasoningEffort }),
              hasKey: (id) => providerHasKey(providers, id),
            });
            return { model: agent.model, provider: agent.provider };
          },
          assertAdmitting: assertHomeAdmitting,
          processes: nativeProcesses,
          launch: launchAuthored,
        },
        nativePrompt.flow,
      );
      // The `/workflows` popup's catalogue (ADR-0140 §2, MVP-11 unit 8): the very catalog `/run` offers, and the project's workflow pins, read every time the
      // tab is entered. The pins are keyed by the project's real path; the project is found afresh, as the catalog's is.
      const definedPins = createRunPinStore(opened.db);
      // The directory a workflow pin is keyed by, found afresh for every read and every toggle (a `/init` in this Home is seen at once).
      const workflowPinRoot = (): string => {
        let configDir: string | undefined;
        try {
          configDir = findProjectConfigDir(deps.global.cwd, homeDir);
        } catch {
          configDir = undefined; // no project resolves safely: the pins of the working directory, which hold none
        }
        return projectStateRoot(deps.global.cwd, configDir);
      };
      /** The latest run of each workflow in this directory, by slug, by the canonical root the runs recorded (`here`). */
      const latestRunPerWorkflow = () =>
        runReader
          .loadLatestRunPerWorkflowInProject(here)
          .map((summary) => [summary.slug, summary.lastRun] as const);
      const defined = createDefinedPort({
        catalog: launchCatalog,
        // The latest run of each workflow in this directory: its status and when it was last written (the age the catalogue draws beside it), from
        // ONE read.
        latestRuns: () =>
          new Map(
            latestRunPerWorkflow().map(
              ([slug, run]): [string, { status: RunStatus; at: string }] => [
                slug,
                { status: run.status, at: run.updatedAt },
              ],
            ),
          ),
        pins: () => definedPins.listPins({ kind: 'workflow', projectRoot: workflowPinRoot() }),
        // Every pin the store holds, so the tab lists the workflow pins of other projects and names the stored total at the cap.
        allPins: () => definedPins.listPins(),
        // Another project's root is shortened against this Home's directory and the operator's home (never an absolute path inside either).
        paths: displayRoots(deps.global.cwd, homeDir),
      });
      // `[p]` in the `/workflows` popup or a History row: the pin store behind both toggles. The keys are the store's (a workflow under
      // its project root and slug, a run under its full id); nothing is written until the key is pressed.
      const pins = createPinPort({ store: definedPins, workflowRoot: workflowPinRoot, now });
      // The History tab (ADR-0140 §2, MVP-8 step 4): finished runs a page at a time over the Home's own connection, the pinned runs, and one
      // run's detail with its end-held state read from the terminal outbox. Nothing is read until the tab is entered. A run's frozen
      // workflow snapshot gives its detail the workflow's node order and the node page its place and type; it is read only for the run a
      // detail or a node is opened on.
      const frozenSnapshot = (runId: string): string | undefined =>
        loadRunSnapshot(opened.db, runId)?.workflowDefinitionSnapshot;
      const history = {
        ...createHistorySource({
          reader: runReader,
          listRunPins: () => definedPins.listPins({ kind: 'run', excludeArchivedRuns: true }),
          projectRoot: here,
          paths: displayRoots(deps.global.cwd, homeDir),
          now,
        }),
        loadDetail: createRunDetailLoader({
          reader: runReader,
          listHeld: () => listHistoryTerminals(terminalOutboxPath(homeDir)),
          loadSnapshot: frozenSnapshot,
          // Where a run was started, against this directory: what `r` on the detail needs to run it again (the list's own `this project`).
          projectRoot: here,
        }),
        loadNode: createNodeDetailLoader({ reader: runReader, loadSnapshot: frozenSnapshot }),
      };
      const checkVisibleHistory = () => {
        const visible = (id: string) => opened.store.loadSession(id) !== undefined;
        lastSavedSessionId = visibleResumeTarget(lastSavedSessionId, visible);
        if (resumeMemory.current && !visibleResumeTarget(resumeMemory.current.row.id, visible)) {
          delete resumeMemory.current;
          delete resumeMemory.confirmed;
          delete resumeMemory.notice;
        }
        const last = hostedRuns.snapshot().last;
        if (last && !runReader.loadRunSummariesByIds([last.runId]).has(last.runId))
          hostedRuns.forgetHistoryResult(last.runId);
      };
      let observedVersion: number | undefined;
      // The token adds the hosted run's id to the probe's pair: a leg that starts or ends changes what the Active tab labels `hosted`, and
      // which runs the strip shows as parked. The Active tab's poll and the strip's idle refresh both compare it.
      const changeToken = (): ChangeToken => {
        const token = changeProbe.token();
        if (observedVersion !== token.dataVersion) {
          observedVersion = token.dataVersion;
          checkVisibleHistory();
        }
        return { ...token, hostedRunId: hostedRuns.snapshot().active?.runId };
      };
      // The Home's one open adapter for a popup the controller routed (ADR-0148 §2): on the Home's popup host, while the Home takes input. The
      // popup's code is loaded the first time it is asked for, never at start, and a load that fails is the Home's own fault (its work owner),
      // never swallowed.
      const loadOnHome = (open: (host: PopupHost) => Promise<void>) => {
        const host = popups;
        if (host === undefined || homeInputSealed) return;
        return open(host).catch((cause: unknown) => {
          ownership?.surface.work.failure(cause);
        });
      };
      const openOnHome = (open: (host: PopupHost) => Promise<void>): void => {
        void loadOnHome(open);
      };
      // `[x]` in the `/workflows` popup: the export card over the command's own prepare and commit, on the Home's native flow.
      const exportPort = createExportPort({ global: deps.global, homeDir });
      // `/import` (ADR-0140 §9): the import card over `relavium import`'s own prepare and commit, on the same native flow.
      const importPort = createImportPort({ global: deps.global, homeDir });
      // `/pricing` (ADR-0140 §9): the pricing form over `relavium models pricing`'s own core, on the Home's one open `history.db` and the
      // merged catalog the `/models` picker lists (read when the form opens). The database is always open here, so the form always exists.
      const pricingPort = createPricingPort({
        db: opened.db,
        uuid,
        now,
        models: () => models.load().entries,
      });
      let homeSkillsCache:
        | {
            readonly readAt: number;
            readonly result: ReturnType<typeof settleSkillsScan> | undefined;
          }
        | undefined;
      const readHomeSkills = (refresh = false) => {
        const readAt = performance.now();
        if (!refresh && homeSkillsCache !== undefined && readAt - homeSkillsCache.readAt < 1_000)
          return homeSkillsCache.result;
        let result;
        try {
          const current = startingModes.read(deps.global.cwd).config;
          if (current.instructions.enabled && current.skills.enabled) {
            const work = resolveWorkRoot(deps.global.cwd, homeDir);
            result = settleSkillsScan(scanSkills(work, homeDir), new Set());
          }
        } catch {
          // A blocked catalog leaves the normal Home commands usable.
        }
        homeSkillsCache = { readAt, result };
        return result;
      };
      controller = createHomeController({
        plainGlyphs: deps.global.display?.snapshot().plainGlyphs ?? !deps.global.color,
        // The alternate screen slides between the Home's two pages; inline swaps them (MVP-11 unit 7).
        get slideTransitions() {
          return (
            display.mode === 'alt' &&
            deps.pageSlide !== false &&
            !deps.global.display?.snapshot().reduceMotion
          );
        },
        ...(ownership === undefined ? {} : { workOwner: ownership.surface.work }),
        chordHistory,
        popupOpen: () => popups?.getSnapshot().open === true,
        queueInputOwned: () => nativePrompt.ui.getSnapshot().active,
        // `/doctor` opens its popup on the Home's host (ADR-0148 §8): the Home's own doctor, or the chat's in front.
        openDoctor: ({ deep, chat }) => {
          openOnHome((host) =>
            openDoctor({
              host,
              port: chat ?? homeDoctor,
              deep,
              origin: chat === undefined ? 'home' : 'chat',
            }),
          );
        },
        // `/agent`, `/cost`, `/workflows` and `/help` open their report popup on the Home's host (ADR-0148 §10) over the chat in front, with its
        // port.
        readHomeSkills,
        openSkills: () => {
          openOnHome((host) =>
            openSkills({
              host,
              origin: 'home',
              workOwner: notesPopupOwner,
              turnInFlight: () => homeInputSealed || controller?.getSnapshot().mode !== 'home',
              skills: {
                read: () => readHomeSkills(true),
                imports: createSkillImportPort(deps.global.cwd, homeDir),
              },
            }),
          );
        },
        openNotes: () => {
          openOnHome(async (host) => {
            let fresh: typeof config.notes;
            try {
              fresh = startingModes.read(deps.global.cwd).config.notes;
            } catch (error) {
              if (!(error instanceof ConfigError)) throw error;
              notifications.notify(
                'Notes could not open. Check the CLI configuration.',
                homeAnnouncements,
              );
              return;
            }
            if (landingNotes === undefined || !deepStructuralEquals(landingNotes.config, fresh)) {
              landingNotes = {
                config: fresh,
                notes: new ChatNotes(homeDir, deps.global.cwd, fresh, true, false, now),
              };
            }
            await openNotes({
              host,
              notes: {
                notes: landingNotes.notes,
                cwd: deps.global.cwd,
                home: homeDir,
                extraInstructions: () =>
                  startingModes.read(deps.global.cwd).config.instructions.extraFiles,
                nativeProcesses,
                onInterruptedExport: recordEffectAttention,
                modelContextEnabled: fresh.indexTokens > 0,
                flow: nativePrompt.flow,
              },
              origin: 'home',
              workOwner: notesPopupOwner,
              turnInFlight: () => homeInputSealed || controller?.getSnapshot().mode !== 'home',
            });
          });
        },
        openReport: ({ line, chat, turnInFlight, submitApprovedSkill }) => {
          return loadOnHome((host) =>
            openReport({
              host,
              port: chat,
              line,
              origin: 'chat',
              turnInFlight,
              ...(submitApprovedSkill === undefined ? {} : { submitApprovedSkill }),
            }),
          );
        },
        // The settings popups (ADR-0148 §3, §6) open on the Home's host: over the chat in front with its port, or (`/models`) over the bare
        // Home with the Home's own, the origin said by the port's surface.
        operatorSettings: {
          diagnostics: diagnosticsAccess(deps.invocation),
          titles: titleOperator(opened.db, globalConfigPath, () => {
            const deployment = readEffectiveChat().defaultDeployment;
            if (!deployment) return undefined;
            const adapter = providers.resolveProvider(
              deployment.provider,
              deployment.model,
              deployment,
            );
            const target = adapter && chatTitleRecipient(adapter);
            if (target?.deployment.routeKey !== deployment.routeKey) return undefined;
            return target;
          }),
          ...createOperatorSettingsPort(
            startingModes,
            deps.global.cwd,
            deps.global,
            () => {
              ownership?.surface.work.assertAdmitting();
              if (homeInputSealed) throw new CliError('invalid_invocation', 'Home is closing.');
            },
            undefined,
            {
              db: opened.db,
              preferenceDirectory: () => checkedPolicyDirectory(fsPolicy, deps.global.cwd),
              ...(ownership === undefined ? {} : { work: ownership.surface.work.work }),
              ...(nativeProcesses === undefined ? {} : { nativeProcesses }),
              mcpPrompts: promptFlow,
              ...(networkReview ? { network: networkReview } : {}),
            },
          ),
          assertMaintenanceAdmitting: () => {
            if (controller?.getSnapshot().mode !== 'home')
              throw new CliError(
                'invalid_invocation',
                'Return to the idle Home before changing settings.',
              );
          },
          history: {
            refreshFromPeer() {
              const before = observedVersion;
              if (changeToken().dataVersion !== before) controller?.refreshChatHistory?.();
            },
            chats: createChatHistoryStore(opened.db, here, historyControls),
            workflows: createWorkflowHistoryStore(opened.db, here, historyControls),
            activity: createActivityHistoryStore(opened.db, here, {
              ...historyControls,
              inspect: activityHistoryLabel,
              consistentWorkers: consistentHistoryWorkers,
            }),
            workflowsChanged(action, ids) {
              const last = hostedRuns.snapshot().last;
              if (action === 'move' && last && ids.includes(last.runId))
                hostedRuns.forgetHistoryResult(last.runId);
            },
            chatsChanged(action, ids) {
              if (action === 'move' && lastSavedSessionId && ids.includes(lastSavedSessionId))
                lastSavedSessionId = undefined;
              if (resumeMemory.current && ids.includes(resumeMemory.current.row.id)) {
                delete resumeMemory.current;
                delete resumeMemory.confirmed;
                delete resumeMemory.notice;
              }
            },
            ...createHistoryArchiveStore(opened.db, here, historyControls),
            projectRoot: here,
            database: opened.db.$client.name,
            changed: () => {
              checkVisibleHistory();
              refreshHistory();
            },
          },
        },
        openSettings: ({ command, section, risksFirst, chat, closed }) => {
          openOnHome((host) =>
            openSettings({
              host,
              port: chat,
              command,
              section,
              ...(risksFirst === true ? { risksFirst } : {}),
              origin: chat.surface === 'home' ? 'home' : 'chat',
              ...(chat.surface === 'home' && command === 'operator'
                ? {
                    openDoctor: () =>
                      openDoctor({ host, port: homeDoctor, deep: false, origin: 'home' }),
                  }
                : {}),
              ...(closed === undefined ? {} : { closed }),
            }),
          );
        },
        // `Enter` on an unreadable run's row opens its read-only card on the Home's host (MVP-11 unit 7): the run as the snapshot holds it, the
        // Home's own clock for its age; `[c] copy` rides the Home's one clipboard closure, as the reports' and the doctor's do.
        openUnreadableRun: ({ run }) => {
          openOnHome((host) =>
            openUnreadableRun({
              host,
              run,
              origin: 'home',
              now,
              clipboard,
              plainGlyphs: deps.global.display?.snapshot().plainGlyphs ?? !deps.global.color,
            }),
          );
        },
        // What a setting the bare Home applied says, and a chat's model switch that could not be built: the Home's own channel (ADR-0148 §6).
        announce: (text) => {
          notifications.notify(text, homeAnnouncements);
        },
        // ... and withdrawn when a chat comes in front: the chat's hint row is the chat's own at once (CO76).
        withdrawAnnouncements: () => {
          notifications.discard(homeAnnouncements);
        },
        launchRun: (slug, path, options) => runLaunch.open(slug, path, options),
        defined,
        history,
        pins,
        // The `/agents` popup (ADR-0140 §3, MVP-11 unit 8): the project's agent catalog, found afresh and read every time the popup is opened.
        // The saved conversations are `/resume`'s (the strip's Sessions tab went with the strip).
        agents: createAgentsPort({
          projectConfigDir: currentProjectConfigDir,
          cwd: deps.global.cwd,
          homeDir,
        }),
        // The Active tab (ADR-0140 §2): the runs that are not finished, this project's paused ones read for their gates, polled read-only
        // while the tab is in front. The terminal outbox is the file `status` reads; the database is read on the Home's own connection.
        active: {
          token: changeToken,
          read: createActiveReader({
            reader: runReader,
            canReadParkedMedia: (runId) => hostedRuns.canReadParkedMedia(runId),
            projectRoot: here,
            hostedRunId: () => hostedRuns.snapshot().active?.runId,
            listHeld: () => listHistoryTerminals(terminalOutboxPath(homeDir)),
            outboxStamp: () => historyTerminalStamp(terminalOutboxPath(homeDir)),
            isClosed: () => dbClosed,
            now,
            leaseTtlMs: RUN_LEASE_TTL_MS,
            paths: displayRoots(deps.global.cwd, homeDir),
            // The three reads of one tick (the page, the gate states, the leases) are one snapshot of the database.
            snapshot: readSnapshotOf(opened.db),
          }),
          isClosed: () => dbClosed,
        },
        // The strip's idle refresh (ADR-0140 §6): the same probe, so a tick that finds the token where the last read left it reads nothing.
        strip: { token: changeToken, isClosed: () => dbClosed },
        exportDefined: (slug, origin) =>
          runExportCard(
            { flow: promptFlow, port: exportPort, assertAdmitting: assertHomeAdmitting },
            slug,
            origin,
          ),
        // What the `/workflows` popup's detail reads beyond the catalogue (MVP-11 unit 8): one file's description, inputs and nodes through the
        // very catalog `/run` offers, and the workflow's last runs for THIS directory (the summaries index, the canonical root the runs recorded).
        workflowReads: {
          describe: launchCatalog.describe,
          lastRuns: (slug, limit) => {
            // A run holds its workflow's UUID, never the slug: the UUID is the one the catalogue's own latest-run read gives for this slug (a
            // workflow that has no run here has none to list), and the summaries index then pages that workflow's runs, whatever other
            // workflows ran since.
            const workflowId = latestRunPerWorkflow().find(([name]) => name === slug)?.[1]
              .workflowId;
            if (workflowId === undefined) return [];
            return runReader
              .listRunSummaries({ projectRoot: here, workflowId, limit })
              .map((run) => ({ runId: run.id, status: run.status, at: run.updatedAt }));
          },
        },
        epochNow: now,
        // The Home's management popups (`/help`, `/agents`, `/workflows`; ADR-0148 §10, MVP-11 unit 8) open on the Home's popup host with the port
        // the controller built; the host adds the clipboard `[c] copy` writes through and the glyph form.
        openHomePopup: ({ kind, port, at }) => {
          openOnHome((host) =>
            openHomePopup({
              host,
              port: {
                ...port,
                clipboard,
                plainGlyphs: deps.global.display?.snapshot().plainGlyphs ?? !deps.global.color,
              },
              kind,
              origin: 'home',
              at,
            }).then((result) => {
              // A reopen the host refused still owes the word of the flow it came back from: it is the Home's own then.
              if (!result.opened && at?.said !== undefined)
                notifications.notify(at.said, homeAnnouncements);
            }),
          );
        },
        createArtifact: (choice) => runAuthoringFlow(homeAuthoring, 'home', false, choice),
        importDefined: () =>
          runImportCard({
            flow: promptFlow,
            port: importPort,
            assertAdmitting: assertHomeAdmitting,
          }),
        pricing: () =>
          runPricingCard({
            flow: promptFlow,
            port: pricingPort,
            assertAdmitting: assertHomeAdmitting,
          }),
        // Leaving the Home with a leg executing asks first, and a confirmed exit cancels the leg and waits for it for at most the
        // engine's grace window (ADR-0139 §6). The host's own `close` is the Home's teardown of the leg, joined again below.
        hostedRuns,
        runStore: runFeed.storeFor,
        // The gate and budget cards of this project's parked runs (ADR-0139 §3, §4, §7): the Attention rows read the log, the card reads one
        // run's gates when it opens, and an answer is the run host's `resume` with the native flow around it, so a masked slot and the
        // MCP consent card of a resumed leg open on the same prompt channel. A run recorded for another directory is never read or answered.
        gateCards: {
          list: () =>
            readParkedRuns(runReader, here, (runId) => hostedRuns.canReadParkedMedia(runId)),
          read: (runId) => readRunGates(runReader, here, runId),
          resume: createGateResumer({ host: hostedRuns, flow: promptFlow }),
        },
        abandonDispatch: (runId, hold) =>
          reviewDispatchAbandon(
            opened.db,
            promptFlow,
            {
              runId,
              reviewedBlockedSequence: hold.sequenceNumber,
              hold,
            },
            assertHomeAdmitting,
            changeProbe.bump,
          ),
        // The native question is available only after the host verifies every original media account.
        continueMedia: (runId) =>
          runMediaContinue(
            { host: hostedRuns, flow: promptFlow, assertAdmitting: assertHomeAdmitting },
            runId,
          ),
        // The bare Home's `/permissions` (ADR-0137 §3, ADR-0140 §3): its popup. The repository's `[chat]` allowlist as a chat started now
        // would resolve it (read again from disk, like the `/models` readers above), listed read-only; nothing is remembered, so there is
        // no store to read. Nothing is read until the popup opens, and it is read again every time it does.
        permissions: createPermissionsPort(
          {
            allowlist: () => {
              const chat = readEffectiveChat();
              return { commands: chat.allowedCommands, globs: chat.allowedCommandGlobs };
            },
            session: undefined,
          },
          'project',
        ),
        // The controller asks for an agent of the project by its catalog path and the definition the page showed; a `/clear` carries its own
        // bound agent (`clear`).
        // The controller draws a failed build's message in the Home's banner: a broken config file is named from the project or `~`,
        // never by its absolute path (RUNCORE-3).
        startChat: (agent) =>
          startChat(undefined, agent).catch((cause: unknown) => {
            throw faultForTranscript(cause, { cwd: deps.global.cwd, homeDir });
          }),
        reseatChat,
        resumeChat,
        resumeFrame,
        resumed: () => {
          delete resumeMemory.current;
        },
        // The picker is the `/resume` popup's first step, inside the frame `resumeFrame` holds (the raw card only when asked outside it).
        pickSession: () =>
          runSessionPicker({
            memory: resumeMemory,
            onNameChanged: refreshHistory,
            actions: savedChatActions({
              flow: { ...(resumeFlow ?? promptFlow), chord: promptFlow.chord },
              opened,
              cwd: fsPolicyWorkspace(fsPolicy),
              homeDir,
              assertAdmitting: assertHomeAdmitting,
              held: (id) => retiringChats.has(id) || !!controller?.heldChatIds?.().includes(id),
            }),
            flow: resumeFlow ?? promptFlow,
            store: opened.store,
            cwd: fsPolicyWorkspace(fsPolicy),
            paths: displayRoots(fsPolicyWorkspace(fsPolicy), homeDir),
            now,
            assertAdmitting: assertHomeAdmitting,
            runRead: (operation) =>
              ownership === undefined ? operation() : ownership.surface.work.enter(operation),
          }),
        homeStore,
        models,
        statusFacts,
        // `@` on the Home's own two prompts (ADR-0061; the maintainer's question of 2026-11-26): the chat's picker over a reader the SAME factory
        // builds, at the tier and in the directory the next chat runs at (`[chat].fs_scope`, clamped as a chat's is, under this invocation's
        // policy), built on first use. The jail, the floor and the guards are a chat's; nothing is read until a row is chosen.
        mentionReader: lazyMentionReader(() =>
          scopedMentionReader({
            operatorHomeDir: homeDir,
            fsScopeTier: clampChatTier(config.chat.fsScope ?? 'sandboxed'),
            workspaceDir: here,
            fsPolicy,
          }),
        ),
        // The bare Home's `/mode` (ADR-0148 §1, §3, §6; MVP-11 unit 8, OD-25): the list is the popup host's (the saved startup default marked
        // `startup`, read through the invocation's own runtime); saving is the startup-default writer's own flow, framed as the confirmation
        // popup (`Mode · Confirm · Done`: the chord confirmation, the Done step that names the file). Loaded when first asked for, as the
        // popups are. What it resolves with is what the popup says: its Done step, ONE notification (a declined confirmation) or a step back.
        confinement: homeConfinement,
        startupMode: {
          read: () => readStartupDefault(startingModes, deps.global.cwd),
          reviewerOn: () => {
            try {
              const chat = startingModes.read(deps.global.cwd).config.chat;
              return (
                (chat.commandIsolation ?? 'standard') === 'standard' && chat.reviewer?.mode === 'on'
              );
            } catch {
              // If the config changes between reads, avoid understating the risk.
              return true;
            }
          },
          autoRisks: autoRisksMemberOf(
            startingModes,
            () => deps.global.cwd,
            () =>
              flowText(
                displayPath(startingModes.configPath, displayRoots(deps.global.cwd, homeDir)),
              ),
          ),
          save: async (mode, acceptRisks) => {
            const { saveHomeStartupDefault } = await import('../popups/mode-startup.js');
            return saveHomeStartupDefault(
              {
                runtime: startingModes,
                cwd: deps.global.cwd,
                interactive: true,
                flow: promptFlow,
                ...(acceptRisks === true ? { acceptRisks } : {}),
                target: flowText(
                  displayPath(startingModes.configPath, displayRoots(deps.global.cwd, homeDir)),
                ),
                failure: (cause) => ownership?.surface.work.failure(cause),
                assertAdmitting: assertHomeAdmitting,
                publish: publishPreference,
              },
              mode,
            );
          },
        },
        initializeProject: () => {
          if (flushVisible === undefined)
            throw new CliError(
              'output_unavailable',
              'The project initialization card could not be displayed.',
            );
          return runHomeProjectInit({
            cwd: deps.global.cwd,
            home: homeDir,
            flow: promptFlow,
            ui: nativePrompt.ui,
            flushVisible,
            assertAdmitting: assertHomeAdmitting,
            prepareInstructions: () => prepareInstructionInit(deps.global.cwd, homeDir, now),
          });
        },
        providerSetup: {
          initialKeyless: providerState.keyless,
          initialIssue: providerState.connectionIssue,
          sample: providerSetup.sample,
          initialModelSetupRequired: providerState.modelSetupRequired,
          open: (options) =>
            openProviders(
              'explicit',
              options?.note,
              options?.provider,
              options?.catalogUpdateRoute,
            ),
          readState: refreshProviderState,
        },
        onExit: () => {
          if (ownership !== undefined) stopHomeInput();
          rendererActive = false;
          resolve(EXIT_CODES.success);
        }, // a clean Home exit is exit 0
        onError: (err) => {
          rendererActive = false;
          ownership?.surface.work.failure(err);
          // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors -- Preserve the observed original owned cause; never format private unknown error text.
          reject(
            ownership === undefined
              ? err instanceof Error
                ? err
                : new Error('Home controller failed.')
              : err,
          );
        },
      });
      // A bare `relavium permissions` on a terminal (ADR-0137 §3, ADR-0140 §1; MVP-11 unit 8): the Home opens with the `/permissions` popup open and
      // ends when it is closed. A popup opens on a host that is mounted (it refuses every open before its gate is bound), so it is asked for
      // once the renderer is ready (`onRendererReady`), not here.
      let permissionsCommandOpened = false;
      const alternateScreen = display.mode === 'alt';
      const interactive = outputMode === 'tui';
      const scheduleUpdates = onHomeReadyForUpdates(
        ownership?.surface.work,
        () =>
          interactive &&
          deps.render === undefined &&
          deps.openPermissions !== true &&
          !homeInputSealed,
        (notice) => notifications.notify(notice, homeAnnouncements, 'updates'),
        () => homeIsClearForSetup() && !hostedRuns.snapshot().active,
      );
      altScreenActive = alternateScreen; // the hatch ports read this lazily (see `terminal()` above)
      popups = createPopupHost({
        history: chordHistory,
        notifications,
        placement: alternateScreen ? 'overlay' : 'replace',
      });
      mouseActive = display.mouse;
      const copyOnSelect = display.copyOnSelect;
      if (ownership !== undefined) {
        if (
          deps.render === undefined &&
          (deps.io.nativeStdin === undefined ||
            deps.io.nativeStdout === undefined ||
            deps.io.nativeStderr === undefined)
        )
          throw new CliError('cli_internal', '');
        ownedMount = new SessionInkMount({
          invocation: ownership.surface.invocation,
          assertEntering: ownership.surface.work.assertAdmitting,
          failure: ownership.surface.work.failure,
          suspendPort,
          stopInput: stopHomeInput,
          drainNative: jobControl.finish,
          ...(deps.render !== undefined
            ? {}
            : {
                input: (() => {
                  if (deps.io.nativeStdin === undefined) throw new CliError('cli_internal', '');
                  return new SessionInkInput({
                    input: deps.io.nativeStdin,
                    invocation: ownership.surface.invocation,
                    failure: ownership.surface.work.failure,
                    acknowledge: (text) => deps.io.writeOutAcknowledged(text),
                  });
                })(),
              }),
        });
      }
      const actualController = controller;
      stopWatchingClaims = actualController.subscribe(writerClaims.prune);
      const inputController: HomeController =
        ownership === undefined
          ? actualController
          : {
              ...actualController,
              handleKey: (char, key) => {
                if (!homeInputSealed) actualController.handleKey(char, key);
              },
              handlePaste: (text) => {
                if (!homeInputSealed) actualController.handlePaste(text);
              },
            };
      let waitingForRoom = false;
      const homeIsClearForSetup = (): boolean =>
        homeClearForFirstRun(actualController.getSnapshot(), popups?.getSnapshot().open === true);
      /** The setup's failure is the Home's: recorded on its owner and rejecting the Home, as every other setup error does. */
      const failSetup = (cause: unknown): void => {
        ownership?.surface.work.failure(cause);
        // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors -- Preserve the owned cause after observing it; ownerless embeddings receive an Error.
        reject(
          ownership === undefined
            ? cause instanceof Error
              ? cause
              : new Error('Provider setup failed.')
            : cause,
        );
      };
      const openAutomaticSetup = (): void => {
        if (
          !providerState.keyless ||
          providerState.connectionIssue === 'unchecked' ||
          !homeIsClearForSetup()
        )
          return;
        automaticSetupStarted = true;
        const operation = () => openProviders('automatic');
        // Admission is synchronous: `enter` throws when the owner has stopped admitting before the Home's input was sealed, and this runs
        // inside a resize listener, where an escaping throw would be an uncaught exception out of the terminal's emit (round 2, B4).
        const started = tryCall(() =>
          ownership === undefined ? operation() : ownership.surface.work.enter(operation),
        );
        if (!started.ok) {
          if (!homeInputSealed) failSetup(started.cause);
          return;
        }
        void started.value.catch(failSetup);
      };
      /**
       * Whether the first-run offer may open now: it opens once, never while it waits for room, never after the Home began leaving, never when
       * the embedding turned it off (`HomeDeps.firstRunSetup: 'off'`), never for a bare `relavium permissions`, which is not a first run: no
       * provider card or key consent may open on top of the screen it came for, and never again once the person skipped it (ADR-0146 §6, the
       * remembered skip read at start-up from the global config: `/providers` and the keyless `Enter` still open it).
       */
      const mayOfferFirstRunSetup = (): boolean =>
        !automaticSetupStarted &&
        !waitingForRoom &&
        !homeInputSealed &&
        deps.firstRunSetup !== 'off' &&
        deps.openPermissions !== true &&
        globalConfig?.preferences?.first_run_setup_skipped !== true;
      /**
       * Below the minimum the card cannot be shown, and the one first-run offer must not be spent on a message that says "Esc cancels"
       * (observed: that `Esc` ended the setup for good, and resizing up did not bring it back). It waits for room, with the offer unspent, and
       * opens once the terminal is large enough (ADR-0146 §6).
       */
      const waitForRoom = (): void => {
        waitingForRoom = true;
        const tryOpen = () => {
          if (homeInputSealed) {
            unsubscribe();
            return;
          }
          if (!nativePromptFits(getSize())) return;
          // Room, but the Home is not clear: the offer stays unspent and waits for the next resize.
          if (!homeIsClearForSetup()) return;
          unsubscribe();
          stopWaitingForRoom = undefined;
          waitingForRoom = false;
          if (mayOfferFirstRunSetup()) openAutomaticSetup();
        };
        const stopResize = subscribeResize(tryOpen);
        // A first read that hit a temporary lock can heal without a resize.
        // Never spend the offer on an unavailable or occupied Home.
        const stopHistory = actualController.getSnapshot().snapshot.unavailable
          ? actualController.subscribe(tryOpen)
          : undefined;
        function unsubscribe() {
          stopResize();
          stopHistory?.();
        }
        stopWaitingForRoom = unsubscribe;
      };
      const props: RootAppProps = {
        nativePrompt: nativePrompt.ui,
        popups,
        notifications,
        inputEnabled: () => !homeInputSealed,
        onRendererReady: (flush) => {
          if (!homeInputSealed) flushVisible = flush;
          scheduleUpdates();
          if (deps.openPermissions === true && !permissionsCommandOpened && !homeInputSealed) {
            permissionsCommandOpened = true;
            // After this commit, so the popup host's gate (bound as the view mounts) is in place when the popup asks to open.
            setImmediate(() => {
              if (!homeInputSealed) actualController.openPermissionsAsCommand();
            });
          }
          if (!mayOfferFirstRunSetup()) return;
          if (nativePromptFits(getSize()) && !actualController.getSnapshot().snapshot.unavailable)
            openAutomaticSetup();
          else waitForRoom();
        },
        onRendererError: (error) => {
          rendererActive = false;
          ownership?.surface.work.failure(error);
          if (ownership === undefined && controller !== undefined)
            void controller.teardownActive().catch(() => undefined);
          reject(error);
        },
        controller: inputController,
        nowMs: now,
        color: deps.global.color,
        getSize,
        subscribeResize,
        // The in-Home chat renders its transcript through the scroll viewport when mounted on the alt screen (Step 4b).
        alternateScreen,
        // `RootApp` attaches ink's `suspendTerminal` here while mounted (2.6.F Step 5d, ADR-0068 §e).
        suspendPort: ownedMount?.port ?? suspendPort,
        // Raw Ink mode delivers Ctrl-Z as a key event, not a process SIGTSTP. Route it into the same coordinator as
        // an external `kill -TSTP`, so both paths release/reclaim terminal state identically.
        onSuspend: () => {
          if (!homeInputSealed) jobControl.requestSuspend();
        },
        // The landing's block switch (Step 5g): absent or `true` draws the block on page 1, `false` the one-line wordmark (`showsLandingBlock`).
        showBanner: config.showBanner,
        // Armed only while the in-Home chat owns the screen (Step 6g). `mouseActive` is the RESOLVED mode
        // (`--no-mouse` / `[preferences].mouse`); when it is off, no port is passed and nothing is ever captured.
        ...(mouseActive
          ? {
              setMouseCapture: (enabled: boolean) => {
                if (enabled && homeInputSealed) return;
                mouseCaptured = enabled; // the hatch ports read this LIVE, like `altScreenActive`
                void writeControl(enabled ? ENABLE_MOUSE : DISABLE_MOUSE);
              },
            }
          : {}),
        // Copy-on-select rides the SAME control-write sink as the alt-buffer + mouse toggles (Step 6). OSC 52 prints
        // nothing and moves no cursor, so writing it mid-frame cannot corrupt ink's line accounting. ABSENT when
        // `[preferences].copy_on_select = false`: the selection still highlights, and `/copy` still copies.
        reviewClipboard: clipboard,
        writeApprovalControl: writeControl,
        ...(copyOnSelect ? { clipboard } : {}),
      };
      const mount = () =>
        deps.render === undefined
          ? render(
              paintRoot(
                withDiagnosticStatus(createElement(RootApp, props), deps.invocation?.diagnostics),
                deps.global.display,
              ),
              {
                ...(ownership === undefined
                  ? {}
                  : {
                      stdin: deps.io.nativeStdin && withoutLegacyMouse(deps.io.nativeStdin),
                      stdout: deps.io.nativeStdout,
                      stderr: deps.io.nativeStderr,
                    }),
                // ink writes the alternate-screen enter without a cursor home: on the alternate screen its stream is ours, which does.
                ...(alternateScreen
                  ? {
                      stdout: homeAfterInkEnter(
                        ownership === undefined
                          ? process.stdout
                          : (deps.io.nativeStdout ?? process.stdout),
                      ),
                    }
                  : {}),
                exitOnCtrlC: false, // the controller drives Ctrl-C, not ink's process.exit
                patchConsole: false,
                maxFps: Math.max(1, Math.round(1000 / FRAME_MS)),
                ...(interactive ? { kittyKeyboard: CHAT_KEYBOARD_OPTIONS } : {}),
                // Share Relavium's output policy rather than Ink's different ambient CI predicate.
                // Noninteractive Ink buffers dynamic notices until unmount, too late for disclosure.
                interactive,
                // ADR-0068 §e: mount the alternate screen only when resolved to 'alt' (TTY + opt-in). ink 7 handles the
                // DECSET-1049 enter/exit; `false` is a no-op (the inline default), so machine/opt-out paths are untouched.
                alternateScreen,
              },
            )
          : deps.render(props, { alternateScreen, interactive });
      confinementCheck ??= setImmediate(() => void homeConfinement.warm());
      instance = ownedMount === undefined ? mount() : ownedMount.acquire(mount);
      void (ownedMount?.exited ?? instance.waitUntilExit()).then(
        () => {
          rendererActive = false;
          if (ownership === undefined && controller !== undefined)
            void controller.teardownActive().catch(() => undefined);
          resolve(EXIT_CODES.success);
        },
        (err: unknown) => {
          rendererActive = false;
          ownership?.surface.work.failure(err);
          if (ownership === undefined && controller !== undefined)
            void controller.teardownActive().catch(() => undefined);
          // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors -- Preserve the owned native renderer rejection after observing it.
          reject(
            ownership === undefined
              ? err instanceof Error
                ? err
                : new Error('Home renderer failed.')
              : err,
          );
        },
      );
      // Mouse reporting is armed by `RootApp` as the in-Home CHAT takes the screen (`setMouseCapture`), not here:
      // capturing it for the whole Home stripped the landing of the emulator's native selection and gave nothing back
      // (2.6.F Step 6g). Disabled on EVERY teardown path below — the `DISABLE_MOUSE` writes are unconditional there
      // (a no-op when it was never enabled, like DISABLE_BRACKETED_PASTE).
    });
  } catch (cause) {
    ownership?.surface.work.failure(cause);
    throw cause;
  } finally {
    if (confinementCheck !== undefined) clearImmediate(confinementCheck);
    stopWaitingForRoom?.();
    promptFlow.cancel();
    notesPopupWork.seal();
    if (ownership !== undefined) {
      stopHomeInput();
      ownership.releaseViews();
      // Start every independent cleanup before awaiting any actual native acknowledgement.
      const closing = [
        homeConfinement.close(),
        ownedMount?.close() ?? Promise.resolve(),
        ownedJob?.close() ?? Promise.resolve(),
        ownership.hosts.close(),
        // Landing Notes work belongs to the surface and can settle after the mounted hosts.
        notesPopupWork.done,
        // A hosted leg is cancelled and joined here, while the shared connection it writes to is still open: the
        // surface closes that connection only after every one of these has settled (ADR-0139 §6).
        runHost?.close() ?? Promise.resolve(),
      ];
      // Every cleanup is awaited whether or not a sibling failed: `Promise.all` would reject at the first failure and could skip the
      // retention below while the run host's own close is still running.
      const closed = await Promise.allSettled(closing);
      // A leg the host gave up on may still be writing to the shared connection, which the surface's database tail would close under it:
      // keep the handle open for the process's exit, which the leg's armed finite-exit bound brings (ADR-0139 §6), as the unowned path does.
      if (runHost?.abandoned === true || privateExits.abandoned) ownership.retainStore();
      // The invocation owns the database tail. Release parked claims after
      // the hosts drain, while we can still verify the final resume hint.
      finishHistory();
      // Every cleanup has settled by now, so this only reports the first failure, once the retention above is decided.
      if (closed.some((result) => result.status === 'rejected')) await Promise.all(closing);
      if (ownership.surface.invocation.registry.budget.remainingMs() !== 0) {
        let restored = false;
        try {
          await controls?.write(DISABLE_BRACKETED_PASTE + DISABLE_MOUSE + SHOW_CURSOR);
          await controls?.close();
          setupView?.release();
          restored = true;
        } catch (cause) {
          ownership.surface.work.cleanupUncertain(cause);
        }
        // Host close joined every actual producer before this point. The surface's entered
        // root owns this captured stderr ACK after Ink/input/control restoration, never a host notifier.
        if (restored) await flushEffectAttention();
      }
    } else {
      rendererActive = false;
      flushVisible = undefined;
      // The clean-exit / error / INIT-FAULT path (NOT the signal path, which exits the process directly): undo the
      // terminal state, reclaim a live session, and close the shared db ONCE. The terminal restore swallows its own
      // throw, so it neither turns a clean exit into a failure nor skips the teardown + close below — a faulty
      // terminal can never leak the session or the db handle.
      unsubscribeSignals?.();
      unsubscribeProcessExit?.();
      disposeJobControl?.();
      restoreTerminalControls();
      await controller?.teardownActive().catch(() => undefined); // always reclaim a live session
      // A hosted leg (only an injected host can have one here: a Home with no invocation registers no owner) is
      // joined BEFORE the shared db closes, as in the owned path.
      await runHost?.close().catch(() => undefined);
      await homeConfinement.close();
      await notesPopupWork.done;
      if (unmounted && pasteDisabled && mouseDisabled) await flushEffectAttention();
      // Always close the shared db, except under a leg `close` gave up on: it may still be writing to it, so the handle is left to the
      // process's exit, which the leg's armed finite-exit bound brings (ADR-0139 §6).
      if (runHost?.abandoned !== true && !privateExits.abandoned) closeDb();
    }
    nativePrompt.ui.dispose();
    popups?.dispose();
    stopWatchingRestarts();
    notifications.dispose();
    ownership?.surface.work.signal.removeEventListener('abort', stopProviderSetup);
    if (
      lastSavedSessionId !== undefined &&
      ownership?.surface.invocation.registry.termination === undefined
    ) {
      if (ownership === undefined) deps.io.writeOut(resumeHint(lastSavedSessionId));
      else {
        ownership.surface.work.assertAdmitting();
        await deps.io.writeOutAcknowledged(resumeHint(lastSavedSessionId));
      }
    }
    // What the Home owes the person about a hosted run, once the screen is restored (ADR-0139 §6): one plain line for the leg that ended
    // with a safety fact (it also set the exit code) and one for a leg it had to abandon, each naming the run and the shell remedy.
    for (const fact of [...(runHost?.exitFacts() ?? []), ...privateExits.facts()]) {
      const line = `${fact.line}\n`;
      if (ownership === undefined) deps.io.writeOut(line);
      else if (ownership.surface.invocation.registry.termination === undefined) {
        ownership.surface.work.assertAdmitting();
        await deps.io.writeOutAcknowledged(line);
      } else {
        // An abandoned leg armed the finite-exit bound, so the process is ending: the acknowledged channel is closed to new work, and
        // a plain best-effort write is all that is left to say it with.
        try {
          deps.io.writeErr(line);
        } catch {
          // the line is advice; the exit code carries the fact
        }
      }
    }
  }
  if (effectAttentionDeliveryFailure !== undefined) throw effectAttentionDeliveryFailure;
  return result;
}
