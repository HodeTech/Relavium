import { preparePermissionState } from '../engine/tool-host/fs-native-metadata.js';
import type { ChatLimitKey, ChatMode, WebTurnLimits } from '@relavium/shared';
import type {
  ChatHistoryAction,
  ChatHistoryStore,
  EgressWorkOptions,
  HistoryArchiveStore,
} from '@relavium/db';

import { withdrawAutoRisks } from '../chat/auto-risks-store.js';
import { startingModeConfigObserver, type StartingModeRuntime } from '../chat/starting-mode.js';
import { ConfigError } from '../config/errors.js';
import type { BudgetKey } from '../config/resolve.js';
import type { LoadedConfig } from '../config/load.js';
import { globalConfigDir } from '../config/paths.js';
import {
  catalogChannelProfile,
  catalogPublicBase,
} from '../engine/signed-catalog/catalog-profile.js';
import type { CatalogOperationAccess, runCatalogOperation } from '../commands/signed-catalog.js';
import type { OperatorAutoRisksPort } from './auto-risks-settings.js';
import type { SettingValue, SettingsSection } from '../config/operator-settings.js';
import type { McpManagementPageRequest, readMcpManagementView } from '../mcp/management-view.js';
import { CliError } from '../process/cli-error.js';
import type {
  McpRegistrationDraftRequest,
  prepareMcpRegistrationReview,
} from '../mcp/registration-review.js';
import type { NativePromptFlow } from '../render/tui/native-prompt-channel.js';
import type { prepareMcpCredentialReview } from '../mcp/credential-review.js';
import type { NativeProcessController } from '../process/native-process-owner.js';
import type { prepareMcpAttachmentReview } from '../mcp/attachment-review.js';
import type { prepareMcpConnectionReview } from '../mcp/connection-review.js';
import type { McpRegistrationSelection } from '../mcp/registration-review.js';
import type {
  NetworkReviewAccess,
  ScopedMcpReview,
  prepareMcpAutoReview,
} from '../mcp/network-review.js';
import type { McpAttachmentScope } from '../mcp/attachment-target.js';
import type { PopupOrigin } from './frame-model.js';
import type { GlobalOptions } from '../process/options.js';
import {
  ConfigRevisionChangedError,
  prepareChatHttpDomains,
  withMcpOperatorClaim,
  prepareOperatorSetting,
  preparePreferenceRestore,
  type PreparedOperatorSetting,
  type OperatorSettingWriteOptions,
  type PreparedPreferenceRestore,
} from '../config/write.js';

export type { SettingsSection };

export interface HistoryMaintenancePort extends HistoryArchiveStore {
  readonly chats?: ChatHistoryStore;
  readonly workflows?: ChatHistoryStore;
  readonly activity?: ChatHistoryStore;
  /** Home polling pauses while the picker is open. Reconcile a peer commit on reread. */
  refreshFromPeer?(): void;
  workflowsChanged?(action: ChatHistoryAction, ids: readonly string[]): void;
  chatsChanged?(action: ChatHistoryAction, ids: readonly string[]): void;
  readonly projectRoot: string;
  readonly database: string;
  changed(): void;
}

import {
  hasPageChoices,
  pageSettings,
  preparePageRetirement,
  type PageSettings,
} from '../web/page-permissions.js';
import { globalConfigPath } from '../config/write.js';

function checkPageRefresh(http: import('../chat/chat-http.js').ChatHttpAccess) {
  if (http.pages?.pending())
    throw new ConfigError(
      '',
      'Could not update page permissions. Keep removed domains off and refresh again.',
      { pathFree: true },
    );
}
export class PagesRetiredError extends Error {
  constructor(uncertain = false) {
    super(
      uncertain
        ? 'Save failed. Review page choices in all projects.'
        : 'Site off across projects. Check global domain save.',
    );
  }
}

