/**
 * What the process host hands the registry when a model's command is stopped (ADR-0174 §3.6): the output it had written,
 * under a heading per stream, and the limit it ran under in whole seconds; and a start that never happened. Both reach the
 * model through the same error whether the command was prepared (the approval path) or spawned directly.
 */
import { mkdtemp, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { ToolCommandStoppedError } from '@relavium/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  commandStop,
  createGitReadLauncher,
  createNodeProcessCapability,
  ProcessCapabilityError,
  ProcessDeniedError,
  ProcessStoppedError,
} from './process.js';

const NODE = process.execPath;
const HANGS_AFTER_WRITING =
  'process.stdout.write("hello"); process.stderr.write("oops"); setTimeout(() => {}, 10000)';

let workspace: string;
beforeEach(async () => {
  workspace = await realpath(await mkdtemp(join(tmpdir(), 'relavium-proc-stopped-')));
});
afterEach(async () => {
  await rm(workspace, { recursive: true, force: true }).catch(() => undefined);
});

const capability = () => createNodeProcessCapability({ workspaceDir: workspace });

describe('a command stopped at its time limit hands over what it had written', () => {
  it('spawned directly: each stream under its own heading, and the limit in whole seconds', async () => {
    const error: unknown = await capability()
      .spawn(NODE, ['-e', HANGS_AFTER_WRITING], {}, { timeoutMs: 1500 })
      .catch((cause: unknown) => cause);
    expect(error).toBeInstanceOf(ToolCommandStoppedError);
    expect(error).toMatchObject({
      code: 'timed_out',
      output: 'stdout:\nhello\nstderr:\noops',
      limitSeconds: 2,
    });
  });

  it('prepared (the approval path): the same error, with the same output', async () => {
    const command = await capability().prepareCommand?.(
      NODE,
      ['-e', HANGS_AFTER_WRITING],
      {},
      { timeoutMs: 1500 },
    );
    if (command === undefined) throw new Error('the command was not prepared');
    const error: unknown = await command.dispatch(undefined).catch((cause: unknown) => cause);
    expect(error).toBeInstanceOf(ToolCommandStoppedError);
    expect(error).toMatchObject({
      code: 'timed_out',
      output: 'stdout:\nhello\nstderr:\noops',
      limitSeconds: 2,
    });
  });

  it('a stream the command never wrote to has no heading, and a silent command has no output at all', async () => {
    const onlyStdout: unknown = await capability()
      .spawn(
        NODE,
        ['-e', 'process.stdout.write("only"); setTimeout(() => {}, 10000)'],
        {},
        { timeoutMs: 1000 },
      )
      .catch((cause: unknown) => cause);
    expect(onlyStdout).toMatchObject({ output: 'stdout:\nonly' });
    const silent: unknown = await capability()
      .spawn(NODE, ['-e', 'setTimeout(() => {}, 10000)'], {}, { timeoutMs: 1000 })
      .catch((cause: unknown) => cause);
    expect(silent).toMatchObject({ code: 'timed_out', output: '' });
  });

  it('a command the runtime refuses to start at once (an argument it cannot pass on) is a start that never happened, not a failure of the host', async () => {
    const error: unknown = await capability()
      .spawn(NODE, ['-e', 'x\u0000y'], {}, { timeoutMs: 1000 })
      .catch((cause: unknown) => cause);
    expect(error).toBeInstanceOf(ToolCommandStoppedError);
    expect(error).toMatchObject({ code: 'start_failed', output: '' });
  });

  it('a limit is named in whole seconds, rounded to the nearest', async () => {
    // 1400 ms is one second rounded and two seconds rounded up.
    const error: unknown = await capability()
      .spawn(NODE, ['-e', 'setTimeout(() => {}, 10000)'], {}, { timeoutMs: 1400 })
      .catch((cause: unknown) => cause);
    expect(error).toMatchObject({ code: 'timed_out', limitSeconds: 1 });
  });

  it('the error the process host raises for a stopped command is still a process-capability failure', async () => {
    const error: unknown = await capability()
      .prepareCommand?.(NODE, ['-e', 'setTimeout(() => {}, 10000)'], {}, { timeoutMs: 1000 })
      .then((command) => command?.dispatch(undefined))
      .catch((cause: unknown) => cause);
    // The registry turns it into a ToolCommandStoppedError; the cause chain keeps the class every other reader tests for.
    expect(error).toBeInstanceOf(ToolCommandStoppedError);
    expect(error).toHaveProperty('cause');
    expect((error as { cause: unknown }).cause).toBeInstanceOf(ProcessCapabilityError);
  });

  it('a limit under a second is named as one second, never as zero', async () => {
    const error: unknown = await capability()
      .spawn(NODE, ['-e', 'setTimeout(() => {}, 10000)'], {}, { timeoutMs: 100 })
      .catch((cause: unknown) => cause);
    expect(error).toMatchObject({ code: 'timed_out', limitSeconds: 1 });
  });
});

