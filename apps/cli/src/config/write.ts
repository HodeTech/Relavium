import { classified, incident } from '../diagnostics/source.js';
import { createHash, randomUUID } from 'node:crypto';
import {
  closeSync,
  fchmodSync,
  fstatSync,
  fsyncSync,
  linkSync,
  lstatSync,
  openSync,
  realpathSync,
  renameSync,
  unlinkSync,
  writeFileSync,
  type BigIntStats,
} from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';

import {
  CHAT_LIMITS,
  GlobalConfigSchema,
  McpServerRegistrationSchema,
  CHAT_LIMIT_KEYS,
  isChatLimitInBounds,
  mcpServerNamespace,
  normalizeChatHttpDomain,
  type ChatMode,
  type GlobalConfig,
  type LlmProviderId,
  type McpServerRegistration,
  type ChatLimitKey,
  type ReasoningEffort,
} from '@relavium/shared';
import { acquireProviderKeyClaim } from '@relavium/db';
import { parse as parseToml, stringify as stringifyToml } from 'smol-toml';
import type { ReviewedModelDeployment } from '@relavium/shared/provider-definition';
import type { ZodError } from 'zod';

import { CliError } from '../process/errors.js';
import {
  assertSafeNetworkEndpoint,
  McpBearerEndpointError,
  reviewableMcpBearerEndpoint,
} from '../mcp/endpoint.js';
import {
  readOperatorRegistrationImpact,
  withdrawOperatorRegistrationAttachments,
} from '../mcp/attachment-records.js';
import { hasUnsafeMcpRegistrationFields } from '../mcp/registration-field-safety.js';
import {
  advanceOperatorMcpRegistration,
  operatorMcpRegistrationVersion,
} from '../mcp/registration-version.js';
import {
  assertStateDirectory,
  assertStateFilePath,
  instructionStateDirectory,
  sameStateFileSnapshot,
  withStateFile,
  type InstructionStateDirectory,
} from '../instructions/owned-state.js';

import { ConfigError } from './errors.js';
import {
  formatZodError,
  loadRepositoryConfig,
  MAX_CONFIG_BYTES,
  parseConfigRevision,
  readConfigRevision,
  type ConfigRevision,
} from './load.js';
import {
  OPERATOR_SETTINGS,
  configuredSetting,
  settingId,
  settingValueFits,
  type OperatorSetting,
  type SettingValue,
} from './operator-settings.js';
import {
  canonicalProjectPath,
  ensureGlobalConfigDir,
  findProjectConfigDir,
  globalConfigDir,
} from './paths.js';
import {
  describeBudget,
  describeLiveWorkers,
  describeChatLimit,
  isBudgetKey,
  describeCompactionPreference,
  McpRegistrationCollisionError,
  resolveChatLimit,
  resolveChatStartingMode,
  resolveConfig,
} from './resolve.js';
import {
  guardPreferenceRestore,
  RetainedConfigRecoveryError,
  saveConfigRecovery,
  verifyPreferenceStage,
  type ConfigRecovery,
} from './recovery.js';

/**
 * The **first on-disk config WRITER** ([ADR-0063](../../../../docs/decisions/0063-cli-config-write-contract.md)) —
 * the sibling of the read-only [load.ts](./load.ts). It persists a user's chosen chat defaults to the **global**
 * `~/.relavium/config.toml` `[preferences]` block — `default_model` and (ADR-0066 §6) `reasoning_effort` — the
 * write targets for the `/models` picker (model + its effort sub-step) and the onboarding wizard. Every later writer
 * inherits this primitive, so its guarantees are enforced by construction, not by convention.
 *
 * Four load-bearing guarantees (the ADR-0063 contract; a security-reviewed surface):
 * 1. **Secret-free by construction.** The surface is a **typed setter** ({@link writeGlobalPreferences}, of which
 *    {@link writeGlobalDefaultModel} is a thin single-key wrapper) — never a generic `writeKey(k, v)` — so it can
 *    only ever set the three model preferences. Separate closed setters admit the two operator-state fields.
 *    There is no API-key
 *    field in the schema to write to (keys live only in the OS keychain, ADR-0006). And a schema-validation
 *    failure on the write path is reported through the **same value-free formatter** the loader uses
 *    ({@link formatZodError}) — never a raw `ZodError`, whose `.message` embeds the received value for several
 *    codes and could reach stderr — so the secret-free-error property survives future schema changes.
 * 2. **Atomic publication + qualified durability + owner-only.** The `0600` temp file is fsynced before rename;
 *    directory fsync is best effort after publication and its outcome is returned. Crash survival is not guaranteed.
 * 3. **Verified schema round-trip.** It merges onto the *validated* existing config, re-validates the whole
 *    object against the strict {@link GlobalConfigSchema} (ADR-0033), AND re-parses the emitted TOML text back
 *    through the schema BEFORE the rename — so "the written file re-parses cleanly on the next load" is a
 *    verified guarantee, not a trust-the-serializer assumption. On any failure `config.toml` is never touched.
 * 4. **No new dependency.** `smol-toml` is the ADR-0048 parser/serializer already in use; re-serialization drops
 *    comments/ordering (the documented ADR-0063 tradeoff for the global preference file — project/workspace files
 *    are never written by the tool).
 *
 * Two documented invariants / tradeoffs:
 * - **The error MESSAGE is the enforced value-free surface — not the `cause`.** A failure attaches the raw
 *   `ZodError`/`TomlError` as `cause` (as the sibling loader does) for debuggability. That cause *can* embed the
 *   attempted value, but the enforced surface is the value-free `ConfigError` **message** ({@link formatZodError}
 *   / static strings). No current renderer prints `.cause` — they print `err.stack`, which excludes it — so no
 *   value leaks today. A future verbose renderer MUST NOT dump `.cause` (e.g. `util.inspect(err, { depth: null })`)
 *   without re-establishing the value-free property here (mirrors the S5 `model-refresh.ts` "never read cause"
 *   stance, kept as a documented invariant here rather than dropping the debug-useful cause the loader also keeps).
 * - **Conditional publication (ADR-0172).** An observed stale revision refuses before rename. The final
 *   comparison and rename remain distinct operations, so this is not cross-process serialization.
 */

/** The typed set of global `[preferences]` a write MAY touch (ADR-0063 · ADR-0066 §6). Only non-secret keys —
 *  the typed setter can never reach an API-key field (there is none in the schema; keys live in the keychain). A
 *  field absent from the object is left UNCHANGED (a partial merge), so a model-only write never clears the effort. */
export interface GlobalPreferenceWrite {
  readonly defaultModel?: string;
  /** The provider serving {@link GlobalPreferenceWrite.defaultModel}, persisted so the next chat skips id inference
   *  (ADR-0059). The picker + wizard always write it TOGETHER with `defaultModel`; on its own it is still a real
   *  partial write (it updates just the provider, leaving the model unchanged), not a no-op. */
  readonly defaultProvider?: LlmProviderId;
  readonly defaultDeployment?: ReviewedModelDeployment;
  readonly reasoningEffort?: ReasoningEffort;
}

