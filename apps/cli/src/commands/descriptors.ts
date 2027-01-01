import { FS_ROOT_LIMITS } from '@relavium/shared/fs-root-limits';

import { CliError } from '../process/cli-error.js';
import type { CommandManifestEntry } from './manifest.js';

export type DescriptorValueType = 'string' | 'number' | 'boolean';
export interface PositionalDescriptor {
  readonly name: string;
  readonly binding: string;
  readonly type: DescriptorValueType;
  readonly required: boolean;
  readonly variadic: boolean;
  readonly description: string;
}
interface AuthoredPositional extends PositionalDescriptor {
  /** The model manifest cannot offer operator-only arguments. */
  readonly legacyDescription?: string;
  /** Headless model projection can require an ID while a TTY opens a picker. Never serialized. */
  readonly modelRequired?: boolean;
}
export interface OptionDescriptor {
  readonly binding: string;
  readonly spellings: readonly string[];
  readonly deprecatedSpellings: readonly string[];
  readonly arity: 'none' | 'required' | 'optional';
  readonly placeholder?: string;
  readonly type: DescriptorValueType;
  readonly repetition: 'single' | 'repeatable' | 'variadic';
  readonly negated: boolean;
  readonly required: boolean;
  readonly description: string;
  readonly default?: string | boolean | readonly string[];
  readonly conflicts: readonly string[];
}
interface AuthoredOption extends OptionDescriptor {
  /** Only the frozen legacy model manifest retains this wording. */
  readonly legacyDescription?: string;
  /** Internal projections only; neither field is serialized in CLI discovery. */
  readonly compatibility?: boolean;
  readonly model?: boolean;
  readonly modelRequired?: boolean;
}
export interface CommandDescriptor {
  readonly path: readonly string[];
  readonly label: string;
  readonly description: string;
  readonly effect: 'read' | 'write' | 'destructive';
  readonly availability: 'implemented' | 'not_implemented';
  readonly aliases: readonly { readonly path: readonly string[]; readonly deprecated: boolean }[];
  readonly positionals: readonly AuthoredPositional[];
  readonly options: readonly AuthoredOption[];
  readonly executorId?: string;
  /** Existing model order is compatible even where current CLI help orders groups differently. */
  readonly legacyModelOrder?: number;
  readonly legacyDescription?: string;
  readonly modeScope?: readonly ('ask' | 'plan' | 'accept-edits' | 'auto')[];
  /** Absent means false in both the runtime parser and public grammar projection. */
  readonly allowExcessArguments?: boolean;
  readonly opaqueParserHint?: string;
  readonly requiredSubcommand?: string;
  readonly landsIn?: string;
}
export interface GlobalOptionDescriptor extends OptionDescriptor {
  readonly binding:
    | 'json'
    | 'color'
    | 'cwd'
    | 'config'
    | 'allowFsRoots'
    | 'noAltScreen'
    | 'noMouse'
    | 'verbose'
    | 'quiet'
    | 'help'
    | 'version';
  readonly scope: 'position-independent';
  readonly owner: 'extractor' | 'commander';
}

/** Trusted authored JSON data only, not a normalizer of untrusted request/result graphs. */
function freezeData<T>(value: T): T {
  if (typeof value === 'object' && value !== null) {
    for (const child of Object.values(value)) freezeData(child);
    Object.freeze(value);
  }
  return value;
}

const PROVIDER_ROUTE_OPTION: AuthoredOption = {
  binding: 'route',
  spellings: ['--route'],
  deprecatedSpellings: [],
  arity: 'required',
  type: 'string',
  repetition: 'single',
  negated: false,
  required: false,
  description: 'declared route of the imported provider (defaults to default)',
  conflicts: [],
  placeholder: 'id',
};
const PROVIDER_BINDING_POLICY_OPTION: AuthoredOption = {
  binding: 'bindingPolicy',
  spellings: ['--binding-policy'],
  deprecatedSpellings: [],
  arity: 'required',
  type: 'string',
  repetition: 'single',
  negated: false,
  required: false,
  description: 'private operator-owned TOML route policy',
  conflicts: [],
  placeholder: 'file',
};

const PORTABLE_PROVIDER_OUTPUT_OPTIONS: readonly AuthoredOption[] = [
  {
    binding: 'format',
    spellings: ['--format'],
    deprecatedSpellings: [],
    arity: 'required',
    type: 'string',
    repetition: 'single',
    negated: false,
    required: false,
    description: 'definition format (toml or yaml)',
    conflicts: [],
    placeholder: 'format',
  },
  {
    binding: 'output',
    spellings: ['--output'],
    deprecatedSpellings: [],
    arity: 'required',
    type: 'string',
    repetition: 'single',
    negated: false,
    required: false,
    description: 'new file to write (otherwise stdout)',
    conflicts: [],
    placeholder: 'file',
  },
];

const CHAT_INSTRUCTION_OPTIONS: readonly AuthoredOption[] = [
  {
    binding: 'instructions',
    spellings: ['--no-instructions'],
    deprecatedSpellings: [],
    arity: 'none',
    type: 'boolean',
    repetition: 'single',
    negated: true,
    required: false,
    description: 'skip instruction discovery for this chat',
    conflicts: ['trustInstructions'],
    model: false,
  },
  {
    binding: 'trustInstructions',
    spellings: ['--trust-instructions'],
    deprecatedSpellings: [],
    arity: 'none',
    type: 'boolean',
    repetition: 'single',
    negated: false,
    required: false,
    description: 'load checked instruction files for this chat without saving approval',
    conflicts: ['instructions'],
    model: false,
  },
];

function managedOption(
  binding: string,
  spelling: string,
  placeholder: string,
  description: string,
): AuthoredOption {
  return {
    binding,
    spellings: [spelling],
    deprecatedSpellings: [],
    arity: 'required',
    placeholder,
    type: 'string',
    repetition: 'single',
    negated: false,
    required: false,
    description,
    conflicts: [],
    model: false,
  };
}

export const MCP_REGISTRATION_ACTIONS = [
  {
    action: 'list',
    label: 'List MCP registrations',
    effect: 'read',
    description: 'Read local MCP registrations.',
  },
  {
    action: 'add',
    label: 'Add MCP registration',
    effect: 'write',
    description: 'Preview and save an operator MCP registration.',
  },
  {
    action: 'edit',
    label: 'Edit MCP registration',
    effect: 'write',
    description: 'Preview and edit an operator MCP registration.',
  },
  {
    action: 'enable',
    label: 'Enable MCP registration',
    effect: 'write',
    description: 'Enable an operator registration for a new review.',
  },
  {
    action: 'disable',
    label: 'Disable MCP registration',
    effect: 'destructive',
    description: 'Suspend an operator registration.',
  },
  {
    action: 'remove',
    label: 'Remove MCP registration',
    effect: 'destructive',
    description: 'Remove an operator registration.',
  },
] as const;

export type McpRegistrationAction = (typeof MCP_REGISTRATION_ACTIONS)[number]['action'];
export const MCP_SECRET_ACTIONS = ['set-secret', 'remove-secret'] as const;
export type McpSecretAction = (typeof MCP_SECRET_ACTIONS)[number];
export const MCP_ATTACHMENT_ACTIONS = ['attach', 'detach'] as const;
export type McpAttachmentAction = (typeof MCP_ATTACHMENT_ACTIONS)[number];

function managedFlag(binding: string, spelling: string, description: string): AuthoredOption {
  return {
    binding,
    spellings: [spelling],
    deprecatedSpellings: [],
    arity: 'none',
    type: 'boolean',
    repetition: 'single',
    negated: false,
    required: false,
    description,
    conflicts: [],
    model: false,
  };
}

const MCP_MUTATION_OPTIONS = [
  managedOption(
    'ifRevision',
    '--if-revision',
    'revision',
    'publish only against this operator file revision',
  ),
  managedFlag('dryRun', '--dry-run', 'show a safe preview without writing'),
];

const MCP_CONNECTION_OPTIONS: readonly AuthoredOption[] = [
  managedOption('transport', '--transport', 'transport', 'stdio, http, sse or websocket'),
  managedOption('command', '--command', 'path', 'stdio executable'),
  { ...managedOption('arg', '--arg', 'value', 'stdio argument'), repetition: 'repeatable' },
  {
    ...managedOption(
      'envSecret',
      '--env-secret',
      'variable=name',
      'reference a named stdio secret',
    ),
    repetition: 'repeatable',
  },
  managedOption('url', '--url', 'https://host/path', 'network endpoint'),
  managedOption('bearerSecret', '--bearer-secret', 'name', 'reference a named HTTPS credential'),
  managedOption('connectTimeoutMs', '--connect-timeout-ms', 'ms', 'bounded connection deadline'),
  managedFlag(
    'allowLocalEndpoint',
    '--allow-local-endpoint',
    'allow the supported unauthenticated local endpoint',
  ),
];

