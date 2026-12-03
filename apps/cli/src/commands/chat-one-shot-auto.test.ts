/**
 * A one-shot `relavium chat -p … --mode auto` run (ADR-0174 §3.5): admitted before anything starts, acts on its own, and refuses every action
 * that would have asked a person, with the stop's words, for the model to read. A run without `--mode auto` stays the read-only turn.
 */
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { createClient, createSessionStore, runMigrations, type DbClient } from '@relavium/db';
import type { LlmRequest, StreamChunk } from '@relavium/llm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { scriptedResolver, stop, textTurn } from '../chat/test-support.js';
import { EXIT_CODES } from '../process/exit-codes.js';
import { captureIo } from '../test-support.js';
import {
  AUTO_ONE_SHOT_FLAG_NOTICE,
  AUTO_ONE_SHOT_NEEDS_ACCEPTANCE,
  chatCommand,
  type ChatCommandArgs,
  type ChatCommandDeps,
} from './chat.js';

const HOME_ENV_VARS = ['HOME', 'USERPROFILE'] as const;

function toolCall(id: string, name: string, args: Record<string, unknown>): StreamChunk[] {
  return [
    { type: 'tool_call_start', id, name },
    { type: 'tool_call_delta', id, argsJsonDelta: JSON.stringify(args) },
    { type: 'tool_call_end', id },
    stop('tool_use'),
  ];
}

let cwd: string;
let home: string;
let client: DbClient;
const savedHome = new Map<string, string | undefined>();

beforeEach(() => {
  cwd = realpathSync(mkdtempSync(join(tmpdir(), 'relavium-oneshot-cwd-')));
  home = realpathSync(mkdtempSync(join(tmpdir(), 'relavium-oneshot-home-')));
  for (const variable of HOME_ENV_VARS) {
    savedHome.set(variable, process.env[variable]);
    process.env[variable] = home;
  }
  client = createClient(':memory:');
  runMigrations(client.db);
});
afterEach(() => {
  client.sqlite.close();
  for (const variable of HOME_ENV_VARS) {
    const previous = savedHome.get(variable);
    if (previous === undefined) delete process.env[variable];
    else process.env[variable] = previous;
  }
  rmSync(cwd, { recursive: true, force: true });
  rmSync(home, { recursive: true, force: true });
});

/** The operator's global file, with the acceptance of the current text on record (or the given version). */
function recordAcceptance(version: number): void {
  mkdirSync(join(home, '.relavium'), { recursive: true });
  writeFileSync(
    join(home, '.relavium', 'config.toml'),
    `[preferences]\nauto_risks_accepted = ${String(version)}\n`,
  );
}

function rig(scripts: StreamChunk[][], extra: Partial<ChatCommandDeps> = {}) {
  const { io, out, err } = captureIo();
  const requests: LlmRequest[] = [];
  let tick = Date.parse('2026-12-03T00:00:00.000Z');
  let id = 0;
  const store = createSessionStore(client.db);
  const deps: ChatCommandDeps = {
    io,
    global: { json: false, color: false, cwd, configPath: undefined, verbosity: 'normal' },
    providers: scriptedResolver(scripts, 'anthropic', (request) => requests.push(request)),
    openSessionStore: () => ({ store, db: client.db, close: () => undefined }),
    now: () => tick++,
    uuid: () => `id-${String(id++)}`,
    ...extra,
  };
  return { deps, out, err, requests };
}

const run = (args: Partial<ChatCommandArgs>, deps: ChatCommandDeps) =>
  chatCommand({ agent: undefined, print: 'do the task', noInstructions: true, ...args }, deps);

/** What the model was shown as the result of its tool calls in the request at `index`. */
function toolResults(request: LlmRequest | undefined): string[] {
  return (request?.messages ?? [])
    .flatMap((message) => message.content)
    .flatMap((part) =>
      part.type === 'tool_result'
        ? [typeof part.result === 'string' ? part.result : JSON.stringify(part.result)]
        : [],
    );
}
const toolNames = (request: LlmRequest | undefined): string[] =>
  request?.tools?.map((tool) => tool.name) ?? [];