/**
 * Set one or more global `[preferences]` keys (`default_model` and/or `reasoning_effort`), preserving every other
 * config key. Reads + validates the existing config (an absent file ⇒ a fresh `{}`; a **malformed/invalid** existing
 * config throws a {@link ConfigError} rather than clobbering a file the user must fix), merges only the PROVIDED
 * keys (an absent field is left unchanged), re-validates, verifies the serialized text round-trips, and writes
 * atomically. `home` is injectable for tests.
 *
 * `targetPath` (the CLI `--config` override) writes to that **exact** file — the SAME file `loadResolvedConfig`
 * treats as "global" under `--config` — so a `/models` write, the picker's re-read, and the started chat session
 * all agree on ONE file (2.5.G S7). Absent ⇒ the canonical global `~/.relavium/config.toml` (its dir created
 * `0700`). Every ADR-0063 guarantee holds for either target: the temp lands BESIDE the target for an atomic
 * same-filesystem rename and is `0600` by construction, the schema round-trip runs, and the typed setter stays
 * secret-incapable (config holds no secrets, so an arbitrary `--config` dir's own mode is immaterial at rest).
 */
export interface PreparedConfigWrite {
  /** Whether the target existed when prepared and therefore needs a visible rewrite notice. */
  readonly rewriteNeeded: boolean;
  /** The original file has noncanonical formatting that this write would remove. */
  readonly reformats?: boolean;
  /**
   * The exact text {@link publish} writes, when it writes one (absent for a write that writes nothing). A caller that must later tell whether
   * the file still holds what IT wrote compares against this, never against a read-back after the rename, which another writer may already
   * have replaced (MVP-11 unit 6, SE-L2). Preferences only: a config never holds a key.
   */
  readonly text?: string;
  /** Canonical write target used by the preference restore, when there is something to publish. */
  readonly target?: string;
  /** Publish once admitted. The assertion may throw before mutation and immediately before rename. */
  publish(assertAdmitting?: () => void): ConfigWriteResult;
}

export interface ConfigWriteResult {
  readonly durability: 'confirmed' | 'unconfirmed';
  readonly recoveryPath?: string;
}

/** Host-owned evidence from the actual source read, before any preference update or publication. */
export interface ConfigReadObserver {
  readonly observed: (mode: ChatMode) => void;
  readonly failed: () => void;
}

/** Fixed, path-free refusal for an operator config target or claim that cannot be verified. */
export class ConfigWriteRefusedError extends CliError {
  readonly reason: 'unsafe_target' | 'symlink_target';
  constructor(reason: 'unsafe_target' | 'symlink_target' = 'unsafe_target') {
    super(
      'config_error',
      reason === 'symlink_target'
        ? 'Config is a symbolic link. Edit it manually or replace the link with a regular file.'
        : 'The operator config could not be written safely. Check the selected config and reload.',
    );
    this.reason = reason;
    this.name = 'ConfigWriteRefusedError';
  }
}

/** Reserve link-specific recovery for a confirmed final-component symlink. */
export class ConfigSymlinkError extends ConfigWriteRefusedError {
  constructor() {
    super('symlink_target');
    this.name = 'ConfigSymlinkError';
  }
}

export class ConfigRevisionChangedError extends ConfigError {
  constructor(target: string) {
    super(target, 'changed before writing; prepare the write again.');
  }
}

export class McpRegistrationCredentialFieldsError extends CliError {
  constructor() {
    super(
      'invalid_invocation',
      'Remove credential values from the registration. Use named MCP secret references for credentials.',
    );
  }
}

export class McpRegistrationRestrictedError extends ConfigError {
  readonly attachmentDisposition: 'suspended' | 'withdrawn';

  readonly autoWithdrawn: boolean;

  constructor(
    target: string,
    attachmentDisposition: 'suspended' | 'withdrawn',
    cause: unknown,
    autoWithdrawn = false,
  ) {
    super(
      target,
      'Registration save failed after MCP authority was ' + attachmentDisposition + '.',
      { cause },
    );
    this.attachmentDisposition = attachmentDisposition;
    this.autoWithdrawn = autoWithdrawn;
  }
}

export class ConfigWriteSizeError extends ConfigError {
  constructor(target: string) {
    super(target, `would exceed the ${MAX_CONFIG_BYTES}-byte config size limit.`);
  }
}

export class RepositoryConfigTargetError extends ConfigError {
  constructor(target: string) {
    super(
      target,
      'Choose a separate operator config file. Discovered repository layers are read-only.',
      {
        pathFree: true,
      },
    );
  }
}

export function writeGlobalPreferences(
  prefs: GlobalPreferenceWrite,
  home: string = homedir(),
  targetPath?: string,
): ConfigWriteResult {
  return prepareGlobalPreferences(prefs, home, targetPath).publish();
}

export function prepareGlobalPreferences(
  prefs: GlobalPreferenceWrite,
  home: string = homedir(),
  targetPath?: string,
  observer?: ConfigReadObserver,
  cwd?: string | readonly string[],
  assertCurrent?: () => void,
): PreparedConfigWrite {
  // An empty model request performs no I/O; confirmed describes the absence of a pending publication.
  if (
    prefs.defaultModel === undefined &&
    prefs.defaultProvider === undefined &&
    prefs.defaultDeployment === undefined &&
    prefs.reasoningEffort === undefined
  ) {
    return {
      rewriteNeeded: false,
      publish: (assertAdmitting) => {
        assertAdmitting?.();
        return { durability: 'confirmed' };
      },
    };
  }
  return preparePreferenceWrite(
    (existing) => {
      const next = { ...existing.preferences };
      if (prefs.defaultModel !== undefined) next.default_model = prefs.defaultModel;
      if (prefs.defaultProvider !== undefined) next.default_provider = prefs.defaultProvider;
      if (prefs.defaultDeployment !== undefined)
        next.default_model_deployment = prefs.defaultDeployment;
      else if (prefs.defaultModel !== undefined || prefs.defaultProvider !== undefined)
        delete next.default_model_deployment;
      if (prefs.reasoningEffort !== undefined) next.reasoning_effort = prefs.reasoningEffort;
      return next;
    },
    home,
    targetPath,
    observer,
    cwd,
    assertCurrent,
  );
}

type StandardConsent = NonNullable<
  NonNullable<GlobalConfig['preferences']>['standard_env_key_consent']
>;
type StandardProvider = keyof StandardConsent;
const STANDARD_NAMES: Required<StandardConsent> = {
  anthropic: 'ANTHROPIC_API_KEY',
  openai: 'OPENAI_API_KEY',
  gemini: 'GEMINI_API_KEY',
  deepseek: 'DEEPSEEK_API_KEY',
};

