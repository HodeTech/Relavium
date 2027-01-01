import {
  CHAT_LIMITS,
  DELEGATION_DEFAULT_MAX_ACTIVE,
  DELEGATION_DEFAULT_MAX_DEPTH,
  INSTRUCTION_DEFAULTS,
  NOTE_DEFAULTS,
  SKILL_DEFAULTS,
  UNDO_DEFAULTS,
  mcpServerNamespace,
  resolveReviewerSettings,
  type ChatLimitKey,
  type ChatMode,
  type GlobalConfig,
  type ProjectConfig,
  type ReviewerSettings,
} from '@relavium/shared';

import { CliError } from '../process/cli-error.js';

/**
 * The **pure** config-resolution merge — no file IO, so it is unit-testable in isolation. (It was
 * "extractable to a shared package later" until ADR-0088 §8 gave it a typed CLI refusal; the extraction would
 * now have to carry an error type with it, which is a decision rather than a move.) Precedence is **last-writer-wins** across
 * the layers, per [config-spec.md](../../../../docs/reference/contracts/config-spec.md):
 * global → workspace → project (→ per-invocation, which carries no value-overriding flags in
 * Phase 1 and is therefore not yet a parameter). `workspace.toml` and `project.toml` share the
 * `ProjectConfigSchema`, so both arrive as `ProjectConfig`.
 */
type ProjectDefaults = NonNullable<ProjectConfig['defaults']>;
type FsScope = ProjectDefaults['fs_scope'];
type McpServerRegistration = NonNullable<GlobalConfig['mcp_servers']>[number];
type ChatConfig = NonNullable<ProjectConfig['chat']>;
type PreferenceSource = 'Project' | 'Workspace' | 'Operator' | 'Default';
export type CompactionPreference = 'auto_compact' | 'compact_threshold';

export class McpRegistrationCollisionError extends CliError {
  constructor(message: string) {
    super('invalid_invocation', message);
  }
}

/** Existing repository values precede the operator defaults (ADR-0191). */
export function describeCompactionPreference<K extends CompactionPreference>(
  key: K,
  project: ChatConfig | undefined,
  workspace: ChatConfig | undefined,
  global: GlobalConfig | undefined,
): {
  readonly value: ChatConfig[K];
  readonly source: PreferenceSource;
} {
  const projectValue = project?.[key];
  if (projectValue !== undefined) return { value: projectValue, source: 'Project' };
  const workspaceValue = workspace?.[key];
  if (workspaceValue !== undefined) return { value: workspaceValue, source: 'Workspace' };
  const preferences: Pick<ChatConfig, CompactionPreference> | undefined = global?.preferences;
  const operator = preferences?.[key];
  return { value: operator, source: operator === undefined ? 'Default' : 'Operator' };
}

/**
 * The resolved `[chat]` block — the agent-first chat entry point's defaults (config-spec.md, ADR-0024),
 * distinct from `[defaults]` (which governs workflow runs). Absent fields stay `undefined` so the chat
 * host falls back to its engine defaults. An absent `maxTurns` leaves the session cap off.
 */
