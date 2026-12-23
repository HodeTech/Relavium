import { symlinkSync, unlinkSync } from 'node:fs';
import { access, link, mkdir, mkdtemp, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { ToolCommandStoppedError } from '@relavium/core';
import { forbiddenDeclaredEnvNames, forbiddenDeclaredEnvPrefixes } from '@relavium/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  createNodeProcessCapability,
  ProcessDeniedError,
  type NodeProcessCapabilityConfig,
} from './process.js';
import { trustedExecutableRoute, windowsExecutablePath } from './executable-route.js';

/**
 * The node `process` capability is a 2.5.A security surface — the tests focus on the subprocess ENVIRONMENT
 * (no ambient-secret leak; declared-env merge; PATH-independent executable resolution), `shell:false`, and the
 * bounds (timeout, output cap, abort). Every test spawns the real `node` binary for cross-platform fidelity.
 */

const NODE = process.execPath;

it.skipIf(process.platform === 'win32').each(['standard', 'protected', 'isolated'] as const)(
  '%s inspects only the reviewed project runtime without PATH, never releasing it locally',
  async (commandIsolation) => {
    const state = {
      kind: 'active',
      mechanism: 'seatbelt',
      version: 'test',
      currentProject: true,
      currentProjectNodeMajors: ['22'],
    } as const;
    const wrap = vi.fn(() => Promise.reject(new Error('fixture stop')));
    const host = proc({
      commandIsolation,
      confinement: {
        requiresCurrentProjectConfinement: () => true,
        projectTestRuntime: (major) => (major === '22' ? NODE : undefined),
        detect: () => Promise.resolve(state),
        peek: () => state,
        close: () => Promise.resolve(),
        startFailed: () => {},
        wrap,
      },
    });
    vi.stubEnv('PATH', workspace);
    try {
      const test = await host.prepareCommand?.(
        'node',
        ['--test', '--experimental-test-isolation=none'],
        {},
        {},
      );
      expect(test?.facts).toMatchObject({ executableTrusted: true, isolation: { route: 'node' } });
      await expect(test?.dispatch(undefined, { kind: 'release' })).rejects.toThrow();
      expect(wrap).not.toHaveBeenCalled();
      if (commandIsolation === 'standard') {
        await writeFile(join(workspace, 'node'), '#!/bin/sh\necho local-node\n', { mode: 0o700 });
        const local = await host.prepareCommand?.(
          'node',
          ['--test', '--experimental-test-isolation=none'],
          {},
          {},
        );
        expect(local?.facts.localCandidate).toBe(true);
        await expect(local?.dispatch(undefined, { kind: 'release' })).resolves.toMatchObject({
          stdout: 'local-node\n',
        });
        expect(wrap).not.toHaveBeenCalled();
        await rm(join(workspace, 'node'));
      }
      await expect(test?.dispatch(undefined, { kind: 'require' })).rejects.toThrow();
      expect(wrap).toHaveBeenCalledWith(
        expect.objectContaining({ executable: NODE }),
        expect.anything(),
        expect.anything(),
      );
      expect(
        (await host.prepareCommand?.('node', ['--version'], {}, {}))?.facts.executableTrusted,
      ).toBe(false);
    } finally {
      vi.unstubAllEnvs();
    }
  },
);
let workspace: string;

beforeEach(async () => {
  workspace = await realpath(await mkdtemp(join(tmpdir(), 'relavium-proc-')));
});
afterEach(async () => {
  await rm(workspace, { recursive: true, force: true }).catch(() => undefined);
});

function proc(
  over: Partial<NodeProcessCapabilityConfig> = {},
): ReturnType<typeof createNodeProcessCapability> {
  return createNodeProcessCapability({ workspaceDir: workspace, ...over });
}

/** A signal whose `abort()` flips `aborted` and fires registered listeners (for mid-run abort tests). */
function controllableSignal(): {
  signal: {
    aborted: boolean;
    addEventListener: (t: 'abort', l: () => void) => void;
    removeEventListener: (t: 'abort', l: () => void) => void;
  };
  abort: () => void;
} {
  let aborted = false;
  const listeners = new Set<() => void>();
  return {
    signal: {
      get aborted() {
        return aborted;
      },
      addEventListener: (_t, l) => listeners.add(l),
      removeEventListener: (_t, l) => listeners.delete(l),
    },
    abort: () => {
      aborted = true;
      for (const l of [...listeners]) l();
    },
  };
}

