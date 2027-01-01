import {
  CHAT_LIMITS,
  WEB_TURN_LIMITS,
  type WebTurnLimitKey,
  COMMAND_TIMEOUT_SECONDS,
  DEFAULT_COMPACT_THRESHOLD,
  NOTE_DEFAULTS,
  REVIEWER_BOUNDS,
  REVIEWER_SESSION_MODEL,
  SKILL_DEFAULTS,
  UNDO_DEFAULTS,
  UNDO_RETENTION_DAYS,
  type ChatLimitKey,
  type GlobalConfig,
} from '@relavium/shared';

import {
  DEFAULT_ALT_SCREEN,
  DEFAULT_COPY_ON_SELECT,
  DEFAULT_MOUSE,
} from '../render/render-mode.js';

export const SETTINGS_SECTIONS = [
  {
    id: 'models',
    label: 'Models & mode',
    effect: 'Choose a model, reasoning effort and mode. Review permissions.',
  },
  {
    id: 'web',
    label: 'Web access',
    effect: 'Search the internet, read pages and review authored HTTP domains.',
  },
  {
    id: 'safeguards',
    label: 'Auto & safeguards',
    effect: 'Review Auto consent, command isolation and the optional second-model review.',
  },
  {
    id: 'limits',
    label: 'Turn limits',
    effect: 'Set when a chat, task or command pauses or stops.',
  },
  {
    id: 'delegation',
    label: 'Agents & budgets',
    effect:
      'Set worker limits, budgets and the response to unknown usage. Manage workflow examples, rehearsal and comparison.',
  },
  {
    id: 'context',
    label: 'Context & memory',
    effect: 'Manage context compaction, instructions, skills, Notes and Undo for file edits.',
  },
  {
    id: 'terminal',
    label: 'Terminal & display',
    effect: 'Choose how the terminal looks and responds to input.',
  },
  {
    id: 'requests',
    label: 'Requests & data',
    effect: 'Manage prompt caching and request data.',
  },
  {
    id: 'catalog',
    label: 'Model catalog',
    effect: 'Check the bundled list, retained updates and signed update options.',
  },
  {
    id: 'updates',
    label: 'CLI updates',
    effect: 'Check for a new Relavium version and choose how to receive updates.',
  },
  {
    id: 'diagnostics',
    label: 'Diagnostics',
    effect: 'Record warnings and errors locally. Inspect a log or prepare a support report.',
  },
  {
    id: 'install',
    homeOnly: true,
    label: 'This install',
    effect: 'Inspect the running version, Node, configuration and local files. Run local checks.',
  },
  {
    id: 'maintenance',
    homeOnly: true,
    label: 'Maintenance',
    effect: 'Manage chats, workflow runs and Activity. Review archives and editable defaults.',
  },
] as const;

export type SettingsSection = (typeof SETTINGS_SECTIONS)[number]['id'];
export const homeOnlySettingsSection = (id: SettingsSection): boolean =>
  SETTINGS_SECTIONS.some(
    (section) => section.id === id && 'homeOnly' in section && section.homeOnly,
  );

export const settingsSectionsFor = (atHome: boolean) =>
  SETTINGS_SECTIONS.filter(({ id }) => atHome || !homeOnlySettingsSection(id));

const homeSections = SETTINGS_SECTIONS.filter(({ id }) => homeOnlySettingsSection(id))
  .map(({ id }) => id)
  .join(', ');

export const settingsHomeSummary = `Home only: ${homeSections}.`;
export const settingsHomeHint = `${settingsHomeSummary} Open Maintenance for Chat history, Workflow runs or Agent & inline runs. Choose Resume on Home to return to a saved chat.`;

export type SettingValue = boolean | number | string;
export type SettingsTiming =
  | 'user-turn'
  | 'chat'
  | 'restart'
  | 'model-list'
  | 'display'
  | 'authoring';