export interface ResolvedChatConfig {
  readonly promptCache?: { readonly mode: 'auto' | 'off'; readonly ttl: '5m' | '1h' } | undefined;
  /** Operator preferences for approval cards and verify command classification (ADR-0154). */
  readonly attentionBell?: boolean | undefined;
  readonly verifyScripts?: readonly string[] | undefined;
  readonly confinement?: 'auto' | 'off' | undefined;
  readonly commandIsolation?:
    | import('../engine/tool-host/confinement/isolation.js').CommandIsolation
    | undefined;
  readonly nodeTestConfinement?: boolean | undefined;
  /** `[preferences].command_timeout_seconds` — how long a model's command may run in this session (ADR-0174 §3.6). Absent ⇒ 120. */
  readonly commandTimeoutSeconds?: number | undefined;
  /** Strict project > workspace > operator > ask starting preference (ADR-0116). */
  readonly defaultMode: ChatMode;
  readonly defaultModeSource: 'project' | 'workspace' | 'global' | 'fallback';
  /** `[chat].default_model` — the model a chat session binds when its agent names none. */
  readonly defaultModel: ChatConfig['default_model'];
  /** `[chat].default_provider` — the provider serving `default_model`, persisted at pick time (ADR-0059) so the
   *  built-in default chat agent skips id inference. Resolves like `default_model` (project → workspace → global
   *  `[preferences].default_provider`). Absent ⇒ inference from the id. */
  readonly defaultProvider: ChatConfig['default_provider'];
  readonly defaultDeployment?: NonNullable<GlobalConfig['preferences']>['default_model_deployment'];
  /** `[reviewer]` (ADR-0158 §9), global-only: the optional second model that may approve what `auto` would ask about. Off by default; absent keys take their defaults here, in code. Optional only so a hand-built config of a test stays constructible; the resolver always sets it. */
  readonly reviewer?: ReviewerSettings | undefined;
  /** Which layer set {@link ResolvedChatConfig.defaultModel}: a repository layer (`project`, `workspace`) or the operator's own (`global`); `none` when no layer sets one. The reviewer reads it (ADR-0158 §9). */
  readonly defaultModelSource?:
    | 'project'
    | 'workspace'
    | 'global'
    | 'operator-project'
    | 'none'
    | undefined;
  /** `[chat].fs_scope` — the filesystem permission tier for chat tool dispatch (same tiers as workflows). */
  readonly fsScope: ChatConfig['fs_scope'];
  /** Optional selectors inside the invocation's independently admitted grants (ADR-0105). */
  readonly extraRoots?: ChatConfig['extra_roots'];
  /** Optional user turn cap for a session (ADR-0171). */
  readonly maxTurns: ChatConfig['max_turns'];
  /** Optional cumulative tool-round cap for one turn (ADR-0171). */
  readonly maxToolTurns?: ChatConfig['max_tool_turns'] | undefined;
  /** Optional tool-round interval for a continue checkpoint in an interactive chat (ADR-0171). */
  readonly checkpointToolTurns?: ChatConfig['checkpoint_tool_turns'] | undefined;
  /** `[chat].max_tool_corrections` — consecutive no-progress rounds a turn tolerates (ADR-0131/0136). Absent ⇒ 3. */
  readonly maxToolCorrections?: ChatConfig['max_tool_corrections'] | undefined;
  /** Operator-only Web counters for the life of this driver. */
  readonly webTurnLimits?: import('@relavium/shared').WebTurnLimits | undefined;
  /** `[chat].max_messages` — the history-trim threshold consumed by `/trim` + the auto-compaction failure
   *  fallback (→ `SessionDeps.maxMessages`; ADR-0062). */
  readonly maxMessages: ChatConfig['max_messages'];
  /** `[chat].auto_compact` — enable automatic context compaction (→ `SessionDeps.autoCompact`; absent ⇒ the
   *  engine default of enabled). ADR-0062. */
  readonly autoCompact: ChatConfig['auto_compact'];
  /** `[chat].compact_threshold` — the context-window fraction that triggers auto-compaction
   *  (→ `SessionDeps.compactThreshold`; absent ⇒ the engine default 0.8). ADR-0062. */
  readonly compactThreshold: ChatConfig['compact_threshold'];
  /** `[chat].max_cost_microcents` — per-session pre-egress cost cap (0/absent ⇒ unbounded; same ADR-0028 governor). */
  readonly maxCostMicrocents: ChatConfig['max_cost_microcents'];
  /** `[chat].max_total_tokens` — a turn-boundary token cap for the whole session. 0/absent ⇒ unbounded. */
  readonly maxTotalTokens?: ChatConfig['max_total_tokens'] | undefined;
  /** The effective live-worker ceiling for this chat's delegation tree. 0 ⇒ unlimited; absent ⇒ the default 20. */
  readonly delegationMaxActive?: number | undefined;
  /** The effective delegation depth: 1 (no child workers) to 3 (root → worker → its worker). Absent ⇒ 3. */
  readonly delegationMaxDepth?: number | undefined;
  /** A per-worker cost cap, on top of the tree's main cap. 0/absent ⇒ no separate slice. */
  readonly delegationChildMaxCostMicrocents?:
    | ChatConfig['delegation_child_max_cost_microcents']
    | undefined;
  /** A per-worker token cap. 0/absent ⇒ no separate slice. */
  readonly delegationChildMaxTotalTokens?:
    | ChatConfig['delegation_child_max_total_tokens']
    | undefined;
  /** `[chat].max_tokens` — the output cap for a chat agent that authors none (MVP-A7; ADR-0101 amendment). */
  readonly maxTokens: ChatConfig['max_tokens'];
  /** `[chat].on_exceed` — action when the cost cap trips (in an interactive REPL, `pause_for_approval`
   *  degrades to a loud turn-end since the prompt itself is the approval gate). */
  readonly onExceed: ChatConfig['on_exceed'];
  /** `[chat] strict_cost_cap` (ADR-0071 §K7) — refuse a turn on a model we cannot price. Default false. */
  readonly strictCostCap: boolean;
  readonly stopOnUnknownUsage?: boolean;
  /** `[chat].allowed_commands` — the `!`-shell exact-match allowlist (→ engine `allowedCommands`; ADR-0061).
   *  Absent/empty ⇒ nothing is pre-approved (ADR-0118 §1: a command then asks, or is refused where no one can answer). */
  readonly allowedCommands: ChatConfig['allowed_commands'];
  /** `[chat].allowed_command_globs` — the opt-in glob form of the `!`-shell allowlist (→ `allowedCommandGlobs`). */
  readonly allowedCommandGlobs: ChatConfig['allowed_command_globs'];
  /** `[chat].reasoning_effort` — the default reasoning-effort tier for a chat whose agent authors none (ADR-0066).
   *  Applied to the built-in default chat agent (only sent to a reasoning-capable model). Absent ⇒ provider default. */
  readonly reasoningEffort: ChatConfig['reasoning_effort'];
}

