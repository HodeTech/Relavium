import { statSync } from 'node:fs';

import { ToolDeniedByUserError, type ConfirmActionHook } from '@relavium/core';
import { GlobalConfigSchema, isAutoRisksAccepted, type ChatMode } from '@relavium/shared';

import {
  loadConfigFile,
  loadChatBudgetConfig,
  loadResolvedConfig,
  type LoadedConfig,
  type LoadConfigOptions,
} from '../config/load.js';
import type { ResolvedChatConfig } from '../config/resolve.js';
import { ChatHttpInvocation, type ChatBuild, type PendingDomainNotice } from './chat-http.js';
import type { ConfigReadObserver } from '../config/write.js';
import { CliError } from '../process/errors.js';
import {
  ACCEPTED_FOR_THIS_RUN,
  AUTO_NEVER_ACCEPTED,
  createAutoAcceptance,
  versionOf,
  type AutoAcceptance,
} from './auto-acceptance.js';

export interface StartingModePreference {
  readonly mode: ChatMode;
  readonly source: ResolvedChatConfig['defaultModeSource'];
  readonly globalMode: ChatMode;
  readonly hintShown: boolean;
}

export function readStartingMode(options: LoadConfigOptions): StartingModePreference {
  return startingModePreference(loadResolvedConfig(options));
}

export function startingModePreference(
  loaded: Pick<LoadedConfig, 'config' | 'globalConfig'>,
): StartingModePreference {
  return Object.freeze({
    mode: loaded.config.chat.defaultMode,
    source: loaded.config.chat.defaultModeSource,
    globalMode: loaded.globalConfig?.preferences?.default_mode ?? 'ask',
    hintShown: loaded.globalConfig?.preferences?.default_mode_hint_shown === true,
  });
}

/** Reuse one strict config snapshot for mode, model and all other session settings. */
export function loadStartingModeConfig(
  authority: StartingModeAuthority,
  options: LoadConfigOptions,
  purpose?: 'budget',
): LoadedConfig {
  try {
    const loaded =
      purpose === 'budget' ? loadChatBudgetConfig(options) : loadResolvedConfig(options);
    authority.observe(startingModePreference(loaded));
    // Every strict load of an invocation sees the operator's record afresh, so a session build, a reseat, a `/clear` and a resume read it.
    authority.acceptance.observe(loaded.globalConfig?.preferences?.auto_risks_accepted);
    return loaded;
  } catch (error) {
    authority.revoke();
    throw error;
  }
}

export interface StartingModeRuntime {
  readonly authority: StartingModeAuthority;
  readonly homeDir: string;
  readonly configPath: string;
  /** The current and initial lookup starts can discover different repository layers. */
  configWriteDirectories(cwd: string): readonly string[];
  read(cwd: string, purpose?: 'budget'): LoadedConfig;
  inspectHttp?(cwd: string): Pick<ChatBuild, 'loaded' | 'http'>;
  refreshHttp(cwd: string, onIgnored?: PendingDomainNotice): ChatBuild;
  observeHttp(listener: () => void): () => void;
  httpSuspended(): boolean;
  withdrawHttp(domains: readonly string[]): void;
  forBuild(
    cwd: string,
    onIgnored?: PendingDomainNotice,
    refresh?: RefreshMode,
  ): ChatBuild & {
    readonly startingMode: ChatModeSelection;
    readonly preference: StartingModePreference;
  };
  resolve(cwd: string): {
    readonly loaded: LoadedConfig;
    readonly startingMode: ChatModeSelection;
    readonly preference: StartingModePreference;
  };
}

/**
 * The stored acceptance, read from the operator's global file, parsed again only when the file's identity, size or times changed since the last
 * read (the host asks before every turn; a file that did not change cannot have withdrawn anything). A file that cannot be stamped is read every
 * time, and a read that throws is the caller's fail-closed `not accepted`.
 */
function cachedAcceptanceRead(path: string): () => unknown {
  let seen: string | undefined;
  let value: unknown;
  return () => {
    let stamp: string | undefined;
    try {
      const stat = statSync(path);
      stamp = `${stat.dev}:${stat.ino}:${stat.size}:${stat.mtimeMs}:${stat.ctimeMs}`;
    } catch {
      stamp = undefined;
    }
    if (stamp !== undefined && stamp === seen) return value;
    seen = undefined;
    value = loadConfigFile(path, GlobalConfigSchema)?.preferences?.auto_risks_accepted;
    seen = stamp;
    return value;
  };
}

