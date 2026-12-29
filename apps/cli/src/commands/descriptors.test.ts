import { RelaviumError } from '@relavium/shared';
import { RelaviumError as LeafRelaviumError } from '@relavium/shared/relavium-error';
import { describe, expect, it } from 'vitest';

import { CliError } from '../process/cli-error.js';
import {
  assertDescriptorRegistry,
  COMMAND_DESCRIPTORS,
  compatibilityOptions,
  compatibilityPath,
  GLOBAL_OPTION_DESCRIPTORS,
  legacyManifestEntries,
  type CommandDescriptor,
} from './descriptors.js';
import { DISPATCHABLE_COMMAND_IDS } from './dispatch.js';
import legacyFixture from './fixtures/legacy-command-manifest.json' with { type: 'json' };
import { COMMAND_MANIFEST, CommandManifestEntrySchema } from './manifest.js';

function descriptor(id: string): CommandDescriptor {
  const found = COMMAND_DESCRIPTORS.find((entry) => entry.executorId === id);
  if (found === undefined) throw new Error(`missing test descriptor: ${id}`);
  return found;
}

function expectDeepFrozen(value: unknown): void {
  if (typeof value !== 'object' || value === null) return;
  expect(Object.isFrozen(value)).toBe(true);
  for (const child of Object.values(value)) expectDeepFrozen(child);
}

