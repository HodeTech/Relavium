import type { ChatLimitKey, ChatMode } from '@relavium/shared';
import type { EgressWorkOptions, HistoryArchiveStore } from '@relavium/db';

import { withdrawAutoRisks } from '../chat/auto-risks-store.js';
import { startingModeConfigObserver, type StartingModeRuntime } from '../chat/starting-mode.js';
import type { LoadedConfig } from '../config/load.js';
import { globalConfigDir } from '../config/paths.js';
import type { CatalogOperationAccess, runCatalogOperation } from '../commands/signed-catalog.js';
import type { OperatorAutoRisksPort } from './auto-risks-settings.js';
import type { SettingValue, SettingsSection } from '../config/operator-settings.js';
import type { readMcpManagementView } from '../mcp/management-view.js';
import type { GlobalOptions } from '../process/options.js';
import {
  prepareOperatorSetting,
  preparePreferenceRestore,
  type PreparedOperatorSetting,
  type OperatorSettingWriteOptions,
  type PreparedPreferenceRestore,
} from '../config/write.js';

export type { SettingsSection };

export interface HistoryMaintenancePort extends HistoryArchiveStore {
  readonly projectRoot: string;
  readonly database: string;
  changed(): void;
}

export interface OperatorSettingsPort {
  readonly cwd: string;
  readonly target: string;
  readonly home: string;
  readonly explicit: boolean;
  readonly noAltScreen: boolean;
  readonly noMouse: boolean;
  readonly load: () => LoadedConfig;
  readonly prepare: (id: string, value: SettingValue | null) => PreparedOperatorSetting;
  readonly prepareRestore: () => PreparedPreferenceRestore;
  readonly history?: HistoryMaintenancePort | undefined;
  readonly catalog?: (
    action: Parameters<typeof runCatalogOperation>[0],
    value: string | undefined,
    signal: AbortSignal,
  ) => ReturnType<typeof runCatalogOperation>;
  readonly mcp?: (signal: AbortSignal) => ReturnType<typeof readMcpManagementView>;
  readonly assertAdmitting: () => void;
  readonly assertMaintenanceAdmitting?: () => void;
  readonly activeLimits?: () => Readonly<Record<ChatLimitKey, number | undefined>>;
  readonly activeMode?: () => ChatMode;
  /** The acceptance of `auto`'s risks: its row's read and its closed withdrawal (ADR-0174 §3). */
  readonly autoRisks?: OperatorAutoRisksPort;
}

export function createOperatorSettingsPort(
  runtime: StartingModeRuntime,
  cwd: string,
  global: Pick<GlobalOptions, 'configPath' | 'noAltScreen' | 'noMouse'>,
  assertAdmitting: () => void,
  /** The chat in front moves out of `auto` now when the acceptance is withdrawn (its per-turn step); other chats follow before their next action. */
  afterWithdrawn?: () => void,
  catalogOptions?: Pick<CatalogOperationAccess, 'db'> & { readonly work?: EgressWorkOptions },
): OperatorSettingsPort {
  const observer = startingModeConfigObserver(runtime.authority);
  const explicit = global.configPath !== undefined;
  const writeOptions = (): OperatorSettingWriteOptions => ({
    cwd,
    targetDirectories: runtime.configWriteDirectories(cwd),
    home: runtime.homeDir,
    ...(explicit ? { configPath: runtime.configPath } : {}),
    observer,
  });
  return {
    cwd,
    target: runtime.configPath,
    home: runtime.homeDir,
    explicit,
    noAltScreen: global.noAltScreen === true,
    noMouse: global.noMouse === true,
    load: () => runtime.read(cwd),
    prepare: (id, value) => prepareOperatorSetting(id, value, writeOptions()),
    prepareRestore: () => preparePreferenceRestore(writeOptions()),
    assertAdmitting,
    mcp: async (signal) => {
      const [{ readMcpManagementView }, { preparePermissionState }] = await Promise.all([
        import('../mcp/management-view.js'),
        import('../engine/tool-host/fs-native-metadata.js'),
      ]);
      await preparePermissionState();
      signal.throwIfAborted();
      assertAdmitting();
      return readMcpManagementView({
        home: runtime.homeDir,
        cwd,
        ...(explicit ? { configPath: runtime.configPath } : {}),
      });
    },
    catalog: async (action, value, signal) => {
      const [{ runCatalogOperation }, { catalogChannelProfile }] = await Promise.all([
        import('../commands/signed-catalog.js'),
        import('../engine/signed-catalog/catalog-profile.js'),
      ]);
      signal.throwIfAborted();
      assertAdmitting();
      const profile = catalogChannelProfile('stable');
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