/**
 * A one-shot run started with `--mode auto` (ADR-0174 §3.5): no person answers, yet `auto` is the mode, by the run's own argument and the operator's
 * acceptance. `acceptedByFlag` says the run carried `--accept-auto-risks <this build's version>`, which stands in for the record in this run only.
 */
export interface UnattendedAuto {
  readonly acceptedByFlag: boolean;
}

/** Selected operator file and authority are pinned once for every host in an invocation. */
export function createStartingModeRuntime(
  initial: LoadedConfig,
  interactive: boolean,
  unattended?: UnattendedAuto,
  pages?: import('../web/page-permissions.js').PageLaunch,
): StartingModeRuntime {
  const http = new ChatHttpInvocation(initial, pages);
  const stored = createAutoAcceptance({
    initial: initial.globalConfig?.preferences?.auto_risks_accepted,
    // The global operator file only: a repository layer can never carry the record (the strict schemas refuse it).
    read: cachedAcceptanceRead(initial.globalConfigPath),
  });
  const acceptance = unattended?.acceptedByFlag === true ? ACCEPTED_FOR_THIS_RUN : stored;
  const authority = new StartingModeAuthority(
    interactive,
    startingModePreference(initial),
    acceptance,
    unattended !== undefined,
  );
  const read = (cwd: string, purpose?: 'budget'): LoadedConfig =>
    loadStartingModeConfig(
      authority,
      {
        cwd,
        home: initial.homeDir,
        configPath: initial.globalConfigPath,
      },
      purpose,
    );
  const refreshHttp = (cwd: string, onIgnored?: PendingDomainNotice): ChatBuild => {
    try {
      const build = http.begin(cwd, onIgnored);
      authority.observe(startingModePreference(build.loaded));
      authority.acceptance.observe(build.loaded.globalConfig?.preferences?.auto_risks_accepted);
      return build;
    } catch (error) {
      authority.revoke();
      throw error;
    }
  };
  const writeDirectories = (cwd: string): readonly string[] =>
    initial.cwd === undefined || initial.cwd === cwd ? [cwd] : [cwd, initial.cwd];
  const select = (loaded: LoadedConfig) => {
    const preference = startingModePreference(loaded);
    // A one-shot `--mode auto` run: the run's own explicit choice, whatever `default_mode` says (a repository can never choose it).
    if (authority.unattendedAuto)
      return Object.freeze({ loaded, startingMode: authority.explicit('auto'), preference });
    // A configured `auto` start needs the operator's current acceptance (ADR-0174 §3): without it the chat starts in `ask` with one notice,
    // never a throw.
    const stored = loaded.globalConfig?.preferences?.auto_risks_accepted;
    const withheld = preference.mode === 'auto' && !isAutoRisksAccepted(stored);
    // The configured `auto` is still the operator's preference: withholding it must NOT revoke the startup authority, or the acceptance the
    // person then gives in this chat could never bring the next start (`/clear`, a reseat, a resume, a new Home chat) back to `auto`.
    const resolved = withheld ? authority.withheldAsk() : authority.resolve(() => preference);
    const startingMode = withheld
      ? Object.freeze({ ...resolved, acceptanceNotice: acceptanceNoticeFor(stored) })
      : resolved;
    return Object.freeze({ loaded, startingMode, preference });
  };
  return Object.freeze({
    authority,
    homeDir: initial.homeDir,
    configPath: initial.globalConfigPath,
    configWriteDirectories: writeDirectories,
    read,
    inspectHttp: (cwd: string) => http.inspect(cwd),
    refreshHttp,
    observeHttp: (listener: () => void) => http.observe(listener),
    httpSuspended: () => http.suspended(),
    withdrawHttp: (domains: readonly string[]) => http.withdraw(domains),
    resolve: (cwd: string) => select(read(cwd)),
    forBuild(cwd: string, onIgnored?: PendingDomainNotice, refresh?: RefreshMode) {
      try {
        const build = refreshHttp(cwd, onIgnored);
        // Tool refresh must observe restrictions, but does not start a new
        // chat. An unrelated default may have been enabled by another process.
        const preference = startingModePreference(build.loaded);
        const selected =
          refresh === undefined ||
          (refresh === 'configured-auto' && authority.canStartAuto(preference))
            ? select(build.loaded)
            : { preference, startingMode: authority.withheldAsk() };
        return Object.freeze({
          ...build,
          ...selected,
          startingMode: Object.freeze({
            ...refreshToolMode(selected.startingMode, refresh),
            http: build.http,
            ignoredAddition: build.ignoredAddition,
          }),
        });
      } catch (error) {
        authority.revoke();
        throw error;
      }
    },
  });
}

