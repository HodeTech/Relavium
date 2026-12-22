import type { Command } from 'commander';
import { describe, expect, it } from 'vitest';

import { buildProgram } from '../program.js';
import { captureIo } from '../test-support.js';
import { COMMAND_MANIFEST, MANIFEST_BY_ID } from './manifest.js';
import { STUB_COMMANDS } from './specs.js';
import { COMMAND_DESCRIPTORS } from './descriptors.js';

/**
 * The command-manifest drift guard ([ADR-0056](../../../../docs/decisions/0056-cli-in-app-slash-command-system-and-manifest.md),
 * 2.5.C). Both projections use the descriptors. Pin command and
 * option parity except for the two explicit human cleanup descriptions.
 * Keep their legacy equivalents byte-for-byte for the model manifest.
 * The slash palette uses the separate REPL_COMMANDS registry.
 */

/** Permanent parent-only containers — a parent whose only real form is a subcommand; never a manifest entry. */
const CONTAINER_PATHS = [
  'agent',
  'budget',
  'catalog',
  'mcp',
  'provider',
  'media',
  'permissions',
] as const;
/**
 * The not-yet-available stubs are excluded too — but **derived from `STUB_COMMANDS`**, not hardcoded, so a stub
 * that graduates to a real command (removed from `STUB_COMMANDS` + given a real registration) automatically stops
 * being excluded and this test then *requires* a manifest entry for it (fail-loud, never a silent gap).
 */
const NON_COMMAND_PATHS = new Set<string>([
  ...CONTAINER_PATHS,
  ...STUB_COMMANDS.map((stub) => stub.name),
]);

interface CommandNode {
  readonly id: string; // the dotted manifest id (`provider.set-key`)
  readonly description: string;
  readonly command: Command;
}

/** Walk the `commander` tree, yielding every command node (parent and leaf) as a dotted id + its description. */
function collectCommandNodes(command: Command, prefix: string): CommandNode[] {
  const nodes: CommandNode[] = [];
  for (const sub of command.commands) {
    const path = prefix === '' ? sub.name() : `${prefix} ${sub.name()}`;
    const words = path.split(' ');
    const descriptor = COMMAND_DESCRIPTORS.find((entry) =>
      [entry.path, ...entry.aliases.map((alias) => alias.path)].some(
        (candidate) =>
          candidate.length === words.length &&
          candidate.every((word, index) => word === words[index]),
      ),
    );
    nodes.push({
      id: descriptor?.executorId ?? path.replaceAll(' ', '.'),
      description: sub.description(),
      command: sub,
    });
    nodes.push(...collectCommandNodes(sub, path));
  }
  return nodes;
}