describe('Windows executable admission', () => {
  const cwd = String.raw`C:\workspace`;

  it('resolves a normal explicit path to the exact native lookup spelling', () => {
    expect(windowsExecutablePath(cwd, String.raw`.\tools\check.exe`)).toBe(
      String.raw`C:\workspace\tools\check.exe`,
    );
    expect(windowsExecutablePath(cwd, String.raw`D:\tools\check.com`)).toBe(
      String.raw`D:\tools\check.com`,
    );
  });

  it.each(['check', 'check.', 'check.exe ', 'check.exe:stream', 'D:check.exe'])(
    'does not attest to an ambiguous Windows spelling %s',
    (name) => expect(windowsExecutablePath(cwd, name)).toBeUndefined(),
  );
});

describe('createNodeProcessCapability — execution', () => {
  it('runs a command and captures stdout + exit code', async () => {
    const r = await proc().spawn(NODE, ['-e', 'process.stdout.write("hello")'], {}, {});
    expect(r.stdout).toBe('hello');
    expect(r.exitCode).toBe(0);
    expect(r.durationMs).toBeGreaterThanOrEqual(0);
  });

  it('captures a non-zero exit code (not a throw)', async () => {
    const r = await proc().spawn(NODE, ['-e', 'process.exit(3)'], {}, {});
    expect(r.exitCode).toBe(3);
  });

  it('captures stderr', async () => {
    const r = await proc().spawn(NODE, ['-e', 'process.stderr.write("oops")'], {}, {});
    expect(r.stderr).toBe('oops');
  });

  it('passes args literally — shell:false, no metacharacter interpretation', async () => {
    // `&&` / `whoami` are inert literal argv entries, not shell operators (with `-e`, extra args start at argv[1]).
    const r = await proc().spawn(
      NODE,
      ['-e', 'process.stdout.write(process.argv.slice(1).join("|"))', '&&', 'whoami'],
      {},
      {},
    );
    expect(r.stdout).toBe('&&|whoami');
  });

  it('runs in the workspace dir by default', async () => {
    const r = await proc().spawn(NODE, ['-e', 'process.stdout.write(process.cwd())'], {}, {});
    expect(await realpath(r.stdout)).toBe(workspace);
  });

  it.skipIf(process.platform === 'win32')(
    'preserves the selected argv0 when dispatching a prepared executable alias',
    async () => {
      const alias = join(workspace, 'fixture-alias');
      await symlink(NODE, alias);
      const command = await proc().prepareCommand?.(
        './fixture-alias',
        ['-p', 'process.argv0'],
        {},
        {},
      );
      expect(command).toBeDefined();
      expect((await command?.dispatch())?.stdout.trim()).toBe('./fixture-alias');
    },
  );

  it.skipIf(process.platform === 'win32')(
    'preserves the selected spelling for an executable script alias',
    async () => {
      const script = join(workspace, 'fixture-program');
      await writeFile(script, '#!/bin/sh\nprintf "%s" "$0"\n', { mode: 0o700 });
      await symlink(script, join(workspace, 'fixture-alias'));
      const command = await proc().prepareCommand?.('./fixture-alias', [], {}, {});
      expect(command).toBeDefined();
      expect((await command?.dispatch())?.stdout).toBe('./fixture-alias');
    },
  );

  it.skipIf(process.platform === 'win32')(
    'checks the same filesystem spelling as the selected script invocation',
    async () => {
      const folder = join(workspace, 'folder');
      const child = join(folder, 'child');
      await mkdir(child, { recursive: true });
      await symlink(child, join(workspace, 'folder-alias'));
      await writeFile(join(folder, 'fixture'), '#!/bin/sh\nprintf fixture\n', { mode: 0o700 });
      const command = await proc().prepareCommand?.('./folder-alias/../fixture', [], {}, {});
      expect(command).toBeDefined();
      expect((await command?.dispatch())?.stdout).toBe('fixture');
    },
  );

  it('holds the unavailable preparation result for the same call', async () => {
    const path = join(workspace, 'fixture');
    const command = await proc().prepareCommand?.(path, [], {}, {});
    expect(command?.facts).toMatchObject({ executableTrusted: false, operands: 'unknown' });
    await writeFile(path, 'ordinary fixture contents');
    if (command === undefined) throw new Error('Expected a prepared refusal');
    await expect(command.dispatch()).rejects.toThrow('unavailable during inspection');
  });

  it.skipIf(process.platform === 'win32')(
    'checks the physical route of an alias before trusting the executable',
    async () => {
      const outside = await realpath(await mkdtemp(join(tmpdir(), 'relavium-proc-alias-')));
      try {
        const tool = join(outside, 'direct');
        const directoryAlias = join(outside, 'directory');
        await symlink(NODE, tool);
        await symlink(workspace, directoryAlias);
        await symlink(NODE, join(workspace, 'tool'));
        const capability = proc();
        const direct = await capability.prepareCommand?.(tool, ['--version'], {}, {});
        expect(direct?.facts.executableTrusted).toBe(true);
        const throughWorkspace = await capability.prepareCommand?.(
          join(directoryAlias, 'tool'),
          ['--version'],
          {},
          {},
        );
        expect(throughWorkspace?.facts.executableTrusted).toBe(false);
      } finally {
        await rm(outside, { recursive: true, force: true });
      }
    },
  );

  it.skipIf(process.platform === 'win32')(
    'excludes a directory by identity when the filesystem also accepts a case alias',
    async ({ skip }) => {
      const editable = join(workspace, 'Editable');
      const alternateSpelling = join(workspace, 'EDITABLE');
      const fixture = join(workspace, 'fixture.txt');
      await mkdir(editable);
      const alternate = await realpath(alternateSpelling).catch(() => undefined);
      if (alternate === undefined) return skip();
      await writeFile(fixture, 'fixture');
      await symlink(fixture, join(editable, 'file-alias'));
      expect(await trustedExecutableRoute(fixture, [editable])).toBe(fixture);
      expect(
        await trustedExecutableRoute(join(alternateSpelling, 'file-alias'), [editable]),
      ).toBeUndefined();
    },
  );

  it.skipIf(process.platform === 'win32')(
    'withholds operand admission for a multiply-linked workspace file',
    async () => {
      const fixture = join(workspace, 'first.txt');
      await writeFile(fixture, 'fixture');
      await link(fixture, join(workspace, 'alias.txt'));
      const command = await proc().prepareCommand?.('mkdir', ['alias.txt'], {}, {});
      expect(command?.facts.operands).toBe('protected');
    },
  );
});