describe('descriptor authority and legacy compatibility (ADR-0110 Step 6)', () => {
  it('retains all 24 literal pre-refactor model entries, order, annotations and strict schemas (then init and the MVP-4 permissions entries)', () => {
    expect(legacyFixture).toHaveLength(24);
    // Keep the historical fixture and record the intentional help-text updates here.
    const revisedLegacy = legacyFixture.map((entry) => {
      if (entry.id === 'chat-resume')
        return {
          ...entry,
          description:
            'Resume a saved chat. Choose a session interactively or pass its ID. Outside an interactive terminal the ID is required.',
        };
      if (entry.id === 'agent.run' && entry.args !== undefined)
        return {
          ...entry,
          args: entry.args.map((arg) =>
            arg.name === 'input'
              ? {
                  ...arg,
                  description:
                    'named plaintext sent with stdin to the model (repeatable; visible in process arguments, not for secrets)',
                }
              : arg,
          ),
        };
      if (entry.id === 'models.refresh' && entry.args !== undefined)
        return {
          ...entry,
          description: 'Check connected model lists and refresh built-in model metadata.',
          args: entry.args.map((arg) =>
            arg.name === 'catalog'
              ? {
                  ...arg,
                  description:
                    'built-in model metadata only. Use catalog update for the signed catalog.',
                }
              : arg,
          ),
        };
      if (entry.id === 'models')
        return {
          ...entry,
          description: 'List the local model catalog. Run models refresh to check connected lists.',
        };
      if (entry.id === 'provider.add' && entry.args !== undefined)
        return {
          ...entry,
          args: [
            entry.args[0],
            { name: 'protocol', type: 'string', description: 'required with a custom base URL' },
            {
              name: 'authMode',
              type: 'string',
              description: 'authentication header mode for a custom provider',
            },
            ...entry.args.slice(1),
          ],
        };
      if (entry.id === 'provider.list' && entry.args !== undefined)
        return {
          ...entry,
          effect: 'write',
          description: 'List providers locally. Authorized verification can send paid requests.',
          args: entry.args.map((arg) =>
            arg.name === 'verify'
              ? {
                  ...arg,
                  description: 'preview potentially paid tests on registered provider models',
                }
              : arg,
          ),
        };
      if (entry.id === 'provider.test' && entry.args !== undefined)
        return {
          ...entry,
          effect: 'write',
          description: 'Test a connection live. A text check may incur charges.',
          args: entry.args.map((arg) =>
            arg.name === 'model'
              ? {
                  ...arg,
                  description:
                    'model for one potentially paid text check (defaults to the starter)',
                }
              : arg,
          ),
        };
      return entry;
    });
    const expected = [
      ...revisedLegacy,
      {
        id: 'init',
        label: 'Init',
        description: 'Initialize a .relavium/ directory in the current project.',
        effect: 'write',
      },
      // MVP-4 (ADR-0118): the remembered-command review, appended after the 24 that predate the descriptor authority.
      {
        id: 'permissions.list',
        label: 'List remembered commands',
        description:
          'List the commands an earlier version remembered for this project: program name, argument count and date, never the command itself. They have no effect any more.',
        effect: 'read',
      },
      {
        id: 'permissions.revoke',
        label: 'Revoke remembered commands',
        description:
          'Delete one remembered command by its number in the list, or every remembered command with --all. They have no effect any more.',
        args: [
          {
            name: 'number',
            type: 'string',
            description: 'the number shown by `permissions list` (omit with --all)',
          },
          {
            name: 'all',
            type: 'boolean',
            description: 'delete every remembered command, for every project, and its key',
          },
        ],
        effect: 'destructive',
      },
      {
        id: 'provider.validate',
        label: 'Validate provider definition',
        description: 'Check a TOML or YAML provider definition offline.',
        args: [
          {
            name: 'file',
            type: 'string',
            required: true,
            description: 'path to the provider definition',
          },
        ],
        effect: 'read',
      },
      {
        id: 'provider.import',
        label: 'Import provider draft',
        description: 'Save a TOML or YAML provider definition as an inactive draft.',
        args: [
          {
            name: 'file',
            type: 'string',
            required: true,
            description: 'path to the provider definition',
          },
        ],
        effect: 'write',
      },
      {
        id: 'provider.explain',
        label: 'Inspect provider draft',
        description: 'Show the status and identity of an imported provider draft.',
        args: [
          { name: 'id', type: 'string', required: true, description: 'provider ID' },
          {
            name: 'route',
            type: 'string',
            description: 'route ID to inspect (defaults to default)',
          },
        ],
        effect: 'read',
      },
      {
        id: 'provider.init',
        label: 'Scaffold provider definition',
        description: 'Generate an editable TOML or YAML provider definition.',
        args: [
          { name: 'id', type: 'string', required: true, description: 'custom provider ID' },
          { name: 'format', type: 'string', description: 'definition format (toml or yaml)' },
          { name: 'output', type: 'string', description: 'new file to write (otherwise stdout)' },
        ],
        effect: 'write',
      },
      {
        id: 'provider.export',
        label: 'Export provider draft',
        description: 'Export the portable definition of an imported provider draft.',
        args: [
          { name: 'id', type: 'string', required: true, description: 'provider ID' },
          { name: 'format', type: 'string', description: 'definition format (toml or yaml)' },
          { name: 'output', type: 'string', description: 'new file to write (otherwise stdout)' },
        ],
        effect: 'write',
      },
      {
        id: 'provider.rebind',
        label: 'Review and approve provider route',
        description: 'Record approval of one imported provider route and credential source.',
        args: [
          { name: 'id', type: 'string', required: true, description: 'custom provider ID' },
          {
            name: 'route',
            type: 'string',
            description: 'route ID to approve (defaults to default)',
          },
          {
            name: 'bindingPolicy',
            type: 'string',
            description: 'private operator-owned TOML route policy',
          },
        ],
        effect: 'write',
      },
      {
        id: 'models.explain',
        label: 'Inspect model',
        description:
          'Inspect an exact provider and model in the local catalog or an imported draft.',
        args: [
          {
            name: 'model',
            type: 'string',
            required: true,
            description: 'provider/model, or the exact upstream ID with --provider',
          },
          {
            name: 'provider',
            type: 'string',
            description: 'use the model argument as the upstream ID for this provider',
          },
          {
            name: 'route',
            type: 'string',
            description: 'select the exact route for a catalog entry or local draft',
          },
        ],
        effect: 'read',
      },
      {
        id: 'provider.refresh',
        label: 'Refresh provider models',
        description: 'Refresh model availability for one approved custom provider route.',
        args: [
          { name: 'name', type: 'string', required: true, description: 'imported provider ID' },
        ],
        effect: 'write',
      },
      {
        id: 'provider.probe',
        label: 'Probe provider model',
        description: 'Send a potentially paid synthetic request on an approved model route.',
        args: [
          { name: 'name', type: 'string', required: true, description: 'imported provider ID' },
          {
            name: 'model',
            type: 'string',
            required: true,
            description: 'exact model ID on the reviewed route',
          },
        ],
        effect: 'write',
      },
      {
        id: 'catalog.status',
        label: 'Catalog status',
        effect: 'read',
        description: 'Show the current local catalog and signing state.',
      },
      {
        id: 'catalog.verify',
        label: 'Verify catalog',
        effect: 'read',
        description: 'Verify the installed catalog and its current trust.',
      },
      {
        id: 'catalog.update',
        label: 'Update catalog',
        effect: 'write',
        description: 'Verify and install a signed catalog from the configured publisher.',
      },
      {
        id: 'catalog.import',
        label: 'Import catalog',
        effect: 'write',
        description: 'Install a portable signed catalog without network access.',
        args: [
          {
            name: 'file',
            type: 'string',
            required: true,
            description: 'portable signed catalog file',
          },
        ],
      },
      {
        id: 'catalog.export',
        label: 'Export catalog',
        effect: 'write',
        description: 'Export the verified local catalog as a portable signed package.',
        args: [
          {
            name: 'file',
            type: 'string',
            required: true,
            description: 'portable signed catalog file',
          },
        ],
      },
      {
        id: 'catalog.pin',
        label: 'Pin catalog',
        effect: 'write',
        description: 'Pin a locally verified catalog by manifest digest.',
        args: [
          {
            name: 'generation',
            type: 'string',
            required: true,
            description: 'full manifest digest',
          },
        ],
      },
      {
        id: 'catalog.unpin',
        label: 'Unpin catalog',
        effect: 'write',
        description: 'Clear the explicit local catalog pin.',
      },
      {
        id: 'catalog.diff',
        label: 'Catalog changes',
        effect: 'read',
        description: 'Show published changes for a local generation.',
        args: [{ name: 'generation', type: 'string', description: 'full manifest digest' }],
      },
      {
        id: 'models.alias',
        label: 'Set or clear the local label of a model.',
        description: 'Set or clear the local label of a model.',
        effect: 'write',
        args: [
          {
            name: 'model',
            type: 'string',
            required: true,
            description: 'exact provider/model reference',
          },
          {
            name: 'alias',
            type: 'string',
            required: true,
            description: 'local label, or an empty string to clear',
          },
        ],
      },
      {
        id: 'models.favorite',
        label: 'Add or remove a model from Favorites.',
        description: 'Add or remove a model from Favorites.',
        effect: 'write',
        args: [
          {
            name: 'model',
            type: 'string',
            required: true,
            description: 'exact provider/model reference',
          },
          { name: 'remove', type: 'boolean', description: 'remove from Favorites' },
        ],
      },
      {
        id: 'models.hide',
        label: 'Hide a model from the default picker view.',
        description: 'Hide a model from the default picker view.',
        effect: 'write',
        args: [
          {
            name: 'model',
            type: 'string',
            required: true,
            description: 'exact provider/model reference',
          },
        ],
      },
      {
        id: 'models.show',
        label: 'Restore a hidden model to the picker.',
        description: 'Restore a hidden model to the picker.',
        effect: 'write',
        args: [
          {
            name: 'model',
            type: 'string',
            required: true,
            description: 'exact provider/model reference',
          },
        ],
      },
      {
        id: 'models.default',
        label:
          'Choose a default model. Use inherit --scope project to remove the project override.',
        description:
          'Choose a default model. Use inherit --scope project to remove the project override.',
        effect: 'write',
        args: [
          {
            name: 'model',
            type: 'string',
            required: true,
            description: 'exact provider/model reference',
          },
        ],
      },
      {
        id: 'provider.enable',
        label: 'Enable a reviewed provider',
        description: 'Enable a reviewed provider.',
        effect: 'write',
        args: [
          {
            name: 'provider',
            type: 'string',
            required: true,
            description: 'exact imported provider ID',
          },
        ],
      },
      {
        id: 'provider.disable',
        label: 'Disable a provider',
        description: 'Disable a provider.',
        effect: 'destructive',
        args: [
          {
            name: 'provider',
            type: 'string',
            required: true,
            description: 'exact imported provider ID',
          },
          {
            name: 'force',
            type: 'boolean',
            description: 'confirm the connection change in an unattended command',
          },
        ],
      },
      {
        id: 'provider.remove',
        label: 'Remove a provider',
        description: 'Remove a provider.',
        effect: 'destructive',
        args: [
          {
            name: 'provider',
            type: 'string',
            required: true,
            description: 'exact imported provider ID',
          },
          {
            name: 'force',
            type: 'boolean',
            description: 'confirm the connection change in an unattended command',
          },
        ],
      },
      {
        id: 'models.add',
        label: 'Add a model',
        description: 'Declare an exact chat model on an imported provider route.',
        effect: 'write',
        args: [
          {
            name: 'model',
            type: 'string',
            required: true,
            description: 'exact provider/model reference',
          },
          {
            name: 'contextTokens',
            type: 'string',
            description: 'verified model context limit',
            required: true,
          },
          {
            name: 'maxOutputTokens',
            type: 'string',
            description: 'verified model output limit',
            required: true,
          },
        ],
      },
      {
        id: 'mcp.list',
        label: 'List MCP registrations',
        description: 'Read local MCP registrations.',
        effect: 'read',
      },
      ...[
        ['add', 'Add MCP registration', 'Preview and save an operator MCP registration.', 'write'],
        [
          'edit',
          'Edit MCP registration',
          'Preview and edit an operator MCP registration.',
          'write',
        ],
        [
          'enable',
          'Enable MCP registration',
          'Enable an operator registration for a new review.',
          'write',
        ],
        ['disable', 'Disable MCP registration', 'Suspend an operator registration.', 'destructive'],
        ['remove', 'Remove MCP registration', 'Remove an operator registration.', 'destructive'],
      ].map(([action, label, description, effect]) => ({
        id: 'mcp.' + action,
        label,
        description,
        effect,
        args: [
          {
            name: 'name',
            type: 'string',
            required: true,
            description: 'registered MCP server name',
          },
          {
            name: 'ifRevision',
            type: 'string',
            description: 'publish only against this operator file revision',
            required: true,
          },
          { name: 'dryRun', type: 'boolean', description: 'show a safe preview without writing' },
          ...(action === 'remove'
            ? [
                {
                  name: 'force',
                  type: 'boolean',
                  description: 'confirm removal in non-TTY use',
                  required: true,
                },
              ]
            : []),
        ],
      })),
    ];
    expected.push(
      {
        id: 'mcp.test',
        label: 'Test MCP connection',
        description: 'Connect once and discover MCP tools without running them.',
        effect: 'write',
        args: [
          {
            name: 'name',
            type: 'string',
            required: true,
            description: 'registered MCP server name',
          },
        ],
      },
      {
        id: 'mcp.set-secret',
        label: 'Store MCP credential',
        description: 'Store an MCP secret using masked input or bounded stdin.',
        effect: 'write',
        args: [
          {
            name: 'name',
            type: 'string',
            required: true,
            description: 'MCP secret reference name',
          },
        ],
      },
      {
        id: 'mcp.remove-secret',
        label: 'Remove MCP credential',
        description: 'Withdraw and remove a stored MCP credential.',
        effect: 'destructive',
        args: [
          {
            name: 'name',
            type: 'string',
            required: true,
            description: 'MCP secret reference name',
          },
        ],
      },
    );
    expected.push(
      {
        id: 'mcp.attach',
        label: 'Attach MCP tools',
        description: 'Review an exact tool selection for the built-in chat agent.',
        effect: 'write',
        args: [
          {
            name: 'name',
            type: 'string',
            required: true,
            description: 'registered MCP server name',
          },
        ],
      },
      {
        id: 'mcp.detach',
        label: 'Detach MCP tools',
        description: 'Withdraw an existing scoped MCP attachment.',
        effect: 'destructive',
        args: [
          {
            name: 'name',
            type: 'string',
            required: true,
            description: 'registered MCP server name',
          },
        ],
      },
    );
    expected.push({
      id: 'provider.checks',
      label: 'Provider checks',
      description: 'Read local model check history without contacting providers.',
      effect: 'read',
    });
    expected.push({
      id: 'update',
      label: 'Update Relavium',
      effect: 'write',
      description: 'Check for updates and install a verified CLI release for the next launch.',
      args: [
        { name: 'check', type: 'boolean', description: 'check availability without installing' },
        { name: 'version', type: 'string', description: 'install an exact newer stable version' },
      ],
    });
    expect(legacyManifestEntries().slice(0, 24)).toEqual(revisedLegacy);
    expect(legacyManifestEntries()).toEqual(expected);
    expect(COMMAND_MANIFEST).toEqual(expected);
    for (const entry of COMMAND_MANIFEST) {
      expect(CommandManifestEntrySchema.parse(entry)).toEqual(entry);
      expect(CommandManifestEntrySchema.safeParse({ ...entry, path: ['leaked'] }).success).toBe(
        false,
      );
    }
    expect(COMMAND_MANIFEST.find((entry) => entry.id === 'gate')?.args?.[0]).not.toHaveProperty(
      'required',
    );
    expect(
      COMMAND_MANIFEST.find((entry) => entry.id === 'models.pricing')?.args?.[1],
    ).toMatchObject({ name: 'provider', required: true });
    expect(COMMAND_MANIFEST.find((entry) => entry.id === 'provider.remove-key')?.args).toHaveLength(
      1,
    );
    expect(COMMAND_MANIFEST.filter((entry) => entry.modeScope !== undefined)).toEqual([]);
    expectDeepFrozen(COMMAND_MANIFEST);
  });

  it('checks descriptor executor bindings against the actual dispatch table in both directions', () => {
    const ids = COMMAND_DESCRIPTORS.flatMap((entry) =>
      entry.executorId === undefined ? [] : [entry.executorId],
    );
    expect(ids).toHaveLength(66);
    expect(new Set(ids).size).toBe(ids.length);
    expect([...ids].sort()).toEqual([...DISPATCHABLE_COMMAND_IDS].sort());
    expect(
      COMMAND_DESCRIPTORS.filter((entry) => entry.executorId === undefined).map(
        (entry) => entry.path,
      ),
    ).toEqual([
      ['agent'],
      ['budget'],
      ['mcp'],
      ['catalog'],
      ['provider'],
      ['media'],
      ['permissions'],
    ]);
    expectDeepFrozen(COMMAND_DESCRIPTORS);
    expectDeepFrozen(GLOBAL_OPTION_DESCRIPTORS);
  });

  it('stages canonical chat paths, pricing spellings and key force without changing legacy bindings', () => {
    for (const verb of ['resume', 'list', 'export']) {
      const entry = descriptor(`chat-${verb}`);
      expect(entry.path).toEqual(['chat', verb]);
      expect(entry.aliases).toEqual([{ path: [`chat-${verb}`], deprecated: true }]);
      expect(compatibilityPath(entry)).toEqual([`chat-${verb}`]);
    }
    const pricing = descriptor('models.pricing');
    expect(
      pricing.options
        .filter((option) => ['input', 'output'].includes(option.binding))
        .map((option) => ({
          binding: option.binding,
          spellings: option.spellings,
          deprecated: option.deprecatedSpellings,
        })),
    ).toEqual([
      { binding: 'input', spellings: ['--input-price'], deprecated: ['--input'] },
      { binding: 'output', spellings: ['--output-price'], deprecated: ['--output'] },
    ]);
    expect(
      compatibilityOptions(pricing)
        .filter((option) => ['input', 'output'].includes(option.binding))
        .map((option) => option.spellings),
    ).toEqual([['--input'], ['--output']]);
    expect(descriptor('provider.remove-key').options).toMatchObject([
      { binding: 'force', spellings: ['--force'], model: false },
      { binding: 'route', spellings: ['--route'], model: false },
      { binding: 'ifDraft', spellings: ['--if-draft'], model: false },
    ]);
    expect(
      compatibilityOptions(descriptor('provider.remove-key')).map((option) => option.binding),
    ).toEqual(['force', 'route', 'ifDraft']);
  });

  it('retains the same shared error constructor through the supported pure subpath', () => {
    expect(LeafRelaviumError).toBe(RelaviumError);
    expect(new CliError('invalid_invocation', 'fixed')).toBeInstanceOf(RelaviumError);
  });

  it.each([
    [
      'canonical path',
      (entry: CommandDescriptor): CommandDescriptor => ({
        ...entry,
        executorId: 'other',
        legacyModelOrder: 100,
      }),
    ],
    [
      'alias collision',
      (entry: CommandDescriptor): CommandDescriptor => ({
        ...entry,
        path: ['other'],
        aliases: [{ path: entry.path, deprecated: true }],
        executorId: 'other',
        legacyModelOrder: 100,
      }),
    ],
    [
      'executor id',
      (entry: CommandDescriptor): CommandDescriptor => ({
        ...entry,
        path: ['other'],
        legacyModelOrder: 100,
      }),
    ],
    [
      'model order',
      (entry: CommandDescriptor): CommandDescriptor => ({
        ...entry,
        path: ['other'],
        executorId: 'other',
      }),
    ],
    [
      'positional binding',
      (entry: CommandDescriptor): CommandDescriptor => ({
        ...entry,
        positionals: [...entry.positionals, ...entry.positionals],
      }),
    ],
    [
      'option binding',
      (entry: CommandDescriptor): CommandDescriptor => ({
        ...entry,
        options: [...entry.options, { ...entry.options[0]!, spellings: ['--another'] }],
      }),
    ],
    [
      'option spelling',
      (entry: CommandDescriptor): CommandDescriptor => ({
        ...entry,
        options: [...entry.options, { ...entry.options[0]!, binding: 'another' }],
      }),
    ],
    [
      'deprecated spelling',
      (entry: CommandDescriptor): CommandDescriptor => ({
        ...entry,
        options: entry.options.map((option, index) =>
          index === 0 ? { ...option, deprecatedSpellings: option.spellings } : option,
        ),
      }),
    ],
  ])('rejects duplicate %s with the closed infrastructure classification', (_name, mutate) => {
    const first = descriptor('run');
    const changed = mutate(first);
    const pair = changed.path[0] === 'other' ? [first, changed] : [changed];
    // A same-path replacement needs the original present for the path collision case only.
    const entries = _name === 'canonical path' ? [first, changed] : pair;
    expect(() => assertDescriptorRegistry(entries)).toThrowError(CliError);
    try {
      assertDescriptorRegistry(entries);
    } catch (error) {
      expect(error).toMatchObject({ code: 'cli_internal', exitCode: 9 });
    }
  });

  it('rejects empty paths, missing model order and executors bound to unavailable stubs', () => {
    const first = descriptor('run');
    for (const changed of [
      { ...first, path: [] },
      { ...first, path: [''] },
      { ...first, availability: 'not_implemented' as const },
    ])
      expect(() => assertDescriptorRegistry([changed])).toThrowError(CliError);
    const { legacyModelOrder: _order, ...missingOrder } = first;
    expect(_order).toBe(0);
    expect(() => assertDescriptorRegistry([missingOrder])).toThrowError(CliError);
  });
});