export interface WebPermissionsPort {
  readonly chatSave?: () => 'saved' | 'empty' | 'failed';
  readonly standardFile?: boolean;
  readonly recent?: () => readonly string[];
  readonly pages?: () => PageSettings;
  readonly publicWeb?: true;
  readonly pagesVisible?: () => boolean;
  /** Read-only overview. No form, journal refresh or new admission. */
  readonly inspect?: () => {
    readonly pages?: () => PageSettings;
    readonly domains: () => ReturnType<WebPermissionsPort['refresh']>;
  };
  readonly runtimeTools?: boolean;
  readonly configuredAuto?: () => boolean;
  search?(
    this: void,
    signal: AbortSignal,
    onCleanupUnconfirmed?: (warning: string) => void,
  ): Promise<import('../web/guided-setup.js').GuidedSetup>;
  readonly explicit: boolean;
  ready(): Promise<void>;
  suspended(): boolean;
  /** The global policy can change even when a later project read throws. */
  refresh(onIgnored?: () => void): {
    readonly saved: readonly string[];
    readonly effective: readonly string[];
  };
  prepare(
    action: 'add' | 'remove',
    domains: readonly string[],
  ): {
    readonly rewrite: boolean;
    readonly ignoredAddition: boolean;
    publish(): 'confirmed' | 'unconfirmed';
  };
}

export interface OperatorSettingsPort {
  readonly updates?: Pick<
    typeof import('../updates/service.js'),
    | 'readUpdateStatus'
    | 'checkForUpdate'
    | 'installUpdate'
    | 'setUpdateMode'
    | 'skipUpdate'
    | 'cancelUpdate'
    | 'updateErrorMessage'
  > &
    Partial<Pick<typeof import('../updates/service.js'), 'subscribeBackgroundUpdates'>>;
  readonly diagnostics?: import('./diagnostics-session.js').OpenDiagnostics | undefined;
  readonly titles?: import('../chat/title-operator.js').TitleOperator | undefined;
  readonly web?: WebPermissionsPort;
  readonly cwd: string;
  readonly target: string;
  readonly home: string;
  readonly explicit: boolean;
  readonly display?: GlobalOptions['display'];
  readonly noAltScreen: boolean;
  readonly noMouse: boolean;
  readonly load: () => LoadedConfig;
  readonly prepare: (id: string, value: SettingValue | null) => PreparedOperatorSetting;
  readonly prepareRestore: () => PreparedPreferenceRestore;
  readonly history?: HistoryMaintenancePort | undefined;
  readonly catalogBase?: () => string;
  readonly catalog?: (
    action: Parameters<typeof runCatalogOperation>[0],
    value: string | undefined,
    signal: AbortSignal,
    reviewedBase?: string,
  ) => ReturnType<typeof runCatalogOperation>;
  readonly mcp?: (
    signal: AbortSignal,
    page?: McpManagementPageRequest,
  ) => ReturnType<typeof readMcpManagementView>;
  readonly mcpTest?: (
    selection: McpRegistrationSelection,
    signal: AbortSignal,
  ) => ReturnType<typeof prepareMcpConnectionReview>;
  readonly mcpAttach?: (
    selection: McpRegistrationSelection,
    scope: McpAttachmentScope,
    signal: AbortSignal,
    onCleanupUnconfirmed?: (warning: string) => void,
  ) => ReturnType<typeof prepareMcpAttachmentReview>;
  readonly mcpAuto?: (
    selected: ScopedMcpReview,
    signal: AbortSignal,
  ) => Promise<ReturnType<typeof prepareMcpAutoReview>>;
  readonly mcpStopAuto?: (
    selected: ScopedMcpReview,
    version: string,
    signal: AbortSignal,
  ) => Promise<void>;
  readonly mcpCredential?: (
    selection: McpRegistrationSelection,
    name: string,
    remove: boolean,
    origin: PopupOrigin,
    signal: AbortSignal,
    continuationPath?: string,
  ) => Promise<ReturnType<typeof prepareMcpCredentialReview>>;
  readonly mcpPrepare?: (
    request: McpRegistrationDraftRequest,
    signal: AbortSignal,
  ) => Promise<ReturnType<typeof prepareMcpRegistrationReview>>;
  readonly mcpDetach?: (
    selection: {
      readonly namespace: string;
      readonly source: string;
      readonly scope: McpAttachmentScope;
      readonly revision: string;
    },
    signal: AbortSignal,
  ) => Promise<void>;
  readonly assertAdmitting: () => void;
  readonly assertMaintenanceAdmitting?: () => void;
  /** The driver keeps these limits. The chat token limit reloads before each user turn. */
  readonly activeCostWarn?: boolean;
  readonly activeSources?: import('../delegation/driver-limits.js').DriverSources;
  readonly workerAvailable?: boolean;
  readonly activeMaxWorkers?: number | undefined;
  readonly activeBudgets?: Readonly<
    Record<Exclude<BudgetKey, 'chat_max_total_tokens'>, number | undefined>
  >;
  readonly activeLimits?: () => Readonly<Record<ChatLimitKey, number | undefined>> & WebTurnLimits;
  /** Publish the same resolved chat policy the editor just read, including after restore. */
  readonly onChatTokenCap?: ((cap: number | 'unverified' | undefined) => void) | undefined;
  readonly activeMode?: () => ChatMode;
  /** The acceptance of `auto`'s risks: its row's read and its closed withdrawal (ADR-0174 §3). */
  readonly autoRisks?: OperatorAutoRisksPort;
}

