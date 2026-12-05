/**
 * A `TMPDIR` that is a link to the home directory is the home directory: the decision on whether the system temporary directory may stand
 * for "inside the project" is made on its REAL path, so the link's lexical spelling cannot bring back what the real one was refused for
 * (ADR-0174 §2, outside-the-project rule).
 */
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync } from 'node:fs';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createFsPathPolicy } from '../engine/tool-host/fs-policy.js';
import { makeChatModeEnv } from './chat-mode-host.js';
import { classifyCommand } from './command-classifier.js';
import { commandStop } from './command-stops.js';

const FIXTURE_PARENT = '/var/tmp';
// The fixture must not sit under `/tmp` (a system where `/var/tmp` is a link to it): the stops count `/tmp` as inside the project.
const usable =
  process.platform !== 'win32' &&
  existsSync(FIXTURE_PARENT) &&
  !realpathSync(FIXTURE_PARENT).startsWith('/tmp');

let base: string;
let home: string;
let workspace: string;
beforeEach(() => {
  if (!usable) return;
  base = realpathSync(mkdtempSync(join(FIXTURE_PARENT, 'relavium-host-temp-link-')));
  home = join(base, 'home');
  workspace = join(base, 'proj');
  for (const dir of [home, join(home, 'Documents'), workspace, join(base, 'tmp')]) mkdirSync(dir);
  vi.stubEnv('HOME', home);
});
afterEach(() => {
  vi.unstubAllEnvs();
  if (usable) rmSync(base, { recursive: true, force: true });
});

function projectFor(tmpdirValue: string) {
  vi.stubEnv('TMPDIR', tmpdirValue);
  const env = makeChatModeEnv({
    session: { setTurnPolicy: vi.fn() },
    tools: [],
    workspaceDir: workspace,
    commandPaths: undefined,
    fsPolicy: createFsPathPolicy({ workspaceDir: workspace }),
    prompt: vi.fn(),
    instructionFloor: undefined,
    decisionLog: undefined,
    isProtectedTarget: () => false,
  } as unknown as Parameters<typeof makeChatModeEnv>[0]);
  const project = env.commandProject;
  const { workRoot, authorisedRoots, tempDir, tempAliases, slashTmp } = project;
  return {
    project,
    stop: (argv: readonly string[]) =>
      commandStop(argv, {
        cwd: workspace,
        workRoot,
        authorisedRoots,
        tempDir,
        ...(tempAliases === undefined ? {} : { tempAliases }),
        ...(slashTmp === undefined ? {} : { slashTmp }),
      }),
  };
}

describe.skipIf(!usable)('the system temporary directory the host hands the hard stops', () => {
  it('is dropped, with its alias, when TMPDIR is a link to the home directory', () => {
    const link = join(base, 'tlink');
    symlinkSync(home, link);
    const { project, stop } = projectFor(link);
    expect(project.tempDir).toBeUndefined();
    expect(project.tempAliases).toBeUndefined();
    expect(stop(['rm', '-rf', join(link, 'Documents')])).toBe('outside');
    expect(stop(['rm', '-rf', join(home, 'Documents')])).toBe('outside');
  });

  it('is dropped when HOME is itself a link and TMPDIR is its real home', () => {
    const homeLink = join(base, 'homelink');
    symlinkSync(home, homeLink);
    vi.stubEnv('HOME', homeLink);
    const { project } = projectFor(home);
    expect(project.tempDir).toBeUndefined();
  });

  it('control: an ordinary temporary folder is kept, and what is strictly under it is inside', () => {
    const { project, stop } = projectFor(join(base, 'tmp'));
    expect(project.tempDir).toBe(join(base, 'tmp'));
    expect(stop(['cp', 'a', join(base, 'tmp', 'x')])).toBeUndefined();
    expect(stop(['cp', 'a', join(base, 'tmp')])).toBe('outside');
  });
});

describe.skipIf(!usable)('/tmp as a temporary directory the host hands the hard stops', () => {
  it('counts while the home is elsewhere, so a scratch file under it is inside', () => {
    const { project, stop } = projectFor(join(base, 'tmp'));
    expect(project.slashTmp).toBeUndefined();
    expect(stop(['rm', '-r', '/tmp/relavium-scratch/x'])).toBeUndefined();
  });

  it('does not count when the home lives under it, so the home is not taken for scratch space', () => {
    vi.stubEnv('HOME', '/tmp/relavium-home-fixture');
    const { project, stop } = projectFor(join(base, 'tmp'));
    expect(project.slashTmp).toBe(false);
    expect(stop(['rm', '-r', '/tmp/relavium-home-fixture/Documents'])).toBe('outside');
    expect(stop(['rm', '-r', '/tmp/relavium-scratch/x'])).toBe('outside');
  });

  it('reaches the classifier: the same decision through the whole host-to-classifier path', () => {
    vi.stubEnv('HOME', '/tmp/relavium-home-fixture');
    const { project } = projectFor(join(base, 'tmp'));
    const classified = classifyCommand(['rm', '-r', '/tmp/relavium-home-fixture/Documents'], {
      ...project,
      cwd: workspace,
      executableTrusted: true,
      operands: 'admitted',
      verifyScripts: [],
    });
    expect(classified.stop).toBe('outside');
  });
});