describe('createNodeProcessCapability — environment (no secret leak)', () => {
  it('does NOT pass an ambient secret env var to the subprocess, but DOES pass PATH', async () => {
    process.env['RELAVIUM_TEST_SECRET'] = 'do-not-leak';
    try {
      const r = await proc().spawn(
        NODE,
        [
          '-e',
          'process.stdout.write(`${process.env.RELAVIUM_TEST_SECRET ?? "absent"}:${process.env.PATH ? "has-path" : "no-path"}`)',
        ],
        {},
        {},
      );
      expect(r.stdout).toBe('absent:has-path'); // secret stripped, PATH (a non-secret essential) kept
    } finally {
      delete process.env['RELAVIUM_TEST_SECRET'];
    }
  });

  it('merges a SAFE engine-declared env var on top of the base env', async () => {
    const r = await proc().spawn(
      NODE,
      ['-e', 'process.stdout.write(process.env.MY_DECLARED ?? "none")'],
      { MY_DECLARED: 'declared-value' },
      {},
    );
    expect(r.stdout).toBe('declared-value');
  });

  it('resolves the executable via the AMBIENT PATH by bare name', async () => {
    // `node` is resolved to an absolute path against the ambient PATH, independent of any declared env.
    const r = await proc().spawn('node', ['-e', 'process.stdout.write("ran")'], {}, {});
    expect(r.stdout).toBe('ran');
  });

  it('REJECTS a forbidden declared env var (injection / config-steering) — fatal tool_denied', async () => {
    const cap = proc();
    for (const env of [
      { NODE_OPTIONS: '--require /tmp/evil.js' },
      { NODE_PATH: '/tmp/evil-modules' }, // module-resolution hijack
      { LD_PRELOAD: '/tmp/evil.so' }, // exact-set member
      { LD_CUSTOM_INJECTOR: '/evil' }, // only the `LD_` PREFIX arm blocks this — exercises it independently
      { DYLD_INSERT_LIBRARIES: '/tmp/x' }, // only the `DYLD_` prefix arm
      { JAVA_TOOL_OPTIONS: '-javaagent:/tmp/x.jar' },
      { PYTHONSTARTUP: '/tmp/evil.py' }, // `PYTHON` PREFIX arm (no underscore) — pins the prefix correction
      { PYTHONHOME: '/tmp/fake-python' }, // `PYTHON` prefix — stdlib-redirection (would match nothing under `PYTHON_`)
      { PYTHONPATH: '/tmp/evil-modules' }, // `PYTHON` prefix — import hijack
      { PERL5OPT: '-Mevil' },
      { PATH: '/nonexistent' },
      { GIT_SSH_COMMAND: 'evil' }, // GIT_ prefix
      { GIT_DIR: '/tmp/attacker.git' }, // GIT_ prefix — redirect every git op
      { GIT_CONFIG_COUNT: '1' }, // GIT_ prefix — inline config → core.hooksPath RCE
      { git_dir: '/tmp/x' }, // case-insensitive: lowercase must NOT slip past
      { HOME: '/tmp/fake-home' }, // config-home redirection (~/.gitconfig)
      { XDG_CONFIG_HOME: '/tmp/x' },
    ]) {
      await expect(cap.spawn(NODE, ['-e', '1'], env, {})).rejects.toBeInstanceOf(
        ProcessDeniedError,
      );
    }
  });

  it('refuses EVERY member of the shared list — the drift test (ADR-0084 §10.8)', async () => {
    // The list moved to `@relavium/shared` so two process hosts could share it, and the docblock claimed
    // "a test asserts they cannot drift apart" while none did: the case above samples it. Iterating the
    // exported list is what makes a member removed from either consumer red.
    const cap = proc();
    for (const name of forbiddenDeclaredEnvNames()) {
      await expect(cap.spawn(NODE, ['-e', '1'], { [name]: 'x' }, {}), name).rejects.toBeInstanceOf(
        ProcessDeniedError,
      );
    }
    for (const prefix of forbiddenDeclaredEnvPrefixes()) {
      await expect(
        cap.spawn(NODE, ['-e', '1'], { [`${prefix}ANYTHING`]: 'x' }, {}),
        prefix,
      ).rejects.toBeInstanceOf(ProcessDeniedError);
    }
  });

  it('fails closed (FATAL tool_denied) when the command is not found on PATH', async () => {
    const err: unknown = await proc()
      .spawn('definitely-not-a-real-command-xyz', [], {}, {})
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ProcessDeniedError);
    if (err instanceof ProcessDeniedError) {
      expect(err.code).toBe('tool_denied');
      expect(err.retryable).toBe(false);
    }
  });

  it('rejects an empty command', async () => {
    await expect(proc().spawn('', [], {}, {})).rejects.toBeInstanceOf(ProcessDeniedError);
  });
});