export const CATALOG_COMMANDS = [
  {
    action: 'status',
    label: 'Catalog status',
    effect: 'read',
    description: 'Show the current local catalog and signing state.',
  },
  {
    action: 'verify',
    label: 'Verify catalog',
    effect: 'read',
    description: 'Verify the installed catalog and its current trust.',
  },
  {
    action: 'update',
    label: 'Update catalog',
    effect: 'write',
    description: 'Verify and install a signed catalog from the configured publisher.',
  },
  {
    action: 'import',
    label: 'Import catalog',
    effect: 'write',
    description: 'Install a portable signed catalog without network access.',
    argument: 'file',
    required: true,
  },
  {
    action: 'export',
    label: 'Export catalog',
    effect: 'write',
    description: 'Export the verified local catalog as a portable signed package.',
    argument: 'file',
    required: true,
  },
  {
    action: 'pin',
    label: 'Pin catalog',
    effect: 'write',
    description: 'Pin a locally verified catalog by manifest digest.',
    argument: 'generation',
    required: true,
  },
  {
    action: 'unpin',
    label: 'Unpin catalog',
    effect: 'write',
    description: 'Clear the explicit local catalog pin.',
  },
  {
    action: 'diff',
    label: 'Catalog changes',
    effect: 'read',
    description: 'Show published changes for a local generation.',
    argument: 'generation',
    required: false,
  },
] as const;
export type CatalogOperation = (typeof CATALOG_COMMANDS)[number]['action'];

export const MODEL_PREFERENCE_COMMANDS = [
  { action: 'alias', description: 'Set or clear the local label of a model.' },
  { action: 'favorite', description: 'Add or remove a model from Favorites.' },
  { action: 'hide', description: 'Hide a model from the default picker view.' },
  { action: 'show', description: 'Restore a hidden model to the picker.' },
  {
    action: 'default',
    description:
      'Choose a default model. Use inherit --scope project to remove the project override.',
  },
] as const;

export const PROVIDER_LIFECYCLE_COMMANDS = [
  { action: 'enable', state: 'enabled', label: 'Enable a reviewed provider' },
  { action: 'disable', state: 'disabled', label: 'Disable a provider' },
  { action: 'remove', state: 'removed', label: 'Remove a provider' },
] as const;
export type ProviderLifecycleOperation = (typeof PROVIDER_LIFECYCLE_COMMANDS)[number];

function modelPreferenceDescriptors(): readonly CommandDescriptor[] {
  return MODEL_PREFERENCE_COMMANDS.map(
    ({ action, description }, index): CommandDescriptor => ({
      path: ['models', action],
      label: description,
      description,
      effect: 'write',
      availability: 'implemented',
      aliases: [],
      positionals: [
        {
          name: 'model',
          binding: 'model',
          type: 'string',
          required: true,
          variadic: false,
          description: 'exact provider/model reference',
        },
        ...(action === 'alias'
          ? [
              {
                name: 'alias',
                binding: 'alias',
                type: 'string' as const,
                required: true,
                variadic: false,
                description: 'local label, or an empty string to clear',
              },
            ]
          : []),
      ],
      options: [
        managedOption('route', '--route', 'id', 'an exact declared custom route'),
        ...(action === 'default'
          ? [managedOption('scope', '--scope', 'user|project', 'default scope')]
          : []),
        ...(action === 'favorite'
          ? [
              {
                binding: 'remove',
                spellings: ['--remove'],
                deprecatedSpellings: [],
                arity: 'none' as const,
                type: 'boolean' as const,
                repetition: 'single' as const,
                negated: false,
                required: false,
                description: 'remove from Favorites',
                conflicts: [],
              },
            ]
          : []),
      ],
      executorId: 'models.' + action,
      legacyModelOrder: 36 + CATALOG_COMMANDS.length + index,
    }),
  );
}

