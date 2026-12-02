import type { ChatLimitKey, ChatMode } from '@relavium/shared';
import type { HistoryArchiveStore } from '@relavium/db';

import { startingModeConfigObserver, type StartingModeRuntime } from '../chat/starting-mode.js';
import type { LoadedConfig } from '../config/load.js';
import type { SettingValue, SettingsSection } from '../config/operator-settings.js';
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
  readonly assertAdmitting: () => void;
  readonly assertMaintenanceAdmitting?: () => void;
  readonly activeLimits?: () => Readonly<Record<ChatLimitKey, number | undefined>>;
  readonly activeMode?: () => ChatMode;
}

export function createOperatorSettingsPort(
  runtime: StartingModeRuntime,
  cwd: string,
  global: Pick<GlobalOptions, 'configPath' | 'noAltScreen' | 'noMouse'>,
  assertAdmitting: () => void,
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
  };
}