export interface ChatModeSelection {
  readonly http?: ChatBuild['http'];
  readonly ignoredAddition?: boolean;
  readonly mode: ChatMode;
  readonly origin: 'configured' | 'explicit';
  readonly authority: StartingModeAuthority;
  /** Present when a configured `auto` start was not honoured for want of the current acceptance: the one transcript notice the chat shows. */
  readonly acceptanceNotice?: string | undefined;
}

/** A tool refresh keeps the current chat mode. A newly configured default
 * cannot turn a Plan or Ask chat into an unattended one during a rebuild. */
export type RefreshMode = ChatMode | 'configured-auto';
export function refreshToolMode(start: ChatModeSelection, mode?: RefreshMode): ChatModeSelection {
  if (mode === undefined || (start.mode === mode && mode !== 'auto')) return start;
  const { authority } = start;
  if (mode === 'configured-auto' && (start.mode === 'auto' || start.acceptanceNotice)) return start;
  const next =
    mode === 'configured-auto' || (mode === 'auto' && !authority.acceptance.reread())
      ? 'ask'
      : mode;
  return Object.freeze({
    ...authority.explicit(next),
    ...(next === 'ask' && (mode === 'configured-auto' || mode === 'auto')
      ? {
          acceptanceNotice: 'Auto is no longer available after refreshing tools. Using ask · /mode',
        }
      : {}),
    ...(start.http ? { http: start.http } : {}),
    ...(start.ignoredAddition ? { ignoredAddition: true } : {}),
  });
}

/** The notice of a configured `auto` start that was not honoured: never accepted, or accepted for an older text (ADR-0174 §3). */
export const STARTED_IN_ASK_NEVER = "Started in ask mode: accept auto's risks in /mode to use it.";
export const STARTED_IN_ASK_CHANGED =
  "Started in ask mode: auto's risks changed since you accepted them · /mode";
export function acceptanceNoticeFor(stored: unknown): string {
  // A stored version that is valid but not accepted is an OLDER one (the current text changed since); anything else was never accepted.
  return versionOf(stored) === undefined ? STARTED_IN_ASK_NEVER : STARTED_IN_ASK_CHANGED;
}

/** A non-auto global observation necessarily rules out effective auto at every repository layer. */
export function startingModeConfigObserver(authority: StartingModeAuthority): ConfigReadObserver {
  return Object.freeze({
    observed: (mode: ChatMode) => {
      if (mode !== 'auto') authority.revoke();
    },
    failed: () => authority.revoke(),
  });
}

/** One invocation owns this state, including every retained/pending/replacement host. */
export class StartingModeAuthority {
  readonly interactive: boolean;
  /** The live acceptance of `auto`'s risks, shared by every host of this invocation (ADR-0174 §3). */
  readonly acceptance: AutoAcceptance;
  /** A one-shot run started with `--mode auto`: not interactive, and still `auto` (ADR-0174 §3.5). Fixed for the invocation. */
  readonly unattendedAuto: boolean;
  private autoAdmitted: boolean;
  private revision = 0;

  constructor(
    interactive: boolean,
    initial: StartingModePreference,
    acceptance: AutoAcceptance = AUTO_NEVER_ACCEPTED,
    unattendedAuto = false,
  ) {
    this.interactive = interactive;
    this.acceptance = acceptance;
    this.unattendedAuto = !interactive && unattendedAuto;
    this.autoAdmitted =
      interactive &&
      initial.mode === 'auto' &&
      initial.source === 'global' &&
      initial.globalMode === 'auto';
  }