describe('createNodeProcessCapability — bounds', () => {
  it('kills a command that exceeds the timeout (a stopped-command error the model is told about, not a fatal denial)', async () => {
    const err: unknown = await proc()
      .spawn(NODE, ['-e', 'setTimeout(() => {}, 10000)'], {}, { timeoutMs: 100 })
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ToolCommandStoppedError); // ADR-0174 §3.6: never a bare `tool_failed`, never retried
    expect(err).toMatchObject({ code: 'timed_out', recoverable: true, retryable: false });
  });

  it('caps the timeout at the configured ceiling', async () => {
    // maxTimeoutMs 100 clamps a tool-supplied 10s timeout, so the long process is still killed promptly.
    await expect(
      proc({ maxTimeoutMs: 100 }).spawn(
        NODE,
        ['-e', 'setTimeout(() => {}, 10000)'],
        {},
        { timeoutMs: 10_000 },
      ),
    ).rejects.toMatchObject({ code: 'timed_out' });
  });

  it('truncates output past the per-stream cap', async () => {
    const r = await proc({ maxBufferBytes: 10 }).spawn(
      NODE,
      ['-e', 'process.stdout.write("x".repeat(1000))'],
      {},
      {},
    );
    expect(r.stdout).toMatch(/truncated/);
    expect(r.stdout.startsWith('xxxxxxxxxx')).toBe(true); // the first 10 bytes survive
  });

  it('rejects on an already-aborted signal (no spawn)', async () => {
    const aborted = {
      aborted: true,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    };
    await expect(proc().spawn(NODE, ['-e', '1'], {}, {}, aborted)).rejects.toThrow(/abort/);
  });

  it('kills the process on a mid-run abort — rejects promptly, proving the kill landed', async () => {
    const { signal, abort } = controllableSignal();
    const started = Date.now();
    // The child idles for 30s. If the SIGKILL (of the whole process group) did NOT land, `close` would not fire
    // until that timer, so the spawn promise would resolve, not reject — the prompt rejection is the evidence the
    // kill landed. The 30s-child / 5s-assert split gives a wide margin on BOTH sides (the abort fires at 50ms and
    // a real kill lands in well under a second, ~25s below the child timer), so the proof holds without flaking.
    const pending = proc().spawn(NODE, ['-e', 'setTimeout(() => {}, 30000)'], {}, {}, signal);
    setTimeout(abort, 50);
    await expect(pending).rejects.toThrow(/abort/);
    expect(Date.now() - started).toBeLessThan(5000);
  });

  it('truncates stderr past the per-stream cap (symmetric with stdout)', async () => {
    const r = await proc({ maxBufferBytes: 10 }).spawn(
      NODE,
      ['-e', 'process.stderr.write("y".repeat(1000))'],
      {},
      {},
    );
    expect(r.stderr).toMatch(/truncated/);
  });

  it('applies the configured defaultTimeoutMs when the call pins none', async () => {
    await expect(
      proc({ defaultTimeoutMs: 100 }).spawn(NODE, ['-e', 'setTimeout(() => {}, 10000)'], {}, {}),
    ).rejects.toMatchObject({ code: 'timed_out' });
  });
});