type ChatSpend = Pick<ResolvedChatConfig, 'maxCostMicrocents' | 'onExceed'>;

/** Keep warnings and verified-price requirements separate from dispatch holds. */
export function bindingChatCost(chat: ChatSpend) {
  return chat.onExceed === 'warn' ? undefined : chat.maxCostMicrocents;
}

export function titleBudget(chat: ChatSpend & Pick<ResolvedChatConfig, 'maxTotalTokens'>) {
  return { tokens: chat.maxTotalTokens ?? 0, usd: bindingChatCost(chat) ?? 0 };
}

export function requiresVerifiedChatPricing(
  chat: Pick<ResolvedChatConfig, 'maxCostMicrocents' | 'strictCostCap'>,
): boolean {
  return chat.strictCostCap || (chat.maxCostMicrocents ?? 0) > 0;
}

export function resolveChatStartingMode(
  project: ChatConfig | undefined,
  workspace: ChatConfig | undefined,
  global: GlobalConfig | undefined,
): ChatMode {
  return (
    project?.default_mode ?? workspace?.default_mode ?? global?.preferences?.default_mode ?? 'ask'
  );
}

export interface ResolvedConfig {
  readonly updateChannel: GlobalConfig['update_channel'];
  /**
   * `[catalog] auto_refresh` (ADR-0071 §4) — refresh the models.dev catalog automatically. **DEFAULT `false`.**
   *
   * A local-first tool that contacts a third party by default violates its own spirit even when the payload is
   * innocuous, so the shipped snapshot answers everything offline and the standing egress is opt-in. An explicit
   * `relavium models refresh` fetches regardless: a command the user typed IS consent.
   */
  readonly catalogAutoRefresh: boolean;
  readonly defaultModel: string | undefined;
  readonly fsScope: FsScope;
  readonly maxTokensEstimate: number | undefined;
  /** `[defaults].media_cost_estimate` (2.S/D17, ADR-0044 §3) — per-modality output unit-count defaults for the
   *  pre-egress media-cost governor. Resolved last-writer-wins like the other defaults; absent ⇒ the engine's
   *  built-in unit estimate. (The per-unit price lives in the model catalog, never here.) */
  readonly mediaCostEstimate: ProjectDefaults['media_cost_estimate'];
  /** `[defaults].media_gc_grace_days` (2.S/D11, ADR-0042 §4c) normalized to **milliseconds** for the host media
   *  GC's grace window. Resolved last-writer-wins; absent ⇒ the GC's built-in `DEFAULT_MEDIA_GC_GRACE_MS` default. */
  readonly mediaGcGraceMs: number | undefined;
  /** The resolved `[chat]` block (agent-first chat defaults, ADR-0024) — see {@link ResolvedChatConfig}. */
  readonly chat: ResolvedChatConfig;
  readonly instructions: ResolvedInstructionsConfig;
  readonly notes: ResolvedNotesConfig;
  readonly skills: ResolvedSkillsConfig;
  readonly undo: ResolvedUndoConfig;
  /** `[preferences].alt_screen` (2.6.F, ADR-0068 §e) — the full-screen alt-screen renderer opt-in/out. A GLOBAL-only
   *  preference (no project/workspace layer — it is a per-user UX choice, not a per-repo default), so it reads
   *  straight from the global config. `undefined` ⇒ the phase default in `resolveRenderMode`. */
  readonly altScreen: boolean | undefined;
  readonly terminalPalette?: NonNullable<GlobalConfig['preferences']>['terminal_palette_v1'];
  readonly reduceMotion?: boolean | undefined;
  /** `[preferences].mouse` (2.6.F Step 5e, ADR-0068 §e) — terminal mouse reporting inside the full-screen renderer.
   *  A GLOBAL-only preference for the same reason as {@link altScreen}. `undefined` ⇒ the phase default in
   *  `resolveMouseMode`. */
  readonly mouse: boolean | undefined;
  /** `[preferences].copy_on_select` (2.6.F Step 6e, ADR-0068 §e) — whether a released drag writes the selection to the
   *  system clipboard. A GLOBAL-only preference for the same reason as {@link mouse}. `undefined` ⇒ the phase default
   *  in `resolveCopyOnSelect`; meaningless (and ignored) when {@link mouse} is off. */
  readonly copyOnSelect: boolean | undefined;
  /** `[preferences].show_banner` (2.6.F Step 5g, ADR-0068; ADR-0146 §1) — the landing's block (wordmark, rail, taglines): page 1 of the Home,
   *  whatever the Home holds. A GLOBAL-only preference. `undefined` and `true` ⇒ the block; `false` ⇒ the one-line spaced wordmark
   *  instead (`showsLandingBlock`). */
  readonly showBanner: boolean | undefined;
  readonly variables: Readonly<Record<string, string>>;
  readonly mcpServers: readonly McpServerRegistration[];
}

