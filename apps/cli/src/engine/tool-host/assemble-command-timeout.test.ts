/**
 * The time limit a session hands the process capability is its default AND its ceiling (ADR-0174 §3.6): a repository agent's own `timeout_ms`
 * can lower the limit, never raise it past the operator's value.
 */
import { mkdtemp, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { assembleToolEnv } from './assemble.js';

const NODE = process.execPath;
const HANGS = ['-e', 'setTimeout(() => {}, 10000)'];

let workspace: string;
beforeEach(async () => {
  workspace = await realpath(await mkdtemp(join(tmpdir(), 'relavium-assemble-timeout-')));
});
afterEach(async () => {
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