type EditableFields = {
  preferences:
    | ChatLimitKey
    | WebTurnLimitKey
    | 'command_timeout_seconds'
    | 'terminal_palette_v1'
    | 'reduce_motion'
    | 'workflow_examples'
    | 'workflow_rehearsal'
    | 'workflow_comparison'
    | 'alt_screen'
    | 'mouse'
    | 'copy_on_select'
    | 'show_banner'
    | 'export_hint'
    | 'attention_bell'
    | 'auto_compact'
    | 'compact_threshold'
    | 'command_isolation'
    | 'node_test_confinement'
    | 'prompt_cache'
    | 'chat_max_cost_microcents'
    | 'chat_max_total_tokens'
    | 'stop_on_unknown_usage'
    | 'delegation_max_active'
    | 'delegation_max_depth'
    | 'delegation_child_max_cost_microcents'
    | 'delegation_child_max_total_tokens';
  instructions: 'enabled' | 'load_global';
  notes: 'capture';
  skills: 'enabled';
  undo: 'enabled' | 'retention_days';
  catalog: 'auto_refresh';
  reviewer: 'mode' | 'model' | 'timeout_ms' | 'max_calls_per_session';
};

type SettingLocation = {
  [T in keyof EditableFields]: {
    readonly table: T;
    readonly name: EditableFields[T];
  };
}[keyof EditableFields];

interface SettingBase {
  readonly section: SettingsSection;
  readonly label: string;
  readonly detail: string;
  readonly tasks?: string;
  readonly timing: SettingsTiming;
}

export type OperatorSetting = SettingLocation &
  SettingBase &
  (
    | {
        readonly kind: 'toggle';
        readonly default: boolean;
      }
    | {
        readonly kind: 'count';
        readonly default: number | undefined;
        readonly bounds: {
          readonly min: number;
          readonly max: number;
          readonly suggested?: number;
        };
        readonly chatLimit?: ChatLimitKey;
        readonly webLimit?: WebTurnLimitKey;
        readonly unit?: 'percent';
        /** What `0` reads as when it is a meaningful "off" rather than a number (`Off`, `Unlimited`). */
        readonly zeroLabel?: string;
      }
    | {
        /** A USD amount entered in dollars and stored as integer micro-cents. `0` is off. */
        readonly kind: 'money';
        readonly default: number;
        readonly bounds: { readonly min: number; readonly max: number };
      }
    | {
        readonly kind: 'choice';
        readonly default: string;
        readonly options: readonly {
          readonly value: string;
          readonly label: string;
        }[];
      }
    | {
        /** A catalog model id, chosen from a list the session builds when it opens (the options depend on the provider in play). */
        readonly kind: 'model';
        readonly default: string;
      }
  );

function limit(key: ChatLimitKey, label: string, detail: string): OperatorSetting {
  return {
    section: 'limits',
    table: 'preferences',
    name: key,
    label,
    detail,
    kind: 'count',
    bounds: CHAT_LIMITS[key],
    default: CHAT_LIMITS[key].default,
    chatLimit: key,
    timing: 'chat',
  };
}

function webLimit(key: WebTurnLimitKey, label: string, detail: string): OperatorSetting {
  return {
    section: 'limits',
    table: 'preferences',
    name: key,
    label,
    detail,
    kind: 'count',
    bounds: WEB_TURN_LIMITS[key],
    default: WEB_TURN_LIMITS[key].default,
    webLimit: key,
    timing: 'chat',
  };
}