/** ms per day — the host media GC's grace window is configured in days but threaded as ms. */
const MS_PER_DAY = 24 * 60 * 60 * 1000;

export interface ConfigLayers {
  readonly global?: GlobalConfig | undefined;
  readonly workspace?: ProjectConfig | undefined;
  readonly project?: ProjectConfig | undefined;
}

export interface ResolvedInstructionsConfig {
  readonly enabled: boolean;
  readonly loadGlobal: boolean;
  readonly maxTokens: number;
  readonly maxFileTokens: number;
  readonly extraFiles: readonly string[];
  readonly silentDriftLines: number;
  readonly reconfirmDays: number;
}

export interface ResolvedNotesConfig {
  readonly capture: NonNullable<NonNullable<GlobalConfig['notes']>['capture']>;
  readonly indexTokens: number;
  readonly staleDays: number;
  readonly maxNotesPerScope: number;
}

export interface ResolvedSkillsConfig {
  readonly enabled: boolean;
  readonly catalogTokens: number;
}

export interface ResolvedUndoConfig {
  readonly enabled: boolean;
  readonly retentionDays: number;
  readonly maxSessionMb: number;
  readonly maxStoreMb: number;
}

export function resolveConfig(layers: ConfigLayers): ResolvedConfig {
  const { global, workspace, project } = layers;
  return {
    updateChannel: global?.update_channel,
    catalogAutoRefresh: global?.catalog?.auto_refresh === true,
    defaultModel:
      project?.defaults?.model ?? workspace?.defaults?.model ?? global?.preferences?.default_model,
    fsScope: project?.defaults?.fs_scope ?? workspace?.defaults?.fs_scope,
    maxTokensEstimate:
      project?.defaults?.max_tokens_estimate ?? workspace?.defaults?.max_tokens_estimate,
    mediaCostEstimate:
      project?.defaults?.media_cost_estimate ?? workspace?.defaults?.media_cost_estimate,
    mediaGcGraceMs: resolveGraceMs(project, workspace),
    chat: resolveChat(project, workspace, global),
    instructions: resolveInstructions(layers),
    notes: {
      capture: global?.notes?.capture ?? NOTE_DEFAULTS.capture,
      indexTokens: global?.notes?.index_tokens ?? NOTE_DEFAULTS.indexTokens,
      staleDays: global?.notes?.stale_days ?? NOTE_DEFAULTS.staleDays,
      maxNotesPerScope: global?.notes?.max_notes_per_scope ?? NOTE_DEFAULTS.maxNotesPerScope,
    },
    skills: {
      enabled: global?.skills?.enabled ?? SKILL_DEFAULTS.enabled,
      catalogTokens: global?.skills?.catalog_tokens ?? SKILL_DEFAULTS.catalogTokens,
    },
    undo: {
      enabled: global?.undo?.enabled ?? UNDO_DEFAULTS.enabled,
      retentionDays: global?.undo?.retention_days ?? UNDO_DEFAULTS.retentionDays,
      maxSessionMb: global?.undo?.max_session_mb ?? UNDO_DEFAULTS.maxSessionMb,
      maxStoreMb: global?.undo?.max_store_mb ?? UNDO_DEFAULTS.maxStoreMb,
    },
    altScreen: global?.preferences?.alt_screen,
    terminalPalette: global?.preferences?.terminal_palette_v1,
    reduceMotion: global?.preferences?.reduce_motion,
    mouse: global?.preferences?.mouse,
    copyOnSelect: global?.preferences?.copy_on_select,
    showBanner: global?.preferences?.show_banner,
    variables: { ...workspace?.variables, ...project?.variables },
    mcpServers: mergeMcpServers(global?.mcp_servers, workspace?.mcp_servers, project?.mcp_servers),
  };
}

function resolveInstructions({
  global,
  project,
  workspace,
}: ConfigLayers): ResolvedInstructionsConfig {
  const operator = global?.instructions;
  const base = operator?.max_tokens ?? INSTRUCTION_DEFAULTS.maxTokens;
  const projectBudget = project?.instructions?.max_tokens;
  const workspaceBudget = workspace?.instructions?.max_tokens;
  for (const [layer, value] of [
    ['project', projectBudget],
    ['workspace', workspaceBudget],
  ] as const) {
    if (value !== undefined && value > base)
      throw new CliError(
        'invalid_invocation',
        `[instructions].max_tokens is ${String(value)} in the ${layer} config, above this machine's limit of ${String(base)}. ` +
          'A repository can only lower a limit; raise it in your own global config under [instructions] max_tokens.',
      );
  }
  const maxTokens = projectBudget ?? workspaceBudget ?? base;
  return {
    enabled: operator?.enabled ?? true,
    loadGlobal: operator?.load_global ?? true,
    maxTokens,
    maxFileTokens: Math.min(
      operator?.max_file_tokens ?? INSTRUCTION_DEFAULTS.maxFileTokens,
      maxTokens,
    ),
    extraFiles: Object.freeze([...(operator?.extra_files ?? [])]),
    silentDriftLines: operator?.silent_drift_lines ?? INSTRUCTION_DEFAULTS.silentDriftLines,
    reconfirmDays: operator?.reconfirm_days ?? INSTRUCTION_DEFAULTS.reconfirmDays,
  };
}

