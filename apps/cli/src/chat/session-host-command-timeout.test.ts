/**
 * The command time limit reaches the process capability of a chat session (ADR-0174 §3.6): the operator's `[preferences].command_timeout_seconds`
 * through `resolveConfig` and `buildChatSession` to `assembleToolEnv`, and 120 s where the operator sets none. A field that is parsed and never
 * read would pass every test of its own file, so this asks the one place that builds the session's tool host.
 */
import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { noInstructions } from '../instructions/options.js';
import { resolveConfig } from '../config/resolve.js';
import * as assemble from '../engine/tool-host/assemble.js';
import {
  buildChatSession,
  sessionTurnLimits,
  type BuildChatSessionOptions,
} from './session-host.js';
import { scriptedResolver, textTurn } from './test-support.js';

const directories: string[] = [];
afterEach(() => {
  vi.restoreAllMocks();
  for (const directory of directories.splice(0))
    rmSync(directory, { recursive: true, force: true });
});

/** A directory of its own for each session built: nothing of the real temporary root is the session's workspace. */
function workspace(): string {
  const directory = realpathSync(mkdtempSync(join(tmpdir(), 'relavium-command-timeout-')));
  directories.push(directory);
  return directory;
}

function optionsWith(
  preferences: Record<string, number> | undefined,
  extra: Partial<BuildChatSessionOptions> = {},
): BuildChatSessionOptions {
  return {
    requestContext: 'none',
    instructions: noInstructions,
    chat: resolveConfig(preferences === undefined ? {} : { global: { preferences } }).chat,
    agentRef: undefined,
    cwd: workspace(),
    projectConfigDir: undefined,
    now: () => Date.parse('2026-12-03T00:00:00Z'),
    uuid: () => 'timeout-session',
    providers: scriptedResolver([textTurn('reply')]),
    onListenerError: () => undefined,
    ...extra,
  };
}

async function limitOf(
  preferences: Record<string, number> | undefined,
  extra: Partial<BuildChatSessionOptions> = {},
): Promise<number | undefined> {
  // Vitest 4 returns the existing spy when a case builds multiple sessions.
  const spy = vi.spyOn(assemble, 'assembleToolEnv').mockClear();
  await buildChatSession(optionsWith(preferences, extra));
  const call = spy.mock.calls.find(([opts]) => opts.profile === 'chat-read-write');
  // A spy that matched nothing would answer `undefined` for every case, and a test of "no limit" would pass for the wrong reason.
  if (call === undefined) throw new Error('The session did not build its chat tool host.');
  return call[0].commandTimeoutMs;
}

describe('the command time limit of a chat session', () => {
  it('is 120 seconds when the operator sets none', async () => {
    expect(await limitOf(undefined)).toBe(120_000);
  });

  it('is the operator’s value, in milliseconds', async () => {
    expect(await limitOf({ command_timeout_seconds: 45 })).toBe(45_000);
    expect(await limitOf({ command_timeout_seconds: 600 })).toBe(600_000);
  });
});

describe('a one-shot agent run', () => {
  it('keeps the capability’s own time limit, whatever the operator set for chats', async () => {
    expect(await limitOf({ command_timeout_seconds: 45 }, { oneShot: true })).toBeUndefined();
  });

  it('control: the same operator value reaches a chat', async () => {
    expect(await limitOf({ command_timeout_seconds: 45 })).toBe(45_000);
  });
});

describe('the turn limits of a session', () => {
  const chat = resolveConfig({}).chat;

  it('end the run of a one-shot agent when a command is stopped, and return it to the model in a chat', () => {
    expect(sessionTurnLimits({ oneShot: true, chat })).toMatchObject({
      recoverToolFailures: true,
      stoppedCommandEndsTurn: true,
    });
    const interactive = sessionTurnLimits({ chat });
    expect(interactive.recoverToolFailures).toBe(true);
    expect(interactive.stoppedCommandEndsTurn).toBeUndefined();
  });
});