export const OPERATOR_SETTINGS: readonly OperatorSetting[] = [
  limit(
    'max_turns',
    'Chat turns',
    'Stop a chat after this many user turns. Off removes your operator cap.',
  ),
  limit(
    'max_tool_turns',
    'Tool rounds per task',
    'Stop a task after this many rounds of tool use. A round can contain several tool calls.',
  ),
  limit(
    'checkpoint_tool_turns',
    'Continue checkpoint',
    'Pause after this many tool rounds to ask whether to continue. Off removes your operator checkpoint.',
  ),
  limit(
    'max_tool_corrections',
    'No-progress corrections',
    'Allow this many consecutive no-progress tool rounds. Zero stops after the first round without progress.',
  ),
  {
    section: 'limits',
    table: 'preferences',
    name: 'command_timeout_seconds',
    label: 'Command time limit',
    detail: 'Stop a command after this many seconds. Applies to chat and print commands.',
    kind: 'count',
    default: COMMAND_TIMEOUT_SECONDS.default,
    bounds: {
      min: COMMAND_TIMEOUT_SECONDS.min,
      max: COMMAND_TIMEOUT_SECONDS.max,
      suggested: COMMAND_TIMEOUT_SECONDS.default,
    },
    timing: 'chat',
  },
  webLimit(
    'web_searches_per_turn',
    'Web searches per turn',
    'Limit Exa searches per turn. Off means no cap. A selected key can spend credits outside the model budget.',
  ),
  webLimit(
    'web_page_reads_per_turn',
    'Web page reads per turn',
    'Limit built-in page fetches per turn. Off means no cap. Manage access in /permissions.',
  ),
  {
    section: 'delegation',
    table: 'preferences',
    name: 'chat_max_total_tokens',
    label: 'Chat token budget',
    detail: 'Counts saved chat input and output. A turn can exceed the limit.',
    kind: 'count',
    default: 0,
    bounds: { min: 0, max: 1_000_000_000_000, suggested: 1_000_000 },
    zeroLabel: 'Off',
    timing: 'user-turn',
  },
  {
    section: 'delegation',
    table: 'preferences',
    name: 'delegation_child_max_total_tokens',
    label: 'Worker token budget',
    detail: 'Checks each worker’s input and output before follow-ups. A turn can exceed the limit.',
    kind: 'count',
    default: 0,
    bounds: { min: 0, max: 1_000_000_000, suggested: 100_000 },
    zeroLabel: 'Off',
    timing: 'chat',
  },
  {
    section: 'delegation',
    table: 'preferences',
    name: 'chat_max_cost_microcents',
    label: 'Chat cost budget',
    detail: 'Checks chat spending in USD before each provider call, including worker calls.',
    kind: 'money',
    default: 0,
    bounds: { min: 0, max: 900_000_000_000_000 },
    timing: 'chat',
  },
  {
    section: 'delegation',
    table: 'preferences',
    name: 'delegation_child_max_cost_microcents',
    label: 'Worker cost budget',
    detail: 'Checks each worker’s own USD spending before every provider call.',
    kind: 'money',
    default: 0,
    bounds: { min: 0, max: 900_000_000_000_000 },
    timing: 'chat',
  },
  {
    section: 'delegation',
    table: 'preferences',
    name: 'delegation_max_active',
    label: 'Live workers',
    detail:
      'Limits live workers across the chat tree. Set 0 to remove your ceiling. A lower repository limit still applies.',
    kind: 'count',
    default: 20,
    bounds: { min: 0, max: 256, suggested: 20 },
    zeroLabel: 'Unlimited',
    timing: 'chat',
  },
  {
    section: 'delegation',
    table: 'preferences',
    name: 'delegation_max_depth',
    label: 'Delegation depth',
    detail:
      'How far work may nest: 1 is a chat and its direct workers, 2 lets a worker start its own worker, and 3 allows one more level (the contract maximum).',
    kind: 'count',
    default: 3,
    bounds: { min: 1, max: 3, suggested: 3 },
    timing: 'chat',
  },
  {
    section: 'delegation',
    table: 'preferences',
    name: 'stop_on_unknown_usage',
    label: 'Stop on unknown usage',
    detail:
      'Block new model requests in a chat and its workers if a usage receipt is missing. Active requests can still finish. Check /cost before continuing.',
    kind: 'toggle',
    default: false,
    timing: 'chat',
  },
  {
    section: 'delegation',
    table: 'preferences',
    name: 'workflow_examples',
    label: 'Workflow examples',
    tasks: 'workflow author create procedure CI',
    detail: 'Review and save local examples in /create and /author. Each file needs approval.',
    kind: 'toggle',
    default: false,
    timing: 'authoring',
  },
  {
    section: 'delegation',
    table: 'preferences',
    name: 'workflow_rehearsal',
    label: 'Rehearse workflow examples',
    tasks: 'workflow examples test procedure',
    detail: 'Test examples locally without models or live tools. Enable Workflow examples first.',
    kind: 'toggle',
    default: false,
    timing: 'authoring',
  },
  {
    section: 'delegation',
    table: 'preferences',
    name: 'workflow_comparison',
    label: 'Compare workflow runs',
    tasks: 'workflow history comparison',
    detail: 'Compare two finished runs in this project or two rehearsed examples. No run starts.',
    kind: 'toggle',
    default: false,
    timing: 'authoring',
  },
  {
    section: 'terminal',
    table: 'preferences',
    name: 'terminal_palette_v1',
    label: 'Colours',
    tasks: 'theme color palette background',
    detail: 'Use Terminal if the background is unknown. Pastels need truecolour.',
    kind: 'choice',
    default: 'terminal',
    options: [
      { value: 'terminal', label: 'Terminal' },
      { value: 'pastel-dark', label: 'Pastel dark' },
      { value: 'pastel-light', label: 'Pastel light' },
    ],
    timing: 'display',
  },
  {
    section: 'terminal',
    table: 'preferences',
    name: 'reduce_motion',
    label: 'Reduce motion',
    tasks: 'animation movement progress',
    detail: 'Skip the Home slide and keep progress markers still. Colour stays the same.',
    kind: 'toggle',
    default: false,
    timing: 'display',
  },
  {
    section: 'terminal',
    table: 'preferences',
    name: 'alt_screen',
    label: 'Alternate screen',
    detail:
      'Open a full-screen terminal view. Turn it off to keep the chat inline in your terminal.',
    kind: 'toggle',
    default: DEFAULT_ALT_SCREEN,
    timing: 'restart',
  },
  {
    section: 'terminal',
    table: 'preferences',
    name: 'mouse',
    label: 'Mouse reporting',
    detail: 'Use the mouse to select text and interact with the full-screen terminal view.',
    kind: 'toggle',
    default: DEFAULT_MOUSE,
    timing: 'restart',
  },
  {
    section: 'terminal',
    table: 'preferences',
    name: 'copy_on_select',
    label: 'Copy on select',
    detail: 'Copy selected text when you release the mouse. Requires mouse reporting.',
    kind: 'toggle',
    default: DEFAULT_COPY_ON_SELECT,
    timing: 'restart',
  },
  {
    section: 'terminal',
    table: 'preferences',
    name: 'show_banner',
    label: 'Home banner',
    detail: 'Show the full Relavium banner when the Home screen opens.',
    kind: 'toggle',
    default: true,
    timing: 'restart',
  },
  {
    section: 'terminal',
    table: 'preferences',
    name: 'export_hint',
    label: 'Workflow export hint',
    detail: 'Show a brief /export tip after the first successful exchange in a new chat.',
    kind: 'toggle',
    default: true,
    timing: 'chat',
  },
  {
    section: 'terminal',
    table: 'preferences',
    name: 'attention_bell',
    label: 'Attention bell',
    detail: 'Ring the terminal bell once when an approval has waited about 30 seconds.',
    kind: 'toggle',
    default: true,
    timing: 'chat',
  },
  {
    section: 'context',
    table: 'preferences',
    name: 'auto_compact',
    label: 'Automatic compaction',
    detail:
      'Summarize older chat context when a request gets near the model’s known context limit. Use /compact to summarize manually.',
    kind: 'toggle',
    default: true,
    timing: 'chat',
  },
  {
    section: 'context',
    table: 'preferences',
    name: 'compact_threshold',
    label: 'Automatic compaction threshold',
    detail:
      'Set the share of the context window used by the projected next request. Compaction uses a model request and can happen sooner to fit the reply.',
    kind: 'count',
    default: DEFAULT_COMPACT_THRESHOLD,
    bounds: { min: 1, max: 100 },
    unit: 'percent',
    timing: 'chat',
  },
  {
    section: 'context',
    table: 'instructions',
    name: 'enabled',
    label: 'Instructions and rules',
    detail:
      'Load instruction files, apply matching rules and make skills available. Turning this off also pauses skills. Project files follow your approval settings.',
    kind: 'toggle',
    default: true,
    timing: 'chat',
  },
  {
    section: 'context',
    table: 'instructions',
    name: 'load_global',
    label: 'Global instructions',
    detail: 'Load ~/.relavium/AGENTS.md across projects when Instructions and rules is on.',
    kind: 'toggle',
    default: true,
    timing: 'chat',
  },
  {
    section: 'context',
    table: 'skills',
    name: 'enabled',
    label: 'Skills',
    detail:
      'Let you browse and open skills when Instructions and rules is on. The model can use skills subject to the project’s consent rules.',
    kind: 'toggle',
    default: SKILL_DEFAULTS.enabled,
    timing: 'chat',
  },
  {
    section: 'context',
    table: 'notes',
    name: 'capture',
    label: 'Notes capture',
    detail:
      'Off pauses model proposals. Inbox holds them for review. By mode can save eligible project notes automatically in Auto.',
    kind: 'choice',
    default: NOTE_DEFAULTS.capture,
    timing: 'chat',
    options: [
      { value: 'off', label: 'Off' },
      { value: 'inbox', label: 'Inbox' },
      { value: 'mode', label: 'By mode' },
    ],
  },
  {
    section: 'context',
    table: 'undo',
    name: 'enabled',
    label: 'Undo coverage',
    detail: 'Keep recovery copies for covered file edits. Open /undo to review and restore them.',
    kind: 'toggle',
    default: UNDO_DEFAULTS.enabled,
    timing: 'chat',
  },
  {
    section: 'context',
    table: 'undo',
    name: 'retention_days',
    label: 'Undo retention',
    detail: 'Days to keep file recovery data from ended chats before cleanup can remove it.',
    kind: 'count',
    bounds: UNDO_RETENTION_DAYS,
    default: UNDO_DEFAULTS.retentionDays,
    timing: 'chat',
  },
  {
    section: 'requests',
    table: 'preferences',
    name: 'prompt_cache',
    label: 'Prompt cache',
    tasks: 'prompt caching',
    detail:
      'Auto lets compatible providers reuse the beginning of a request. Off turns off Relavium’s cache hints.',
    kind: 'choice',
    default: 'auto',
    timing: 'chat',
    options: [
      { value: 'auto', label: 'Auto' },
      { value: 'off', label: 'Off' },
    ],
  },
  {
    section: 'safeguards',
    table: 'preferences',
    name: 'command_isolation',
    label: 'Command isolation',
    detail:
      'Standard uses normal permissions. Protected asks before local access. Isolated stops unsupported commands.',
    kind: 'choice',
    default: 'standard',
    timing: 'chat',
    options: [
      { value: 'standard', label: 'Standard' },
      { value: 'protected', label: 'Protected' },
      { value: 'isolated', label: 'Isolated' },
    ],
  },
  {
    section: 'safeguards',
    table: 'preferences',
    name: 'node_test_confinement',
    label: 'Confinement for Node tests',
    detail:
      'Use a private copy for supported in-process Node tests. A normal checkout needs its own project grant.',
    kind: 'toggle',
    default: false,
    timing: 'chat',
  },
  // The reviewer model picker uses the catalog for this chat's provider (ADR-0158 §9).
  {
    section: 'safeguards',
    table: 'reviewer',
    name: 'mode',
    label: 'Reviewer mode',
    detail:
      'Off skips review. Shadow records a separate recommendation. On allows approval of eligible Auto commands.',
    kind: 'choice',
    default: 'off',
    timing: 'chat',
    options: [
      { value: 'off', label: 'Off' },
      { value: 'shadow', label: 'Shadow' },
      { value: 'on', label: 'On' },
    ],
  },
  {
    section: 'safeguards',
    table: 'reviewer',
    name: 'model',
    label: 'Reviewer model',
    detail:
      'Session model reviews eligible commands on the current connection in a separate context. The extra review request can incur charges.',
    kind: 'model',
    default: REVIEWER_SESSION_MODEL,
    timing: 'chat',
  },
  {
    section: 'safeguards',
    table: 'reviewer',
    name: 'timeout_ms',
    label: 'Reviewer time limit',
    detail:
      'Time allowed for reviewer replies in milliseconds. In On mode, a timeout sends the command to your approval.',
    kind: 'count',
    default: REVIEWER_BOUNDS.timeoutMs.default,
    bounds: {
      min: REVIEWER_BOUNDS.timeoutMs.min,
      max: REVIEWER_BOUNDS.timeoutMs.max,
      suggested: REVIEWER_BOUNDS.timeoutMs.default,
    },
    timing: 'chat',
  },
  {
    section: 'safeguards',
    table: 'reviewer',
    name: 'max_calls_per_session',
    label: 'Reviewer calls per chat',
    detail:
      'Maximum extra review requests per chat. On mode returns to your approval after that limit.',
    kind: 'count',
    default: REVIEWER_BOUNDS.maxCalls.default,
    bounds: {
      min: REVIEWER_BOUNDS.maxCalls.min,
      max: REVIEWER_BOUNDS.maxCalls.max,
      suggested: REVIEWER_BOUNDS.maxCalls.default,
    },
    timing: 'chat',
  },
  {
    section: 'catalog',
    table: 'catalog',
    name: 'auto_refresh',
    label: 'Catalog refresh on model listing',
    tasks: 'refresh catalog metadata',
    detail: 'Refresh optional public model metadata when you list models from the shell.',
    kind: 'toggle',
    default: false,
    timing: 'model-list',
  },
];