describe('admission of a one-shot --mode auto run', () => {
  it('without the acceptance on record and without the flag: usage error, before any key, session or model request', async () => {
    const resolveKeys = vi.fn(() => ({}));
    const { deps, requests, out, err } = rig([], { resolveKeys });
    await expect(run({ mode: 'auto' }, deps)).rejects.toMatchObject({
      message: AUTO_ONE_SHOT_NEEDS_ACCEPTANCE,
      code: 'invalid_invocation',
    });
    expect(AUTO_ONE_SHOT_NEEDS_ACCEPTANCE).toBe(
      'chat: --mode auto needs your acceptance: run relavium, open /mode and choose auto, or pass --accept-auto-risks 1 for this run.',
    );
    expect(resolveKeys).not.toHaveBeenCalled();
    expect(requests).toEqual([]);
    expect(out()).toBe('');
    expect(err()).toBe('');
    expect(existsSync(join(home, '.relavium', 'config.toml'))).toBe(false);
  });

  it('with the flag: runs, says so once on stderr, and writes nothing', async () => {
    const { deps, requests, out, err } = rig([textTurn('done')]);
    expect(await run({ mode: 'auto', acceptAutoRisks: 1 }, deps)).toBe(EXIT_CODES.success);
    expect(out()).toBe('done\n');
    expect(err().split(AUTO_ONE_SHOT_FLAG_NOTICE)).toHaveLength(2);
    expect(AUTO_ONE_SHOT_FLAG_NOTICE).toBe(
      'auto risks (version 1) accepted for this run by --accept-auto-risks.',
    );
    expect(requests).toHaveLength(1);
    expect(existsSync(join(home, '.relavium', 'config.toml'))).toBe(false);
  });

  it('with the acceptance on record: runs and does not print the flag notice', async () => {
    recordAcceptance(1);
    const { deps, err } = rig([textTurn('done')]);
    expect(await run({ mode: 'auto' }, deps)).toBe(EXIT_CODES.success);
    expect(err()).not.toContain('accepted for this run');
  });

  it('--quiet keeps the run quiet about the flag', async () => {
    const { deps, err } = rig([textTurn('done')]);
    const quiet = { ...deps, global: { ...deps.global, verbosity: 'quiet' as const } };
    expect(await run({ mode: 'auto', acceptAutoRisks: 1 }, quiet)).toBe(EXIT_CODES.success);
    expect(err()).not.toContain('accepted for this run');
  });
});

describe('what the model is given in a one-shot auto run', () => {
  it('every granted tool, except ask_user and the Notes tools', async () => {
    const { deps, requests } = rig([textTurn('done')]);
    await run({ mode: 'auto', acceptAutoRisks: 1 }, deps);
    const names = toolNames(requests[0]);
    expect(names).toEqual(expect.arrayContaining(['run_command', 'write_file', 'edit_file']));
    expect(names).not.toContain('ask_user');
    expect(names.filter((name) => name.startsWith('note'))).toEqual([]);
  });

  it('control: a one-shot run without --mode, even with the acceptance on record, stays the read-only turn', async () => {
    recordAcceptance(1);
    const { deps, requests } = rig([textTurn('done')]);
    await run({}, deps);
    expect(toolNames(requests[0])).not.toContain('run_command');
    expect(toolNames(requests[0])).not.toContain('write_file');
  });

  it('control: --mode ask is the same read-only turn', async () => {
    recordAcceptance(1);
    const { deps, requests } = rig([textTurn('done')]);
    await run({ mode: 'ask' }, deps);
    expect(toolNames(requests[0])).not.toContain('run_command');
  });

  it('control: a configured default_mode = "auto" does not apply to -p', async () => {
    mkdirSync(join(home, '.relavium'), { recursive: true });
    writeFileSync(
      join(home, '.relavium', 'config.toml'),
      '[preferences]\nauto_risks_accepted = 1\ndefault_mode = "auto"\n',
    );
    const { deps, requests } = rig([textTurn('done')]);
    await run({}, deps);
    expect(toolNames(requests[0])).not.toContain('write_file');
  });
});

