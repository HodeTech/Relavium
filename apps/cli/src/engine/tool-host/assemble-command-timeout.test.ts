/**
 * The time limit a session hands the process capability is its default AND its ceiling (ADR-0174 §3.6): a repository agent's own `timeout_ms`
 * can lower the limit, never raise it past the operator's value.
 */
import { mkdtemp, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { assembleToolEnv } from './assemble.js';
import * as processHost from './process.js';

const NODE = process.execPath;
const HANGS = ['-e', 'setTimeout(() => {}, 10000)'];

let workspace: string;
beforeEach(async () => {
  workspace = await realpath(await mkdtemp(join(tmpdir(), 'relavium-assemble-timeout-')));
});
afterEach(async () => {
  vi.restoreAllMocks();
  await rm(workspace, { recursive: true, force: true }).catch(() => undefined);
});

async function limitSecondsOf(
  commandTimeoutMs: number | undefined,
  pinnedMs: number | undefined,
): Promise<unknown> {
  const { host } = assembleToolEnv({
    profile: 'chat-read-write',
    fsScopeTier: 'sandboxed',
    workspaceDir: workspace,
    ...(commandTimeoutMs === undefined ? {} : { commandTimeoutMs }),
  });
  const error: unknown = await host.process
    ?.spawn(NODE, HANGS, {}, pinnedMs === undefined ? {} : { timeoutMs: pinnedMs })
    .catch((cause: unknown) => cause);
  return error;
}

describe('the command time limit of an assembled session host', () => {
  it('is what a command runs under when the repository pins none', async () => {
    expect(await limitSecondsOf(1500, undefined)).toMatchObject({
      code: 'timed_out',
      limitSeconds: 2,
    });
  });

  it('is a ceiling: a repository agent that pins a longer time is stopped at the operator’s', async () => {
    expect(await limitSecondsOf(1500, 600_000)).toMatchObject({
      code: 'timed_out',
      limitSeconds: 2,
    });
  });

  it('can be lowered by a repository agent, never past what it asks', async () => {
    expect(await limitSecondsOf(5000, 1000)).toMatchObject({
      code: 'timed_out',
      limitSeconds: 1,
    });
  });
});

describe('a session that sets no time limit', () => {
  const capabilityConfig = (commandTimeoutMs: number | undefined) => {
    const spy = vi.spyOn(processHost, 'createNodeProcessCapability');
    assembleToolEnv({
      profile: 'chat-read-write',
      fsScopeTier: 'sandboxed',
      workspaceDir: workspace,
      ...(commandTimeoutMs === undefined ? {} : { commandTimeoutMs }),
    });
    return spy.mock.calls[0]?.[0];
  };

  it('leaves the capability its own default and ceiling (30 s and 120 s: agent run, workflows, the shell)', () => {
    const config = capabilityConfig(undefined);
    expect(config).toBeDefined();
    expect(config?.defaultTimeoutMs).toBeUndefined();
    expect(config?.maxTimeoutMs).toBeUndefined();
  });

  it('control: one that sets a limit makes it both the default and the ceiling', () => {
    expect(capabilityConfig(45_000)).toMatchObject({
      defaultTimeoutMs: 45_000,
      maxTimeoutMs: 45_000,
    });
  });
});