/** Single authored authority. Future canonical aliases/options are staged until Step 10 integration. */
export const COMMAND_DESCRIPTORS: readonly CommandDescriptor[] = freezeData([
  {
    path: ['run'],
    label: 'Run workflow',
    description: 'Execute a workflow (path or id), streaming progress.',
    effect: 'write',
    availability: 'implemented',
    aliases: [],
    positionals: [
      {
        name: 'workflow',
        binding: 'workflow',
        type: 'string',
        required: true,
        variadic: false,
        description: 'workflow path or id',
      },
    ],
    options: [
      {
        binding: 'input',
        spellings: ['--input'],
        deprecatedSpellings: [],
        arity: 'required',
        type: 'string',
        repetition: 'variadic',
        negated: false,
        required: false,
        description: 'a workflow input (repeatable)',
        conflicts: [],
        placeholder: 'key=value',
      },
      {
        binding: 'secretInputsStdin',
        spellings: ['--secret-inputs-stdin'],
        deprecatedSpellings: [],
        arity: 'none',
        type: 'boolean',
        repetition: 'single',
        negated: false,
        required: false,
        description: 'read declared secret inputs from non-TTY stdin',
        conflicts: [],
      },
      {
        binding: 'allowMcpStdio',
        spellings: ['--allow-mcp-stdio'],
        deprecatedSpellings: [],
        arity: 'required',
        type: 'string',
        repetition: 'variadic',
        negated: false,
        required: false,
        description:
          'authorize a stdio MCP server by its consent digest for this invocation (repeatable)',
        conflicts: [],
        placeholder: 'digest',
      },
    ],
    executorId: 'run',
    legacyModelOrder: 0,
    opaqueParserHint: 'error: invalid run arguments; use relavium run --help.',
    allowExcessArguments: false,
  },
  {
    path: ['chat'],
    label: 'Start chat',
    description: 'Start an interactive agent chat session (REPL).',
    effect: 'write',
    availability: 'implemented',
    aliases: [],
    positionals: [],
    options: [
      managedOption('managed', '--managed', 'name', 'open a previously enrolled macOS checkout'),
      {
        binding: 'agent',
        spellings: ['--agent'],
        deprecatedSpellings: [],
        arity: 'required',
        type: 'string',
        repetition: 'single',
        negated: false,
        required: false,
        description: 'bind a specific agent (.agent.yaml path or .relavium/ id)',
        conflicts: ['continue', 'model', 'provider'],
        placeholder: 'ref',
      },
      {
        binding: 'continue',
        spellings: ['--continue'],
        deprecatedSpellings: [],
        arity: 'none',
        type: 'boolean',
        repetition: 'single',
        negated: false,
        required: false,
        description: "resume this directory's latest session",
        conflicts: ['agent', 'model', 'provider', 'print'],
        model: false,
      },
      {
        binding: 'model',
        spellings: ['--model'],
        deprecatedSpellings: [],
        arity: 'required',
        type: 'string',
        repetition: 'single',
        negated: false,
        required: false,
        description: 'select a model by exact ID or provider/model',
        conflicts: ['agent', 'continue'],
        placeholder: 'id',
        model: false,
      },
      {
        binding: 'provider',
        spellings: ['--provider'],
        deprecatedSpellings: [],
        arity: 'required',
        type: 'string',
        repetition: 'single',
        negated: false,
        required: false,
        description: 'select the provider for this fresh built-in chat',
        conflicts: ['agent', 'continue'],
        placeholder: 'id',
        model: false,
      },
      {
        binding: 'route',
        spellings: ['--route'],
        deprecatedSpellings: [],
        arity: 'required',
        type: 'string',
        repetition: 'single',
        negated: false,
        required: false,
        description: 'choose an approved custom route for --provider and --model',
        conflicts: ['agent', 'continue'],
        placeholder: 'id',
        model: false,
      },
      {
        binding: 'print',
        spellings: ['-p', '--print'],
        deprecatedSpellings: [],
        arity: 'required',
        type: 'string',
        repetition: 'single',
        negated: false,
        required: false,
        description: 'run one read-only turn; use - to read the prompt from stdin',
        conflicts: ['continue'],
        placeholder: 'prompt|-',
        model: false,
      },
      {
        binding: 'mode',
        spellings: ['--mode'],
        deprecatedSpellings: [],
        arity: 'required',
        type: 'string',
        repetition: 'single',
        negated: false,
        required: false,
        description: 'the mode of a one-shot run (-p): ask (the default) or auto',
        conflicts: ['continue'],
        placeholder: 'ask|auto',
        model: false,
      },
      {
        binding: 'acceptAutoRisks',
        spellings: ['--accept-auto-risks'],
        deprecatedSpellings: [],
        arity: 'required',
        type: 'string',
        repetition: 'single',
        negated: false,
        required: false,
        description:
          "acknowledge auto's risks for this one-shot run (with -p --mode auto); writes nothing",
        conflicts: ['continue'],
        placeholder: 'version',
        model: false,
      },
      ...CHAT_INSTRUCTION_OPTIONS,
    ],
    executorId: 'chat',
    legacyModelOrder: 1,
  },
  {
    path: ['chat', 'resume'],
    label: 'Resume chat',
    description:
      'Resume a saved chat. Choose a session interactively or pass its ID. Outside an interactive terminal the ID is required.',
    effect: 'write',
    availability: 'implemented',
    aliases: [
      {
        path: ['chat-resume'],
        deprecated: true,
      },
    ],
    positionals: [
      {
        name: 'sessionId',
        binding: 'sessionId',
        type: 'string',
        required: false,
        modelRequired: true,
        variadic: false,
        description: 'the session to resume',
      },
    ],
    options: CHAT_INSTRUCTION_OPTIONS,
    executorId: 'chat-resume',
    legacyModelOrder: 2,
  },
  {
    path: ['chat', 'list'],
    label: 'List sessions',
    description: 'List past agent sessions (id, agent, title, last activity).',
    effect: 'read',
    availability: 'implemented',
    aliases: [
      {
        path: ['chat-list'],
        deprecated: true,
      },
    ],
    positionals: [],
    options: [],
    executorId: 'chat-list',
    legacyModelOrder: 3,
  },
  {
    path: ['chat', 'export'],
    label: 'Export session',
    description: 'Export a session to a .relavium.yaml scaffold for review (ADR-0026).',
    effect: 'write',
    availability: 'implemented',
    aliases: [
      {
        path: ['chat-export'],
        deprecated: true,
      },
    ],
    positionals: [
      {
        name: 'sessionId',
        binding: 'sessionId',
        type: 'string',
        required: true,
        variadic: false,
        description: 'the session to export',
      },
    ],
    options: [
      {
        binding: 'out',
        spellings: ['--out'],
        deprecatedSpellings: [],
        arity: 'required',
        type: 'string',
        repetition: 'single',
        negated: false,
        required: false,
        description: 'write the scaffold here instead of <id>.relavium.yaml',
        conflicts: [],
        placeholder: 'path',
      },
      {
        binding: 'force',
        spellings: ['--force'],
        deprecatedSpellings: [],
        arity: 'none',
        type: 'boolean',
        repetition: 'single',
        negated: false,
        required: false,
        description: 'overwrite an existing file at the target path',
        conflicts: [],
      },
    ],
    executorId: 'chat-export',
    legacyModelOrder: 4,
  },
  {
    path: ['create'],
    label: 'Create (scaffold)',
    description: 'Scaffold a new agent or workflow via an interactive wizard.',
    effect: 'write',
    availability: 'implemented',
    aliases: [],
    positionals: [],
    options: [
      {
        binding: 'force',
        spellings: ['--force'],
        deprecatedSpellings: [],
        arity: 'none',
        type: 'boolean',
        repetition: 'single',
        negated: false,
        required: false,
        description: 'overwrite an existing project entry with the same id',
        conflicts: [],
      },
    ],
    executorId: 'create',
    legacyModelOrder: 5,
  },
  {
    path: ['export'],
    label: 'Export YAML',
    description:
      'Export a workflow/agent to a portable YAML (secret references stay placeholdered).',
    effect: 'write',
    availability: 'implemented',
    aliases: [],
    positionals: [
      {
        name: 'id',
        binding: 'id',
        type: 'string',
        required: true,
        variadic: false,
        description: 'workflow or agent id to export',
      },
    ],
    options: [
      {
        binding: 'out',
        spellings: ['--out'],
        deprecatedSpellings: [],
        arity: 'required',
        type: 'string',
        repetition: 'single',
        negated: false,
        required: false,
        description: 'write the copy here instead of <id>.<suffix> in cwd',
        conflicts: [],
        placeholder: 'path',
      },
      {
        binding: 'force',
        spellings: ['--force'],
        deprecatedSpellings: [],
        arity: 'none',
        type: 'boolean',
        repetition: 'single',
        negated: false,
        required: false,
        description: 'overwrite an existing file at the target path',
        conflicts: [],
      },
    ],
    executorId: 'export',
    legacyModelOrder: 6,
  },
  {
    path: ['import'],
    label: 'Import YAML',
    description:
      'Import an external workflow/agent YAML into the project (validated, deduplicated).',
    effect: 'write',
    availability: 'implemented',
    aliases: [],
    positionals: [
      {
        name: 'path',
        binding: 'path',
        type: 'string',
        required: true,
        variadic: false,
        description: 'path to the .relavium.yaml / .agent.yaml file',
      },
    ],
    options: [
      {
        binding: 'force',
        spellings: ['--force'],
        deprecatedSpellings: [],
        arity: 'none',
        type: 'boolean',
        repetition: 'single',
        negated: false,
        required: false,
        description: 'overwrite an existing project entry with the same id',
        conflicts: [],
      },
    ],
    executorId: 'import',
    legacyModelOrder: 7,
  },
  {
    path: ['agent'],
    label: 'Agent',
    description: 'Manage and run agents.',
    effect: 'read',
    availability: 'implemented',
    aliases: [],
    positionals: [],
    options: [],
    requiredSubcommand: 'run',
  },
  {
    path: ['agent', 'run'],
    label: 'Run agent (one-shot)',
    description:
      'Run a single agent one-shot (prompt on stdin); --fixture replays a recorded cassette.',
    effect: 'write',
    availability: 'implemented',
    aliases: [],
    positionals: [
      {
        name: 'agent',
        binding: 'agent',
        type: 'string',
        required: true,
        variadic: false,
        description: 'agent .agent.yaml path or .relavium/ id',
      },
    ],
    options: [
      {
        binding: 'input',
        spellings: ['--input'],
        deprecatedSpellings: [],
        arity: 'required',
        type: 'string',
        repetition: 'variadic',
        negated: false,
        required: false,
        description:
          'named plaintext sent with stdin to the model (repeatable; visible in process arguments, not for secrets)',
        conflicts: [],
        placeholder: 'key=value',
      },
      {
        binding: 'fixture',
        spellings: ['--fixture'],
        deprecatedSpellings: [],
        arity: 'required',
        type: 'string',
        repetition: 'single',
        negated: false,
        required: false,
        description: 'replay a recorded LLM cassette (deterministic, offline)',
        conflicts: [],
        placeholder: 'path',
      },
      {
        binding: 'allowMcpStdio',
        spellings: ['--allow-mcp-stdio'],
        deprecatedSpellings: [],
        arity: 'required',
        type: 'string',
        repetition: 'variadic',
        negated: false,
        required: false,
        description:
          'authorize a stdio MCP server by its consent digest for this invocation (repeatable)',
        conflicts: [],
        placeholder: 'digest',
      },
    ],
    executorId: 'agent.run',
    legacyModelOrder: 8,
  },
  {
    path: ['gate'],
    label: 'Resolve gate',
    description: 'Resolve a pending human gate (approve / reject / input).',
    effect: 'write',
    availability: 'implemented',
    aliases: [],
    positionals: [
      {
        name: 'runId',
        binding: 'runId',
        type: 'string',
        required: false,
        variadic: false,
        description: 'the run (omit to list with --close-private or gate list)',
        legacyDescription: 'the paused run (omit only with the list subcommand)',
      },
    ],
    options: [
      {
        binding: 'closePrivate',
        model: false,
        spellings: ['--close-private'],
        deprecatedSpellings: [],
        arity: 'required',
        type: 'string',
        repetition: 'single',
        negated: false,
        required: false,
        placeholder: 'sessionId',
        description: 'list private deliveries or review closure of the specified run for this chat',
        conflicts: [],
      },
      {
        binding: 'closeTree',
        model: false,
        spellings: ['--close-tree'],
        deprecatedSpellings: [],
        arity: 'none',
        type: 'boolean',
        repetition: 'single',
        negated: false,
        required: false,
        description: 'review and close a retained workflow tree from its root run ID',
        conflicts: [],
      },
      {
        binding: 'approve',
        spellings: ['--approve'],
        deprecatedSpellings: [],
        arity: 'none',
        type: 'boolean',
        repetition: 'single',
        negated: false,
        required: false,
        description: 'approve the gate',
        conflicts: [],
      },
      {
        binding: 'reject',
        spellings: ['--reject'],
        deprecatedSpellings: [],
        arity: 'none',
        type: 'boolean',
        repetition: 'single',
        negated: false,
        required: false,
        description: 'reject the gate',
        conflicts: [],
      },
      {
        binding: 'comment',
        spellings: ['--comment'],
        deprecatedSpellings: [],
        arity: 'required',
        type: 'string',
        repetition: 'single',
        negated: false,
        required: false,
        description: 'a decision comment (with --approve / --reject)',
        conflicts: [],
        placeholder: 'text',
      },
      {
        binding: 'input',
        spellings: ['--input'],
        deprecatedSpellings: [],
        arity: 'required',
        type: 'string',
        repetition: 'single',
        negated: false,
        required: false,
        description: 'provide input for a gate_type=input gate (JSON, else a raw string)',
        conflicts: [],
        placeholder: 'value',
      },
      {
        binding: 'gate',
        spellings: ['--gate'],
        deprecatedSpellings: [],
        arity: 'required',
        type: 'string',
        repetition: 'single',
        negated: false,
        required: false,
        description: 'which pending gate to resolve (required when more than one is pending)',
        conflicts: [],
        placeholder: 'gateId',
      },
      {
        binding: 'secretStdin',
        spellings: ['--secret-stdin'],
        deprecatedSpellings: [],
        arity: 'none',
        type: 'boolean',
        repetition: 'single',
        negated: false,
        required: false,
        description:
          "read the run's secret inputs from stdin as name=value lines (never passed as arguments)",
        conflicts: [],
      },
      {
        binding: 'allowMcpStdio',
        spellings: ['--allow-mcp-stdio'],
        deprecatedSpellings: [],
        arity: 'required',
        type: 'string',
        repetition: 'variadic',
        negated: false,
        required: false,
        description:
          'authorize a stdio MCP server by its consent digest for this invocation (repeatable)',
        conflicts: [],
        placeholder: 'digest',
      },
    ],
    executorId: 'gate',
    legacyModelOrder: 9,
  },
  {
    path: ['gate', 'list'],
    label: 'List gates',
    description: 'List pending human gates (all paused runs, or one run).',
    effect: 'read',
    availability: 'implemented',
    aliases: [],
    positionals: [
      {
        name: 'runId',
        binding: 'runId',
        type: 'string',
        required: false,
        variadic: false,
        description: 'a single run to inspect (omit ⇒ all paused runs)',
      },
    ],
    options: [],
    executorId: 'gate.list',
    legacyModelOrder: 11,
  },
  {
    path: ['budget'],
    label: 'Budget',
    description: 'Resolve recorded budget authorization.',
    effect: 'read',
    availability: 'implemented',
    aliases: [],
    positionals: [],
    options: [],
  },
  {
    path: ['budget', 'resume'],
    label: 'Resolve budget gate',
    description: 'Approve the exact frozen microcents or reject a budget gate.',
    effect: 'write',
    availability: 'implemented',
    aliases: [],
    positionals: [
      {
        name: 'runId',
        binding: 'runId',
        type: 'string',
        required: true,
        variadic: false,
        description: 'the budget-paused run',
      },
    ],
    options: [
      {
        binding: 'approveAmount',
        spellings: ['--approve-amount'],
        deprecatedSpellings: [],
        arity: 'required',
        type: 'string',
        repetition: 'single',
        negated: false,
        required: false,
        description: 'approve exactly the recorded frozen amount (including zero)',
        conflicts: [],
        placeholder: 'microcents',
      },
      {
        binding: 'abort',
        spellings: ['--abort'],
        deprecatedSpellings: [],
        arity: 'none',
        type: 'boolean',
        repetition: 'single',
        negated: false,
        required: false,
        description: 'reject the budget gate without provider or tool execution',
        conflicts: [],
      },
      {
        binding: 'gate',
        spellings: ['--gate'],
        deprecatedSpellings: [],
        arity: 'required',
        type: 'string',
        repetition: 'single',
        negated: false,
        required: false,
        description: 'which budget gate to resolve when multiple are pending',
        conflicts: [],
        placeholder: 'gateId',
      },
      {
        binding: 'secretStdin',
        spellings: ['--secret-stdin'],
        deprecatedSpellings: [],
        arity: 'none',
        type: 'boolean',
        repetition: 'single',
        negated: false,
        required: false,
        description:
          "read the run's secret inputs from stdin as name=value lines (never passed as arguments)",
        conflicts: [],
      },
      {
        binding: 'allowMcpStdio',
        spellings: ['--allow-mcp-stdio'],
        deprecatedSpellings: [],
        arity: 'required',
        type: 'string',
        repetition: 'variadic',
        negated: false,
        required: false,
        description:
          'authorize a stdio MCP server by its consent digest for this invocation (repeatable)',
        conflicts: [],
        placeholder: 'digest',
      },
    ],
    executorId: 'budget.resume',
    legacyModelOrder: 10,
  },
  {
    path: ['models'],
    label: 'List models',
    description: 'List the local model catalog. Run models refresh to check connected lists.',
    effect: 'read',
    availability: 'implemented',
    aliases: [],
    positionals: [],
    options: [],
    executorId: 'models',
    legacyModelOrder: 15,
  },
  ...modelPreferenceDescriptors(),
  {
    path: ['models', 'add'],
    label: 'Add a model',
    description: 'Declare an exact chat model on an imported provider route.',
    effect: 'write',
    availability: 'implemented',
    aliases: [],
    positionals: [
      {
        name: 'model',
        binding: 'model',
        type: 'string',
        required: true,
        variadic: false,
        description: 'exact provider/model reference',
      },
    ],
    options: [
      managedFlag('streaming', '--streaming', 'declare verified streaming chat support'),
      managedFlag(
        'localExecution',
        '--local-execution',
        'confirm this model runs on device without upstream charges',
      ),
      managedOption('route', '--route', 'id', 'an exact declared custom route'),
      {
        ...managedOption(
          'contextTokens',
          '--context-tokens',
          'tokens',
          'verified model context limit',
        ),
        required: true,
        model: true,
      },
      {
        ...managedOption(
          'maxOutputTokens',
          '--max-output-tokens',
          'tokens',
          'verified model output limit',
        ),
        required: true,
        model: true,
      },
    ],
    executorId: 'models.add',
    legacyModelOrder:
      36 +
      CATALOG_COMMANDS.length +
      MODEL_PREFERENCE_COMMANDS.length +
      PROVIDER_LIFECYCLE_COMMANDS.length,
  },
  {
    path: ['models', 'explain'],
    label: 'Inspect model',
    description: 'Inspect an exact provider and model in the local catalog or an imported draft.',
    effect: 'read',
    availability: 'implemented',
    aliases: [],
    positionals: [
      {
        name: 'model',
        binding: 'model',
        type: 'string',
        required: true,
        variadic: false,
        description: 'provider/model, or the exact upstream ID with --provider',
      },
    ],
    options: [
      {
        binding: 'provider',
        spellings: ['--provider'],
        deprecatedSpellings: [],
        arity: 'required',
        type: 'string',
        repetition: 'single',
        negated: false,
        required: false,
        placeholder: 'id',
        description: 'use the model argument as the upstream ID for this provider',
        conflicts: [],
      },
      {
        binding: 'route',
        spellings: ['--route'],
        deprecatedSpellings: [],
        arity: 'required',
        type: 'string',
        repetition: 'single',
        negated: false,
        required: false,
        placeholder: 'id',
        description: 'select the exact route for a catalog entry or local draft',
        conflicts: [],
      },
    ],
    executorId: 'models.explain',
    legacyModelOrder: 33,
  },
  {
    path: ['models', 'refresh'],
    label: 'Refresh models',
    description: 'Check connected model lists and refresh built-in model metadata.',
    effect: 'write',
    availability: 'implemented',
    aliases: [],
    positionals: [],
    options: [
      {
        binding: 'providers',
        spellings: ['--providers'],
        deprecatedSpellings: [],
        arity: 'none',
        type: 'boolean',
        repetition: 'single',
        negated: false,
        required: false,
        description: "availability only — each connected provider's live model list",
        conflicts: [],
      },
      {
        binding: 'catalog',
        spellings: ['--catalog'],
        deprecatedSpellings: [],
        arity: 'none',
        type: 'boolean',
        repetition: 'single',
        negated: false,
        required: false,
        description: 'built-in model metadata only. Use catalog update for the signed catalog.',
        conflicts: [],
      },
    ],
    executorId: 'models.refresh',
    legacyModelOrder: 16,
  },
  {
    path: ['models', 'pricing'],
    label: 'Set model pricing',
    description:
      'Set your own price for a model — it overrides the catalog (you hold the invoice). --clear removes it.',
    effect: 'write',
    availability: 'implemented',
    aliases: [],
    positionals: [
      {
        name: 'model',
        binding: 'model',
        type: 'string',
        required: true,
        variadic: false,
        description: 'the model id to price',
      },
    ],
    options: [
      {
        binding: 'provider',
        spellings: ['--provider'],
        deprecatedSpellings: [],
        arity: 'required',
        type: 'string',
        repetition: 'single',
        negated: false,
        required: true,
        description: 'the provider that serves the model (must be registered)',
        conflicts: [],
        placeholder: 'slug',
      },
      managedOption('route', '--route', 'id', 'declared route of the imported provider'),
      managedOption(
        'bindingPolicy',
        '--binding-policy',
        'file',
        'private operator-owned TOML route policy',
      ),
      managedOption(
        'rateFile',
        '--rate-file',
        'file',
        'dated rate schedule for an exact approved route',
      ),
      managedFlag('dryRun', '--dry-run', 'preview an approved route price change without saving'),
      managedOption(
        'ifRevision',
        '--if-revision',
        'revision',
        'require the previewed route price revision (zero if absent)',
      ),
      {
        binding: 'input',
        spellings: ['--input-price'],
        deprecatedSpellings: ['--input'],
        arity: 'required',
        type: 'string',
        repetition: 'single',
        negated: false,
        required: false,
        description:
          'input (prompt) price, USD per million tokens — required WITH --output when either is given; omit both to price only media',
        conflicts: [],
        placeholder: 'usd-per-mtok',
      },
      {
        binding: 'output',
        spellings: ['--output-price'],
        deprecatedSpellings: ['--output'],
        arity: 'required',
        type: 'string',
        repetition: 'single',
        negated: false,
        required: false,
        description:
          'output (completion) price, USD per million tokens — required WITH --input when either is given; omit both to price only media',
        conflicts: [],
        placeholder: 'usd-per-mtok',
      },
      {
        binding: 'cached',
        spellings: ['--cached'],
        deprecatedSpellings: [],
        arity: 'required',
        type: 'string',
        repetition: 'single',
        negated: false,
        required: false,
        description:
          "cache-read price, USD per million tokens; omitted ⇒ the catalog's cache discount, applied to your input rate",
        conflicts: [],
        placeholder: 'usd-per-mtok',
      },
      {
        binding: 'image',
        spellings: ['--image'],
        deprecatedSpellings: [],
        arity: 'required',
        type: 'string',
        repetition: 'single',
        negated: false,
        required: false,
        description: 'image-output price, USD per image',
        conflicts: [],
        placeholder: 'usd-per-image',
      },
      {
        binding: 'audio',
        spellings: ['--audio'],
        deprecatedSpellings: [],
        arity: 'required',
        type: 'string',
        repetition: 'single',
        negated: false,
        required: false,
        description: 'audio-output price, USD per second',
        conflicts: [],
        placeholder: 'usd-per-second',
      },
      {
        binding: 'video',
        spellings: ['--video'],
        deprecatedSpellings: [],
        arity: 'required',
        type: 'string',
        repetition: 'single',
        negated: false,
        required: false,
        description: 'video-output price, USD per second',
        conflicts: [],
        placeholder: 'usd-per-second',
      },
      {
        binding: 'clear',
        spellings: ['--clear'],
        deprecatedSpellings: [],
        arity: 'none',
        type: 'boolean',
        repetition: 'single',
        negated: false,
        required: false,
        description: "remove your price for this model — it falls back to the catalog's",
        conflicts: [],
      },
    ],
    executorId: 'models.pricing',
    legacyModelOrder: 17,
  },
  {
    path: ['mcp'],
    label: 'MCP',
    description: 'Manage Model Context Protocol registrations and access.',
    effect: 'read',
    availability: 'implemented',
    aliases: [],
    positionals: [],
    options: [],
  },
  ...MCP_REGISTRATION_ACTIONS.map(
    (command, index): CommandDescriptor => ({
      path: ['mcp', command.action],
      label: command.label,
      description: command.description,
      effect: command.effect,
      availability: 'implemented',
      aliases: [],
      positionals:
        command.action === 'list'
          ? []
          : [
              {
                name: 'name',
                binding: 'name',
                type: 'string',
                required: true,
                variadic: false,
                description: 'registered MCP server name',
              },
            ],
      options:
        command.action === 'list'
          ? [managedOption('offset', '--offset', 'offset', 'start at the reported MCP page offset')]
          : [
              ...MCP_MUTATION_OPTIONS.map((option) => ({
                ...option,
                model: true,
                modelRequired: option.binding === 'ifRevision',
              })),
              ...(command.action === 'add' || command.action === 'edit'
                ? MCP_CONNECTION_OPTIONS
                : []),
              ...(command.action === 'edit'
                ? [
                    {
                      ...managedOption(
                        'clear',
                        '--clear',
                        'field',
                        'clear an optional connection field',
                      ),
                      repetition: 'repeatable' as const,
                    },
                  ]
                : []),
              ...(command.action === 'remove'
                ? [
                    {
                      ...managedFlag('force', '--force', 'confirm removal in non-TTY use'),
                      model: true,
                      modelRequired: true,
                    },
                  ]
                : []),
            ],
      executorId: 'mcp.' + command.action,
      legacyModelOrder:
        36 +
        CATALOG_COMMANDS.length +
        MODEL_PREFERENCE_COMMANDS.length +
        PROVIDER_LIFECYCLE_COMMANDS.length +
        1 +
        index,
    }),
  ),
  {
    path: ['mcp', 'test'],
    label: 'Test MCP connection',
    description: 'Connect once and discover MCP tools without running them.',
    effect: 'write',
    availability: 'implemented',
    aliases: [],
    positionals: [
      {
        name: 'name',
        binding: 'name',
        type: 'string',
        required: true,
        variadic: false,
        description: 'registered MCP server name',
      },
    ],
    options: [
      {
        ...managedOption(
          'allowMcpStdio',
          '--allow-mcp-stdio',
          'digest',
          'approve the exact local program for this test',
        ),
        repetition: 'repeatable',
      },
    ],
    executorId: 'mcp.test',
    legacyModelOrder:
      37 +
      CATALOG_COMMANDS.length +
      MODEL_PREFERENCE_COMMANDS.length +
      PROVIDER_LIFECYCLE_COMMANDS.length +
      MCP_REGISTRATION_ACTIONS.length,
  },
  ...MCP_SECRET_ACTIONS.map(
    (action, index): CommandDescriptor => ({
      path: ['mcp', action],
      label: action === 'set-secret' ? 'Store MCP credential' : 'Remove MCP credential',
      description:
        action === 'set-secret'
          ? 'Store an MCP secret using masked input or bounded stdin.'
          : 'Withdraw and remove a stored MCP credential.',
      effect: action === 'set-secret' ? 'write' : 'destructive',
      availability: 'implemented',
      aliases: [],
      positionals: [
        {
          name: 'name',
          binding: 'name',
          type: 'string',
          required: true,
          variadic: false,
          description: 'MCP secret reference name',
        },
      ],
      options: [
        managedOption('server', '--server', 'name', 'address a registered HTTPS server'),
        managedOption(
          'ifRevision',
          '--if-revision',
          'revision',
          'compare the current credential revision',
        ),
        ...(action === 'remove-secret'
          ? [
              managedOption(
                'scope',
                '--scope',
                'source',
                'address operator, workspace, or project custody',
              ),
              managedFlag('force', '--force', 'confirm credential removal in non-TTY use'),
            ]
          : [
              managedOption(
                'sseContinuationPath',
                '--sse-continuation-path',
                'path',
                'review an exact same-origin SSE continuation path',
              ),
            ]),
      ],
      executorId: 'mcp.' + action,
      legacyModelOrder:
        38 +
        CATALOG_COMMANDS.length +
        MODEL_PREFERENCE_COMMANDS.length +
        PROVIDER_LIFECYCLE_COMMANDS.length +
        MCP_REGISTRATION_ACTIONS.length +
        index,
    }),
  ),
  ...MCP_ATTACHMENT_ACTIONS.map(
    (action, index): CommandDescriptor => ({
      path: ['mcp', action],
      label: action === 'attach' ? 'Attach MCP tools' : 'Detach MCP tools',
      description:
        action === 'attach'
          ? 'Review an exact tool selection for the built-in chat agent.'
          : 'Withdraw an existing scoped MCP attachment.',
      effect: action === 'attach' ? 'write' : 'destructive',
      availability: 'implemented',
      aliases: [],
      positionals: [
        {
          name: 'name',
          binding: 'name',
          type: 'string',
          required: true,
          variadic: false,
          description: 'registered MCP server name',
        },
      ],
      options: [
        managedOption('scope', '--scope', 'scope', 'choose operator or project scope'),
        ...(action === 'attach'
          ? [
              {
                ...managedOption('tool', '--tool', 'id', 'choose one exact tool ID'),
                repetition: 'repeatable' as const,
              },
              {
                ...managedOption(
                  'allowMcpStdio',
                  '--allow-mcp-stdio',
                  'digest',
                  'approve the exact stdio program for this invocation',
                ),
                repetition: 'repeatable' as const,
              },
            ]
          : [
              managedOption(
                'ifRevision',
                '--if-revision',
                'revision',
                'compare the current attachment or Auto revision',
              ),
              managedFlag('autoOnly', '--auto-only', 'stop Auto use and keep the attachment'),
              managedFlag('force', '--force', 'confirm attachment withdrawal in non-TTY use'),
            ]),
      ],
      executorId: 'mcp.' + action,
      legacyModelOrder:
        38 +
        CATALOG_COMMANDS.length +
        MODEL_PREFERENCE_COMMANDS.length +
        PROVIDER_LIFECYCLE_COMMANDS.length +
        MCP_REGISTRATION_ACTIONS.length +
        MCP_SECRET_ACTIONS.length +
        index,
    }),
  ),
  {
    path: ['catalog'],
    label: 'Catalog',
    description: 'Inspect and manage the local signed model catalog.',
    effect: 'read',
    availability: 'implemented',
    aliases: [],
    positionals: [],
    options: [],
  },
  ...CATALOG_COMMANDS.map(
    (command, index): CommandDescriptor => ({
      path: ['catalog', command.action],
      label: command.label,
      description: command.description,
      effect: command.effect,
      availability: 'implemented',
      aliases: [],
      positionals:
        'argument' in command
          ? [
              {
                name: command.argument,
                binding: command.argument,
                type: 'string',
                required: command.required,
                variadic: false,
                description:
                  command.argument === 'file'
                    ? 'portable signed catalog file'
                    : 'full manifest digest',
              },
            ]
          : [],
      options: [],
      executorId: 'catalog.' + command.action,
      legacyModelOrder: 36 + index,
    }),
  ),
  {
    path: ['provider'],
    label: 'Provider',
    description: 'Manage providers and API keys in the OS keychain.',
    effect: 'read',
    availability: 'implemented',
    aliases: [],
    positionals: [],
    options: [],
  },
  ...PROVIDER_LIFECYCLE_COMMANDS.map(
    (operation, index): CommandDescriptor => ({
      path: ['provider', operation.action],
      label: operation.label,
      description: operation.label + '.',
      effect: operation.action === 'enable' ? 'write' : 'destructive',
      availability: 'implemented',
      aliases: [],
      positionals: [
        {
          name: 'provider',
          binding: 'provider',
          type: 'string',
          required: true,
          variadic: false,
          description: 'exact imported provider ID',
        },
      ],
      options:
        operation.action === 'enable'
          ? []
          : [
              {
                binding: 'force',
                spellings: ['--force'],
                deprecatedSpellings: [],
                arity: 'none',
                type: 'boolean',
                negated: false,
                required: false,
                repetition: 'single',
                description: 'confirm the connection change in an unattended command',
                conflicts: [],
              },
            ],
      executorId: 'provider.' + operation.action,
      legacyModelOrder: 36 + CATALOG_COMMANDS.length + MODEL_PREFERENCE_COMMANDS.length + index,
    }),
  ),
  {
    path: ['provider', 'checks'],
    label: 'Provider checks',
    description: 'Read local model check history without contacting providers.',
    effect: 'read',
    availability: 'implemented',
    aliases: [],
    positionals: [],
    options: [
      managedOption(
        'page',
        '--page',
        'number',
        'page of 50 checks, starting at 1 with uncertain outcomes first',
      ),
    ],
    executorId: 'provider.checks',
    legacyModelOrder:
      38 +
      CATALOG_COMMANDS.length +
      MODEL_PREFERENCE_COMMANDS.length +
      PROVIDER_LIFECYCLE_COMMANDS.length +
      MCP_REGISTRATION_ACTIONS.length +
      MCP_SECRET_ACTIONS.length +
      MCP_ATTACHMENT_ACTIONS.length,
  },
  {
    path: ['provider', 'list'],
    label: 'List providers',
    description: 'List providers locally. Authorized verification can send paid requests.',
    effect: 'write',
    availability: 'implemented',
    aliases: [],
    positionals: [],
    options: [
      {
        binding: 'verify',
        spellings: ['--verify'],
        deprecatedSpellings: [],
        arity: 'none',
        type: 'boolean',
        repetition: 'single',
        negated: false,
        required: false,
        description: 'preview potentially paid tests on registered provider models',
        conflicts: [],
      },
      managedOption(
        'authorizeChecks',
        '--authorize-checks',
        'scope',
        'run the exact paid batch previewed by --verify',
      ),
    ],
    executorId: 'provider.list',
    legacyModelOrder: 18,
  },
  {
    path: ['provider', 'add'],
    label: 'Add provider',
    description: 'Register a provider.',
    effect: 'write',
    availability: 'implemented',
    aliases: [],
    positionals: [
      {
        name: 'name',
        binding: 'name',
        type: 'string',
        required: true,
        variadic: false,
        description: 'provider name (e.g. anthropic)',
      },
    ],
    options: [
      {
        ...managedOption('protocol', '--protocol', 'protocol', 'required with a custom base URL'),
        model: true,
      },
      {
        ...managedOption(
          'authMode',
          '--auth-mode',
          'mode',
          'authentication header mode for a custom provider',
        ),
        model: true,
      },

      {
        binding: 'baseUrl',
        spellings: ['--base-url'],
        deprecatedSpellings: [],
        arity: 'required',
        type: 'string',
        repetition: 'single',
        negated: false,
        required: false,
        description: 'override the provider base URL',
        conflicts: [],
        placeholder: 'url',
      },
      {
        binding: 'pricingUrl',
        spellings: ['--pricing-url'],
        deprecatedSpellings: [],
        arity: 'required',
        type: 'string',
        repetition: 'single',
        negated: false,
        required: false,
        description: 'override the pricing reference page (where you find model prices)',
        conflicts: [],
        placeholder: 'url',
      },
    ],
    executorId: 'provider.add',
    legacyModelOrder: 19,
  },
  {
    path: ['provider', 'set-key'],
    label: 'Set provider key',
    description: 'Store a provider API key in the OS keychain (the key is read from stdin).',
    effect: 'write',
    availability: 'implemented',
    aliases: [],
    positionals: [
      {
        name: 'name',
        binding: 'name',
        type: 'string',
        required: true,
        variadic: false,
        description: 'provider name (e.g. anthropic)',
      },
    ],
    options: [
      { ...PROVIDER_ROUTE_OPTION, model: false },
      { ...PROVIDER_BINDING_POLICY_OPTION, model: false },
    ],
    executorId: 'provider.set-key',
    legacyModelOrder: 20,
  },
  {
    path: ['provider', 'remove-key'],
    label: 'Remove provider key',
    description: 'Remove a provider API key from the OS keychain.',
    effect: 'destructive',
    availability: 'implemented',
    aliases: [],
    positionals: [
      {
        name: 'name',
        binding: 'name',
        type: 'string',
        required: true,
        variadic: false,
        description: 'provider name (e.g. anthropic)',
      },
    ],
    options: [
      {
        binding: 'force',
        spellings: ['--force'],
        deprecatedSpellings: [],
        arity: 'none',
        type: 'boolean',
        repetition: 'single',
        negated: false,
        required: false,
        description:
          'remove the stored key without confirmation (required outside an interactive terminal)',
        conflicts: [],
        model: false,
      },
      { ...PROVIDER_ROUTE_OPTION, model: false },
      {
        binding: 'ifDraft',
        spellings: ['--if-draft'],
        deprecatedSpellings: [],
        arity: 'required',
        type: 'string',
        repetition: 'single',
        negated: false,
        required: false,
        description: 'refuse removal unless the custom draft matches this saved version',
        conflicts: [],
        placeholder: 'revision:sha256',
        model: false,
      },
    ],
    executorId: 'provider.remove-key',
    legacyModelOrder: 22,
  },
  {
    path: ['provider', 'test'],
    label: 'Test provider key',
    description: 'Test a connection live. A text check may incur charges.',
    effect: 'write',
    availability: 'implemented',
    aliases: [],
    positionals: [
      {
        name: 'name',
        binding: 'name',
        type: 'string',
        required: true,
        variadic: false,
        description: 'provider name (e.g. anthropic)',
      },
    ],
    options: [
      { ...PROVIDER_ROUTE_OPTION, model: false },
      { ...PROVIDER_BINDING_POLICY_OPTION, model: false },
      {
        binding: 'model',
        spellings: ['--model'],
        deprecatedSpellings: [],
        arity: 'required',
        type: 'string',
        repetition: 'single',
        negated: false,
        required: false,
        description: 'model for one potentially paid text check (defaults to the starter)',
        conflicts: [],
        placeholder: 'id',
      },
    ],
    executorId: 'provider.test',
    legacyModelOrder: 23,
  },
  {
    path: ['provider', 'refresh'],
    label: 'Refresh provider models',
    description: 'Refresh model availability for one approved custom provider route.',
    effect: 'write',
    availability: 'implemented',
    aliases: [],
    positionals: [
      {
        name: 'name',
        binding: 'name',
        type: 'string',
        required: true,
        variadic: false,
        description: 'imported provider ID',
      },
    ],
    options: [
      { ...PROVIDER_ROUTE_OPTION, model: false },
      { ...PROVIDER_BINDING_POLICY_OPTION, model: false },
    ],
    executorId: 'provider.refresh',
    legacyModelOrder: 34,
  },
  {
    path: ['provider', 'probe'],
    label: 'Probe provider model',
    description: 'Send a potentially paid synthetic request on an approved model route.',
    effect: 'write',
    availability: 'implemented',
    aliases: [],
    positionals: [
      {
        name: 'name',
        binding: 'name',
        type: 'string',
        required: true,
        variadic: false,
        description: 'imported provider ID',
      },
    ],
    options: [
      { ...PROVIDER_ROUTE_OPTION, model: false },
      { ...PROVIDER_BINDING_POLICY_OPTION, model: false },
      {
        binding: 'model',
        spellings: ['--model'],
        deprecatedSpellings: [],
        arity: 'required',
        type: 'string',
        repetition: 'single',
        negated: false,
        required: true,
        description: 'exact model ID on the reviewed route',
        conflicts: [],
        placeholder: 'id',
      },
    ],
    executorId: 'provider.probe',
    legacyModelOrder: 35,
  },
  {
    path: ['provider', 'validate'],
    label: 'Validate provider definition',
    description: 'Check a TOML or YAML provider definition offline.',
    effect: 'read',
    availability: 'implemented',
    aliases: [],
    positionals: [
      {
        name: 'file',
        binding: 'file',
        type: 'string',
        required: true,
        variadic: false,
        description: 'path to the provider definition',
      },
    ],
    options: [],
    executorId: 'provider.validate',
    legacyModelOrder: 27,
  },
  {
    path: ['provider', 'import'],
    label: 'Import provider draft',
    description: 'Save a TOML or YAML provider definition as an inactive draft.',
    effect: 'write',
    availability: 'implemented',
    aliases: [],
    positionals: [
      {
        name: 'file',
        binding: 'file',
        type: 'string',
        required: true,
        variadic: false,
        description: 'path to the provider definition',
      },
    ],
    options: [
      {
        binding: 'replace',
        spellings: ['--replace'],
        deprecatedSpellings: [],
        arity: 'required',
        type: 'string',
        repetition: 'single',
        negated: false,
        required: false,
        placeholder: 'revision:sha256',
        description: 'replace only the exact saved draft revision shown by provider explain',
        conflicts: [],
        model: false,
      },
    ],
    executorId: 'provider.import',
    legacyModelOrder: 28,
  },
  {
    path: ['provider', 'explain'],
    label: 'Inspect provider draft',
    description: 'Show the status and identity of an imported provider draft.',
    effect: 'read',
    availability: 'implemented',
    aliases: [],
    positionals: [
      {
        name: 'id',
        binding: 'id',
        type: 'string',
        required: true,
        variadic: false,
        description: 'provider ID',
      },
    ],
    options: [
      {
        binding: 'route',
        spellings: ['--route'],
        deprecatedSpellings: [],
        arity: 'required',
        type: 'string',
        repetition: 'single',
        negated: false,
        required: false,
        description: 'route ID to inspect (defaults to default)',
        conflicts: [],
        placeholder: 'id',
      },
    ],
    executorId: 'provider.explain',
    legacyModelOrder: 29,
  },
  {
    path: ['provider', 'init'],
    label: 'Scaffold provider definition',
    description: 'Generate an editable TOML or YAML provider definition.',
    effect: 'write',
    availability: 'implemented',
    aliases: [],
    positionals: [
      {
        name: 'id',
        binding: 'id',
        type: 'string',
        required: true,
        variadic: false,
        description: 'custom provider ID',
      },
    ],
    options: PORTABLE_PROVIDER_OUTPUT_OPTIONS,
    executorId: 'provider.init',
    legacyModelOrder: 30,
  },
  {
    path: ['provider', 'export'],
    label: 'Export provider draft',
    description: 'Export the portable definition of an imported provider draft.',
    effect: 'write',
    availability: 'implemented',
    aliases: [],
    positionals: [
      {
        name: 'id',
        binding: 'id',
        type: 'string',
        required: true,
        variadic: false,
        description: 'provider ID',
      },
    ],
    options: PORTABLE_PROVIDER_OUTPUT_OPTIONS,
    executorId: 'provider.export',
    legacyModelOrder: 31,
  },
  {
    path: ['provider', 'rebind'],
    label: 'Review and approve provider route',
    description: 'Record approval of one imported provider route and credential source.',
    effect: 'write',
    availability: 'implemented',
    aliases: [],
    positionals: [
      {
        name: 'id',
        binding: 'id',
        type: 'string',
        required: true,
        variadic: false,
        description: 'custom provider ID',
      },
    ],
    options: [
      { ...PROVIDER_ROUTE_OPTION, description: 'route ID to approve (defaults to default)' },
      PROVIDER_BINDING_POLICY_OPTION,
    ],
    executorId: 'provider.rebind',
    legacyModelOrder: 32,
  },
  {
    path: ['media'],
    label: 'Media',
    description: 'Manage local media storage.',
    effect: 'read',
    availability: 'implemented',
    aliases: [],
    positionals: [],
    options: [],
  },
  {
    path: ['media', 'prune-temporaries'],
    label: 'Prune legacy media temporaries',
    description: 'Remove legacy temporary media after all old producers are stopped.',
    effect: 'destructive',
    availability: 'implemented',
    aliases: [],
    positionals: [],
    options: [
      {
        binding: 'legacyOffline',
        spellings: ['--legacy-offline'],
        deprecatedSpellings: [],
        arity: 'none',
        type: 'boolean',
        repetition: 'single',
        negated: false,
        required: false,
        description: 'acknowledge that all old media producers are stopped',
        conflicts: [],
      },
      {
        binding: 'force',
        spellings: ['--force'],
        deprecatedSpellings: [],
        arity: 'none',
        type: 'boolean',
        repetition: 'single',
        negated: false,
        required: false,
        description: 'authorize legacy temporary media deletion',
        conflicts: [],
      },
    ],
    executorId: 'media.prune-temporaries',
    legacyModelOrder: 21,
    opaqueParserHint: 'error: invalid media maintenance arguments.',
    allowExcessArguments: false,
  },
  {
    path: ['permissions'],
    label: 'Permissions',
    description:
      'List and delete the commands an earlier version remembered; they have no effect any more.',
    effect: 'read',
    availability: 'implemented',
    aliases: [],
    positionals: [],
    options: [],
  },
  {
    path: ['permissions', 'list'],
    label: 'List remembered commands',
    description:
      'List the commands an earlier version remembered for this project: program name, argument count and date, never the command itself. They have no effect any more.',
    effect: 'read',
    availability: 'implemented',
    aliases: [],
    positionals: [],
    options: [],
    executorId: 'permissions.list',
    legacyModelOrder: 25,
  },
  {
    path: ['permissions', 'revoke'],
    label: 'Revoke remembered commands',
    description:
      'Remove an inactive legacy record by number in this project. --all removes records for every project and tries to remove their verification key. Live tool, Web and MCP access stays unchanged.',
    legacyDescription:
      'Delete one remembered command by its number in the list, or every remembered command with --all. They have no effect any more.',
    effect: 'destructive',
    availability: 'implemented',
    aliases: [],
    positionals: [
      {
        name: 'number',
        binding: 'number',
        type: 'string',
        required: false,
        variadic: false,
        description: 'the number shown by `permissions list` (omit with --all)',
      },
    ],
    options: [
      {
        binding: 'all',
        spellings: ['--all'],
        deprecatedSpellings: [],
        arity: 'none',
        type: 'boolean',
        repetition: 'single',
        negated: false,
        required: false,
        description:
          'remove inactive records for every project and try to delete their verification key',
        legacyDescription: 'delete every remembered command, for every project, and its key',
        conflicts: [],
      },
    ],
    executorId: 'permissions.revoke',
    legacyModelOrder: 26,
    allowExcessArguments: false,
  },
  {
    path: ['list'],
    label: 'List workflows',
    description:
      'List discovered workflows (or, with --agents, agents) in the current project, or with --runs every recorded run.',
    effect: 'read',
    availability: 'implemented',
    aliases: [],
    positionals: [],
    options: [
      {
        binding: 'agents',
        spellings: ['--agents'],
        deprecatedSpellings: [],
        arity: 'none',
        type: 'boolean',
        repetition: 'single',
        negated: false,
        required: false,
        description: 'list agents instead of workflows',
        conflicts: ['runs'],
      },
      {
        binding: 'runs',
        spellings: ['--runs'],
        deprecatedSpellings: [],
        arity: 'none',
        type: 'boolean',
        repetition: 'single',
        negated: false,
        required: false,
        description: 'list recorded runs, newest first, instead of workflows',
        conflicts: ['agents'],
      },
    ],
    executorId: 'list',
    legacyModelOrder: 12,
  },
  {
    path: ['logs'],
    label: 'Show run logs',
    description: 'Print the persisted event stream for a past run.',
    effect: 'read',
    availability: 'implemented',
    aliases: [],
    positionals: [
      {
        name: 'runId',
        binding: 'runId',
        type: 'string',
        required: true,
        variadic: false,
        description: 'the run to print',
      },
    ],
    options: [
      {
        binding: 'failed',
        spellings: ['--failed'],
        deprecatedSpellings: [],
        arity: 'none',
        type: 'boolean',
        repetition: 'single',
        negated: false,
        required: false,
        description: "print only the events that carry a failure, and the run's closing event",
        conflicts: [],
        // The strict legacy model manifest stays as it was (ADR-0110); the grammar and help carry the flag.
        model: false,
      },
      {
        binding: 'follow',
        spellings: ['--follow'],
        deprecatedSpellings: [],
        arity: 'none',
        type: 'boolean',
        repetition: 'single',
        negated: false,
        required: false,
        description:
          'keep printing new events as they are recorded, until the run ends, waits at a gate, or has no process left to write to it',
        conflicts: [],
        model: false,
      },
    ],
    executorId: 'logs',
    legacyModelOrder: 13,
  },
  {
    path: ['status'],
    label: 'Show status',
    description: 'Show active/paused runs, or one run by id, and their per-node status.',
    effect: 'read',
    availability: 'implemented',
    aliases: [],
    positionals: [
      {
        name: 'runId',
        binding: 'runId',
        type: 'string',
        required: false,
        variadic: false,
        description: 'one run to show, active or finished (omit ⇒ every active run)',
      },
    ],
    options: [],
    executorId: 'status',
    legacyModelOrder: 14,
  },
  {
    path: ['init'],
    label: 'Init',
    description: 'Initialize a .relavium/ directory in the current project.',
    effect: 'write',
    availability: 'implemented',
    aliases: [],
    positionals: [],
    options: [
      managedOption(
        'managed',
        '--managed',
        'name',
        'enroll a separate checkout from the current Git repository',
      ),
      managedOption(
        'mount',
        '--mount',
        'directory',
        'use this existing private, empty directory as the mount',
      ),
      managedOption(
        'revision',
        '--revision',
        'commit',
        'use this full Git commit ID for the managed checkout',
      ),
    ],
    executorId: 'init',
    legacyModelOrder: 24,
  },
  {
    path: ['update'],
    label: 'Update Relavium',
    description: 'Check for updates and install a verified CLI release for the next launch.',
    effect: 'write',
    availability: 'implemented',
    aliases: [],
    positionals: [],
    options: [
      {
        binding: 'check',
        spellings: ['--check'],
        deprecatedSpellings: [],
        arity: 'none',
        type: 'boolean',
        repetition: 'single',
        negated: false,
        required: false,
        description: 'check availability without installing',
        conflicts: ['version'],
      },
      {
        binding: 'version',
        spellings: ['--version'],
        deprecatedSpellings: [],
        arity: 'required',
        placeholder: 'X.Y.Z',
        type: 'string',
        repetition: 'single',
        negated: false,
        required: false,
        description: 'install an exact newer stable version',
        conflicts: ['check'],
      },
    ],
    executorId: 'update',
    legacyModelOrder: 65,
  },
] satisfies readonly CommandDescriptor[]);