describe('createNodeProcessCapability — cwd + streams + signal exit', () => {
  it('resolves opts.cwd relative to the workspace', async () => {
    await mkdir(join(workspace, 'sub'), { recursive: true });
    const r = await proc().spawn(
      NODE,
      ['-e', 'process.stdout.write(process.cwd())'],
      {},
      { cwd: 'sub' },
    );
    expect(await realpath(r.stdout)).toBe(await realpath(join(workspace, 'sub')));
  });

  it('rejects a cwd that escapes the workspace — relative AND absolute — fatal tool_denied', async () => {
    await expect(proc().spawn(NODE, ['-e', '1'], {}, { cwd: '../../..' })).rejects.toBeInstanceOf(
      ProcessDeniedError,
    );
    await expect(proc().spawn(NODE, ['-e', '1'], {}, { cwd: '/tmp' })).rejects.toBeInstanceOf(
      ProcessDeniedError,
    );
  });

  it('rejects a cwd that is a SYMLINK pointing outside the workspace (realpath-checked, not just lexical)', async () => {
    const { symlink } = await import('node:fs/promises');
    const outside = await realpath(await mkdtemp(join(tmpdir(), 'relavium-proc-out-')));
    try {
      await symlink(outside, join(workspace, 'link'), 'dir'); // an in-workspace symlink resolving outside
      await expect(proc().spawn(NODE, ['-e', '1'], {}, { cwd: 'link' })).rejects.toBeInstanceOf(
        ProcessDeniedError,
      );
    } finally {
      await rm(outside, { recursive: true, force: true }).catch(() => undefined);
    }
  });

  it('accepts a cwd EQUAL to the workspace even when workspaceDir has a trailing slash', async () => {
    const r = await createNodeProcessCapability({ workspaceDir: workspace + '/' }).spawn(
      NODE,
      ['-e', 'process.stdout.write(process.cwd())'],
      {},
      { cwd: '.' },
    );
    expect(await realpath(r.stdout)).toBe(workspace); // no spurious ProcessDeniedError from the trailing slash
  });

  it('captures stdout and stderr independently in one run', async () => {
    const r = await proc().spawn(
      NODE,
      ['-e', 'process.stdout.write("OUT"); process.stderr.write("ERR")'],
      {},
      {},
    );
    expect(r.stdout).toBe('OUT');
    expect(r.stderr).toBe('ERR');
  });

  it('reports a non-zero exit for a process killed by an EXTERNAL signal (code null)', async () => {
    // The child SIGTERMs itself — our timer/abort never fire, so `close(null, "SIGTERM")` resolves with the
    // `code ?? 1` fallback (a signal-kill has a null exit code), never a misleading 0.
    const r = await proc().spawn(NODE, ['-e', 'process.kill(process.pid, "SIGTERM")'], {}, {});
    expect(r.exitCode).toBe(1);
  });

  // POSIX only — Windows has no process groups; the single-child kill is the documented best-effort there.
  it.skipIf(process.platform === 'win32')(
    'kills a forked GRANDCHILD on abort (process-group SIGKILL) — its marker file is never written',
    async () => {
      const marker = join(workspace, 'grandchild-alive');
      // The spawned parent forks a same-group grandchild that would write `marker` after 500ms; the parent
      // then stays alive. Killing only the parent PID would orphan (not kill) the grandchild — the
      // process-group SIGKILL must reap it, so the marker must NOT appear.
      // Double-encoded on purpose: the OUTER JSON.stringify makes the JS string literal the parent script
      // concatenates; the INNER one supplies the quoted path the grandchild's eval'd script hands writeFileSync.
      const parentScript = `const { spawn } = require('node:child_process');
        spawn(process.execPath, ['-e', 'setTimeout(() => require("node:fs").writeFileSync(' + ${JSON.stringify(JSON.stringify(marker))} + ', "1"), 500)'], { stdio: 'ignore' });
        setTimeout(() => {}, 60000);`;
      const { signal, abort } = controllableSignal();
      const pending = proc().spawn(NODE, ['-e', parentScript], {}, {}, signal);
      setTimeout(abort, 150); // abort after the grandchild has been forked, before its 500ms write
      await expect(pending).rejects.toThrow(/abort/);
      await new Promise((r) => setTimeout(r, 700)); // wait past the would-be write window
      await expect(access(marker)).rejects.toThrow(); // the grandchild was reaped — no marker
    },
  );
});