export function prepareStandardEnvKeyConsent(
  provider: StandardProvider,
  home: string = homedir(),
  targetPath?: string,
  observer?: ConfigReadObserver,
  cwd?: string,
): PreparedConfigWrite {
  return preparePreferenceWrite(
    (existing) => ({
      ...existing.preferences,
      standard_env_key_consent: {
        ...existing.preferences?.standard_env_key_consent,
        [provider]: STANDARD_NAMES[provider],
      },
    }),
    home,
    targetPath,
    observer,
    cwd,
  );
}

export function prepareKeychainUnavailableAcknowledged(
  value: boolean,
  home: string = homedir(),
  targetPath?: string,
  observer?: ConfigReadObserver,
  cwd?: string,
): PreparedConfigWrite {
  return preparePreferenceWrite(
    (existing) => ({ ...existing.preferences, keychain_unavailable_acknowledged: value }),
    home,
    targetPath,
    observer,
    cwd,
  );
}

/**
 * The remembered skip of the first-run provider setup (ADR-0146 §6, ruled 2026-11-24; operator-owned onboarding state, ADR-0112): a closed
 * setter that can write `first_run_setup_skipped = true` and nothing else. The Home publishes it through its visible-publication path, so a
 * hand-made config is rewritten only behind its disclosure; it carries no value the person typed.
 */
export function prepareFirstRunSetupSkipped(
  home: string = homedir(),
  targetPath?: string,
  observer?: ConfigReadObserver,
  cwd?: string,
): PreparedConfigWrite {
  return preparePreferenceWrite(
    (existing) => ({ ...existing.preferences, first_run_setup_skipped: true }),
    home,
    targetPath,
    observer,
    cwd,
  );
}

/** Closed operator-only setters; model-preference writers cannot select modes. */
export function prepareDefaultChatMode(
  mode: ChatMode,
  home: string = homedir(),
  targetPath?: string,
  observer?: ConfigReadObserver,
  cwd?: string | readonly string[],
): PreparedConfigWrite {
  return preparePreferenceWrite(
    (existing) => ({ ...existing.preferences, default_mode: mode }),
    home,
    targetPath,
    observer,
    cwd,
  );
}

/**
 * The acceptance of `auto`'s risks (ADR-0174 §3): a closed operator-only setter that can write `auto_risks_accepted = <version>` and nothing
 * else. `defaultMode`, when given, is written in the SAME publication (the startup-default path saves the acceptance and `default_mode = auto`
 * together, one write at one confirmation), so this path never leaves half of the pair behind. A file written before the acceptance existed may
 * still hold a startup `auto` without it: that start is held back and says so (ADR-0174 §3).
 */
export function prepareAutoRisksAccepted(
  version: number,
  home: string = homedir(),
  targetPath?: string,
  observer?: ConfigReadObserver,
  cwd?: string | readonly string[],
  defaultMode?: ChatMode,
): PreparedConfigWrite {
  if (!Number.isInteger(version) || version < 1)
    throw new CliError('invalid_invocation', 'The acceptance version is not valid.');
  return preparePreferenceWrite(
    (existing) => ({
      ...existing.preferences,
      // Never lowered: a newer build's record (a higher version) stays, so two installed builds never overwrite each other's.
      auto_risks_accepted: Math.max(version, existing.preferences?.auto_risks_accepted ?? 0),
      ...(defaultMode === undefined ? {} : { default_mode: defaultMode }),
    }),
    home,
    targetPath,
    observer,
    cwd,
  );
}

/** The withdrawal of the acceptance: removes `auto_risks_accepted` and touches no other key. Idempotent. */
export function prepareAutoRisksWithdrawn(
  home: string = homedir(),
  targetPath?: string,
  observer?: ConfigReadObserver,
  cwd?: string | readonly string[],
): PreparedConfigWrite {
  return preparePreferenceWrite(
    (existing) => {
      const rest = { ...existing.preferences };
      delete rest.auto_risks_accepted;
      return rest;
    },
    home,
    targetPath,
    observer,
    cwd,
  );
}

export function prepareChatModeHintShown(
  home: string = homedir(),
  targetPath?: string,
  observer?: ConfigReadObserver,
  cwd?: string | readonly string[],
): PreparedConfigWrite {
  return preparePreferenceWrite(
    (existing) => ({ ...existing.preferences, default_mode_hint_shown: true }),
    home,
    targetPath,
    observer,
    cwd,
  );
}

/** An integer enables a limit, null removes the operator preference, and omission leaves it alone. */
export type TurnLimitPreferencePatch = Readonly<Partial<Record<ChatLimitKey, number | null>>>;

export interface OperatorSettingWriteOptions {
  readonly cwd: string;
  /** A live session rechecks its directory identity at every use of
   * the reviewed spelling, including immediately before publication. */
  readonly preferenceDirectory?: () => string;
  readonly targetDirectories?: readonly string[];
  readonly home?: string;
  readonly configPath?: string;
  readonly observer?: ConfigReadObserver;
}

const DOMAIN_REFUSALS = {
  count: 'Choose between 1 and 128 domains.',
  invalid: 'Choose distinct exact DNS names.',
  duplicate: 'Already allowed. Review the saved domains.',
  limit: 'The global limit is 128 domains. Remove one before adding another.',
} as const;

/** Closed set of domain validation failures that a settings surface can explain. */
export class DomainWriteRefusedError extends CliError {
  readonly reason: keyof typeof DOMAIN_REFUSALS;
  constructor(reason: keyof typeof DOMAIN_REFUSALS) {
    super('invalid_invocation', DOMAIN_REFUSALS[reason]);
    this.reason = reason;
  }
}

/** One reviewed set, under the same revision and publication checks as Settings. */
export function prepareChatHttpDomains(
  action: 'add' | 'remove',
  input: readonly string[],
  options: OperatorSettingWriteOptions,
): CheckedConfigWrite & { readonly domains: readonly string[] } {
  const domains = new Set<string>();
  if (input.length === 0 || input.length > 128) throw new DomainWriteRefusedError('count');
  for (const value of input) {
    const host = normalizeChatHttpDomain(value);
    if (host === null || domains.has(host)) throw new DomainWriteRefusedError('invalid');
    domains.add(host);
  }
  const edit = prepareWrite(
    (existing) => {
      const next = new Set(existing.chat_http?.allowed_domains);
      for (const domain of domains) {
        if (action === 'add') {
          if (next.has(domain)) throw new DomainWriteRefusedError('duplicate');
          next.add(domain);
        } else if (!next.delete(domain))
          throw new ConfigRevisionChangedError(
            options.configPath ?? globalConfigPath(options.home ?? homedir()),
          );
      }
      if (next.size > 128) throw new DomainWriteRefusedError('limit');
      return { ...existing, chat_http: { allowed_domains: [...next] } };
    },
    options.home ?? homedir(),
    options.configPath,
    options.observer,
    (existing, candidate) => validateSettingContext(options, existing, candidate, []),
  );
  return { ...edit, domains: Object.freeze([...domains]) };
}