function globalOption(
  binding: GlobalOptionDescriptor['binding'],
  spellings: readonly string[],
  description: string,
  details: Partial<GlobalOptionDescriptor> = {},
): GlobalOptionDescriptor {
  return {
    binding,
    spellings,
    description,
    deprecatedSpellings: [],
    arity: 'none',
    type: 'boolean',
    repetition: 'single',
    negated: false,
    required: false,
    conflicts: [],
    scope: 'position-independent',
    owner: 'extractor',
    ...details,
  };
}

export const GLOBAL_OPTION_DESCRIPTORS: readonly GlobalOptionDescriptor[] = freezeData([
  globalOption('json', ['--json'], 'emit machine-readable NDJSON output (disables the TUI)'),
  globalOption('color', ['--color'], 'force colored output on'),
  globalOption('color', ['--no-color'], 'disable colored output', { negated: true }),
  globalOption('cwd', ['--cwd'], 'run as if started in <dir>', {
    arity: 'required',
    placeholder: 'dir',
    type: 'string',
  }),
  globalOption('config', ['--config'], 'use an explicit config file', {
    arity: 'required',
    placeholder: 'path',
    type: 'string',
  }),
  globalOption(
    'allowFsRoots',
    ['--allow-fs-root'],
    `grant a chat/Home/agent-run root (repeatable, max ${FS_ROOT_LIMITS.count})`,
    {
      arity: 'required',
      placeholder: 'absolute-directory',
      type: 'string',
      repetition: 'repeatable',
    },
  ),
  globalOption(
    'noAltScreen',
    ['--no-alt-screen'],
    'use native scrollback and screen readers without full-screen redraws',
  ),
  globalOption(
    'noMouse',
    ['--no-mouse'],
    'disable mouse reporting (restores native click-drag selection)',
  ),
  globalOption('verbose', ['-v', '--verbose'], 'include details on supported human diagnostics', {
    conflicts: ['quiet'],
  }),
  globalOption('quiet', ['-q', '--quiet'], 'hide progress on supported commands', {
    conflicts: ['verbose'],
  }),
  globalOption('help', ['-h', '--help'], 'display help for command', { owner: 'commander' }),
  globalOption('version', ['-V', '--version'], 'output the version number', { owner: 'commander' }),
]);