describe('command isolation at dispatch', () => {
  it.each(['protected', 'isolated'] as const)(
    'blocks direct and unreviewed %s dispatch',
    async (commandIsolation) => {
      const host = proc({ commandIsolation });
      await expect(host.spawn(NODE, ['--version'], {}, {})).rejects.toThrow(ProcessDeniedError);
      const command = await host.prepareCommand?.(NODE, ['--version'], {}, {});
      expect(command).toBeDefined();
      await expect(command?.dispatch(undefined, { kind: 'release' })).rejects.toThrow(
        ProcessDeniedError,
      );
      expect(command?.execution).toBeUndefined();
    },
  );
  it('uses only the reviewed local binding and reports the real exit', async () => {
    const host = proc({ commandIsolation: 'protected' });
    const command = await host.prepareCommand?.(NODE, ['-e', 'process.exitCode=7'], {}, {});
    const binding = command?.facts.isolation?.binding;
    if (!binding || !command) throw new Error('Expected local binding');
    const other = await host.prepareCommand?.(NODE, ['--version'], {}, {});
    await expect(
      other?.dispatch(undefined, { kind: 'release', localReview: binding }),
    ).rejects.toThrow(ProcessDeniedError);
    await command.dispatch(undefined, { kind: 'release', localReview: binding });
    expect(command.execution).toEqual({ route: 'local', exitCode: 7 });
  });
});

it.each([
  '',
  '.env',
  '.git/config',
  '.relavium/settings',
  'src',
  ':(glob)**',
  '../outside',
  'missing',
])('refuses an unchecked Git commit target %s before launch', async (target) => {
  await mkdir(join(workspace, 'src'));
  // Keep all protected targets real and the checkout marker present so
  // neither missing files nor the checkout check can mask a missed refusal.
  for (const dir of ['.git', '.relavium']) await mkdir(join(workspace, dir));
  for (const file of ['.env', '.git/config', '.relavium/settings'])
    await writeFile(join(workspace, file), 'fixture');
  const args = ['commit', '-m', 'fixture', '--', ...(target ? [target] : [])];
  await expect(proc().spawn('git', args, {}, {})).rejects.toThrow(/unprotected project files/);
});