type WorkerLimit = ReturnType<typeof describeLiveWorkers>;

function sameWorkerLimit(a: WorkerLimit | undefined, b: WorkerLimit | undefined) {
  return (
    a?.ceiling === b?.ceiling &&
    a?.operatorSource === b?.operatorSource &&
    a?.repository === b?.repository &&
    a?.repositorySource === b?.repositorySource
  );
}

export interface PreparedOperatorSetting extends PreparedConfigWrite {
  readonly workers?: WorkerLimit;
  /** The effective operator value before this edit, read from the prepared revision. */
  readonly previous: SettingValue | undefined;
  readonly previousConfigured: SettingValue | undefined;
  readonly budget?: ReturnType<typeof describeBudget>;
}

interface PreferenceRemoval {
  readonly workers?: WorkerLimit;
  readonly warnOnly?: true;
  readonly row: OperatorSetting;
  readonly previous: SettingValue;
  readonly effective: SettingValue | undefined;
  readonly source: 'Default' | 'Project' | 'Workspace';
}

export interface PreparedPreferenceRestore extends PreparedConfigWrite {
  readonly removals: readonly PreferenceRemoval[];
}

/** Remove only saved keys exposed by the typed Settings editors (ADR-0173). */
export function preparePreferenceRestore(
  options: OperatorSettingWriteOptions,
): PreparedPreferenceRestore {
  const fields: { row: OperatorSetting; previous: SettingValue }[] = [];
  let removals: PreferenceRemoval[] | undefined;
  const prepared = prepareWrite(
    (existing) => {
      const candidate = { ...existing };
      for (const row of OPERATOR_SETTINGS) {
        const previous = configuredSetting(existing, row);
        if (previous === undefined) continue;
        const table: Record<string, unknown> = { ...candidate[row.table] };
        delete table[row.name];
        Object.assign(candidate, { [row.table]: table });
        fields.push({ row, previous });
      }
      return fields.length === 0 ? existing : candidate;
    },
    options.home ?? homedir(),
    options.configPath,
    options.observer,
    (existing, candidate) => {
      const { project, workspace } = validateSettingContext(
        options,
        existing,
        candidate,
        [],
        fields.some(({ row }) => isBudgetKey(row.name) || row.name === 'delegation_max_active')
          ? 'verify-budget'
          : undefined,
      );
      const next = fields.map(({ row, previous }): PreferenceRemoval => {
        const workers =
          row.name === 'delegation_max_active'
            ? describeLiveWorkers(project?.chat, workspace?.chat, candidate)
            : undefined;
        let policy;
        if (workers) policy = workers;
        else if (isBudgetKey(row.name))
          policy = describeBudget(row.name, project?.chat, workspace?.chat, candidate);
        else if (row.kind === 'count' && row.chatLimit !== undefined)
          policy = describeChatLimit(row.chatLimit, project?.chat, workspace?.chat, candidate);
        else if (row.name === 'auto_compact' || row.name === 'compact_threshold')
          policy = describeCompactionPreference(
            row.name,
            project?.chat,
            workspace?.chat,
            candidate,
          );
        return {
          row,
          previous,
          ...(workers ? { workers } : {}),
          effective: policy?.value ?? row.default,
          ...(policy && 'warnOnly' in policy && policy.warnOnly ? { warnOnly: true } : {}),
          source:
            policy?.source === 'Project' || policy?.source === 'Workspace'
              ? policy.source
              : 'Default',
        };
      });
      if (removals === undefined) removals = next;
      else if (
        removals.some(
          (row, index) =>
            !sameWorkerLimit(row.workers, next[index]?.workers) ||
            row.effective !== next[index]?.effective ||
            row.source !== next[index]?.source ||
            row.warnOnly !== next[index]?.warnOnly,
        )
      )
        throw new CliError(
          'invalid_invocation',
          'Repository settings changed. Review the reset again.',
        );
    },
    true,
  );
  return { ...prepared, removals: removals ?? [] };
}

/** The CLI registry is the allowlist. Neither an arbitrary table nor an arbitrary key reaches staging. */
export function prepareOperatorSetting(
  id: string,
  value: SettingValue | null,
  options: OperatorSettingWriteOptions,
): PreparedOperatorSetting {
  const row = OPERATOR_SETTINGS.find((candidate) => settingId(candidate) === id);
  if (row === undefined || (value !== null && !settingValueFits(row, value)))
    throw new CliError('invalid_invocation', 'Invalid operator setting or value.');

  let previous: SettingValue | undefined;
  let previousConfigured: SettingValue | undefined;
  let budget: ReturnType<typeof describeBudget> | undefined;
  let workers: WorkerLimit | undefined;
  const prepared = prepareWrite(
    (existing) => {
      const configured = configuredSetting(existing, row);
      previousConfigured = configured;
      previous = configured ?? row.default;
      if (value === null ? configured === undefined : previous === value) return existing;
      const table: Record<string, unknown> = { ...existing[row.table] };
      if (value === null) delete table[row.name];
      else table[row.name] = value;
      return { ...existing, [row.table]: table };
    },
    options.home ?? homedir(),
    options.configPath,
    options.observer,
    (existing, candidate) => {
      const { project, workspace } = validateSettingContext(
        options,
        existing,
        candidate,
        row.kind === 'count' && row.chatLimit !== undefined ? [row.chatLimit] : [],
        isBudgetKey(row.name) || row.name === 'delegation_max_active' ? 'verify-budget' : undefined,
      );
      if (row.name === 'delegation_max_active') {
        const next = describeLiveWorkers(project?.chat, workspace?.chat, candidate);
        if (workers && !sameWorkerLimit(workers, next))
          throw new CliError(
            'invalid_invocation',
            'Repository worker limit changed. Review and retry.',
          );
        workers = next;
        return;
      }
      if (!isBudgetKey(row.name)) return;
      const next = describeBudget(row.name, project?.chat, workspace?.chat, candidate);
      if (
        budget &&
        (budget.value !== next.value ||
          budget.source !== next.source ||
          budget.warnOnly !== next.warnOnly)
      )
        throw new CliError('invalid_invocation', 'Repository budget changed. Review and retry.');
      budget = next;
    },
  );
  return {
    ...prepared,
    previous,
    previousConfigured,
    ...(workers ? { workers } : {}),
    ...(budget ? { budget } : {}),
  };
}