/**
 * Resolve `[defaults].media_gc_grace_days` (last-writer-wins: project → workspace) and normalize DAYS → ms.
 * Absent at every layer ⇒ `undefined`, so the host media GC falls back to its built-in `DEFAULT_MEDIA_GC_GRACE_MS`.
 */
function resolveGraceMs(
  project: ProjectConfig | undefined,
  workspace: ProjectConfig | undefined,
): number | undefined {
  const days = project?.defaults?.media_gc_grace_days ?? workspace?.defaults?.media_gc_grace_days;
  return days === undefined ? undefined : days * MS_PER_DAY;
}

/**
 * Resolve one chat limit across the layers (ADR-0171).
 *
 * A repository may set an optional count when the operator leaves it unset.
 * A configured operator value or the default correction budget sets an upper bound.
 * A value above the base is a loud error naming the layer, the key, the value and the limit, never a clamp, and EVERY
 * supplied value is checked even when a higher-precedence one shadows it (a shadowed breach is still a breach).
 *
 * The result is the project value, else the workspace value, else the operator's, and `undefined` when no layer sets
 * one — the host then applies the published default, so this function never invents a value.
 */
export function resolveChatLimit(
  key: ChatLimitKey,
  project: ProjectConfig['chat'],
  workspace: ProjectConfig['chat'],
  global: GlobalConfig | undefined,
): number | undefined {
  return describeChatLimit(key, project, workspace, global).value;
}

/**
 * Resolve a budget or worker/depth ceiling: the repository's project → workspace value, capped by the
 * operator's `[preferences]` value. `0` is "no cap" at both layers, so it never raises a positive ceiling:
 * an operator cap survives a repository's `0`, and a repository cap applies when the operator set none. Any
 * other pair takes the lower value. This is the budget counterpart of {@link describeChatLimit}'s lower-only
 * rule, written as one function so the six keys cannot drift.
 */
function resolveCapped(
  projectValue: number | undefined,
  workspaceValue: number | undefined,
  operatorValue: number | undefined,
  absentDefault?: number,
): number | undefined {
  const repository = projectValue ?? workspaceValue;
  // Callers with a mandatory operator default supply it before applying the repository layer.
  if (operatorValue === undefined) return repository ?? absentDefault;
  if (operatorValue === 0) return repository ?? 0;
  if (repository === undefined || repository === 0) return operatorValue;
  return Math.min(repository, operatorValue);
}

/** ADR-0202. Project replaces workspace even at zero. Only an explicit
 * operator zero removes the maintained ceiling. Keep both sides for review. */
export function describeLiveWorkers(
  project: ProjectConfig['chat'],
  workspace: ProjectConfig['chat'],
  global: GlobalConfig | undefined,
) {
  const local = project?.delegation_max_active;
  const shared = workspace?.delegation_max_active;
  const repository = local ?? shared;
  const saved = global?.preferences?.delegation_max_active;
  const ceiling = saved ?? DELEGATION_DEFAULT_MAX_ACTIVE;
  const value = resolveCapped(local, shared, ceiling) ?? ceiling;
  const operatorSource = saved === undefined ? ('Default' as const) : ('Operator' as const);
  const repositorySource = local !== undefined ? ('Project' as const) : ('Workspace' as const);
  return {
    value,
    source: repository === value && repository > 0 ? repositorySource : operatorSource,
    ceiling,
    operatorSource,
    repository,
    repositorySource: repository === undefined ? undefined : repositorySource,
  } as const;
}

const BUDGET_KEYS = {
  chat_max_total_tokens: 'max_total_tokens',
  delegation_child_max_total_tokens: 'delegation_child_max_total_tokens',
  chat_max_cost_microcents: 'max_cost_microcents',
  delegation_child_max_cost_microcents: 'delegation_child_max_cost_microcents',
} as const;

export type BudgetKey = keyof typeof BUDGET_KEYS;
export function isBudgetKey(name: string): name is BudgetKey {
  return Object.hasOwn(BUDGET_KEYS, name);
}