  revoke(): void {
    this.revision += 1;
    this.autoAdmitted = false;
  }

  get revocationRevision(): number {
    return this.revision;
  }

  observe(preference: StartingModePreference): void {
    if (preference.mode !== 'auto') this.revoke();
  }

  /** Called only after the trusted default picker publishes an explicitly confirmed auto choice. */
  admitConfirmedAutoDefault(expectedRevision: number): boolean {
    if (!this.interactive)
      throw new CliError(
        'invalid_invocation',
        'Starting mode settings require an interactive chat.',
      );
    if (expectedRevision !== this.revision) return false;
    this.autoAdmitted = true;
    return true;
  }

  canStartAuto(preference: StartingModePreference): boolean {
    return (
      this.autoAdmitted &&
      preference.source === 'global' &&
      preference.globalMode === 'auto' &&
      preference.mode === 'auto'
    );
  }

  /** Strict reloads never restore authority. A failed or narrower build revokes before construction. */
  resolve(read: () => StartingModePreference): ChatModeSelection {
    let preference: StartingModePreference;
    try {
      preference = read();
    } catch (error) {
      this.revoke();
      throw error;
    }
    this.observe(preference);
    if (!this.interactive) return this.selection('ask', 'configured');
    if (preference.mode === 'auto' && !this.canStartAuto(preference)) {
      this.revoke();
      throw new CliError(
        'invalid_invocation',
        'Starting auto mode is no longer admitted. Choose a mode explicitly or confirm the startup default.',
      );
    }
    return this.selection(preference.mode, 'configured');
  }

  /**
   * A configured `auto` start the acceptance does not yet cover: the chat starts in `ask`. The preference stands, so nothing is revoked; the
   * start becomes `auto` again once the record is accepted, and not before.
   */
  withheldAsk(): ChatModeSelection {
    return this.selection('ask', 'configured');
  }

  explicit(mode: ChatMode): ChatModeSelection {
    // Without a person only the one-shot run's own `auto` is honoured; every other non-interactive choice is `ask`.
    const honoured = this.interactive || (this.unattendedAuto && mode === 'auto');
    return this.selection(honoured ? mode : 'ask', 'explicit');
  }

  private selection(mode: ChatMode, origin: ChatModeSelection['origin']): ChatModeSelection {
    return Object.freeze({ mode, origin, authority: this });
  }

  assertDispatch(selection: ChatModeSelection, toolId: string): void {
    if (
      selection.authority !== this ||
      (selection.origin === 'configured' && selection.mode === 'auto' && !this.autoAdmitted)
    ) {
      throw new ToolDeniedByUserError(
        toolId,
        'user_rejected',
        'Starting auto mode was revoked; choose a current mode before another action.',
        { fatal: true }, // a revoked consent authority ends the turn; it is never fed back (ADR-0117 §1)
      );
    }
  }
}

// Core snapshots this exact hook per turn. Later UI mode changes create another hook,
// so they cannot reauthorize an earlier configured-auto turn at final dispatch.
const selections = new WeakMap<ConfirmActionHook, ChatModeSelection>();
const automatic = new WeakSet<ConfirmActionHook>();

/** Only the exact interactive mode hook can own a new network call. */
export function networkSelection(hook: ConfirmActionHook | undefined) {
  if (!hook || automatic.has(hook)) return undefined;
  return selections.get(hook);
}

export function bindStartingModePolicy(
  hook: ConfirmActionHook,
  selection: ChatModeSelection,
  automaticDelivery = false,
): void {
  if (selections.has(hook))
    throw new CliError('invalid_invocation', 'Chat mode policy was already bound.');
  selections.set(hook, selection);
  if (automaticDelivery) automatic.add(hook);
}

export function assertStartingModeDispatch(
  authority: StartingModeAuthority,
  hook: ConfirmActionHook | undefined,
  toolId: string,
  governed: ReadonlySet<string>,
): void {
  if (!governed.has(toolId)) return;
  const selection = hook === undefined ? undefined : selections.get(hook);
  if (selection === undefined)
    throw new ToolDeniedByUserError(
      toolId,
      'no_approval_hook',
      'Chat mode admission is unavailable.',
    );
  authority.assertDispatch(selection, toolId);
}