/** Prepare one atomic save for the changed rows in the operator's turn-limit settings. */
export function prepareTurnLimitPreferences(
  patch: TurnLimitPreferencePatch,
  options: OperatorSettingWriteOptions,
): PreparedConfigWrite {
  const keys = CHAT_LIMIT_KEYS.filter((key) => Object.hasOwn(patch, key));
  if (keys.length !== Object.keys(patch).length)
    throw new CliError('invalid_invocation', 'Unknown turn-limit preference.');
  if (keys.length === 0) return prepareGlobalPreferences({});
  const home = options.home ?? homedir();
  return prepareWrite(
    (existing) => {
      const preferences = { ...existing.preferences };
      for (const key of keys) {
        const value = patch[key];
        if (value === null) delete preferences[key];
        else {
          const { min, max } = CHAT_LIMITS[key];
          if (typeof value !== 'number' || !isChatLimitInBounds(key, value))
            throw new CliError(
              'invalid_invocation',
              `${key} must be an integer from ${min} to ${max}.`,
            );
          preferences[key] = value;
        }
      }
      return { ...existing, preferences };
    },
    home,
    options.configPath,
    options.observer,
    (existing, candidate) => validateSettingContext(options, existing, candidate, keys),
  );
}

function validateSettingContext(
  options: OperatorSettingWriteOptions,
  existing: GlobalConfig,
  candidate: GlobalConfig,
  keys: readonly ChatLimitKey[],
  policy?: 'verify-budget',
): ReturnType<typeof loadRepositoryConfig> {
  let repository: ReturnType<typeof loadRepositoryConfig>;
  try {
    if (options.preferenceDirectory && options.preferenceDirectory() !== options.cwd)
      throw new CliError('invalid_invocation', 'Workspace changed. Review the settings again.');
    repository = loadRepositoryConfig(options.cwd, options.home ?? homedir(), policy);
  } catch (cause) {
    options.observer?.failed();
    throw cause;
  }
  const { project, workspace } = repository;
  assertOperatorTargetForDirectories(
    options.configPath,
    options.targetDirectories === undefined
      ? [options.cwd]
      : [options.cwd, ...options.targetDirectories],
    options.home ?? homedir(),
  );
  const mode = resolveChatStartingMode(project?.chat, workspace?.chat, existing);
  if (mode !== (existing.preferences?.default_mode ?? 'ask')) options.observer?.observed(mode);
  for (const key of keys) resolveChatLimit(key, project?.chat, workspace?.chat, candidate);
  return repository;
}

function assertOperatorTargetForDirectories(
  targetPath: string | undefined,
  directories: readonly string[],
  home: string,
): void {
  if (targetPath === undefined) return;
  const lookup = new Set(directories);
  for (const dir of directories) {
    const canonical = canonicalProjectPath(dir);
    if (canonical !== undefined) lookup.add(canonical);
  }
  for (const dir of lookup)
    assertSeparateOperatorTarget(targetPath, findProjectConfigDir(dir, home));
}

function assertSeparateOperatorTarget(targetPath?: string, projectConfigDir?: string): void {
  if (targetPath === undefined || projectConfigDir === undefined) return;
  const target = canonicalProjectPath(targetPath);
  const directory = canonicalProjectPath(projectConfigDir);
  const layerNames = ['project.toml', 'workspace.toml'];
  const layers = layerNames.map((name) => canonicalProjectPath(join(projectConfigDir, name)));
  // A nonexistent basename retains its spelling when its parents are
  // canonicalized. Reserve aliases accepted by case-insensitive and Win32 paths.
  const reservedName =
    target !== undefined &&
    dirname(target) === directory &&
    layerNames.includes(
      basename(target)
        .replace(/[. ]+$/u, '')
        .toLowerCase(),
    );
  if (target === undefined || directory === undefined || layers.includes(target) || reservedName) {
    throw new RepositoryConfigTargetError(targetPath);
  }
}

function readWriteTarget(target: string): ConfigRevision | undefined {
  try {
    const stats = lstatSync(target);
    if (stats.isSymbolicLink()) throw new ConfigSymlinkError();
  } catch (err) {
    if (err instanceof ConfigWriteRefusedError) throw err;
    if (typeof err === 'object' && err !== null && 'code' in err && err.code === 'ENOENT')
      return undefined;
    throw new ConfigError(target, 'could not be inspected for writing.', { cause: err });
  }
  return readConfigRevision(target, false, true);
}

function readForEdit(target: string) {
  try {
    const revision = readWriteTarget(target);
    const existing: GlobalConfig =
      revision === undefined ? {} : parseConfigRevision(target, GlobalConfigSchema, revision);
    return { revision, existing };
  } catch (cause) {
    throw classified(
      cause instanceof ConfigWriteRefusedError ? 'access_failed' : 'configuration_invalid',
      cause,
    );
  }
}
function sameRevision(a: ConfigRevision | undefined, b: ConfigRevision | undefined): boolean {
  if (a === undefined || b === undefined) return a === b;
  return (
    a.stat.dev === b.stat.dev &&
    a.stat.ino === b.stat.ino &&
    a.stat.mode === b.stat.mode &&
    a.stat.uid === b.stat.uid &&
    a.stat.gid === b.stat.gid &&
    a.bytes.equals(b.bytes)
  );
}

export type McpRegistrationChange =
  | { readonly action: 'add' | 'edit'; readonly registration: McpServerRegistration }
  | { readonly action: 'enable' | 'disable' | 'remove'; readonly name: string };

interface McpRegistrationWriteOptions {
  readonly home: string;
  readonly cwd: string;
  readonly configPath?: string;
  readonly ifRevision?: string;
}

const MCP_CONFIG_CLAIM = 'mcp-config-write.lock';

function describeMcpConfigRevision(revision: ConfigRevision | undefined): string {
  if (revision === undefined) return 'absent';
  const { dev, ino, mode, uid, gid } = revision.stat;
  return createHash('sha256')
    .update(`${dev}:${ino}:${mode}:${uid}:${gid}:`)
    .update(revision.bytes)
    .digest('hex');
}

export function inspectMcpConfigRevision(home: string): string {
  const folder = instructionStateDirectory(
    home,
    false,
    undefined,
    undefined,
    verifyPreferenceStage,
  );
  if (folder === undefined) return 'absent';
  const target = join(folder.path, 'config.toml');
  const revision = readWriteTarget(target);
  if (revision !== undefined) guardPreferenceRestore(target, revision.stat).verify();
  return describeMcpConfigRevision(revision);
}

export interface PreparedMcpRegistration extends PreparedConfigWrite {
  readonly revision: string;
  readonly previous: McpServerRegistration | undefined;
  readonly candidate: McpServerRegistration | undefined;
  readonly affected: ReturnType<typeof readOperatorRegistrationImpact>['affected'];
  readonly affectsDestination: boolean;
  readonly withdrawsAuto: boolean;
  readonly changed: boolean;
}