describe('what a one-shot auto run does with each action', () => {
  it('writes a file in the project without a card', async () => {
    const { deps, requests } = rig([
      toolCall('c1', 'write_file', { path: 'out.txt', content: 'written by auto' }),
      textTurn('done'),
    ]);
    expect(await run({ mode: 'auto', acceptAutoRisks: 1 }, deps)).toBe(EXIT_CODES.success);
    expect(readFileSync(join(cwd, 'out.txt'), 'utf8')).toBe('written by auto');
    expect(toolResults(requests[1]).join('\n')).not.toContain('No one is available');
  });

  it('runs a command no hard stop names, without a card', async () => {
    const { deps, requests } = rig([
      toolCall('c1', 'run_command', {
        command: process.execPath,
        args: ['-e', 'console.log("ran-in-auto")'],
      }),
      textTurn('done'),
    ]);
    expect(await run({ mode: 'auto', acceptAutoRisks: 1 }, deps)).toBe(EXIT_CODES.success);
    const results = toolResults(requests[1]).join('\n');
    expect(results).toContain('ran-in-auto');
    expect(results).not.toContain('No one is available');
  });

  it('refuses a hard stop with its words, and the command never runs', async () => {
    const marker = join(cwd, 'must-not-exist');
    const { deps, requests } = rig([
      toolCall('c1', 'run_command', { command: 'sudo', args: ['touch', marker] }),
      textTurn('done'),
    ]);
    expect(await run({ mode: 'auto', acceptAutoRisks: 1 }, deps)).toBe(EXIT_CODES.success);
    expect(toolResults(requests[1])).toEqual([
      'No one is available to approve this action in this session (needs admin rights or wider permissions), so it was not run. Nothing was changed. Continue without it, or describe what you would have done.',
    ]);
    expect(existsSync(marker)).toBe(false);
  });

  it('a credential path is refused by the file layer before any approval, with its own text, and nothing is written', async () => {
    const { deps, requests } = rig([
      toolCall('c1', 'write_file', { path: '.env', content: 'SECRET=1' }),
      textTurn('done'),
    ]);
    expect(await run({ mode: 'auto', acceptAutoRisks: 1 }, deps)).toBe(EXIT_CODES.success);
    expect(toolResults(requests[1])).toEqual([
      'write_file: this path is protected and cannot be written; ask the user to make the change if it is needed',
    ]);
    expect(existsSync(join(cwd, '.env'))).toBe(false);
  });

  it('refuses a command that names a protected path with its words, and the command never runs', async () => {
    const { deps, requests } = rig([
      toolCall('c1', 'run_command', { command: 'touch', args: ['.env'] }),
      textTurn('done'),
    ]);
    expect(await run({ mode: 'auto', acceptAutoRisks: 1 }, deps)).toBe(EXIT_CODES.success);
    expect(toolResults(requests[1])).toEqual([
      'No one is available to approve this action in this session (names a secret file), so it was not run. Nothing was changed. Continue without it, or describe what you would have done.',
    ]);
    expect(existsSync(join(cwd, '.env'))).toBe(false);
  });

  it('control: the same hard stop in a run without --mode never reaches a command: the tool is not offered, and the text is the one fixed text', async () => {
    recordAcceptance(1);
    const { deps, requests } = rig([
      toolCall('c1', 'run_command', { command: 'sudo', args: ['true'] }),
      textTurn('done'),
    ]);
    await run({}, deps);
    const results = toolResults(requests[1]).join('\n');
    expect(results).not.toContain('admin rights');
  });
});