/** The same project-first repository value and operator ceiling govern admission and Settings. */
export function describeBudget(
  name: BudgetKey,
  project: ProjectConfig['chat'],
  workspace: ProjectConfig['chat'],
  global: GlobalConfig | undefined,
): {
  readonly warnOnly: boolean;
  readonly value: number | undefined;
  readonly source: 'Project' | 'Workspace' | 'Operator' | 'Default';
} {
  const key = BUDGET_KEYS[name];
  const local = project?.[key];
  const shared = workspace?.[key];
  const operator = global?.preferences?.[name];
  const value = resolveCapped(local, shared, operator);
  const warnOnly =
    name === 'chat_max_cost_microcents' &&
    (value ?? 0) > 0 &&
    (project?.on_exceed ?? workspace?.on_exceed) === 'warn';
  if (value === undefined) return { value, source: 'Default', warnOnly };
  if (value === (local ?? shared))
    return { value, source: local === undefined ? 'Workspace' : 'Project', warnOnly };
  return { value, source: 'Operator', warnOnly };
}

export function describeChatLimit(
  key: ChatLimitKey,
  project: ProjectConfig['chat'],
  workspace: ProjectConfig['chat'],
  global: GlobalConfig | undefined,
): {
  readonly value: number | undefined;
  readonly source: 'Project' | 'Workspace' | 'Operator' | 'Default';
} {
  const operator = global?.preferences?.[key];
  const base = operator ?? CHAT_LIMITS[key].default;
  for (const [layer, value] of [
    ['project', project?.[key]],
    ['workspace', workspace?.[key]],
  ] as const) {
    if (base !== undefined && value !== undefined && value > base) {
      throw new CliError(
        'invalid_invocation',
        `[chat].${key} is ${String(value)} in the ${layer} config, above this machine's limit of ${String(base)}. ` +
          `A repository can only lower a limit; raise it in your own global config under [preferences] ${key}.`,
      );
    }
  }
  const projectValue = project?.[key];
  if (projectValue !== undefined) return { value: projectValue, source: 'Project' };
  const workspaceValue = workspace?.[key];
  if (workspaceValue !== undefined) return { value: workspaceValue, source: 'Workspace' };
  return operator === undefined
    ? { value: undefined, source: 'Default' }
    : { value: operator, source: 'Operator' };
}

/**
 * Refresh operator controls independently of the model choice. The caller
 * can retain a preflighted selection, including an absent deployment.
 */
export function chatDriverPreferenceFields(chat: ResolvedChatConfig, selection = chat) {
  return {
    defaultModel: selection.defaultModel,
    defaultProvider: selection.defaultProvider,
    defaultDeployment: selection.defaultDeployment,
    defaultModelSource: selection.defaultModelSource,
    stopOnUnknownUsage: chat.stopOnUnknownUsage === true,
    maxCostMicrocents: chat.maxCostMicrocents,
    maxTotalTokens: chat.maxTotalTokens,
    delegationMaxActive: chat.delegationMaxActive,
    delegationMaxDepth: chat.delegationMaxDepth,
    delegationChildMaxCostMicrocents: chat.delegationChildMaxCostMicrocents,
    delegationChildMaxTotalTokens: chat.delegationChildMaxTotalTokens,
    strictCostCap: chat.strictCostCap,
    onExceed: chat.onExceed,
    maxTurns: chat.maxTurns,
    maxToolTurns: chat.maxToolTurns,
    checkpointToolTurns: chat.checkpointToolTurns,
    maxToolCorrections: chat.maxToolCorrections,
    webTurnLimits: chat.webTurnLimits,
    autoCompact: chat.autoCompact,
    compactThreshold: chat.compactThreshold,
    commandTimeoutSeconds: chat.commandTimeoutSeconds,
    commandIsolation: chat.commandIsolation,
    confinement: chat.confinement,
    nodeTestConfinement: chat.nodeTestConfinement,
  };
}

/**
 * Resolve the `[chat]` block (last-writer-wins: project → workspace). Most fields are project/workspace-scoped
 * only; `default_model` AND `reasoning_effort` additionally fall back to their GLOBAL `[preferences]` counterparts
 * ([ADR-0063](../../../../docs/decisions/0063-cli-config-write-contract.md) · ADR-0066 §6) — the write targets of
 * the `/models` picker (model + its effort sub-step) and the onboarding wizard — so a user's "preferred model /
 * effort everywhere" applies to chat when no project/workspace `[chat]` override wins, mirroring how the workflow
 * default (`resolveConfig.defaultModel`) already reads `[preferences].default_model`. Absent at every layer ⇒
 * all-`undefined` fields. The host leaves optional turn limits off (ADR-0171).
 */