/** Compare and publish a closed MCP mutation in the canonical operator config only. */
export function prepareMcpRegistration(
  options: McpRegistrationWriteOptions,
  change: McpRegistrationChange,
): PreparedMcpRegistration {
  if (options.configPath !== undefined) throw new ConfigWriteRefusedError();
  const home = realpathSync.native(options.home);
  const homeIdentity = lstatSync(home, { bigint: true });
  const folder = instructionStateDirectory(
    home,
    false,
    undefined,
    undefined,
    verifyPreferenceStage,
  );
  const target = globalConfigPath(home);
  const before = folder === undefined ? undefined : readWriteTarget(target);
  const existing =
    before === undefined ? {} : parseConfigRevision(target, GlobalConfigSchema, before);
  const guard = before === undefined ? undefined : guardPreferenceRestore(target, before.stat);
  const revision = describeMcpConfigRevision(before);
  if (options.ifRevision !== undefined && options.ifRevision !== revision)
    throw new ConfigRevisionChangedError(target);
  const name = 'registration' in change ? change.registration.name : change.name;
  const rows = existing.mcp_servers ?? [];
  const matching = rows.filter((row) => row.name === name);
  if (matching.length > 1)
    throw new CliError(
      'invalid_invocation',
      'Duplicate operator names require manual config repair.',
    );
  const [previous] = matching;
  if ((change.action === 'add') === (previous !== undefined))
    throw new CliError(
      'invalid_invocation',
      change.action === 'add'
        ? 'An operator registration already uses that name.'
        : 'Choose a registration in the operator configuration.',
    );
  let candidate: McpServerRegistration | undefined;
  if ('registration' in change) {
    const fields = { ...change.registration };
    delete fields.disabled;
    const checked = McpServerRegistrationSchema.safeParse({
      ...fields,
      ...(previous?.disabled === undefined ? {} : { disabled: previous.disabled }),
    });
    if (!checked.success)
      throw new ConfigError(target, 'Invalid MCP connection fields.', { cause: checked.error });
    validateManagedMcpRegistration(checked.data);
    candidate = checked.data;
  } else if (change.action !== 'remove' && previous !== undefined) {
    candidate = { ...previous, disabled: change.action === 'disable' };
    if (change.action === 'enable') validateManagedMcpRegistration(candidate);
  }
  const registrations = rows.flatMap((row) =>
    row.name !== name ? [row] : candidate === undefined ? [] : [candidate],
  );
  if (previous === undefined && candidate !== undefined) registrations.push(candidate);
  const validated = validateForWrite({ ...existing, mcp_servers: registrations }, target);
  const validateEffective = () => {
    const { project, workspace } = loadRepositoryConfig(options.cwd, home);
    try {
      resolveConfig({ global: validated, project, workspace });
    } catch (error) {
      if (
        !(error instanceof McpRegistrationCollisionError) ||
        (change.action !== 'disable' && change.action !== 'remove')
      )
        throw error;
      try {
        resolveConfig({ global: existing, project, workspace });
      } catch (beforeError) {
        // A restrictive change can make progress even when another existing collision remains.
        if (beforeError instanceof McpRegistrationCollisionError) return;
        throw beforeError;
      }
      throw error;
    }
  };
  validateEffective();
  const text = stringifyToml(validated);
  verifyRoundTrips(text, target);
  const assertHome = () => {
    const current = lstatSync(home, { bigint: true });
    if (current.dev !== homeIdentity.dev || current.ino !== homeIdentity.ino)
      throw new ConfigWriteRefusedError();
  };
  const impact = () => readOperatorRegistrationImpact(home, name);
  const snapshot = ({ affected, destination }: ReturnType<typeof impact>) =>
    JSON.stringify([
      destination,
      affected
        .map(
          ({ subject, revision, payload, autoVersion }) =>
            [subject, revision, payload.decisionId, autoVersion] as const,
        )
        .sort(([left], [right]) => left.localeCompare(right)),
    ]);
  // A destination can be approved before any tool is attached. Both
  // decisions survive manual removal of the configuration row.
  const observed = impact();
  const { affected, destination } = observed;
  const hasDecisions = affected.length > 0 || destination !== undefined;
  const impacted = snapshot(observed);
  // An explicit disable also fences a manual disable. Restoring the
  // previous file must not bring the old generation back.
  const changed =
    change.action === 'disable' ||
    stringifyToml({ mcp_servers: previous === undefined ? [] : [previous] }) !==
      stringifyToml({ mcp_servers: candidate === undefined ? [] : [candidate] });
  const withdrawsAuto =
    changed && affected.some(({ autoState }) => autoState !== undefined && autoState !== 'off');
  // A shell dry run may be confirmed in a different process. Include the
  // dependent network decisions even when the config bytes have not changed.
  const reviewRevision =
    changed && hasDecisions
      ? revision +
        '.' +
        createHash('sha256')
          .update(
            JSON.stringify([
              'mcp-network-change-v1',
              name,
              revision,
              impacted,
              change.action,
              candidate ?? null,
            ]),
          )
          .digest('hex')
      : revision;
  let published = false;
  return {
    revision: reviewRevision,
    affected,
    affectsDestination: changed && destination !== undefined,
    withdrawsAuto,
    changed,
    previous,
    candidate,
    rewriteNeeded: before !== undefined,
    reformats: before !== undefined && !before.bytes.equals(Buffer.from(stringifyToml(existing))),
    text,
    target,
    publish(assertAdmitting = () => undefined) {
      if (published) throw new Error('Config write was already published.');
      assertHome();
      assertAdmitting();
      if (folder !== undefined) assertStateDirectory(folder);
      const verified = instructionStateDirectory(
        home,
        true,
        undefined,
        undefined,
        verifyPreferenceStage,
      );
      if (verified === undefined || verified.path !== dirname(target))
        throw new ConfigWriteRefusedError();
      const result = withMcpConfigClaim(verified, (verifyClaim) => {
        const admit = () => {
          validateEffective();
          assertAdmitting();
          assertHome();
          verifyClaim();
          guard?.verify();
          if (!sameRevision(before, readWriteTarget(target)))
            throw new ConfigRevisionChangedError(target);
        };
        admit();
        let withdrawn = false;
        let autoWithdrawn = false;
        // A manual removal can leave approvals even with no previous TOML
        // row. The generation marker belongs to the name in either case.
        const tracked = previous ?? (hasDecisions ? candidate : undefined);
        const prior = tracked && operatorMcpRegistrationVersion(home, tracked);
        try {
          return writeFileAtomic(
            verified.path,
            target,
            text,
            () => {
              admit();
              if (impacted !== snapshot(impact())) throw new ConfigRevisionChangedError(target);
              if (changed) advanceOperatorMcpRegistration(home, name, admit);
              if (change.action === 'remove') {
                withdrawOperatorRegistrationAttachments(home, name, admit);
                withdrawn = true;
              } else if (withdrawsAuto) {
                withdrawOperatorRegistrationAttachments(home, name, admit, 'auto');
              }
              autoWithdrawn = withdrawsAuto;
              admit();
            },
            verifyPreferenceStage,
            before === undefined ? 'create' : 'replace',
          );
        } catch (error) {
          if (
            withdrawn ||
            autoWithdrawn ||
            (tracked && operatorMcpRegistrationVersion(home, tracked) !== prior)
          )
            throw new McpRegistrationRestrictedError(
              target,
              withdrawn ? 'withdrawn' : 'suspended',
              error,
              autoWithdrawn,
            );
          throw error;
        }
      });
      published = true;
      return result;
    },
  };
}