const globalsBySpelling = new Map(
  GLOBAL_OPTION_DESCRIPTORS.flatMap((option) =>
    option.spellings.map((spelling) => [spelling, option] as const),
  ),
);
export function globalOptionForSpelling(spelling: string): GlobalOptionDescriptor | undefined {
  return globalsBySpelling.get(spelling);
}

export function compatibilityPath(descriptor: CommandDescriptor): readonly string[] {
  if (descriptor.executorId === undefined) return descriptor.path;
  const previous = descriptor.executorId.split('.');
  if (samePath(previous, descriptor.path)) return descriptor.path;
  const alias = descriptor.aliases.find((candidate) => samePath(previous, candidate.path));
  if (alias === undefined) throw new CliError('cli_internal', '');
  return alias.path;
}

export function compatibilityOptions(descriptor: CommandDescriptor): readonly OptionDescriptor[] {
  return descriptor.options
    .filter((option) => option.compatibility !== false)
    .map((option) => ({
      ...option,
      spellings:
        option.deprecatedSpellings.length > 0 ? option.deprecatedSpellings : option.spellings,
    }));
}

export function legacyManifestEntries(): CommandManifestEntry[] {
  return COMMAND_DESCRIPTORS.filter((entry) => entry.executorId !== undefined)
    .toSorted((a, b) => (a.legacyModelOrder ?? 0) - (b.legacyModelOrder ?? 0))
    .map((entry) => {
      if (entry.executorId === undefined) throw new CliError('cli_internal', '');
      const args = [
        ...entry.positionals.map((arg) => ({
          name: arg.binding,
          type: arg.type,
          ...((arg.modelRequired ?? arg.required) ? { required: true } : {}),
          description: arg.legacyDescription ?? arg.description,
        })),
        ...entry.options
          .filter((arg) => arg.model !== false)
          .map((arg) => ({
            name: arg.binding,
            type: arg.type,
            ...((arg.modelRequired ?? arg.required) ? { required: true } : {}),
            description: arg.legacyDescription ?? arg.description,
          })),
      ];
      return {
        id: entry.executorId,
        label: entry.label,
        description: entry.legacyDescription ?? entry.description,
        ...(args.length > 0 ? { args } : {}),
        effect: entry.effect,
        ...(entry.modeScope === undefined ? {} : { modeScope: [...entry.modeScope] }),
      };
    });
}