describe('command manifest (ADR-0056)', () => {
  it('advertises the run stdin transport as a boolean option', () => {
    const stdin = MANIFEST_BY_ID.get('run')?.args?.find((arg) => arg.name === 'secretInputsStdin');
    expect(stdin).toMatchObject({
      name: 'secretInputsStdin',
      type: 'boolean',
      description: 'read declared secret inputs from non-TTY stdin',
    });
  });

  it('parses + deep-freezes at module load (no duplicate ids, schema-valid, immutable entries)', () => {
    expect(COMMAND_MANIFEST.length).toBeGreaterThan(0);
    expect(Object.isFrozen(COMMAND_MANIFEST)).toBe(true);
    const ids = COMMAND_MANIFEST.map((entry) => entry.id);
    expect(new Set(ids).size).toBe(ids.length); // unique
    expect(MANIFEST_BY_ID.size).toBe(ids.length);
    // Deep freeze: every entry and its args (items + array) are immutable, not just the top-level array.
    for (const entry of COMMAND_MANIFEST) {
      expect(Object.isFrozen(entry)).toBe(true);
      if (entry.args !== undefined) {
        expect(Object.isFrozen(entry.args)).toBe(true);
        for (const arg of entry.args) expect(Object.isFrozen(arg)).toBe(true);
      }
    }
  });

  it('pins the model manifest and the two reviewed human cleanup descriptions', () => {
    const program = buildProgram(captureIo().io);
    const commandNodes = collectCommandNodes(program, '').filter(
      (node) => !NON_COMMAND_PATHS.has(node.id),
    );

    // FORWARD: no real command is missing from the manifest.
    const manifestIds = new Set(COMMAND_MANIFEST.map((entry) => entry.id));
    const missing = commandNodes.filter((node) => !manifestIds.has(node.id)).map((node) => node.id);
    expect(missing).toEqual([]);

    // REVERSE: no manifest entry is an orphan — a manifest id with no real `commander` command (a typo, or a
    // command removed from the parser but left in the manifest). With FORWARD above, this pins the two id sets equal.
    const commandIds = new Set(commandNodes.map((node) => node.id));
    const orphans = COMMAND_MANIFEST.filter((entry) => !commandIds.has(entry.id)).map(
      (entry) => entry.id,
    );
    expect(orphans, 'manifest entries with no commander command').toEqual([]);

    for (const node of commandNodes) {
      const entry = MANIFEST_BY_ID.get(node.id);
      const cleanup = node.id === 'permissions.revoke';
      if (cleanup) {
        expect(node.description).toBe(
          'Remove an inactive legacy record by number in this project. --all removes records for every project and tries to remove their verification key. Live tool, Web and MCP access stays unchanged.',
        );
        expect(entry?.description).toBe(
          'Delete one remembered command by its number in the list, or every remembered command with --all. They have no effect any more.',
        );
      } else expect(entry?.description).toBe(node.description);
      // The manifest arg
      // name is the camelCase `CommandInput.options` key — commander's `attributeName()` (`--base-url` → `baseUrl`),
      // so the manifest, the dispatch extractor, and a slash surface all agree on the key.
      for (const option of node.command.options) {
        const key = option.attributeName();
        const arg = entry?.args?.find((candidate) => candidate.name === key);
        const authored = COMMAND_DESCRIPTORS.find(
          (descriptor) => descriptor.executorId === node.id,
        )?.options.find((candidate) => candidate.binding === key);
        if (authored?.model === false) {
          expect(arg).toBeUndefined();
          continue;
        }
        expect(arg, `manifest ${node.id} is missing option arg '${key}'`).toBeDefined();
        if (cleanup && key === 'all') {
          expect(option.description).toBe(
            'remove inactive records for every project and try to delete their verification key',
          );
          expect(arg?.description).toBe(
            'delete every remembered command, for every project, and its key',
          );
        } else expect(arg?.description).toBe(option.description);
      }
      // Every commander POSITIONAL is in the manifest's args too — `COMMAND_MANIFEST.args` advertises positionals
      // AND options, so a `run <workflow>` positional is pinned the same way an option is (name; description when
      // commander declares one).
      for (const argument of node.command.registeredArguments) {
        const arg = entry?.args?.find((candidate) => candidate.name === argument.name());
        expect(
          arg,
          `manifest ${node.id} is missing positional arg '${argument.name()}'`,
        ).toBeDefined();
        if (argument.description) expect(arg?.description).toBe(argument.description);
      }
      // REVERSE, for args as well as ids. The two loops above are FORWARD only — commander → manifest — so a
      // manifest arg with no commander option or positional was invisible. A review measured it: deleting the
      // `--secret-stdin` registration from `specs.ts` left the whole suite green while
      // `relavium gate <id> --secret-stdin` died at commander with "unknown option", because the flag's
      // manifest entry and its `buildGateArgs` extractor were both tested and its only argv link was not.
      const optionKeys = new Set(node.command.options.map((option) => option.attributeName()));
      const positionals = new Set(
        node.command.registeredArguments.map((argument) => argument.name()),
      );
      for (const arg of entry?.args ?? []) {
        expect(
          optionKeys.has(arg.name) || positionals.has(arg.name),
          `manifest ${node.id} advertises '${arg.name}' with no commander option or positional`,
        ).toBe(true);
      }
    }
  });

  it('every manifest arg carries a description (a complete, glanceable palette/help surface)', () => {
    for (const entry of COMMAND_MANIFEST) {
      for (const arg of entry.args ?? []) {
        expect(arg.description, `${entry.id} arg '${arg.name}' has no description`).toBeTruthy();
      }
    }
  });

  it('the destructive annotation marks credential removal, provider lifecycle, media maintenance and permission revocation', () => {
    const destructive = COMMAND_MANIFEST.filter((entry) => entry.effect === 'destructive');
    expect(destructive.map((entry) => entry.id)).toEqual([
      'media.prune-temporaries',
      'provider.remove-key',
      'permissions.revoke',
      'provider.disable',
      'provider.remove',
      'mcp.disable',
      'mcp.remove',
      'mcp.remove-secret',
      'mcp.detach',
    ]);
  });
});