function validateManagedMcpRegistration(registration: McpServerRegistration): void {
  const { url, transport, allow_local_endpoint: local } = registration;
  if (hasUnsafeMcpRegistrationFields(registration))
    throw new McpRegistrationCredentialFieldsError();
  validateManagedMcpBearer(registration);
  if (transport !== 'stdio' && url !== undefined)
    assertSafeNetworkEndpoint(
      mcpServerNamespace(registration.name),
      url,
      transport,
      local === true,
    );
}

function validateManagedMcpBearer(registration: McpServerRegistration): void {
  const { auth, transport, url, allow_local_endpoint: local } = registration;
  if (auth !== undefined && reviewableMcpBearerEndpoint(transport, url, local) === undefined)
    throw new McpBearerEndpointError();
}

function withMcpConfigClaim<T>(
  folder: InstructionStateDirectory,
  operation: (verifyClaim: () => void) => T,
): T {
  const snapshot = withStateFile(folder, MCP_CONFIG_CLAIM, 'append', ({ fd, path, stat }) => {
    verifyPreferenceStage(fd, path);
    if (stat.size !== 0n) throw new ConfigWriteRefusedError();
    return { path, stat };
  });
  if (snapshot === undefined) throw new ConfigWriteRefusedError();
  const claim = acquireProviderKeyClaim(snapshot.path, () => undefined);
  if (claim.kind !== 'held') throw new ConfigRevisionChangedError(join(folder.path, 'config.toml'));
  try {
    const verifyClaim = () => {
      const current = assertStateFilePath(folder, snapshot.path, snapshot.stat);
      if (!claim.held() || current.size !== 0n) throw new ConfigWriteRefusedError();
    };
    verifyClaim();
    return operation(verifyClaim);
  } finally {
    claim.close();
  }
}

/** Serialize operator registration edits and credential authority changes. */
export function withMcpOperatorClaim<T>(
  home: string,
  operation: (verify: () => void) => T,
  create = false,
): T {
  const folder = instructionStateDirectory(
    home,
    create,
    undefined,
    undefined,
    verifyPreferenceStage,
  );
  if (folder === undefined) throw new ConfigWriteRefusedError();
  return withMcpConfigClaim(folder, operation);
}

function preparePreferenceWrite(
  update: (existing: GlobalConfig) => NonNullable<GlobalConfig['preferences']>,
  home: string,
  targetPath?: string,
  observer?: ConfigReadObserver,
  cwd?: string | readonly string[],
  assertCurrent?: () => void,
): PreparedConfigWrite {
  const directories = typeof cwd === 'string' ? [cwd] : cwd;
  return prepareWrite(
    (existing) => ({ ...existing, preferences: update(existing) }),
    home,
    targetPath,
    observer,
    () => {
      if (targetPath !== undefined && directories !== undefined)
        assertOperatorTargetForDirectories(targetPath, directories, home);
      // Check the reviewed model and defaults against the prepared source
      // and again just before the final config revision check and rename.
      assertCurrent?.();
    },
  );
}

/** Check an edit before committing a dependent withdrawal. The atomic
 * publication still repeats all of its own checks before rename. */
interface CheckedConfigWrite extends PreparedConfigWrite {
  assertCurrent(): void;
}

function prepareWrite(
  update: (existing: GlobalConfig) => unknown,
  home: string,
  targetPath?: string,
  observer?: ConfigReadObserver,
  validateAtPublication?: (existing: GlobalConfig, candidate: GlobalConfig) => void,
  recoverOriginal = false,
): CheckedConfigWrite {
  const target = resolve(targetPath ?? globalConfigPath(home));
  const dir = dirname(target);
  // This precedes the loader and any creation or chmod, including for dangling links.
  let revision: ConfigRevision | undefined;
  let existing: GlobalConfig;
  try {
    ({ revision, existing } = readForEdit(target));
  } catch (cause) {
    if (!(cause instanceof ConfigWriteRefusedError)) observer?.failed();
    throw cause;
  }
  observer?.observed(existing.preferences?.default_mode ?? 'ask');
  const assertRevision = () => {
    let current: ConfigRevision | undefined;
    try {
      current = readWriteTarget(target);
    } catch (cause) {
      if (!(cause instanceof ConfigWriteRefusedError)) observer?.failed();
      throw classified(
        cause instanceof ConfigWriteRefusedError ? 'access_failed' : 'configuration_invalid',
        cause,
      );
    }
    if (sameRevision(revision, current)) return;
    if (observer !== undefined) {
      try {
        const mode =
          current === undefined
            ? 'ask'
            : (parseConfigRevision(target, GlobalConfigSchema, current).preferences?.default_mode ??
              'ask');
        observer.observed(mode);
      } catch {
        observer.failed();
      }
    }
    throw new ConfigRevisionChangedError(target);
  };
  const next = update(existing);
  if (next === existing) return { ...prepareGlobalPreferences({}), assertCurrent: assertRevision };
  const validated = validateForWrite(next, target);
  validateAtPublication?.(existing, validated);
  const text = stringifyToml(validated);
  verifyRoundTrips(text, target);
  let published = false;
  let recovery: ConfigRecovery | undefined;
  const original = recoverOriginal ? revision : undefined;
  const restoreTarget =
    original === undefined ? undefined : guardPreferenceRestore(target, original.stat);
  return {
    assertCurrent() {
      assertRevision();
      validateAtPublication?.(existing, validated);
    },
    rewriteNeeded: revision !== undefined,
    reformats:
      revision !== undefined && !revision.bytes.equals(Buffer.from(stringifyToml(existing))),
    text,
    ...(restoreTarget === undefined ? {} : { target: restoreTarget.target }),
    publish(assertAdmitting = () => {}) {
      if (published) throw new Error('Config write was already published.');
      assertAdmitting();
      assertRevision();
      if (restoreTarget !== undefined) restoreTarget.verify();
      else if (targetPath === undefined) {
        try {
          ensureGlobalConfigDir(home);
        } catch (err) {
          throw classified(
            'configuration_unsaved',
            new ConfigError(target, 'could not be written — its directory could not be created.', {
              cause: err,
            }),
          );
        }
      }
      const admit = () => {
        assertAdmitting();
        validateAtPublication?.(existing, validated);
        assertRevision();
      };
      let result: ConfigWriteResult;
      if (original === undefined || restoreTarget === undefined) {
        result = writeFileAtomic(dir, target, text, admit);
      } else {
        try {
          result = writeFileAtomic(
            dirname(restoreTarget.target),
            restoreTarget.target,
            text,
            () => {
              admit();
              recovery ??= saveConfigRecovery(home, original.bytes);
              admit();
              restoreTarget.verify();
              recovery.verify();
            },
            verifyPreferenceStage,
          );
        } catch (cause) {
          if (recovery === undefined) throw cause;
          recovery.verify();
          throw new RetainedConfigRecoveryError(recovery.path, cause);
        }
      }
      published = true;
      return recovery === undefined ? result : { ...result, recoveryPath: recovery.path };
    },
  };
}

