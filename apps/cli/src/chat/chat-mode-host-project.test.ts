/**
 * What "the project" is for the hard stops, as the host builds it from the real file-system policy (ADR-0174 §2, outside-the-project
 * rule): the workspace, every extra root and every grant, each in its lexical and its canonical spelling. The unit tests of the stops use
 * one fixed root, so a host that widened, narrowed or emptied the roots would pass them; this goes through `makeChatModeEnv` and a real
 * `createFsPathPolicy` and asks the stops what is outside.
 */
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createFsPathPolicy } from '../engine/tool-host/fs-policy.js';
import { makeChatModeEnv } from './chat-mode-host.js';
import { classifyCommand } from './command-classifier.js';
import { commandStop, type CommandStop } from './command-stops.js';

/**
 * The fixture lives under `/var/tmp`, not under the system temporary directory: everything strictly under that (and under `/tmp`) is inside
 * the project by rule, which would hide a root that was too wide. The temporary directory the host reads is pointed at a folder of its own.
 */
const FIXTURE_PARENT = '/var/tmp';
// The fixture must not sit under `/tmp` (a system where `/var/tmp` is a link to it): the stops count `/tmp` as inside the project.
const usable =
  process.platform !== 'win32' &&
  existsSync(FIXTURE_PARENT) &&
  !realpathSync(FIXTURE_PARENT).startsWith('/tmp');

let base: string;
let workspace: string;
let linked: string;
let extra: string;
let sibling: string;
beforeEach(() => {
  if (!usable) return;
  base = realpathSync(mkdtempSync(join(FIXTURE_PARENT, 'relavium-host-project-')));
  mkdirSync(join(base, 'tmp'));
  vi.stubEnv('TMPDIR', join(base, 'tmp'));
  workspace = join(base, 'proj');
  extra = join(base, 'extra');
  sibling = join(base, 'sibling');
  for (const dir of [workspace, extra, sibling]) mkdirSync(dir);
  linked = join(base, 'proj-link');
  symlinkSync(workspace, linked);
});
afterEach(() => {
  vi.unstubAllEnvs();
  if (usable) rmSync(base, { recursive: true, force: true });
});

function envOf(workspaceDir: string): ReturnType<typeof makeChatModeEnv> {
  return makeChatModeEnv({
    session: { setTurnPolicy: vi.fn() },
    tools: [],
    workspaceDir,
    commandPaths: undefined,
    fsPolicy: createFsPathPolicy({ workspaceDir, extraRoots: [extra] }),
    prompt: vi.fn(),
    instructionFloor: undefined,
    decisionLog: undefined,
    isProtectedTarget: () => false,
  } as unknown as Parameters<typeof makeChatModeEnv>[0]);
}

function stopOf(workspaceDir: string, argv: readonly string[]): CommandStop | undefined {
  const { workRoot, authorisedRoots, tempDir } = envOf(workspaceDir).commandProject;
  return commandStop(argv, { cwd: workspaceDir, workRoot, authorisedRoots, tempDir });
}

describe.skipIf(!usable)('the project the host hands the hard stops', () => {
  it('holds the workspace and every extra root, and nothing around them', () => {
    expect(stopOf(workspace, ['cp', 'a', join(workspace, 'x')])).toBeUndefined();
    expect(stopOf(workspace, ['cp', 'a', join(extra, 'x')])).toBeUndefined();
    expect(stopOf(workspace, ['cp', 'a', join(sibling, 'x')])).toBe('outside');
    expect(stopOf(workspace, ['cp', 'a', join(base, 'x')])).toBe('outside');
    expect(stopOf(workspace, ['rm', join(sibling, 'x')])).toBe('outside');
    expect(stopOf(workspace, ['rm', '-rf', '..'])).toBe('outside');
  });

  it('is never the whole machine: the root of the file system is outside, however deep the workspace', () => {
    expect(stopOf(workspace, ['cp', 'a', '/etc/x'])).toBe('outside');
    expect(stopOf(workspace, ['rm', '-rf', '/'])).toBe('outside');
  });

  it('takes a removed root as outside, the workspace and an extra root alike', () => {
    expect(stopOf(workspace, ['rm', '-rf', workspace])).toBe('outside');
    expect(stopOf(workspace, ['rm', '-rf', extra])).toBe('outside');
    expect(stopOf(workspace, ['rm', '-rf', join(workspace, 'sub')])).toBeUndefined();
  });

  it('hands the stops the temporary directory in both spellings, through the classifier, and none for a TMPDIR that is a root or holds the home', () => {
    const lexical = join(base, 'tmp-link');
    symlinkSync(join(base, 'tmp'), lexical);
    vi.stubEnv('TMPDIR', lexical);
    const project = envOf(workspace).commandProject;
    expect(project.tempDir).toBe(join(base, 'tmp'));
    expect(project.tempAliases).toEqual([lexical]);
    const context = {
      ...project,
      cwd: workspace,
      executableTrusted: true,
      operands: 'admitted',
      verifyScripts: [],
    } as const;
    for (const dir of [join(base, 'tmp'), lexical])
      expect(classifyCommand(['cp', 'a', join(dir, 'x')], context).stop).toBeUndefined();
    vi.stubEnv('TMPDIR', '/');
    expect(envOf(workspace).commandProject.tempDir).toBeUndefined();
    vi.stubEnv('TMPDIR', homedir());
    expect(envOf(workspace).commandProject.tempDir).toBeUndefined();
  });

  it('reads both spellings of a workspace that is a link: the canonical path and the lexical one are inside', () => {
    expect(stopOf(linked, ['cp', 'a', join(workspace, 'x')])).toBeUndefined();
    expect(stopOf(linked, ['cp', 'a', join(linked, 'x')])).toBeUndefined();
    expect(stopOf(linked, ['cp', 'a', join(sibling, 'x')])).toBe('outside');
  });
});