it('requires a project checkout before considering a Git program', async () => {
  await writeFile(join(workspace, 'one file.txt'), 'fixture');
  await expect(
    proc().spawn('git', ['commit', '-m', 'fixture', '--', 'one file.txt'], {}, {}),
  ).rejects.toThrow(/unprotected project files/);
});

// A fixture executable outside the checkout makes admission observable without invoking
// the machine's Git, writing a commit, using its config or relying on translated stderr.
it.skipIf(process.platform === 'win32')(
  'rechecks literal project files at Git dispatch across both command routes',
  async () => {
    const bin = await realpath(await mkdtemp(join(tmpdir(), 'relavium-exec-')));
    try {
      const program = join(bin, 'git');
      await writeFile(program, '#!/bin/sh\nprintf "%s" "$5"\n', { mode: 0o700 });
      await symlink(program, join(bin, 'git.exe'));
      await mkdir(join(workspace, '.git'));
      await mkdir(join(workspace, 'src'));
      for (const path of ['one file.txt', 'a*.txt', 'a[1].txt', 'ok.txt', '.env']) {
        await writeFile(join(workspace, path), 'fixture');
      }
      await symlink('ok.txt', join(workspace, 'linked'));
      await symlink(program, join(workspace, 'git'));
      vi.stubEnv('PATH', bin);
      const host = proc();
      const args = (file: string) => ['commit', '-m', 'fixture', '--', file];
      const permitted = args('one file.txt');
      await expect(host.spawn('git', permitted, {}, {})).resolves.toMatchObject({
        exitCode: 0,
        stdout: 'one file.txt',
      });
      const valid = await host.prepareCommand?.(program, permitted, {}, {});
      expect(valid?.facts.executableTrusted).toBe(true);
      await expect(valid?.dispatch()).resolves.toMatchObject({
        exitCode: 0,
        stdout: 'one file.txt',
      });
      for (const argv of [
        ['-C', '.', 'log', '--', 'commit'],
        ['--no-pager', 'log', '--grep', 'commit'],
        ['-c', 'color.ui=false', '--no-pager', 'log', 'commit'],
      ]) {
        await expect(host.spawn('git', argv, {}, {})).resolves.toMatchObject({ exitCode: 0 });
        const prepared = await host.prepareCommand?.('git', argv, {}, {});
        await expect(prepared?.dispatch()).resolves.toMatchObject({ exitCode: 0 });
      }
      for (const [command, argv] of [
        ['git', args('a*.txt')],
        ['git', args('a[1].txt')],
        ['git', args('linked')],
        ['git', args('src/../ok.txt')],
        [program, args('.env')],
        ['git.exe', args('.env')],
        ['./git', permitted],
        ['git', ['-C', '.', ...permitted]],
        ['git', ['-c', 'color.ui=false', ...permitted]],
        ['git', ['-C', '.', '--no-pager', ...permitted]],
        ['git', ['--unrecognized', 'operand', ...permitted]],
      ] as const) {
        await expect(host.spawn(command, argv, {}, {})).rejects.toThrow(ProcessDeniedError);
        const prepared = await host.prepareCommand?.(command, argv, {}, {});
        await expect(prepared?.dispatch()).rejects.toThrow(ProcessDeniedError);
      }
      // Direct launch snapshots the child environment after initial admission.
      // Swap the target at that boundary without a wall-clock race.
      const direct = join(workspace, 'direct.txt');
      await writeFile(direct, 'fixture');
      const swap = vi.fn(() => {
        unlinkSync(direct);
        symlinkSync('ok.txt', direct);
        return 'ready';
      });
      await expect(
        host.spawn(
          'git',
          args('direct.txt'),
          {
            get TEST_PHASE() {
              return swap();
            },
          },
          {},
        ),
      ).rejects.toThrow(ProcessDeniedError);
      expect(swap).toHaveBeenCalledOnce();
      const stale = await host.prepareCommand?.('git', permitted, {}, {});
      expect(stale?.facts.executableTrusted).toBe(true);
      await rm(join(workspace, 'one file.txt'));
      await symlink('ok.txt', join(workspace, 'one file.txt'));
      await expect(stale?.dispatch()).rejects.toThrow(ProcessDeniedError);
    } finally {
      vi.unstubAllEnvs();
      await rm(bin, { recursive: true, force: true });
    }
  },
);