/** Set the global `[preferences].default_model` (the common single-key write) — a thin wrapper over
 *  {@link writeGlobalPreferences}. Kept as the named setter the onboarding wizard + the non-effort callers use. */
export function writeGlobalDefaultModel(
  model: string,
  home: string = homedir(),
  targetPath?: string,
): ConfigWriteResult {
  return writeGlobalPreferences({ defaultModel: model }, home, targetPath);
}

/** Schema-validate the object to write, mapping a failure to the value-free {@link ConfigError} path. */
function validateForWrite(value: unknown, target: string): GlobalConfig {
  const result = GlobalConfigSchema.safeParse(value);
  if (!result.success) {
    throw configWriteError(target, result.error);
  }
  return result.data;
}

/** Prove the serialized TOML re-parses through the schema (ADR-0063 §3) — else refuse to write. */
function verifyRoundTrips(text: string, target: string): void {
  if (Buffer.byteLength(text, 'utf8') > MAX_CONFIG_BYTES) throw new ConfigWriteSizeError(target);
  let reparsed: unknown;
  try {
    reparsed = parseToml(text);
  } catch (err) {
    throw new ConfigError(target, 'could not be written — it serialized to invalid TOML.', {
      cause: err,
    });
  }
  const result = GlobalConfigSchema.safeParse(reparsed);
  if (!result.success) {
    throw configWriteError(target, result.error);
  }
}

/** A write-attributed {@link ConfigError} whose detail is the loader's **value-free** field-path reason. */
function configWriteError(target: string, error: ZodError): ConfigError {
  return new ConfigError(target, `could not be written — ${formatZodError(error)}.`, {
    cause: error,
  });
}

/**
 * Atomic file replace: write `text` to a unique temp in the SAME (`0700`) directory (so `rename` is atomic and
 * on the same filesystem), explicitly `0600` (never relying on an inherited directory mode — `ensureGlobalConfigDir`
 * `0700`s `~/.relavium/` itself, not necessarily its children), `fsync` for data durability, `rename` over the
 * target, then a best-effort parent-directory `fsync` so the rename (the directory-entry swap) is durable too. On
 * pre-publication failure the temp is best-effort removed and a typed {@link ConfigError} is thrown; admission
 * and refusal errors retain their identity. Directory-sync failure returns unconfirmed after publication.
 *
 * Exported ONLY as a test seam — for the fault-injection test that drives the catch path with a real failing
 * rename (a `target` that is an existing directory ⇒ `EISDIR`), verifying the temp is cleaned up and the fd is
 * not leaked. It is NOT part of the writer's public contract: it is a generic "replace this path with this text"
 * primitive with no schema, so the secret-incapability guarantee is a property of {@link writeGlobalPreferences}
 * (the typed setter), never of this helper. Do not call it to write arbitrary content.
 */
export function writeFileAtomic(
  dir: string,
  target: string,
  text: string,
  beforeRename?: () => void,
  checkStage?: (fd: number, path: string) => void,
  publication: 'replace' | 'create' = 'replace',
): ConfigWriteResult {
  const tmp = join(dir, `config.toml.${randomUUID()}.tmp`);
  let fd: number | undefined;
  let temporary: BigIntStats | undefined;
  let admissionFailed = false;
  try {
    fd = openSync(tmp, 'wx', 0o600); // `wx`: fail if it exists (the uuid makes a collision impossible); O_EXCL refuses a symlink
    temporary = fstatSync(fd, { bigint: true });
    checkStage?.(fd, tmp);
    writeFileSync(fd, text, 'utf8');
    fchmodSync(fd, 0o600); // owner-only, independent of umask
    fsyncSync(fd); // the temp is durably on disk before the rename
    const finished = fstatSync(fd, { bigint: true });
    closeSync(fd);
    fd = undefined;
    try {
      beforeRename?.();
    } catch (err) {
      admissionFailed = true;
      throw err;
    }
    const staged = lstatSync(tmp, { bigint: true });
    if (!staged.isFile() || staged.nlink !== 1n || !sameStateFileSnapshot(finished, staged))
      throw new ConfigRevisionChangedError(target);
    if (publication === 'create') {
      try {
        linkSync(tmp, target);
      } catch (error) {
        if (
          typeof error === 'object' &&
          error !== null &&
          'code' in error &&
          error.code === 'EEXIST'
        )
          throw new ConfigRevisionChangedError(target);
        throw error;
      }
      try {
        unlinkSync(tmp);
      } catch {
        // The target was already created and owns the same complete bytes.
        incident('configuration_uncertain');
        return { durability: 'unconfirmed' };
      }
    } else renameSync(tmp, target);
    const confirmed = fsyncDir(dir);
    if (!confirmed) incident('configuration_uncertain');
    return { durability: confirmed ? 'confirmed' : 'unconfirmed' };
  } catch (err) {
    if (fd !== undefined) {
      try {
        closeSync(fd);
      } catch {
        /* already failing — ignore a secondary close error */
      }
    }
    try {
      const staged = lstatSync(tmp, { bigint: true, throwIfNoEntry: false });
      if (temporary !== undefined && staged?.dev === temporary.dev && staged.ino === temporary.ino)
        unlinkSync(tmp);
    } catch {
      /* best-effort temp cleanup (it may never have been created) */
    }
    if (admissionFailed || err instanceof ConfigWriteRefusedError || err instanceof ConfigError)
      throw err;
    throw classified(
      'configuration_unsaved',
      new ConfigError(target, 'could not be written', { cause: err }),
    );
  }
}

/**
 * Best-effort directory fsync, returning false on failure after the rename has published the new file.
 * This must never throw or misreport an already published write as an untouched failure.
 */
function fsyncDir(dir: string): boolean {
  let dfd: number | undefined;
  try {
    dfd = openSync(dir, 'r');
    fsyncSync(dfd);
    return true;
  } catch {
    return false;
  } finally {
    if (dfd !== undefined) {
      try {
        closeSync(dfd);
      } catch {
        /* ignore */
      }
    }
  }
}

/** The global config path — exported for tests / callers that need to assert the write target. */
export function globalConfigPath(home: string = homedir()): string {
  return join(globalConfigDir(home), 'config.toml');
}