const loadMcpManagement = () => import('../mcp/management-runtime.js');

export function createOperatorSettingsPort(
  runtime: StartingModeRuntime,
  cwd: string,
  global: Pick<GlobalOptions, 'configPath' | 'noAltScreen' | 'noMouse' | 'display'>,
  assertAdmitting: () => void,
  /** The chat in front moves out of `auto` now when the acceptance is withdrawn (its per-turn step); other chats follow before their next action. */
  afterWithdrawn?: () => void,
  catalogOptions?: Pick<CatalogOperationAccess, 'db'> & {
    readonly work?: EgressWorkOptions;
    readonly nativeProcesses?: NativeProcessController;
    readonly mcpPrompts?: NativePromptFlow;
    readonly preferenceDirectory?: () => string;
    readonly chatSave?: WebPermissionsPort['chatSave'];
    readonly network?: NetworkReviewAccess;
    readonly configuredAuto?: () => boolean;
  },
): OperatorSettingsPort {
  const observer = startingModeConfigObserver(runtime.authority);
  const mcpAccess = catalogOptions?.network?.keyedOnly ? undefined : catalogOptions?.network;
  const explicit = global.configPath !== undefined;
  const standardFile = runtime.configPath === globalConfigPath(runtime.homeDir);
  const preferenceDirectory = catalogOptions?.preferenceDirectory ?? (() => cwd);
  const writeOptions = (): OperatorSettingWriteOptions => {
    const directory = preferenceDirectory();
    return {
      cwd: directory,
      preferenceDirectory,
      targetDirectories: runtime.configWriteDirectories(directory),
      home: runtime.homeDir,
      ...(explicit ? { configPath: runtime.configPath } : {}),
      observer,
    };
  };
  return {
    cwd,
    target: runtime.configPath,
    home: runtime.homeDir,
    explicit,
    display: global.display,
    noAltScreen: global.noAltScreen === true,
    noMouse: global.noMouse === true,
    // Every page refresh also publishes the live chat budget to the footer.
    // A broken link cannot clear a hold observed by the send path.
    load: () => runtime.read(preferenceDirectory(), 'budget'),
    prepare: (id, value) => prepareOperatorSetting(id, value, writeOptions()),
    prepareRestore: () => preparePreferenceRestore(writeOptions()),
    web: {
      ...(runtime.inspectHttp
        ? {
            inspect() {
              assertAdmitting();
              const snapshot = runtime.inspectHttp?.(cwd);
              if (!snapshot) throw new Error('HTTP status unavailable');
              const { loaded, http } = snapshot;
              const saved = loaded.globalConfig?.chat_http?.allowed_domains ?? [];
              return {
                ...(!explicit
                  ? {
                      pages() {
                        if (!mcpAccess?.profiles.publicWeb) checkPageRefresh(http);
                        return pageSettings(
                          { home: runtime.homeDir, cwd },
                          http,
                          saved,
                          mcpAccess,
                          assertAdmitting,
                        );
                      },
                    }
                  : {}),
                domains() {
                  checkPageRefresh(http);
                  return { saved, effective: http.domains() };
                },
              };
            },
          }
        : {}),
      ...(catalogOptions?.chatSave ? { chatSave: catalogOptions.chatSave } : {}),
      standardFile,
      ...(mcpAccess && catalogOptions && !explicit
        ? {
            runtimeTools: true,
            ...(catalogOptions.configuredAuto
              ? { configuredAuto: catalogOptions.configuredAuto }
              : {}),
          }
        : {}),
      ...(!explicit
        ? {
            ...(mcpAccess?.profiles.publicWeb ? { publicWeb: true as const } : {}),
            pagesVisible: () =>
              !!mcpAccess?.profiles.pages || hasPageChoices({ home: runtime.homeDir, cwd }),
            ...(mcpAccess?.profiles.pages
              ? { recent: () => mcpAccess.sources?.hosts() ?? [] }
              : {}),
            pages: () => {
              assertAdmitting();
              const { loaded, http } = runtime.refreshHttp(cwd);
              if (!mcpAccess?.profiles.publicWeb) checkPageRefresh(http);
              return pageSettings(
                { home: runtime.homeDir, cwd },
                http,
                loaded.globalConfig?.chat_http?.allowed_domains ?? [],
                mcpAccess,
                assertAdmitting,
              );
            },
          }
        : {}),
      explicit,
      suspended: () => runtime.httpSuspended(),
      ...(!explicit
        ? {
            async search(signal: AbortSignal, onCleanupUnconfirmed?: (warning: string) => void) {
              const { readGuidedSetup } = await import('../web/guided-setup.js');
              signal.throwIfAborted();
              return readGuidedSetup(
                { home: runtime.homeDir, cwd },
                {
                  assertAdmitting,
                  onCleanupUnconfirmed,
                  ...(catalogOptions?.work === undefined ? {} : { work: catalogOptions.work }),
                },
                catalogOptions?.network,
                catalogOptions?.mcpPrompts,
              );
            },
          }
        : {}),
      async ready() {
        await preparePermissionState();
      },
      refresh(onIgnored) {
        assertAdmitting();
        const { loaded, http } = runtime.refreshHttp(cwd, onIgnored);
        checkPageRefresh(http);
        return {
          saved: loaded.globalConfig?.chat_http?.allowed_domains ?? [],
          effective: http.domains(),
        };
      },
      prepare(action, domains) {
        assertAdmitting();
        const observed = runtime.refreshHttp(cwd);
        checkPageRefresh(observed.http);
        const edit = prepareChatHttpDomains(action, domains, writeOptions());
        const retire =
          action === 'remove' && standardFile
            ? preparePageRetirement(runtime.homeDir, edit.domains)
            : undefined;
        return {
          rewrite: edit.rewriteNeeded,
          ignoredAddition: observed.ignoredAddition,
          publish() {
            const check = () => {
              assertAdmitting();
              if (!observed.current()) throw new ConfigRevisionChangedError(runtime.configPath);
            };
            check();
            return withMcpOperatorClaim(
              runtime.homeDir,
              (verify) => {
                const validate = () => {
                  check();
                  verify();
                };
                if (retire) edit.assertCurrent();
                let retired;
                try {
                  retired = retire?.(validate);
                } catch (error) {
                  if (error instanceof ConfigRevisionChangedError) throw error;
                  // An interrupted journal publication can invalidate the
                  // complete generation index before the config is saved.
                  throw new PagesRetiredError(true);
                }
                let result;
                try {
                  result = edit.publish(validate);
                } catch (error) {
                  if (retired) throw new PagesRetiredError();
                  throw error;
                }
                if (action === 'remove') runtime.withdrawHttp(edit.domains);
                return result.durability;
              },
              true,
            );
          },
        };
      },
    },
    assertAdmitting,
    mcp: async (signal, page) => {
      const { readMcpManagementView } = await loadMcpManagement();
      await preparePermissionState();
      signal.throwIfAborted();
      assertAdmitting();
      return readMcpManagementView(
        {
          home: runtime.homeDir,
          cwd,
          ...(explicit ? { configPath: runtime.configPath } : {}),
        },
        page,
        explicit ? undefined : mcpAccess,
      );
    },
    ...(explicit
      ? {}
      : {
          mcpTest: async (selection, signal) => {
            const { prepareMcpConnectionReview } = await loadMcpManagement();
            signal.throwIfAborted();
            return prepareMcpConnectionReview({ home: runtime.homeDir, cwd }, selection, {
              assertAdmitting,
              ...(catalogOptions?.work === undefined ? {} : { work: catalogOptions.work }),
              ...(catalogOptions?.nativeProcesses === undefined
                ? {}
                : { native: catalogOptions.nativeProcesses }),
            });
          },
          mcpAttach: async (selection, scope, signal, onCleanupUnconfirmed) => {
            const { prepareMcpAttachmentReview } = await loadMcpManagement();
            signal.throwIfAborted();
            return prepareMcpAttachmentReview(
              { home: runtime.homeDir, cwd },
              selection,
              scope,
              {
                assertAdmitting,
                onCleanupUnconfirmed,
                ...(catalogOptions?.work === undefined ? {} : { work: catalogOptions.work }),
                ...(catalogOptions?.nativeProcesses === undefined
                  ? {}
                  : { native: catalogOptions.nativeProcesses }),
              },
              mcpAccess?.profiles,
            );
          },
          ...(mcpAccess?.tty.isTTY === true
            ? {
                mcpAuto: async (selected: ScopedMcpReview, signal: AbortSignal) => {
                  const { prepareMcpAutoReview } = await loadMcpManagement();
                  signal.throwIfAborted();
                  assertAdmitting();
                  const prepared = prepareMcpAutoReview(
                    { home: runtime.homeDir, cwd },
                    selected,
                    mcpAccess,
                  );
                  return {
                    ...prepared,
                    review(ids: readonly string[]) {
                      const checked = prepared.review(ids);
                      return {
                        ...checked,
                        publish(current: () => void) {
                          return checked.publish(() => {
                            signal.throwIfAborted();
                            assertAdmitting();
                            current();
                          });
                        },
                      };
                    },
                  };
                },
              }
            : {}),
          mcpStopAuto: async (selected, version, signal) => {
            const { stopMcpAuto } = await loadMcpManagement();
            stopMcpAuto({ home: runtime.homeDir, cwd }, selected, version, () => {
              signal.throwIfAborted();
              assertAdmitting();
            });
          },
          ...(catalogOptions?.mcpPrompts === undefined
            ? {}
            : {
                mcpCredential: async (
                  selection: McpRegistrationSelection,
                  name: string,
                  remove: boolean,
                  origin: PopupOrigin,
                  signal: AbortSignal,
                  continuationPath?: string,
                ) => {
                  const flow = catalogOptions.mcpPrompts;
                  if (flow === undefined) throw new Error('Masked input unavailable.');
                  const { prepareMcpCredentialReview } = await loadMcpManagement();
                  signal.throwIfAborted();
                  return prepareMcpCredentialReview(
                    { home: runtime.homeDir, cwd },
                    selection,
                    name,
                    remove,
                    flow,
                    origin,
                    assertAdmitting,
                    continuationPath,
                  );
                },
              }),
          mcpPrepare: async (request, signal) => {
            const { prepareMcpRegistrationReview } = await loadMcpManagement();
            signal.throwIfAborted();
            assertAdmitting();
            const prepared = prepareMcpRegistrationReview({ home: runtime.homeDir, cwd }, request);
            return {
              ...prepared,
              publish(admit) {
                signal.throwIfAborted();
                assertAdmitting();
                return prepared.publish(admit);
              },
            };
          },
          mcpDetach: async (selection, signal) => {
            const { findMcpSelection, withdrawMcpAttachment } = await loadMcpManagement();
            const admitted = () => {
              signal.throwIfAborted();
              assertAdmitting();
            };
            admitted();
            const context = { home: runtime.homeDir, cwd };
            const record = findMcpSelection(context, selection);
            if (record === undefined)
              throw new CliError('invalid_invocation', 'MCP registration changed.');
            withdrawMcpAttachment(
              context,
              record.registration.name,
              selection.scope,
              selection.revision,
              admitted,
            );
          },
        }),
    catalogBase: () => catalogPublicBase(runtime.read(cwd).globalConfig?.catalog?.mirror_url),
    catalog: async (action, value, signal, reviewedBase) => {
      const { runCatalogOperation } = await import('../commands/signed-catalog.js');
      signal.throwIfAborted();
      assertAdmitting();
      const profile = catalogChannelProfile(
        'stable',
        runtime.read(cwd).globalConfig?.catalog?.mirror_url,
      );
      if (action === 'update' && (reviewedBase === undefined || profile?.base !== reviewedBase)) {
        return {
          exit: 2,
          record: { status: 'refused', reason: 'origin_changed' },
          message: 'The catalog destination changed. Review the update again.',
        };
      }
      return runCatalogOperation(action, value, {
        directory: globalConfigDir(runtime.homeDir),
        cwd,
        signal,
        ...catalogOptions,
        ...(profile === undefined ? {} : { profile }),
      });
    },
    autoRisks: {
      accepted: runtime.authority.acceptance.reread,
      stored: runtime.authority.acceptance.stored,
      withdraw: () => withdrawAutoRisks(runtime, cwd),
      ...(afterWithdrawn === undefined ? {} : { afterWithdrawn }),
    },
  };
}