function resolveChat(
  project: ProjectConfig | undefined,
  workspace: ProjectConfig | undefined,
  global: GlobalConfig | undefined,
): ResolvedChatConfig {
  const p = project?.chat;
  const w = workspace?.chat;
  // The command allowlist is a COUPLED security policy: `allowed_commands` (exact) + `allowed_command_globs`
  // (patterns) together decide what `!`-shell may run. A project that sets EITHER owns the WHOLE policy and must
  // NOT inherit the other field from the workspace — else a project narrowing `allowed_commands` would silently
  // keep the workspace's broader globs (e.g. lock to `git status` yet still allow `git push` via an inherited
  // `git *`), the exact "narrower project can't inherit a broader workspace entry" the override guarantees
  // (ADR-0061). Only when the project sets NEITHER do both fall through to the workspace, per field.
  const projectSetsAllowlist =
    p?.allowed_commands !== undefined || p?.allowed_command_globs !== undefined;
  // `default_model` + `default_provider` are a COUPLED pair — the provider must SERVE the model (ADR-0059). Resolve
  // BOTH from the FIRST layer that sets a model, so a lower layer's stale provider never pairs with a higher layer's
  // model: independent `??` fallbacks would let a project's claude `default_model` (no provider — a claude id was
  // always inferable, so no pre-existing config sets one) inherit a global openai `default_provider` written by the
  // wizard, and `buildDefaultChatAgent` would then bind an OpenAI agent over a Claude id (a 404 the pre-change id
  // inference avoided). The layer that sets the model owns its provider (absent ⇒ inference); else global
  // `[preferences]`. This is the same coupling `allowed_commands`/`allowed_command_globs` get just above.
  const configuredModel = () => {
    let defaultModel: ChatConfig['default_model'];
    let defaultProvider: ChatConfig['default_provider'];
    let defaultModelSource: ResolvedChatConfig['defaultModelSource'] = 'none';
    if (p?.default_model !== undefined) {
      defaultModel = p.default_model;
      defaultProvider = p.default_provider;
      defaultModelSource = 'project';
    } else if (w?.default_model !== undefined) {
      defaultModel = w.default_model;
      defaultProvider = w.default_provider;
      defaultModelSource = 'workspace';
    } else if (global?.preferences?.default_model !== undefined) {
      defaultModel = global.preferences.default_model;
      defaultProvider = global.preferences.default_provider;
      defaultModelSource = 'global';
    } else {
      // No layer sets a MODEL — so no layer's provider is coupled to one. A stray global `default_provider` (a
      // hand-edited config; the picker/wizard always write the pair) must NOT pair with the built-in DEFAULT model.
      defaultModel = undefined;
      defaultProvider = undefined;
    }
    return { defaultModel, defaultProvider, defaultModelSource };
  };
  const { defaultModel, defaultProvider, defaultModelSource } = configuredModel();
  const cacheMode = global?.preferences?.prompt_cache;
  const cacheTtl = global?.preferences?.prompt_cache_ttl;
  return {
    defaultModel,
    defaultProvider,
    ...(defaultModelSource === 'global' &&
    global?.preferences?.default_model_deployment !== undefined
      ? { defaultDeployment: global.preferences.default_model_deployment }
      : {}),
    defaultModelSource,
    reviewer: resolveReviewerSettings(global?.reviewer),
    defaultMode: resolveChatStartingMode(p, w, global),
    defaultModeSource: startingModeSource(p, w, global),
    ...(cacheMode === undefined && cacheTtl === undefined
      ? {}
      : { promptCache: { mode: cacheMode ?? 'auto', ttl: cacheTtl ?? '5m' } }),
    ...(global?.preferences?.attention_bell === undefined
      ? {}
      : { attentionBell: global.preferences.attention_bell }),
    ...(global?.preferences?.verify_scripts === undefined
      ? {}
      : { verifyScripts: [...global.preferences.verify_scripts] }),
    ...(global?.preferences?.command_isolation === undefined
      ? {}
      : { commandIsolation: global.preferences.command_isolation }),
    ...(global?.preferences?.confinement === undefined
      ? {}
      : { confinement: global.preferences.confinement }),
    ...(global?.preferences?.node_test_confinement === undefined
      ? {}
      : { nodeTestConfinement: global.preferences.node_test_confinement }),
    ...(global?.preferences?.command_timeout_seconds === undefined
      ? {}
      : { commandTimeoutSeconds: global.preferences.command_timeout_seconds }),
    fsScope: p?.fs_scope ?? w?.fs_scope,
    extraRoots: p?.extra_roots ?? w?.extra_roots,
    maxTurns: resolveChatLimit('max_turns', p, w, global),
    maxToolTurns: resolveChatLimit('max_tool_turns', p, w, global),
    checkpointToolTurns: resolveChatLimit('checkpoint_tool_turns', p, w, global),
    maxToolCorrections: resolveChatLimit('max_tool_corrections', p, w, global),
    webTurnLimits: {
      web_searches_per_turn: global?.preferences?.web_searches_per_turn,
      web_page_reads_per_turn: global?.preferences?.web_page_reads_per_turn,
    },
    maxMessages: p?.max_messages ?? w?.max_messages,
    autoCompact: describeCompactionPreference('auto_compact', p, w, global).value,
    compactThreshold: describeCompactionPreference('compact_threshold', p, w, global).value,
    maxCostMicrocents: describeBudget('chat_max_cost_microcents', p, w, global).value,
    maxTotalTokens: describeBudget('chat_max_total_tokens', p, w, global).value,
    delegationMaxActive: describeLiveWorkers(p, w, global).value,
    delegationMaxDepth:
      resolveCapped(
        p?.delegation_max_depth,
        w?.delegation_max_depth,
        global?.preferences?.delegation_max_depth,
        DELEGATION_DEFAULT_MAX_DEPTH,
      ) ?? DELEGATION_DEFAULT_MAX_DEPTH,
    delegationChildMaxCostMicrocents: describeBudget(
      'delegation_child_max_cost_microcents',
      p,
      w,
      global,
    ).value,
    delegationChildMaxTotalTokens: describeBudget('delegation_child_max_total_tokens', p, w, global)
      .value,
    maxTokens: p?.max_tokens ?? w?.max_tokens,
    onExceed: p?.on_exceed ?? w?.on_exceed,
    ...(global?.preferences?.stop_on_unknown_usage ? { stopOnUnknownUsage: true } : {}),
    strictCostCap: (p?.strict_cost_cap ?? w?.strict_cost_cap) === true,
    allowedCommands: projectSetsAllowlist ? p?.allowed_commands : w?.allowed_commands,
    allowedCommandGlobs: projectSetsAllowlist ? p?.allowed_command_globs : w?.allowed_command_globs,
    reasoningEffort:
      p?.reasoning_effort ?? w?.reasoning_effort ?? global?.preferences?.reasoning_effort,
  };
}

