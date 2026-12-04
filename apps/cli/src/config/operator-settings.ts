import {
  CHAT_LIMITS,
  COMMAND_TIMEOUT_SECONDS,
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
  { id: 'models', label: 'Models & permissions' },
  { id: 'limits', label: 'Turn limits' },
  { id: 'context', label: 'Context & memory' },
  { id: 'terminal', label: 'Terminal & display' },
  { id: 'requests', label: 'Requests & data' },
  { id: 'install', label: 'This install' },
  { id: 'maintenance', label: 'Maintenance' },
] as const;

export type SettingsSection = (typeof SETTINGS_SECTIONS)[number]['id'];
export const homeOnlySettingsSection = (id: SettingsSection): boolean =>
  id === 'install' || id === 'maintenance';
export type SettingValue = boolean | number | string;
export type SettingsTiming = 'chat' | 'restart' | 'model-list';

type EditableFields = {
  preferences:
    | ChatLimitKey
    | 'command_timeout_seconds'
    | 'alt_screen'
    | 'mouse'
    | 'copy_on_select'
    | 'show_banner'
    | 'attention_bell'
    | 'node_test_confinement'
    | 'prompt_cache';
  instructions: 'enabled' | 'load_global';
  notes: 'capture';
  skills: 'enabled';
  undo: 'enabled' | 'retention_days';
  catalog: 'auto_refresh';
  reviewer: 'mode' | 'model' | 'timeout_ms' | 'max_calls_per_session';
};

type SettingLocation = {
  [T in keyof EditableFields]: { readonly table: T; readonly name: EditableFields[T] };
}[keyof EditableFields];