export const OTHER_OPERATOR_SETTINGS = {
  'chat_http.allowed_domains': 'Permissions → Web access',
  'preferences.default_model': 'Models popup',
  'preferences.default_provider': 'Models popup',
  'preferences.default_model_deployment': 'Models popup',
  'preferences.default_mode': 'Mode popup',
  'preferences.reasoning_effort': 'Models or Effort popup',
  'preferences.confinement': 'Permissions readout and file-only policy',
  'preferences.prompt_cache_ttl': 'File-only until the longer lifetime is supported',
  'preferences.verify_scripts': 'File-only list of command classes affected by kind grants',
  'preferences.theme': 'Legacy string retained without selecting terminal colours',
  'preferences.standard_env_key_consent': 'Dedicated key-consent flow',
  'preferences.keychain_unavailable_acknowledged': 'Internal onboarding state',
  'preferences.first_run_setup_skipped': 'Internal onboarding state',
  'preferences.default_mode_hint_shown': 'Internal onboarding state',
  'preferences.auto_risks_accepted': 'Mode popup acceptance and the Settings withdrawal',
  'instructions.max_tokens': 'File-only context budget',
  'instructions.max_file_tokens': 'File-only per-file context budget',
  'instructions.extra_files': 'File-only source list',
  'instructions.silent_drift_lines': 'File-only trust policy',
  'instructions.reconfirm_days': 'File-only trust policy',
  'skills.catalog_tokens': 'File-only context budget',
  'notes.index_tokens': 'File-only context budget',
  'notes.stale_days': 'File-only age policy',
  'notes.max_notes_per_scope': 'File-only per-scope quota',
  'undo.max_session_mb': 'File-only session quota',
  'undo.max_store_mb': 'File-only store quota',
  'catalog.mirror_url': 'File-only signed catalog mirror',
  update_channel: 'File-only pending update-channel work',
  mcp_servers: 'MCP servers popup and typed shell commands',
};