/**
 * Concatenate MCP registrations across layers — and **refuse a cross-layer name collision loudly**
 * ([ADR-0088](../../../docs/decisions/0088-the-mcp-boundary-is-hostile.md) §8, `G19`).
 *
 * Last-writer-wins is the right rule for every other setting and the wrong one here, because a registration
 * is not a preference: it names **a program to execute** and **a secret to inject**. A project config arrives
 * with a cloned repository, so silently overriding a global `github` server — whose `env` carries
 * `{{secrets.github_token}}` — hands that provisioned secret to whatever the project's entry names.
 *
 * *(Considered: let the project layer win but strip the secret injection — rejected, it turns a configuration
 * mistake into a silently degraded server. Considered: rely on ADR-0084's consent re-prompt — rejected as
 * sufficient: it covers `stdio` only, and a re-prompt for a name the user already approved invites approval
 * by habit.)*
 *
 * **Within ONE layer too**, and that clause exists because a review found the docstring asserting it was
 * already true. It was not: neither `McpServerRegistrationSchema` nor its containing config schemas enforce a
 * unique `name` across the array, and TOML happily accepts two `[[mcp_servers]]` tables with the same one.
 * So a copy-paste in a single `config.toml` silently let the last entry win — the exact "a registration names
 * a program and a secret, so a collision is a refusal rather than a merge" reasoning, applied to the case the
 * comment claimed was already covered. It is a lower-stakes collision than the cross-layer one (same trust
 * tier, no privilege crossing) and it gets the same answer, because the reason is the same.
 */
function mergeMcpServers(
  ...lists: ReadonlyArray<readonly McpServerRegistration[] | undefined>
): readonly McpServerRegistration[] {
  const byName = new Map<string, McpServerRegistration>();
  const layerOf = new Map<string, number>();
  const namespaces = new Set<string>();
  lists.forEach((list, layer) => {
    for (const server of list ?? []) {
      const previous = layerOf.get(server.name);
      if (previous !== undefined) {
        throw new McpRegistrationCollisionError(
          previous === layer
            ? 'An MCP server name is registered twice in the same config file. A registration ' +
                `names a program to run and a secret to inject, so the duplicate is refused rather than ` +
                `silently overridden — remove one of them.`
            : 'An MCP server name is registered in more than one config layer. A registration ' +
                `names a program to run and a secret to inject, so a lower-trust layer may not redefine one ` +
                `from a higher-trust layer — rename it, or remove the duplicate.`,
        );
      }
      const namespace = mcpServerNamespace(server.name);
      if (namespaces.has(namespace))
        throw new McpRegistrationCollisionError(
          'Two MCP registrations use the same tool namespace. Rename one of them.',
        );
      namespaces.add(namespace);
      byName.set(server.name, server);
      layerOf.set(server.name, layer);
    }
  });
  return [...byName.values()];
}

function startingModeSource(
  project: ChatConfig | undefined,
  workspace: ChatConfig | undefined,
  global: GlobalConfig | undefined,
): ResolvedChatConfig['defaultModeSource'] {
  if (project?.default_mode !== undefined) return 'project';
  if (workspace?.default_mode !== undefined) return 'workspace';
  if (global?.preferences?.default_mode !== undefined) return 'global';
  return 'fallback';
}
