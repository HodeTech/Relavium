import { classified, CLI_FAILURE_SITE, incident, propagateFailure } from '../diagnostics/source.js';
import { diagnosticsAccess } from '../diagnostics/entry.js';

import { savedChatActions } from '../home/saved-chat-actions.js';
import { freshTitleGeneration, titleOperator } from '../chat/title-operator.js';
import { liveTitles } from '../chat/title-live.js';
import { runWorkerCommand } from '../delegation/operator-command.js';
import { workerCommand, renameArgument, isSlashCommandLine } from './slash-line.js';
import { editChatName, liveRenamePopup } from '../chat/rename.js';
import { readChatBudget, seedMeter, USAGE_HOLD } from '../render/usage-summary.js';
import { keyToken } from '../render/tui/legend.js';
import { startDisplay } from '../render/surface-display.js';
import { transcriptBoundFor } from '../chat/terminal-state.js';
export { transcriptBoundFor } from '../chat/terminal-state.js';
import { textPerspectiveTurnOptions } from '../chat/text-perspective-turn.js';
import { repeatQuestions } from '../authoring/repeat-question.js';
import {
  createAuthoringPort,
  prepareForegroundDraft,
  runDraftSampleFlow,
  runAuthoringFlow,
  type AuthoringPort,
} from '../authoring/flow.js';
import {
  directAuthoringRequest,
  directDraftSample,
  reviewCurrentDraftRequest,
  type DirectAuthoringRequest,
} from '../authoring/direct-request.js';
import { launchStandaloneDraft, launchStandaloneWorkflow } from '../authoring/standalone-launch.js';
import { canTestDraft } from '../authoring/draft-sample.js';
import type { ArtifactDraft, DraftHostOptions, SavedDraft } from '../authoring/draft.js';
import type { ProjectConfinementObservation } from '../engine/tool-host/confinement/macos-current-project.js';
import { homedir } from 'node:os';
import type { NotesExportAttention } from '../notes/notices.js';
import type { SubmittedNoteSource } from '../notes/quote-sources.js';
import {
  createPermissionsPort,
  NOT_AVAILABLE as PERMISSIONS_NOT_AVAILABLE,
  type SessionCommandApprovals,
} from '../permissions/chat-permissions.js';
import type { LocalDbNoticeContext } from '../db/checkpoint-notice.js';
import { boundAgentView, type BoundAgentView } from '../chat/bound-agent-view.js';
import { blockedReply, limitSource, replyProgress } from '../render/tui/chat-recovery.js';
import {
  sessionJsonEvent,
  ownSessionOutput,
  ownSessionSubscriber,
} from '../chat/session-presentation.js';
import { SessionChatTerminal } from '../chat/session-chat-terminal.js';
import type { SessionInkMount } from '../chat/session-ink-mount.js';
import { readStartupDefault } from '../chat/startup-default.js';
import { entryModelCandidates, resolveEntryModel } from './chat-entry-model.js';
import { PLAIN_SESSION_EXPORT_NOTICE } from './plain-export-notice.js';
import { drivePrint, readPrintPrompt } from './chat-print.js';
import { flowLine } from '../render/tui/flow-text.js';
import { discardedQueueNotice, type QueuedTurnAdmission } from '../render/tui/queue-host.js';
import { pauseQueue, type QueueState } from '../render/tui/type-ahead-queue.js';
import type { StartupDefaultOutcome } from '../popups/settings-port.js';
import { createOperatorSettingsPort } from '../popups/operator-settings-port.js';
import { publishModePreference } from '../chat/mode-preference-publication.js';
import { createNativeFlushPort, NativeHostUnavailableError } from '../chat/native-flush-port.js';
import { activateStartingModeHint } from '../chat/starting-mode-hint.js';
import {
  createNativePromptChannel,
  type NativePromptFlow,
  type NativePromptUi,
} from '../render/tui/native-prompt-channel.js';
import type { CliInvocation } from '../process/invocation.js';
import type { SessionWorkOwner } from '../chat/session-work-owner.js';
import type { SessionHostOwner } from '../chat/session-host-owner.js';
import type { OwnedMacosAttachment } from '../engine/tool-host/confinement/macos-managed-attachment.js';
import { SessionChatLifetime } from '../chat/session-chat-lifetime.js';
import {
  createNativeProcessController,
  nativeProcessesForInvocation,
  type NativeProcessController,
} from '../process/native-process-owner.js';
import { randomUUID } from 'node:crypto';
import { PrivateExitReport } from '../authoring/private-delivery.js';
import { integrationHost, type IntegrationPilot } from '../chat/integration-host.js';
import { ReleaseHost, type ReleasePilot } from '../chat/release-host.js';
import { ComparisonHost } from '../chat/comparison-host.js';
import type { PrivateWorkOptions } from '../authoring/private-work.js';
import { resumeHint, visibleResumeTarget } from '../chat/resume-hint.js';
import { sessionWriterClaims } from '../history/session-writer.js';
import { resolveChatAgentSource } from '../chat/agent-source.js';
import { resumeIntro } from '../chat/resume-intro.js';
import { realpathSync } from 'node:fs';
import { isAbsolute } from 'node:path';
import { withSessionReadline } from '../chat/session-readline.js';
import {
  applyStandaloneDefault,
  type PrepareStandaloneProviders,
} from './standalone-provider-setup.js';

import {
  BUILTIN_TOOL_IDS,
  type SessionHandle,
  type SessionStreamHandleEvent,
  type UserCommandOutcome,
} from '@relavium/core';
import { authoredChatName, safeChatTitle } from '../chat/session-title.js';
import {
  createChatNameStore,
  createActiveContextStore,
  createApprovalDecisionStore,
  createEffectJournalPort,
  createEffectJournalStore,
  createSessionUsageStore,
  createRouteSpendStore,
} from '@relavium/db';
import { batchApprovalDecisions } from '../chat/approval-decision-log.js';
import { catalogModel, type ProviderId } from '@relavium/llm';
import {
  type AbortSignalLike,
  AUTO_RISKS_VERSION,
  REASONING_EFFORTS,
  isBuiltInLlmProviderId,
  scopedRefusalNotice,
  noChargeNotice,
  responseProtocolNotice,
  type AgentSessionRecord,
  type Memory,
  type ReasoningEffort,
} from '@relavium/shared';
import {
  exportedTarget,
  exportSessionToProject,
  prepareSessionExport,
  SESSION_EXPORT_REVIEW_NOTICE,
  SESSION_EXPORT_REVIEW_CARD,
  type ExportToProjectOptions,
} from '../chat/export.js';
import { sourceLabel } from '../process/source-label.js';
import { createConsentGate } from '../engine/mcp-consent-gate.js';
import { captureChatAccess } from '../mcp/chat-access.js';
import { createConsentPrompter } from '../mcp/consent-prompt.js';
import { createOwnedSessionConsentGate } from '../chat/session-consent.js';
import { formatDoctorReport, runDoctorChecks, type DoctorProbes } from '../chat/doctor.js';
import type { DoctorPort } from '../popups/doctor-port.js';
import type { Announce } from '../popups/notifications.js';
import type {
  OnBudgetPause,
  ReportMembers,
  ReportsPort,
  WorkflowsReading,
} from '../popups/report-port.js';
import {
  approvalWriteNotice,
  createContextPort,
  MEMORY_OFF_CONTEXT,
  skillWithdrawal,
} from '../popups/context-port.js';
import {
  createSkillImportPort,
  parseSkillInvocation,
  skillInvocationFromLine,
  availableSkillLines,
  inventorySkill,
  type SkillPopupRow,
  type SkillsPort,
} from '../popups/skills-port.js';
import { activeSource } from '../skills/active.js';
import {
  effortAnnouncement,
  type ModelsSettingsPort,
  type SettingsMembers,
  type SettingsPort,
  type ModelChoice,
} from '../popups/settings-port.js';
import { replyNotice } from '../chat/reply-state.js';
import { releaseHeldEstimates } from '../chat/cost-release.js';
import {
  announcesEffect,
  modeChangedNotice,
  MODE_NOT_RECORDED_NOTICE,
  widensAuthority,
} from '../chat/mode-effects.js';
import { CHAT_KEYS } from '../render/tui/chat-keys.js';
import { assembleDoctorProbes } from '../chat/doctor-host.js';
import {
  catalogNotice,
  NO_PROJECT_NOTICE,
  clearedNotice,
  compactionNotice,
  manualCompactionHeading,
  COMPACTION_UNKNOWN_WINDOW_NOTICE,
  costNotice,
  receiptReviewLines,
  type CostPresentation,
  modelSwitchNotice,
  TOOL_REFRESH_NOTICE,
  trimNotice,
} from '../chat/repl-info.js';
import {
  readWorkflowNames,
  discoverCatalog,
  type CatalogEntry,
  type CatalogKind,
} from '../workflows/catalog.js';
import {
  formatReplHelp,
  homeOnlyPointer,
  REPL_COMMANDS_BY_NAME,
  type CommandListSurface,
  type ReplCommand,
  type ReplCommandContext,
} from './repl-commands.js';

import {
  CHAT_MODES,
  MODE_DESCRIPTION,
  MODE_LABEL,
  governedToolIds,
  modeAdvertisement,
  nextMode,
  nonInteractiveApprovalPrompt,
  parseMode,
  type ApprovalPrompt,
  type ApprovalDecisionLog,
  type ChatMode,
} from '../chat/chat-mode.js';
import type { WorkflowRunRequest } from '../authoring/workflow-tool.js';
import {
  applyChatMode,
  makeChatModeEnv,
  type ChatModePolicyOptions,
} from '../chat/chat-mode-host.js';
import {
  createReviewerControl,
  reviewerFactsOf,
  type ReviewerControl,
} from '../chat/reviewer-control.js';
import { showReviewerRisk, reviewerCostLine } from '../chat/reviewer-surfaces.js';
import {
  AUTO_NEEDS_ACCEPTANCE_NOTICE,
  AUTO_UNREADABLE_NOTICE,
  AUTO_WITHDRAWN_NOTICE,
} from '../chat/auto-risks-text.js';
import {
  effortRejectedNote,
  effortRowLabel,
  effortTiersFor,
  effortUnavailableNote,
  onceEffortNotice,
  projectEffortToRow,
} from '../chat/effort-notice.js';
import {
  createSessionPersister,
  makeCatalogIdResolver,
  type SessionPersister,
  type TurnReceipt,
} from '../chat/persister.js';
import {
  ABORTED_EFFECT_ATTENTION_NOTICE,
  buildChatSession,
  buildResumedChatSession,
  swapAgentModel,
  type BuildChatSessionOptions,
  type BuiltChatSession,
  type BuiltResumedChatSession,
  type ChatBudgetWarning,
} from '../chat/session-host.js';
import { findProjectConfigDir, globalConfigDir } from '../config/paths.js';
import {
  applyProjectModelDefault,
  modelScopeDefaults,
  saveProjectModelDefault,
  readProjectModelDefault,
} from '../config/project-model-default.js';
import {
  createDelegationPort,
  type DelegationHostHandle,
  type DelegationPort,
} from '../delegation/port.js';
import { createDelegationsActivityPort } from '../home/hosted-activity.js';
import { activityWithHistory } from '../home/activity-history.js';
import { loadSessionActivitySafe, createActivityJournal } from '../chat/session-activity.js';
import {
  DelegationHost,
  type DelegatedOutcome,
  type DelegatedQuestion,
  type DelegationSessionFactory,
} from '../delegation/host.js';
import { ProjectMemory } from '../chat/adaptive-memory.js';
import { AdaptiveProject } from '../chat/adaptive-project.js';
import { adaptiveIntent } from '../chat/adaptive-intent.js';
import { WorkerChoices, choiceRequiresPricing } from '../delegation/worker-choices.js';
import { delegationLimits } from '../delegation/driver-limits.js';
import { createDelegationSessionFactory } from '../delegation/session.js';
import {
  REQUEST_CONTEXT_FAULT_NOTICE,
  type ChatRequestContext,
} from '../chat/request-context-port.js';
import type { ChatUndo } from '../undo/session.js';
import { intentLabels, ReportSelection, type ReportTurn } from '../delegation/report-selection.js';
import { returnOrigin, WorkerInbox } from '../delegation/delivery-batch.js';
import { workerNotices } from '../delegation/worker-notices.js';
import { budgetAdmissionError } from '../config/errors.js';
import { faultForTranscript } from '../config/config-error-text.js';
import { preparePermissionState } from '../engine/tool-host/fs-native-metadata.js';
import { IGNORED_DOMAINS, loadInitialChatConfig } from '../chat/chat-http.js';
import {
  loadChatBudgetConfig,
  loadResolvedConfig,
  resolveHomeDir,
  type LoadedConfig,
} from '../config/load.js';
import {
  chatDriverPreferenceFields,
  describeBudget,
  titleBudget,
  requiresVerifiedChatPricing,
  type ResolvedChatConfig,
} from '../config/resolve.js';
import { autoRisksMemberOf } from '../chat/auto-risks-store.js';
import {
  createStartingModeRuntime,
  startingModeConfigObserver,
  type StartingModeRuntime,
} from '../chat/starting-mode.js';
import type { AutoRisksMember } from '../chat/auto-risks-text.js';
import type { AutoAcceptance } from '../chat/auto-acceptance.js';
import {
  runSessionPicker,
  sameSelectedChat,
  type SessionPickerMemory,
} from '../home/session-picker.js';
import { prepareRestoredHistory, retryRestoredHistory } from '../chat/restore-history.js';
import { admitFsInvocation, admitChatFsPolicy } from '../engine/tool-host/fs-admission.js';
import type { FsPathPolicy } from '../engine/tool-host/fs-policy.js';
import { reconcileResumedSessionEffects, type NoticeFlush } from '../engine/effect-retention.js';
import { createModelCatalogPort, type ModelCatalogPort } from '../engine/model-catalog-port.js';
import { assembleToolEnv } from '../engine/tool-host/assemble.js';
import { loadUserPricingOverlay, readUserPricingOverlay } from '../engine/pricing-overlay.js';
import { mcpSkippedLines, surfaceMcpSkipped } from '../engine/mcp-servers.js';
import {
  createProviderResolver,
  retainConnection,
  bindSessionModelDeployment,
  missingKeyMessage,
  providerDisplayName,
  providerHasKey,
  unavailableProviderMessage,
  type ProviderResolver,
} from '../engine/providers.js';
import { bindSessionDestinations, unavailableSessionEntry } from '../chat/session-model-plan.js';
import {
  loadSessionSpendSnapshot,
  readNativeCreditSpending,
} from '../providers/route-spend-replay.js';
import {
  createChatDefaultModelWriter,
  saveDefaultModel,
  type DefaultModelSaveOptions,
} from '../chat/default-model-save.js';
import {
  openSessionStore,
  sessionWriterFor,
  type OpenedSessionStore,
} from '../history/session-open.js';
import { CliError, toUserFacing } from '../process/errors.js';
import { acknowledgeWrite, type CliIo } from '../process/io.js';
import { closeDelegationsQuietly, closeQuietly, warnTeardown } from '../process/close-quietly.js';
import type { GlobalOptions } from '../process/options.js';
import { EXIT_CODES, type ExitCode } from '../process/exit-codes.js';
import { showPlainChatHint } from '../process/terminal-display.js';
import { detectOutputMode, isCiEnv, isInteractiveTerminal } from '../process/output-mode.js';
import { createAltScreenController, type AltScreenController } from '../render/alt-screen.js';
import { displayRoots } from '../render/display-roots.js';
import { displayPath, formatUsdExact, type DisplayPathRoots } from '../render/notation.js';
import { flowText } from '../render/tui/flow-text.js';
import type { NoticeSurface } from '../render/notice-surface.js';
import { chatSurfaceOf, noticeSurfaceOf, type Surface } from '../render/surface.js';
import { KEY_SHAPED_COMMAND_NOTICE, looksLikeProviderKey } from '../render/provider-key-shape.js';
import { nodeCreateTempDocument, createNodeSpawnEditor, resolveEditor } from '../render/editor.js';
import {
  createHatches,
  hoistedTerminal,
  inertHatchPorts,
  type HatchDeps,
  type Hatches,
} from '../render/hatches.js';
import { nodeWaitForContinue, nodeWriteOut } from '../render/scrollback.js';
import { resolveCopyOnSelect, resolveMouseMode, resolveRenderMode } from '../render/render-mode.js';
import {
  type NoticeHeading,
  type TranscriptEntry,
  type TranscriptBound,
  type SessionViewSeed,
} from '../render/tui/session-view-model.js';
import { copyToClipboard, type ClipboardWriter } from '../render/clipboard.js';
import {
  createSuspendPort,
  defaultJobControlLifecycle,
  suspendFullScreen,
  wireJobControl,
  type JobControlLifecycle,
  type SuspendPort,
} from '../render/suspend.js';
import { DISABLE_BRACKETED_PASTE } from '../render/tui/home-input.js';
import { MODE_CHANGE_RUNNING_NOTICE } from '../render/tui/chat-input.js';
import {
  errorRecoveryHint,
  contextOverflowRemedy,
  formatManagedCommandAttention,
  formatToolCall,
  projectDenialExplanation,
  providerLimitNotice,
  providerRejectionNotice,
} from '../render/tui/chat-projection.js';
import {
  redactSourceExcerpt,
  sanitizeInline,
  stripTerminalControls,
  sanitizeUntrustedInline,
  stringifyJsonLine,
} from '../render/sanitize.js';
import { agentNotice } from '../chat/agent-notice.js';
import { createChatStore, type ChatStoreController } from '../render/tui/chat-store.js';
import { withGlyphForm } from '../render/tui/glyphs.js';
import { askUserOption, createAskUserPort } from '../chat/ask-user-port.js';
import {
  assertInstructionFlags,
  instructionsOptionFor,
  type InstructionFlags,
} from '../instructions/options.js';
import { createMentionReader, type MentionReader } from '../render/tui/mention.js';
import { createMcpSecretResolver, type McpSecretResolver } from '../secrets/mcp-secret.js';
import { instructionDisplayPath } from '../render/tui/instruction-consent-card.js';
import { NESTED_NOT_OFFERED_NOTICE, nestedDeferredNotice } from '../chat/instruction-session.js';

/**
 * `relavium chat` (2.M) — the agent-first interactive REPL over `@relavium/core`'s `AgentSession`. It binds
 * one agent for the session lifetime, streams each turn, and durably persists the session (resumable via the
 * 2.N `chat-resume`). Framework-free — NO commander/ink import: the loop drives an injected {@link ChatDriver}
 * (the TTY ink renderer or the plain non-TTY line loop) over one core, so the same logic powers both surfaces
 * and is e2e-testable headlessly. `/exit` (and `/cancel`, and an input-stream EOF) end the session with the
 * canonical **exit code 4**. Pre-session faults (config / unknown agent) throw a typed `CliError` (exit 2).
 */

export interface ChatCommandArgs extends InstructionFlags {
  /** `--agent <ref>` (path or bare id); `undefined` ⇒ the built-in default agent over `[chat].default_model`. */
  readonly agent: string | undefined;
  readonly model?: string;
  readonly provider?: ProviderId;
  readonly route?: string;
  readonly print?: string;
  /** `--mode` of a one-shot run (ADR-0174 §3.5): absent or `ask` is the read-only turn; `auto` acts on its own with every hard stop refused. */
  readonly mode?: 'ask' | 'auto';
  /** `--accept-auto-risks <n>`: this build's version, acknowledged for this run only. Never written. */
  readonly acceptAutoRisks?: number;
}

/**
 * A mid-session model-switch target ([ADR-0059](../../../../docs/decisions/0059-cli-mid-session-model-reseat.md)):
 * the picked model + its provider. The reseat rebuilds the session bound to this model (dropping the original
 * `fallback_chain`), carrying the text-only transcript + cumulative cost/turns. Both fields come from the picker's
 * chosen `ModelCatalogEntry`, so the provider is authoritative (never re-inferred from the id).
 */
export interface ReseatTarget {
  readonly recoverTools?: true;
  readonly refreshTools?: import('../chat/starting-mode.js').RefreshMode;
  readonly modelId: string;
  readonly provider: ProviderId;
  readonly reapplyConnection?: true;
  readonly connectionCurrent?: () => boolean;
  readonly deployment?: import('@relavium/shared/provider-definition').ReviewedModelDeployment;
  /**
   * The reasoning-effort tier the picker's effort sub-step chose ([ADR-0066](../../../../docs/decisions/0066-normalized-reasoning-effort-control.md)),
   * bound onto the reseated agent. Present only when the picked model supports reasoning; absent ⇒ the reseat drops
   * any prior tier (a non-reasoning target can't use one). Threaded verbatim to {@link swapAgentModel}.
   */
  readonly reasoningEffort?: ReasoningEffort;
}

/**
 * WHY a chat driver's input loop ended (ADR-0062 §7 · [ADR-0059](../../../../docs/decisions/0059-cli-mid-session-model-reseat.md)):
 * `'exit'` (`/exit`, `/cancel`, or an input EOF), `'clear'` (`/clear`, TTY-interactive only — swap in a FRESH
 * session), or `'reseat'` (a `/models` model switch, TTY-interactive only — swap in a NEW-model session carrying the
 * transcript). Both interactive gates keep this at `'exit'` under `--json`/plain (one machine stream stays one
 * session lifecycle, ADR-0049).
 */
export type ChatStopReason = 'exit' | 'clear' | 'reseat';

/**
 * The catalog port the chat's `/models` popup (ADR-0148 §3, §6; the reseat of ADR-0059) reads — the SHARED load/refresh trio
 * ({@link ModelCatalogPort}) plus the session's currently-bound model. Built per session so `boundModel` reflects a reseat's switched
 * model. Interactive (TTY) sessions only.
 */
export interface ChatModelsPort extends ModelCatalogPort {
  readonly boundModel: string;
  /**
   * Save a model (and its tier) as the default of NEW chats, the popup's `New chats` (ADR-0063 §1, ADR-0066 §6): the same
   * `prepareGlobalPreferences` + visible-card publication as the Home's `HomeModelsPort.writeDefault` (`createChatDefaultModelWriter`).
   * Attached by the driver that owns the chat's native prompt (`driveOneSession`); absent ⇒ the chat has no card to disclose a rewrite on,
   * and the popup offers no `New chats`.
   */
  readonly writeDefault?: (
    modelId: string,
    provider: ProviderId,
    reasoningEffort?: ReasoningEffort,
    deployment?: ModelChoice['deployment'],
    assertCurrent?: () => void,
  ) => Promise<{ readonly durability: 'confirmed' | 'unconfirmed' }>;
}

/** Assemble a {@link ChatModelsPort} over the session's shared db + provider resolver (the catalog the Home picker
 *  also reads) plus the bound model — the one place the chat reseat picker's port is wired. The picker's current
 *  effort (the effort sub-list's ✓ / footer) reads the live chat store (ADR-0066), not the port, so a no-reseat
 *  `/effort` change is reflected without rebuilding the port. */
function buildChatModelsPort(
  opened: OpenedSessionStore,
  providers: ProviderResolver,
  boundModel: string,
  homeDir: string,
  now: () => number,
  uuid: () => string,
  chat: ResolvedChatConfig,
  workOwner?: SessionWorkOwner,
): ChatModelsPort {
  return {
    ...createModelCatalogPort({
      db: opened.db,
      providers,
      directory: globalConfigDir(homeDir),
      requiresVerifiedPricing: () => requiresVerifiedChatPricing(chat),
      now,
      uuid,
      ...(workOwner === undefined ? {} : { workOwner }),
    }),
    boundModel,
  };
}

/**
 * The `/models` member of a chat's settings port (ADR-0148 §3, §6): the session's half, built from what the session holds (its bound model
 * and provider, its tier, its tier setter) and its catalog port (`picker`: the catalog, its refreshes and the default's writer when the
 * driver attached one). The switch of `This chat` is the host's (`bindModelSwitch`), never this. `undefined` without a catalog port (a
 * plain, `--json` or one-shot chat, and the chat the Home hosts, whose member is the Home controller's).
 */
function chatModelsSettings(
  picker: ChatModelsPort | undefined,
  built: Pick<
    BuiltChatSession,
    'agent' | 'notes' | 'context' | 'boundToolSupport' | 'connectionNotice' | 'wiredTools'
  >,
  store: Pick<ChatStoreController, 'getSnapshot'>,
  setEffort: (effort: ReasoningEffort) => void,
  save: Omit<DefaultModelSaveOptions, 'write'>,
  readDefaults: NonNullable<ModelsSettingsPort['readDefaults']>,
  saveProjectDefault?: ModelsSettingsPort['saveProjectDefault'],
): ModelsSettingsPort | undefined {
  if (picker === undefined) return undefined;
  const write = picker.writeDefault;

  return {
    scope: 'chat',
    load: picker.load,
    refreshIfStale: picker.refreshIfStale,
    refresh: picker.refresh,
    inspectPrice: picker.inspectPrice,
    changePreference: picker.changePreference,
    current: () => built.agent.model,
    currentProvider: () => built.agent.provider,
    endpointKind: picker.endpointKind,
    captureConnection: picker.captureConnection,
    currentDeployment: () => built.context.modelDeployment,
    toolFreeReseat: built.context.builtInChat !== true && built.wiredTools?.length === 0,
    boundToolSupport: built.boundToolSupport,
    connectionNeedsReapply: built.connectionNotice !== undefined,
    currentEffort: () => store.getSnapshot().reasoningEffort,
    readDefaults,
    providerName: providerDisplayName,
    notesForThisChat: () => built.notes?.modelContextEnabled === true,
    ...(saveProjectDefault === undefined ? {} : { saveProjectDefault }),
    setEffort,
    ...(write === undefined
      ? {}
      : {
          saveDefault: (choice, assertCurrent) =>
            saveDefaultModel(
              {
                ...save,
                write: (model, provider, effort, deployment) =>
                  write(model, provider, effort, deployment, assertCurrent),
              },
              choice,
            ),
        }),
  };
}

/**
 * The wiring a stand-alone chat's line handler is built over, its catalog port given the writer of the default of new chats
 * (`createChatDefaultModelWriter`) over THIS chat's native prompt: attached here because the native channel is the driver's. A chat with
 * no native channel (non-interactive, or no starting-mode runtime) keeps its port as it is, with no writer.
 */
function withDefaultModelWriter<W extends Pick<ReplWiring, 'modelCatalog' | 'startingModes'>>(
  wiring: W,
  cwd: string,
  native: { readonly flow: NativePromptFlow; readonly ui: NativePromptUi } | undefined,
  mounted: (signal: AbortSignal) => Promise<NoticeFlush>,
  assertAdmitting: () => void,
): W {
  const picker = wiring.modelCatalog;
  const runtime = wiring.startingModes;
  if (picker === undefined || runtime === undefined || native === undefined) return wiring;
  return {
    ...wiring,
    modelCatalog: {
      ...picker,
      writeDefault: createChatDefaultModelWriter({
        runtime,
        cwd,
        flow: native.flow,
        ui: native.ui,
        mounted,
        assertAdmitting,
      }),
    },
  };
}

/** What an interactive driver receives — the command core's seam, so a driver never touches the session directly. */
export interface ChatDriveContext {
  readonly modePrompt?: {
    readonly ui: NativePromptUi;
    readonly ready: (flush: NoticeFlush) => void;
  };
  /** Actual host lifetime, present on owned production construction paths. */
  readonly workOwner?: SessionWorkOwner;
  /** Join the current native job-control binding before this mount's final unmount. */
  readonly finishJobControl?: () => Promise<void>;
  readonly adoptTerminalMount?: (mount: SessionInkMount) => void;
  readonly subscribeInterrupt?: (listener: () => void) => () => void;
  /**
   * Open the session — call this AS THE FIRST ACT inside the driver, AFTER it has wired its stream
   * subscription, so the synchronous `session:started` (which carries the model) is observed, not raced.
   */
  readonly startSession: () => void;
  /** Called once after the notice surface is mounted/ready, before accepting input. The driver owns activity
   *  through teardown and revalidates it after a synchronous notice-triggered exit or swap. */
  readonly onActivated?: (
    isActive: () => boolean,
    flushNotice?: NoticeFlush,
  ) => void | Promise<void>;
  /** Handle one line of user input (a slash command or a chat message). Awaits the turn for a message. */
  readonly processLine: (
    line: string,
    display?: string,
    source?: SubmittedNoteSource,
    admit?: QueuedTurnAdmission,
    onPause?: OnBudgetPause,
  ) => Promise<void>;
  /** `true` once `/exit` or `/cancel` (or `/clear`, or a `/models` reseat) has run — the driver stops reading input. */
  readonly shouldStop: () => boolean;
  /**
   * WHY the driver's input loop ended (ADR-0062 §7 · [ADR-0059](../../../../docs/decisions/0059-cli-mid-session-model-reseat.md))
   * — `'exit'` (`/exit`, `/cancel`, or an input EOF), `'clear'` (`/clear`, TTY-interactive only), or `'reseat'`
   * (a `/models` mid-session model switch, TTY-interactive only). The driver returns `{ kind: ctx.stopReason() }`;
   * the standalone re-drive loop ({@link runReplLoop}) reads a `'clear'` to swap in a FRESH session and a `'reseat'`
   * to swap in a NEW-model session carrying the transcript. Both interactive gates keep `stopReason()` at `'exit'`
   * under `--json` / plain non-TTY, so those drivers only ever return `'exit'`.
   */
  readonly stopReason: () => ChatStopReason;
  /**
   * Switch the bound model mid-session (ADR-0059) — the `/models` popup's `This chat` reaches it through the host's switch
   * (`bindModelSwitch`). It signals a host-side reseat (a new instance bound to `target`), so like `/clear` it sets the stop state; the
   * driver then ends and {@link runReplLoop} rebuilds. Absent on a non-interactive driver (plain/`--json`), where a live reseat
   * is unavailable — one machine stream is one session lifecycle (ADR-0049), exactly as `/clear` is gated off there.
   */
  readonly onReseat?: (target: ReseatTarget) => void;
  /** The view of the agent this session is bound to ([ADR-0140](../../../../docs/decisions/0140-management-browsers-the-run-drill-down-and-the-durable-run-detail.md)
   *  §3), made afresh on every call: the same function `reports.agent` hands the `/agent` popup, kept for a driver (and its tests) that reads it
   *  directly (only tests read it: the production hosts take the view through `reports.agent`). Present on an interactive (TTY, non-`--json`)
   *  driver only. */
  readonly boundAgent?: () => BoundAgentView;
  /** The live session stream (the driver renders it: ink reduces it into the store; plain prints it). */
  readonly handle: SessionHandle;
  /** The view store the ink renderer projects (`apply` already wired by the ink driver). */
  readonly store: ChatStoreController;
  readonly io: CliIo;
  readonly global: GlobalOptions;
  /** `[preferences].alt_screen` (2.6.F, ADR-0068 §e) — the config opt-in for the full-screen renderer. Only the ink
   *  driver (`driveInk`) reads it, resolving the effective mode via `resolveRenderMode` (flag → this → phase
   *  default); the plain / `--json` drivers ignore it (they are always inline). Absent ⇒ the phase default. */
  readonly altScreen?: boolean | undefined;
  /**
   * The session banner line (no trailing newline). A fresh session leaves it unset (the plain driver shows a
   * default greeting; the ink driver shows nothing); a 2.N resume sets the "Resuming session …" context line,
   * which BOTH drivers print — the plain loop as its banner, the ink driver once above the live region — so a
   * resumed session is visibly a resume. The seeded footer additionally carries the bound model + prior totals.
   */
  readonly intro?: string;
  readonly introIsClear?: true;
  /**
   * Flush the session's terminal (`session:cancelled`) — a headless driver MUST call this once its input loop
   * ends, while its render subscription is still attached, so the `--json` stream includes its sole terminal
   * event (the command's own teardown fires the terminal only AFTER the driver has unsubscribed). Idempotent.
   */
  readonly finalize?: () => void;
  /**
   * Best-effort teardown to run on a driver's HARD-exit path (the ink driver's second-SIGINT `process.exit`,
   * which bypasses the command's `runReplLoop` finally). It tears the live MCP connections down so a forced quit
   * never orphans a spawned stdio child. The command wires it to `built.closeMcp`; a driver awaits it (bounded)
   * before `process.exit`. Absent ⇒ nothing to force-close.
   */
  readonly onForceExit?: () => Promise<void>;
  /**
   * Mid-turn abort (EA7, ADR-0057) — abort the in-flight turn but KEEP the session alive (distinct from
   * `/cancel`, which is terminal). The ink driver wires `Esc` to this; a plain/JSON driver ignores it.
   */
  readonly onAbort?: () => void;
  /**
   * Switch the chat mode (ADR-0057) — updates the footer + re-applies the turn policy (advertise-filter +
   * fail-closed approval regime) on the SAME session instance (no reseat). The ink driver wires `Shift+Tab`
   * (cycle) + the `/mode` command to this. Absent on a driver that has no mode UI (the mode stays the default).
   */
  readonly onModeChange?: (mode: ChatMode, via?: 'cycle') => void;
  /**
   * Set the reasoning-effort tier ([ADR-0066](../../../../docs/decisions/0066-normalized-reasoning-effort-control.md) §5)
   * — pushes the SESSION override + updates the footer on the SAME session (no reseat). The ink driver wires the
   * `/effort` command + the `/models` effort sub-step to this. Absent on a driver with no effort UI.
   */
  readonly onSetEffort?: (effort: ReasoningEffort) => void;
  /**
   * The `@`-mention completion reader (2.5.D, [ADR-0061](../../../../docs/decisions/0061-cli-input-layer-file-injection-and-shell-escape.md))
   * — a thin wrapper over a READ-ONLY `FsCapability` jailed to the SAME fs-scope tier + workspace as the session's
   * tools, so `@`-completion browses + injects files through the identical jail + confidentiality floor + listing-gate
   * (a `.ssh`/`.env` entry is never listed nor read). Present on an interactive (TTY, non-`--json`) session; the ink
   * driver wires `@` at a word boundary to the dir-navigable completion. Absent ⇒ a plain/`--json` driver treats a
   * leading `@` as a literal (no completion). Read-only by construction — the mention path never writes.
   */
  readonly mentionReader?: MentionReader;
  /**
   * Run a USER-invoked `!`-shell command (2.5.D step 5, ADR-0061) through the session's `runUserCommand` — the one
   * `run_command` boundary (allowlist judged first; a miss reaches the mode-aware `confirmAction` as a request, ADR-0118 §1 → hardened process arm). The
   * caller pre-tokenizes the line into `command` + `args`. Present on an interactive (TTY, non-`--json`) session;
   * the driver injects the classified output as UNTRUSTED context / renders the fixed "not allowed here" line. Absent ⇒ a
   * plain/`--json` driver treats a leading `!` as a literal message (no shell escape).
   */
  readonly runShellCommand?: (
    command: string,
    args: readonly string[],
  ) => Promise<UserCommandOutcome>;
  /**
   * The ADR-0068 §e suspend port (2.6.F Step 5d). An INK driver attaches `useApp().suspendTerminal` to it on mount
   * and detaches on unmount, which is what lets the non-React slash dispatch run `/scrollback` and `/edit`. Absent on
   * a plain / `--json` driver — the hatches then surface an honest "needs an interactive terminal" notice.
   */
  readonly suspendPort?: SuspendPort | undefined;
  /** Raw-mode Ctrl-Z / external SIGTSTP converge here. Absent for a plain driver, where no Ink terminal is owned. */
  readonly onSuspend?: (() => void) | undefined;
  /**
   * Write the mouse selection to the system clipboard over OSC 52 (2.6.F Step 6). Only an INK driver has a terminal
   * to write to; a plain / `--json` driver never mounts the viewport, so nothing can be selected there.
   */
  readonly clipboard?: ClipboardWriter | undefined;
  /** Explicit masked review copy; independent of mouse selection preferences. */
  readonly reviewClipboard?: ClipboardWriter | undefined;
  readonly writeApprovalControl?: ((sequence: string) => void | Promise<void>) | undefined;
  /**
   * The `/doctor` popup's port (ADR-0148 §8): present on an interactive (TTY, non-`--json`) driver only, where the ink chat opens the popup for
   * a typed or palette-selected `/doctor`; a plain or `--json` driver has none, and `/doctor` prints exactly the text report it printed before.
   */
  readonly doctor?: DoctorPort | undefined;
  /**
   * The report popups' port (ADR-0148 §10, MVP-11 step 4b): `/agent`, `/cost` (and `/cost --release`), `/workflows` and `/help`. Present on an
   * interactive (TTY, non-`--json`) driver only, where the ink chat opens the popup for a typed or palette-selected line; a plain, `--json` or
   * one-shot driver has none, and each command prints exactly the text it printed before. {@link ChatDriveContext.boundAgent} is the same view
   * `reports.agent` reads (a driver and its tests read it directly).
   */
  readonly reports?: ReportsPort | undefined;
  /**
   * The chat's delegation host (Phase 2.6.N): the live worker snapshots the agents dock draws and the stop/result
   * actions its keys use. Present on an interactive chat; a plain or `--json` driver never wires delegation.
   */
  readonly delegationHost?: DelegationHostHandle | undefined;
  /**
   * The settings popups' port (ADR-0148 §3, §6; MVP-11 step 5): `/mode`, `/effort`, `/models` and `/permissions`. Present on an interactive
   * (TTY, non-`--json`) driver only, where the ink chat opens the popup for a typed or palette-selected bare command; a plain, `--json` or
   * one-shot driver has none, and each command prints exactly the text it printed before.
   */
  readonly settings?: SettingsPort | undefined;
  /**
   * Bind the session's announcements to the driver's notification channel (`ChatLineHandler.setAnnouncer`): an interactive driver binds its
   * chat's channel while the chat is mounted and unbinds it when it unmounts. Absent on a plain or `--json` driver, which keeps its text.
   */
  readonly setAnnouncer?: ((announce: Announce | undefined) => void) | undefined;
}
/**
 * How a {@link ChatDriver}'s input loop ended (ADR-0062 §7 · ADR-0059): `'exit'` ends the REPL (exit 4); `'clear'`
 * tells the standalone {@link runReplLoop} to tear the current session down and re-drive over a FRESH one; `'reseat'`
 * tells it to re-drive over a NEW-model session carrying the transcript (`target` is the picked model). Both `/clear`
 * and a `/models` reseat are TTY-interactive only, so `--json` / plain drivers only ever return `'exit'`. `target` is
 * present iff `kind === 'reseat'` — {@link driveOneSession} attaches it from the line handler's captured target.
 */
export interface ChatDriveOutcome {
  readonly kind: ChatStopReason;
  readonly printExitCode?: ExitCode;
  readonly carriedQueue?: QueueState;
  readonly target?: ReseatTarget;
  /** On a final `'exit'`, the persistent end-of-session summary text (`store.summaryText()`) — LIFTED out of driveInk
   *  so the hoisted {@link runReplLoop} prints it AFTER the single alt-buffer exit, on the primary buffer (ADR-0068
   *  §c, 2.6.F Step 4b-3). Absent on `'clear'`/`'reseat'` (a swap prints no summary). */
  readonly summaryText?: string;
}
export type ChatDriver = (ctx: ChatDriveContext) => Promise<ChatDriveOutcome>;

export interface ChatResolvedKeys {
  readonly providers?: ProviderResolver;
  readonly mcpSecretResolver?: McpSecretResolver;
  readonly prepareInteractiveSetup?: PrepareStandaloneProviders;
}

export interface ChatCommandDeps {
  /** Explicit host capability for the attended comparison trial. Never read from the project. */
  readonly comparisonPilot?: 6 | 20;
  readonly comparisonRootCheck?: true;
  readonly integrationPilot?: IntegrationPilot;
  readonly releasePilot?: ReleasePilot;
  readonly networkProfiles?: BuildChatSessionOptions['networkProfiles'];
  /** The original bootstrap invocation, shared across clear and reseat. */
  readonly invocation?: CliInvocation;
  readonly managedMacos?: OwnedMacosAttachment;
  readonly io: CliIo;
  readonly global: GlobalOptions;
  readonly providers?: ProviderResolver;
  /** Injectable session builder (tests inject a scripted provider via providers). Default {@link buildChatSession}. */
  readonly buildSession?: typeof buildChatSession;
  /** Injectable RESUMED-session builder — used by the `/models` reseat rebuild (ADR-0059), which continues the
   *  just-ended session under a new-model agent. Default {@link buildResumedChatSession}. */
  readonly buildResumedSession?: typeof buildResumedChatSession;
  /** Injectable session-store opener (tests pass an in-memory store). Default {@link openSessionStore}. */
  readonly openSessionStore?: (
    homeDir: string,
    captureClose?: (close: () => void) => void,
    noticeContext?: LocalDbNoticeContext,
  ) => OpenedSessionStore;
  /** The MCP named-secret resolver (2.R Step 4) — production injects the keychain-backed one (specs.ts); default env-only. */
  readonly mcpSecretResolver?: McpSecretResolver;
  readonly resolveKeys?: (
    db?: OpenedSessionStore['db'],
    loaded?: LoadedConfig,
    interactive?: boolean,
  ) => ChatResolvedKeys;
  /** The `/doctor` probes (2.5.C S5) — production assembles the real keychain/config/tool/provider/MCP probes;
   *  a test injects a fake so it exercises `/doctor` without a real keychain or a live provider/MCP server. */
  readonly doctorProbes?: DoctorProbes;
  /** The interactive driver — defaults to the plain non-TTY line loop; the TTY ink driver + tests override it. */
  readonly drive?: ChatDriver;
  /** Alt-buffer HOIST seams (2.6.F Step 4b-3) — forwarded to {@link runReplLoop}. A test injects a no-op
   *  `writeControl` + `lifecycle` so the hoist never touches the REAL terminal / process signals; default = real. */
  readonly writeControl?: (sequence: string) => void;
  readonly lifecycle?: ReplLifecycle;
  /** Injectable POSIX SIGTSTP/SIGCONT seam; kept separate from irreversible termination handling. */
  readonly jobControlLifecycle?: JobControlLifecycle;
  /** Wall-clock (ms) + id sources (injectable for tests). */
  readonly now?: () => number;
  readonly uuid?: () => string;
}

export interface ChatResumeCommandArgs extends InstructionFlags {
  /** The persisted session to reload + continue (`relavium chat-resume <sessionId>`). */
  readonly sessionId: string | undefined;
  readonly continueLatest?: true;
}

export interface ChatResumeCommandDeps {
  /** Explicit host capability for the attended comparison trial. Never read from the project. */
  readonly comparisonPilot?: 6 | 20;
  readonly comparisonRootCheck?: true;
  readonly integrationPilot?: IntegrationPilot;
  readonly releasePilot?: ReleasePilot;
  readonly networkProfiles?: BuildChatSessionOptions['networkProfiles'];
  /** The original bootstrap invocation, shared across clear and reseat. */
  readonly invocation?: CliInvocation;
  readonly managedMacos?: OwnedMacosAttachment;
  readonly io: CliIo;
  readonly global: GlobalOptions;
  readonly providers?: ProviderResolver;
  /** Injectable resumed-session builder (tests inject a scripted provider via providers). Default {@link buildResumedChatSession}. */
  readonly buildResumedSession?: typeof buildResumedChatSession;
  /** Injectable FRESH session builder — used only by the `/clear` re-drive rebuild (ADR-0062 §7), which starts a
   *  brand-new session (not a re-resume) bound to the resumed agent. Default {@link buildChatSession}. */
  readonly buildSession?: typeof buildChatSession;
  /** Injectable session-store opener (tests pass an in-memory store). Default {@link openSessionStore}. */
  readonly openSessionStore?: (
    homeDir: string,
    captureClose?: (close: () => void) => void,
    noticeContext?: LocalDbNoticeContext,
  ) => OpenedSessionStore;
  /** The MCP named-secret resolver (2.R Step 4) — production injects the keychain-backed one; default env-only. */
  readonly mcpSecretResolver?: McpSecretResolver;
  readonly resolveKeys?: (db?: OpenedSessionStore['db'], loaded?: LoadedConfig) => ChatResolvedKeys;
  /** The `/doctor` probes (2.5.C S5) — production assembles the real probes; a test injects a fake. */
  readonly doctorProbes?: DoctorProbes;
  /** The interactive driver — defaults to the plain non-TTY line loop; the TTY ink driver + tests override it. */
  readonly drive?: ChatDriver;
  /** Alt-buffer HOIST seams (2.6.F Step 4b-3) — forwarded to {@link runReplLoop}; a test injects no-ops so the hoist
   *  never touches the real terminal / process signals (default = real). */
  readonly writeControl?: (sequence: string) => void;
  readonly lifecycle?: ReplLifecycle;
  /** Injectable POSIX SIGTSTP/SIGCONT seam; kept separate from irreversible termination handling. */
  readonly jobControlLifecycle?: JobControlLifecycle;
  /** Wall-clock (ms) + id sources (injectable for tests). */
  readonly now?: () => number;
  readonly uuid?: () => string;
}

/** The subset the shared {@link runReplLoop} needs — satisfied by both {@link ChatCommandDeps} and {@link ChatResumeCommandDeps}. */
interface ChatReplDeps {
  /** Explicit host capability for the attended comparison trial. Never read from the project. */
  readonly comparisonPilot?: 6 | 20;
  readonly comparisonRootCheck?: true;
  readonly integrationPilot?: IntegrationPilot;
  readonly releasePilot?: ReleasePilot;
  readonly privateExits?: PrivateExitReport;
  readonly hostedBusy?: () => boolean;
  readonly retainStore?: () => void;
  readonly inlineTitleNotices?: boolean;
  readonly interactive?: boolean;
  readonly printPrompt?: string;
  /** What a one-shot run says on stderr when it starts (the flag notice of `--accept-auto-risks`). */
  readonly printNotice?: string;
  /**
   * The identity the `/doctor` popup keeps its state under for this process (ADR-0148 §8): a completed deep result and a deep run in flight
   * outlive a `/clear` or a reseat, which mount a new chat. Absent ⇒ each session has its own.
   */
  readonly doctorScope?: object;
  /**
   * Which chat this handler serves, for the command list it prints (`/help`, the unknown-slash hint): a stand-alone chat, or the chat the Home
   * hosts, whose palette and `/help` list `/resume` and say where `/exit` goes (ADR-0145 §7). Absent ⇒ a stand-alone chat's, which is what the
   * plain, `--json` and one-shot drivers print, byte for byte as before.
   */
  readonly surface?: CommandListSurface;
  /**
   * Save `mode` as the global startup default on this chat's native prompt, framed as the `/mode` popup's confirmation (`mode-confirm.ts`): what
   * the popup's `[s]` hands off to (ADR-0148 §3, §6; MVP-11 unit 8, OD-25). `inChat` is the mode in force in this chat, which the confirmation
   * says stays. It returns what the flow came to (its Done step, one notification, a step back): none of the flow's words goes into the
   * transcript. Wired by an interactive chat that has its starting-mode runtime (the stand-alone chat and the chat the Home hosts); where it is
   * absent the chat has no `/mode` popup, and a bare `/mode` lists the modes.
   */
  readonly saveStartupDefault?: (
    mode: ChatMode,
    inChat: ChatMode,
    acceptRisks?: true,
  ) => Promise<StartupDefaultOutcome>;
  /**
   * The acceptance of `auto`'s risks as the `/mode` popup reads and writes it (ADR-0174 §3), over the invocation's one runtime. Wired with
   * {@link saveStartupDefault}, by the same hosts: a chat without it has no `/mode` popup.
   */
  readonly autoRisks?: AutoRisksMember;
  /**
   * The saved startup default (the global `default_mode`), read when the `/mode` popup opens so its list marks `startup`; `undefined` where it
   * could not be read. Wired with {@link saveStartupDefault}, by the same hosts.
   */
  readonly notesFlow?: import('../popups/notes-port.js').NotesPort['flow'];
  readonly launchAuthored?: ((draft: SavedDraft) => Promise<string>) | undefined;
  /**
   * Launch a model-requested workflow run (2.6.O safe precursor). Called with the queue drained AFTER the turn,
   * so the ordinary launch view owns the keyboard and the operator confirms the run and supplies any inputs. A
   * host without it keeps the tools out of reach by leaving this absent: the request is refused, not started.
   */
  readonly launchWorkflow?: ((request: WorkflowRunRequest) => Promise<string>) | undefined;
  readonly onInterruptedNotesExport?: ((message: NotesExportAttention) => void) | undefined;
  readonly readStartupDefault?: () => ChatMode | undefined;
  readonly afterTerminalRelease?: () => Promise<void>;
  readonly chatLifetime?: SessionChatLifetime;
  readonly effectAttention?: ReturnType<typeof createChatEffectAttention>;
  /** The original bootstrap invocation, shared across clear and reseat. */
  readonly invocation?: CliInvocation;
  readonly io: CliIo;
  readonly global: GlobalOptions;
  readonly drive?: ChatDriver;
  /** The terminal-control write sink for the hoisted alt-buffer toggle (2.6.F Step 4b-3). Default `process.stdout`;
   *  a test injects a capture to assert the DECSET-1049 enter/exit bytes. */
  readonly writeControl?: (sequence: string) => void;
  /** The process lifecycle seam for the alt-buffer exit-safety net (Step 4b-3) — `process.on('exit')`, SIGTERM/SIGHUP,
   *  raw-mode, and exit. Default {@link defaultReplLifecycle}; a test injects fakes to drive the exit paths. */
  readonly lifecycle?: ReplLifecycle;
  /** Injectable POSIX SIGTSTP/SIGCONT seam; active only for an interactive Ink chat. */
  readonly jobControlLifecycle?: JobControlLifecycle;
  /** The current loop's raw Ctrl-Z request. Constructed beside the hoisted terminal state, not by a plain driver. */
  readonly onSuspend?: (() => void) | undefined;
  readonly finishJobControl?: () => Promise<void>;
  readonly adoptTerminalMount?: (mount: SessionInkMount) => void;
  /**
   * `[preferences].copy_on_select`, ALREADY resolved against the mouse decision (`resolveCopyOnSelect`). `false` (or
   * absent, on a non-interactive path) means the ink tree gets no `clipboard` prop: a released drag still highlights,
   * and never touches the system clipboard. `/copy` is unaffected — it binds the clipboard through `hatchPorts`.
   */
  readonly copyOnSelect?: boolean;
  /**
   * The ADR-0068 §e hatch ports (`/scrollback`, `/edit`) MINUS the two {@link createChatLineHandler} binds itself —
   * the session's live transcript and its notice channel — so the hatches always read the CURRENT session, not a
   * stale capture across a `/clear` or reseat swap. Built once per REPL by `runReplLoop` / `driveHome`, which own
   * the alt-buffer state and the terminal-control sink. Absent (a unit test) ⇒ both hatches surface a notice.
   */
  readonly hatchPorts?: Omit<HatchDeps, 'transcript' | 'note'>;
}

/**
 * The process-lifecycle seam the hoisted alt-buffer restore hooks into (2.6.F Step 4b-3, ADR-0068 §c). With the ink
 * render option `alternateScreen:false`, ink no longer restores the primary buffer on any termination path, so the
 * loop must: (a) restore on `process.on('exit')` — the UNIVERSAL net that fires on normal exit, every `process.exit()`
 * (incl. the second-SIGINT force-quit that bypasses the finally), and after an uncaught throw; and (b) own SIGTERM/
 * SIGHUP explicitly (an unhandled one kills WITHOUT firing `'exit'`). Injected so the paths are unit-testable.
 */
export interface ReplLifecycle {
  /** Register a `process.on('exit')`-style listener; returns a remover. */
  readonly onProcessExit: (listener: () => void) => () => void;
  /** Register SIGTERM(15)/SIGHUP(1) listeners (the signo is passed); returns a remover. */
  readonly onTerminationSignal: (listener: (signo: number) => void) => () => void;
  /** Register a SIGINT(2) listener; returns a remover. Kept SEPARATE from {@link onTerminationSignal} because SIGINT
   *  is normally ink's (the cooperative `/cancel`) — the hoist only nets the window where no ink tree is mounted. */
  readonly onInterrupt: (listener: () => void) => () => void;
  /** Restore the terminal from raw mode (ink's own restore is bypassed on a signal we own). */
  readonly setRawMode: (raw: boolean) => void;
  /** Terminate the process (conventional `128 + signo`). */
  readonly exit: (code: number) => void;
}

/** The production {@link ReplLifecycle} over `process` + `process.stdin`. */
export const defaultReplLifecycle: ReplLifecycle = {
  onProcessExit: (listener) => {
    process.on('exit', listener);
    return () => process.removeListener('exit', listener);
  },
  onInterrupt: (listener) => {
    process.on('SIGINT', listener);
    return () => process.removeListener('SIGINT', listener);
  },
  onTerminationSignal: (listener) => {
    // SIGTERM(15), SIGHUP(1), SIGQUIT(3): the catchable external kills that terminate WITHOUT firing Node's `'exit'`
    // event (so the `onProcessExit` net alone would miss them). With ink's render option `alternateScreen:false` ink's
    // own signal-exit restore is inert, so this handler must exit the alt buffer itself; otherwise `kill -QUIT`/`-TERM`
    // /`-HUP` would strand the terminal on the alt screen (Step-4b-3 Opus review). SIGINT stays with driveInk (the
    // cooperative /cancel); uncatchable SIGKILL/SIGSTOP and inherent crash signals remain an accepted residual.
    const onTerm = (): void => listener(15);
    const onHup = (): void => listener(1);
    const onQuit = (): void => listener(3);
    process.on('SIGTERM', onTerm);
    process.on('SIGHUP', onHup);
    process.on('SIGQUIT', onQuit);
    return () => {
      process.removeListener('SIGTERM', onTerm);
      process.removeListener('SIGHUP', onHup);
      process.removeListener('SIGQUIT', onQuit);
    };
  },
  setRawMode: (raw) => {
    if (process.stdin.isTTY) process.stdin.setRawMode?.(raw);
  },
  exit: (code) => process.exit(code),
};

/**
 * The CURRENT **interactive** session's notice sink — its view-store `notice`, set by {@link driveOneSession} for the
 * lifetime of each session and cleared in its finally (2.6.F Step 4b-3 Sonnet review). A REPL runs exactly ONE session
 * at a time per process, so this file-private pointer is that session, singular. A session-side callback that fires
 * MID-session (the budget-cap warning; a re-drive's MCP-skipped diagnostic) must route through it so its message lands
 * in the transcript — a raw `io.writeErr` would print onto the hoisted ALT buffer, where ink's next frame overwrites it
 * and it is lost when the buffer is torn down (the default full-screen path). Absent ⇒ the raw-`io` fallback on the
 * primary buffer: pre-loop, between swaps, and — crucially — on the **plain / `--json`** drivers, which never render
 * the view store, so a notice pushed there would vanish silently ({@link liveNoticeSinkFor}).
 */
type LiveNoticeSink = (text: string, summary?: string) => void;
let liveSessionNotice: LiveNoticeSink | undefined;
let liveCompactionNotice: ((text: string, isCancelled: () => boolean) => Promise<void>) | undefined;

function compactionStartNotice(
  io: CliIo,
): NonNullable<BuildChatSessionOptions['onCompactionStart']> {
  return async ({ reason, windowUnknown, signal }) => {
    if (signal.aborted) return;
    if (windowUnknown) {
      if (liveCompactionNotice !== undefined)
        await liveCompactionNotice(COMPACTION_UNKNOWN_WINDOW_NOTICE, () => signal.aborted);
      else await io.writeErrAcknowledged(`${COMPACTION_UNKNOWN_WINDOW_NOTICE}\n`);
    }
    if (signal.aborted) return;
    // Manual progress is acknowledged here, including drivers without an idle event subscription.
    // The plain printer leaves that manual moment to this callback; automatic events remain there.
    if (reason === 'manual' && liveCompactionNotice === undefined)
      await io.writeErrAcknowledged('compacting: summarizing the conversation…\n');
  };
}

/**
 * The live-notice sink for a session, or `undefined` to keep the raw-`io` fallback. ONLY the interactive (ink) driver
 * renders the view store, so only it can show a transcript notice; `drivePlain` streams tokens straight to `io` and
 * `driveJson` serializes the event stream — neither reads `store.notice`, so they must keep writing to stderr.
 */
function liveNoticeSinkFor(
  interactive: boolean,
  store: ChatStoreController,
): LiveNoticeSink | undefined {
  return interactive ? (text, summary) => store.notice(text, undefined, summary) : undefined;
}

/** Emit a session-side notice through the live view-store (renders in the transcript, survives the alt buffer) when an
 *  interactive session is live, else the raw-`io` fallback (primary buffer / the plain + `--json` streams). */
function emitLiveNotice(io: CliIo, text: string, summary?: string): undefined {
  if (liveSessionNotice !== undefined) liveSessionNotice(text, summary);
  else io.writeErr(`${text}\n`);
}

/** Required interruption disclosure has a command lifetime, independent of an individual store/frame. */
function createChatEffectAttention(
  io: CliIo,
  interactive: boolean,
  lifetime?: SessionChatLifetime,
) {
  type AttentionNotice = typeof ABORTED_EFFECT_ATTENTION_NOTICE | NotesExportAttention;
  const pending = new Set<AttentionNotice>();
  let delivery: Promise<void> | undefined;
  const flush = (): Promise<void> => {
    if (delivery !== undefined) return delivery;
    if (pending.size === 0) return Promise.resolve();
    const deliver = async (): Promise<void> => {
      try {
        const batch = [...pending];
        await io.writeErrAcknowledged(`${batch.join('\n')}\n`);
        for (const message of batch) pending.delete(message);
        delivery = undefined; // a later joined turn starts a new warning epoch after this ACK
      } catch (cause) {
        const failure = new CliError('output_unavailable', '', { cause });
        lifetime?.surface.work.failure(failure);
        throw failure;
      }
    };
    try {
      delivery =
        lifetime === undefined ? deliver() : lifetime.surface.work.work.retainWork(deliver);
    } catch (cause) {
      const failure = new CliError('output_unavailable', '', { cause });
      lifetime?.surface.work.failure(failure);
      delivery = Promise.reject(failure);
    }
    const entered = delivery;
    // Failure was observed above and stays cached for the final owner; handle its raw rejection now too.
    void entered.catch(() => undefined);
    return entered;
  };
  const note = (message: AttentionNotice): void => {
    pending.add(message);
    // A live store update proves no visibility: geometry, scrolling or a swap can hide it.
    // Absence of that store never authorizes synchronous stderr inside the hoisted buffer.
    if (interactive) liveSessionNotice?.(message);
    else {
      // There is no alternate screen on plain/JSON. The surface retains its actual ACK.
      void flush().catch(() => undefined);
    }
  };
  return Object.freeze({
    note: () => note(ABORTED_EFFECT_ATTENTION_NOTICE),
    notesExport: (message: NotesExportAttention) => note(message),
    flush,
  });
}

/** The budget-cap warning line (formatted once, routed through {@link emitLiveNotice} at all four wiring sites, and
 *  through the in-Home chat's own view store — see `drive-home.tsx`). ONE text, so the two surfaces cannot drift. */
export function budgetWarningText(warning: ChatBudgetWarning): string {
  return `budget warning: ~${warning.thresholdPct}% of the ${formatUsdExact(warning.limitMicrocents)} cap reached`;
}

export function chatCommand(args: ChatCommandArgs, deps: ChatCommandDeps): Promise<ExitCode> {
  if (deps.invocation === undefined) return chatCommandBody(args, deps);
  const ownership = new SessionChatLifetime(deps.invocation, deps.lifecycle);
  return ownership.execute(() => chatCommandBody(args, deps, ownership));
}

/** What a one-shot `--mode auto` run says when the operator's acceptance is missing: a usage error, exit 2, before anything starts. */
export const AUTO_ONE_SHOT_NEEDS_ACCEPTANCE = `chat: --mode auto needs your acceptance: run relavium, open /mode and choose auto, or pass --accept-auto-risks ${String(AUTO_RISKS_VERSION)} for this run.`;

/** The one notice of a run that carried the flag: the acceptance is this run's argument, and nothing was saved. It is said when the run starts, not before a prompt or a key that may still be missing. */
export const AUTO_ONE_SHOT_FLAG_NOTICE = `auto risks (version ${String(AUTO_RISKS_VERSION)}) accepted for this run by --accept-auto-risks.`;

async function discardStaleBuild(built: BuiltChatSession): Promise<never> {
  // SessionHosts.construct retains this operation. Its catch closes the owner
  // after this task unwinds. Waiting for that close here would wait on ourselves.
  if (built.hostOwner === undefined) {
    try {
      built.session.cancel();
      await built.whenHostSafeToClose();
    } finally {
      try {
        await built.closeMcp?.();
      } finally {
        await built.closeOutputStore?.();
      }
    }
  }
  throw new CliError(
    'invalid_invocation',
    'Another chat build superseded this one. Use the latest chat.',
  );
}

function admitUnattendedAuto(startingModes: StartingModeRuntime): void {
  if (!startingModes.authority.acceptance.reread())
    throw new CliError('invalid_invocation', AUTO_ONE_SHOT_NEEDS_ACCEPTANCE);
}

async function chatCommandBody(
  args: ChatCommandArgs,
  deps: ChatCommandDeps,
  ownership?: SessionChatLifetime,
): Promise<ExitCode> {
  assertInstructionFlags(args);
  const printing = args.print !== undefined;
  const interactive = !printing && chatIsInteractive(deps.io, deps.global);
  const effectAttention = createChatEffectAttention(deps.io, interactive, ownership);
  const nativeProcesses = nativeProcessesForInvocation(deps.invocation);
  const grants = admitFsInvocation(deps.global);
  const now = deps.now ?? Date.now;
  const uuid = deps.uuid ?? randomUUID;

  // Config (2.B): a malformed layer is exit 2; the project dir powers bare-id --agent discovery, homeDir
  // locates ~/.relavium/history.db (2.H/ADR-0050).
  const startingConfig = loadInitialChatConfig(
    {
      cwd: deps.global.cwd,
      configPath: deps.global.configPath,
    },
    interactive && !!deps.networkProfiles?.pages,
  );
  const { loaded, pages } =
    startingConfig instanceof Promise ? await startingConfig : startingConfig;
  let loadedConfig = readProjectModelDefault(loaded);
  const { projectConfigDir, homeDir } = loadedConfig;
  const candidates = entryModelCandidates(args, homeDir, deps.invocation);
  let { config } = loadedConfig;
  if (interactive) deps = { ...deps, global: startDisplay(deps.io, deps.global, config) };
  // A one-shot `--mode auto` run is admitted here, before any key is read, session opened or model asked (ADR-0174 §3.5): the operator's current
  // acceptance, or this run's own `--accept-auto-risks`. It writes nothing.
  const unattendedAuto = printing && args.mode === 'auto';
  const startingModes = createStartingModeRuntime(
    loadedConfig,
    interactive,
    unattendedAuto ? { acceptedByFlag: args.acceptAutoRisks !== undefined } : undefined,
    pages,
  );
  if (unattendedAuto) admitUnattendedAuto(startingModes);
  // The prompt is read after the admission: a refused run must not wait on, or consume, a piped stdin.
  const printPrompt =
    args.print === undefined
      ? undefined
      : await readPrintPrompt(args.print, deps.io, ownership?.surface.work);
  const consentGate = createConsentGate({
    io: deps.io,
    global: deps.global,
    homeDir,
    prompt: createConsentPrompter(),
  });
  let fsPolicy = admitChatFsPolicy(grants, deps.global.cwd, config.chat.extraRoots);
  // Credential construction/admission precedes session history, including native binding refusals.
  const keys = deps.resolveKeys?.(undefined, loadedConfig, interactive);
  const providers = deps.providers ?? keys?.providers ?? createProviderResolver(deps.io.env);
  if (providers.inspectReviewedRoute !== undefined) {
    const ready = preparePermissionState();
    if (ready !== undefined) {
      await ready;
      ownership?.surface.work.assertAdmitting();
    }
  }
  const selected = resolveEntryModel(candidates, providers, args.route);
  const setupNeeded =
    interactive && selected === undefined && keys?.prepareInteractiveSetup !== undefined;
  // An explicit agent or saved model must resolve before the automatic
  // setup samples credentials. Zero-config chat can still offer setup.
  const startupAgent =
    setupNeeded && (args.agent !== undefined || config.chat.defaultModel !== undefined)
      ? resolveChatAgentSource(args.agent, {
          providers,
          cwd: deps.global.cwd,
          projectConfigDir,
          homeDir,
          defaultModel: config.chat.defaultModel,
          ...(config.chat.defaultProvider === undefined
            ? {}
            : { defaultProvider: config.chat.defaultProvider }),
        })
      : undefined;
  const startupSessionId = startupAgent === undefined ? undefined : uuid();
  if (startupAgent !== undefined && startupSessionId !== undefined) {
    const unavailable = unavailableSessionEntry(
      startupAgent.agent,
      bindSessionModelDeployment(
        providers,
        args.agent === undefined ? config.chat.defaultDeployment : undefined,
      ),
      startupSessionId,
    );
    if (unavailable !== undefined)
      throw new CliError(
        'invalid_invocation',
        unavailableProviderMessage(unavailable, 'standalone-chat'),
      );
  }
  const authored = args.agent === undefined ? undefined : startupAgent;
  // Setup receives a fresh live store; the resolver's earlier bounded adapter snapshot owns no setup writes.
  const earlyOpened = setupNeeded
    ? ownership === undefined
      ? (deps.openSessionStore ?? openSessionStore)(homeDir, undefined, {
          io: deps.io,
          invocation: deps.invocation,
        })
      : ownership.acquireStore((captureClose) =>
          (deps.openSessionStore ?? openSessionStore)(homeDir, captureClose, {
            io: deps.io,
            invocation: deps.invocation,
          }),
        )
    : undefined;
  let earlyTransferred = false;
  try {
    const mcpSecretResolver =
      deps.mcpSecretResolver ?? keys?.mcpSecretResolver ?? createMcpSecretResolver(deps.io.env);
    if (
      setupNeeded &&
      keys?.prepareInteractiveSetup !== undefined &&
      config.chat.defaultDeployment === undefined
    ) {
      const setup = await keys.prepareInteractiveSetup(
        ownership,
        earlyOpened?.db,
        startingModeConfigObserver(startingModes.authority),
        deps.global,
      );
      loadedConfig = readProjectModelDefault(
        applyStandaloneDefault(
          startingModes.forBuild(deps.global.cwd).loaded,
          setup.ephemeralDefault,
        ),
      );
      config = loadedConfig.config;
    }
    fsPolicy = admitChatFsPolicy(grants, deps.global.cwd, config.chat.extraRoots);
    // The full-screen viewport can hold a whole answer; the inline `<Static>` path keeps its trailing tail (ADR-0068
    // Decision (c)). Resolved from `chatAltActive` — the SAME function `runReplLoop` uses for the hoist.
    const transcriptBound = transcriptBoundFor(
      interactive && chatAltActive(deps, config.altScreen),
    );
    const store = createChatStore(deps.global.color, undefined, transcriptBound);
    // The ADR-0065 §2 user-pricing overlay (2.5.G S10) — a transient read of the `model_catalog` `source='user'`
    // rows, so a user-priced model is enforced by `[chat].max_cost_microcents` + tracked in realized cost. NON-FATAL:
    // an unopenable db yields `undefined` here and surfaces cleanly through the session store open below.
    const resolvePrice =
      earlyOpened === undefined
        ? loadUserPricingOverlay(homeDir, deps.io, deps.invocation)
        : readUserPricingOverlay(earlyOpened.db);
    if (selected !== undefined && isBuiltInLlmProviderId(selected.provider)) {
      const current = catalogModel(selected.modelId);
      if (current !== undefined && current.provider !== selected.provider)
        throw new CliError(
          'invalid_invocation',
          'chat: the model catalogue changed during startup. Retry your selection.',
        );
    }

    // An unknown --agent / un-inferrable default model throws a typed CliError here (exit 2), before any session.
    // The build is async (2.R): it connects the agent's inline stdio `mcp_servers` (a connect failure is a
    // fail-loud exit-2 CliError, cause stripped) before the session is live.
    const prepare = async (host?: SessionHostOwner) => {
      const start = startingModes.forBuild(deps.global.cwd);
      const driverChat = start.loaded.config.chat;
      const askPort = createAskUserPort();
      askPort.bind(store);
      // Delegation is an interactive-chat capability in this increment: a print/JSON run has no safe
      // background-result turn, so the tools are simply never offered there.
      const delegationPort = interactive ? createDelegationPort() : undefined;
      const build = (workOwner?: SessionWorkOwner) =>
        (deps.buildSession ?? buildChatSession)({
          requestContext: 'chat',
          ...(deps.networkProfiles ? { networkProfiles: deps.networkProfiles } : {}),
          ...(printing ? {} : { notesConfig: start.loaded.config.notes }),
          undoConfig: interactive ? start.loaded.config.undo : undefined,
          ...(printing
            ? {
                disableMcp: true,
                refuseAgentStdio: true,
                attentionBell: false,
                quietInstructionNotices: deps.global.verbosity === 'quiet',
              }
            : {}),
          deferInstructionsUntilPaint: true,
          instructions: instructionsOptionFor(
            config.instructions,
            args,
            interactive ? askPort.instructions : undefined,
            start.loaded.config.skills,
          ),
          onRequestContextFault: (notice) => emitLiveNotice(deps.io, notice),
          ...(deps.global.json || (printing && deps.global.verbosity === 'quiet')
            ? {}
            : {
                onRequestContextSent: (notice, summary) => emitLiveNotice(deps.io, notice, summary),
              }),
          startingMode: start.startingMode,
          ...askUserOption(askPort, interactive),
          ...(delegationPort === undefined ? {} : { delegation: delegationPort.delegates }),
          operatorHomeDir: homeDir,
          operatorConfigPath:
            deps.global.configPath === undefined ? undefined : start.loaded.globalConfigPath,
          ...(workOwner === undefined ? {} : { workOwner }),
          chat: {
            ...config.chat,
            ...chatDriverPreferenceFields(start.loaded.config.chat, config.chat),
            ...(selected === undefined
              ? {}
              : {
                  defaultModel: selected.modelId,
                  defaultProvider: selected.provider,
                  defaultDeployment: selected.deployment,
                  defaultModelSource: 'none',
                }),
            defaultMode: start.loaded.config.chat.defaultMode,
            defaultModeSource: start.loaded.config.chat.defaultModeSource,
            promptCache: start.loaded.config.chat.promptCache,
          },
          fsPolicy,
          ...(deps.managedMacos === undefined ? {} : { managedMacos: deps.managedMacos }),
          ...(nativeProcesses === undefined ? {} : { nativeProcesses }),
          ...(config.maxTokensEstimate === undefined
            ? {}
            : { maxTokensEstimate: config.maxTokensEstimate }),
          // **Consent before any stdio MCP spawn** (ADR-0084 §1). `chat --agent` is the ordinary way an imported
          // agent is opened, which is the case the gate exists for — and the one the first wiring missed by
          // covering only `relavium run`. No `--allow-mcp-stdio` here: a chat is interactive by construction, so
          // the refusal directs a scripted caller at `agent run`, which has the flag.
          consentGate:
            workOwner === undefined
              ? consentGate
              : createOwnedSessionConsentGate(
                  {
                    io: deps.io,
                    global: deps.global,
                    homeDir,
                  },
                  workOwner,
                ),
          agentRef: args.agent,
          ...(authored === undefined
            ? {}
            : {
                agent: authored.agent,
                ...(authored.artifact === undefined ? {} : { mcpArtifact: authored.artifact }),
              }),
          cwd: deps.global.cwd,
          projectConfigDir,
          now,
          uuid: startupSessionId === undefined ? uuid : () => startupSessionId,
          providers,
          mcpSecretResolver,
          mcpRegistrations: start.loaded.config.mcpServers,
          ...(resolvePrice === undefined ? {} : { resolvePrice }),
          onBudgetWarning: (warning) => emitLiveNotice(deps.io, budgetWarningText(warning)),
          onCompactionStart: compactionStartNotice(deps.io),
          // ADR-0071 §6: a tier the bound model does not take is WITHHELD at send — and said out loud. Without this the
          // turn runs, the field is gone, and the user is billed at the provider's default tier with nothing to explain
          // why the knob they set did nothing.
          onEffortWithheld: onceEffortNotice((note) => emitLiveNotice(deps.io, note)),
          noticeSurface: noticeSurfaceOf(chatSurface(interactive)),
          onEffectAttention: effectAttention.note,
          onListenerError: (note: string) => emitLiveNotice(deps.io, note),
          onUnpriced: (note) => emitLiveNotice(deps.io, note),
        });
      const built = host === undefined ? await build() : await host.build(build);
      if (!start.current()) await discardStaleBuild(built);
      // The session now OWNS the live MCP connections (built.closeMcp). `runReplLoop`'s finally is the steady-state
      // teardown, but the build→loop window (opening history.db can throw) runs first — guard it so a pre-loop fault
      // tears the connections down rather than orphaning the spawned children (ADR-0052 §2 teardown-on-terminal).
      surfaceMcpSkipped(deps.io, built.mcpSkipped);
      // Acquire the store first; on failure tear the MCP children down (best-effort — never mask the open error).
      let opened: ReplStore;
      try {
        opened = replStore(
          deps.io,
          earlyOpened ??
            (ownership === undefined
              ? (deps.openSessionStore ?? openSessionStore)(homeDir, undefined, {
                  io: deps.io,
                  invocation: deps.invocation,
                })
              : ownership.acquireStore((captureClose) =>
                  (deps.openSessionStore ?? openSessionStore)(homeDir, captureClose, {
                    io: deps.io,
                    invocation: deps.invocation,
                  }),
                )),
        );
      } catch (err) {
        if (host !== undefined) {
          host.work.failure(err);
          throw err;
        }
        await built.closeMcp?.().catch(() => undefined);
        await built.closeOutputStore?.().catch(() => warnTeardown(deps.io, 'output store'));
        throw err;
      }
      // Then the persister; on failure tear down EVERY acquired resource (the store too) before rethrowing.
      let persister: SessionPersister;
      try {
        persister = createSessionPersister(
          {
            onUsageSnapshot: store.stageUsage,
            usageStore: createSessionUsageStore(opened.db),
            mode: 'fresh',
            titleGeneration: interactive
              ? freshTitleGeneration(opened.db, start.loaded.globalConfigPath, built.titleRecipient)
              : undefined,
            ...sessionWriterFor(opened, built.sessionId),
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
            // ADR-0059 per-message/session model attribution — resolve a model string → its `model_catalog.id` (the FK
            // target) over the SAME db, degrading to NULL when uncataloged. Shared across every persister site.
            resolveModelCatalogId: makeCatalogIdResolver(opened.db, { uuid, now }, built.agent),
          },
          built.hostOwner,
        );

        // The durable effect journal (ADR-0080), wired where `history.db` is open. A site that forgets is
        // NOT silent: the forwarding port refuses the first effect loudly, which is exactly why
        // `unwiredEffectJournal()` rejects instead of no-opping.
        built.attachEffectJournal((correlation) =>
          createEffectJournalPort(createEffectJournalStore(opened.db, { uuid, now }), correlation, {
            providerAttempt: 1,
            toolCallId: 'session',
          }),
        );
      } catch (err) {
        if (host !== undefined) {
          host.work.failure(err);
          throw err;
        }
        if (earlyOpened === undefined) closeQuietly(deps.io, 'session store', () => opened.close());
        await built.closeMcp?.().catch(() => undefined);
        await built.closeOutputStore?.().catch(() => warnTeardown(deps.io, 'output store'));
        throw err;
      }

      const doctorProbes =
        deps.doctorProbes ??
        assembleDoctorProbes({
          display: deps.global.display,
          noticeSurface: noticeSurfaceOf(chatSurface(interactive)),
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
          // The MCP tier REPORTS the live session's status (read-only) — the bound agent's declared servers (all
          // connected, since this session is live) + the tools the manager dropped. It never re-connects/spawns.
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

      // The `/clear` (ADR-0062 §7) re-drive rebuild — a FRESH session bound to the SAME agent (`built.agent`, reused
      // verbatim, invariant across swaps), MCP reconnected, store/totals empty, over the SHARED db. The contract is
      // shared with `chat-resume` via createClearRebuild so it cannot drift.
      const rebuild = createClearRebuild({
        instructionFlags: args,
        ...(deps.managedMacos === undefined ? {} : { managedMacos: deps.managedMacos }),
        onEffectAttention: effectAttention.note,
        startingModes,
        ...(deps.networkProfiles ? { networkProfiles: deps.networkProfiles } : {}),
        homeDir,
        ...(ownership === undefined ? {} : { ownership }),
        chat: config.chat,
        fsPolicy,
        ...(nativeProcesses === undefined ? {} : { nativeProcesses }),
        consentGate,
        ...(config.maxTokensEstimate === undefined
          ? {}
          : { maxTokensEstimate: config.maxTokensEstimate }),
        projectConfigDir,
        now,
        uuid,
        providers,
        mcpSecretResolver,
        opened,
        buildSession: deps.buildSession ?? buildChatSession,
        io: deps.io,
        global: deps.global,
        altScreen: config.altScreen,
        // A `/clear` rebuild re-reads the user-pricing overlay FRESH from the shared db (buildFreshChatWiring), so a
        // mid-session `models pricing` write applies to the next cleared session — no captured value to thread here.
      });

      // The `/models` reseat rebuild (ADR-0059) — a NEW-model session carrying the transcript. It reloads the
      // just-ended session from the SHARED db, so it does not close over `built.agent` (the reseat swaps the model).
      const reseatRebuild = createReseatRebuild({
        ...(built.preferenceDirectory === undefined
          ? {}
          : { preferenceDirectory: built.preferenceDirectory }),
        instructionFlags: args,
        ...(deps.managedMacos === undefined ? {} : { managedMacos: deps.managedMacos }),
        onEffectAttention: effectAttention.note,
        startingModes,
        ...(deps.networkProfiles ? { networkProfiles: deps.networkProfiles } : {}),
        homeDir,
        ...(ownership === undefined ? {} : { ownership }),
        chat: config.chat,
        fsPolicy,
        ...(nativeProcesses === undefined ? {} : { nativeProcesses }),
        consentGate,
        ...(config.maxTokensEstimate === undefined
          ? {}
          : { maxTokensEstimate: config.maxTokensEstimate }),
        now,
        uuid,
        providers,
        mcpSecretResolver,
        opened,
        buildResumedSession: deps.buildResumedSession ?? buildResumedChatSession,
        buildSession: deps.buildSession ?? buildChatSession,
        io: deps.io,
        global: deps.global,
        altScreen: config.altScreen,
      });

      return {
        wiring: {
          authoringServices: { providers, mcpSecretResolver },
          startingModes,
          built,
          opened,
          store,
          persister,
          doctorProbes,
          ...(delegationPort === undefined
            ? {}
            : {
                delegation: {
                  port: delegationPort,
                  buildSession: createDelegationSessionFactory({
                    parentUsage: built.delegatedUsage,
                    buildSession: deps.buildSession ?? buildChatSession,
                    cwd: built.context.workingDir,
                    projectConfigDir,
                    homeDir,
                    providers,
                    chat: {
                      ...config.chat,
                      ...chatDriverPreferenceFields(driverChat, config.chat),
                    },
                    now,
                    uuid,
                    ...(fsPolicy === undefined ? {} : { fsPolicy }),
                    ...(nativeProcesses === undefined ? {} : { nativeProcesses }),
                    ...(built.workOwner === undefined ? {} : { workOwner: built.workOwner }),
                  }),
                  projectConfigDir,
                  homeDir,
                  providers,
                  ...delegationLimits(driverChat),
                },
              }),
          driverLimits: delegationLimits(driverChat, start.loaded),
          startSession: () => built.session.start(),
          modelCatalog: buildChatModelsPort(
            opened,
            providers,
            built.agent.model,
            homeDir,
            now,
            uuid,
            driverChat,
            built.workOwner,
          ),
          altScreen: config.altScreen,
          mouse: config.mouse,
          copyOnSelect: config.copyOnSelect,
          ...(config.chat.maxMessages === undefined
            ? {}
            : { chatMaxMessages: config.chat.maxMessages }),
        } satisfies ReplWiring,
        rebuild,
        reseatRebuild,
      };
    };
    const prepared =
      ownership === undefined ? await prepare() : await ownership.hosts.construct(prepare);
    earlyTransferred = true;
    return await runReplLoop(
      prepared.wiring,
      {
        ...deps,
        interactive,
        ...(printPrompt === undefined ? {} : { printPrompt }),
        ...(unattendedAuto &&
        args.acceptAutoRisks !== undefined &&
        deps.global.verbosity !== 'quiet'
          ? { printNotice: AUTO_ONE_SHOT_FLAG_NOTICE }
          : {}),
        effectAttention,
        ...(ownership === undefined ? {} : { chatLifetime: ownership }),
      },
      prepared.rebuild,
      prepared.reseatRebuild,
    );
  } finally {
    if (ownership === undefined && earlyOpened !== undefined && !earlyTransferred)
      closeQuietly(deps.io, 'session store', earlyOpened.close);
  }
}

/**
 * `relavium chat-resume <sessionId>` (2.N) — reload a persisted session from `history.db` and continue it in
 * the SAME REPL. It rebinds the session's frozen agent + context, reconstructs the in-flight transcript
 * ({@link buildResumedChatSession} over `AgentSession.resume`), seeds the view header from the carried-over
 * state, continues the durable transcript past its last `sequenceNumber`, and drives the shared
 * {@link runReplLoop}. An unknown `sessionId` (or a session with no stored agent snapshot) is a clean exit-2
 * invocation fault. Like `chat`, it ends with **exit code 4**.
 */
export function chatResumeCommand(
  args: ChatResumeCommandArgs,
  deps: ChatResumeCommandDeps,
): Promise<ExitCode> {
  if (deps.invocation === undefined) return chatResumeCommandBody(args, deps);
  const ownership = new SessionChatLifetime(deps.invocation, deps.lifecycle);
  return ownership.execute(() => chatResumeCommandBody(args, deps, ownership));
}

async function chatResumeCommandBody(
  args: ChatResumeCommandArgs,
  deps: ChatResumeCommandDeps,
  ownership?: SessionChatLifetime,
): Promise<ExitCode> {
  assertInstructionFlags(args);
  const effectAttention = createChatEffectAttention(
    deps.io,
    chatIsInteractive(deps.io, deps.global),
    ownership,
  );
  if (args.continueLatest === true && args.sessionId !== undefined)
    throw new CliError('invalid_invocation', '--continue cannot be combined with a session ID.');
  if (
    args.sessionId === undefined &&
    args.continueLatest !== true &&
    !chatIsInteractive(deps.io, deps.global)
  )
    throw new CliError(
      'invalid_invocation',
      'chat resume needs a session ID outside an interactive terminal.',
    );
  if (args.sessionId === undefined && args.continueLatest !== true && ownership === undefined)
    throw new CliError(
      'invalid_invocation',
      'The session picker needs the interactive CLI. Use relavium chat resume <sessionId>.',
    );
  const nativeProcesses = nativeProcessesForInvocation(deps.invocation);
  const now = deps.now ?? Date.now;
  const uuid = deps.uuid ?? randomUUID;

  const grants = admitFsInvocation(deps.global);
  const homeDir = resolveHomeDir({});
  const startingConfig = loadInitialChatConfig(
    {
      cwd: homeDir,
      home: homeDir,
      configPath: deps.global.configPath,
    },
    chatIsInteractive(deps.io, deps.global) && !!deps.networkProfiles?.pages,
  );
  const { loaded: initial, pages } =
    startingConfig instanceof Promise ? await startingConfig : startingConfig;
  if (chatIsInteractive(deps.io, deps.global))
    deps = {
      ...deps,
      global: startDisplay(deps.io, deps.global, initial.config),
    };
  const startingModes = createStartingModeRuntime(
    initial,
    chatIsInteractive(deps.io, deps.global),
    undefined,
    pages,
  );
  const opened = replStore(
    deps.io,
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
        ),
  );
  let chosen = args.sessionId;
  let continueWorkingDir: string | undefined;
  const bookmark: SessionPickerMemory = {};
  let pick: (() => Promise<string | undefined>) | undefined;
  try {
    if (chosen === undefined) {
      let cwd: string;
      try {
        cwd = realpathSync.native(deps.global.cwd);
      } catch {
        throw new CliError('invalid_invocation', 'The current directory is unavailable.');
      }
      // Discovery never changes project. An explicit shell ID keeps its original admission path.
      continueWorkingDir = cwd;
      if (args.continueLatest === true) {
        chosen = opened.store.listSessionPage({ workingDir: cwd, limit: 1 }).sessions[0]?.id;
        if (chosen === undefined)
          throw new CliError(
            'invalid_invocation',
            'No saved session exists for this directory. Start one with relavium chat.',
          );
      } else {
        if (ownership === undefined) throw new CliError('cli_internal', '');
        // Picker presentation uses operator preferences only; a selected session
        // later re-derives its own project and authority, as explicit resume does.
        const pickerConfig = initial;
        const { runStandaloneNativeFlow } = await import('../render/tui/interactive.js');
        pick = () =>
          runStandaloneNativeFlow(
            {
              lifetime: ownership,
              io: deps.io,
              global: deps.global,
              altScreen: pickerConfig.config.altScreen,
            },
            ({ flow }) =>
              runSessionPicker({
                memory: bookmark,
                actions: savedChatActions({
                  flow,
                  opened,
                  cwd,
                  homeDir,
                  assertAdmitting: ownership.surface.work.assertAdmitting,
                }),
                flow,
                store: opened.store,
                cwd,
                paths: displayRoots(cwd, homeDir),
                now,
                assertAdmitting: ownership.surface.work.assertAdmitting,
                runRead: (read) => ownership.surface.work.enter(read),
              }),
          );
        chosen = await pick();
      }
    }
  } catch (cause) {
    if (ownership === undefined) closeQuietly(deps.io, 'session store', () => opened.close());
    throw cause;
  }
  if (chosen === undefined) {
    if (ownership === undefined) closeQuietly(deps.io, 'session store', () => opened.close());
    return EXIT_CODES.success;
  }
  const launched = deps;
  const prepare = async (selectedSessionId: string, host?: SessionHostOwner) => {
    let deps = launched;
    const assertResumeAdmitting = (): void => {
      host?.work.assertAdmitting();
      ownership?.surface.work.assertAdmitting();
    };
    let config: LoadedConfig['config'];
    let projectConfigDir: LoadedConfig['projectConfigDir'];
    let fsPolicy: FsPathPolicy;
    let providers: ProviderResolver;
    let mcpSecretResolver: McpSecretResolver;
    let consentGate: NonNullable<BuildChatSessionOptions['consentGate']>;

    let built: BuiltChatSession;
    let driverChat: ResolvedChatConfig;
    let driverLimits: ReturnType<typeof delegationLimits>;
    const delegationPort = chatIsInteractive(deps.io, deps.global)
      ? createDelegationPort()
      : undefined;
    // The snapshot's provider when it has no key and the REPL is interactive (MVP-A4, deferred): the session
    // opens so `/models` can move it to a provider that has a key, and a message is refused until then.
    let missingKey: ProviderId | undefined;
    let store: ChatStoreController;
    let persister: SessionPersister;
    let intro: string;
    // The ADR-0065 §2 user-pricing overlay (2.5.G S10) — hoisted so the post-try `/clear` rebuild reuses it.
    let resolvePrice: BuildChatSessionOptions['resolvePrice'];
    // The just-built resumed session OWNS its MCP connections; if a pre-loop step after a SUCCESSFUL build throws,
    // the catch must tear them down (the steady-state teardown is runReplLoop's finally, not yet entered). Undefined
    // when no server was declared OR the build self-cleaned its own post-connect fault (see buildResumedChatSession).
    let closeMcp: (() => Promise<void>) | undefined;
    let closeOutputStore: (() => Promise<void>) | undefined;
    try {
      const readResumeSnapshot = () => {
        // The current `[chat]` config governs the resumed turn/cost caps; the agent, model, and context are the
        // frozen originals from the record. An absent session is a clean exit-2 invocation fault.
        const loaded = loadSessionSpendSnapshot(opened.db, opened.store, selectedSessionId);
        if (
          pick &&
          (!loaded?.session.agentSnapshot || !sameSelectedChat(bookmark, loaded.session, opened.db))
        ) {
          bookmark.notice ??= 'Saved chat changed or cannot be restored. Choose again.';
          return undefined;
        }
        if (loaded === undefined) {
          throw new CliError('invalid_invocation', `no session found with id ${selectedSessionId}`);
        }
        if (loaded.session.agentSnapshot === undefined) {
          throw new CliError(
            'invalid_invocation',
            'The session has no stored agent snapshot and cannot be resumed.',
          );
        }
        const savedAgent = loaded.session.agentSnapshot;
        // Recover the original workspace before reading project/workspace selectors. Launch cwd cannot substitute it.
        const originalCwd = loaded.session.context.workingDir;
        if (continueWorkingDir !== undefined && originalCwd !== continueWorkingDir)
          throw new CliError(
            'invalid_invocation',
            args.continueLatest === true
              ? 'The latest saved session has an inconsistent workspace anchor.'
              : 'The selected chat belongs to another folder. Open it there.',
          );
        if (!isAbsolute(originalCwd)) {
          throw new CliError(
            'invalid_invocation',
            'This legacy session has no absolute workspace anchor and cannot be safely resumed.',
          );
        }
        let canonicalCwd: string;
        try {
          canonicalCwd = realpathSync.native(originalCwd);
        } catch {
          throw new CliError(
            'invalid_invocation',
            'The original session workspace is unavailable.',
          );
        }
        if (canonicalCwd !== originalCwd) {
          throw new CliError(
            'invalid_invocation',
            'This legacy session has an ambiguous workspace alias and cannot be safely resumed.',
          );
        }

        return { loaded, savedAgent, originalCwd };
      };
      const snapshot = readResumeSnapshot();
      if (!snapshot) return undefined;
      const { loaded, savedAgent, originalCwd } = snapshot;
      let loadedConfig = startingModes.forBuild(originalCwd).loaded;
      ({ config, projectConfigDir } = loadedConfig);
      fsPolicy = admitChatFsPolicy(grants, originalCwd, config.chat.extraRoots);
      // What the banner shortens the session's directory against: the directory the resume was LAUNCHED from, before the session re-anchors it.
      const launchRoots = displayRoots(deps.global.cwd, homeDir);
      deps = { ...deps, global: Object.freeze({ ...deps.global, cwd: originalCwd }) };
      let historyBound = transcriptBoundFor(chatAltActive(deps, config.altScreen));
      const restore = () =>
        prepareRestoredHistory({
          record: loaded.session,
          messages: loaded.messages,
          memory: savedAgent.memory,
          transcriptBound: historyBound,
          readDisplay: (sequences, finish) =>
            opened.store.loadUserDisplayTexts(selectedSessionId, sequences, finish),
          assertAdmitting: assertResumeAdmitting,
          retry: async () => {
            if (ownership === undefined)
              throw new CliError(
                'invalid_invocation',
                'Saved display text could not be read. Retry chat resume or return to Home.',
              );
            const { runStandaloneNativeFlow } = await import('../render/tui/interactive.js');
            return runStandaloneNativeFlow(
              {
                lifetime: ownership,
                io: deps.io,
                global: deps.global,
                altScreen: config.altScreen,
              },
              ({ flow }) => retryRestoredHistory(flow),
            );
          },
        });
      const restoreIfInteractive = () => chatIsInteractive(deps.io, deps.global);
      let restored = restoreIfInteractive() ? await restore() : [];
      assertResumeAdmitting();
      const abandonResume = () => {
        if (ownership === undefined) closeQuietly(deps.io, 'session store', () => opened.close());
        return undefined;
      };
      if (restored === undefined) return abandonResume();
      const keys = deps.resolveKeys?.(opened.db, loadedConfig);
      providers = deps.providers ?? keys?.providers ?? createProviderResolver(deps.io.env);
      const permissionReadiness = () =>
        providers.inspectReviewedRoute === undefined ? undefined : preparePermissionState();
      const ready = permissionReadiness();
      if (ready !== undefined) {
        await ready;
        assertResumeAdmitting();
      }
      mcpSecretResolver =
        deps.mcpSecretResolver ?? keys?.mcpSecretResolver ?? createMcpSecretResolver(deps.io.env);
      const canConfigureProvider = () =>
        loaded.session.context.modelDeployment === undefined &&
        unavailableSessionEntry(
          savedAgent,
          bindSessionDestinations(
            providers,
            savedAgent,
            loaded.session.context.fallbackDestinations ?? [],
            loaded.session.context.modelDeployment,
            loaded.session.id,
          ),
          loaded.session.id,
        ) === undefined;
      const setupKey = () => {
        if (
          !chatIsInteractive(deps.io, deps.global) ||
          !keys?.prepareInteractiveSetup ||
          !canConfigureProvider()
        )
          return undefined;
        return keys.prepareInteractiveSetup.bind(keys);
      };
      const configure = setupKey();
      if (configure) {
        await configure(
          ownership,
          opened.db,
          startingModeConfigObserver(startingModes.authority),
          deps.global,
        );
        assertResumeAdmitting();
        // Resume keeps the saved agent/model. Only current runtime settings are reloaded.
        loadedConfig = startingModes.forBuild(originalCwd).loaded;
        ({ config, projectConfigDir } = loadedConfig);
        fsPolicy = admitChatFsPolicy(grants, originalCwd, loadedConfig.config.chat.extraRoots);
        // Interactive resume retains its existing missing-key host: setup can
        // be skipped, then /models or a later external key can unblock it.
      }
      const currentBound = transcriptBoundFor(chatAltActive(deps, config.altScreen));
      if (currentBound !== historyBound && chatIsInteractive(deps.io, deps.global)) {
        historyBound = currentBound;
        restored = await restore();
        assertResumeAdmitting();
        if (restored === undefined) return abandonResume();
      }

      // Recheck after a history retry or interactive setup before the actual build.
      const selectionStillCurrent = () => {
        if (pick) {
          const current = opened.store.loadSession(selectedSessionId);
          if (!current?.agentSnapshot || !sameSelectedChat(bookmark, current, opened.db)) {
            bookmark.notice ??= 'Saved chat changed. Choose again.';
            return false;
          }
        }

        return true;
      };
      if (!selectionStillCurrent()) return undefined;
      // The ADR-0065 §2 user-pricing overlay (2.5.G S10), read from the ALREADY-OPEN session db — so a resumed
      // session enforces + tracks a user-priced model exactly like a fresh `chat`. Non-fatal (an empty map on a
      // read fault): a corrupt pricing row must not fail an otherwise-valid resume.
      resolvePrice = readUserPricingOverlay(opened.db);
      consentGate = createConsentGate({
        io: deps.io,
        global: deps.global,
        homeDir,
        prompt: createConsentPrompter(),
      });
      const start = startingModes.forBuild(originalCwd);
      driverChat = start.loaded.config.chat;
      driverLimits = delegationLimits(driverChat, start.loaded);
      const askPort = createAskUserPort();
      const build = (workOwner?: SessionWorkOwner) =>
        (deps.buildResumedSession ?? buildResumedChatSession)({
          requestContext: 'chat',
          ...(deps.networkProfiles ? { networkProfiles: deps.networkProfiles } : {}),
          notesConfig: start.loaded.config.notes,
          undoConfig: chatIsInteractive(deps.io, deps.global)
            ? start.loaded.config.undo
            : undefined,
          deferInstructionsUntilPaint: true,
          instructions: instructionsOptionFor(
            config.instructions,
            args,
            chatIsInteractive(deps.io, deps.global) ? askPort.instructions : undefined,
            start.loaded.config.skills,
          ),
          onRequestContextFault: (notice) => emitLiveNotice(deps.io, notice),
          ...(deps.global.json
            ? {}
            : {
                onRequestContextSent: (notice, summary) => emitLiveNotice(deps.io, notice, summary),
              }),
          startingMode: start.startingMode,
          ...askUserOption(askPort, chatIsInteractive(deps.io, deps.global)),
          ...(delegationPort === undefined ? {} : { delegation: delegationPort.delegates }),
          operatorHomeDir: homeDir,
          operatorConfigPath:
            deps.global.configPath === undefined ? undefined : start.loaded.globalConfigPath,
          ...(workOwner === undefined ? {} : { workOwner }),
          chat: {
            ...config.chat,
            ...chatDriverPreferenceFields(start.loaded.config.chat),
            reviewer: start.loaded.config.chat.reviewer,
            defaultMode: start.loaded.config.chat.defaultMode,
            defaultModeSource: start.loaded.config.chat.defaultModeSource,
            promptCache: start.loaded.config.chat.promptCache,
          },
          fsPolicy,
          ...(deps.managedMacos === undefined ? {} : { managedMacos: deps.managedMacos }),
          ...(nativeProcesses === undefined ? {} : { nativeProcesses }),
          ...(config.maxTokensEstimate === undefined
            ? {}
            : { maxTokensEstimate: config.maxTokensEstimate }),
          // Consent before any stdio MCP spawn (ADR-0084 §1) — every path that opens an agent, not only `run`.
          consentGate:
            workOwner === undefined
              ? consentGate
              : createOwnedSessionConsentGate(
                  {
                    io: deps.io,
                    global: deps.global,
                    homeDir,
                  },
                  workOwner,
                ),
          record: loaded.session,
          recoveredRouteExposure: loaded.recoveredRouteExposure,
          messages: loaded.messages,
          // A keyless snapshot provider is refused before the REPL only where `/models` cannot rescue it.
          deferMissingKey: chatIsInteractive(deps.io, deps.global),
          now,
          providers,
          mcpSecretResolver,
          mcpRegistrations: start.loaded.config.mcpServers,
          ...(resolvePrice === undefined ? {} : { resolvePrice }),
          onBudgetWarning: (warning) => emitLiveNotice(deps.io, budgetWarningText(warning)),
          onCompactionStart: compactionStartNotice(deps.io),
          // ADR-0071 §6: a tier the bound model does not take is WITHHELD at send — and said out loud. Without this the
          // turn runs, the field is gone, and the user is billed at the provider's default tier with nothing to explain
          // why the knob they set did nothing.
          onEffortWithheld: onceEffortNotice((note) => emitLiveNotice(deps.io, note)),
          noticeSurface: chatNoticeSurface(deps.io, deps.global),
          onEffectAttention: effectAttention.note,
          onListenerError: (note: string) => emitLiveNotice(deps.io, note),
          onUnpriced: (note) => emitLiveNotice(deps.io, note),
        });
      const buildSelected = () => (host === undefined ? build() : host.build(build));
      const resumed = await buildSelected();
      if (!start.current()) await discardStaleBuild(resumed);
      closeMcp = resumed.closeMcp;
      closeOutputStore = resumed.closeOutputStore;
      surfaceMcpSkipped(deps.io, resumed.mcpSkipped);
      built = resumed;
      missingKey = resumed.missingKeyProvider;
      // Seed the view header + persister via the SHARED resumed-wiring assembly (the same the `/models` reseat uses):
      // a resumed session never re-emits `session:started`, so the seeded store shows the model + carried cost/turns
      // from the first frame, and the persister continues past the last durable sequence number.
      ({ store, persister } = seedResumedWiring(
        resumed,
        opened,
        deps.global.color,
        now,
        uuid,
        transcriptBoundFor(chatAltActive(deps, config.altScreen)),
        restored,
        loaded,
        'restore',
      ));
      askPort.bind(store);
      const turns = resumed.resumeState.turnCount;
      // `sessionId` is only schema-constrained to a non-empty string (the CLI mints a UUID, but `history.db` is
      // shared with other surfaces) — sanitize it before it reaches the TTY, exactly as `chat-list` does (the
      // agent id is kebab-constrained, so safe raw). Without this the resume banner is the one chat output path
      // that could carry a terminal escape from a crafted stored id.
      // The banner also says where the session lives: it is anchored to its own directory, which is not always the one it was resumed from.
      intro = resumeIntro({
        sessionId: resumed.sessionId,
        agentId: resumed.agent.id,
        turns,
        directory: originalCwd,
        launchRoots,
      });
      const warnIfAtLimit = () => {
        // Pre-flight the hard turn cap: a session resumed under a config whose `[chat].max_turns` is now at/below
        // its prior turn count would have EVERY new turn blocked loudly as `turn_limit` (the engine cap counts the
        // carried turns) with no way forward but /exit. Warn up front (stderr, non-blocking) so the user isn't
        // silently trapped. The session owns the merged host and agent limit.
        const cap = resumed.session.turnLimits.max_turns;
        if (cap !== undefined && turns >= cap) {
          const owner = limitSource(cap, driverLimits.sources?.max_turns);
          const review = chatIsInteractive(deps.io, deps.global)
            ? 'Review /settings limits. Saved turns still count when reopening.'
            : 'Review the configured turn limit and saved agent before reopening.';
          deps.io.writeErr(
            `note: this session has ${turns} turns, at or over its ${cap}-turn cap. New turns will be refused. ${owner}${review}\n`,
          );
        }
      };
      warnIfAtLimit();
    } catch (err) {
      // A pre-loop fault (not-found, no snapshot, build failure, or a post-build setup throw) must not strand the
      // open db handle NOR the spawned MCP children — tear BOTH down (a reject in one must not skip the other), and
      // never let a cleanup fault mask the primary error (best-effort; closeMcp is idempotent + a no-op when unset).
      if (host !== undefined) {
        host.work.failure(err);
        throw err;
      }
      await closeMcp?.().catch(() => warnTeardown(deps.io, 'MCP'));
      await closeOutputStore?.().catch(() => warnTeardown(deps.io, 'output store'));
      closeQuietly(deps.io, 'session store', () => opened.close());
      throw err;
    }

    const resumeDiagnostics = () => {
      const doctorProbes =
        deps.doctorProbes ??
        assembleDoctorProbes({
          display: deps.global.display,
          noticeSurface: chatNoticeSurface(deps.io, deps.global),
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
          // The MCP tier REPORTS the live session's status (read-only) — the bound agent's declared servers (all
          // connected, since this session is live) + the tools the manager dropped. It never re-connects/spawns.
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

      return doctorProbes;
    };
    const doctorProbes = resumeDiagnostics();

    // The `/clear` (ADR-0062 §7) re-drive rebuild: a FRESH session (NOT a re-resume) bound to the resumed agent —
    // `built.agent` is the frozen snapshot agent (no on-disk ref), passed verbatim. Same shared contract as `chat`.
    const rebuildOptions = () => ({
      instructionFlags: args,
      ...(deps.managedMacos === undefined ? {} : { managedMacos: deps.managedMacos }),
      onEffectAttention: effectAttention.note,
      startingModes,
      ...(deps.networkProfiles ? { networkProfiles: deps.networkProfiles } : {}),
      homeDir,
      ...(ownership === undefined ? {} : { ownership }),
      chat: config.chat,
      fsPolicy,
      consentGate,
      ...(nativeProcesses === undefined ? {} : { nativeProcesses }),
      ...(config.maxTokensEstimate === undefined
        ? {}
        : { maxTokensEstimate: config.maxTokensEstimate }),
      now,
      uuid,
      providers,
      mcpSecretResolver,
      opened,
      buildSession: deps.buildSession ?? buildChatSession,
      io: deps.io,
      global: deps.global,
      altScreen: config.altScreen,
    });
    const options = rebuildOptions();
    // A `/clear` rebuild re-reads the user-pricing overlay FRESH from the shared db (buildFreshChatWiring).
    const rebuild = createClearRebuild({ ...options, projectConfigDir });

    // The `/models` reseat rebuild (ADR-0059) — a NEW-model session carrying the transcript, over the SHARED db.
    // Reloads the just-ended session (which may itself already be a resume), so it needs no captured agent.
    const reseatRebuild = createReseatRebuild({
      ...options,
      buildResumedSession: deps.buildResumedSession ?? buildResumedChatSession,
    });

    // A resumed session already landed at idle inside `AgentSession.resume`; calling start() would throw and
    // re-emitting `session:started` would double a lifecycle event. Disclose only once the driver is active.
    const resumedChat = () => {
      return {
        deps,
        wiring: {
          authoringServices: { providers, mcpSecretResolver },
          startingModes,
          built,
          opened,
          store,
          persister,
          doctorProbes,
          ...(delegationPort === undefined
            ? {}
            : {
                delegation: {
                  port: delegationPort,
                  buildSession: createDelegationSessionFactory({
                    parentUsage: built.delegatedUsage,
                    buildSession: deps.buildSession ?? buildChatSession,
                    cwd: built.context.workingDir,
                    projectConfigDir,
                    homeDir,
                    providers,
                    chat: {
                      ...config.chat,
                      ...chatDriverPreferenceFields(driverChat, config.chat),
                    },
                    now,
                    uuid,
                    ...(fsPolicy === undefined ? {} : { fsPolicy }),
                    ...(nativeProcesses === undefined ? {} : { nativeProcesses }),
                    ...(built.workOwner === undefined ? {} : { workOwner: built.workOwner }),
                  }),
                  projectConfigDir,
                  homeDir,
                  providers,
                  ...delegationLimits(driverChat),
                },
              }),
          driverLimits,
          startSession: () => {
            if (
              !chatIsInteractive(deps.io, deps.global) ||
              (built.notes === undefined && built.instructions?.option.mode === 'off')
            )
              void built.announceContextLoaded?.();
          },
          ...(built.connectionNotice !== undefined
            ? { sendGuard: () => built.connectionNotice }
            : missingKey === undefined
              ? {}
              : { sendGuard: missingKeyGuard(providers, missingKey) }),
          onActivated: (isActive, flushNotice) => {
            if (built.connectionNotice !== undefined) store.notice(built.connectionNotice);
            else if (missingKey !== undefined)
              store.notice(resumeMissingKeyNotice(providers, missingKey));
            return reconcileResumedSessionEffects({
              io: deps.io,
              ...(built.workOwner === undefined ? {} : { owner: built.workOwner }),
              db: opened.db,
              sessionId: built.sessionId,
              sanitize: sanitizeInline,
              isActive,
              ...(flushNotice === undefined ? {} : { flushNotice }),
              deliverNotice: (text) => {
                if (chatIsInteractive(deps.io, deps.global)) return store.notice(text);
                else return deps.io.writeErrAcknowledged(`${text}\n`);
              },
            });
          },
          intro,
          modelCatalog: buildChatModelsPort(
            opened,
            providers,
            built.agent.model,
            homeDir,
            now,
            uuid,
            driverChat,
            built.workOwner,
          ),
          altScreen: config.altScreen,
          mouse: config.mouse,
          copyOnSelect: config.copyOnSelect,
          ...(config.chat.maxMessages === undefined
            ? {}
            : { chatMaxMessages: config.chat.maxMessages }),
        } satisfies ReplWiring,
        rebuild,
        reseatRebuild,
      };
    };
    return resumedChat();
  };
  // Only pre-build, recoverable interruptions return undefined. A new selection must
  // come from another visible picker. Fatal faults still follow normal host cleanup.
  const openSelected = async (host?: SessionHostOwner) => {
    let id: string | undefined = chosen;
    while (id !== undefined) {
      const ready = await prepare(id, host);
      if (ready || !pick) return ready;
      host?.work.assertAdmitting();
      bookmark.notice ??= 'Restore cancelled. Choose a chat to try again.';
      id = await pick();
    }
    return undefined;
  };
  const prepared =
    ownership === undefined ? await openSelected() : await ownership.hosts.construct(openSelected);
  if (prepared === undefined) return EXIT_CODES.success;
  return await runReplLoop(
    prepared.wiring,
    {
      ...prepared.deps,
      effectAttention,
      ...(ownership === undefined ? {} : { chatLifetime: ownership }),
    },
    prepared.rebuild,
    prepared.reseatRebuild,
  );
}

/** The in-view notice a resumed session whose provider has no key opens with, and repeats at each refused send. */
function resumeMissingKeyNotice(providers: ProviderResolver, provider: ProviderId): string {
  // This notice is always read inside a live chat. The Home's resolver speaks for the Home's landing (`/providers`), which a chat the Home
  // hosts answers with a pointer only, so there the remedy is the way back to the Home.
  const surface =
    providers.credentialSurface === undefined
      ? undefined
      : chatSurfaceOf(providers.credentialSurface);
  return `${missingKeyMessage(provider, surface)} Or switch to a model whose provider has a key with /models.`;
}

/**
 * Refuse a message while `provider` still has no key — asked at each send, so a key stored meanwhile (in another
 * terminal) lets the next message through. Without it the turn would fail inside the chain with a fixed, opaque
 * "credential resolution failed".
 */
function missingKeyGuard(
  providers: ProviderResolver,
  provider: ProviderId,
): () => string | undefined {
  return () =>
    providerHasKey(providers, provider) ? undefined : resumeMissingKeyNotice(providers, provider);
}

interface ReplStore extends OpenedSessionStore {
  readonly reseatWriter?: (id?: string) => void;
}

/** Standalone chat has one driver. Preserve its claim across both attempts
 * to rebuild the same session, including a paused queue. A clear still
 * releases the previous chat as soon as its persister closes. */
function replStore(io: CliIo, opened: OpenedSessionStore): ReplStore {
  const acquire = opened.claimSessionWriter;
  if (!acquire) return opened;
  let reseating: string | undefined;
  const claims = sessionWriterClaims(
    (id) => id === reseating,
    () => false,
    () => false,
    (release) => closeQuietly(io, 'persister', release),
  );
  return {
    ...opened,
    claimSessionWriter: (id) => claims.retain(id, () => acquire(id))(),
    reseatWriter(id) {
      reseating = id;
      claims.prune();
    },
  };
}

/** What the shared REPL loop needs: a built (fresh or resumed) session, its store/persister, and how to open it. */
interface ReplWiring {
  readonly driverLimits?: ReturnType<typeof delegationLimits>;
  readonly authoringServices?: {
    readonly providers: ProviderResolver;
    readonly mcpSecretResolver: McpSecretResolver;
  };
  readonly startingModes?: StartingModeRuntime;
  /**
   * The live acceptance of `auto`'s risks for a line handler built over a session with no starting-mode authority (a unit test of the handler
   * alone); the authority's own wins, and absent both nothing is accepted (ADR-0174 §3).
   */
  readonly autoAcceptance?: AutoAcceptance;
  readonly built: BuiltChatSession;
  readonly opened: ReplStore;
  readonly store: ChatStoreController;
  readonly persister: SessionPersister;
  /**
   * The chat's delegation wiring (2.6.N): the stable port bound to a host by the line handler, the child-session
   * factory built from this session's host configuration, and the facts the host needs (catalog roots, the
   * parent cap). Absent in a test or an embedding that did not wire delegation; the tools are then never offered.
   */
  readonly delegation?: {
    readonly port: DelegationPort;
    readonly buildSession: DelegationSessionFactory;
    readonly projectConfigDir: string | undefined;
    readonly homeDir: string;
    readonly providers: ProviderResolver;
    readonly parentMaxCostMicrocents: number | undefined;
    readonly parentCostWarn?: boolean;
    readonly maxTotalTokens?: number | undefined;
    readonly maxActive?: number | undefined;
    readonly maxDepth?: number | undefined;
    readonly childMaxCostMicrocents?: number | undefined;
    readonly childMaxTotalTokens?: number | undefined;
  };
  /** The assembled `/doctor` probes (2.5.C S5) — the replCtx's `runDoctor` runs them over the notice channel. */
  readonly doctorProbes: DoctorProbes;
  /** Open the session: `built.session.start()` for a fresh session, a no-op for a resumed one (already idle). */
  readonly startSession: () => void;
  /**
   * Asked before a message is sent and before `/compact` summarises: a refusal text keeps the message from being
   * sent, recorded or persisted (and the summary from being asked for), and is shown instead. Set only by an interactive resume whose provider has no key (MVP-A4); a reseat or `/clear`
   * wiring never carries it, because those builds refuse a keyless provider outright.
   */
  readonly sendGuard?: (release?: {
    provider: string;
    model: string;
    resolver: ProviderResolver;
  }) => string | undefined;
  readonly onActivated?: (
    isActive: () => boolean,
    flushNotice?: NoticeFlush,
  ) => void | Promise<void>;
  /** Resolve a switch only after the line handler has applied the new session's mode and effort. */
  readonly intro?: string | (() => string);
  readonly introIsClear?: true;
  /** `[chat].max_messages` — the default bound a bare `/trim` uses (ADR-0062); absent ⇒ `/trim` needs an inline `n`. */
  readonly chatMaxMessages?: number;
  /** The catalog port of the `/models` popup (ADR-0148 §3; the reseat of ADR-0059) — built per session (its `boundModel` is the current
   *  model). The line handler builds the session's `/models` member over it, for an interactive chat only (`driveOneSession` adds the
   *  default's writer there). */
  readonly modelCatalog?: ChatModelsPort;
  /** `[preferences].alt_screen` (2.6.F, ADR-0068 §e) — forwarded to the ink driver's ctx so it resolves the
   *  full-screen render mode; the plain / `--json` drivers ignore it. Absent ⇒ the phase default. */
  readonly altScreen?: boolean | undefined;
  /**
   * `[preferences].mouse` (2.6.F Step 5e, ADR-0068 §e) — mouse reporting inside the alt screen. Absent ⇒ the phase
   * default. Read exactly ONCE, by `runReplLoop`, from the INITIAL wiring: the mouse is a per-invocation decision that
   * lives in the hoisted `AltScreenController` above the session loop. That is why — unlike {@link altScreen}, which
   * is forwarded to every per-session ink mount — the `/clear` and reseat REBUILD wirings deliberately omit it.
   */
  readonly mouse?: boolean | undefined;
  /** `[preferences].copy_on_select` (2.6.F Step 6e) — read exactly ONCE by {@link runReplLoop}, alongside `mouse`,
   *  and for the same reason: it is resolved against the hoisted mouse decision, above the session loop. */
  readonly copyOnSelect?: boolean | undefined;
}

/**
 * The shared REPL loop driving both `chat` (fresh) and `chat-resume` (2.N): wire the slash-command/message
 * `processLine`, start the persister, hand control to the injected {@link ChatDriver} (ink TTY or plain line
 * loop), and on teardown emit the session's sole terminal (`session:cancelled`, idempotent) + close the
 * persister and the db. `/exit`, `/cancel`, and an input-stream EOF all end the session with **exit code 4**.
 */
/** The session-control surface a driver wires to its keys + the `/mode`/`/effort` commands (ADR-0057/ADR-0066). */
export interface ChatModeControl {
  /** Mid-turn abort (EA7) — abort the in-flight turn, keeping the session alive. */
  readonly onAbort: () => void;
  /**
   * Switch the chat mode: update the footer + re-apply the turn policy on the same session (no reseat). The ONE mode setter after the
   * session's start (`Shift+Tab` in both hosts, a typed `/mode <name>`, the `/mode` popup): while a turn runs it refuses; in an
   * interactive session every change appends a content-free record row first (ADR-0148 §6), a WIDENING change is applied only if that row
   * landed (a narrowing always applies; the amended D-4), and a change into
   * `accept-edits` or `auto` is announced with its effect. Returns whether the requested mode (a non-interactive session clamps it to
   * `ask`) is in force now: `false` for a refusal, which has already said why.
   */
  readonly onModeChange: (mode: ChatMode, via?: 'cycle') => boolean;
  /**
   * Push a turn policy WITHOUT changing the chat's mode or footer. Used for one host-owned turn that must be
   * stricter than the mode in force — the delegated-result delivery turn is decided as `ask` so a poisoned worker
   * result cannot ride `auto` into an unasked write or command. The next ordinary turn applies the mode again.
   */
  readonly applyTurnPolicy: (mode: ChatMode, options?: ChatModePolicyOptions) => void;
  /**
   * The host's step before it hands the engine a turn (a queued turn included): `auto` is in force only while the operator's acceptance still
   * stands ([ADR-0174](../../../../docs/decisions/0174-auto-acts-on-its-own-once-the-person-has-accepted-its-risks.md) §3). The record can be
   * withdrawn in another chat or another process, so this re-reads it (cached by the file's stamp); a chat in `auto` whose acceptance is gone moves
   * to `ask` and says so. A read that fails counts as not accepted. A turn already running finishes.
   */
  readonly beforeTurn: () => void;
  /**
   * Set the session's reasoning-effort tier ([ADR-0066](../../../../docs/decisions/0066-normalized-reasoning-effort-control.md) §5)
   * — the `/effort` command + the `/models` effort sub-step wire to this. It pushes the SESSION override (a per-turn
   * update on the SAME instance — no reseat, no context/tool loss) and updates the footer; the effect lands on the
   * next turn. The tier is still per-model gated at send, so on a non-reasoning model the footer stays clear.
   */
  readonly onSetEffort: (effort: ReasoningEffort) => void;
  /** The commands approved for this session (the exact-argv memory of the mode policy), for `/permissions` (ADR-0118 §2). */
  readonly commandApprovals: SessionCommandApprovals;
  readonly noteUndoWrite: () => void;
  readonly noteWorkflowWrite: () => void;
  /** The chat's reviewer (ADR-0158): its settings, model check and state, for the surfaces and the typed-window feed. */
  readonly reviewer: ReviewerControl;
}

/**
 * Wire the reseat-less chat mode system (ADR-0057) for a built session — used by BOTH the `chat`/`chat-resume`
 * REPL and the 2.5.B Home's in-process chat, so the full-capability host is NEVER live without the fail-closed
 * approval regime. It builds the session-scoped mode env (the once/always cache, the governed hide-set from the
 * effective tool defs, the workspace-anchored protected-path check; the interactive prompt IS the store's
 * `requestApproval`) and **applies the initial mode immediately** — so the regime is active from the first turn
 * (default `ask` shows a card for every governed action). The returned `onModeChange` re-applies on a Shift+Tab / `/mode`
 * between turns; while a turn runs it only shows a notice.
 */
/**
 * Whether the chat's terminal can both display a question and read its answer.
 * The driver, consent and mode controls use the same capability test.
 */
export function chatIsInteractive(
  io: Pick<CliIo, 'stdoutIsTty' | 'stdinIsTty' | 'env'>,
  global: Pick<GlobalOptions, 'json'>,
): boolean {
  return isInteractiveTerminal({
    stdinIsTty: io.stdinIsTty,
    stdoutIsTty: io.stdoutIsTty,
    env: io.env,
    json: global.json,
  });
}

/**
 * The wording of the notices a chat session composes (unpriced model, withheld tier): the interactive chat's remedies name its own commands,
 * and a plain or `--json` chat is scripted output that reads the shell wording (it has no `/models` to open).
 */
export function chatNoticeSurface(
  io: Pick<CliIo, 'stdoutIsTty' | 'stdinIsTty' | 'env'>,
  global: Pick<GlobalOptions, 'json'>,
): NoticeSurface {
  return noticeSurfaceOf(chatSurface(chatIsInteractive(io, global)));
}

/**
 * The surface a chat handler serves, from whether a person can answer it: a chat on a terminal reads as the stand-alone chat (the chat the Home
 * hosts has the same notice class, which is all this is used for), a plain or `--json` one is scripted output on the shell.
 */
function chatSurface(interactive: boolean): Surface {
  return interactive ? 'standalone-chat' : 'shell';
}

/**
 * How a mode change refused while a turn runs is said (SE7-1): on the host's channel, where it shows at once, or, for a control with no channel,
 * in the transcript, so the key is never silent. The words say a turn is running (`Esc stops the running turn`), which stops being true when the
 * turn ends, so the control that raised them withdraws them then (its topic, with no text), once however many times the key was pressed: they
 * must not stay on the hint row for the rest of their few seconds, claiming a turn that is over.
 */
function refuseModeChangeWhileRunning(
  store: Pick<ChatStoreController, 'getSnapshot' | 'notice' | 'subscribe'>,
  announce: Announce | undefined,
): () => void {
  let stopWatching: (() => void) | undefined;
  return () => {
    if (announce === undefined) {
      store.notice(MODE_CHANGE_RUNNING_NOTICE);
      return;
    }
    announce(MODE_CHANGE_RUNNING_NOTICE, 'mode');
    if (stopWatching !== undefined) return;
    stopWatching = store.subscribe(() => {
      if (store.getSnapshot().state.status === 'running') return;
      stopWatching?.();
      stopWatching = undefined;
      announce('', 'mode');
    });
  };
}

export function createChatModeControl(
  built: Pick<
    BuiltChatSession,
    | 'session'
    | 'liveEvidence'
    | 'tools'
    | 'context'
    | 'agent'
    | 'fsPolicy'
    | 'startingMode'
    | 'verifyScripts'
    | 'attentionBell'
    | 'instructionFloor'
    | 'confinement'
    | 'projectConfinementObservation'
    | 'notes'
    | 'instructions'
    | 'reviewer'
    | 'modelOrigin'
    | 'providerHasKey'
    | 'operatorHomeDir'
    | 'boundEffortTiers'
    | 'mcpAttachmentObservations'
    | 'networkReview'
  >,
  store: ChatStoreController,
  opts: {
    readonly interactive?: boolean;
    readonly decisionLog?: ApprovalDecisionLog;
    /**
     * What a command's card shortens its directory against (the project and the home, ADR-0145 §8); `undefined` ⇒ the card draws it as it is.
     * A required key, so that a host that forgets it does not silently draw the absolute path.
     */
    readonly commandPaths: DisplayPathRoots | undefined;
    /**
     * Append the content-free record of an effective mode change (`from` → `to`, never equal) to the session, and say whether it landed
     * (ADR-0148 §6). A WIDENING change is applied ONLY when this returns `true`; a narrowing applies either way (its record is best
     * effort, the amended D-4). Asked on an interactive session only, never for the initial mode
     * (the session's start is not a change; the config that chose it is its record) and never for the non-interactive clamp. The chat's
     * line handler supplies it from the session's persister; absent ⇒ changes apply unrecorded (a unit test of the policy alone).
     */
    readonly recordModeChange?: (from: ChatMode, to: ChatMode) => boolean;
    /**
     * The host's own transient notification (ADR-0148 §2 and §6): what a change into `accept-edits` or `auto` says, and why a change that
     * could not be recorded did not happen. Never the transcript. Absent ⇒ nothing is announced.
     */
    readonly announce?: Announce;
    /**
     * The live acceptance of `auto`'s risks when the build carries no starting-mode authority (a unit test of the control alone); the authority's
     * own wins, and absent both nothing is accepted (ADR-0174 §3).
     */
    readonly autoAcceptance?: AutoAcceptance;
  },
): ChatModeControl & { readonly configuredAuto: () => boolean } {
  // The interactive prompt is the store's `requestApproval`, answered by the ink UI / Home controller. On a
  // NON-interactive driver (plain non-TTY, or `--json`) NOTHING answers it — `store.requestApproval` would
  // return an unanswerable promise and DEADLOCK the turn (High 9). So a non-interactive session uses a
  // reject-immediately prompt: a governed dispatch in `accept-edits`/`auto` is denied (never a hang), mirroring
  // the one-shot `agent run`. `interactive` defaults true (the ink REPL + the Home are always a TTY).
  const interactive =
    (opts?.interactive ?? true) && (built.startingMode?.authority.interactive ?? true);
  store.setAttentionBell?.(built.attentionBell !== false);
  if (interactive && built.networkReview?.sources) store.bindSources?.(built.networkReview.sources);
  const prompt: ApprovalPrompt = interactive
    ? store.requestApproval
    : nonInteractiveApprovalPrompt('on this non-interactive driver');
  const reviewer = createReviewerControl({ built, store, interactive });
  const modeEnv = makeChatModeEnv({
    interactive,
    ...(built.liveEvidence ? { liveEvidence: built.liveEvidence } : {}),
    ...(built.startingMode === undefined
      ? {}
      : { startingModeAuthority: built.startingMode.authority }),
    ...(opts.autoAcceptance === undefined ? {} : { autoAcceptance: opts.autoAcceptance }),
    session: built.session,
    tools: built.tools,
    workspaceDir: built.context.workingDir,
    commandPaths: opts.commandPaths,
    reviewer: reviewer.port,
    onReviewed: (callId) => {
      store.markReviewed(callId);
    },
    instructionFloor: built.instructionFloor,
    ...(built.confinement === undefined ? {} : { confinement: built.confinement }),
    decisionLog: opts.decisionLog,
    ...(built.verifyScripts === undefined ? {} : { verifyScripts: built.verifyScripts }),
    ...(built.fsPolicy === undefined ? {} : { fsPolicy: built.fsPolicy }),
    onAutoLost: () => {
      narrowAuto();
    },
    prompt,
    // The command card words "this exact command" for the session (ADR-0118 §1), so it is offered wherever a person can answer; a headless
    // surface answers nothing and never reaches a card.
    ...(interactive
      ? {
          commandSessionGrants: true,
          notify: (message: string): void => {
            store.notice(message);
          },
        }
      : {}),
    ...(interactive ? { onToolLiveEvent: store.applyToolLiveEvent } : {}),
  });
  // Detection is warmed once the chat is up, so the first command of an `auto` turn does not pay for the probe: nothing is said about the
  // result (in `auto` only verify commands run confined, where a profile is active, and nothing asks about it; ADR-0174 §4). A failed probe
  // is the policy's own to meet when it decides a command (`autoCommand` awaits the same detection).
  if (interactive)
    setImmediate(() => {
      void built.confinement?.detect().catch(() => undefined);
    });
  // In `auto` a nested instruction source that needs approval does not stall the turn: it is named in a notice and offered after it (ADR-0174
  // §3.6). The session asks the store, so a narrowing out of `auto` or a mode change between turns is read as it stands.
  built.instructions?.setDeferNested(() => store.getSnapshot().mode === 'auto');
  const refuseWhileRunning = refuseModeChangeWhileRunning(store, opts.announce);
  // A one-shot `--mode auto` run has no person and is still `auto` (ADR-0174 §3.5): its authority says so, and it starts in `auto` with the
  // authority's own explicit selection. Every other non-interactive start is `ask`.
  const unattendedAuto = !interactive && built.startingMode?.authority.unattendedAuto === true;
  const initialMode = interactive
    ? (built.startingMode?.mode ?? store.getSnapshot().mode)
    : unattendedAuto
      ? 'auto'
      : 'ask';
  let configuredAuto = initialMode === 'auto' && built.startingMode?.origin === 'configured';
  store.setMode(initialMode);
  applyChatMode(
    modeEnv,
    initialMode,
    interactive || unattendedAuto ? built.startingMode : undefined,
  );
  // A configured `auto` start without the operator's current acceptance began in `ask` (ADR-0174 §3): one notice says why, never a refusal.
  const attachments = interactive ? built.mcpAttachmentObservations?.() : undefined;
  if (attachments?.some((row) => row.failed || row.incompatible || row.collision)) {
    const count = attachments.reduce((sum, row) => sum + (row.incompatible ?? 0), 0);
    const reason = count
      ? ` ${count} ${count === 1 ? 'tool ID exceeds' : 'tool IDs exceed'} 64 characters.`
      : '';
    const conflict = attachments.some((row) => row.collision)
      ? ' Duplicate MCP tool IDs were hidden.'
      : '';
    store.notice(
      'Some MCP tools are unavailable.' + reason + conflict + ' Review /mcp before reconnecting.',
    );
  }
  if (interactive && built.startingMode?.ignoredAddition === true) store.notice(IGNORED_DOMAINS);
  if (interactive && built.startingMode?.acceptanceNotice !== undefined)
    store.notice(built.startingMode.acceptanceNotice);
  // ADR-0066/0071: seed the footer's effort indicator from the session's initial effective tier (override ??
  // agent), shown only when the bound model actually has a tier to control. Mirrors applyChatMode's seed above.
  //
  // The predicate is `effortTiersFor` — the SAME one the picker, the `/effort` command and the engine's gate ask.
  // It used to be `modelSupportsReasoning`, an id heuristic over the hand-typed pricing table, and the two
  // disagreed on sixteen shipped models: on `claude-sonnet-4-5` the picker offered five tiers and the engine sent
  // the chosen one, while this line decided the model was not capable and suppressed the footer — so the user was
  // billed for extended thinking with no indicator that it was on, and `/effort` could never show a ✓ on the tier
  // it had itself just bound.
  const tiers = built.boundEffortTiers ?? effortTiersFor(built.agent.model, built.agent.provider);
  const seeded = built.session.reasoningEffort;
  const seedAccepted = seeded !== undefined && tiers.includes(seeded);
  store.setReasoningEffort(seedAccepted ? seeded : undefined, built.boundEffortTiers);
  if (seeded !== undefined && !seedAccepted && built.boundEffortTiers === undefined) {
    // A tier the CURRENT model will not take — and the config keeps a `reasoning_effort` across a model-only
    // default write, so this is the ordinary way to arrive here: set `off` on a model that could disable, switch
    // the default model, and the tier stays behind. It is inert now, and being inert SILENTLY is the expensive
    // half: a user who deliberately turned reasoning off on `gemini-2.5-pro` — which cannot disable thinking at
    // all — would otherwise see `effort: off` in the footer while Google thought, and billed, on every turn.
    store.notice(
      effortRejectedNote(
        built.agent.model,
        seeded,
        tiers,
        noticeSurfaceOf(chatSurface(interactive)),
        built.agent.provider,
      ),
    );
  }
  /**
   * ADR-0174 §3: `auto` is in force only while the operator's acceptance stands. The record can be withdrawn in another chat or process, so the host
   * re-reads it before every turn (a queued one included), when a popup reads the mode in force, and when a decision finds it gone, and narrows the
   * chat out of `auto` here: footer, policy, Notes, the durable record (best effort, ADR-0148 §6) and one notice.
   */
  let temporaryPolicy: ChatModePolicyOptions | undefined;
  function narrowAuto(): void {
    if (!interactive || store.getSnapshot().mode !== 'auto') return;
    if (modeEnv.autoAcceptance.reread()) return;
    configuredAuto = false;
    opts.recordModeChange?.('auto', 'ask');
    store.setMode('ask');
    // A reread during delegated delivery narrows the lasting mode without
    // re-enabling network tools or standing grants for this turn.
    applyChatMode(modeEnv, 'ask', undefined, undefined, temporaryPolicy);
    opts.announce?.('', 'mode');
    built.notes?.setMode('ask'); // Notes captured under `auto` read the mode too: a narrowing reaches them in the same breath
    store.notice(
      modeEnv.autoAcceptance.readFailed() ? AUTO_UNREADABLE_NOTICE : AUTO_WITHDRAWN_NOTICE,
    );
  }
  return {
    reviewer,
    configuredAuto: () => configuredAuto,
    commandApprovals: modeEnv.cache,
    noteWorkflowWrite: () => {
      if (modeEnv.cache.noteWrite() && store.getSnapshot().mode !== 'auto')
        store.notice('Workflow save approved. Verify commands ask again in this chat.');
    },
    noteUndoWrite: () => {
      // In `auto` no command asks for its class: the kind is paused all the same, and the note would be false.
      if (modeEnv.cache.noteWrite() && store.getSnapshot().mode !== 'auto')
        store.notice('Files were reverted: verify commands ask again in this chat.');
    },
    onAbort: () => {
      // A turn the person stopped leaves no offers behind: the sheet would open on the screen they just took back.
      if (built.instructions?.dropDeferred() === true) store.notice(NESTED_NOT_OFFERED_NOTICE);
      built.session.abort(); // void-returning: block body so it never forwards abort()'s return value
    },
    applyTurnPolicy: (next, options) => {
      temporaryPolicy = options;
      applyChatMode(
        modeEnv,
        next,
        configuredAuto && next === 'auto' ? built.startingMode : undefined,
        undefined,
        options,
      );
    },
    beforeTurn: narrowAuto,
    onModeChange: (requested, via) => {
      // The engine takes the turn policy ONCE, when a turn starts, so a mode applied mid-turn cannot reach the turn
      // that is running: the footer would show `ask` while that turn's later writes were still approved without a
      // card. Both surfaces (this chat and the Home) reach the mode only through here, so the refusal lives here.
      if (store.getSnapshot().state.status === 'running') {
        // OD-1 (ADR-0148 §6): a mode change leaves the status line and one transient notification, never a row of the transcript. A control
        // built with no channel says it in the transcript instead, so the key is never silent.
        refuseWhileRunning();
        return false;
      }
      // ADR-0174 §3: `auto` needs the operator's current acceptance, read again here (a withdrawal made elsewhere must not be widened past by a
      // stale value). Without it an explicit request is refused and `Shift+Tab` skips `auto` (accept-edits → ask); each says why. The words are
      // said AFTER the change is applied, so the word a narrowing withdraws does not take them off the row.
      let mode = requested;
      let needsAcceptance = false;
      if (interactive && mode === 'auto' && !modeEnv.autoAcceptance.reread()) {
        needsAcceptance = true;
        if (via !== 'cycle') {
          if (opts.announce === undefined) store.notice(AUTO_NEEDS_ACCEPTANCE_NOTICE);
          else opts.announce(AUTO_NEEDS_ACCEPTANCE_NOTICE, 'mode');
          return false;
        }
        mode = nextMode('auto');
      }
      const effective = interactive ? mode : 'ask';
      const from = store.getSnapshot().mode;
      const changes = interactive && from !== effective;
      // ADR-0148 §6 (the lead's amended D-4): RECORD FIRST. A WIDENING change is applied only if its row landed; one whose record cannot
      // be written is refused, in one line on the host's channel, and the session is not latched (its egress stays): a lost record of
      // authority is refused rather than dropped. A NARROWING change always applies and its record is best effort: refusing it would keep
      // the session in the wider mode, the wrong direction, so a lost row is neither announced nor latched.
      if (changes && opts.recordModeChange !== undefined) {
        const recorded = opts.recordModeChange(from, effective);
        if (!recorded && widensAuthority(from, effective)) {
          opts.announce?.(MODE_NOT_RECORDED_NOTICE, 'mode');
          return false;
        }
      }
      configuredAuto = false;
      store.setMode(effective);
      // `auto` is only reached after the read above found it accepted: it is not read a second time, so the footer and the policy agree.
      applyChatMode(modeEnv, effective, undefined, effective === 'auto' ? true : undefined);
      // Whatever started it (the popup, `Shift+Tab`, a typed `/mode auto`), a change into a mode that approves without a card says what it
      // does; the status line already shows the mode's name.
      if (changes) {
        // A change into a mode with no word of its own (a narrowing: the status line is its confirmation) withdraws the word of the mode it
        // left, which would otherwise stay on the row for its few seconds claiming authority the chat no longer has.
        if (announcesEffect(effective))
          opts.announce?.(
            modeChangedNotice(
              effective,
              built.projectConfinementObservation?.preferences?.commandIsolation,
            ),
            'mode',
          );
        else opts.announce?.('', 'mode');
      }
      if (needsAcceptance) {
        if (opts.announce === undefined) store.notice(AUTO_NEEDS_ACCEPTANCE_NOTICE);
        else opts.announce(AUTO_NEEDS_ACCEPTANCE_NOTICE, 'mode');
      }
      return true;
    },
    // ADR-0066 §5: push the SESSION override (no reseat) + update the footer. The tier is gated per-model at send,
    // so the footer reflects it only on a reasoning-capable model. The override lives on THIS session instance only
    // (it does not survive a reseat — a model change rebuilds the session, carrying its own picked effort via the
    // ReseatTarget); so on a non-reasoning model the tier is stored but inert until the very next same-model turn.
    onSetEffort: (effort) => {
      built.session.setReasoningEffort(effort);
      // The footer shows the tier ONLY if the model will actually take it. Every caller of this setter already
      // filters — the overlay lists only accepted tiers, `/effort <tier>` refuses the rest — so this is the
      // belt to their braces, and it is the line that used to lie: it asked a boolean that said `true` for
      // `claude-sonnet-4-5` and `false` for models the picker was happily binding tiers on.
      store.setReasoningEffort(
        effort !== undefined && tiers.includes(effort) ? effort : undefined,
        built.boundEffortTiers,
      );
    },
  };
}

/** The slash-aware line handler + the session's cancel/stop state + the mode/abort control (ADR-0057). */
export interface ChatLineHandler extends ChatModeControl {
  /** Home retained the live instance after a build-first clear refusal. */
  readonly resumeAfterFailedClear: () => void;
  /** Handle one line (a slash command or a message); awaits the turn for a message. */
  readonly processLine: (
    raw: string,
    display?: string,
    source?: SubmittedNoteSource,
    admit?: QueuedTurnAdmission,
    onPause?: OnBudgetPause,
  ) => Promise<void>;
  readonly sendLiteral: (message: string) => Promise<void>;
  /** Emit the session's sole terminal (`session:cancelled`, idempotent) — the teardown caller fires it. */
  readonly cancelOnce: () => void;
  /** `true` once `/exit`, `/cancel`, `/clear`, or a `/models` reseat has run — the driver stops reading input. */
  readonly shouldStop: () => boolean;
  /** WHY the loop stopped (ADR-0062 §7 · ADR-0059) — `'reseat'` after a `/models` switch, `'clear'` after a `/clear`,
   *  else `'exit'`. The standalone re-drive loop swaps in a new-model / fresh session accordingly; the Home reads it
   *  to swap-in-place vs. return to the bare Home. */
  readonly stopReason: () => ChatStopReason;
  /** Request a mid-session model switch (ADR-0059) — sets the stop state + captures the target for the reseat. */
  readonly onReseat: (target: ReseatTarget) => void;
  /** The captured reseat target once {@link onReseat} fired (else `undefined`) — {@link driveOneSession} reads it. */
  readonly reseatTarget: () => ReseatTarget | undefined;
  /** The agent this session is bound to, as the `/agent` popup and notice show it ([ADR-0140](../../../../docs/decisions/0140-management-browsers-the-run-drill-down-and-the-durable-run-detail.md)
   *  §3): read from the definition the session holds, never from a file, with the reasoning tier the session is using now; built afresh
   *  on every call. */
  readonly boundAgent: () => BoundAgentView;
  /**
   * What the report popups read from this session (ADR-0148 §10): the bound agent, the session's cost (read and released), the project's
   * catalog and the keys of a chat. Present on an interactive session only; the host adds the surface, the owner and the glyph form.
   */
  readonly reports: ReportMembers | undefined;
  /**
   * What the settings popups read and apply from this session (ADR-0148 §3, §6; MVP-11 step 5): the members of `/mode`, `/effort`, `/models`
   * (where the catalog is wired) and `/permissions` (its one port over this session's approvals and the recent decisions), and the announcement
   * this handler routes to the host's channel ({@link setAnnouncer}). Present on an interactive session only; the host adds the surface and the
   * owner.
   */
  readonly settings: SettingsMembers | undefined;
  /**
   * Bind (or, with `undefined`, unbind) the host's own transient notification (ADR-0148 §2 and §6: `NotificationChannel.notify` with no
   * popup as its source, so it outlives a popup that closes): where this session's mode control and its typed settings report a change
   * and a refusal instead of the transcript. Until a host binds it, those announcements are dropped (the status line still shows the
   * mode). A plain, `--json` or one-shot chat never binds it and keeps its text output.
   */
  readonly setAnnouncer: (announce: Announce | undefined) => void;
  /** The same bounded Earlier list for the standalone and Home popups. */
  readonly activityHistory: ReturnType<typeof activityWithHistory>;
  /** Detach only after joining the foreground host, so the final inline settlement is retained. */
  readonly releaseActivityHistory: (() => void) | undefined;
  /** The chat's delegation host, or `undefined` when this surface did not wire delegation (Phase 2.6.N). */
  readonly delegationHost: DelegationHost | undefined;
  /** Stop and close every child session; the host's signal also does this on teardown. */
  readonly closeDelegations: () => Promise<void>;
}

/**
 * Validate the arg tokens of a resolved REPL command against what it declares, returning a ready-to-emit
 * rejection message or `undefined` when the tokens are acceptable. Two rules: (1) every token must be a
 * declared flag or a declared positional VALUE (a zero-arg command rejects ANY token — so `/exit now` fails);
 * (2) a `{ name, values }` positional is a SINGLE value, so more than one positional-value token
 * (`/mode plan accept-edits`) is rejected rather than silently dropping the extras downstream. When the command
 * declares a positional, the rejection lists its valid values (so `/mode aggressive` teaches the names). Bad
 * tokens are sanitized (non-printable → `?`, truncated) so a crafted arg can't smuggle a control sequence.
 */
function validateSlashTokens(command: ReplCommand, tokens: readonly string[]): string | undefined {
  if (command.name === 'edit' && tokens.length > 1) return 'Use /edit or /edit --here.';
  if (command.name === 'cost' && tokens.includes('--release') && tokens.includes('--receipts'))
    return 'Inspect receipts separately with /cost --receipts. Nothing was released.';
  const flags = new Set((command.args ?? []).map((arg) => arg.flag));
  const positional = command.positional;
  const positionalValues = positional?.values ?? [];
  // A positional with an EMPTY `values` list is a FREE positional (any single token — e.g. `/trim 50`); a
  // non-empty list is a fixed allowlist (`/mode plan`). Only a fixed positional teaches its valid values.
  const freePositional = positional !== undefined && positionalValues.length === 0;
  const validHint =
    positional === undefined || freePositional ? '' : ` Valid: ${positionalValues.join(', ')}.`;
  const nonFlag = tokens.filter((token) => !flags.has(token)); // candidate positional value(s)
  // Reject a non-flag token unless it is the FREE positional's value or a declared FIXED positional value (a
  // zero-positional command rejects ANY non-flag token — so `/exit now` still fails).
  const invalidArgument = () => {
    if (!freePositional) {
      const bad = nonFlag.find((token) => !positionalValues.includes(token));
      if (bad !== undefined) {
        const hint = command.rejectHint === undefined ? '' : ` ${command.rejectHint}`;
        if (flags.size > 0) return `/${command.name} accepts ${[...flags].join(' or ')}.`;
        return positional === undefined
          ? `/${command.name} accepts no arguments.${hint}`
          : `/${command.name} needs a valid ${positional.name}.${validHint}${hint}`;
      }
    }

    return undefined;
  };
  const issue = invalidArgument();
  if (issue !== undefined) return issue;
  // A single positional value (fixed OR free) — more than one is rejected, not silently dropped downstream.
  if (positional !== undefined && nonFlag.length > 1) {
    return `/${command.name}: takes a single ${positional.name} value (got ${nonFlag.length}).${validHint}`;
  }
  return undefined;
}

/** The text of an `/export` fault: the person-facing message when a work owner tracks the session, else the thrown error's own message. */
function exportFailureText(shown: unknown, tracked: boolean): string {
  if (tracked) return toUserFacing(shown).message;
  return shown instanceof Error ? shown.message : String(shown);
}

/** Why `/workflows` could not list, in the fault's own sanitized words, its code when it has none, and a fixed sentence for anything else. */
function workflowListFailureReason(shown: unknown): string {
  if (!(shown instanceof CliError)) return 'unexpected error';
  return shown.message === '' ? shown.code : sanitizeUntrustedInline(shown.message);
}

/**
 * The `/mode` member of a chat's settings port ([ADR-0148](../../../../docs/decisions/0148-a-user-started-report-setting-or-flow-is-a-centred-popup.md)
 * §3, §6), or none where the chat has no startup-default writer (`save`): then a bare `/mode` is dispatched and lists the modes, as it did.
 * The popup reads the mode in force from the chat's store, applies to this chat through the session's one mode setter, and hands new chats
 * to `save`, whose result the popup says on the host's channel.
 */
function chatModeSettings(
  control: Pick<ChatModeControl, 'onModeChange' | 'beforeTurn'>,
  store: Pick<ChatStoreController, 'getSnapshot'>,
  save: ChatReplDeps['saveStartupDefault'],
  startup: ChatReplDeps['readStartupDefault'],
  autoRisks: ChatReplDeps['autoRisks'],
  undoAvailable: () => boolean,
  reviewerOn: () => boolean,
): SettingsMembers['mode'] {
  if (save === undefined || autoRisks === undefined) return undefined;
  return {
    scope: 'chat',
    current: () => {
      // A popup that reads the mode in force must not show `auto` for a chat whose acceptance went elsewhere since its last turn.
      control.beforeTurn();
      return store.getSnapshot().mode;
    },
    undoAvailable,
    reviewerOn,
    apply: (mode) => control.onModeChange(mode),
    startup: startup ?? (() => undefined),
    autoRisks,
    // The confirmation says the chat stays in the mode it is in NOW (read at the hand-off, after the list has closed).
    saveStartupDefault: (mode, acceptRisks) =>
      acceptRisks === true
        ? save(mode, store.getSnapshot().mode, true)
        : save(mode, store.getSnapshot().mode),
  };
}

/**
 * Build the slash-aware line handler shared by the chat REPL loop (`runReplLoop`) and the 2.5.B Home's in-tree
 * chat driver: `/exit` stops; `/cancel` ends the (resumable) session AND stops; `/export` scaffolds a workflow
 * between turns; an unknown slash warns; anything else is appended + persisted + sent as a turn. The cancel/stop
 * state is internal — the caller reads it via `shouldStop` and fires the terminal via `cancelOnce` on teardown.
 */
function foregroundDraftNextAction(
  draft: ArtifactDraft,
  options: DraftHostOptions,
  attended: boolean,
): string {
  if (draft.reviewOnly !== true)
    return draft.kind === 'workflow'
      ? 'Say “review draft” to inspect, save to the project, and independently confirm a run.'
      : 'Say “review draft” to inspect and save the project agent. Return to the Home and open /agents to start it.';
  if (draft.catalogBindings !== undefined)
    return draft.kind === 'workflow'
      ? 'Say “review draft” to inspect the in-memory YAML. To save a workflow to the project, say “replace draft: Create a project workflow…” and review its destination.'
      : 'Say “review draft” to inspect the in-memory YAML. To save an agent to the project, say “replace draft: Create a project agent…” and review its destination.';
  if (
    attended &&
    options.canSave?.() !== false &&
    (draft.privateOrigin === 'generated' || draft.privateOrigin === 'pasted')
  )
    return (
      'Say “review draft” to inspect, run temporarily or keep the draft.' +
      (canTestDraft(draft, options) ? ' For a sample, say “test draft: <sample>”.' : '')
    );
  if (canTestDraft(draft, options))
    return 'Test on text: say “test draft: <sample>”. Or “review draft” to inspect, keep privately or copy to your library. Text sample only; no private runtime.';
  if (draft.kind === 'workflow')
    return 'Say “review draft” to inspect, keep privately or copy to your library. To run a project workflow, start with “replace draft: Create a project workflow…”; save and launch are separate.';
  return 'Say “review draft” to inspect, keep privately or copy to your library. To create a project agent, start with “replace draft: Create a project agent…”.';
}

export function createChatLineHandler(
  wiring: Pick<
    ReplWiring,
    | 'built'
    | 'opened'
    | 'store'
    | 'persister'
    | 'doctorProbes'
    | 'chatMaxMessages'
    | 'sendGuard'
    | 'startingModes'
    | 'modelCatalog'
    | 'autoAcceptance'
    | 'authoringServices'
    | 'delegation'
    | 'driverLimits'
  >,
  deps: ChatReplDeps,
): ChatLineHandler {
  const { built, opened, store, persister, doctorProbes } = wiring;
  const names = createChatNameStore(opened.db);
  const refreshName = () => {
    try {
      const current = names.read(built.sessionId, built.context.workingDir);
      const label = safeChatTitle(current?.title);
      store.setChatTitle(
        label || (current?.hidden || persister.hasSavedTurns ? 'Untitled' : ''),
        !!label && current?.clipped === true,
      );
      return current;
    } catch {
      store.setChatTitle('Untitled');
      return undefined;
    }
  };
  refreshName();
  store.bindSessionTurnCap(() => {
    const cap = built.session.turnLimits.max_turns;
    return cap !== undefined && built.session.completedTurnCount >= cap ? cap : undefined;
  });
  if (built.skills !== undefined && persister.attachActiveContext !== undefined) {
    built.skills.bindStore(createActiveContextStore(opened.db));
    persister.attachActiveContext(built.skills);
  }
  const decisions = batchApprovalDecisions(
    createApprovalDecisionStore(opened.db, BUILTIN_TOOL_IDS),
    built.sessionId,
    () => built.session.completedTurnCount,
  );
  persister.attachApprovalDecisionFlush?.(() => decisions.close());
  const readLiveConfig = () =>
    wiring.startingModes?.read(deps.global.cwd) ??
    loadResolvedConfig({
      cwd: deps.global.cwd,
      configPath: deps.global.configPath,
    });
  const modelSettingsCwd = built.context.workingDir;
  const preferenceDirectory = built.preferenceDirectory ?? (() => modelSettingsCwd);
  // A report can spend time in the draft or awaiting admission after the
  // budget read. Revalidate the original project at each transfer boundary.
  const reportWorkspaceCurrent = () => {
    try {
      preferenceDirectory();
      return true;
    } catch {
      return false;
    }
  };
  const readModelConfig = () =>
    wiring.startingModes?.read(modelSettingsCwd) ??
    loadResolvedConfig({ cwd: modelSettingsCwd, configPath: deps.global.configPath });
  const readModelSettingsConfig = () => applyProjectModelDefault(readModelConfig(), opened.db);
  /**
   * A fault as this handler's output may draw it (RUNCORE-3): a broken config file is named from the project or `~`, never by its
   * absolute path, which would ride the transcript (a screen share, a screenshot, a pasted log). The fault itself, which the work owner
   * and the shell's own stderr message still receive, is unchanged.
   */
  const faultToShow = (fault: unknown): unknown =>
    faultForTranscript(fault, {
      cwd: deps.global.cwd,
      homeDir: wiring.startingModes?.homeDir ?? built.operatorHomeDir,
    });
  const workOwner = built.workOwner;
  // Handled command failures stay in the session. They do not necessarily
  // reach the top-level exit owner. Preserve any more specific observation.
  const handledFailure = (error: unknown) => {
    workOwner?.failure(error);
    if (!workOwner?.isStoppedFailure(error) && !noticesStopped())
      classified(CLI_FAILURE_SITE[toUserFacing(error).code], error);
  };
  store.setMemoryPolicy(built.session.memoryPolicy);
  store.setChatTokenCap?.(wiring.driverLimits?.maxTotalTokens);
  if (Object.hasOwn(built, 'contextWindowTokens'))
    store.setContextWindow?.(built.contextWindowTokens);
  let stop = false;
  let cancelled = false;
  let foregroundDraftAbort: AbortController | undefined;
  let activeProject: AdaptiveProject | undefined;
  // Set by `/clear` (ADR-0062 §7): the loop stopped to SWAP the session, not to end the REPL — `stopReason` reports
  // it so the surface (the standalone re-drive loop, or the Home) rebuilds a fresh session instead of exiting.
  let clearRequested = false;
  // Set by a `/models` mid-session model switch (ADR-0059): like `/clear`, the loop stopped to SWAP the session —
  // but to a NEW-model session carrying the transcript, not a fresh one. `stopReason` reports `'reseat'` and the
  // surface rebuilds via the reseat path; the captured target is the picked model/provider.
  let reseatRequested: ReseatTarget | undefined;
  const cancelOnce = (): void => {
    if (!cancelled) {
      cancelled = true;
      activeProject?.stop();
      foregroundDraftAbort?.abort();
      if (built.hostOwner === undefined) built.session.cancel();
      else built.hostOwner.cancel(); // Publish the real cooperative terminal before stopping output admission.
    }
  };
  // Whether an interactive prompt (the ink UI / Home controller) can answer an approval — the ink view is
  // mounted (the same condition `selectChatDriver` picks driveInk on). On a non-interactive driver nothing
  // answers `requestApproval`, so the mode control uses a reject-immediately prompt (no deadlock). Also drives
  // `emitOutput` (a NOTICE in-view vs. a stderr diagnostic).
  const interactive = deps.interactive ?? chatIsInteractive(deps.io, deps.global);
  const historyState = () => {
    if (persister.durabilityFailure) return 'failed';
    if (persister.hasSavedTurns) return 'saved';
    return 'empty';
  };
  const adviceHost = () => {
    if (deps.surface === 'home-chat') return 'home-chat';
    if (interactive) return 'standalone-chat';
    return 'plain';
  };
  store.bindTurnAdvice?.(() => ({
    host: adviceHost(),
    saved: historyState(),
    ...(delegationHost && { directWorkers: delegationHost.directProgress }),
    ...(wiring.driverLimits?.sources ? { sources: wiring.driverLimits.sources } : {}),
    toolRounds: built.session.turnLimits.max_tool_turns,
  }));
  /** The wording of every notice this handler composes: the interactive chat's remedies name its own commands, a scripted chat's name the shell's. */
  const noticeSurface: NoticeSurface = noticeSurfaceOf(chatSurface(interactive));

  // The reseat-less mode system (ADR-0057) — created HERE so both the `/mode` command (below) and the driver's
  // keys (Shift+Tab / Esc) drive the SAME control. It applies the resolved starting mode immediately, so the
  // full-capability host is never live without the approval regime (unconfigured/headless `ask` denies governed).
  // The host's own notification channel (ADR-0148 §2), bound by the host through `setAnnouncer`; nothing is announced until it is, and
  // nothing after this invocation stopped publishing output.
  let exportHintShown = built.session.completedTurnCount > 0;
  const exportHintEnabled = (): boolean => {
    try {
      return readLiveConfig().globalConfig?.preferences?.export_hint !== false;
    } catch {
      // A preference read must not turn a successful exchange into a failure.
      return false;
    }
  };
  let announcer: Announce | undefined;
  const announce: Announce = (text, topic) => {
    if (noticesStopped()) return;
    announcer?.(text, topic);
  };
  const modeControl = createChatModeControl(built, store, {
    interactive,
    decisionLog: decisions,
    // The roots the command card names its directory against (ADR-0145 §8): the same for the stand-alone chat and the one the Home hosts,
    // which both build their handler here.
    commandPaths: displayRoots(deps.global.cwd, built.operatorHomeDir),
    // ADR-0148 §6: an effective mode change is recorded in THIS session through its persister, which owns the sequence; the stand-alone
    // chat and the chat the Home hosts both build their handler here, so both keys and every typed or popup change reach this one record.
    recordModeChange: (from, to) => persister.appendRecord({ kind: 'mode_change', from, to }),
    announce,
    ...(wiring.autoAcceptance === undefined ? {} : { autoAcceptance: wiring.autoAcceptance }),
  });
  const noticesStopped = (): boolean =>
    workOwner !== undefined &&
    (workOwner.signal.aborted || workOwner.invocation.registry.termination !== undefined);
  // Decide at the source. Warnings, human decisions and disclosures must remain readable in full.
  const publishOutput = (text: string, heading?: NoticeHeading): void => {
    // Entered commands still settle after cancellation, but may not publish new business output.
    // The invocation's final diagnostic belongs to its restored terminal, not this view/notice sink.
    if (noticesStopped()) return;
    if (interactive) {
      store.notice(text, undefined, heading);
    } else {
      // The floor the store's notice applies: a refusal can carry text this process did not author (a config
      // error names the project file's keys), and the plain and `--json` drivers write straight to the terminal.
      deps.io.writeErr(`${stripTerminalControls(text)}\n`);
    }
  };

  const emitOutput = (text: string) => publishOutput(text);
  const emitInfo = (text: string) => publishOutput(text, { informational: true });

  const activityJournal = createActivityJournal(opened.db, built.sessionId, emitOutput, (rows) =>
    activityHistory?.retain(rows),
  );
  const releaseActivityHistory = built.inlineWorkflows?.observe(activityJournal.inline);

  // ---- Delegated work (Phase 2.6.N) ----------------------------------------------------------------
  // The host owns independent child sessions; this handler owns the one thing only a chat can do: deliver a
  // settled result to the parent MODEL at a safe boundary. A result arriving mid-turn waits for that turn to
  // finish (the outer finally below schedules the next delivery); results settling together are batched so
  // the parent answers the batch, not one worker at a time.
  let turnInFlight = false;
  // Every `sendMessage` this handler starts runs through this one chain. A delegated result used to check
  // `turnInFlight` before the person's own send had set it (the flag is set after the send guard, instructions
  // and undo awaits), so two turns could race and the loser — possibly the person's message — surfaced as a
  // `not_active` fault. The chain serializes them instead; the second turn waits for the first to settle.
  let turnSerial: Promise<void> = Promise.resolve();
  let reservedTurns = 0;
  // The engine can only abort a running turn. A user message may still
  // be waiting for the turn slot, instructions, the journal or a file.
  let userStop = new AbortController();
  let delegatedDeliveryRunning = false;
  let localCommandOpen = false;
  let workflowLaunchRunning = false;
  let openingWorkflow = false;
  async function requestHostedLaunch(open: () => Promise<string>) {
    if (openingWorkflow || authoring?.work?.active) {
      emitOutput('Finish or stop the current operation in /activity before launching a workflow.');
      return '';
    }
    openingWorkflow = true;
    try {
      return await open();
    } finally {
      openingWorkflow = false;
    }
  }
  const workflowOwner = interactive || deps.surface === 'home-chat' ? built.workflows : undefined;
  const workflowSharing = workflowOwner?.sharing;
  const mayList =
    workflowOwner?.mayList === true && (built.agent.fallback_chain?.length ?? 0) === 0;
  workflowSharing?.bind({
    destination: 'Chat ' + built.sessionId + ' / ' + built.agent.provider + '/' + built.agent.model,
    list: mayList,
    launch: deps.launchWorkflow !== undefined,
    current: () => {
      preferenceDirectory();
      return (
        !stop &&
        !cancelled &&
        !workOwner?.signal.aborted &&
        !store.isSealed() &&
        !persister.durabilityFailure &&
        built.session.canContinueRecipient() &&
        (built.liveEvidence?.recipientState() ?? true)
      );
    },
    read: () => {
      const { projectConfigDir, homeDir } = readModelConfig();
      return readWorkflowNames({ cwd: modelSettingsCwd, projectConfigDir, homeDir });
    },
    changed: (name) => emitOutput('Workflow ' + name + ' changed. Review it again in /workflows.'),
  });
  let delegatedDeliveryTimer: ReturnType<typeof setTimeout> | undefined;
  let delegatedDeliveryFailures = 0;
  let deliveryPaused = false;
  // Pausing the next batch does not change evidence of delivery for the current one.
  let replyIncomplete = false;
  const titleControl =
    interactive && wiring.startingModes
      ? titleOperator(opened.db, wiring.startingModes.configPath, () => built.titleRecipient?.())
      : undefined;
  const titles =
    titleControl && opened.claimSessionWriter && built.workOwner
      ? liveTitles({
          db: opened.db,
          operator: titleControl,
          built,
          generation: persister.titleGeneration,
          warn: () => announce('Chat name could not be verified. Check /cost and /rename.'),
          refresh: () => {
            const current = refreshName();
            if (deps.inlineTitleNotices && current?.source === 'model')
              announce('Chat name updated. Use /rename to review.');
          },
          idle: (purpose) => {
            if (purpose === 'automatic' && store.titleInputIdle?.() !== true) return false;
            const view = store.getSnapshot();
            return (
              !turnInFlight &&
              !reservedTurns &&
              !workflowLaunchRunning &&
              !delegatedDeliveryRunning &&
              !inbox.size &&
              delegatedDeliveryTimer === undefined &&
              !deliveryPaused &&
              !replyIncomplete &&
              !stop &&
              !cancelled &&
              !store.isSealed() &&
              !view.approval &&
              !view.question &&
              !view.checkpoint &&
              !view.instructionConsent &&
              !view.review &&
              !view.resultChips &&
              !view.queue.items.length &&
              !view.queueControls &&
              !view.displaySuspended &&
              !view.state.compacting &&
              view.state.status !== 'running' &&
              persister.ownsWriter?.() === true &&
              !persister.durabilityFailure &&
              reportWorkspaceCurrent()
            );
          },
          limits: () => {
            const chat = wiring.startingModes?.read(preferenceDirectory(), 'budget').config.chat;
            if (!chat) throw new Error('No current title budget.');
            return titleBudget(chat);
          },
        })
      : undefined;
  if (titles) store.bindTitleInput?.(titles.input);
  interface AutomaticDelivery {
    readonly frames: ReturnType<WorkerInbox['take']>['frames'];
    saved: boolean;
    sent: boolean;
    response: 'finished' | 'interrupted' | 'unknown';
  }
  const agentNoticeOutput = (text: string) => publishOutput(text, { agentActivity: true });
  const reportProgress = interactive ? workerNotices(agentNoticeOutput) : emitOutput;
  const inbox: WorkerInbox = new WorkerInbox(
    (source, check) => delegationHost?.isDeliveryPending(source, check) === true,
    (source) => {
      delegationHost?.recordDelivery(source, { state: 'dropped' });
      store.launchAttention(source.worker.id);
      reportProgress('A worker message could not be queued. Open /activity to review it.');
    },
  );

  let pauseAnnounced = false;
  let holdAnnounced = false;
  function scheduleDelegatedDelivery(delayMs = 80): void {
    const held = !stop && !cancelled && built.delegatedUsage?.usageStop?.stopped();
    if (held && !holdAnnounced) {
      holdAnnounced = true;
      reportProgress(USAGE_HOLD);
    }
    if (!held && !pauseAnnounced && !stop && !cancelled && inbox.size > 0 && replyIncomplete) {
      pauseAnnounced = true;
      reportProgress(
        'Worker results paused. Check /activity and /cost. A complete reply to a new message can resume paid delivery.',
      );
    }
    if (
      stop ||
      cancelled ||
      delegationHost === undefined ||
      localCommandOpen ||
      delegatedDeliveryRunning ||
      deliveryPaused ||
      replyIncomplete ||
      held ||
      delegatedDeliveryFailures >= 3 ||
      delegatedDeliveryTimer !== undefined ||
      inbox.size === 0
    )
      return;
    delegatedDeliveryTimer = setTimeout(() => {
      delegatedDeliveryTimer = undefined;
      if (localCommandOpen) return;
      // Choose the batch only after earlier turns have settled. A waiting turn
      // may have read a worker result, answered its question or paused delivery.
      void withTurnSlot(flushDelegatedResults).catch(() => {
        deliveryPaused = true;
        incident('worker_failed');
        if (!stop && !cancelled)
          announce('Worker delivery paused. Review /activity before continuing.');
      });
    }, delayMs);
    delegatedDeliveryTimer.unref?.();
  }

  /**
   * Drain the model's run requests after a turn. The tool only queued them; the ordinary launch view now runs,
   * with its own confirmation, input form and secret prompts. A host that wired no launch port refuses the
   * request instead of leaving it silently pending.
   */
  async function launchQueuedWorkflows(): Promise<void> {
    const queue = built.workflows?.queue;
    if (queue === undefined || workflowLaunchRunning) return;
    if (stop || cancelled) {
      queue.clear();
      return;
    }
    workflowLaunchRunning = true;
    try {
      for (;;) {
        const batch = queue.drain();
        if (batch.length === 0) break;
        for (const request of batch) {
          if (stop || cancelled) return;
          if (deps.launchWorkflow === undefined) {
            emitOutput('Workflow runs are unavailable in this chat.');
            continue;
          }
          try {
            const review = await workflowSharing?.recheck(request);
            if (stop || cancelled || store.isSealed() || workOwner?.signal.aborted) return;
            if (review === 'notified') continue;
            if (review !== 'current') {
              emitOutput(
                'The queued workflow could not be verified. Review it in /workflows and try again.',
              );
              continue;
            }
            const launch = deps.launchWorkflow;
            const message = await requestHostedLaunch(() => launch(request));
            if (message !== '') emitOutput(message);
          } catch (cause) {
            emitOutput(
              `The workflow launch could not be opened. ${toUserFacing(faultToShow(cause)).message}`,
            );
          }
        }
      }
    } finally {
      workflowLaunchRunning = false;
    }
  }

  function enqueueDelegatedResult(outcome: DelegatedOutcome): void {
    if (stop || cancelled) return;
    inbox.enqueue(outcome);
    scheduleDelegatedDelivery();
  }

  function enqueueDelegatedQuestion(question: DelegatedQuestion): void {
    if (stop || cancelled) {
      delegationHost?.recordDelivery(question, { state: 'dropped' });
      return;
    }
    inbox.enqueue(question);
    scheduleDelegatedDelivery();
  }

  async function flushDelegatedResults(): Promise<void> {
    // Results and questions stay in the inbox until the editor hands
    // the keyboard back. Closing the editor schedules a fresh check.
    if (localCommandOpen) return;
    // A launch view owns the keyboard; a delivery turn behind it would publish cards nothing can answer yet.
    if (workflowLaunchRunning) {
      scheduleDelegatedDelivery(500);
      return;
    }
    if (
      stop ||
      cancelled ||
      (!interactive && deps.surface !== 'home-chat') ||
      turnInFlight ||
      delegatedDeliveryRunning ||
      deliveryPaused ||
      replyIncomplete ||
      built.delegatedUsage?.usageStop?.stopped() ||
      delegatedDeliveryFailures >= 3 ||
      inbox.size === 0
    )
      return;
    // Validate the queued result or question itself. A worker can complete
    // multiple turns with the same ID while delivery is paused.
    const { frames, text } = inbox.take();
    if (frames.length === 0) return;
    const questions = frames.filter((frame) => 'request' in frame.source);
    const batch = frames.filter((frame) => !('request' in frame.source));
    for (const { source } of batch) delegationHost?.beginDelivery(source);
    delegatedDeliveryRunning = true;
    const attempt: AutomaticDelivery = { frames, saved: false, sent: false, response: 'unknown' };
    let threw = false;
    try {
      const display = [
        ...(questions.length > 0 ? [`Worker question: ${questions.length}`] : []),
        ...(batch.length > 0 ? [`Worker result: ${batch.length}`] : []),
      ].join(' · ');
      await sendUserTurnNow(text, { display, kind: 'delegated', attempt });
      if (attempt.sent) delegatedDeliveryFailures = 0;
    } catch {
      // A delivery fault must not end the chat; the result stays recorded in /activity and the transcript says so.
      agentNoticeOutput('A worker result could not be delivered. Open /activity to read it.');
      threw = true;
      delegatedDeliveryFailures += 1;
    } finally {
      delegatedDeliveryRunning = false;
    }
    // A terminal alone is insufficient. A cancelled or interrupted request may have
    // left this process even without a saved turn. Never retry that request here.
    const resolveState = () => {
      if (deliveryPaused) return 'unknown';
      if (attempt.sent) return 'sent';
      if (delegatedDeliveryFailures + (threw ? 0 : 1) >= 3) return 'paused';
      return 'ready';
    };
    const state = resolveState();
    const frameState = () => {
      if (attempt.saved) return 'saved' as const;
      if (persister.durabilityFailure || attempt.response === 'unknown') return 'unknown' as const;
      return 'missing' as const;
    };
    const evidence =
      state === 'sent' || state === 'unknown'
        ? { response: attempt.response, frame: frameState() }
        : {};
    for (const { source, clipped } of batch) {
      delegationHost?.recordDelivery(source, { state, clipped, ...evidence });
    }
    if (deliveryPaused) {
      // The model may already have received this batch. Keep the worker
      // result in /activity, never put the uncertain delivery back on a timer.
      agentNoticeOutput(
        'Worker delivery paused. Check provider usage and open /activity to read the result.',
      );
      return;
    }
    // Restore only demonstrably unsent work while retaining the existing retry bound.
    if (!attempt.sent && !stop && !cancelled) {
      inbox.restore(frames.map((frame) => frame.source));
      if (!threw) delegatedDeliveryFailures += 1;
      if (delegatedDeliveryFailures >= 3 && !threw)
        agentNoticeOutput(
          'Worker delivery paused after repeated unsuccessful turns. Open /activity.',
        );
      scheduleDelegatedDelivery(1_000);
    } else scheduleDelegatedDelivery(500);
  }

  const workerChoices =
    interactive && wiring.modelCatalog && wiring.delegation && built.liveEvidence
      ? new WorkerChoices({
          notify: emitOutput,
          catalog: wiring.modelCatalog,
          parent: {
            model: built.agent.model,
            provider: built.agent.provider,
            ...(built.context.modelDeployment ? { deployment: built.context.modelDeployment } : {}),
          },
          mode: () => store.getSnapshot().mode,
          capped: (purpose) =>
            choiceRequiresPricing(
              purpose,
              wiring.driverLimits?.strictCostCap === true,
              wiring.delegation,
            ),
          current: () =>
            !stop &&
            !cancelled &&
            !store.isSealed() &&
            !built.workOwner?.signal.aborted &&
            !persister.durabilityFailure &&
            reportWorkspaceCurrent(),
          prepareParent: async (signal) => {
            if (built.liveEvidence?.recipientState() !== 'pending') return true;
            const deployment = built.context.modelDeployment;
            return (
              !!deployment &&
              (await wiring.modelCatalog?.captureWorkerAccount?.(deployment, signal))?.() === true
            );
          },
          parentCurrent: () =>
            built.liveEvidence?.available() === true && built.session.canContinueRecipient(),
          review: async (modelReview, signal) =>
            (await store.requestInstructionConsent(
              { modelReview, questions: [], ledgerUnreadable: false },
              signal,
            )) === 'approve',
        })
      : undefined;
  const delegationHost: DelegationHost | undefined =
    wiring.delegation === undefined
      ? undefined
      : new DelegationHost({
          choices: workerChoices,
          parentCurrent: () =>
            reportWorkspaceCurrent() &&
            !store.isSealed() &&
            !persister.durabilityFailure &&
            !built.workOwner?.signal.aborted &&
            built.liveEvidence?.available() !== false &&
            built.session.canContinueRecipient() &&
            !stop &&
            !cancelled,
          ownerSessionId: built.sessionId,
          cwd: built.context.workingDir,
          projectConfigDir: wiring.delegation.projectConfigDir,
          homeDir: wiring.delegation.homeDir,
          parentAgent: built.agent,
          parentReasoningEffort: () => built.session.reasoningEffort,
          parentDeployment: built.context.modelDeployment,
          parentTools: built.wiredTools,
          ...(wiring.delegation.maxActive === undefined
            ? {}
            : { maxActive: wiring.delegation.maxActive }),
          ...(wiring.delegation.maxDepth === undefined
            ? {}
            : { maxDepth: wiring.delegation.maxDepth }),
          parentMaxCostMicrocents: wiring.delegation.parentMaxCostMicrocents,
          parentCostWarn: wiring.delegation.parentCostWarn === true,
          ...(wiring.delegation.childMaxCostMicrocents === undefined
            ? {}
            : { childMaxCostMicrocents: wiring.delegation.childMaxCostMicrocents }),
          ...(wiring.delegation.childMaxTotalTokens === undefined
            ? {}
            : { childMaxTotalTokens: wiring.delegation.childMaxTotalTokens }),
          // A delegated charge reaches the root governor before the next
          // coalesced repaint. Both totals include the same paid work.
          parentCostMicrocents: () =>
            Math.max(
              built.delegatedUsage?.governor?.realizedCostMicrocents ?? 0,
              store.getSnapshot().state.cumulativeCostMicrocents,
            ),
          parentIncludesWorkers: built.delegatedUsage !== undefined,
          ...(built.delegatedUsage?.usageStop
            ? { usageStopped: built.delegatedUsage.usageStop.stopped }
            : {}),
          mode: () => store.getSnapshot().mode,
          route: () => ({ provider: built.agent.provider, model: built.agent.model }),
          providers: wiring.delegation.providers,
          buildSession: wiring.delegation.buildSession,
          now: Date.now,
          uuid: randomUUID,
          assertAdmitting: () => {
            built.workOwner?.assertAdmitting();
          },
          onLaunch: store.observeLaunch,
          ...(interactive
            ? { onNested: (event) => !noticesStopped() && store.observeNested(event) }
            : {}),
          onSettled: enqueueDelegatedResult,
          onDelivery: activityJournal.delivery,
          onSettledActivity: (outcome) => {
            activityJournal.worker(outcome);
            if (outcome.worker.status === 'failed' || outcome.worker.status === 'stopped')
              store.launchAttention(outcome.worker.id);
          },
          onQuestion: enqueueDelegatedQuestion,
          onProgress: reportProgress,
          ...(built.workOwner === undefined ? {} : { signal: built.workOwner.signal }),
        });
  const projects =
    interactive && delegationHost
      ? new ProjectMemory(delegationHost.workflowSlots.retention)
      : undefined;
  if (projects) built.inlineWorkflows?.bindProjects?.(projects);
  if (built.liveEvidence) delegationHost?.bindEvidence(built.liveEvidence);
  wiring.delegation?.port.bind(delegationHost);

  // The ADR-0068 §e copy-and-search hatches. Bound HERE — the one place the standalone chat and the in-Home chat
  // share (both call `createChatLineHandler`) — so `/scrollback` and `/edit` cannot drift between the surfaces. The
  // transcript is read from the LIVE store on every invocation (never captured across a `/clear` or reseat swap),
  // and the result lands on the same channel every other command's output uses. Absent ports (a unit test) ⇒ the
  // hatches say so; PRESENT ports with nothing attached to the suspend port (a plain / `--json` driver has no ink
  // tree at all) ⇒ `createHatches` itself surfaces the same honest notice.
  // No ports wired (a unit test) ⇒ INERT ports, whose empty suspend port makes `createHatches` emit its own
  // `NO_RENDERER_NOTICE`. There is deliberately no second "unavailable" string here: one string, one place, no drift.
  const hatches: Hatches = createHatches({
    ...(deps.hatchPorts ?? inertHatchPorts()),
    transcript: () => store.getSnapshot().state.transcript,
    viewBoundary: store.getSnapshot().state.viewBoundary,
    note: emitOutput,
    ...(workOwner === undefined ? {} : { onFailure: workOwner.failure }),
  });

  // The bound agent as `/agent` shows it (ADR-0140 §3): the definition THIS session holds (a reseat builds a new session over the swapped
  // copy, so it is the provider and model the chat runs on now), scrubbed by the `/agents` detail's own builder, and the reasoning tier the
  // session is using NOW, which is the footer's (`store.getSnapshot().reasoningEffort`): `/effort` changes it on the session and never on
  // the definition. Made afresh on every call, so a view never says a tier the footer no longer shows. The tools this chat's host does not
  // wire and the label of the file the agent was read from ride with the session (`wiredTools`, `agentSourceLabel`), so the popup marks a
  // declared tool unavailable in this mode and names the file the person chose.
  const boundAgent = (): BoundAgentView =>
    boundAgentView(built.agent, store.getSnapshot().reasoningEffort, {
      networkTool: built.networkReview?.networkTool,
      wiredTools: built.wiredTools,
      advertise: modeAdvertisement(
        store.getSnapshot().mode,
        governedToolIds(built.tools),
        interactive,
      ),
      sourceLabel: built.agentSourceLabel,
    });

  /** The project's catalog, scanned now: `no-project`, or the workflows and the agents (an invalid entry kept). Throws what `discoverCatalog` throws. */
  const scanCatalogs = ():
    | { readonly kind: 'no-project' }
    | {
        readonly kind: 'catalog';
        readonly workflows: CatalogEntry[];
        readonly agents: CatalogEntry[];
      } => {
    const { projectConfigDir, homeDir } = readLiveConfig();
    if (projectConfigDir === undefined) return { kind: 'no-project' };
    const scan = (kind: CatalogKind): CatalogEntry[] =>
      discoverCatalog({ projectConfigDir, cwd: deps.global.cwd, kind, homeDir });
    return { kind: 'catalog', workflows: scan('workflows'), agents: scan('agents') };
  };
  /** Why a catalog scan failed, in the fault's own sanitized words as a transcript may carry them (never an absolute path). */
  const listFailureReason = (err: unknown): string => workflowListFailureReason(faultToShow(err));
  /** What `/export` writes from, read now: THIS session, into the project the live config finds (the typed line and its popup alike). */
  const projectExport = (): ExportToProjectOptions => {
    const { projectConfigDir, homeDir } = readLiveConfig();
    return {
      store: opened.store,
      ownsWriter: () =>
        persister.ownsWriter?.() === true &&
        (opened.claimSessionWriter !== undefined || opened.db.$client.memory),
      sessionId: built.sessionId,
      cwd: deps.global.cwd,
      projectConfigDir,
      homeDir,
    };
  };
  /**
   * Clear the held estimates of THIS session by the user's decision: the durable record, then the live governor, in that order and through
   * the one function the `/cost` popup's confirmed step calls too (ADR-0074 §1).
   */
  const readAccounting = (includeWorkers = false) =>
    opened.store.loadSessionCostBreakdown(built.sessionId, {
      includeSaved: true,
      includeTitles: true,
      ...(includeWorkers ? { includeWorkers: true } : {}),
    });
  const checkBudget = (snapshot?: ReturnType<typeof readAccounting>, admission = false) => {
    let policyRead = false;
    let source: ReturnType<typeof describeBudget>['source'] | undefined;
    const check = readChatBudget(
      () => {
        const loaded =
          wiring.startingModes?.read(preferenceDirectory(), 'budget') ??
          loadChatBudgetConfig({
            cwd: preferenceDirectory(),
            configPath: deps.global.configPath,
            home: built.operatorHomeDir,
          });
        const policy = describeBudget(
          'chat_max_total_tokens',
          loaded.projectConfig?.chat,
          loaded.workspaceConfig?.chat,
          loaded.globalConfig,
        );
        // Display provenance only for the resolved value used in this exact admission.
        if (policy.value === loaded.config.chat.maxTotalTokens) source = policy.source;
        policyRead = true;
        return loaded.config.chat.maxTotalTokens;
      },
      () => snapshot ?? readAccounting(),
    );
    if (admission) {
      if (check.kind === 'reached') incident('budget_exhausted', { stage: 'admission' });
      else if (check.kind === 'hold')
        incident(policyRead ? 'budget_usage_unverified' : 'budget_unverified', {
          stage: 'admission',
        });
    }
    const budget =
      (check.kind === 'hold' || check.kind === 'reached') && source && source !== 'Default'
        ? {
            ...check,
            message:
              check.message +
              ' · ' +
              source +
              ' limit' +
              (check.kind === 'hold' ? ' · Usage unconfirmed' : ''),
          }
        : check;
    const effectiveTokenCap = () => {
      if (budget.kind === 'hold') return 'unverified';
      if (budget.kind === 'off') return undefined;
      return budget.cap;
    };
    store.setChatTokenCap?.(effectiveTokenCap());
    return budget;
  };
  const costPresentation = (): CostPresentation => {
    const composition = built.session.lastRequestComposition?.();
    const notesTokens = built.requestContextState?.lastSentNotesTokens();
    const reviewerLine = reviewerCostLine(modeControl.reviewer.facts());
    const spending = createRouteSpendStore(opened.db);
    return {
      ...(wiring.driverLimits === undefined
        ? {}
        : {
            activeBudgets: {
              chatCost: wiring.driverLimits.parentMaxCostMicrocents,
              warnOnly: wiring.driverLimits.parentCostWarn,
              strict: wiring.driverLimits.strictCostCap,
              ...(wiring.delegation === undefined
                ? {}
                : {
                    worker: {
                      tokens: wiring.driverLimits.childMaxTotalTokens,
                      cost: wiring.driverLimits.childMaxCostMicrocents,
                    },
                  }),
            },
          }),
      receipts: spending.reviewSessionUsdReceipts(built.sessionId),
      noChargeAttempt: spending.reviewSessionNoChargeAttempt(built.sessionId),
      ...(composition === undefined ? {} : { composition }),
      ...(notesTokens === undefined ? {} : { notesTokens }),
      memoryNone: built.session.memoryPolicy?.type === 'none',
      longCacheTtlRequested: built.longCacheTtlRequested === true,
      ...(reviewerLine === undefined ? {} : { reviewerLine }),
    };
  };
  const releaseHeldCommitments = (): ReturnType<typeof releaseHeldEstimates> =>
    releaseHeldEstimates({
      store: opened.store,
      sessionId: built.sessionId,
      governor: built.governor,
      now: Date.now,
      // ADR-0148 §6: the release's `cost_release` row, atomic with the release, at the slot this session's persister reserves.
      record: persister,
    });

  // The lifecycle capabilities the curated REPL commands (repl-commands.ts) run over — the slash names and the
  // /help + unknown-slash hint all derive from REPL_COMMANDS, so the three surfaces can never disagree.
  const noteReply = (text: string): void => {
    if (!interactive) emitOutput(text);
    else if (!noticesStopped()) {
      if (announcer === undefined) store.note(text);
      else announce(text);
    }
  };

  const showSkills = async (input: string, display?: string, onPause?: OnBudgetPause) => {
    const { signal } = userStop;
    const actor = built.skills;
    if (actor === undefined) {
      emitOutput('Skills are unavailable for this chat.');
      return;
    }
    if ((await built.instructions?.ready()) === false || stop || signal.aborted) return;
    if (input === '') {
      const listed = availableSkillLines(actor.inventory);
      emitInfo(listed.length === 0 ? 'No available skills.' : listed.join('\n'));
      return;
    }
    const name = parseSkillInvocation(input)?.name;
    const entry = inventorySkill(actor.inventory, name ?? '');
    if (name === undefined || entry === undefined) {
      emitOutput(
        name === undefined
          ? 'Use /skills <name> [arguments]. Open /skills to see the list.'
          : `No skill named "${name}". Open /skills to see the list.`,
      );
      return;
    }
    if (entry.status === 'not_approved') {
      emitOutput('This skill needs approval. Open /skills to review it.');
      return;
    }
    const args = input.slice(name.length).trimStart();
    if (args === '') emitInfo(useSkillRow(entry).text);
    else
      await sendUserTurn(args, display ?? '/skills ' + input, undefined, name, undefined, onPause);
  };
  const replCtx: ReplCommandContext = {
    settingsUnavailable: () =>
      announce('Settings are available between turns in an interactive terminal.'),
    remember: (text, global) => {
      if (text.trim() === '') {
        noteReply('Usage · /remember [--global] <note>');
        return;
      }
      const notes = built.notes;
      if (notes === undefined) {
        noteReply('Notes are not available in this chat.');
        return;
      }
      const disclosure = notes.firstRememberDisclosure();
      if (disclosure !== undefined) emitOutput(disclosure);
      noteReply(notes.remember(global ? 'global' : 'project', text));
      if (interactive) built.publishContextLoaded?.();
    },
    showNotes: () => emitOutput('Open /notes in an interactive terminal to review your notes.'),
    showSkills,
    exit: () => {
      stop = true;
    },
    cancel: () => {
      // `/cancel` ends the session TERMINALLY (session:cancelled) — its in-flight turn is aborted and
      // `chat-resume` (2.N) can reload the persisted session later. For a mid-turn abort that KEEPS the
      // session alive (Esc), use `session.abort()` (EA7, ADR-0057) — wired into the REPL in 2.5.E Step 4.
      // A terminal user cancellation supersedes a pending swap. Normal teardown
      // also calls cancelOnce and must preserve the driver's chosen swap.
      clearRequested = false;
      reseatRequested = undefined;
      cancelOnce();
      stop = true;
    },
    exportSession: () => {
      // Export the session-so-far to a `.relavium.yaml` scaffold (2.P, same ADR-0026 contract). It runs
      // BETWEEN turns (every completed turn is already persisted), reads the durable transcript, and writes
      // the file; it does NOT mark the row `exported` (a later turn's persist would clobber that — the
      // standalone `chat-export` command marks it). A failure is reported, never crashing the REPL.
      try {
        // MVP-A3: into the project's `.relavium/workflows/` under the title's slug, never over another workflow;
        // re-export rewrites this session's own file, recognized from its `metadata.relaviumExport`.
        const result = exportSessionToProject(projectExport());
        const review =
          interactive || deps.global.json
            ? SESSION_EXPORT_REVIEW_NOTICE
            : PLAIN_SESSION_EXPORT_NOTICE;
        emitOutput(review.trimEnd());
        if (noticesStopped()) return;
        if (deps.global.json) {
          // Machine mode (--json, 2.Q): emit `session:exported` THROUGH the session bus, so it rides the
          // live stream's monotonic per-session sequenceNumber (a DB-derived seq would jump backward and
          // trip a consumer's gap-detection). The bus stamps sessionId/sequenceNumber/timestamp; the
          // driveJson serializer (subscribed) writes it to stdout, keeping the stream pure + complete.
          built.emitSessionEvent({ type: 'session:exported', workflowPath: result.path });
        } else {
          // The cwd-relative path. Inside the TUI it names no command to run the file (MVP-11 OD-20): the Home's own
          // way to run it (`/run`) is one a chat does not offer. A plain chat is scripted output on stderr, where the
          // shell command IS the way to run it (ADR-0122 §6), so it keeps the hint it always had. Through the notice
          // channel, like the review note above: in the full-screen view a raw stderr line is overdrawn by
          // the next frame and discarded with the alternate buffer.
          const exported = `exported session to ${sourceLabel(deps.global.cwd, result.path)}`;
          emitOutput(
            interactive
              ? exported
              : `${exported} — run it with \`relavium run ${result.workflowId}\``,
          );
        }
      } catch (err) {
        handledFailure(err);
        if (noticesStopped()) return;
        const shown = faultToShow(err);
        emitOutput(`export failed: ${exportFailureText(shown, workOwner !== undefined)}`);
      }
    },
    // The curated command list — a clean in-view notice in the ink TTY, a stderr list on the plain / `--json` paths.
    help: () => {
      emitInfo(formatReplHelp(deps.surface).trimEnd());
    },
    // `/workflows` (2.5.C S4): the project's disk catalog. A project-less cwd is reported, not an error; the same
    // loader + scanner as `relavium list`.
    showWorkflows: () => {
      // Never crash the REPL (the discipline every slash command obeys): a config/catalog read fault (e.g. an
      // unreadable .relavium/ subdir → a CliError from discoverCatalog) becomes output, not a session-ending throw.
      try {
        const scanned = scanCatalogs();
        // Path-free (parity with the catch arm): the absolute cwd need not ride the REPL transcript / a screenshare.
        emitOutput(
          scanned.kind === 'no-project'
            ? NO_PROJECT_NOTICE
            : catalogNotice(scanned.workflows, scanned.agents),
        );
      } catch (err) {
        handledFailure(err);
        // A catalog fault says why in its own words (the cap: "too many workflow files …"), as the Home's picker and `relavium list` do, so a
        // person can act on it; the text is sanitized, and a fault with no words of its own falls back to its code. A cause that carries an
        // absolute path stays on the error's `cause`, never in the message.
        emitOutput(`could not list workflows: ${listFailureReason(err)}`);
      }
    },
    // `/cost` (2.5.C S4 + the 2.6.C per-model breakdown, ADR-0070): the session's spend, per model.
    //
    // Read from the DB, never from the in-memory store. A RESUMED session's total is seeded from the durable row and
    // covers the whole session, while memory knows only the models used in THIS process — so an in-memory breakdown
    // would visibly fail to sum to the total on the first `/cost` after a resume, breaking the one guarantee the
    // panel makes. The total comes from the same row the rows reconcile against.
    // `/agent` (ADR-0140 §3): the interactive hosts open the report popup before dispatch (ADR-0148 §10), so this is what a plain, `--json` or
    // one-shot chat, which has no popup, shows: the same fields, as a notice, from the same definition the session holds (nothing is read or written).
    showAgent: () => {
      emitInfo(agentNotice(boundAgent()));
    },
    // `/permissions` (ADR-0118 §2): this session's approvals and the recent decisions, and withdrawing an approval.
    // `/permissions` reaches here only where no popup opens (a plain, `--json` or one-shot chat): the interactive hosts open the popup
    // before dispatch (ADR-0137 §2, ADR-0148 §10), so this is the sentence a surface with no one to ask gives.
    managePermissions: () => {
      emitOutput(PERMISSIONS_NOT_AVAILABLE);
    },
    showContext: async () => {
      if ((await built.instructions?.ready()) === false) return;
      const facts = built.instructions?.facts().instructions;
      const snapshot = built.instructions?.loader.current();
      const location = snapshot?.root?.via === 'none' ? ' · not a project folder' : '';
      if (built.agent.memory?.type === 'none') {
        emitOutput(MEMORY_OFF_CONTEXT);
      } else if (snapshot?.off === 'by_choice' || snapshot?.off === 'disabled') {
        emitOutput('Instructions are off for this chat.');
      } else if (
        facts === undefined ||
        (facts.sources === 0 && facts.skipped === 0 && facts.truncated === 0)
      ) {
        emitOutput('Instructions · none found' + location);
      } else {
        emitOutput(
          `Instructions · ${String(facts.sources)} loaded · ${String(facts.tokens)} estimated tokens · ${String(facts.skipped)} skipped · ${String(facts.truncated)} cut${location}`,
        );
      }
      if (built.skills !== undefined) {
        const facts = built.requestContextState?.skillFacts();
        if (facts !== undefined)
          emitOutput(
            `Skills · ${facts.catalog} listed · ${facts.shortened} shortened · ${facts.omitted} omitted · ${facts.active} active items`,
          );
      }
    },
    showCost: (release = false, receipts = false) => {
      // `--release` FIRST, so the panel below renders the post-release state rather than the amount the user
      // just cleared (#W15-3). Both halves, in this order: the durable columns (which is what a resumed
      // session seeds its cap from — clearing only the live governor let a released commitment come straight
      // back on the next `chat-resume`), then the in-memory governor.
      let released: number | undefined;
      if (release && !receipts) {
        try {
          released = releaseHeldCommitments().durable;
        } catch (err) {
          handledFailure(err);
          // A failed RELEASE is not a failed read: its transaction rolled back (the holds, the governor and the record row are all as
          // they were), so it says that, by CODE and never a raw message (a DB error can carry a path), and shows no panel.
          emitOutput(
            `could not release the held estimates: ${err instanceof CliError ? err.code : 'unexpected error'} — nothing was released`,
          );
          return;
        }
      }
      try {
        if (receipts) {
          emitOutput(
            receiptReviewLines({
              ...costPresentation(),
              coverage: readAccounting(true).coverage,
              ...built.governor?.conservativeState(),
            }).join('\n'),
          );
          return;
        }
        // ONE snapshot: the rows and the total they are printed under must come from the same read, or a concurrent
        // process's cost write can land between them and the panel prints rows summing to MORE than its own total.
        const snapshot = readAccounting(true);
        const { totalCostMicrocents, rows, coverage, models } = snapshot;
        emitOutput(
          costNotice(totalCostMicrocents, rows, {
            ...costPresentation(),
            titleUsage: snapshot,
            ...(snapshot.workers ? { workerUsage: snapshot.workers } : {}),
            budget: checkBudget(snapshot),
            nativeCredits: readNativeCreditSpending(opened.db, 'session', built.sessionId),
            coverage,
            models,
            ...(released === undefined ? {} : { released }),
            ...(built.governor === undefined ? {} : built.governor.conservativeState()),
          }),
        );
      } catch (err) {
        handledFailure(err);
        // Known info refusals remain notices. An owned infrastructure fault is reported above before this
        // presentation catch consumes it. Report by CODE, never a raw message (a DB error can carry a path).
        emitOutput(
          `could not read the session cost: ${err instanceof CliError ? err.code : 'unexpected error'}`,
        );
      }
    },
    // `/doctor` (2.5.C S5): a staged setup health check; `--deep` adds the network/process tier (key + MCP
    // validation). Each probe is secret-free + bounded; a thrown probe never crashes the REPL (reported as output).
    runDoctor: async (deep) => {
      // Synchronous acknowledgment that a SLOW probe started — only `--deep` validates providers + MCP (seconds);
      // the fast tier is instant, so it needs no progress line. Parity with the Home's transient 'checking…'.
      if (deep) emitOutput('doctor: validating providers + MCP…');
      try {
        emitOutput(
          formatDoctorReport(await runDoctorChecks(deep, doctorProbes), !deps.global.color),
        );
      } catch (cause) {
        handledFailure(cause);
        // runDoctorChecks should not throw (every probe catches its own faults), so this is a defensive net.
        // Keep it generic + consistent with the Home (home-controller.ts) — never surface an internal code.
        emitOutput('doctor: check failed');
      }
    },
    // `/mode [name]` (ADR-0057): switch the chat mode, or (bare `/mode`) show the current mode + the options.
    // The dispatch already validated `modeArg` against the mode names, so a non-empty arg parses; still
    // fail-soft. Applying re-pushes the turn policy on the SAME session (no reseat), effective next turn.
    // An interactive chat's bare `/mode` is the settings popup (ADR-0148 §3, §6), which its host opens before the line is dispatched.
    setMode: (modeArg) => {
      const requested = modeArg.trim();
      if (requested.length === 0) {
        // Bare `/mode` that reached the dispatch (a plain, `--json` or one-shot chat, or a host with no `/mode` popup): show the current
        // mode + EXPLAIN each one (a discovery affordance), listing every mode with its one-line description and marking the active one.
        const current = store.getSnapshot().mode;
        const rows = CHAT_MODES.map(
          (m) =>
            `  ${MODE_LABEL[m].padEnd(12)} ${MODE_DESCRIPTION[m]}${m === current ? '  (current)' : ''}`,
        );
        emitInfo(`mode: ${MODE_LABEL[current]}\n${rows.join('\n')}`);
        return;
      }
      const mode = parseMode(requested);
      if (mode === undefined) {
        emitOutput(`/mode: unknown mode '${requested.replace(/[^\x20-\x7e]/g, '?').slice(0, 16)}'`);
        return;
      }
      const from = store.getSnapshot().mode;
      const applied = modeControl.onModeChange(mode);
      // A plain, `--json` or one-shot chat says the mode in force as text, byte for byte as before (the clamp keeps it `ask`).
      if (!interactive) {
        emitInfo(`mode: ${MODE_LABEL[store.getSnapshot().mode]}`);
        return;
      }
      // ADR-0148 §6: a typed setting applies directly and writes nothing into the transcript; it is confirmed by the status line and the
      // host's notification. The mode control has announced a change into `accept-edits` or `auto` and said why a refused change did not
      // happen; a narrowing, or a mode already in force, is confirmed here.
      if (applied && (from === mode || !announcesEffect(mode)))
        announce(
          modeChangedNotice(
            mode,
            built.projectConfinementObservation?.preferences?.commandIsolation,
          ),
          'mode',
        );
    },
    // `/effort [tier]` (ADR-0066 §5): set the session's reasoning-effort override, or (bare `/effort`) show the
    // current tier + explain each option. Applying pushes the SESSION override on the SAME instance — a per-turn
    // update, NO reseat (effort changes neither provider, pricing, nor the plan), effective next turn. On a
    // non-reasoning model the tier is stored but gated off at send, so the note says it will be ignored.
    setReasoningEffort: (effortArg) => {
      const requested = effortArg.trim();
      // The tiers THIS model takes — the same list the overlay renders, so the typed form and the interactive form
      // cannot disagree. They did: the overlay was migrated to the catalog while `/effort <tier>` kept validating
      // against the fixed five, and on twenty-four shipped models it would happily accept a tier the engine then
      // silently dropped. `/effort low` on `gpt-5.4-pro` (ladder: medium, high, xhigh) said "applies to your next
      // message", showed `low` in the footer, and sent nothing — the user paid for the provider's default.
      const offered =
        built.boundEffortTiers ?? effortTiersFor(built.agent.model, built.agent.provider);
      if (requested.length === 0) {
        // Bare `/effort`: show the current tier + EXPLAIN each one it can actually take (a discovery affordance —
        // the palette submits this bare form), marking the active one.
        const current = store.getSnapshot().reasoningEffort;
        if (offered.length === 0) {
          emitOutput(
            `reasoning effort: ${effortUnavailableNote(built.agent.model, noticeSurface, built.agent.provider)}`,
          );
          return;
        }
        // Label + mark through the SAME projection the picker uses, so a budget model reads "on" and a bound tier
        // that was deduped away still marks its representative row.
        const currentRow =
          current === undefined
            ? undefined
            : projectEffortToRow(built.agent.model, offered, current);
        const rows = offered.map((e) => {
          const { label, hint } = effortRowLabel(built.agent.model, e, offered);
          return `  ${label.padEnd(8)} ${hint}${e === currentRow ? '  (current)' : ''}`;
        });
        const currentLabel =
          current === undefined
            ? 'default (provider)'
            : effortRowLabel(built.agent.model, current, offered).label;
        emitInfo(`reasoning effort: ${currentLabel}\n${rows.join('\n')}`);
        return;
      }
      // Accept EITHER a canonical tier name OR the DISPLAY label the discovery list above printed — a budget model
      // advertises an "on" row, so `/effort on` must resolve to that offered tier rather than reading as an unknown
      // tier (an affordance the list showed but the parser rejected). Label-match is scoped to `offered`, so "on"
      // on a graded model — which shows no "on" row — still falls through to the raw match and is refused.
      const tier =
        offered.find((e) => effortRowLabel(built.agent.model, e, offered).label === requested) ??
        REASONING_EFFORTS.find((e) => e === requested);
      if (tier === undefined) {
        emitOutput(
          `/effort: unknown tier '${requested.replace(/[^\x20-\x7e]/g, '?').slice(0, 16)}'`,
        );
        return;
      }
      if (!offered.includes(tier)) {
        // A REAL tier that THIS model rejects. Refuse it here rather than binding it and letting the gate drop it
        // at send: a tier that is set, displayed, and never sent is the silent-billing bug this work removes.
        emitOutput(
          effortRejectedNote(built.agent.model, tier, offered, noticeSurface, built.agent.provider),
        );
        return;
      }
      const already = store.getSnapshot().reasoningEffort === tier;
      modeControl.onSetEffort(tier);
      const label = effortRowLabel(built.agent.model, tier, offered).label;
      // A plain, `--json` or one-shot chat says the tier as text, byte for byte as before.
      if (!interactive) {
        emitInfo(`reasoning effort: ${label} — applies to your next message.`);
        return;
      }
      // ADR-0148 §6: a typed setting applies directly and writes nothing into the transcript; the status line shows the tier and the host's
      // notification says what changed, in the words of the `/effort` popup's `Enter`.
      announce(effortAnnouncement(label, already));
    },
    // `/thinking` (2.5.H): toggle the collapsible reasoning panel — a pure store-view flip (no session/engine
    // effect), mirroring the Ctrl+T keybind. Report the resulting state so the toggle is confirmed (the panel only
    // renders while the model is actually streaming reasoning).
    toggleReasoning: () => {
      store.toggleReasoning();
      emitInfo(`reasoning panel: ${store.getSnapshot().reasoningVisible ? 'shown' : 'hidden'}`);
    },
    undoUnavailable: () => emitOutput('Undo is not available in this chat.'),
    openDetails: () => {
      if (!interactive) {
        emitOutput('/details is available in interactive chat.');
        return;
      }
      if (!noticesStopped()) store.openDetails();
    },
    // `/compact` (ADR-0062): model-summarise the working context. An LLM call — announce the moment, then
    // await, then report the deltas. The engine emits session:compacted (→ the persister writes the boundary
    // marker); this notice is the user-facing report. Never crashes the REPL — a failure is reported as output.
    compactHistory: async () => {
      // A summary is a provider call too: while the session's provider has no key (MVP-A4), say so with the
      // same remedy a refused message gets, not the fallback chain's opaque credential failure.
      const keyRefusal = wiring.sendGuard?.();
      if (keyRefusal !== undefined) {
        emitOutput(keyRefusal);
        return;
      }
      const refusal = built.session.compactionRefusal;
      if (refusal !== undefined) {
        emitOutput(compactionNotice(refusal));
        return;
      }
      if ((await built.instructions?.ready()) === false || stop) return;
      // Actual first admission opens the engine moment; interactive stores observe it and the
      // onCompactionStart acknowledgement renders plain manual progress outside the turn iterator.
      // A first-pass budget refusal opens none and is reported by this command's typed result.
      const observeSummary = built.handle.subscribe((event) => {
        if (event.type === 'session:compaction_failed' && event.deliveryUncertain === true)
          deliveryPaused = true;
      });
      try {
        const result = await built.session.compact('manual');
        publishOutput(compactionNotice(result), manualCompactionHeading(result));
      } catch (cause) {
        handledFailure(cause);
        // compact() rethrows an unclassified fault rather than returning a known failed outcome.
        // Preserve the owned fault above; its presentation remains fixed and content-free.
        emitOutput('compaction failed unexpectedly — the conversation is unchanged.');
      } finally {
        observeSummary();
        // Idempotent fallback for a command/observer fault; admitted engine work closes its own moment.
        store.clearCompacting();
      }
    },
    // `/trim [n]` (ADR-0062): deterministic drop, no LLM call. Bare `/trim` uses `[chat].max_messages`; an
    // inline `n` overrides it. A missing bound (no arg + no config) is an actionable notice, never a silent no-op.
    trimHistory: (nArg) => {
      const refusal = built.session.trimRefusal;
      if (refusal !== undefined) {
        emitOutput(trimNotice(refusal));
        return;
      }
      const trimmed = nArg.trim();
      const n = trimmed.length > 0 ? Number(trimmed) : wiring.chatMaxMessages;
      if (n === undefined) {
        emitOutput('/trim: set a bound — `/trim <n>` or `[chat].max_messages` in your config.');
        return;
      }
      if (!Number.isInteger(n) || n <= 0) {
        emitOutput('/trim needs a positive whole number.');
        return;
      }
      const result = built.session.trimHistory(n);
      const show = result.kind === 'policy_refused' ? emitOutput : emitInfo;
      show(trimNotice(result));
    },
    // `/clear` (ADR-0062 §7): end THIS conversation (persisted + resumable) and swap in a fresh session. A
    // HOST-LEVEL lifecycle swap — the handler only SIGNALS it (clearRequested + stop); the surface orchestrates the
    // teardown + fresh-session rebuild (the standalone re-drive `runReplLoop`, or the Home's `clearChat`). It does
    // NOT call cancelOnce here — the surface teardown fires the old session's sole terminal exactly once.
    // INTERACTIVE-ONLY: under `--json` / plain non-TTY there is no swap surface (one machine stream is one session
    // lifecycle, ADR-0049), so reject with an actionable hint and change nothing (stopReason stays 'exit').
    clearSession: () => {
      if (!interactive) {
        emitOutput('/clear needs an interactive terminal — start a new `relavium chat` instead.');
        return;
      }
      clearRequested = true;
      stop = true;
    },
    // A bare `/models` in an interactive chat opens the settings popup (ADR-0148 §3, §6), routed by the chat's host BEFORE this core
    // handler, so `openModels` runs ONLY on a non-interactive driver (plain/`--json`), where there is no popup. There, surface an
    // actionable hint instead of a silent no-op: a live reseat needs an interactive terminal (one machine stream stays one session
    // lifecycle, ADR-0049); the global `[preferences].default_model` (what the Home's `/models` writes) sets the default of new chats.
    openModels: () =>
      emitOutput(
        '/models needs an interactive terminal to switch the model live. From a pipe, set `[preferences].default_model` ' +
          'in your config, or run `relavium` (the Home) to change the default.',
      ),
    // The local transcript report is handled before dispatch (ADR-0262).
    // An explicit local request must not reach the external editor, even without a popup host.
    dumpScrollback: () => hatches.dumpScrollback(),
    editTranscript: (localOnly) =>
      localOnly ? emitOutput('/edit --here needs an interactive chat.') : hatches.editTranscript(),
    copyTranscript: () => hatches.copyTranscript(),
    copyLastAnswer: () => hatches.copyLastAnswer(),
  };

  // Parse + dispatch a `/name [args]` REPL line (extracted from processLine so each stays under the Sonar
  // cognitive-complexity ceiling). Returns after emitting any error/echo through the notice channel — an
  // interactive error belongs in-view (ink), not on stderr behind the live view.
  const handleSlashCommand = async (line: string, onPause?: OnBudgetPause): Promise<void> => {
    const context: ReplCommandContext = onPause
      ? { ...replCtx, showSkills: (input, display) => showSkills(input, display, onPause) }
      : replCtx;
    const { signal } = userStop;
    // Split the post-slash string into a command name + arg tokens, so `/doctor --deep` dispatches `doctor`
    // with `['--deep']`. A zero-arg command takes no tokens (so `/exit now` is rejected), preserving the prior
    // exact-match strictness while admitting declared flags.
    const [name, ...tokens] = line.slice(1).split(/\s+/);
    if (name === 'activity' && (deps.surface === 'home-chat' || !interactive)) {
      emitOutput(
        tokens.length === 0
          ? 'Open /activity in an interactive chat to see live workers and workflows.'
          : 'Activity accepts no arguments.',
      );
      return;
    }
    const command =
      name !== undefined && name.length > 0 ? REPL_COMMANDS_BY_NAME.get(name) : undefined;
    if (command === undefined) {
      const handleUnregistered = async () => {
        if (
          interactive &&
          built.skills !== undefined &&
          parseSkillInvocation(line.slice(1)) !== undefined
        ) {
          if ((await built.instructions?.ready()) === false || stop || signal.aborted) return;
          const skill = skillInvocationFromLine(line, built.skills?.inventory);
          if (skill !== undefined) {
            await showSkills(skill.input, skill.display, onPause);
            return;
          }
        }
        // A word only the Home has (`/providers`, `/init`, `/import`, `/pricing`, `/run`, `/agents`, and `/resume`, which a stand-alone chat
        // has no list for): one line that names the Home, and nothing opens (ADR-0145 §7.4). It is not an unknown command. This handler
        // is a stand-alone chat's (and a plain or `--json` driver's): the chat the Home hosts answers those words in its controller first,
        // with its own sentence, so this is the `standalone-chat` surface, which also says how to reach the Home.
        const pointer = name === undefined ? undefined : homeOnlyPointer(name, 'standalone-chat');
        if (pointer !== undefined) {
          emitOutput(pointer);
          return;
        }
        const commandHint = () => {
          if (name === 'runs' && tokens.length === 0)
            return `Open /workflows on Home and press ${keyToken('h')} Runs. Start Relavium without arguments for Home.`;
          if (interactive) return 'Unknown command. Type / for commands.';
          return 'Unknown command. Use /help for commands.';
        };
        emitOutput(commandHint());
      };
      return handleUnregistered();
    }
    if (command.rest === true) {
      const raw = line.slice(command.name.length + 1).trimStart();
      const runRestCommand = async () => {
        const flag = command.args?.[0]?.flag;
        const first = /^\S+(?=\s|$)/u.exec(raw)?.[0];
        const hasFlag = flag !== undefined && first === flag;
        await command.run(context, hasFlag ? [raw.slice(flag.length).trimStart(), flag] : [raw]);
      };
      await runRestCommand();
      return;
    }
    const rejection = validateSlashTokens(command, tokens);
    if (rejection !== undefined) {
      emitOutput(rejection);
      return;
    }
    if (command.name === 'create' || command.name === 'author' || command.name === 'library') {
      emitOutput(
        command.name === 'library'
          ? 'The library requires an idle interactive chat or Home.'
          : 'Authoring requires an idle interactive chat. Open /create or /author there.',
      );
      return;
    }
    await command.run(context, tokens); // may be async (/cost, /doctor); never fire-and-forget
  };

  // Print mode has no popup and no later message. A refused admission
  // produces no turn_completed event for drivePrint to inspect.
  const sendPrintTurn = (message: string) =>
    sendUserTurn(message, undefined, undefined, undefined, undefined, (pause) => {
      throw propagateFailure(budgetAdmissionError(pause.message));
    });

  async function sendUserTurn(
    line: string,
    display?: string,
    source?: SubmittedNoteSource,
    skillName?: string,
    admit?: QueuedTurnAdmission,
    onPause?: OnBudgetPause,
  ): Promise<void> {
    const { signal } = userStop;
    const instruction = admit
      ? admit.manualInstruction === true
      : source?.attachmentOnly !== true && line.trim().length > 0;
    const prepare = instruction ? built.toolChoice?.prepare() : undefined;
    await withTurnSlot(() =>
      sendUserTurnNow(line, {
        display,
        source,
        skillName,
        admit,
        kind: 'user',
        preparing: signal,
        onPause,
        prepareInstruction: prepare,
      }),
    );
  }

  async function withTurnSlot(work: () => Promise<void>): Promise<void> {
    titles?.interrupt();
    reservedTurns += 1;
    const previous = turnSerial;
    let release: () => void = () => undefined;
    turnSerial = new Promise<void>((resolve) => {
      release = resolve;
    });
    await previous;
    try {
      await work();
    } finally {
      reservedTurns -= 1;
      release();
    }
  }

  async function reportSourcesCurrent(turn: ReportTurn, signal: AbortSignalLike) {
    for (const report of turn.reports)
      if (report.workflow && !(await projects?.fresh(report.id, report.revision, signal)))
        return false;
    return !signal.aborted;
  }

  interface TurnSubmission {
    readonly display?: string | undefined;
    readonly source?: SubmittedNoteSource | undefined;
    readonly skillName?: string | undefined;
    readonly admit?: QueuedTurnAdmission | undefined;
    readonly kind: 'user' | 'delegated';
    readonly preparing?: AbortSignal | undefined;
    readonly onPause?: OnBudgetPause | undefined;
    readonly attempt?: AutomaticDelivery;
    readonly reportTurn?: ReportTurn;
    readonly prepareInstruction?: (() => () => void) | undefined;
  }
  async function sendUserTurnNow(
    line: string,
    {
      display,
      source,
      skillName,
      admit,
      kind,
      preparing,
      onPause,
      attempt,
      reportTurn,
      prepareInstruction,
    }: TurnSubmission,
  ): Promise<void> {
    const admitSubmission = () => {
      if (preparing?.aborted) return false;
      const refusal = wiring.sendGuard?.();
      if (refusal !== undefined) {
        emitOutput(refusal);
        return false;
      }
      // The token budget is a turn-boundary admission cap, not a pre-egress projection: the durable session total
      // is the authority, so a resumed chat carries what it already spent. It gates the PERSON's turns only; a
      // delegated result the host already produced must still reach the model, or the work would be stranded.
      if (kind === 'user') {
        if (built.delegatedUsage?.usageStop?.stopped()) {
          modeControl.beforeTurn();
          const message = USAGE_HOLD;
          if (admit) admit.refuse(message);
          else if (onPause) onPause({ kind: 'hold', message });
          else emitOutput(message);
          return false;
        }
        const checked = checkBudget(undefined, true);
        if (checked.kind === 'hold' || checked.kind === 'reached') {
          // Even a paused submit must withdraw Auto if its acceptance is gone or unreadable.
          modeControl.beforeTurn();
          const reason =
            checked.message +
            (interactive || deps.surface === 'home-chat'
              ? ' Review /settings delegation or check again with /cost.'
              : ' Check the current chat limit and saved usage before submitting again.');
          if (admit) admit.refuse(reason);
          else if (onPause) onPause(checked);
          else emitOutput(reason);
          return false;
        }
        onPause?.admitted?.();
      }

      return true;
    };
    if (!admitSubmission()) return;
    const cancelled = (): boolean =>
      stop ||
      preparing?.aborted === true ||
      admit?.signal.aborted === true ||
      (admit !== undefined && persister.durabilityFailure !== undefined);
    if (cancelled() || (await built.instructions?.ready()) === false || cancelled()) return;
    await built.undo?.journal.openExisting();
    if (cancelled()) return;
    turnInFlight = true;
    let completedForLaunch = false;
    let confirmTitle: ((ok: boolean) => void) | undefined;
    let retainedForTitle = false;
    const automaticDelivery = kind === 'delegated' && store.getSnapshot().mode === 'auto';
    modeControl.beforeTurn();
    // ADR-0200's delivery turn is host-authored text derived from a child's output. In a mode that acts without a
    // card (`auto`, `accept-edits`) a poisoned worker result could otherwise steer the parent into an unasked
    // write or command: this ONE turn is decided as `ask`, and the chat's own mode is applied again afterwards.
    // The footer still shows the person's mode, because it has not changed; the card is the evidence.
    // `ask` alone is not enough: a standing "always" grant (a tool id, an exact command argv or the verify kind)
    // was made before the worker's text existed, so this turn ignores it and offers no session answer.
    const modeForDelivery = store.getSnapshot().mode;
    // Attachment frames, filenames and command output are context only.
    // Routing never confers literal authoring or execution authority.
    const takeProjectSelection = () => {
      const intentText = admit?.intentText ?? source?.intentText ?? display?.trim() ?? line;
      const selection =
        projects && !skillName && !reportTurn && !attempt
          ? projects.consume(intentText, isLiteralAuthoringSource(line, display, source, admit))
          : undefined;
      const follow = selection?.kind === 'follow' ? selection : undefined;

      return { intentText, selection, follow };
    };
    const { intentText, selection, follow } = takeProjectSelection();
    if (selection && (!follow || !follow.context.current() || modeForDelivery === 'plan')) {
      follow?.finish();
      emitOutput('Review the selected task and current mode in /activity. No new work started.');
      turnInFlight = false;
      return;
    }
    const resolveProjectIntent = () => {
      if (follow) return 'review';
      if (interactive && !skillName && !reportTurn && !attempt) return adaptiveIntent(intentText);
      return undefined;
    };
    const projectIntent = resolveProjectIntent();
    const deliveryGuard = kind === 'delegated' || reportTurn !== undefined || !!projectIntent;
    const deliveryMode: ChatMode =
      modeForDelivery === 'auto' || modeForDelivery === 'accept-edits' ? 'ask' : modeForDelivery;
    const prepareTurnContext = () => {
      if (deliveryGuard)
        modeControl.applyTurnPolicy(deliveryMode, {
          ignoreStandingGrants: true,
          automaticDelivery,
        });
      built.notes?.ready();
      built.notes?.setMode(store.getSnapshot().mode);
      built.notes?.setNotice((message) => {
        emitOutput(message);
        built.publishContextLoaded?.();
      });
      // `display` is the COMPACT transcript form (prose + chip note) when a message carried `@`/`!` attachments; the
      // model + the durable transcript get the full framed `line` (resume fidelity), the live transcript the compact one.
      built.skills?.prepareTurn();
    };
    prepareTurnContext();
    // Whether the person has been shown this turn (and with it any notice that a source was left out): a turn withdrawn before it
    // began showed nothing, so there is no promise of an offer to take back.
    let userShown = false;
    const submissionName = () => {
      const localName =
        kind === 'user' && !skillName && !reportTurn
          ? authoredChatName(
              admit?.typedSources ?? [
                source ??
                  (!interactive && (display === undefined || display.trim() === line)
                    ? { text: line }
                    : undefined),
              ],
            )
          : undefined;

      return localName;
    };
    const localName = submissionName();
    try {
      const activateSkill = () => {
        if (skillName !== undefined) {
          const result = built.skills?.requireSkill(skillName);
          if (result !== 'active' && result !== 'already_active') {
            emitOutput(
              result === 'limit'
                ? 'Active context is full. Stop an item in /skills.'
                : 'That skill is not available.',
            );
            return false;
          }
        }

        return true;
      };
      if (!activateSkill()) return;
      let skippedContext = 0;
      const pendingNotices: string[] = [];
      const contextNotice = (text: string) => {
        if (admit === undefined) emitOutput(text);
        else pendingNotices.push(text);
      };
      for (const path of source?.fileTouches ?? []) {
        if (cancelled()) return;
        try {
          const touched = await built.instructions?.touchFile(
            path,
            true,
            admit?.signal ?? preparing,
          );
          if (cancelled()) return;
          for (const { kind, path: name } of touched?.activated ?? []) {
            const notice = `${kind} active: ${instructionDisplayPath(name)} · in this request · /context`;
            contextNotice(notice);
          }
          for (const { path: name, queued } of touched?.deferred ?? []) {
            contextNotice(nestedDeferredNotice(name, queued));
          }
          skippedContext += touched?.skipped ?? 0;
        } catch {
          if (cancelled()) return;
          contextNotice(REQUEST_CONTEXT_FAULT_NOTICE);
        }
      }
      if (cancelled()) return;
      const beginQueuedTurn = () => {
        if (admit !== undefined) {
          if (!built.session.canContinueRecipient()) {
            admit.refuse('Waiting messages kept · connection changed · reconnect in /models');
            return false;
          }
          if (!admit.begin()) return false;
        }

        return true;
      };
      if (!beginQueuedTurn()) return;
      const showUser = (): void => {
        if (kind === 'delegated') {
          // A worker result is host-delivered context, not something the person typed. It gets a transcript
          // marker, never a user row (the durable user-role message still carries the framed result).
          if (display !== undefined) agentNoticeOutput(display);
          return;
        }
        userShown = true;
        if (localName) {
          const current = refreshName();
          if (current?.source === 'none' && current.seed !== 'legacy')
            store.setChatTitle(localName.value, localName.clipped);
        }
        for (const notice of pendingNotices) emitOutput(notice);
        if (skippedContext > 0 && built.instructions?.option.mode === 'headless')
          emitOutput(`Workspace sources skipped without approval: ${skippedContext} · /context`);
        store.appendUser(display ?? line);
      };
      const priorRequest = built.session.lastRequestComposition();
      // This receipt advances at user-request invocation. It excludes pre-send compaction
      // and stays unchanged if the engine's context, turn or budget checks refuse the request.
      const sent = (): boolean => built.session.lastRequestComposition() !== priorRequest;
      let committed = false;
      let stopWatchingDispatch: (() => void) | undefined;
      const observeDispatch = (): void => {
        if (committed || !sent()) return;
        if (reportTurn) {
          reportTurn.dispatched();
          modeControl.reviewer.typedTurn([source]);
        } else if (kind === 'user' && !admit?.commit()) return;
        committed = true;
        stopWatchingDispatch?.();
        showUser();
        // A queued group is typed messages only: a skill arrives by its own slash line, never with an admission.
        if (admit) modeControl.reviewer.typedTurn(admit.typedSources);
      };
      const observeSubmission = () => {
        if (admit === undefined && kind === 'user' && !reportTurn) {
          if (source !== undefined) built.notes?.recordSubmitted(source);
          // The reviewer reads only what the person typed: a skill's expansion is not their words, and a message that was not eligible
          // evidence has no source at all (either one ends the words before it, ADR-0158 section 4).
          showUser();
          modeControl.reviewer.typedTurn([skillName === undefined ? source : undefined]);
        } else {
          stopWatchingDispatch = store.observeQueuedTurn(observeDispatch);
        }
      };
      observeSubmission();
      const resolveFinishQuotes = () => {
        if (reportTurn && source) return built.notes?.stageSubmitted([source], sent);
        if (admit === undefined) return undefined;
        return built.notes?.stageSubmitted(admit.noteSources, sent);
      };
      const finishQuotes = resolveFinishQuotes();
      const automatic = attempt
        ? delegationHost?.trackDeliveries(attempt.frames.map(({ source }) => source))
        : undefined;
      try {
        const owner = built.liveEvidence;
        const bindEvidence = () => {
          if (attempt) {
            if (!owner) throw new Error('Worker delivery is unavailable in this session.');
            owner.bindRevision(
              (check) => built.session.canContinueRecipient() && automatic?.current(check) === true,
            );
          }
          if (reportTurn) {
            if (!owner || !reportTurn.current() || !built.session.canContinueRecipient()) {
              emitOutput(
                'Report or destination changed. Reopen the result in /activity or /author.',
              );
              return false;
            }
            owner.bindRevision(
              (check) =>
                (owner.work.accepted && reportTurn.target?.intent === 'continue'
                  ? reportTurn.destinationCurrent?.() === true
                  : reportTurn.current(check)) && built.session.canContinueRecipient(),
              reportTurn.reports.some((report) => report.workflow)
                ? (signal) => reportSourcesCurrent(reportTurn, signal)
                : undefined,
            );
          }

          return true;
        };
        if (!bindEvidence()) return;
        const resolveEvidence = () => {
          if (reportTurn) return owner?.attachment(line, reportTurn.reports);
          if (attempt)
            return owner?.automatic(attempt.frames, (source, check) =>
              delegationHost?.deliveryRevision(source, check),
            );
          return undefined;
        };
        const evidence = resolveEvidence();
        const receipt: TurnReceipt = { saved: false };
        const beginTurn = () => {
          persister.beginUserTurn(line, display, owner, evidence, receipt, localName);
          if (interactive && kind === 'user' && !skillName && !reportTurn)
            confirmTitle = titles?.begin(admit?.typedSources ?? [source]);
          built.undo?.preparePromptLabel(display ?? line);
          modeControl.beforeTurn();
          if (projectIntent)
            modeControl.applyTurnPolicy(deliveryMode, {
              ignoreStandingGrants: true,
              automaticDelivery: false,
            });
          if (interactive)
            store.stageTurnDetails(
              receipt,
              deliveryGuard ? deliveryMode : store.getSnapshot().mode,
              deps.surface === 'home-chat' || historyAfterAdoption() !== undefined,
            );
        };
        beginTurn();
        const perspectives = textPerspectiveTurnOptions({
          interactive: interactive && kind === 'user' && !reportTurn,
          mode: store.getSnapshot().mode,
          agent: built.agent,
          line,
          display,
          source,
          queued: admit !== undefined,
          skill: skillName !== undefined,
          providers: wiring.authoringServices?.providers,
          notice: emitOutput,
        });
        let capturedWorkflowNames = false;
        const recordWorkflowNames = () => {
          if (
            workflowSharing &&
            !capturedWorkflowNames &&
            kind === 'user' &&
            !reportTurn &&
            skillName === undefined &&
            sent()
          ) {
            capturedWorkflowNames = true;
            if (admit) {
              for (const typed of admit.typedSources)
                if (typed && !typed.fileTouches?.length && !typed.fileMarkers?.length)
                  workflowSharing.supplied(typed.text);
            } else if (isLiteralAuthoringSource(line, display, source, undefined))
              workflowSharing.supplied(source?.text ?? line);
          }
        };
        let finalText = false;
        const observeDelivery = built.handle.subscribe((event) => {
          if (event.type === 'agent:tool_call') finalText = false;
          if (event.type === 'agent:token' && stripTerminalControls(event.token).trim())
            finalText = true;
          recordWorkflowNames();
          if (event.type === 'session:compaction_failed' && event.deliveryUncertain === true)
            deliveryPaused = true;
          if (event.type !== 'session:turn_completed') return;
          completedForLaunch =
            finalText &&
            event.stopReason === 'stop' &&
            event.error === undefined &&
            !event.deliveryUncertain &&
            !built.delegatedUsage?.usageStop?.stopped();
          if (attempt)
            attempt.response =
              finalText && event.stopReason === 'stop' && event.error === undefined
                ? 'finished'
                : 'interrupted';
          if (event.deliveryUncertain === true) deliveryPaused = true;
          else if (!event.error && replyNotice(event.stopReason, finalText, false))
            replyIncomplete = true;
          else if (
            kind === 'user' &&
            admit === undefined &&
            event.stopReason === 'stop' &&
            event.error === undefined
          ) {
            deliveryPaused = false;
            replyIncomplete = false;
            pauseAnnounced = false;
          }
        });
        const finishInstruction = prepareInstruction?.();
        const workKind = () => {
          if (attempt) return returnOrigin(attempt.frames.map(({ source }) => source));
          if (reportTurn) return 'attachment';
          if (
            kind === 'user' &&
            !skillName &&
            (admit ? admit.manualInstruction === true : source?.attachmentOnly !== true)
          )
            return 'user';
          return 'derived';
        };
        const finishMandate = owner?.work.begin(workKind(), reportTurn?.target);
        // End the idle permission window on the next user message, including
        // selections and file-only turns. Only WorkMandate grants launch rights.
        const endChoices =
          owner && kind === 'user' ? workerChoices?.beginTurn(owner.work.turn) : undefined;
        const view = built.inlineWorkflows;
        const activityId = randomUUID();
        const abortProject = () => activeProject?.stop();
        let shown = false;
        try {
          if (projectIntent) {
            if (
              !workerChoices ||
              !owner ||
              !built.runAssignment ||
              !delegationHost ||
              !built.wiredTools.includes('run_workflow') ||
              !view?.project
            ) {
              if (projectIntent === 'preview' && owner) {
                // This root can explain a question or quoted example even
                // without a workflow host. Never fall back to ordinary tools.
                owner.work.explain();
                await built.session.sendMessage(line);
                return;
              }
              emitOutput(
                'Project workflow unavailable. Check chat permissions and Models. No tasks started.',
              );
              return;
            }
            const intent =
              deliveryMode === 'plan' ||
              !owner.work.user ||
              !isLiteralAuthoringSource(line, display, source, admit)
                ? 'preview'
                : projectIntent;
            const deployment = built.context.modelDeployment;
            if (
              owner.recipientState() === 'pending' &&
              (!deployment ||
                !(
                  await wiring.modelCatalog?.captureWorkerAccount?.(
                    deployment,
                    preparing ?? userStop.signal,
                  )
                )?.() ||
                !owner.available() ||
                cancelled())
            ) {
              emitOutput('Check the active account in Models before starting this workflow.');
              return;
            }
            const project = new AdaptiveProject({
              intent,
              authoringHome: readLiveConfig().homeDir,
              brief: line,
              ...(follow ? { selected: follow } : {}),
              retain: (record) => projects?.add(activityId, record),
              live: owner,
              root: built.agent,
              choices: workerChoices,
              tools: built.wiredTools,
              slots: delegationHost.workflowSlots,
              interrupt: () => {
                if (activeProject === project) built.session.abort();
              },
              execute: built.runAssignment,
              current: (check) =>
                !cancelled() &&
                !store.isSealed() &&
                !persister.durabilityFailure &&
                !built.workOwner?.signal.aborted &&
                reportWorkspaceCurrent() &&
                workerChoices.currentParent(check) &&
                (intent === 'preview' || store.getSnapshot().mode !== 'plan'),
              review: async (projectReview, signal) =>
                (await store.requestInstructionConsent(
                  {
                    projectReview,
                    questions: [],
                    ledgerUnreadable: false,
                  },
                  signal,
                )) === 'approve',
              update: ({ observation }) => {
                const current = activeProject;
                if (!current || !observation.revision) return;
                if (!shown) {
                  shown = true;
                  view.start({
                    id: activityId,
                    workflowId: 'Project review',
                    startedAt: Date.now(),
                    stop: () => current.stop(),
                  });
                }
                view.project?.(activityId, current, false);
              },
            });
            activeProject = project;
            owner.work.restrict(project);
            preparing?.addEventListener('abort', abortProject);
            built.workOwner?.signal.addEventListener('abort', abortProject);
          }
          if (reportTurn && evidence) {
            const wire = [line, ...evidence.frames.map((frame) => frame.excerpt)].join('\n\n');
            await built.session.sendMessage(wire, undefined, evidence);
          } else if (evidence) await built.session.sendMessage(line, undefined, evidence);
          else if (perspectives === undefined) await built.session.sendMessage(line);
          else await built.session.sendMessage(line, perspectives);
        } finally {
          if (projectIntent && activeProject) {
            const project = activeProject;
            preparing?.removeEventListener('abort', abortProject);
            built.workOwner?.signal.removeEventListener('abort', abortProject);
            await project.close();
            activeProject = undefined;
            if (shown) {
              view?.project?.(activityId, project, true);
              const { observation } = project.view;
              emitOutput(
                'Project review · ' +
                  observation.status +
                  (observation.status === 'interrupted' ? ' · No further checks scheduled' : '') +
                  ' · ' +
                  String(observation.jobs.filter((j) => j.state === 'usable').length) +
                  '/' +
                  String(observation.jobs.length) +
                  ' usable · ' +
                  String(observation.gaps.length) +
                  ' gaps · ' +
                  String(observation.optionalOmissions?.length ?? 0) +
                  ' optional omissions · /activity',
              );
            }
          }
          const finishDelivery = () => {
            if (reportTurn?.target && !owner?.work.accepted)
              emitOutput(
                'Selected worker action was not started. Review Activity before trying again.',
              );
            endChoices?.();
            finishMandate?.();
            finishInstruction?.();
            if (attempt) attempt.saved = receipt.saved;
            retainedForTitle = receipt.retainedForTitle === true && sent();
            observeDelivery();
          };
          finishDelivery();
        }
      } finally {
        const finishSubmission = () => {
          if (attempt) attempt.sent = sent();
          automatic?.end();
          if (attempt || reportTurn) built.liveEvidence?.bindRevision(undefined);
          stopWatchingDispatch?.();
          finishQuotes?.();
          observeDispatch();
          if (admit !== undefined && !committed) {
            admit.refuse('Waiting messages kept · review before retrying');
          }
          built.undo?.preparePromptLabel(undefined);
        };
        finishSubmission();
      }
      if (!cancelled()) await offerDeferredInstructions(admit?.signal);
      const offerNextSteps = () => {
        if (
          interactive &&
          !exportHintShown &&
          !cancelled() &&
          sent() &&
          store.getSnapshot().queue.items.length === 0
        ) {
          const latest = store
            .getSnapshot()
            .state.transcript.findLast((entry) => entry.role === 'assistant');
          if (
            latest?.role === 'assistant' &&
            latest.text.length > 0 &&
            latest.summary?.stopReason === 'stop' &&
            exportHintEnabled()
          ) {
            exportHintShown = true;
            announce(
              'Save a workflow scaffold with /export. Review it before running. Change tips in /settings.',
            );
          }
        }
        if (skillName !== undefined) {
          if (built.session.lastRequestComposition() !== priorRequest)
            emitInfo(`skill ${skillName} started · /skills`);
          else if (interactive) emitInfo('Press ↑ to recall your skill command.');
        }
      };
      offerNextSteps();
    } finally {
      const releaseTurn = () => {
        follow?.finish();
        turnInFlight = false;
        if (userShown) refreshName();
        if (deliveryGuard) modeControl.applyTurnPolicy(store.getSnapshot().mode);
        built.skills?.discardTurn();
        // What the turn left unasked is offered above, and the offer clears it; a turn that threw, was stopped or never sent
        // leaves no offers behind for a later, unrelated turn, and the notice that promised one is taken back.
        if (built.instructions?.dropDeferred() === true && userShown)
          emitOutput(NESTED_NOT_OFFERED_NOTICE);
        // A worker result that settled during this turn is handed to the model now, at a safe boundary. A delegated
        // turn schedules the next batch too, so more than eight settled workers are not stranded until the person types.
        scheduleDelegatedDelivery();
        // A model-requested workflow run opens the ordinary launch view now: after the turn, so its confirmation and
        // input form own the keyboard, and never from inside the tool call that asked for it. A turn the person
        // aborted leaves no request to confirm.
        if (!completedForLaunch || cancelled() || persister.durabilityFailure)
          built.workflows?.queue.clear();
      };
      releaseTurn();
      await launchQueuedWorkflows();
      confirmTitle?.(
        retainedForTitle &&
          completedForLaunch &&
          !cancelled() &&
          !deliveryPaused &&
          !persister.durabilityFailure,
      );
    }
  }

  /**
   * What `auto` left unasked during the turn (a nested instruction source that needs approval, ADR-0174 §3.6) is offered now, the way the
   * chat would have asked in the turn; an approved source is active from the next turn.
   */
  async function offerDeferredInstructions(signal: AbortSignal | undefined): Promise<void> {
    const instructions = built.instructions;
    const actor = built.skills;
    if (instructions === undefined || actor === undefined) return;
    actor.prepareTurn();
    try {
      const { activated, notices } = await instructions.offerDeferred(signal);
      for (const notice of notices) emitOutput(notice);
      if (activated.length === 0) return;
      persister.withRecordSlot(
        (slot) => actor.commitIdle(slot.sequenceNumber),
        () => false,
      );
      for (const { kind, path } of activated)
        emitOutput(
          `${kind} active: ${instructionDisplayPath(path)} · from the next turn · /context`,
        );
    } catch {
      emitOutput(REQUEST_CONTEXT_FAULT_NOTICE);
    } finally {
      actor.discardTurn();
    }
  }

  async function prepareLiteralDraft(
    port: AuthoringPort,
    direct: DirectAuthoringRequest,
  ): Promise<void> {
    // A foreground draft is an auxiliary request, not an ordinary persisted
    // turn. Still show the person's submitted prompt in the live transcript.
    if (interactive && !noticesStopped()) store.appendUser(redactSourceExcerpt(direct.description));
    if (foregroundDraftAbort !== undefined) {
      emitOutput('A draft is already being prepared.');
      return;
    }
    const controller = new AbortController();
    foregroundDraftAbort = controller;
    const signal =
      workOwner === undefined
        ? controller.signal
        : AbortSignal.any([controller.signal, workOwner.signal]);
    try {
      const result = await prepareForegroundDraft(port, direct, signal, (attempt) => {
        const refusal = wiring.sendGuard?.();
        if (refusal !== undefined) throw new CliError('invalid_invocation', refusal);
        if (attempt === 0) emitOutput(`Preparing ${direct.kind} draft… · Esc stop`);
      });
      if (result.kind === 'existing') {
        emitOutput(
          'A draft is already open. Say “review draft”, or “replace draft: ” followed by the new creation request.',
        );
      } else if (result.kind === 'cancelled') {
        emitOutput('Draft preparation stopped. The previous draft was kept.');
      } else {
        const draft = result.draft;
        emitOutput(
          [
            `${draft.kind === 'workflow' ? 'Workflow' : 'Agent'} draft ready · ${flowText(draft.slug)}`,
            ...draft.routes.map((route) => `Model: ${flowText(route)}`),
            'Tools: none · no file written · not executed',
            foregroundDraftNextAction(draft, port.options, !!port.work),
          ].join('\n'),
        );
      }
    } catch (cause) {
      if (signal.aborted && cause === signal.reason)
        emitOutput('Draft preparation stopped. The previous draft was kept.');
      else if (cause instanceof CliError)
        emitOutput(
          `Could not prepare the draft. ${flowText(toUserFacing(cause).message)} · ↑ recall request`,
        );
      else throw cause;
    } finally {
      foregroundDraftAbort = undefined;
    }
  }

  async function handleLiteralAuthoring(
    port: AuthoringPort,
    text: string,
    line: string,
  ): Promise<boolean> {
    if (port.current() !== undefined && reviewCurrentDraftRequest(line)) {
      workerChoices?.consumeIdle();
      await runAuthoringFlow(port, 'chat', true, 'resume');
      return true;
    }
    const sample = directDraftSample(text);
    if (sample !== undefined) {
      workerChoices?.consumeIdle();
      if (interactive && !noticesStopped()) store.appendUser(redactSourceExcerpt(text));
      const refusal = wiring.sendGuard?.();
      if (refusal !== undefined) emitOutput(refusal);
      else if (port.current() === undefined)
        emitOutput('Prepare a text agent draft before testing it. No request was sent.');
      else await runDraftSampleFlow(port, sample);
      return true;
    }
    const direct = directAuthoringRequest(text);
    if (direct === undefined) return false;
    workerChoices?.consumeIdle();
    await prepareLiteralDraft(port, direct);
    return true;
  }

  function isLiteralAuthoringSource(
    line: string,
    display: string | undefined,
    source: SubmittedNoteSource | undefined,
    admit: QueuedTurnAdmission | undefined,
  ): boolean {
    // No hidden context, attached data, queued batch or model output can
    // request preparation, publication or execution.
    return (
      !stop &&
      admit === undefined &&
      (display === undefined || display.trim() === line) &&
      (source === undefined ||
        (source.text.trim() === line &&
          (source.fileMarkers?.length ?? 0) === 0 &&
          (source.fileTouches?.length ?? 0) === 0))
    );
  }

  const processLine = async (
    raw: string,
    display?: string,
    source?: SubmittedNoteSource,
    admit?: QueuedTurnAdmission,
    onPause?: OnBudgetPause,
  ): Promise<void> => {
    const { signal } = userStop;
    const line = raw.trim();
    if (line.length === 0) return;
    if (built.undo?.busy === true) {
      emitOutput('Undo is still applying file changes.');
      return;
    }
    const worker = workerCommand(raw);
    if (worker) {
      const flow = deps.notesFlow;
      if (
        !interactive ||
        !flow ||
        !delegationHost ||
        !isLiteralAuthoringSource(line, display, source, admit)
      ) {
        agentNoticeOutput('Worker requests require an interactive chat and a literal command.');
        return;
      }
      const required = worker.kind === 'spawn' ? 'invoke_agent' : 'delegation_control';
      const affordable = () => {
        if (built.delegatedUsage?.usageStop?.stopped()) return false;
        const budget = checkBudget(undefined, true);
        return budget.kind === 'off' || budget.kind === 'available';
      };
      const mode = store.getSnapshot().mode;
      // The prompt owns this turn's stop signal. An already accepted worker
      // follows the chat lifetime, even when a later parent turn is interrupted.
      const allowed = () =>
        !stop &&
        !cancelled &&
        !store.isSealed() &&
        !persister.durabilityFailure &&
        reportWorkspaceCurrent() &&
        !built.workOwner?.signal.aborted &&
        mode === store.getSnapshot().mode &&
        built.boundToolSupport !== false &&
        built.wiredTools.includes(required) &&
        modeAdvertisement(mode, governedToolIds(built.tools), true)?.(required) !== false &&
        !wiring.sendGuard?.() &&
        affordable();
      const idle = () => {
        const snap = store.getSnapshot();
        return (
          !turnInFlight &&
          reservedTurns === 0 &&
          !workflowLaunchRunning &&
          !delegatedDeliveryRunning &&
          !snap.approval &&
          !snap.question &&
          !snap.checkpoint &&
          !snap.instructionConsent &&
          !snap.review &&
          !snap.state.compacting &&
          snap.state.status !== 'running'
        );
      };
      if (localCommandOpen || !idle()) {
        agentNoticeOutput('Worker requests need an idle chat.');
        return;
      }
      if (!allowed()) {
        agentNoticeOutput(
          'Worker request unavailable. Check the current tools, connection and /cost.',
        );
        return;
      }
      titles?.interrupt();
      localCommandOpen = true;
      try {
        agentNoticeOutput(
          await runWorkerCommand({
            flow,
            host: delegationHost,
            command: worker,
            current: allowed,
            idle,
            stop: signal,
          }),
        );
      } catch {
        agentNoticeOutput(
          'Worker request could not be confirmed. Inspect /activity before trying again.',
        );
      } finally {
        localCommandOpen = false;
        scheduleDelegatedDelivery();
      }
      return;
    }
    const initialName = renameArgument(raw);
    if (initialName !== undefined) {
      const renameChat = async () => {
        if (!interactive || !deps.notesFlow) {
          emitOutput('Rename a chat in an interactive terminal or from Resume.');
          return;
        }
        const current = () => {
          const snap = store.getSnapshot();
          return (
            !turnInFlight &&
            reservedTurns === 0 &&
            !workflowLaunchRunning &&
            !delegatedDeliveryRunning &&
            !stop &&
            !cancelled &&
            !store.isSealed() &&
            !snap.approval &&
            !snap.question &&
            !snap.checkpoint &&
            !snap.instructionConsent &&
            !snap.review &&
            !snap.state.compacting &&
            snap.state.status !== 'running' &&
            persister.ownsWriter?.() === true &&
            (opened.claimSessionWriter !== undefined || opened.db.$client.memory)
          );
        };
        if (localCommandOpen || !current()) {
          store.note('Rename is available in an idle saved chat.', 'session');
          return;
        }
        titles?.interrupt();
        const flow = liveRenamePopup(deps.notesFlow);
        const active = flow.begin({ subscribe: store.subscribe, current });
        localCommandOpen = true;
        try {
          const result = await editChatName({
            flow,
            db: opened.db,
            id: built.sessionId,
            cwd: built.context.workingDir,
            signal: active,
            initial: initialName,
            current,
            ...(titles ? { titles } : {}),
          });
          if (result.updated) titles?.manualSave();
          refreshName();
          if (result.notice) store.note(result.notice, 'session');
        } finally {
          try {
            await flow.end();
          } finally {
            localCommandOpen = false;
            scheduleDelegatedDelivery();
          }
        }
      };
      return renameChat();
    }
    // A key after a stray slash still receives the fixed notice before any echo or model request.
    if (line.startsWith('/') && looksLikeProviderKey(line)) {
      emitOutput(KEY_SHAPED_COMMAND_NOTICE);
      return;
    }
    if (isSlashCommandLine(line)) {
      await handleSlashCommand(line, onPause);
      return;
    }
    if (projects && /^(?:save fixed workflow|sabit iş akışını kaydet)$/iu.test(line)) {
      return withTurnSlot(async () => {
        let publishing = false;
        try {
          const chosen = isLiteralAuthoringSource(line, display, source, admit)
            ? projects.consume(line)
            : undefined;
          const allowed = () =>
            !stop &&
            !turnInFlight &&
            !cancelled &&
            !workflowLaunchRunning &&
            !delegatedDeliveryRunning &&
            !signal.aborted &&
            !persister.durabilityFailure &&
            !store.isSealed() &&
            !built.workOwner?.signal.aborted &&
            reportWorkspaceCurrent() &&
            store.getSnapshot().mode !== 'plan' &&
            built.wiredTools.includes('author_workflow') &&
            chosen?.kind === 'save' &&
            chosen.current();
          if (!allowed() || chosen?.kind !== 'save') {
            emitOutput(
              'Select an available fixed revision in Activity outside Plan mode. No file written.',
            );
            return;
          }
          const prepared = built.workflows?.prepareFixed?.({
            slug: 'project-review',
            yaml: chosen.yaml,
          });
          if (!prepared || prepared.status === 'refused') {
            emitOutput(prepared ? flowText(prepared.reason) : 'Workflow saving is unavailable.');
            return;
          }
          const decision = await store.requestInstructionConsent(
            {
              ledgerUnreadable: false,
              questions: [],
              projectReview: {
                title: 'Save a fixed workflow',
                action: 'Create file',
                lines: [
                  'Fixed tasks and dependencies. No live planning, corrections or questions. Provide new instructions on launch.',
                  prepared.review.target ?? 'Project workflow',
                  ...prepared.review.fields.flatMap((field) => [
                    field.name,
                    ...field.value.split('\n').map((line) => JSON.stringify(line)),
                  ]),
                ],
              },
            },
            signal,
          );
          if (decision !== 'approve' || !allowed()) {
            emitOutput('Workflow not saved.');
            return;
          }
          publishing = true;
          modeControl.noteWorkflowWrite();
          const result = await prepared.publish(signal, allowed);
          emitOutput(
            result.status === 'saved'
              ? 'Workflow saved · ' + flowText(result.display) + ' · /workflows'
              : flowText(result.reason),
          );
        } catch {
          emitOutput(
            publishing
              ? 'Saving could not be confirmed. Inspect the destination in /workflows before trying again.'
              : 'Workflow not saved.',
          );
        }
      });
    }
    if (
      authoring !== undefined &&
      isLiteralAuthoringSource(line, display, source, admit) &&
      !(
        interactive &&
        (adaptiveIntent(line) ||
          /^(?:follow up|devam|new reviewer|yeni incelemeci)\s*:/iu.test(line))
      ) &&
      (await handleLiteralAuthoring(authoring, source?.text ?? raw, line))
    )
      return;
    if (!signal.aborted) await sendUserTurn(line, display, source, undefined, admit, onPause);
  };

  if (interactive && deps.notesFlow)
    store.bindWorkerCommand((raw) => {
      if (!workerCommand(raw)) return;
      const open = () => processLine(raw);
      void (workOwner ? workOwner.enter(open) : open()).catch((cause: unknown) => {
        if (!store.isSealed() && !workOwner?.isStoppedFailure(cause))
          store.note('Worker request interrupted. Check /activity.', 'session');
      });
    });
  if (interactive && deps.notesFlow)
    store.bindRenameChat((raw) => {
      if (renameArgument(raw) === undefined) return;
      const open = () => processLine(raw);
      void (workOwner ? workOwner.enter(open) : open()).catch((cause: unknown) => {
        if (!store.isSealed() && !workOwner?.isStoppedFailure(cause))
          classified(CLI_FAILURE_SITE[toUserFacing(cause).code], cause);
        if (!store.isSealed())
          store.note('Could not open the name editor. Reopen Resume to check.', 'session');
      });
    });

  function useSkillRow(entry: SkillPopupRow): { readonly used: boolean; readonly text: string } {
    const actor = built.skills;
    if (actor === undefined || entry.status !== 'available')
      return { used: false, text: 'This source is not available.' };
    const label = 'name' in entry ? `Skill "${entry.name}"` : 'Rule';
    const refused = wiring.sendGuard?.();
    if (refused !== undefined) return { used: false, text: refused };
    actor.prepareTurn();
    try {
      const result =
        'name' in entry ? actor.stageSkill(entry.name, true) : actor.stageRule(entry, true);
      if (result === 'already_active') return { used: true, text: `${label} is already active.` };
      if (result !== 'active')
        return {
          used: false,
          text:
            result === 'limit'
              ? 'Active context is full. Stop an item in /skills.'
              : 'This source is not available.',
        };
      persister.withRecordSlot(
        (slot) => actor.commitIdle(slot.sequenceNumber),
        () => false,
      );
      return { used: true, text: `${label} is active.` };
    } catch (cause) {
      classified('persistence_failed', cause);
      return { used: false, text: 'The activation could not be saved.' };
    } finally {
      actor.discardTurn();
    }
  }

  function skillsPort(): SkillsPort | undefined {
    const actor = built.skills;
    if (actor === undefined) return undefined;
    return {
      peek: () => actor.inventory,
      withdrawalFor: (entry) =>
        skillWithdrawal(built.instructions, entry, built.publishContextLoaded),
      imports: createSkillImportPort(
        built.context.workingDir,
        built.operatorHomeDir ?? homedir(),
        async (beforeConsent) => {
          await built.instructions?.reload(beforeConsent);
          built.publishContextLoaded?.();
        },
      ),
      read: async () =>
        (await built.instructions?.ready()) === false ? undefined : actor.inventory,
      isActive: (entry) =>
        ('manifest' in entry || 'file' in entry) && actor.isActive(activeSource(entry)),
      isSuppressed: (entry) => 'file' in entry && actor.isSuppressed(activeSource(entry)),
      use: useSkillRow,
      needsApproval: (name) =>
        actor.inventory?.skills.find((entry) => entry.name === name)?.status === 'not_approved',
      stop: (entry) => {
        if (!('manifest' in entry) && !('file' in entry)) return 'This source is not active.';
        try {
          if (!actor.stopIdle(activeSource(entry))) return 'This source is not active.';
          return 'Stopped. It will no longer be sent.';
        } catch (cause) {
          classified('persistence_failed', cause);
          return 'The change could not be saved.';
        }
      },
      approve: async (path, confirm, signal) => {
        const result = await built.instructions?.approveSkillSource(path, confirm, signal);
        if (result === 'saved') {
          built.publishContextLoaded?.();
          return { saved: true, text: 'Approved for use.' };
        }
        const approvalNotice = () => {
          if (result === 'full' || result === 'unavailable') return approvalWriteNotice(result);
          if (result === 'skipped') return 'Approval cancelled.';
          return 'Reopen Skills and review the current file.';
        };
        return {
          saved: false,
          text: approvalNotice(),
        };
      },
    };
  }

  function privateOptions(): Omit<PrivateWorkOptions, 'currentDraft' | 'kept'> | undefined {
    const providers = wiring.authoringServices?.providers;
    const parentUsage = built.delegatedUsage;
    const invocation = deps.invocation ?? workOwner?.invocation;
    if (
      !interactive ||
      deps.global.json ||
      !providers ||
      !parentUsage?.bindChild ||
      !invocation ||
      !deps.privateExits
    )
      return undefined;
    const cwd = built.context.workingDir;
    return {
      host: {
        buildSession: buildChatSession,
        parentUsage,
        providers,
        cwd,
        homeDir: built.operatorHomeDir ?? homedir(),
        projectConfigDir: undefined,
        get chat() {
          return readLiveConfig().config.chat;
        },
        now: Date.now,
        uuid: randomUUID,
        ...(workOwner ? { workOwner } : {}),
      },
      run: { invocation, db: opened.db, global: { ...deps.global, cwd }, io: deps.io },
      exits: deps.privateExits,
      hostedBusy: () => openingWorkflow || workflowLaunchRunning || !!deps.hostedBusy?.(),
      ...(opened.reconcileInterruptedRuns ? { reconcile: opened.reconcileInterruptedRuns } : {}),
      route: () => ({ provider: built.agent.provider, model: built.agent.model }),
      selection: () => reports,
      canDispatch: () =>
        reportWorkspaceCurrent() && !wiring.sendGuard?.() && built.session.canContinueRecipient(),
      canRun: () =>
        !stop &&
        !cancelled &&
        !store.isSealed() &&
        !persister.durabilityFailure &&
        !workOwner?.signal.aborted &&
        store.getSnapshot().mode !== 'plan',
      assertAdmitting: () => workOwner?.assertAdmitting(),
      announce: emitInfo,
    };
  }

  const foreground = privateOptions();
  const pilot = deps.releasePilot;
  const release =
    pilot && foreground && delegationHost
      ? new ReleaseHost(
          {
            readReaderMs: () => pilot.readerMs,
            readReaderCeilingMs: () => pilot.readerCeilingMs,
            host: foreground.host,
            ...(pilot.recovery
              ? {
                  storage: {
                    db: opened.db,
                    access: pilot.recovery(built.sessionId, built.context.workingDir),
                  },
                }
              : {}),
            delegation: delegationHost,
            enabled: (provider, model, positions) =>
              deps.releasePilot === pilot &&
              pilot.enabled(provider, model, positions) &&
              foreground.canRun() &&
              reportWorkspaceCurrent() &&
              !wiring.sendGuard?.({ provider, model, resolver: foreground.host.providers }) &&
              built.session.canContinueRecipient(),
          },
          pilot.capture,
        )
      : undefined;
  const comparison =
    foreground && delegationHost
      ? new ComparisonHost({
          host: foreground.host,
          delegation: delegationHost,
          maximum: deps.comparisonPilot ?? 6,
          ...(deps.comparisonRootCheck
            ? {
                consumer: {
                  output: built.session.comparisonOutputLimit,
                  enabled: () =>
                    deps.comparisonRootCheck === true &&
                    !!deps.comparisonPilot &&
                    foreground.canRun() &&
                    foreground.canDispatch?.() === true,
                  execute: (input) => built.session.checkComparison(input),
                },
              }
            : {}),
          notify: emitInfo,
          enabled: () =>
            !!deps.comparisonPilot && foreground.canRun() && foreground.canDispatch?.() === true,
        })
      : undefined;
  const authoring =
    interactive && deps.notesFlow !== undefined
      ? createAuthoringPort(
          {
            cwd: built.context.workingDir,
            home: built.operatorHomeDir ?? homedir(),
            ownerSessionId: built.sessionId,
            onSaved: (draft) => workflowSharing?.saved(draft),
            onInterruptedSave: (message) => store.notice(message),
            readOperator: () => readLiveConfig().globalConfig,
            repeatQuestions: () => repeatQuestions(release, comparison),
            configPath: deps.global.configPath,
            route: () => ({
              provider: built.agent.provider,
              model: built.agent.model,
              ...(built.context.modelDeployment === undefined
                ? {}
                : { deployment: built.context.modelDeployment }),
            }),
            providers: wiring.authoringServices?.providers,
            generate: (input) => built.session.runAuxiliaryRequest(input),
            canSave: () => store.getSnapshot().mode !== 'plan',
            assertAdmitting: () => built.workOwner?.assertAdmitting(),
            processes: nativeProcessesForInvocation(deps.invocation),
            launch:
              deps.launchAuthored === undefined
                ? undefined
                : async (saved) => {
                    const message = await requestHostedLaunch(
                      async () => (await deps.launchAuthored?.(saved)) ?? '',
                    );
                    if (deps.surface !== 'home-chat' && message !== '') announce(message);
                    return message;
                  },
          },
          deps.notesFlow,
          foreground,
        )
      : undefined;

  const reports =
    delegationHost &&
    built.liveEvidence &&
    store.showReports &&
    (interactive || deps.surface === 'home-chat')
      ? new ReportSelection({
          ...(projects ? { projects } : {}),
          operator: delegationHost.operator,
          binding: built.liveEvidence,
          get destination() {
            // A disconnected Resume opens before any connection checks.
            return workerChoices?.recipient() ?? built.agent.provider + '/' + built.agent.model;
          },
          idle: () => {
            const snap = store.getSnapshot();
            return (
              !turnInFlight &&
              !delegatedDeliveryRunning &&
              !workflowLaunchRunning &&
              snap.state.status === 'idle' &&
              !snap.question &&
              !snap.approval &&
              !snap.review &&
              !snap.queue.release &&
              !snap.queue.opening &&
              !snap.queue.items.length
            );
          },
          valid: () =>
            !stop &&
            !cancelled &&
            !store.isSealed() &&
            !built.workOwner?.signal.aborted &&
            !persister.durabilityFailure &&
            built.session.canContinueRecipient() &&
            built.liveEvidence?.available() === true &&
            reportWorkspaceCurrent(),
          mode: () => store.getSnapshot().mode,
          delivery: (id, revision) => delegationHost.delivery(id, revision),
          show: store.showReports,
          note: emitOutput,
          send: async (turn, input) => {
            const signal = userStop.signal;
            // ReportSelection requires a new instruction separate from the
            // report. Capture its revision now, before waiting for the slot.
            const prepareInstruction = built.toolChoice?.prepare();
            const perform = () =>
              withTurnSlot(async () => {
                if (!(await reportSourcesCurrent(turn, signal))) {
                  emitOutput('Project inputs changed. Review the report again in Activity.');
                  return;
                }
                if (
                  !turn.current() ||
                  !input.text.trim() ||
                  isSlashCommandLine(input.text.trim()) ||
                  store.getSnapshot().queue.items.length
                ) {
                  emitOutput('Review the attached report and send a new instruction.');
                  return;
                }
                const reportLabel = () => {
                  if (turn.target) return intentLabels[turn.target.intent];
                  const privateResult = turn.reports[0]?.privateResult;
                  if (privateResult) return 'Private ' + privateResult.kind + ' result';
                  const count = turn.reports.length;
                  let workflow = false;
                  for (const report of turn.reports)
                    if (report.workflow) {
                      workflow = true;
                      break;
                    }
                  const noun = workflow ? 'report' : 'worker report';
                  return String(count) + ' ' + noun + (count === 1 ? '' : 's');
                };
                const display = input.display + ' · ' + reportLabel();
                await sendUserTurnNow(input.text, {
                  display,
                  source: input.source,
                  kind: 'user',
                  preparing: signal,
                  onPause: input.pause,
                  reportTurn: turn,
                  prepareInstruction,
                });
              });
            if (workOwner) await workOwner.enter(perform);
            else await perform();
          },
        })
      : undefined;
  const stopModeWatch = workerChoices
    ? store.subscribe(() => workerChoices.observeMode())
    : undefined;
  let reportMode = store.getSnapshot().mode;
  const stopReportWatch = reports
    ? store.subscribe(() => {
        const snapshot = store.getSnapshot();
        if (snapshot.mode === reportMode) return;
        reportMode = snapshot.mode;
        if (snapshot.resultChips?.phase === 'draft') reports.refresh();
      })
    : undefined;
  // Both hosts wire the handler before starting persistence. Capture the
  // bounded journal only once the session claim protects it from peer moves.
  let activityHistory: ReturnType<typeof activityWithHistory>;
  let historyLoaded = false;
  const historyAfterAdoption = () => {
    if (historyLoaded) return activityHistory;
    const editor = deps.integrationPilot;
    const integration =
      editor && interactive && delegationHost
        ? integrationHost(
            editor,
            built.sessionId,
            built.context.workingDir,
            () =>
              deps.integrationPilot === editor &&
              !stop &&
              !cancelled &&
              !store.isSealed() &&
              !persister.durabilityFailure &&
              !workOwner?.signal.aborted &&
              store.getSnapshot().mode !== 'plan',
            createEffectJournalStore(opened.db, { uuid: randomUUID, now: Date.now }),
          )
        : undefined;
    activityHistory = activityWithHistory(
      delegationHost === undefined
        ? undefined
        : {
            operator:
              reports || comparison || release || integration
                ? Object.freeze({
                    ...delegationHost.operator,
                    ...(comparison ? { comparison } : {}),
                    ...(release ? { release } : {}),
                    ...(integration ? { integration } : {}),
                    ...(reports ? { attachment: reports } : {}),
                    ...(workerChoices ? { choices: workerChoices.actions } : {}),
                  })
                : delegationHost.operator,
            list: () => delegationHost.list(),
            result: (id: string) => delegationHost.result(id),
            transcript: (id: string) => delegationHost.transcript(id),
            stop: (id: string) => delegationHost.stop(id),
          },
      built.inlineWorkflows,
      loadSessionActivitySafe(opened.db, built.sessionId),
    );
    historyLoaded = true;
    return activityHistory;
  };

  // A tool browser refresh reads local risk acceptance once for the page.
  // Callers inspecting a single tool still obtain a fresh reading each time.
  const chatSnapshot = () => {
    const mode = store.getSnapshot().mode;
    const toolModel = built.boundToolSupport !== false;
    const autoAccepted = built.startingMode?.authority.acceptance.reread() === true;
    return captureChatAccess(built, { mode, toolModel, autoAccepted });
  };

  return {
    resumeAfterFailedClear: () => {
      if (clearRequested && !cancelled && reseatRequested === undefined) {
        clearRequested = false;
        stop = false;
      }
    },
    processLine:
      workOwner === undefined
        ? processLine
        : (raw, display, source, admit, onPause) =>
            workOwner.enter(() => processLine(raw, display, source, admit, onPause)),
    sendLiteral: (message) =>
      workOwner === undefined
        ? sendPrintTurn(message)
        : workOwner.enter(() => sendPrintTurn(message)),
    get activityHistory() {
      return historyAfterAdoption();
    },
    releaseActivityHistory,
    delegationHost,
    closeDelegations: () =>
      closeDelegationsQuietly(
        deps.io,
        [
          () => activeProject?.stop('interrupted'),
          () => projects?.close(),
          () => workflowSharing?.close(),
          () => built.workflows?.queue.clear(),
          () => stopModeWatch?.(),
          () => stopReportWatch?.(),
          () => reports?.close(),
          () => workerChoices?.close(),
        ],
        async () => {
          const outcomes = await Promise.allSettled([
            (async () => {
              await comparison?.close();
              const active = comparison?.current;
              if (active)
                deps.privateExits?.observe(
                  [
                    {
                      kind: 'abandoned',
                      runId: active.operation,
                      line: 'Comparison shutdown unconfirmed. Check /cost before starting again.',
                    },
                  ],
                  undefined,
                );
            })(),
            (async () => {
              const result = await release?.close();
              if (result) deps.privateExits?.observe([result], undefined);
            })(),
            (async () => authoring?.work?.close())(),
            (async () => delegationHost?.close())(),
          ]);
          const failure = outcomes.find((entry) => entry.status === 'rejected');
          if (failure) throw failure.reason;
        },
        workOwner?.cleanupUncertain,
      ),
    cancelOnce,
    shouldStop: () => stop,
    // Priority: a reseat is a swap-to-new-model, a clear is a swap-to-fresh, else the REPL ends. A `/models` reseat
    // and a `/clear` are mutually exclusive in one settle (each sets `stop`), but order the check so an explicit
    // reseat is never mis-read as a clear.
    stopReason: (): ChatStopReason => {
      if (reseatRequested !== undefined) return 'reseat';
      return clearRequested ? 'clear' : 'exit';
    },
    onReseat: (target) => {
      // Standalone drains the writer before building. Reject an unreadable
      // configuration while the old queue can still stay in this chat.
      if (target.refreshTools && wiring.startingModes) {
        try {
          // A tool refresh belongs to this chat. The original launch
          // directory may contain unrelated repository preferences.
          wiring.startingModes.refreshHttp(preferenceDirectory());
        } catch {
          store.updateQueue(pauseQueue);
          store.notice(
            'Cannot refresh tools. Check the configuration and try again. This chat stays open.',
          );
          return;
        }
      }
      reseatRequested = target;
      stop = true;
    },
    reseatTarget: () => reseatRequested,
    setAnnouncer: (next) => {
      announcer = next;
    },
    onAbort: () => {
      const prior = userStop;
      userStop = new AbortController();
      prior.abort();
      activeProject?.stop();
      if (foregroundDraftAbort !== undefined) foregroundDraftAbort.abort();
      else modeControl.onAbort();
    },
    onModeChange: modeControl.onModeChange,
    applyTurnPolicy: modeControl.applyTurnPolicy,
    beforeTurn: modeControl.beforeTurn,
    onSetEffort: modeControl.onSetEffort,
    commandApprovals: modeControl.commandApprovals,
    noteUndoWrite: modeControl.noteUndoWrite,
    noteWorkflowWrite: modeControl.noteWorkflowWrite,
    reviewer: modeControl.reviewer,
    boundAgent,
    // The report popups' members (ADR-0148 §10): interactive only, where there is a popup host to open them on.
    reports: interactive
      ? {
          ...(authoring === undefined
            ? {}
            : { create: authoring, author: authoring, library: authoring }),
          agent: boundAgent,
          edit: {
            external: resolveEditor(deps.hatchPorts?.editor.env ?? {}) !== undefined,
            read: () => {
              const { transcript, viewBoundary } = store.getSnapshot().state;
              return { transcript, ...(viewBoundary === undefined ? {} : { viewBoundary }) };
            },
          },
          // Stand-alone chats can have offline activity even without a worker or inline run.
          get activity() {
            const adopted = historyAfterAdoption();
            const offline = built.confinement?.offline?.activity;
            if (!adopted && !offline) return undefined;
            return createDelegationsActivityPort(
              adopted?.delegations,
              adopted?.inline,
              adopted?.history,
              offline,
            );
          },
          cost: {
            checkBudget: (intent) => {
              const budget = built.delegatedUsage?.usageStop?.stopped()
                ? { kind: 'hold' as const, message: USAGE_HOLD }
                : checkBudget(undefined, intent === 'submit');
              // The composer can pause before processLine. Reflect any
              // withdrawal here, including on a subsequent Check again.
              modeControl.beforeTurn();
              return budget;
            },
            authoringRequest: (text) =>
              !(interactive && adaptiveIntent(text)) &&
              authoring !== undefined &&
              ((authoring.current() !== undefined && reviewCurrentDraftRequest(text)) ||
                directDraftSample(text) !== undefined ||
                directAuthoringRequest(text) !== undefined),
            // One snapshot of the rows and the total they are printed under (a concurrent process's cost write cannot land between them), and
            // what the live governor holds: read only in work the popup starts (`cost-session.ts`), never while a frame is drawn.
            read: () => {
              const snapshot = readAccounting(true);
              const { totalCostMicrocents, rows, coverage, models } = snapshot;
              return {
                totalCostMicrocents,
                rows,
                coverage,
                models,
                presentation: {
                  ...costPresentation(),
                  titleUsage: snapshot,
                  ...(snapshot.workers ? { workerUsage: snapshot.workers } : {}),
                  budget: checkBudget(snapshot),
                  nativeCredits: readNativeCreditSpending(opened.db, 'session', built.sessionId),
                },
                governor: built.governor?.conservativeState(),
              };
            },
            release: releaseHeldCommitments,
          },
          workflows: {
            ...(mayList ? { sharing: workflowSharing } : {}),
            read: (): WorkflowsReading => {
              try {
                return scanCatalogs();
              } catch (err) {
                handledFailure(err);
                return { kind: 'fault', reason: listFailureReason(err) };
              }
            },
          },
          help: { keys: Object.values(CHAT_KEYS) },
          ...(built.undo === undefined
            ? {}
            : {
                undo: {
                  session: built.undo,
                  ...(built.requestContextState === undefined ? {} : { canSendNotice: true }),
                  markMutation: modeControl.noteUndoWrite,
                  applied: ({ turn, files, restored, deleted, skipped }) => {
                    if (restored + deleted === 0) return;
                    built.emitSessionEvent({
                      type: 'session:undo_applied',
                      turn,
                      files,
                      restored,
                      deleted,
                      skipped,
                    });
                  },
                  needsInspection: () => {
                    const message =
                      'An undo effect needs inspection. Check affected files before repeating it.';
                    if (deps.effectAttention !== undefined) deps.effectAttention.note();
                    else emitOutput(message);
                  },
                },
              }),
          skills: skillsPort(),
          ...(built.notes === undefined
            ? {}
            : {
                notes: {
                  notes: built.notes,
                  cwd: built.context.workingDir,
                  home: built.operatorHomeDir ?? homedir(),
                  extraInstructions: () => readLiveConfig().config.instructions.extraFiles,
                  nativeProcesses: nativeProcessesForInvocation(deps.invocation),
                  onInterruptedExport:
                    deps.onInterruptedNotesExport ??
                    deps.effectAttention?.notesExport ??
                    emitOutput,
                  flow: deps.notesFlow,
                  changed: built.publishContextLoaded,
                },
              }),
          context: createContextPort(
            built.instructions,
            built.publishContextLoaded,
            built.agent.memory?.type === 'none',
            built.notes === undefined
              ? undefined
              : {
                  reload: () => {
                    built.notes?.reload();
                    const notice = built.notes?.unfinishedOnReload();
                    if (notice !== undefined) emitOutput(notice);
                  },
                  facts: () => built.requestContextState?.noteFacts(),
                },
            built.skills === undefined ? undefined : () => built.requestContextState?.skillFacts(),
            built.undo === undefined ? undefined : () => built.undo?.describe(),
          ),
          // `/export` asks first (ADR-0148 §10, OD-10): where the scaffold would go, worked out and not written, then this session's own
          // `/export` write at the answer, the file named project-relative and a fault in the product's words. Nothing reaches the transcript.
          export: {
            prepare: () => prepareSessionExport(projectExport()),
            commit: (shown) => {
              const options = projectExport();
              return { target: exportedTarget(options, exportSessionToProject(options, shown)) };
            },
            failure: (cause) => toUserFacing(faultToShow(cause)).message,
            review: SESSION_EXPORT_REVIEW_CARD,
          },
        }
      : undefined,
    // The settings popups' members (ADR-0148 §3, §6): interactive only, where there is a popup host to open them on. Each applies through the
    // same function its typed form does (`/effort high` and the popup's `Enter` both reach `onSetEffort`), and says so through `announce`.
    settings: interactive
      ? {
          ...(workerChoices ? { workerChoices: workerChoices.actions } : {}),
          announce,
          ...(wiring.startingModes === undefined
            ? {}
            : {
                operator: {
                  diagnostics: diagnosticsAccess(deps.invocation),
                  titles: titleControl,
                  ...createOperatorSettingsPort(
                    wiring.startingModes,
                    built.context.workingDir,
                    deps.global,
                    () => built.workOwner?.assertAdmitting(),
                    modeControl.beforeTurn,
                    {
                      preferenceDirectory,
                      chatSave: () =>
                        persister.durabilityFailure
                          ? 'failed'
                          : persister.hasSavedTurns
                            ? 'saved'
                            : 'empty',
                      ...(built.networkReview
                        ? {
                            configuredAuto: modeControl.configuredAuto,
                            network: {
                              ...built.networkReview,
                              chatSnapshot,
                              chat: (id: string) => chatSnapshot()(id),
                            },
                          }
                        : {}),
                      ...(deps.notesFlow === undefined ? {} : { mcpPrompts: deps.notesFlow }),
                      ...(built.workOwner === undefined
                        ? {}
                        : {
                            work: built.workOwner.work,
                            nativeProcesses: createNativeProcessController(
                              built.workOwner.invocation.registry,
                            ),
                          }),
                    },
                  ),
                  ...(wiring.driverLimits?.sources
                    ? { activeSources: wiring.driverLimits.sources }
                    : {}),
                  ...(wiring.driverLimits === undefined
                    ? {}
                    : {
                        activeCostWarn: wiring.driverLimits.parentCostWarn === true,
                        activeBudgets: {
                          chat_max_cost_microcents: wiring.driverLimits.parentMaxCostMicrocents,
                          delegation_child_max_cost_microcents:
                            wiring.delegation?.childMaxCostMicrocents,
                          delegation_child_max_total_tokens: wiring.delegation?.childMaxTotalTokens,
                        },
                        workerAvailable: wiring.delegation !== undefined,
                        activeMaxWorkers: wiring.delegation?.maxActive,
                      }),
                  activeLimits: () => ({
                    ...built.session.turnLimits,
                    ...built.webTurnLimits,
                    max_tool_corrections: built.session.maxToolCorrections,
                  }),
                  onChatTokenCap: store.setChatTokenCap,
                  activeMode: () => store.getSnapshot().mode,
                },
              }),
          effort: {
            model: () => built.agent.model,
            tiers: () =>
              built.boundEffortTiers ?? effortTiersFor(built.agent.model, built.agent.provider),
            current: () => store.getSnapshot().reasoningEffort,
            apply: modeControl.onSetEffort,
          },
          // `/models` (ADR-0148 §3, §6): this session's half (its model, provider and tier, its tier setter, the catalog and the default's
          // writer of its `modelCatalog`); the switch is the host's (`bindModelSwitch`). Only where the catalog is wired (a stand-alone chat:
          // the chat the Home hosts gets its member from the Home's controller).
          models: chatModelsSettings(
            deps.surface === 'home-chat' ? undefined : wiring.modelCatalog,
            built,
            store,
            modeControl.onSetEffort,
            {
              readEffective: () => readModelSettingsConfig().config.chat.defaultModel,
              readEffectiveDeployment: () =>
                readModelSettingsConfig().config.chat.defaultDeployment,
              readEffectiveProvider: () => readModelSettingsConfig().config.chat.defaultProvider,
              readEffectiveEffort: () => readModelSettingsConfig().config.chat.reasoningEffort,
              closing: noticesStopped,
              failure: (cause) => workOwner?.failure(cause),
            },
            () => modelScopeDefaults(readModelConfig(), opened.db),
            (choice, expected) => {
              workOwner?.assertAdmitting();
              return saveProjectModelDefault(
                opened.db,
                modelSettingsCwd,
                readModelConfig().homeDir,
                choice,
                expected,
              );
            },
          ),
          // `/mode` (one list, two actions: MVP-11 unit 8, OD-25): `Enter` applies this chat through the session's one mode setter, which records
          // the change, refuses an unrecorded widening and announces itself; `[s]` saves the startup default through the writer's flow on this chat's
          // native prompt, framed as the confirmation popup, its result its Done step or one notification (never the transcript). The saved default
          // is read when the popup opens. Only where that writer is wired.
          mode: chatModeSettings(
            modeControl,
            store,
            deps.saveStartupDefault,
            deps.readStartupDefault,
            deps.autoRisks,
            () => built.undo?.describe().available === true,
            () => showReviewerRisk(modeControl.reviewer.facts()),
          ),
          // `/permissions` (ADR-0137 §2, as a popup: ADR-0148 §10): this session's approvals over the cache this chat holds, read when the popup
          // opens and again after a withdrawal; the note above them reads the mode now.
          // The session's ONE permissions port: nothing else of the handler builds one (the retired sheet's field is gone).
          permissions: {
            port: createPermissionsPort(
              {
                session: modeControl.commandApprovals,
                decisions,
                reviewer: modeControl.reviewer.facts,
              },
              'chat',
            ),
            mode: () => store.getSnapshot().mode,
            ...(deps.autoRisks === undefined ? {} : { autoAccepted: deps.autoRisks.accepted }),
            ...(built.confinement === undefined ? {} : { confinement: built.confinement }),
          },
        }
      : undefined,
  };
}

/**
 * Build a FRESH chat wiring — a new {@link AgentSession} + view store + persister + doctor probes over the SHARED
 * `history.db` handle — for the `/clear` (ADR-0062 §7) re-drive rebuild. The bound `agent` is reused verbatim (no
 * disk re-read), MCP reconnects fresh, and the store/totals start empty; the `intro` carries the {@link clearedNotice}
 * that surfaces the prior (still-resumable) session. Mirrors the initial-build acquire-then-teardown-on-failure guard
 * so a persister-construction throw never leaks the just-spawned MCP children. The SHARED `opened` is NOT this
 * function's to close — the caller's outer {@link runReplLoop} finally owns it across every swap.
 */
interface FreshChatWiringDeps {
  readonly networkProfiles?: BuildChatSessionOptions['networkProfiles'];
  readonly instructionFlags: InstructionFlags;
  readonly startingModes: StartingModeRuntime;
  readonly homeDir: string;
  readonly chat: BuildChatSessionOptions['chat'];
  readonly fsPolicy?: FsPathPolicy;
  readonly nativeProcesses?: NativeProcessController;
  readonly managedMacos?: OwnedMacosAttachment;
  readonly consentGate?: BuildChatSessionOptions['consentGate'];
  readonly maxTokensEstimate?: number;
  readonly cwd: string;
  readonly projectConfigDir: string | undefined;
  readonly now: () => number;
  readonly uuid: () => string;
  readonly providers: ProviderResolver;
  readonly mcpSecretResolver: McpSecretResolver;
  readonly configPath: string | undefined;
  readonly io: CliIo;
  readonly global: GlobalOptions;
  readonly opened: OpenedSessionStore;
  readonly buildSession: typeof buildChatSession;
  readonly onBudgetWarning: NonNullable<BuildChatSessionOptions['onBudgetWarning']>;
  readonly onCompactionStart?: BuildChatSessionOptions['onCompactionStart'];
  /** Withheld-tier sink (ADR-0071 §6) — threaded exactly like {@link FreshChatWiringDeps.onBudgetWarning}, because a
   *  `/clear` rebuild binds a NEW session and a session with no sink withholds a tier in silence. */
  readonly onEffortWithheld: NonNullable<BuildChatSessionOptions['onEffortWithheld']>;
  readonly onEffectAttention: NonNullable<BuildChatSessionOptions['onEffectAttention']>;
  readonly onListenerError: NonNullable<BuildChatSessionOptions['onListenerError']>;
  readonly onUnpriced: NonNullable<BuildChatSessionOptions['onUnpriced']>;
  /** `[preferences].alt_screen` (2.6.F, ADR-0068 §e) — carried into the rebuilt `ReplWiring` so a `/clear` re-drive
   *  keeps the full-screen render mode (else the mode reverts to the phase default mid-conversation). */
  readonly altScreen?: boolean | undefined;
}

type ClearAgentBinding = Pick<
  BuiltChatSession,
  'agent' | 'modelOrigin' | 'context' | 'preferenceDirectory'
>;

async function buildFreshChatWiring(
  deps: FreshChatWiringDeps,
  binding: ClearAgentBinding,
  intro: string,
  host?: SessionHostOwner,
): Promise<ReplWiring> {
  const start = deps.startingModes.forBuild(deps.cwd);
  const driverChat = start.loaded.config.chat;
  // Re-read the ADR-0065 §2 user-pricing overlay FRESH from the shared db on each `/clear` rebuild (2.5.G S10) — so
  // a `models pricing` write made in another terminal mid-session takes effect on the very next `/clear` session,
  // the SAME freshness guarantee `readEffectiveDefault()` gives the default model (and the Home already gives
  // pricing). Non-fatal (empty map on a read fault). Empty ⇒ omitted (unknown models degrade to allow, unchanged).
  const resolvePrice = readUserPricingOverlay(deps.opened.db);
  const askPort = createAskUserPort();
  const delegationPort = chatIsInteractive(deps.io, deps.global)
    ? createDelegationPort()
    : undefined;
  const build = (workOwner?: SessionWorkOwner) =>
    deps.buildSession({
      requestContext: 'chat',
      ...(deps.networkProfiles ? { networkProfiles: deps.networkProfiles } : {}),
      notesConfig: start.loaded.config.notes,
      undoConfig: chatIsInteractive(deps.io, deps.global) ? start.loaded.config.undo : undefined,
      deferInstructionsUntilPaint: true,
      instructions: instructionsOptionFor(
        start.loaded.config.instructions,
        deps.instructionFlags,
        chatIsInteractive(deps.io, deps.global) ? askPort.instructions : undefined,
        start.loaded.config.skills,
      ),
      onRequestContextFault: (notice) => emitLiveNotice(deps.io, notice),
      ...(deps.global.json
        ? {}
        : { onRequestContextSent: (notice, summary) => emitLiveNotice(deps.io, notice, summary) }),
      startingMode: start.startingMode,
      ...askUserOption(askPort, chatIsInteractive(deps.io, deps.global)),
      ...(delegationPort === undefined ? {} : { delegation: delegationPort.delegates }),
      operatorHomeDir: deps.homeDir,
      operatorConfigPath: deps.configPath === undefined ? undefined : start.loaded.globalConfigPath,
      ...(workOwner === undefined ? {} : { workOwner }),
      chat: {
        ...deps.chat,
        ...chatDriverPreferenceFields(start.loaded.config.chat, deps.chat),
        defaultMode: start.loaded.config.chat.defaultMode,
        defaultModeSource: start.loaded.config.chat.defaultModeSource,
        promptCache: start.loaded.config.chat.promptCache,
        reviewer: start.loaded.config.chat.reviewer,
      },
      ...(deps.fsPolicy === undefined ? {} : { fsPolicy: deps.fsPolicy }),
      ...(deps.nativeProcesses === undefined ? {} : { nativeProcesses: deps.nativeProcesses }),
      ...(deps.managedMacos === undefined ? {} : { managedMacos: deps.managedMacos }),
      ...(workOwner === undefined
        ? deps.consentGate === undefined
          ? {}
          : { consentGate: deps.consentGate }
        : { consentGate: createOwnedSessionConsentGate(deps, workOwner) }),
      ...(deps.maxTokensEstimate === undefined
        ? {}
        : { maxTokensEstimate: deps.maxTokensEstimate }),
      agent: binding.agent,
      ...(binding.context.modelDeployment === undefined
        ? {}
        : { modelDeployment: binding.context.modelDeployment }),
      boundModelOrigin: binding.modelOrigin ?? 'repository',
      ...(binding.context.builtInChat === true ? { boundBuiltInChat: true } : {}),
      agentRef: undefined,
      cwd: deps.cwd,
      projectConfigDir: deps.projectConfigDir,
      now: deps.now,
      uuid: deps.uuid,
      providers: deps.providers,
      mcpSecretResolver: deps.mcpSecretResolver,
      mcpRegistrations: start.loaded.config.mcpServers,
      ...(resolvePrice.size === 0 ? {} : { resolvePrice }),
      onBudgetWarning: deps.onBudgetWarning,
      ...(deps.onCompactionStart === undefined
        ? {}
        : { onCompactionStart: deps.onCompactionStart }),
      onEffortWithheld: deps.onEffortWithheld,
      noticeSurface: chatNoticeSurface(deps.io, deps.global),
      onEffectAttention: deps.onEffectAttention,
      onListenerError: deps.onListenerError,
      onUnpriced: deps.onUnpriced,
    });
  const built = host === undefined ? await build() : await host.build(build);
  if (!start.current()) await discardStaleBuild(built);
  // The SAME signals `runReplLoop` used for the hoist (`deps.altScreen` is `[preferences].alt_screen`, carried here
  // precisely so a `/clear` re-drive keeps the mode) — so a rebuilt session cannot silently re-acquire the 4000-char
  // transcript bound mid-conversation.
  //
  // The `undefined` seed is what keeps `/clear` FRESH (2.6.C). `/clear`'s entire purpose is to start a new
  // conversation, so it must never carry the outgoing transcript the way a `/models` reseat does — and it does not
  // pass through `seedResumedWiring`, so its protection lives right here, on this argument. A future edit that
  // "helpfully" seeds a transcript on this line defeats the one command whose contract is a clean slate. A
  // regression test pins it.
  const store = createChatStore(
    deps.global.color,
    undefined,
    transcriptBoundFor(chatAltActive(deps, deps.altScreen)),
  );
  askPort.bind(store);
  // A re-drive (`/clear`/reseat) runs INSIDE the hoisted alt buffer, so the MCP-skipped diagnostic routes to the fresh
  // session's transcript (`store.notice`) rather than a raw `io.writeErr` the alt buffer would discard (Step-4b-3).
  for (const line of mcpSkippedLines(built.mcpSkipped)) store.notice(line);
  let persister: SessionPersister;
  try {
    persister = createSessionPersister(
      {
        onUsageSnapshot: store.stageUsage,
        usageStore: createSessionUsageStore(deps.opened.db),
        mode: 'fresh',
        titleGeneration: freshTitleGeneration(
          deps.opened.db,
          deps.startingModes.configPath,
          built.titleRecipient,
        ),
        ...sessionWriterFor(deps.opened, built.sessionId),
        attachUsageWriter: built.attachUsageWriter,
        governor: built.governor,
        attachDurabilityProbe: built.attachDurabilityProbe,
        attachEffectTurnAllocator: built.attachEffectTurnAllocator,
        store: deps.opened.store,
        handle: built.handle,
        sessionId: built.sessionId,
        agent: built.agent,
        context: built.context,
        now: deps.now,
        uuid: deps.uuid,
        // ADR-0059 attribution — resolved over the SAME shared db (a `/clear` rebuild re-reads it fresh).
        resolveModelCatalogId: makeCatalogIdResolver(
          deps.opened.db,
          { uuid: deps.uuid, now: deps.now },
          built.agent,
        ),
      },
      built.hostOwner,
    );

    // The durable effect journal (ADR-0080), wired where `history.db` is open. A site that forgets is
    // NOT silent: the forwarding port refuses the first effect loudly, which is exactly why
    // `unwiredEffectJournal()` rejects instead of no-opping.
    built.attachEffectJournal((correlation) =>
      createEffectJournalPort(
        createEffectJournalStore(deps.opened.db, { uuid: deps.uuid, now: deps.now }),
        correlation,
        { providerAttempt: 1, toolCallId: 'session' },
      ),
    );
  } catch (err) {
    // Acquire-then-guard: the fresh MCP children are already spawned — reclaim them before the failure propagates
    // so a persister-construction throw never orphans a stdio child (best-effort; never mask the primary error).
    if (host !== undefined) host.work.failure(err);
    else {
      await built.closeMcp?.().catch(() => undefined);
      await built.closeOutputStore?.().catch(() => warnTeardown(deps.io, 'output store'));
    }
    throw err;
  }
  const doctorProbes = assembleDoctorProbes({
    display: deps.global.display,
    noticeSurface: chatNoticeSurface(deps.io, deps.global),
    readConfig: () => {
      deps.startingModes.read(built.context.workingDir);
    },
    instructions: {
      cwd: built.context.workingDir,
      home: deps.homeDir,
      config: () => start.loaded.config.instructions,
      session: built.instructions,
    },
    operatorHomeDir: deps.homeDir,
    ...(built.workOwner === undefined ? {} : { workOwner: built.workOwner }),
    cwd: deps.cwd,
    ...(deps.configPath === undefined ? {} : { configPath: deps.configPath }),
    resolver: deps.providers,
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
  return {
    startingModes: deps.startingModes,
    authoringServices: { providers: deps.providers, mcpSecretResolver: deps.mcpSecretResolver },
    built,
    opened: deps.opened,
    store,
    persister,
    doctorProbes,
    ...(delegationPort === undefined
      ? {}
      : {
          delegation: {
            port: delegationPort,
            buildSession: createDelegationSessionFactory({
              parentUsage: built.delegatedUsage,
              buildSession: deps.buildSession,
              cwd: built.context.workingDir,
              projectConfigDir: deps.projectConfigDir,
              homeDir: deps.homeDir,
              providers: deps.providers,
              chat: { ...deps.chat, ...chatDriverPreferenceFields(driverChat, deps.chat) },
              now: deps.now,
              uuid: deps.uuid,
              ...(deps.fsPolicy === undefined ? {} : { fsPolicy: deps.fsPolicy }),
              ...(deps.nativeProcesses === undefined
                ? {}
                : { nativeProcesses: deps.nativeProcesses }),
              ...(built.workOwner === undefined ? {} : { workOwner: built.workOwner }),
            }),
            projectConfigDir: deps.projectConfigDir,
            homeDir: deps.homeDir,
            providers: deps.providers,
            ...delegationLimits(driverChat),
          },
        }),
    driverLimits: delegationLimits(driverChat, start.loaded),
    startSession: () => built.session.start(),
    intro,
    introIsClear: true,
    modelCatalog: buildChatModelsPort(
      deps.opened,
      deps.providers,
      built.agent.model,
      deps.homeDir,
      deps.now,
      deps.uuid,
      driverChat,
      built.workOwner,
    ),
    ...(deps.altScreen === undefined ? {} : { altScreen: deps.altScreen }),
    ...(deps.chat.maxMessages === undefined ? {} : { chatMaxMessages: deps.chat.maxMessages }),
  };
}

/**
 * Build the `/clear` re-drive rebuild closure (ADR-0062 §7) — SHARED by `chat` and `chat-resume` so the rebuild
 * CONTRACT (the {@link FreshChatWiringDeps} assembly + the {@link buildFreshChatWiring} call) lives in ONE place and
 * cannot drift between them. Given the current session's bound agent + the command's capability inputs, it returns a
 * `() => Promise<ReplWiring>` that assembles a FRESH session over the SAME agent + SHARED db, its intro
 * the {@link clearedNotice} saying the prior (still-resumable) session is saved.
 */
function createClearRebuild(params: {
  readonly instructionFlags: InstructionFlags;
  readonly onEffectAttention: NonNullable<BuildChatSessionOptions['onEffectAttention']>;
  readonly networkProfiles?: BuildChatSessionOptions['networkProfiles'];
  readonly startingModes: StartingModeRuntime;
  readonly homeDir: string;
  readonly ownership?: SessionChatLifetime;
  readonly chat: BuildChatSessionOptions['chat'];
  readonly fsPolicy?: FsPathPolicy;
  readonly nativeProcesses?: NativeProcessController;
  readonly managedMacos?: OwnedMacosAttachment;
  readonly consentGate?: BuildChatSessionOptions['consentGate'];
  readonly maxTokensEstimate?: number;
  readonly projectConfigDir: string | undefined;
  readonly now: () => number;
  readonly uuid: () => string;
  readonly providers: ProviderResolver;
  readonly mcpSecretResolver: McpSecretResolver;
  readonly opened: OpenedSessionStore;
  readonly buildSession: typeof buildChatSession;
  readonly io: CliIo;
  readonly global: GlobalOptions;
  /** `[preferences].alt_screen` (2.6.F, ADR-0068 §e) — forwarded so a `/clear` re-drive keeps the render mode. */
  readonly altScreen?: boolean | undefined;
}): (binding: ClearAgentBinding) => Promise<ReplWiring> {
  const wiringDeps: FreshChatWiringDeps = {
    instructionFlags: params.instructionFlags,
    startingModes: params.startingModes,
    ...(params.networkProfiles ? { networkProfiles: params.networkProfiles } : {}),
    homeDir: params.homeDir,
    chat: params.chat,
    ...(params.fsPolicy === undefined ? {} : { fsPolicy: params.fsPolicy }),
    ...(params.nativeProcesses === undefined ? {} : { nativeProcesses: params.nativeProcesses }),
    ...(params.managedMacos === undefined ? {} : { managedMacos: params.managedMacos }),
    ...(params.consentGate === undefined ? {} : { consentGate: params.consentGate }),
    ...(params.maxTokensEstimate === undefined
      ? {}
      : { maxTokensEstimate: params.maxTokensEstimate }),
    cwd: params.global.cwd,
    projectConfigDir: params.projectConfigDir,
    now: params.now,
    uuid: params.uuid,
    providers: params.providers,
    mcpSecretResolver: params.mcpSecretResolver,
    configPath: params.global.configPath,
    io: params.io,
    global: params.global,
    opened: params.opened,
    buildSession: params.buildSession,
    altScreen: params.altScreen,
    onBudgetWarning: (warning) => emitLiveNotice(params.io, budgetWarningText(warning)),
    onCompactionStart: compactionStartNotice(params.io),
    onEffortWithheld: onceEffortNotice((note) => emitLiveNotice(params.io, note)),
    onEffectAttention: params.onEffectAttention,
    onListenerError: (note: string) => emitLiveNotice(params.io, note),
    onUnpriced: (note) => emitLiveNotice(params.io, note),
  };
  return (binding) => {
    const deps = {
      ...wiringDeps,
      cwd: binding.preferenceDirectory?.() ?? binding.context.workingDir,
    };
    return params.ownership === undefined
      ? buildFreshChatWiring(deps, binding, clearedNotice('standalone-chat'))
      : params.ownership.hosts.construct((host) =>
          buildFreshChatWiring(deps, binding, clearedNotice('standalone-chat'), host),
        );
  };
}

/**
 * Seed the view store + persister for a RESUMED session — the SAME assembly both `chat-resume` (2.N) and the
 * `/models` reseat (ADR-0059) need: a store pre-seeded with the carried model + cumulative cost/turns (a resumed
 * session never re-emits `session:started`, so without this the footer shows nothing until the first new turn), and
 * a persister continuing the durable transcript past its last `sequenceNumber`. One home so the two resume paths can
 * never wire different seeds.
 */
function seedResumedWiring(
  resumed: BuiltResumedChatSession,
  opened: OpenedSessionStore,
  color: boolean,
  now: () => number,
  uuid: () => string,
  /** The renderer's transcript bake bound (ADR-0068 Decision (c)). REQUIRED and CLOSED-typed since 2.6.C — a
   *  forgotten bound used to degrade silently to inline, dropping the carried transcript and blanking the
   *  full-screen viewport (F1). Both callers pass the resolved one. */
  transcriptBound: TranscriptBound,
  carriedTranscript: readonly TranscriptEntry[],
  observed: NonNullable<ReturnType<typeof loadSessionSpendSnapshot>>,
  reason: 'restore' | NonNullable<SessionViewSeed['reseatReason']>,
): { store: ChatStoreController; persister: SessionPersister } {
  const costs = opened.store.loadSessionCostBreakdown(resumed.sessionId);
  const store = createChatStore(
    color,
    {
      agentRef: resumed.agent.id,
      model: resumed.agent.model,
      // A live receipt may settle while the resumed host builds. Display money and its coverage
      // from the same SQLite snapshot, rather than pairing the older engine seed with fresh coverage.
      cumulativeCostMicrocents: costs.totalCostMicrocents,
      meter: seedMeter(costs.rows),
      usageCoverage: costs.coverage,
      unpricedCalls: costs.rows.reduce((sum, row) => sum + row.unpricedCalls, 0),
      turnCount: resumed.resumeState.turnCount,
      // Initial restoration prints its safe bounded prefix once in either renderer.
      // Same-terminal reseats carry the full current view only on the full-screen renderer.
      ...(reason === 'restore' ? { initialRestore: true } : { reseatReason: reason }),
      transcript: carriedTranscript,
    },
    transcriptBound,
  );
  const persister = createSessionPersister(
    {
      onUsageSnapshot: store.stageUsage,
      usageStore: createSessionUsageStore(opened.db),
      mode: 'adopt',
      ...sessionWriterFor(opened, resumed.sessionId, {
        spend: resumed.resumeState,
        nextSequence: resumed.nextSequenceNumber,
        observed,
      }),
      attachUsageWriter: resumed.attachUsageWriter,
      governor: resumed.governor,
      attachDurabilityProbe: resumed.attachDurabilityProbe,
      attachEffectTurnAllocator: resumed.attachEffectTurnAllocator,

      store: opened.store,
      handle: resumed.handle,
      sessionId: resumed.sessionId,
      agent: resumed.agent,
      context: resumed.context,
      now,
      uuid,
      // Continue the durable transcript past its last sequence number (start() adopts the row + its totals).
      initialSequenceNumber: resumed.nextSequenceNumber,
      // ADR-0059 attribution — resolved over the SAME db; a reseat's new persister records the switched model.
      resolveModelCatalogId: makeCatalogIdResolver(opened.db, { uuid, now }, resumed.agent),
    },
    resumed.hostOwner,
  );
  // The durable effect journal (ADR-0080), wired where `history.db` is open. A site that forgets is NOT
  // silent: the forwarding port refuses the first effect loudly, which is exactly why
  // `unwiredEffectJournal()` rejects instead of no-opping.
  resumed.attachEffectJournal((correlation) =>
    createEffectJournalPort(createEffectJournalStore(opened.db, { uuid, now }), correlation, {
      providerAttempt: 1,
      toolCallId: 'session',
    }),
  );
  return { store, persister };
}

/** The deps `createReseatRebuild` closes over — the capability inputs to rebuild a resumed, model-swapped session
 *  over the SHARED db. Mirrors {@link FreshChatWiringDeps} but RESUMES (carries the transcript) instead of starting
 *  fresh, and swaps the bound model (so it has no fixed `agent` — the agent is loaded from the just-ended record). */
interface ReseatWiringDeps {
  readonly preferenceDirectory?: () => string;
  readonly networkProfiles?: BuildChatSessionOptions['networkProfiles'];
  readonly instructionFlags: InstructionFlags;
  readonly startingModes: StartingModeRuntime;
  readonly homeDir: string;
  readonly chat: BuildChatSessionOptions['chat'];
  readonly fsPolicy?: FsPathPolicy;
  readonly nativeProcesses?: NativeProcessController;
  readonly managedMacos?: OwnedMacosAttachment;
  readonly consentGate?: BuildChatSessionOptions['consentGate'];
  readonly maxTokensEstimate?: number;
  readonly now: () => number;
  readonly uuid: () => string;
  readonly providers: ProviderResolver;
  readonly mcpSecretResolver: McpSecretResolver;
  readonly configPath: string | undefined;
  readonly io: CliIo;
  readonly global: GlobalOptions;
  readonly opened: OpenedSessionStore;
  readonly buildResumedSession: typeof buildResumedChatSession;
  /** The FRESH builder a delegated child uses; injectable for the same reason as the resumed builder. */
  readonly buildSession: typeof buildChatSession;
  readonly onBudgetWarning: NonNullable<BuildChatSessionOptions['onBudgetWarning']>;
  readonly onCompactionStart?: BuildChatSessionOptions['onCompactionStart'];
  /** Withheld-tier sink (ADR-0071 §6) — a `/models` reseat binds a DIFFERENT model, which is precisely when a tier
   *  that was fine a moment ago stops being accepted. Threaded like {@link ReseatWiringDeps.onBudgetWarning}. */
  readonly onEffortWithheld: NonNullable<BuildChatSessionOptions['onEffortWithheld']>;
  readonly onEffectAttention: NonNullable<BuildChatSessionOptions['onEffectAttention']>;
  readonly onListenerError: NonNullable<BuildChatSessionOptions['onListenerError']>;
  readonly onUnpriced: NonNullable<BuildChatSessionOptions['onUnpriced']>;
  /** `[preferences].alt_screen` (2.6.F, ADR-0068 §e) — carried into the rebuilt `ReplWiring` so a `/models` reseat
   *  keeps the full-screen render mode (else it reverts to the phase default after a mid-session model switch). */
  readonly altScreen?: boolean | undefined;
}

/**
 * Rebuild a RESUMED session bound to a NEW model (ADR-0059 reseat). The just-ended session's transcript is reloaded
 * from the SHARED db and continued under a fresh `AgentSession.resume` bound to `target` — a NEW instance, honoring
 * ADR-0024's one-model-per-lifetime rule. The bound agent's `model`/`provider` are swapped to the picked pair and
 * its `fallback_chain` is DROPPED (it belonged to the original model; the new instance memoizes the default plan for
 * `target`, exactly as a fresh session on `target` would build). The user-pricing overlay is re-read FRESH from the
 * shared db so a mid-session `models pricing` write applies. Mirrors {@link buildFreshChatWiring}'s acquire-then-guard
 * so a persister-construction throw never orphans the just-spawned MCP children. The SHARED `opened` is NOT this
 * function's to close — the caller's outer {@link runReplLoop} finally owns it across every swap.
 */
async function buildReseatWiring(
  deps: ReseatWiringDeps,
  oldSessionId: string,
  target: ReseatTarget | undefined,
  /** The OUTGOING store's rendered transcript (2.6.C / F1) — what the reseated store opens with, so the full-screen
   *  viewport does not go blank. The gate drops it on the inline renderer (its lines are already printed). */
  carriedTranscript: readonly TranscriptEntry[],
  contextState: ChatRequestContext | undefined,
  retainedUndo: ChatUndo | undefined,
  retainedProjectConfinement: ProjectConfinementObservation | undefined,
  host?: SessionHostOwner,
): Promise<ReplWiring> {
  const checkConnection = () => {
    if (target?.connectionCurrent?.() === false)
      throw new CliError(
        'invalid_invocation',
        'The selected connection changed. Review the account in /models.',
      );
  };
  checkConnection();
  const loaded = loadSessionSpendSnapshot(deps.opened.db, deps.opened.store, oldSessionId);
  const retainedDirectory = deps.preferenceDirectory?.();
  const initialDirectory =
    retainedDirectory ??
    (target?.refreshTools && loaded ? loaded.session.context.workingDir : deps.global.cwd);
  let start = deps.startingModes.forBuild(initialDirectory, undefined, target?.refreshTools);
  if (loaded === undefined || loaded.session.agentSnapshot === undefined) {
    // The session we just drove is gone / has no snapshot — cannot resume it under a new model. Loud: runReplLoop
    // surfaces it and the prior conversation stays resumable (it was persisted before this fault).
    throw new CliError(
      'invalid_invocation',
      `cannot switch model: session ${oldSessionId} could not be reloaded for reseat`,
    );
  }
  // Swap the bound model/provider (dropping the original fallback_chain) via the shared ADR-0059 rule; the picker's
  // effort sub-step (ADR-0066) rides `target.reasoningEffort` onto the swapped agent (or drops any prior tier).
  // With no target, recover the exact stored plan, including fallback destinations.
  const record: AgentSessionRecord =
    target === undefined || target.refreshTools !== undefined
      ? loaded.session
      : {
          ...loaded.session,
          agentSnapshot: swapAgentModel(
            loaded.session.agentSnapshot,
            target.modelId,
            target.provider,
            target.reasoningEffort,
          ),
          context: {
            ...loaded.session.context,
            modelDeployment: target.deployment,
            fallbackDestinations: undefined,
          },
        };
  if (retainedDirectory === undefined && record.context.workingDir !== initialDirectory)
    start = deps.startingModes.forBuild(record.context.workingDir, undefined, target?.refreshTools);
  // Re-read the user-pricing overlay FRESH from the shared db (mirrors buildFreshChatWiring) so a mid-session
  // `models pricing` write applies to the reseated session. Empty ⇒ omitted (unknown models degrade to allow).
  const resolvePrice = readUserPricingOverlay(deps.opened.db);
  const askPort = createAskUserPort();
  const delegationPort = chatIsInteractive(deps.io, deps.global)
    ? createDelegationPort()
    : undefined;
  const driverChat = start.loaded.config.chat;
  const build = (workOwner?: SessionWorkOwner) =>
    deps.buildResumedSession({
      ...(deps.preferenceDirectory === undefined
        ? {}
        : { retainedPreferenceDirectory: deps.preferenceDirectory }),
      ...(target === undefined || target.refreshTools !== undefined ? {} : { reseated: true }),
      ...(target?.recoverTools ? { pauseAttachments: true } : {}),
      ...(target?.refreshTools !== undefined
        ? { deferMissingKey: chatIsInteractive(deps.io, deps.global) }
        : {}),
      requestContext: 'chat',
      ...(deps.networkProfiles ? { networkProfiles: deps.networkProfiles } : {}),
      notesConfig: start.loaded.config.notes,
      undoConfig: chatIsInteractive(deps.io, deps.global) ? start.loaded.config.undo : undefined,
      deferInstructionsUntilPaint: true,
      instructions: instructionsOptionFor(
        start.loaded.config.instructions,
        deps.instructionFlags,
        chatIsInteractive(deps.io, deps.global) ? askPort.instructions : undefined,
        start.loaded.config.skills,
      ),
      ...(contextState === undefined ? {} : { requestContextState: contextState }),
      ...(retainedUndo === undefined ? {} : { retainedUndo }),
      ...(retainedProjectConfinement === undefined ? {} : { retainedProjectConfinement }),
      onRequestContextFault: (notice) => emitLiveNotice(deps.io, notice),
      ...(deps.global.json
        ? {}
        : { onRequestContextSent: (notice, summary) => emitLiveNotice(deps.io, notice, summary) }),
      startingMode: start.startingMode,
      ...askUserOption(askPort, chatIsInteractive(deps.io, deps.global)),
      ...(delegationPort === undefined ? {} : { delegation: delegationPort.delegates }),
      operatorHomeDir: deps.homeDir,
      operatorConfigPath: deps.configPath === undefined ? undefined : start.loaded.globalConfigPath,
      ...(workOwner === undefined ? {} : { workOwner }),
      chat: {
        ...deps.chat,
        ...chatDriverPreferenceFields(start.loaded.config.chat, deps.chat),
        defaultMode: start.loaded.config.chat.defaultMode,
        defaultModeSource: start.loaded.config.chat.defaultModeSource,
        promptCache: start.loaded.config.chat.promptCache,
        reviewer: start.loaded.config.chat.reviewer,
      },
      ...(deps.fsPolicy === undefined ? {} : { fsPolicy: deps.fsPolicy }),
      ...(deps.nativeProcesses === undefined ? {} : { nativeProcesses: deps.nativeProcesses }),
      ...(deps.managedMacos === undefined ? {} : { managedMacos: deps.managedMacos }),
      ...(workOwner === undefined
        ? deps.consentGate === undefined
          ? {}
          : { consentGate: deps.consentGate }
        : { consentGate: createOwnedSessionConsentGate(deps, workOwner) }),
      ...(deps.maxTokensEstimate === undefined
        ? {}
        : { maxTokensEstimate: deps.maxTokensEstimate }),
      record,
      recoveredRouteExposure: loaded.recoveredRouteExposure,
      messages: loaded.messages,
      now: deps.now,
      providers:
        target?.connectionCurrent === undefined
          ? deps.providers
          : retainConnection(deps.providers, target.provider, target.connectionCurrent),
      mcpSecretResolver: deps.mcpSecretResolver,
      mcpRegistrations: start.loaded.config.mcpServers,
      ...(resolvePrice.size === 0 ? {} : { resolvePrice }),
      onBudgetWarning: deps.onBudgetWarning,
      ...(deps.onCompactionStart === undefined
        ? {}
        : { onCompactionStart: deps.onCompactionStart }),
      onEffortWithheld: deps.onEffortWithheld,
      noticeSurface: chatNoticeSurface(deps.io, deps.global),
      onEffectAttention: deps.onEffectAttention,
      onListenerError: deps.onListenerError,
      onUnpriced: deps.onUnpriced,
    });
  const resumed = host === undefined ? await build() : await host.build(build);
  if (!start.current()) await discardStaleBuild(resumed);
  let seeded: { store: ChatStoreController; persister: SessionPersister };
  try {
    checkConnection();
    if (target?.refreshTools !== undefined && target.reasoningEffort !== undefined)
      resumed.session.setReasoningEffort(target.reasoningEffort);
    const recoveryReason = () => {
      if (target === undefined) return 'session recovery';
      if (target.refreshTools === undefined) return 'model switch';
      return 'tool refresh';
    };
    seeded = seedResumedWiring(
      resumed,
      deps.opened,
      deps.global.color,
      deps.now,
      deps.uuid,
      transcriptBoundFor(chatAltActive(deps, deps.altScreen)),
      carriedTranscript,
      loaded,
      recoveryReason(),
    );
    // Complete adoption inside the guarded swap. The driver starts this
    // idempotent persister again only after the replacement is usable.
    seeded.persister.start();
  } catch (err) {
    // Acquire-then-guard: the resumed session's MCP children are already spawned — reclaim them before the failure
    // propagates so a persister-construction throw never orphans a stdio child (best-effort; never mask the primary).
    if (host !== undefined) host.work.failure(err);
    else {
      await resumed.closeMcp?.().catch(() => undefined);
      await resumed.closeOutputStore?.().catch(() => warnTeardown(deps.io, 'output store'));
    }
    throw err;
  }
  askPort.bind(seeded.store);
  // A reseat re-drive runs INSIDE the hoisted alt buffer — route the MCP-skipped diagnostic to the reseated session's
  // transcript rather than a raw `io.writeErr` the alt buffer would discard (Step-4b-3 Sonnet review).
  for (const line of mcpSkippedLines(resumed.mcpSkipped)) seeded.store.notice(line);
  const doctorProbes = assembleDoctorProbes({
    display: deps.global.display,
    noticeSurface: chatNoticeSurface(deps.io, deps.global),
    readConfig: () => {
      deps.startingModes.read(resumed.context.workingDir);
    },
    instructions: {
      cwd: resumed.context.workingDir,
      home: deps.homeDir,
      config: () => start.loaded.config.instructions,
      session: resumed.instructions,
    },
    operatorHomeDir: deps.homeDir,
    ...(resumed.workOwner === undefined ? {} : { workOwner: resumed.workOwner }),
    cwd: deps.global.cwd,
    ...(deps.configPath === undefined ? {} : { configPath: deps.configPath }),
    resolver: deps.providers,
    agentMcpServers: resumed.agent.mcp_servers ?? [],
    wiredTools: () => resumed.wiredTools,
    mcpSkipped: resumed.mcpSkipped,
    mcpAttachmentObservations: resumed.mcpAttachmentObservations,
    confinement: resumed.confinement,
    modelDeployment: resumed.context.modelDeployment,
    boundToolSupport: resumed.boundToolSupport,
    connectionNeedsReapply: resumed.connectionNotice !== undefined,
    reviewer: () => reviewerFactsOf(resumed, seeded.store.reviewerState),
  });
  // The notice that opens the reseated session names the old model; it is built here, where `loaded.session.agentSnapshot` is narrowed.
  const sendGuard =
    resumed.connectionNotice !== undefined
      ? () => resumed.connectionNotice
      : resumed.missingKeyProvider === undefined
        ? undefined
        : missingKeyGuard(deps.providers, resumed.missingKeyProvider);
  const previousAgent = loaded.session.agentSnapshot;
  const modelSwitchIntro = (): string => {
    const snapshot = seeded.store.getSnapshot();
    const notice =
      target === undefined
        ? 'Model switch failed. Your saved conversation is open again.'
        : target.refreshTools !== undefined
          ? target.recoverTools
            ? 'Tool refresh failed. Conversation reopened with attachments paused. Check /mcp.'
            : TOOL_REFRESH_NOTICE
          : withGlyphForm(deps.global.display?.snapshot().plainGlyphs ?? !deps.global.color, () =>
              modelSwitchNotice(
                previousAgent.model,
                resumed.agent.model,
                target.reapplyConnection,
                snapshot,
                {
                  from: {
                    provider: previousAgent.provider,
                    route: loaded.session.context.modelDeployment?.route,
                  },
                  to: {
                    provider: resumed.agent.provider,
                    route: resumed.context.modelDeployment?.route,
                  },
                },
              ),
            );
    return snapshot.state.viewBoundary === undefined
      ? notice
      : `${notice} ${snapshot.state.viewBoundary}`;
  };
  return {
    startingModes: deps.startingModes,
    authoringServices: { providers: deps.providers, mcpSecretResolver: deps.mcpSecretResolver },
    built: resumed,
    opened: deps.opened,
    store: seeded.store,
    persister: seeded.persister,
    doctorProbes,
    ...(delegationPort === undefined
      ? {}
      : (() => {
          const delegatedProjectConfigDir = findProjectConfigDir(
            resumed.context.workingDir,
            deps.homeDir,
          );
          return {
            delegation: {
              port: delegationPort,
              buildSession: createDelegationSessionFactory({
                parentUsage: resumed.delegatedUsage,
                buildSession: deps.buildSession,
                cwd: resumed.context.workingDir,
                projectConfigDir: delegatedProjectConfigDir,
                homeDir: deps.homeDir,
                providers: deps.providers,
                chat: { ...deps.chat, ...chatDriverPreferenceFields(driverChat, deps.chat) },
                now: deps.now,
                uuid: deps.uuid,
                ...(deps.fsPolicy === undefined ? {} : { fsPolicy: deps.fsPolicy }),
                ...(deps.nativeProcesses === undefined
                  ? {}
                  : { nativeProcesses: deps.nativeProcesses }),
                ...(resumed.workOwner === undefined ? {} : { workOwner: resumed.workOwner }),
              }),
              projectConfigDir: delegatedProjectConfigDir,
              homeDir: deps.homeDir,
              providers: deps.providers,
              ...delegationLimits(driverChat),
            },
          };
        })()),
    // A resumed session already landed at idle inside AgentSession.resume; start() would throw + re-emitting
    // session:started would double a lifecycle event. Wait for the reseated driver's live notice sink.
    driverLimits: delegationLimits(driverChat, start.loaded),
    startSession: () => {
      if (
        !chatIsInteractive(deps.io, deps.global) ||
        (resumed.notes === undefined && resumed.instructions?.option.mode === 'off')
      )
        void resumed.announceContextLoaded?.();
    },
    ...(sendGuard ? { sendGuard } : {}),
    onActivated: (isActive, flushNotice) => {
      const blocked = sendGuard?.();
      if (blocked) seeded.store.notice(blocked);
      return reconcileResumedSessionEffects({
        io: deps.io,
        ...(resumed.workOwner === undefined ? {} : { owner: resumed.workOwner }),
        db: deps.opened.db,
        sessionId: resumed.sessionId,
        sanitize: sanitizeInline,
        isActive,
        ...(flushNotice === undefined ? {} : { flushNotice }),
        deliverNotice: (text) => {
          if (chatIsInteractive(deps.io, deps.global)) return seeded.store.notice(text);
          else return deps.io.writeErrAcknowledged(`${text}\n`);
        },
      });
    },
    intro: modelSwitchIntro,
    // The picker's `boundModel` is now the SWITCHED model — a further reseat marks it as the ✓ "you are here".
    modelCatalog: buildChatModelsPort(
      deps.opened,
      deps.providers,
      resumed.agent.model,
      deps.homeDir,
      deps.now,
      deps.uuid,
      driverChat,
      resumed.workOwner,
    ),
    ...(deps.altScreen === undefined ? {} : { altScreen: deps.altScreen }),
    ...(deps.chat.maxMessages === undefined ? {} : { chatMaxMessages: deps.chat.maxMessages }),
  };
}

/**
 * Build the `/models` reseat rebuild closure (ADR-0059) — SHARED by `chat` and `chat-resume` so the reseat CONTRACT
 * lives in ONE place and cannot drift. Given the command's capability inputs, it returns a
 * `(oldSessionId, target) => Promise<ReplWiring>` that reloads the just-ended session's transcript and resumes it
 * under a new-model agent over the SHARED db.
 */
function createReseatRebuild(params: {
  readonly preferenceDirectory?: () => string;
  readonly instructionFlags: InstructionFlags;
  readonly onEffectAttention: NonNullable<BuildChatSessionOptions['onEffectAttention']>;
  readonly networkProfiles?: BuildChatSessionOptions['networkProfiles'];
  readonly startingModes: StartingModeRuntime;
  readonly homeDir: string;
  readonly ownership?: SessionChatLifetime;
  readonly chat: BuildChatSessionOptions['chat'];
  readonly fsPolicy?: FsPathPolicy;
  readonly nativeProcesses?: NativeProcessController;
  readonly managedMacos?: OwnedMacosAttachment;
  readonly consentGate?: BuildChatSessionOptions['consentGate'];
  readonly maxTokensEstimate?: number;
  readonly now: () => number;
  readonly uuid: () => string;
  readonly providers: ProviderResolver;
  readonly mcpSecretResolver: McpSecretResolver;
  readonly opened: OpenedSessionStore;
  readonly buildResumedSession: typeof buildResumedChatSession;
  /** The FRESH builder a delegated child uses. */
  readonly buildSession: typeof buildChatSession;
  readonly io: CliIo;
  readonly global: GlobalOptions;
  /** `[preferences].alt_screen` (2.6.F, ADR-0068 §e) — forwarded so a `/models` reseat keeps the render mode. */
  readonly altScreen?: boolean | undefined;
}): (
  oldSessionId: string,
  target: ReseatTarget | undefined,
  carriedTranscript: readonly TranscriptEntry[],
  contextState?: ChatRequestContext,
  retainedUndo?: ChatUndo,
  retainedProjectConfinement?: ProjectConfinementObservation,
) => Promise<ReplWiring> {
  const wiringDeps: ReseatWiringDeps = {
    ...(params.preferenceDirectory === undefined
      ? {}
      : { preferenceDirectory: params.preferenceDirectory }),
    instructionFlags: params.instructionFlags,
    startingModes: params.startingModes,
    ...(params.networkProfiles ? { networkProfiles: params.networkProfiles } : {}),
    homeDir: params.homeDir,
    chat: params.chat,
    ...(params.fsPolicy === undefined ? {} : { fsPolicy: params.fsPolicy }),
    ...(params.nativeProcesses === undefined ? {} : { nativeProcesses: params.nativeProcesses }),
    ...(params.managedMacos === undefined ? {} : { managedMacos: params.managedMacos }),
    ...(params.consentGate === undefined ? {} : { consentGate: params.consentGate }),
    ...(params.maxTokensEstimate === undefined
      ? {}
      : { maxTokensEstimate: params.maxTokensEstimate }),
    onListenerError: (note: string) => emitLiveNotice(params.io, note),
    now: params.now,
    uuid: params.uuid,
    providers: params.providers,
    mcpSecretResolver: params.mcpSecretResolver,
    configPath: params.global.configPath,
    io: params.io,
    global: params.global,
    opened: params.opened,
    buildResumedSession: params.buildResumedSession,
    buildSession: params.buildSession ?? buildChatSession,
    altScreen: params.altScreen,
    onBudgetWarning: (warning) => emitLiveNotice(params.io, budgetWarningText(warning)),
    onCompactionStart: compactionStartNotice(params.io),
    onEffortWithheld: onceEffortNotice((note) => emitLiveNotice(params.io, note)),
    onEffectAttention: params.onEffectAttention,
    onUnpriced: (note) => emitLiveNotice(params.io, note),
  };
  return (
    oldSessionId,
    target,
    carriedTranscript,
    contextState,
    retainedUndo,
    retainedProjectConfinement,
  ) =>
    params.ownership === undefined
      ? buildReseatWiring(
          wiringDeps,
          oldSessionId,
          target,
          carriedTranscript,
          contextState,
          retainedUndo,
          retainedProjectConfinement,
        )
      : params.ownership.hosts.construct((host) =>
          buildReseatWiring(
            wiringDeps,
            oldSessionId,
            target,
            carriedTranscript,
            contextState,
            retainedUndo,
            retainedProjectConfinement,
            host,
          ),
        );
}

/** The `!`-shell runner (2.5.D step 5, ADR-0061) — a thin wrapper over the session's `runUserCommand`, wired ONLY on
 *  the interactive driver (a plain / `--json` stream has no `!`-shell surface). Mirrors {@link buildInteractiveMentionReader}. */
function buildInteractiveShellRunner(
  interactive: boolean,
  built: ReplWiring['built'],
): ((command: string, args: readonly string[]) => Promise<UserCommandOutcome>) | undefined {
  if (!interactive) return undefined;
  const workOwner = built.workOwner;
  return (command, args) => {
    if (built.undo?.busy === true)
      return Promise.resolve({ kind: 'failed', message: 'Undo is still applying file changes.' });
    return workOwner === undefined
      ? built.session.runUserCommand(command, args)
      : workOwner.enter(() => built.session.runUserCommand(command, args));
  };
}

/**
 * The `@`-mention completion reader for an INTERACTIVE driver (2.5.D, ADR-0061): a READ-ONLY fs jail at the
 * session's fs-scope tier + workspace, so `@`-completion browses + injects through the identical confidentiality
 * floor + listing-gate. `undefined` on a plain/`--json` driver (a leading `@` is a literal there) or when the fs
 * arm is unavailable. READ-ONLY by construction — the mention path never writes. Pure (no I/O).
 */
function buildInteractiveMentionReader(
  deps: ChatReplDeps,
  built: ReplWiring['built'],
): MentionReader | undefined {
  if (!chatIsInteractive(deps.io, deps.global)) return undefined;
  const fsArm = assembleToolEnv({
    profile: 'chat-read-only',
    ...(built.operatorHomeDir === undefined ? {} : { operatorHomeDir: built.operatorHomeDir }),
    fsScopeTier: built.context.fsScopeTier,
    workspaceDir: built.context.workingDir,
    ...(built.fsPolicy === undefined ? {} : { fsPolicy: built.fsPolicy }),
  }).host.fs;
  return fsArm === undefined ? undefined : createMentionReader(fsArm);
}

/**
 * Attach the captured reseat target to a `'reseat'` outcome (ADR-0059) — done in the ONE place holding the line
 * handler, so every driver stays target-agnostic. A missing target (never expected: `onReseat` always captures one)
 * degrades to a plain end rather than a broken rebuild loop.
 */
function finalizeReseatOutcome(
  outcome: ChatDriveOutcome,
  reseatTarget: () => ReseatTarget | undefined,
): ChatDriveOutcome {
  if (outcome.kind !== 'reseat') return outcome;
  const target = reseatTarget();
  return target === undefined ? { kind: 'exit' } : { kind: 'reseat', target };
}

/**
 * Drive ONE session to its stop (`/exit`, `/cancel`, `/clear`, or EOF) and tear it down — the per-session unit the
 * re-drive {@link runReplLoop} runs once per conversation. Its finally fires the session's sole terminal
 * (`cancelOnce`, idempotent → the row flips to 'ended', still resumable), closes the persister, and tears the MCP
 * connections down — but NOT the shared db (the loop owns it across swaps). Returns the driver's outcome so the loop
 * can decide between ending and re-driving over a fresh session (`/clear`).
 */
async function driveOneSession(wiring: ReplWiring, deps: ChatReplDeps): Promise<ChatDriveOutcome> {
  const { built, store, persister, startSession, intro } = wiring;
  const interactive = deps.interactive ?? chatIsInteractive(deps.io, deps.global);
  const runtime = wiring.startingModes;
  const native =
    interactive && runtime !== undefined
      ? createNativePromptChannel({ history: store.keyHistory })
      : undefined;
  // The flush of the host mounted for the card active now (a host exists only while a card does): see `native-flush-port.ts`.
  const nativeFlush = native === undefined ? undefined : createNativeFlushPort(native.ui);
  let modeSettingsActive = true;
  const assertModeAdmitting = (): void => {
    built.workOwner?.assertAdmitting();
    if (!modeSettingsActive) throw new CliError('invalid_invocation', 'The chat is closing.');
  };
  const privateExits = deps.privateExits ?? new PrivateExitReport();
  const modeDeps: ChatReplDeps = {
    ...deps,
    privateExits,
    inlineTitleNotices: !chatAltActive(deps, wiring.altScreen),
    ...(native === undefined || runtime === undefined
      ? {}
      : {
          // The `/mode` popup's `[s]` (ADR-0148 §3, §6; MVP-11 unit 8): the startup-default writer's own flow on this chat's native prompt, framed
          // as the confirmation popup (`Mode · Confirm · Done`), with the publication's visibly admitted frame; what it came to is returned for
          // the popup to settle (its Done step, one notification, a step back), and a fault after it is the session's work owner's.
          autoRisks: autoRisksMemberOf(
            runtime,
            () => built.context.workingDir,
            () =>
              flowText(
                displayPath(
                  runtime.configPath,
                  displayRoots(built.context.workingDir, built.operatorHomeDir),
                ),
              ),
          ),
          saveStartupDefault: async (mode: ChatMode, inChat: ChatMode, acceptRisks?: true) => {
            // Loaded when first asked for, as the popups are (`lazy-load.test.ts`): the confirmation is the popup code's.
            const { saveChatStartupDefault } = await import('../popups/mode-startup.js');
            return saveChatStartupDefault(
              {
                runtime,
                cwd: built.context.workingDir,
                interactive,
                flow: native.flow,
                ...(acceptRisks === true ? { acceptRisks } : {}),
                target: flowText(
                  displayPath(
                    runtime.configPath,
                    displayRoots(built.context.workingDir, built.operatorHomeDir),
                  ),
                ),
                failure: (cause) => built.workOwner?.failure(cause),
                assertAdmitting: assertModeAdmitting,
                publish: (prepared, assertAdmitting) =>
                  publishModePreference({
                    prepared,
                    flow: native.flow,
                    ui: native.ui,
                    flushVisible: () => nativeFlush?.current(),
                    assertAdmitting,
                  }),
              },
              mode,
              inChat,
            );
          },
          notesFlow: native.flow,
          ...(wiring.authoringServices === undefined ||
          (deps.invocation ?? built.workOwner?.invocation) === undefined ||
          built.workOwner === undefined
            ? {}
            : {
                launchAuthored: async (draft: SavedDraft) => {
                  const services = wiring.authoringServices;
                  const owner = built.workOwner;
                  const invocation = deps.invocation ?? owner?.invocation;
                  if (services === undefined || owner === undefined || invocation === undefined)
                    throw new CliError('invalid_invocation', 'Workflow launch is unavailable.');
                  return launchStandaloneDraft(draft, {
                    ...services,
                    invocation,
                    db: wiring.opened.db,
                    io: deps.io,
                    global: deps.global,
                    home: built.operatorHomeDir ?? homedir(),
                    flow: native.flow,
                    assertAdmitting: assertModeAdmitting,
                    cleanupUncertain: owner.cleanupUncertain,
                    notice: (text) => store.notice(text),
                  });
                },
                launchWorkflow: async (request: WorkflowRunRequest) => {
                  const services = wiring.authoringServices;
                  const owner = built.workOwner;
                  const invocation = deps.invocation ?? owner?.invocation;
                  if (services === undefined || owner === undefined || invocation === undefined)
                    throw new CliError('invalid_invocation', 'Workflow launch is unavailable.');
                  return launchStandaloneWorkflow(
                    { slug: request.workflow, ...request.review },
                    {
                      ...services,
                      invocation,
                      db: wiring.opened.db,
                      io: deps.io,
                      global: deps.global,
                      home: built.operatorHomeDir ?? homedir(),
                      flow: native.flow,
                      assertAdmitting: assertModeAdmitting,
                      cleanupUncertain: owner.cleanupUncertain,
                      notice: (text) => store.notice(text),
                    },
                  );
                },
              }),
          readStartupDefault: () => readStartupDefault(runtime, built.context.workingDir),
        }),
  };
  const {
    processLine,
    sendLiteral,
    cancelOnce,
    closeDelegations,
    releaseActivityHistory,
    shouldStop,
    stopReason,
    onReseat,
    reseatTarget,
    onAbort,
    onModeChange,
    onSetEffort,
    boundAgent,
    reports,
    settings,
    setAnnouncer,
    delegationHost,
  } = createChatLineHandler(
    // The `/models` popup's "New chats" (ADR-0148 §3, §6): the default's writer, on this chat's native card as the startup default's is.
    withDefaultModelWriter(
      wiring,
      built.context.workingDir,
      native,
      (signal) =>
        nativeFlush === undefined
          ? Promise.reject(new NativeHostUnavailableError())
          : nativeFlush.mounted(signal),
      assertModeAdmitting,
    ),
    modeDeps,
  );
  // TTY-interactive (a TTY and not `--json`) ⇒ the ink driver, the ONLY one that renders the view store and the
  // popups. A live reseat is interactive-only (like `/clear`): wiring `onReseat` only there means
  // `stopReason()` can never yield `'reseat'` under `--json`/plain — one machine stream stays one session (ADR-0049).

  // The `@`-mention completion reader (2.5.D, ADR-0061): a READ-ONLY fs jail at the SAME fs-scope tier + workspace
  // as the session's tools (a `.ssh`/`.env` entry is never listed nor read). TTY-only; see the helper.
  const mentionReader = interactive ? buildInteractiveMentionReader(deps, built) : undefined;

  // The `!`-shell runner (2.5.D step 5, ADR-0061) — a thin wrapper over the session's `runUserCommand`. TTY-only.
  const runShellCommand = buildInteractiveShellRunner(interactive, built);
  // Captured once: `deps.hatchPorts` is the per-REPL port bundle that also owns `writeControl`.
  const hatchPortsForClipboard = deps.hatchPorts;
  const activate = async (isActive: () => boolean, flushNotice?: NoticeFlush): Promise<void> => {
    liveCompactionNotice = interactive
      ? async (text, isCancelled) => {
          if (isCancelled()) return;
          if (!isActive() || flushNotice === undefined)
            throw new Error('The chat renderer is not ready.');
          await flushNotice(() => {
            if (isCancelled()) return;
            if (!isActive()) throw new Error('The chat renderer is not ready.');
            store.notice(text);
          });
          if (!isCancelled() && !isActive()) throw new Error('The chat renderer is not ready.');
        }
      : undefined;
    await wiring.onActivated?.(isActive, flushNotice);
    if (!interactive && isActive()) await built.announceContextLoaded?.();
    if (
      interactive &&
      (built.notes !== undefined ||
        (built.instructions !== undefined && built.instructions.option.mode !== 'off')) &&
      flushNotice !== undefined &&
      isActive()
    ) {
      await flushNotice();
      if (isActive()) void built.announceContextLoaded?.();
    }
    if (
      interactive &&
      runtime !== undefined &&
      built.startingMode !== undefined &&
      flushNotice !== undefined
    )
      await activateStartingModeHint({
        runtime,
        cwd: built.context.workingDir,
        selection: built.startingMode,
        currentMode: () => store.getSnapshot().mode,
        notice: (text) => store.notice(text),
        flushNotice,
        isActive,
        assertAdmitting: () => {
          built.workOwner?.assertAdmitting();
          if (!isActive()) throw new CliError('invalid_invocation', 'The chat is closing.');
        },
      });
  };

  // persister.start() subscribes for the turn events + adopts/inserts the session row; it does NOT consume
  // session:started, so it is safe before the driver. The session-open action (fresh start() / resume no-op)
  // is deferred to startSession() INSIDE the driver, after the driver has subscribed the view store.
  try {
    persister.start();
    // Point the live-notice sink at THIS session's view store for its lifetime (2.6.F Step 4b-3 Sonnet review), but
    // ONLY on the interactive (ink) driver — it alone renders the store, so a mid-session `onBudgetWarning` shows in
    // the transcript (surviving the alt buffer) instead of a raw io.writeErr the alt buffer would discard. On the
    // plain / `--json` drivers the sink stays `undefined` so the warning keeps reaching stderr. Cleared in the finally.
    liveSessionNotice = liveNoticeSinkFor(interactive, store);
    if (deps.printPrompt !== undefined) {
      const prompt = deps.printPrompt;
      if (deps.printNotice !== undefined) deps.io.writeErr(`${deps.printNotice}\n`);
      const printExitCode = await drivePrint({
        handle: built.handle,
        start: startSession,
        activate: () => activate(() => built.workOwner?.signal.aborted !== true),
        send: () => sendLiteral(prompt),
        finalize: cancelOnce,
        io: deps.io,
        global: deps.global,
        ...(built.workOwner === undefined ? {} : { owner: built.workOwner }),
        ...(deps.chatLifetime === undefined
          ? {}
          : { subscribeInterrupt: deps.chatLifetime.subscribeInterrupt }),
      });
      return { kind: 'exit', printExitCode };
    }
    const outcome = await (deps.drive ?? drivePlain)({
      ...(native === undefined
        ? {}
        : {
            modePrompt: {
              ui: native.ui,
              ready: (flush: NoticeFlush) => {
                nativeFlush?.ready(flush);
              },
            },
          }),
      ...(deps.chatLifetime === undefined
        ? {}
        : { subscribeInterrupt: deps.chatLifetime.subscribeInterrupt }),
      ...(built.workOwner === undefined ? {} : { workOwner: built.workOwner }),
      ...(deps.finishJobControl === undefined ? {} : { finishJobControl: deps.finishJobControl }),
      ...(deps.adoptTerminalMount === undefined
        ? {}
        : { adoptTerminalMount: deps.adoptTerminalMount }),
      startSession,
      onActivated: (isActive, flushNotice) =>
        built.workOwner === undefined
          ? activate(isActive, flushNotice)
          : built.workOwner.enter(() => activate(isActive, flushNotice)),
      processLine,
      shouldStop,
      stopReason,
      handle: built.handle,
      store,
      io: deps.io,
      global: deps.global,
      // The full-screen render-mode opt-in (2.6.F, ADR-0068 §e) — only `driveInk` consumes it (resolving flag →
      // this → phase default); plain / `--json` ignore it. Forwarded from the per-session config wiring.
      ...(wiring.altScreen === undefined ? {} : { altScreen: wiring.altScreen }),
      // A headless driver flushes the terminal (session:cancelled) before unsubscribing; the finally's cancelOnce
      // below is then a no-op (idempotent). Other drivers ignore it — the finally fires it.
      finalize: cancelOnce,
      // The ink driver's second-SIGINT hard `process.exit` bypasses the finally below — give it a best-effort MCP
      // teardown to run first so a forced quit never orphans a spawned stdio child (no-op when no servers).
      ...(built.closeMcp === undefined ? {} : { onForceExit: built.closeMcp }),
      ...(wiring.introIsClear ? { introIsClear: true as const } : {}),
      ...(intro === undefined ? {} : { intro: typeof intro === 'function' ? intro() : intro }),
      onAbort,
      onModeChange,
      onSetEffort,
      // The reseat trigger, interactive-only: the `/models` popup's `This chat` reaches it through the host's switch
      // (`bindModelSwitch`), which then ends this driver for the rebuild. A plain/`--json` driver gets none.
      ...(interactive ? { onReseat } : {}),
      // The same view `reports.agent` reads, for a driver (and its tests) that reads it directly: an interactive chat only.
      ...(interactive ? { boundAgent } : {}),
      // The delegated workers the agents dock draws (Phase 2.6.N): interactive only, like every other view of the
      // live host. A plain or --json driver has no host because delegation is not wired there.
      ...(delegationHost === undefined ? {} : { delegationHost }),
      // The report popups (`/agent`, `/cost`, `/workflows`, `/help`; ADR-0148 §10) open only in an interactive chat; a plain, `--json` or one-shot
      // driver has no port and each command prints the text it printed before.
      ...(interactive && reports !== undefined
        ? {
            reports: {
              ...reports,
              surface: 'standalone-chat' as const,
              ...(built.workOwner === undefined ? {} : { workOwner: built.workOwner }),
              // `[c] copy` rides the same clipboard closure as `/copy` and the doctor's `[c]`.
              ...(hatchPortsForClipboard === undefined
                ? {}
                : { clipboard: hatchPortsForClipboard.clipboard }),
              plainGlyphs: deps.global.display?.snapshot().plainGlyphs ?? !deps.global.color,
            },
          }
        : {}),
      // The settings popups (`/mode`, `/effort`, `/models`, `/permissions`; ADR-0148 §3, §6) open only in an interactive chat, whose driver
      // binds the session's announcements to its own channel; a plain, `--json` or one-shot driver has neither, and each command prints the
      // text it printed before.
      ...(interactive && settings !== undefined
        ? {
            settings: {
              ...settings,
              surface: 'standalone-chat' as const,
              ...(built.workOwner === undefined ? {} : { workOwner: built.workOwner }),
            },
            setAnnouncer,
          }
        : {}),
      // The `/doctor` popup opens only in an interactive chat (ADR-0148 §8); a plain or `--json` driver prints the text report as before.
      ...(interactive
        ? {
            doctor: {
              scope: deps.doctorScope ?? wiring,
              diagnostics: {
                db: wiring.opened.db,
                requiresVerifiedPrice: () =>
                  requiresVerifiedChatPricing(
                    loadResolvedConfig({
                      cwd: deps.global.cwd,
                      configPath: deps.global.configPath,
                      ...(built.operatorHomeDir === undefined
                        ? {}
                        : { home: built.operatorHomeDir }),
                    }).config.chat,
                  ),
              },
              surface: 'standalone-chat' as const,
              resultKey: built.sessionId,
              probes: wiring.doctorProbes,
              ...(built.workOwner === undefined ? {} : { workOwner: built.workOwner }),
              ...(hatchPortsForClipboard === undefined
                ? {}
                : { clipboard: hatchPortsForClipboard.clipboard }),
              plainGlyphs: deps.global.display?.snapshot().plainGlyphs ?? !deps.global.color,
            },
          }
        : {}),
      ...(mentionReader === undefined ? {} : { mentionReader }),
      ...(runShellCommand === undefined ? {} : { runShellCommand }),
      // The ADR-0068 §e suspend port (Step 5d) — only an INK driver can attach to it (`suspendTerminal` lives inside
      // the React tree). Handed to every driver; a plain / `--json` one simply never attaches, and the hatches then
      // report "needs an interactive terminal" rather than failing.
      ...(deps.hatchPorts?.suspendPort === undefined
        ? {}
        : { suspendPort: deps.hatchPorts.suspendPort }),
      ...(deps.onSuspend === undefined ? {} : { onSuspend: deps.onSuspend }),
      // The clipboard rides the SAME control-write sink as the alt-buffer toggles (Step 6). OSC 52 prints nothing and
      // moves no cursor, so writing it mid-frame cannot corrupt ink's line accounting.
      // ABSENT when `[preferences].copy_on_select = false` (or `--no-mouse`, which resolves it false): the selection
      // still highlights, and `/copy` still copies the transcript this view holds.
      ...(hatchPortsForClipboard === undefined
        ? {}
        : {
            reviewClipboard: hatchPortsForClipboard.clipboard,
            writeApprovalControl: (sequence: string) =>
              hatchPortsForClipboard.terminal().altActive
                ? hatchPortsForClipboard.writeControl(sequence)
                : undefined,
          }),
      ...(hatchPortsForClipboard === undefined || deps.copyOnSelect !== true
        ? {}
        : {
            clipboard: hatchPortsForClipboard.clipboard,
          }),
    });
    // A `/models` reseat attaches the captured target here (the one place holding the line handler); see the helper.
    const next = finalizeReseatOutcome(outcome, reseatTarget);
    if (next.kind === 'reseat' && next.target !== undefined) {
      wiring.opened.reseatWriter?.(built.sessionId);
      built.undo?.holdForReseat();
    }
    const queue = store.getSnapshot().queue;
    return next.kind !== 'exit' && queue.items.length > 0
      ? { ...next, carriedQueue: pauseQueue(queue) }
      : next;
  } catch (cause) {
    built.workOwner?.failure(cause);
    throw cause;
  } finally {
    modeSettingsActive = false;
    nativeFlush?.dispose();
    native?.ui.dispose();
    liveCompactionNotice = undefined;
    liveSessionNotice = undefined; // the session is ending — never route a notice to a torn-down store
    await closeDelegations(); // every child is stopped and its recorded result retained (the parent is ending)
    if (privateExits.abandoned) deps.retainStore?.();
    if (!deps.privateExits)
      for (const fact of privateExits.facts()) {
        try {
          deps.io.writeErr(fact.line + '\n');
        } catch (cause) {
          built.workOwner?.failure(cause);
        }
      }
    cancelOnce(); // emit the terminal even on /exit, /clear, or EOF (idempotent); flips the row to 'ended'
    closeQuietly(deps.io, 'tool previews', store.sealToolPreviews);
    // Attempt EVERY teardown step (a reject in one must not skip the next) and never let a cleanup fault mask the
    // outcome — each is best-effort, surfacing a warning rather than throwing. MCP tears down LAST, AFTER the
    // session terminal, so no tool call can race the close (idempotent; present only with `mcp_servers`).
    if (built.hostOwner !== undefined) {
      try {
        await deps.afterTerminalRelease?.();
      } catch (cause) {
        built.workOwner?.cleanupUncertain(cause);
      }
      await built.hostOwner.work.close().finally(releaseActivityHistory);
    } else
      try {
        await built.whenHostSafeToClose();
      } finally {
        releaseActivityHistory?.();
        // The lifetime join finishes before its durability verdict can reject. A failed final write
        // must still release the now-quiescent persister and MCP clients.
        closeQuietly(deps.io, 'persister', () => persister.close());
        await built.closeMcp?.().catch(() => warnTeardown(deps.io, 'MCP'));
        await built.closeOutputStore?.().catch(() => warnTeardown(deps.io, 'output store'));
      }
  }
}

/**
 * The shared REPL loop driving both `chat` (fresh) and `chat-resume` (2.N). It drives the CURRENT session to its
 * stop ({@link driveOneSession}) and, on a swap outcome (TTY-interactive only), rebuilds over the SAME db and
 * re-drives — a `/clear` (ADR-0062 §7) rebuilds a FRESH session, a `/models` reseat (ADR-0059) rebuilds a NEW-model
 * session carrying the transcript — otherwise it ends. The shared `history.db` handle survives every swap and is
 * closed exactly ONCE in the outer finally; each session's own teardown (terminal + persister + MCP) is owned by
 * `driveOneSession`. `/exit`, `/cancel`, and an input EOF all end the session with **exit code 4**.
 */
/**
 * The rebuild closure for a swap outcome (ADR-0062 §7 `/clear` → a FRESH session; ADR-0059 `reseat` → a NEW-model
 * session carrying the transcript), or `undefined` to END the REPL (an `'exit'`, or a swap whose builder is not
 * wired — both TTY-only, so a non-TTY outcome is always `'exit'`). The reseat target is captured into a const so
 * the closure keeps its narrowed (non-undefined) type — no unsafe non-null assertion.
 */
function resolveSwapRebuild(
  outcome: ChatDriveOutcome,
  oldSessionId: string,
  binding: ClearAgentBinding,
  rebuild: ((binding: ClearAgentBinding) => Promise<ReplWiring>) | undefined,
  reseatRebuild:
    | ((
        oldSessionId: string,
        target: ReseatTarget | undefined,
        carriedTranscript: readonly TranscriptEntry[],
        contextState?: ChatRequestContext,
        retainedUndo?: ChatUndo,
        retainedProjectConfinement?: ProjectConfinementObservation,
      ) => Promise<ReplWiring>)
    | undefined,
  /** The OUTGOING store's rendered transcript (2.6.C / F1). Only a RESEAT carries it: it continues the same
   *  conversation under a new model, so the alt-screen viewport must not go blank. `/clear` deliberately does NOT —
   *  its entire contract is a fresh start, and its `rebuild` path never sees this argument. */
  carriedTranscript: readonly TranscriptEntry[],
  contextState: ChatRequestContext | undefined,
  retainedUndo: ChatUndo | undefined,
  retainedProjectConfinement: ProjectConfinementObservation | undefined,
): (() => Promise<ReplWiring>) | undefined {
  if (outcome.kind === 'clear' && rebuild !== undefined) return () => rebuild(binding);
  if (outcome.kind === 'reseat' && reseatRebuild !== undefined && outcome.target !== undefined) {
    const target = outcome.target;
    return () =>
      reseatRebuild(
        oldSessionId,
        target,
        carriedTranscript,
        contextState,
        retainedUndo,
        retainedProjectConfinement,
      );
  }
  return undefined;
}

/** What {@link withHoistedAltScreen}'s loop body returns — text to print AFTER the single alt-exit, on the primary
 *  buffer: the final `/exit` summary and/or a rebuild-failure error (both would be discarded if written in the alt
 *  buffer — Step-4b-3 Opus review). At most one is set per run. */
export interface HoistedLoopResult {
  readonly summaryText?: string | undefined;
  readonly errorText?: string | undefined;
}

/**
 * The alt-buffer HOIST (2.6.F Step 4b-3, ADR-0068 §c): enter DECSET-1049 ONCE, run the per-session loop, exit ONCE.
 * `driveInk` mounts + unmounts ink per session, so with ink owning the toggle a `/clear` / reseat re-drive would flip
 * the terminal primary↔alt each swap (the flicker). With ink's render option `alternateScreen:false` ink toggles
 * nothing (still full-screen-renders via log-update) and this wrapper owns the buffer — entering once, and restoring
 * on EVERY termination path, since ink's own 1049-exit is now inert:
 * - the `finally` covers the cooperative ends (`/exit`, EOF, a rebuild fault, a throw in the loop);
 * - `onProcessExit` (a `process.on('exit')` net) covers the second-SIGINT force `process.exit` (chat-ink.tsx) that
 *   BYPASSES the finally, plus an uncaught throw;
 * - the SIGTERM/SIGHUP handler owns those signals (unhandled they kill WITHOUT an `'exit'`) and restores the FULL
 *   terminal state itself (buffer + cursor via `restore`, bracketed paste, raw mode), since registering it suppresses
 *   ink's now-inert signal-exit.
 * `restore()` is idempotent (the controller latch), so every net is safe. The summary is printed AFTER `restore()` so
 * it lands on the primary buffer, not the torn-down alt buffer. Extracted + exported so the exit-path safety is
 * unit-testable with a fake `runLoop` + injected `write`/`lifecycle`, no TTY.
 */
export async function withHoistedAltScreen(
  opts: {
    readonly active: boolean;
    /** Enable mouse reporting with the buffer (Step 5e). Absent ⇒ `true` (the Step-5b behaviour). */
    readonly mouse?: boolean;
    readonly write: (sequence: string) => void;
    readonly lifecycle: ReplLifecycle;
    readonly writeOut: (text: string) => void | Promise<void>;
    readonly writeErr: (text: string) => void | Promise<void>;
    /**
     * Permanently disarm a reversible terminal handoff before this wrapper restores its final terminal state. The
     * job-control coordinator intentionally leaves a pending SIGCONT waiter unresolved on an external termination:
     * allowing it to reclaim afterward could re-enter 1049 / re-enable mouse reporting behind this final restore.
     */
    readonly beforeTerminalRestore?: () => void;
    /** The ONE suspend port for the loop. `current() === undefined` means NO ink tree is mounted — the only window in
     *  which SIGINT is unowned. Absent ⇒ no SIGINT net (a caller with no ink, e.g. a unit test). */
    readonly suspendPort?: SuspendPort;
    readonly externallyOwnedSignals?: boolean;
    readonly terminating?: () => boolean;
    readonly emergencyWarning?: (text: string) => void;
    readonly privateExits?: PrivateExitReport;
    readonly terminalOwner?: SessionChatTerminal;
  },
  runLoop: (alt: AltScreenController) => Promise<HoistedLoopResult>,
): Promise<void> {
  const noop = (): void => undefined;
  const alt =
    opts.terminalOwner?.alt ??
    createAltScreenController({
      write: opts.write,
      active: opts.active,
      ...(opts.mouse === undefined ? {} : { mouse: opts.mouse }),
    });
  // The removers are `let`, and `alt.enter()` runs INSIDE the try: `enter()`'s write can throw on a dead TTY, and the
  // `finally` must still run with valid bindings (a `const` declared after a throwing `enter` would be in the temporal
  // dead zone). `restore()` is a no-op when nothing was entered, and each remover defaults to `noop`.
  let removeExitNet = noop;
  let removeSignalNet = noop;
  let removeInterruptNet = noop;
  const suspendPortForSigint = opts.suspendPort;
  let result: HoistedLoopResult = {};
  try {
    if (opts.terminalOwner === undefined) alt.enter();
    else opts.terminalOwner.enter(opts.lifecycle.onProcessExit);
    removeExitNet =
      opts.terminalOwner === undefined && opts.active
        ? opts.lifecycle.onProcessExit(() => {
            opts.beforeTerminalRestore?.();
            alt.restore();
          })
        : noop;
    // SIGINT belongs to ink: while a tree is mounted, `driveInk`'s `onSigintGated` runs the cooperative `/cancel`, and
    // during a `/scrollback` or `/edit` hatch it deliberately DROPS the signal so the suspension can reclaim. But a
    // `/clear` or `/models` rebuild unmounts ink and mounts a fresh tree, and in that window NOTHING listens for
    // SIGINT — Node's default action then kills the process WITHOUT firing `'exit'`, so the `onProcessExit` net never
    // runs and the alt buffer, mouse reporting and the hidden cursor are stranded on the user's shell. This net covers
    // exactly that window, and defers to ink whenever a tree is attached.
    removeInterruptNet =
      opts.externallyOwnedSignals !== true && opts.active && suspendPortForSigint !== undefined
        ? opts.lifecycle.onInterrupt(() => {
            if (suspendPortForSigint.current() !== undefined) return; // ink owns it (mounted, or suspended)
            opts.beforeTerminalRestore?.();
            alt.restore();
            opts.write(DISABLE_BRACKETED_PASTE);
            try {
              opts.lifecycle.setRawMode(false);
            } catch {
              // best-effort — a non-TTY / already-cooked stdin must not mask the exit
            }
            opts.lifecycle.exit(130); // conventional 128 + SIGINT(2)
          })
        : noop;
    removeSignalNet =
      opts.externallyOwnedSignals !== true && opts.active
        ? opts.lifecycle.onTerminationSignal((signo) => {
            opts.beforeTerminalRestore?.();
            alt.restore();
            opts.write(DISABLE_BRACKETED_PASTE);
            try {
              opts.lifecycle.setRawMode(false);
            } catch {
              // best-effort — a non-TTY / already-cooked stdin must not mask the exit
            }
            opts.lifecycle.exit(128 + signo); // conventional 143 (SIGTERM) / 130+ (SIGHUP/SIGQUIT)
          })
        : noop;
    result = await runLoop(alt);
  } finally {
    // Exit the alt buffer FIRST (restores the primary buffer + scrollback), THEN emit the summary / error, so BOTH
    // land on the primary buffer (ADR-0068 §c) — a message written while still in the alt buffer is discarded by the
    // DECRST-1049 restore (the Step-4b-3 Opus-review regression: the rebuild-failure `chat-resume <id>` hint vanished
    // once alt became the default). `restore()` is idempotent — the `onProcessExit` net may also have fired. Remove
    // the nets so they cannot outlive the loop.
    if (opts.terminalOwner !== undefined) await opts.terminalOwner.close();
    else {
      opts.beforeTerminalRestore?.();
      alt.restore();
    }
    removeExitNet();
    removeSignalNet();
    removeInterruptNet();
    await publishExitReport(opts, result);
  }
}

async function publishExitReport(
  opts: Parameters<typeof withHoistedAltScreen>[0],
  result: HoistedLoopResult,
) {
  for (const fact of opts.privateExits?.facts() ?? []) {
    const line = fact.line + '\n';
    if (!opts.terminating?.()) await opts.writeErr(line);
    else {
      // Termination seals publication. The exit code already carries the
      // failure, so a final advisory must neither block nor mask it.
      try {
        opts.emergencyWarning?.(line);
      } catch {
        /* The terminal is gone. */
      }
    }
  }
  if (result.summaryText !== undefined && !opts.terminating?.())
    await opts.writeOut(`${result.summaryText}\n`);
  if (result.errorText !== undefined && !opts.terminating?.())
    await opts.writeErr(result.errorText);
}

/**
 * The ONE alt-screen decision for `relavium chat`. `runReplLoop` needs it for the hoist; `chatCommand` needs it BEFORE
 * the loop, to give the view store its transcript bound. Two independent copies of this expression is exactly the
 * drift ADR-0068 §c warns about, so there is one.
 */
export function chatAltActive(
  deps: Pick<ChatReplDeps, 'io' | 'global'>,
  configAltScreen: boolean | undefined,
): boolean {
  return (
    chatIsInteractive(deps.io, deps.global) &&
    (deps.global.display?.snapshot().mode ??
      resolveRenderMode({
        outputMode: detectOutputMode({
          stdoutIsTty: deps.io.stdoutIsTty,
          json: deps.global.json,
          ci: isCiEnv(deps.io.env),
        }),
        noAltScreenFlag: deps.global.noAltScreen === true,
        configAltScreen,
      })) === 'alt'
  );
}

export async function runReplLoop(
  wiring: ReplWiring,
  deps: ChatReplDeps,
  rebuild?: (binding: ClearAgentBinding) => Promise<ReplWiring>,
  reseatRebuild?: (
    oldSessionId: string,
    target: ReseatTarget | undefined,
    carriedTranscript: readonly TranscriptEntry[],
    contextState?: ChatRequestContext,
    retainedUndo?: ChatUndo,
    retainedProjectConfinement?: ProjectConfinementObservation,
  ) => Promise<ReplWiring>,
): Promise<ExitCode> {
  // The SHARED db handle — the same across every swap (a fresh / reseated session reuses it), closed ONCE below.
  const opened = wiring.opened;
  let lastSavedSessionId: string | undefined;
  const savedHint = () => {
    const visible = visibleResumeTarget(
      lastSavedSessionId,
      (id) => opened.store.loadSession(id) !== undefined,
    );
    return visible === undefined ? undefined : resumeHint(visible);
  };
  let printExitCode: ExitCode | undefined;
  const interactive = deps.interactive ?? chatIsInteractive(deps.io, deps.global);
  // Resolve alt-mode ONCE from the SAME signals `driveInk` uses, so the hoist and the per-session mount can never
  // disagree about the mode (2.6.F Step 4b-3, ADR-0068 §c).
  const altActive = interactive && chatAltActive(deps, wiring.altScreen);
  // Mouse reporting (2.6.F Step 5e, ADR-0068 §e): only inside the alt screen, and only when not opted out. Resolved
  // from the SAME signals as the render mode, so the two can never disagree.
  const mouseEnabled =
    deps.global.display?.snapshot().mouse ??
    resolveMouseMode({
      renderMode: altActive ? 'alt' : 'inline',
      noMouseFlag: deps.global.noMouse === true,
      configMouse: wiring.mouse,
    });
  let retainStore = false;
  const terminalOwner =
    deps.chatLifetime === undefined || !interactive
      ? undefined
      : new SessionChatTerminal({
          lifetime: deps.chatLifetime,
          io: deps.io,
          active: altActive,
          mouse: mouseEnabled,
        });
  const writeControl =
    terminalOwner?.writeControl ??
    deps.writeControl ??
    ((sequence: string): void => {
      if (deps.chatLifetime === undefined) process.stdout.write(sequence);
      else {
        if (deps.io.nativeStdout === undefined) throw new CliError('cli_internal', '');
        deps.io.nativeStdout.write(sequence);
      }
    });

  // Clipboard feedback needs delivery, while legacy mode-control adapters may be synchronous.
  // Keep one bound clipboard port for both /copy and selection; never erase an owned native ACK.
  const clipboardWriteControl =
    terminalOwner?.writeControl ??
    ((sequence: string): Promise<void> => {
      if (deps.writeControl !== undefined) return Promise.resolve(deps.writeControl(sequence));
      const output = deps.chatLifetime === undefined ? process.stdout : deps.io.nativeStdout;
      if (output === undefined) throw new CliError('cli_internal', '');
      return acknowledgeWrite(output, sequence);
    });

  // ONE suspend port for the whole REPL: ink remounts per session (a `/clear` / reseat re-drive), and each mount
  // re-attaches. The hatch ports read the terminal facts at CALL time — `alt.isEntered()` rather than the resolved
  // `altActive`, because a hatch must reflect the buffer's LIVE state, not the mode we resolved at startup.
  const suspendPort =
    deps.chatLifetime?.suspendPort ?? deps.hatchPorts?.suspendPort ?? createSuspendPort();
  const hatchPorts: Omit<HatchDeps, 'transcript' | 'note'> =
    deps.hatchPorts === undefined
      ? {
          suspendPort,
          writeControl,
          // The factory's NAME says which surface it is for; `inkOwnsAltScreen` is decided there, once, never at a call site.
          // Both predicates read the hoisted controller LIVE, so a hatch reflects the terminal's real state — not the startup
          // decision. `mouseActive` is asked separately from `altActive` because `--no-mouse` decouples them (Step 5e).
          terminal: hoistedTerminal(
            () => altScreenController?.isEntered() ?? false,
            () => altScreenController?.isMouseEnabled() ?? false,
            () =>
              deps.chatLifetime === undefined
                ? process.stdout.columns
                : deps.io.nativeStdout?.columns,
          ),
          dump: {
            writeOut:
              deps.chatLifetime === undefined
                ? nodeWriteOut(process.stdout)
                : (text) => deps.io.writeOutAcknowledged(text),
            waitForContinue:
              deps.chatLifetime === undefined
                ? nodeWaitForContinue(process.stdin)
                : () => {
                    if (deps.io.nativeStdin === undefined) throw new CliError('cli_internal', '');
                    return nodeWaitForContinue(
                      deps.io.nativeStdin,
                      process,
                      deps.chatLifetime?.surface.work.signal,
                    )();
                  },
          },
          // `/copy` writes OSC 52 through the SAME control sink the alt-buffer and mouse toggles use.
          clipboard: (text: string) =>
            copyToClipboard({ writeControl: clipboardWriteControl, env: deps.io.env }, text),
          editor: {
            env: deps.io.env,
            spawnEditor: createNodeSpawnEditor(
              nativeProcessesForInvocation(deps.invocation),
              deps.chatLifetime?.surface.work.failure,
            ),
            createTempDocument: (contents) =>
              nodeCreateTempDocument(
                contents,
                deps.chatLifetime?.surface.work.failure,
                deps.chatLifetime?.surface.work.cleanupUncertain,
              ),
            onDisposeFailed: (path, error) => {
              if (deps.chatLifetime !== undefined) {
                const work = deps.chatLifetime.surface.work;
                work.cleanupUncertain(error);
                if (work.invocation.registry.budget.remainingMs() !== 0)
                  void work.work
                    .retainWork(() =>
                      deps.io.writeErrAcknowledged(
                        'warning: transcript temporary cleanup could not be acknowledged.\n',
                      ),
                    )
                    .catch(work.failure);
                return;
              }
              deps.io.writeErr(
                `warning: transcript temp file teardown failed (${path}): ${
                  error instanceof Error ? error.message : String(error)
                }\n`,
              );
            },
          },
        }
      : { ...deps.hatchPorts, suspendPort };
  // The hoisted controller, captured so `hatchPorts.terminal()` can read the LIVE buffer state (it is created inside
  // `withHoistedAltScreen` below, after `hatchPorts` is built — hence the mutable binding read lazily).
  let altScreenController: AltScreenController | undefined;
  // The hoist owns the irreversible restore nets, while the job-control binding is created only after its live
  // controller exists. Keep a tiny indirection so those nets can disarm a pending reversible reclaim BEFORE they
  // restore 1049/mouse permanently (a SIGCONT must never re-enter the terminal after a TERM/HUP/QUIT path).
  let disposeJobControl = (): void => undefined;
  // Copy-on-select (2.6.F Step 6e): a durable preference, resolved from the ALREADY-RESOLVED mouse decision, so
  // `--no-mouse` structurally turns it off too. `/copy` is unaffected: it binds the clipboard through `hatchPorts`.
  const copyOnSelect =
    deps.global.display?.snapshot().copyOnSelect ??
    resolveCopyOnSelect({
      mouseEnabled,
      configCopyOnSelect: wiring.copyOnSelect,
    });
  const privateExits = new PrivateExitReport();
  const replDeps: ChatReplDeps = {
    ...deps,
    privateExits,
    hatchPorts,
    copyOnSelect,
    doctorScope: deps.doctorScope ?? {},
    ...(terminalOwner === undefined ? {} : { adoptTerminalMount: terminalOwner.adoptMount }),
  };

  try {
    await withHoistedAltScreen(
      {
        terminating: () => deps.chatLifetime?.surface.invocation.registry.termination !== undefined,
        emergencyWarning: (line) => deps.io.writeErr(line),
        privateExits,
        active: altActive,
        mouse: mouseEnabled,
        write: writeControl,
        lifecycle: deps.lifecycle ?? defaultReplLifecycle,
        writeOut: (text) =>
          terminalOwner === undefined ? deps.io.writeOut(text) : terminalOwner.publishOut(text),
        writeErr: (text) =>
          terminalOwner === undefined ? deps.io.writeErr(text) : terminalOwner.publishErr(text),
        beforeTerminalRestore: () => disposeJobControl(),
        suspendPort,
        ...(deps.chatLifetime === undefined ? {} : { externallyOwnedSignals: true }),
        ...(terminalOwner === undefined ? {} : { terminalOwner }),
      },
      async (alt): Promise<HoistedLoopResult> => {
        altScreenController = alt; // so `hatchPorts.terminal()` reads the LIVE buffer state, not the startup decision
        // The raw-mode Ink surface needs job control even in inline render mode; only plain/non-TTY drivers omit
        // these listeners. During a `/clear`/reseat gap there is no Ink tree, so the hoisted controller supplies its
        // reversible 1049/mouse release instead of calling its FINAL `restore()`.
        const createJobControl = () =>
          interactive
            ? wireJobControl({
                suspendPort,
                ...(terminalOwner === undefined
                  ? {}
                  : {
                      adopt: terminalOwner.adoptJob,
                      onFailure: (cause: unknown) =>
                        deps.chatLifetime?.surface.work.cleanupUncertain(cause),
                    }),
                lifecycle: deps.jobControlLifecycle ?? defaultJobControlLifecycle,
                run: (suspendTerminal, waitForContinue) =>
                  suspendFullScreen(
                    {
                      suspendTerminal,
                      writeControl,
                      inkOwnsAltScreen: false,
                      altActive: alt.isEntered(),
                      mouseActive: alt.isMouseEnabled(),
                    },
                    waitForContinue,
                  ),
                releaseWithoutInk: () => alt.releaseForSuspend(),
                reclaimWithoutInk: () => alt.reclaimAfterSuspend(),
                ...(terminalOwner === undefined
                  ? {}
                  : {
                      releaseWithoutInkAcknowledged: terminalOwner.releaseForSuspend,
                      reclaimWithoutInkAcknowledged: terminalOwner.reclaimAfterSuspend,
                    }),
              })
            : undefined;
        let jobControl = createJobControl();
        disposeJobControl = () => jobControl?.dispose();
        try {
          let current = wiring;
          let summaryText: string | undefined; // the final `/exit` summary, printed after the single alt-exit
          for (;;) {
            const mountedJob = jobControl;
            const afterTerminalRelease = async (): Promise<void> => {
              await mountedJob?.finish();
              // Install gap custody BEFORE driveOneSession waits on host receipts/MCP cleanup.
              // A terminating invocation never creates a new native signal registration.
              if (deps.chatLifetime?.surface.invocation.registry.termination !== undefined) return;
              deps.chatLifetime?.surface.work.assertAdmitting();
              jobControl = createJobControl();
            };
            const sessionDeps =
              mountedJob === undefined
                ? replDeps
                : {
                    ...replDeps,
                    onSuspend: mountedJob.requestSuspend,
                    ...(terminalOwner === undefined
                      ? {}
                      : { finishJobControl: mountedJob.finish, afterTerminalRelease }),
                  };
            let outcome: ChatDriveOutcome;
            try {
              outcome = await driveOneSession(current, {
                ...sessionDeps,
                retainStore: () => {
                  retainStore = true;
                  deps.chatLifetime?.retainStore();
                },
              });
            } finally {
              if (current.persister.durabilityFailure !== undefined) {
                if (lastSavedSessionId === current.built.sessionId) lastSavedSessionId = undefined;
              } else if (current.persister.hasSavedTurns)
                lastSavedSessionId = current.built.sessionId;
            }
            printExitCode = outcome.printExitCode;
            // The end-of-session summary is LIFTED out of driveInk (ADR-0068 §c): the wrapper prints it after the single
            // alt-exit, on the PRIMARY buffer. Only a final `'exit'` carries one; a `/clear` / reseat swap carries none.
            if (outcome.kind === 'exit') summaryText = outcome.summaryText;
            if (deps.chatLifetime?.interrupted === true) {
              await current.built.undo?.abandonReseat();
              return { summaryText };
            }
            // The old session is ALREADY torn down (driveOneSession's finally fired its terminal → the row is 'ended' +
            // resumable). Resolve the rebuild for this swap kind, or `undefined` to END the REPL (see resolveSwapRebuild).
            const oldSessionId = current.built.sessionId;
            // The old session is torn down but its view STORE is still live (teardown closes the persister + MCP, never
            // the store), so this is the rendered conversation the reseated session must open with (2.6.C / F1).
            const next = resolveSwapRebuild(
              outcome,
              oldSessionId,
              current.built,
              rebuild,
              reseatRebuild,
              current.store.getSnapshot().state.transcript,
              current.built.requestContextState,
              current.built.undo,
              current.built.projectConfinementObservation,
            );
            if (next === undefined) {
              await current.built.undo?.abandonReseat();
              return { summaryText };
            }
            // Clear the persistent alt buffer between the just-unmounted session and the next mount, so a `/clear` swap
            // never briefly shows two stacked transcripts (ink's non-fullscreen unmount does not erase). No-op inactive.
            alt.clearBetween();
            // Build the swap session over the same db and re-drive; a build failure is surfaced actionably (the prior
            // conversation is still resumable) and ends the REPL rather than looping on a broken build. The message is
            // RETURNED (not written here) so the wrapper emits it AFTER the alt-exit — writing it inside the still-entered
            // alt buffer would discard it (the recovery hint with the resumable session id — Step-4b-3 Opus review).
            try {
              const oldUndo = current.built.undo;
              const oldStore = current.store;
              const hasUndo = (oldUndo?.describe().files ?? 0) > 0;
              let nextWiring: ReplWiring;
              try {
                nextWiring = await next();
              } catch (failure) {
                // The previous writer has retired. Restore the same durable
                // conversation in this terminal without replaying any draft.
                if (
                  outcome.kind !== 'reseat' ||
                  (outcome.carriedQueue === undefined &&
                    outcome.target?.refreshTools === undefined) ||
                  reseatRebuild === undefined ||
                  Boolean(deps.chatLifetime?.interrupted)
                )
                  throw failure;
                nextWiring = await reseatRebuild(
                  oldSessionId,
                  outcome.target?.refreshTools === undefined
                    ? undefined
                    : { ...outcome.target, recoverTools: true },
                  oldStore.getSnapshot().state.transcript,
                  current.built.requestContextState,
                  oldUndo,
                  current.built.projectConfinementObservation,
                );
              }
              opened.reseatWriter?.();
              if (oldUndo !== nextWiring.built.undo) await oldUndo?.abandonReseat();
              if (outcome.kind === 'reseat')
                nextWiring.built.toolChoice?.adopt(current.built.toolChoice);
              current = nextWiring;
              // A `/models` reseat continues the conversation, so what the reviewer remembers of it continues (ADR-0158 section 11); a `/clear` is a new chat.
              if (outcome.kind === 'reseat') current.store.adoptReviewer(oldStore);
              const pending = outcome.carriedQueue;
              if (pending !== undefined) {
                if (outcome.kind === 'clear')
                  current.store.notice(discardedQueueNotice(pending.items.length));
                if (outcome.kind === 'reseat' && outcome.target !== undefined) {
                  current.store.updateQueue(() => pending);
                  const destination = flowLine(
                    `${current.built.agent.provider} / ${current.built.agent.model}`,
                  );
                  current.store.notice(
                    `${pending.items.length} queued messages kept and paused · when sent: ${destination}`,
                  );
                }
              }
              if (outcome.kind === 'clear' && hasUndo)
                current.store.notice(
                  'Resume the previous chat and open /undo to see its covered changes.',
                );
            } catch (err) {
              await current.built.undo?.abandonReseat();
              if (deps.chatLifetime !== undefined) {
                deps.chatLifetime.surface.work.failure(err);
                if (toUserFacing(err).exitCode === EXIT_CODES.infrastructureFailed) throw err;
              }
              // The failure goes to stderr after restoration. It owns the sole recovery hint
              // if a completed turn was saved. A failed reload cannot promise readable history.
              const hint =
                interactive &&
                deps.chatLifetime?.surface.invocation.registry.termination === undefined
                  ? savedHint()
                  : undefined;
              const recovery = hint === undefined ? '\n' : ` ${hint}`;
              lastSavedSessionId = undefined;
              const errorText =
                // Sanitize the error text too (not just the id beside it) — a rebuild fault can rethrow an unclassified
                // message verbatim (session-host.ts), which could carry an ANSI/OSC escape from a spawned MCP server's
                // error text; strip it exactly as the id + every other display string on this surface is stripped.
                `could not start a new session after ${outcome.kind === 'reseat' ? (outcome.target?.refreshTools !== undefined ? 'a tool refresh' : 'a model switch') : '/clear'}: ` +
                // One full stop: a message that already ends a sentence (the missing-key remedy does) keeps its own.
                `${sanitizeInline(
                  deps.chatLifetime === undefined
                    ? err instanceof Error
                      ? err.message
                      : String(err)
                    : toUserFacing(err).message,
                ).replace(/\.$/u, '')}.${recovery}`;
              return { summaryText, errorText };
            }
          }
        } finally {
          if (terminalOwner === undefined) jobControl?.dispose();
          disposeJobControl = (): void => undefined;
        }
      },
    );
    if (
      lastSavedSessionId !== undefined &&
      interactive &&
      deps.chatLifetime?.surface.invocation.registry.termination === undefined
    ) {
      const text = savedHint();
      if (text !== undefined) {
        if (terminalOwner === undefined) deps.io.writeOut(text);
        else await terminalOwner.publishOut(text);
      }
    }
  } finally {
    // Join late/pending hosts before final disclosure; this tail belongs to the entered surface root,
    // never to a host notifier waiting on its own retirement. A failed terminal close grants no stderr authority.
    try {
      await deps.chatLifetime?.hosts.close();
      if (terminalOwner !== undefined) await terminalOwner.close();
      else {
        disposeJobControl();
        altScreenController?.restore();
      }
      await deps.effectAttention?.flush();
    } finally {
      opened.reseatWriter?.();
      // The shared db follows actual producer, terminal and required-warning acknowledgements.
      if (deps.chatLifetime === undefined && !retainStore)
        closeQuietly(deps.io, 'session store', () => opened.close());
    }
  }
  // `/exit`, `/cancel`, an input EOF, and a `/clear` whose rebuild failed all END the chat — the canonical code.
  return printExitCode ?? EXIT_CODES.chatEnded;
}

/**
 * The default, **plain** (non-TTY) driver: a line loop over stdin with a streamed-token printer. Used when no
 * TTY is attached (a pipe / CI without `--json`, which is 2.Q); the TTY ink driver overrides `deps.drive`.
 */
export async function drivePlain(ctx: ChatDriveContext): Promise<ChatDriveOutcome> {
  const io = ownSessionOutput(ctx.io, ctx.workOwner);
  return withSessionReadline(
    ctx.io.stdin,
    ctx.workOwner,
    () =>
      ctx.handle.subscribe(
        ownSessionSubscriber(
          ctx.workOwner,
          makePlainPrinter(io, true, ctx.store.getSnapshot().state.memoryPolicy),
        ),
      ),
    async (rl, closeInput) => {
      const lines = rl[Symbol.asyncIterator](); // buffer piped lines before any awaited activation can yield.
      // Ctrl-C (cooked mode here, unlike the raw-mode ink path) closes the input so the loop ends and the
      // command's finally runs cancelOnce() + close() — the session is marked 'ended', never left orphaned 'active'.
      let active = true;
      const isActive = (): boolean => active && !ctx.shouldStop();
      let interrupt: () => void = () => undefined;
      const interrupted = new Promise<void>((resolve) => {
        interrupt = resolve;
      });
      const stopInput = (): void => {
        active = false;
        interrupt();
        closeInput();
      };
      const onSigint = (): void => {
        if (!active) {
          ctx.workOwner?.invocation.finiteExit.cooperativeCancel(EXIT_CODES.chatEnded);
          return;
        }
        stopInput();
        ctx.finalize?.();
      };
      let removeInterrupt = (): void => undefined;
      try {
        removeInterrupt =
          ctx.subscribeInterrupt === undefined
            ? (() => {
                process.once('SIGINT', onSigint);
                return () => {
                  process.removeListener('SIGINT', onSigint);
                };
              })()
            : ctx.subscribeInterrupt(onSigint);
        ctx.workOwner?.signal.addEventListener('abort', stopInput, { once: true });
        if (ctx.workOwner?.signal.aborted === true) stopInput();
        io.writeOut(`${ctx.intro ?? 'relavium chat — type a message, or /exit to end.'}\n`);
        ctx.workOwner?.assertAdmitting();
        ctx.startSession(); // subscription wired above ⇒ session:started is observed (fresh), or a no-op (resume)
        // A full output pipe must not hold cancellation/teardown hostage. The race observes late
        // delivery failures; the permanently disarmed activity predicate prevents a late sweep.
        if (isActive()) await Promise.race([ctx.onActivated?.(isActive), interrupted]);
        if (isActive()) {
          // Required activation notices have precedence. Piped input must never queue a hint.
          if (showPlainChatHint(io, ctx.global)) io.writeErr('Type /help for commands.\n');
          for await (const line of lines) {
            if (!isActive()) break;
            await ctx.processLine(line, line);
            if (ctx.shouldStop()) break;
          }
        }
      } finally {
        active = false;
        removeInterrupt();
        ctx.workOwner?.signal.removeEventListener('abort', stopInput);
        closeInput();
      }
      // A plain (non-TTY) session is not interactive, so `/clear` is gated off — `stopReason()` is always `'exit'`.
      return { kind: ctx.stopReason() };
    },
  );
}

/**
 * The **`--json`** (2.Q) headless driver: the machine analogue of `relavium run --json`. Messages are read
 * from stdin one user turn per line; every session-stream event (`session:*` + the per-turn `agent:*` /
 * `cost:updated`) is serialized verbatim as one NDJSON line on **stdout**, each carrying the `sessionId`
 * ([ADR-0049](../../../docs/decisions/0049-cli-machine-output-contract.md)). Diagnostics (unknown-slash,
 * /export) stay on stderr, so stdout is a pure `SessionEvent` stream. An input-stream EOF ends the session
 * (exit code 4, like the REPL). No banner — the first line is the `session:started` event.
 */
export async function driveJson(ctx: ChatDriveContext): Promise<ChatDriveOutcome> {
  const io = ownSessionOutput(ctx.io, ctx.workOwner);
  return withSessionReadline(
    ctx.io.stdin,
    ctx.workOwner,
    () =>
      ctx.handle.subscribe(
        ownSessionSubscriber(ctx.workOwner, (event) =>
          io.writeOut(`${stringifyJsonLine(sessionJsonEvent(event))}\n`),
        ),
      ),
    async (rl, closeInput) => {
      const lines = rl[Symbol.asyncIterator]();
      let active = true;
      const isActive = (): boolean => active && !ctx.shouldStop();
      let interrupt: () => void = () => undefined;
      const interrupted = new Promise<void>((resolve) => {
        interrupt = resolve;
      });
      const stopInput = (): void => {
        active = false;
        interrupt();
        closeInput();
      };
      const onSigint = (): void => {
        if (!active) {
          ctx.workOwner?.invocation.finiteExit.cooperativeCancel(EXIT_CODES.chatEnded);
          return;
        }
        stopInput();
        ctx.finalize?.();
      };
      let removeInterrupt = (): void => undefined;
      try {
        removeInterrupt =
          ctx.subscribeInterrupt === undefined
            ? (() => {
                process.once('SIGINT', onSigint);
                return () => {
                  process.removeListener('SIGINT', onSigint);
                };
              })()
            : ctx.subscribeInterrupt(onSigint);
        ctx.workOwner?.signal.addEventListener('abort', stopInput, { once: true });
        if (ctx.workOwner?.signal.aborted === true) stopInput();
        ctx.workOwner?.assertAdmitting();
        ctx.startSession(); // subscription wired above ⇒ the synchronous session:started is the first NDJSON line
        // Keep terminal finalization and resource teardown independent of a blocked diagnostic sink.
        // Late activation settlement stays observed and cannot recover this driver's activity.
        if (isActive()) await Promise.race([ctx.onActivated?.(isActive), interrupted]);
        if (isActive()) {
          for await (const line of lines) {
            if (!isActive()) break;
            await ctx.processLine(line, line);
            if (ctx.shouldStop()) break;
          }
        }
      } finally {
        active = false;
        removeInterrupt();
        ctx.workOwner?.signal.removeEventListener('abort', stopInput);
        closeInput();
        // Flush session:cancelled BEFORE unsubscribing, so the NDJSON stream includes its sole terminal event.
        ctx.finalize?.();
      }
      // `--json` is a machine stream, not interactive, so `/clear` is gated off — `stopReason()` is always `'exit'`
      // (one stdout stream stays one session lifecycle, ADR-0049).
      return { kind: ctx.stopReason() };
    },
  );
}

/**
 * A plain event printer for the non-TTY surface — streams the assistant tokens and annotates tool calls, both
 * SECRET-FREE (only the token text the model produced + the namespaced tool id, never tool arguments).
 */
export function makePlainPrinter(
  io: CliIo,
  // Whether to append the session-continuity recovery hint on a failed turn (2.5.H). TRUE for the plain CHAT REPL
  // (`drivePlain`) — the session survives, so "the session is still active; resend / `/compact` / …" is accurate.
  // FALSE for the ONE-SHOT `agent run`, which cancels the session in its `finally` right after: those hints would
  // be false (no live session, no slash REPL to resend into), so a one-shot prints only `[turn failed: <code>]`.
  recoveryHints = true,
  memoryPolicy?: Memory,
): (event: SessionStreamHandleEvent) => void {
  let toolsRan = false;
  let visible = false;
  return (event) => {
    switch (event.type) {
      case 'session:turn_started':
        toolsRan = false;
        visible = false;
        return;
      case 'agent:token':
        // Sanitize the model's tokens before they reach the terminal (no ANSI/OSC/control injection).
        visible ||= !!stripTerminalControls(event.token).trim();
        io.writeOut(stripTerminalControls(event.token));
        return;
      case 'agent:tool_call': {
        toolsRan = true;
        visible = false;
        const annotation = formatToolCall({
          id: `tc-${event.sequenceNumber}`,
          toolId: event.toolId,
          resolved: false,
        });
        io.writeOut(`\n${annotation}\n`);
        return;
      }
      case 'agent:tool_result':
        if (event.managedCommandAttention !== undefined)
          io.writeErr(
            `${formatManagedCommandAttention(event.managedCommandAttention.progress, event.managedCommandAttention.offline)}\n`,
          );
        return;
      case 'session:compacting':
        if (event.reason !== 'manual') io.writeErr('compacting: summarizing the conversation…\n');
        return;
      case 'session:compaction_failed':
        if (event.deliveryUncertain === true && event.reason === 'auto-threshold')
          io.writeErr(
            'The summary request may have run. Check provider usage before sending again.\n',
          );
        else if (event.reason !== 'manual')
          io.writeErr(
            event.error.code === 'budget_exceeded'
              ? 'Compaction budget refused — the conversation is unchanged.\n'
              : 'Compaction did not complete — no summary was installed.\n',
          );
        return;
      case 'session:compaction_budget_refused':
        io.writeErr(
          'Compaction budget refused — the completed reply and conversation are unchanged.\n',
        );
        return;
      case 'session:compacted':
        if (event.reason !== 'manual')
          io.writeErr(
            `Context compacted — ~${event.tokensBefore} → ~${event.tokensAfter} tokens.\n`,
          );
        return;
      case 'session:trimmed':
        if (event.reason === 'auto-fallback')
          io.writeErr(
            `Auto-compaction summary failed — trimmed ${event.droppedMessageCount} older message(s) instead ` +
              `(keeping the last ${event.keptMessageCount}).\n`,
          );
        return;
      case 'session:turn_completed': {
        const diagnostic =
          event.error?.code === 'provider_unavailable'
            ? responseProtocolNotice(event.error.message)
            : providerRejectionNotice(event.error?.code, event.error?.message);
        if (event.deliveryUncertain === true) {
          const notice = scopedRefusalNotice(event.error?.message);
          const outcome =
            noChargeNotice(notice) === undefined
              ? notice
              : notice +
                ' The request may have run. Check provider usage and any effects before sending again.';
          io.writeErr(
            (outcome ??
              [
                diagnostic,
                'The request may have run. Check provider usage before sending it again.',
              ]
                .filter(Boolean)
                .join(' ')) + '\n',
          );
          io.writeOut(event.error === undefined ? '\n' : `\n[turn failed: ${event.error.code}]\n`);
          return;
        }
        if (event.error === undefined) {
          const notice = recoveryHints && replyNotice(event.stopReason, visible, toolsRan);
          if (notice) io.writeErr(notice + '\n');
          io.writeOut('\n');
          return;
        }
        // A failed turn: the code + (in a continuing session only) an actionable, secret-free recovery hint (2.5.H)
        // making explicit the session is still active. A one-shot `agent run` sets `recoveryHints = false` — its
        // session is cancelled immediately after, so a session-continuity hint would be false there.
        const hint = recoveryHints
          ? event.error.code === 'context_overflow'
            ? contextOverflowRemedy(memoryPolicy, toolsRan)
            : errorRecoveryHint(event.error.code, event.error.message, {
                ...(memoryPolicy === undefined ? {} : { memoryPolicy }),
                advice: { host: 'plain' },
                responseLimit: event.interruption?.responseLimit,
                earlier: replyProgress(event),
                toolsRan,
              })
          : undefined;
        // Build the optional hint LINE separately (no nested template literal) before composing the output.
        const advice =
          hint ?? blockedReply(event.interruption?.responseLimit, replyProgress(event));
        const hintLine = advice === undefined ? '' : `${advice}\n`;
        let fact = '';
        const notice = scopedRefusalNotice(event.error.message) ?? diagnostic;
        if (notice !== undefined) fact = ` — ${notice}`;
        else if (event.error.code === 'context_overflow') {
          fact = ` — ${sanitizeInline(event.error.message)}`;
        } else if (event.error.code === 'provider_rate_limit') {
          fact = ` — ${providerLimitNotice(event.error.message)}`;
        } else if (recoveryHints && event.error.code === 'tool_denied') {
          fact = ` — ${projectDenialExplanation(event.error.message)}`;
        }
        io.writeOut(`\n[turn failed: ${event.error.code}${fact}]\n${hintLine}`);
        return;
      }
      default:
        return;
    }
  };
}