function samePath(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((part, index) => part === b[index]);
}

export function assertDescriptorRegistry(entries: readonly CommandDescriptor[]): void {
  const paths = new Set<string>();
  const executors = new Set<string>();
  const modelOrder = new Set<number>();
  for (const entry of entries) {
    for (const path of [entry.path, ...entry.aliases.map((alias) => alias.path)]) {
      const key = JSON.stringify(path);
      if (path.length === 0 || path.some((part) => part.length === 0) || paths.has(key))
        throw new CliError('cli_internal', '');
      paths.add(key);
    }
    if (entry.executorId !== undefined) {
      if (
        entry.availability !== 'implemented' ||
        executors.has(entry.executorId) ||
        entry.legacyModelOrder === undefined ||
        modelOrder.has(entry.legacyModelOrder)
      )
        throw new CliError('cli_internal', '');
      executors.add(entry.executorId);
      modelOrder.add(entry.legacyModelOrder);
    }
    const bindings = new Set<string>();
    const spellings = new Set<string>();
    for (const positional of entry.positionals) {
      if (bindings.has(positional.binding)) throw new CliError('cli_internal', '');
      bindings.add(positional.binding);
    }
    for (const option of entry.options) {
      if (bindings.has(option.binding)) throw new CliError('cli_internal', '');
      bindings.add(option.binding);
      for (const spelling of [...option.spellings, ...option.deprecatedSpellings]) {
        if (spellings.has(spelling)) throw new CliError('cli_internal', '');
        spellings.add(spelling);
      }
    }
  }
}
assertDescriptorRegistry(COMMAND_DESCRIPTORS);