export function settingId(row: OperatorSetting): string {
  return `${row.table}.${row.name}`;
}

export function configuredSetting(
  config: GlobalConfig,
  row: OperatorSetting,
): SettingValue | undefined {
  const table: Readonly<Record<string, unknown>> | undefined = config[row.table];
  const value = table?.[row.name];
  return typeof value === 'boolean' || typeof value === 'number' || typeof value === 'string'
    ? value
    : undefined;
}

export function settingValueFits(row: OperatorSetting, value: SettingValue): boolean {
  switch (row.kind) {
    case 'toggle':
      return typeof value === 'boolean';
    case 'choice':
      return row.options.some((option) => option.value === value);
    case 'model':
      return typeof value === 'string' && value.length >= 1 && value.length <= 200;
    case 'count':
      if (row.unit === 'percent') return typeof value === 'number' && value > 0 && value <= 1;
      return (
        typeof value === 'number' &&
        Number.isInteger(value) &&
        value >= row.bounds.min &&
        value <= row.bounds.max
      );
    case 'money':
      return (
        typeof value === 'number' &&
        Number.isSafeInteger(value) &&
        value >= row.bounds.min &&
        value <= row.bounds.max
      );
  }
}

export function settingEffect(
  id: string,
  before: SettingValue | undefined,
  after: SettingValue | undefined,
): string | undefined {
  if (before === after) return undefined;
  switch (id) {
    case 'preferences.stop_on_unknown_usage':
    case 'preferences.workflow_examples':
    case 'preferences.workflow_rehearsal':
    case 'preferences.workflow_comparison':
      return after === undefined
        ? undefined
        : 'Remove this preference before using an older CLI that cannot read it.';
    case 'preferences.terminal_palette_v1':
      if (after === 'pastel-dark')
        return 'Use on a dark background. If unsure, cancel and choose Terminal.';
      if (after === 'pastel-light')
        return 'Use on a light background. If unsure, cancel and choose Terminal.';
      return 'Use Terminal colours here and on the next start.';
    case 'preferences.reduce_motion':
      return after === true
        ? 'Home changes pages immediately and progress markers stay still.'
        : 'The full screen can use movement again.';
    case 'preferences.web_searches_per_turn':
    case 'preferences.web_page_reads_per_turn':
      if (typeof before !== 'number' || (typeof after === 'number' && after <= before))
        return undefined;
      return id === 'preferences.web_searches_per_turn'
        ? 'Auto may send more searches across projects, including queued turns. A selected Exa key can spend credits outside your model budget.'
        : 'Auto may read more public pages without asking, including on queued turns across projects.';
    case 'notes.capture':
      return after === 'mode'
        ? 'In Auto, Relavium can save eligible project notes without an Inbox review.'
        : undefined;
    case 'catalog.auto_refresh':
      return after === true
        ? 'The shell model listing contacts models.dev for public metadata. Prompts and keys are not sent.'
        : undefined;
    case 'preferences.prompt_cache':
      return after === 'auto'
        ? 'Supported model providers can retain a reusable prefix from your requests.'
        : undefined;
    case 'preferences.command_isolation':
      if (after === 'isolated')
        return 'Only verified isolated commands can start. Other commands stop. Chat and separate tools remain available.';
      if (after === 'protected')
        return 'Supported commands require isolation. Other commands need local approval and can change files or use the network. Unattended local commands stop.';
      return 'Commands may run locally without another question in Auto. Existing project obligations still apply.';
    case 'preferences.node_test_confinement':
      return after === true
        ? 'Supported test files share one Node process. The OS blocks subprocesses and network access. This setting applies to new eligible chats.'
        : undefined;
    case 'undo.enabled':
      return after === true
        ? 'Covered file changes can run without a card in accept-edits and auto.'
        : 'New file changes will lose Relavium Undo coverage.';
    case 'reviewer.mode':
      return after === 'on'
        ? 'In Auto, the Reviewer can approve eligible remote changes, deletions outside the project or discarded local work without asking you. It can be wrong. A review sends your eligible recent typed messages and the command as shown to the session’s model provider.'
        : after === 'shadow'
          ? 'In Auto, the Reviewer records what it would decide and leaves approval to you. A review sends your eligible recent typed messages and the command as shown to the session’s model provider.'
          : undefined;
    case 'undo.retention_days':
      return typeof before === 'number' && typeof after === 'number' && after < before
        ? 'A later cleanup can remove older Undo history.'
        : undefined;
    default:
      return undefined;
  }
}