describe('the time limit the session sets', () => {
  const hang = ['-e', 'setTimeout(() => {}, 10000)'];

  it('a command with no time of its own runs under the default the capability is built with', async () => {
    const stopped: unknown = await createNodeProcessCapability({
      workspaceDir: workspace,
      defaultTimeoutMs: 300,
      maxTimeoutMs: 600_000,
    })
      .spawn(NODE, hang, {}, {})
      .catch((cause: unknown) => cause);
    // The command would run for ten seconds: it was stopped by the default, not by its own end.
    expect(stopped).toMatchObject({ code: 'timed_out', limitSeconds: 1 });
  });

  it('a repository agent can lower the limit, and cannot raise it past the ceiling', async () => {
    const lowered: unknown = await createNodeProcessCapability({
      workspaceDir: workspace,
      defaultTimeoutMs: 60_000,
      maxTimeoutMs: 600_000,
    })
      .spawn(NODE, hang, {}, { timeoutMs: 300 })
      .catch((cause: unknown) => cause);
    expect(lowered).toMatchObject({ code: 'timed_out', limitSeconds: 1 });

    const held: unknown = await createNodeProcessCapability({
      workspaceDir: workspace,
      defaultTimeoutMs: 300,
      maxTimeoutMs: 300,
    })
      .spawn(NODE, hang, {}, { timeoutMs: 600_000 })
      .catch((cause: unknown) => cause);
    expect(held).toMatchObject({ code: 'timed_out', limitSeconds: 1 });
  });
});

describe('the Git read profile keeps the errors it always had', () => {
  it('a Git read that runs past its deadline is a reason-only process-capability failure, with no output and not the model-command stop', async () => {
    const launch = createGitReadLauncher({});
    const error: unknown = await launch(
      NODE,
      ['-e', HANGS_AFTER_WRITING],
      workspace,
      {},
      performance.now() + 1000,
      undefined,
      () => Promise.resolve(),
      false,
    ).catch((cause: unknown) => cause);
    expect(error).toBeInstanceOf(ProcessCapabilityError);
    expect(error).not.toBeInstanceOf(ProcessStoppedError);
    expect(error).not.toHaveProperty('output');
    expect((error as Error).message).toMatch(/timed out/u);
  });
});

describe('the error a stopped command becomes depends on whose command it is', () => {
  const detail = () => ({ output: 'stdout:\nhello', limitSeconds: 7 });

  it.each(['timed_out', 'start_failed', 'unverified'] as const)(
    'the model’s own command that %s is a ProcessStoppedError that carries what it wrote',
    (kind) => {
      const error = commandStop(true, kind, 'why', detail);
      expect(error).toBeInstanceOf(ProcessStoppedError);
      expect(error).toMatchObject({ kind, output: 'stdout:\nhello', limitSeconds: 7 });
    },
  );

  it.each(['timed_out', 'start_failed'] as const)(
    'any other caller’s command that %s is the transient reason-only error it always was, and its output is never read',
    (kind) => {
      const read = vi.fn(detail);
      for (const flag of [false, undefined]) {
        const error = commandStop(flag, kind, 'why', read);
        expect(error).toBeInstanceOf(ProcessCapabilityError);
        expect(error).not.toBeInstanceOf(ProcessStoppedError);
        expect(error).not.toBeInstanceOf(ProcessDeniedError);
      }
      expect(read).not.toHaveBeenCalled();
    },
  );

  it('any other caller’s command whose confined outcome cannot be verified is a denial: fatal, never recovered', () => {
    const error = commandStop(false, 'unverified', 'the outcome could not be verified');
    expect(error).toBeInstanceOf(ProcessDeniedError);
    expect(error).not.toBeInstanceOf(ProcessCapabilityError);
  });
});