interface SettingBase {
  readonly section: SettingsSection;
  readonly label: string;
  readonly detail: string;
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
      }
    | {
        readonly kind: 'choice';
        readonly default: string;
        readonly options: readonly { readonly value: string; readonly label: string }[];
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

export const OPERATOR_SETTINGS: readonly OperatorSetting[] = [
  limit('max_turns', 'Session turns', 'Maximum user turns in one chat session.'),
  limit('max_tool_turns', 'Tool rounds per task', 'Maximum successive tool rounds in one task.'),
  limit(
    'checkpoint_tool_turns',
    'Continue checkpoint',
    'Pauses for your answer every N tool rounds.',
  ),
  limit(
    'max_tool_corrections',
    'No-progress corrections',
    'Consecutive rounds with no tool result. Zero allows no corrections.',
  ),
  {
    section: 'limits',
    table: 'preferences',
    name: 'command_timeout_seconds',
    label: 'Command time limit',
    detail:
      'Seconds a command may run before it is stopped. A server or a watch mode never exits, so it cannot run here.',
    kind: 'count',
    default: COMMAND_TIMEOUT_SECONDS.default,
    bounds: {
      min: COMMAND_TIMEOUT_SECONDS.min,
      max: COMMAND_TIMEOUT_SECONDS.max,
      suggested: COMMAND_TIMEOUT_SECONDS.default,
    },
    timing: 'chat',
  },
  {
    section: 'terminal',
    table: 'preferences',
    name: 'alt_screen',
    label: 'Alternate screen',
    detail: 'Use a full-screen terminal view.',
    kind: 'toggle',
    default: DEFAULT_ALT_SCREEN,
    timing: 'restart',
  },
  {
    section: 'terminal',
    table: 'preferences',
    name: 'mouse',
    label: 'Mouse reporting',
    detail: 'Use the mouse in the alternate screen.',
    kind: 'toggle',
    default: DEFAULT_MOUSE,
    timing: 'restart',
  },
  {
    section: 'terminal',
    table: 'preferences',
    name: 'copy_on_select',
    label: 'Copy on select',
    detail: 'Copy the selection to your clipboard on mouse release.',
    kind: 'toggle',
    default: DEFAULT_COPY_ON_SELECT,
    timing: 'restart',
  },
  {
    section: 'terminal',
    table: 'preferences',
    name: 'show_banner',
    label: 'Home banner',
    detail: 'Show the full banner on the Home landing page.',
    kind: 'toggle',
    default: true,
    timing: 'restart',
  },
  {
    section: 'terminal',
    table: 'preferences',
    name: 'attention_bell',
    label: 'Attention bell',
    detail: 'Ring once when an approval has been waiting about 30 seconds.',
    kind: 'toggle',
    default: true,
    timing: 'chat',
  },
  {
    section: 'context',
    table: 'instructions',
    name: 'enabled',
    label: 'Instructions and rules',
    detail: 'Load instruction files and scoped rules under their existing consent.',
    kind: 'toggle',
    default: true,
    timing: 'chat',
  },
  {
    section: 'context',
    table: 'instructions',
    name: 'load_global',
    label: 'Global instructions',
    detail: 'Load your global instructions when instructions are enabled.',
    kind: 'toggle',
    default: true,
    timing: 'chat',
  },
  {
    section: 'context',
    table: 'skills',
    name: 'enabled',
    label: 'Skills',
    detail: 'Show the skill catalog and make the skills picker available.',
    kind: 'toggle',
    default: SKILL_DEFAULTS.enabled,
    timing: 'chat',
  },
  {
    section: 'context',
    table: 'notes',
    name: 'capture',
    label: 'Notes capture',
    detail: 'Inbox holds model proposals. By mode can save eligible project notes in auto.',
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
    detail: 'Keep file recovery data and apply the existing Undo approval policy.',
    kind: 'toggle',
    default: UNDO_DEFAULTS.enabled,
    timing: 'chat',
  },
  {
    section: 'context',
    table: 'undo',
    name: 'retention_days',
    label: 'Undo retention',
    detail: 'Days to keep ended undo history before it can be removed.',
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
    detail: 'Let a supported provider retain a reusable prompt prefix.',
    kind: 'choice',
    default: 'auto',
    timing: 'chat',
    options: [
      { value: 'auto', label: 'Auto' },
      { value: 'off', label: 'Off' },
    ],
  },
  {
    section: 'models',
    table: 'preferences',
    name: 'node_test_confinement',
    label: 'Confinement for Node tests',
    detail:
      'Use OS confinement for explicit in-process Node tests on a verified managed macOS checkout.',
    kind: 'toggle',
    default: false,
    timing: 'chat',
  },
  // The reviewer model picker uses the catalog for this chat's provider (ADR-0158 §9).
  {
    section: 'models',
    table: 'reviewer',
    name: 'mode',
    label: 'Reviewer',
    detail:
      'A second model that may approve a push, a deletion outside the project or a discard in auto. Shadow only records what it would do.',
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
    section: 'models',
    table: 'reviewer',
    name: 'model',
    label: 'Reviewer model',
    detail:
      'The model that answers. Session uses this chat’s own model; a small, fast model of the same provider costs far less and answers sooner.',
    kind: 'model',
    default: REVIEWER_SESSION_MODEL,
    timing: 'chat',
  },
  {
    section: 'models',
    table: 'reviewer',
    name: 'timeout_ms',
    label: 'Reviewer time limit',
    detail: 'Milliseconds the reviewer may take before you are asked.',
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
    section: 'models',
    table: 'reviewer',
    name: 'max_calls_per_session',
    label: 'Reviewer calls per chat',
    detail: 'Most questions the reviewer is asked in one chat. After that you are asked.',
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
    section: 'requests',
    table: 'catalog',
    name: 'auto_refresh',
    label: 'Catalog refresh on model listing',
    detail:
      'Refresh public metadata when listing models from the shell. The picker has its own refresh.',
    kind: 'toggle',
    default: false,
    timing: 'model-list',
  },
];

export const OTHER_OPERATOR_SETTINGS = {
  'preferences.default_model': 'Models popup',
  'preferences.default_provider': 'Models popup',
  'preferences.default_mode': 'Mode popup',
  'preferences.reasoning_effort': 'Models or Effort popup',
  'preferences.confinement': 'Permissions readout and file-only policy',
  'preferences.prompt_cache_ttl': 'File-only until the longer lifetime is supported',
  'preferences.verify_scripts': 'File-only list of command classes affected by kind grants',
  'preferences.theme': 'File-only pending theme work',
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
  update_channel: 'File-only pending update-channel work',
  mcp_servers: 'File-only structured registrations',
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
      return (
        typeof value === 'number' &&
        Number.isInteger(value) &&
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
    case 'notes.capture':
      return after === 'mode'
        ? 'In auto, Relavium can save eligible project notes without an Inbox review.'
        : undefined;
    case 'catalog.auto_refresh':
      return after === true
        ? 'The shell model listing contacts models.dev for public metadata. Prompts and keys are not sent.'
        : undefined;
    case 'preferences.prompt_cache':
      return after === 'auto'
        ? 'Supported model providers can retain a reusable prefix from your requests.'
        : undefined;
    case 'preferences.node_test_confinement':
      return after === true
        ? 'Supported test files share one Node process. The OS blocks subprocesses and network access. The next managed chat uses this setting.'
        : undefined;
    case 'undo.enabled':
      return after === true
        ? 'Covered file changes can run without a card in accept-edits and auto.'
        : 'New file changes will lose Relavium Undo coverage.';
    case 'reviewer.mode':
      return after === 'on'
        ? 'In auto, a second model can approve a push, a deletion outside the project or a discard without asking you. It reads your last messages and the command through your session’s provider, and it can be wrong.'
        : after === 'shadow'
          ? 'In auto, a second model reads the same stops through your session’s provider and only records what it would do. Your last messages and the command are sent to it.'
          : undefined;
    case 'undo.retention_days':
      return typeof before === 'number' && typeof after === 'number' && after < before
        ? 'A later cleanup can remove older Undo history.'
        : undefined;
    default:
      return undefined;
  }
}
