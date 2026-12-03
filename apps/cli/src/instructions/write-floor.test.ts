import { mkdtempSync, mkdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { BUILTIN_TOOLS, type ToolApprovalRequest } from '@relavium/core';
import { describe, expect, it, vi } from 'vitest';

import {
  ApprovalCache,
  buildTurnPolicy,
  governedToolIds,
  type ApprovalPrompt,
} from '../chat/chat-mode.js';
import {
  createInstructionWriteFloor,
  namesInstructionPath,
  type InstructionFloorProbe,
} from './write-floor.js';
import { TEST_COMMAND_PROJECT } from '../chat/command-project.test-support.js';

const root = join(tmpdir(), 'instruction-floor-fixture');
const absolute = (...parts: string[]) => join(root, ...parts);
const extras = ['team.md', 'notes/team.md'];

describe('instruction write names (ADR-0151)', () => {
  it.each([
    'AGENTS.md',
    'docs/Agents.MD',
    'AGENTS.local.md',
    'AGENTS.md.',
    'AGENTS.md ',
    'TEAM.md',
    'sub/deep/team.md',
    'pkg/Notes/TEAM.MD',
    '.agents/skills/build/SKILL.md',
    'pkg/.agents/skills',
    '.AGENTS/Skills/x',
  ])('recognizes %s in the work root', (file) => {
    expect(namesInstructionPath(absolute(file), root, extras)).toBe(true);
  });

  it.each([
    'AGENTS.markdown',
    'AGENTS.md.bak',
    'xAGENTS.md',
    'AGENTS',
    'AGENT.md',
    'pkg/AGENTS.md/child.txt',
    'notes/team.md.old',
    'team-notes.md',
    '.agents/other/skills/x',
    '.agents',
    'skills/.agents',
  ])('keeps %s on the ordinary write path', (file) => {
    expect(namesInstructionPath(absolute(file), root, extras)).toBe(false);
  });

  it('applies only the ordinary instruction names beyond the root', () => {
    const sibling = join(tmpdir(), 'other-folder');
    expect(namesInstructionPath(join(sibling, 'TEAM.md'), root, extras)).toBe(false);
    expect(namesInstructionPath(join(sibling, 'AGENTS.md'), root, extras)).toBe(true);
    expect(namesInstructionPath(absolute('pkg', 'TEAM.md'), root, ['notes/team.md'])).toBe(false);
  });
});

const write = (path: string): ToolApprovalRequest => ({
  toolId: 'write_file',
  action: 'fs_write',
  preview: { path: 'visible-notes.md' },
  unredactedPreview: { path },
});

function floor(probe?: InstructionFloorProbe) {
  return createInstructionWriteFloor({
    cwd: root,
    home: join(tmpdir(), 'instruction-floor-home'),
    extras: ['notes/team.md'],
    discovery: () => ({
      root: { root, cwd: root, via: 'git', key: 'root' },
      paths: [
        { absolutePath: absolute('AGENTS.md'), identity: 'instructions' },
        { absolutePath: absolute('notes/team.md'), identity: 'team' },
      ],
    }),
    ...(probe === undefined ? {} : { probe }),
  });
}

function check(cwd: string, probe?: InstructionFloorProbe) {
  return createInstructionWriteFloor({
    cwd,
    home: tmpdir(),
    extras: [],
    discovery: () => ({ root: { root: cwd, cwd, via: 'cwd', key: 'root' }, paths: [] }),
    ...(probe === undefined ? {} : { probe }),
  });
}

describe('write approval uses each independently checked path', () => {
  it('uses the unredacted request and the prepared target before probing', () => {
    const probe = vi.fn<InstructionFloorProbe>(() => ({ kind: 'absent' }));
    expect(floor(probe).namesWrite(write('aGeNts.md'), undefined, undefined)).toBe(true);
    expect(
      floor(probe).namesWrite(
        write('library/team.md'),
        {
          callId: 'same-call',
          preview: { kind: 'operation', target: absolute('notes/team.md'), fields: [] },
        },
        undefined,
      ),
    ).toBe(true);
    expect(probe).not.toHaveBeenCalled();
  });

  it.each([
    { kind: 'checked', real: absolute('AGENTS.md') },
    { kind: 'checked', real: absolute('abbreviated.md'), identity: 'instructions' },
    { kind: 'failed' },
  ] as const)('asks when live path evidence is %o', (view) => {
    const probe = vi.fn<InstructionFloorProbe>(() => view);
    expect(floor(probe).namesWrite(write('notes.md'), undefined, undefined)).toBe(true);
    expect(probe).toHaveBeenCalledWith(absolute('notes.md'), true);
  });

  it('keeps regular and new files in a real temporary directory on the ordinary write path', () => {
    const temporary = mkdtempSync(join(tmpdir(), 'relavium-floor-'));
    try {
      const cwd = realpathSync.native(temporary);
      mkdirSync(join(cwd, 'docs'));
      writeFileSync(join(cwd, 'docs', 'ordinary.md'), 'Use a test fixture.\n');
      expect(check(cwd).namesWrite(write('docs/ordinary.md'), undefined, undefined)).toBe(false);
      expect(check(cwd).namesWrite(write('docs/new.md'), undefined, undefined)).toBe(false);
    } finally {
      rmSync(temporary, { recursive: true, force: true });
    }
  });

  it('a new file in folders that do not exist yet is an ordinary write, not a name the floor cannot read', () => {
    const temporary = mkdtempSync(join(tmpdir(), 'relavium-floor-missing-'));
    try {
      const cwd = realpathSync.native(temporary);
      mkdirSync(join(cwd, 'docs'));
      const policy = check(cwd);
      expect(policy.namesWrite(write('docs/new/deeper/out.md'), undefined, undefined)).toBe(false);
      expect(policy.namesWrite(write('fresh/out.md'), undefined, undefined)).toBe(false);
    } finally {
      rmSync(temporary, { recursive: true, force: true });
    }
  });

  it('a new file in a missing folder under a link is judged by where the link leads', () => {
    const temporary = mkdtempSync(join(tmpdir(), 'relavium-floor-missing-link-'));
    try {
      const cwd = realpathSync.native(temporary);
      mkdirSync(join(cwd, 'skills', 'review'), { recursive: true });
      symlinkSync(join(cwd, 'skills'), join(cwd, 'alias'), 'junction');
      const policy = createInstructionWriteFloor({
        cwd,
        home: tmpdir(),
        extras: [],
        discovery: () => ({
          root: { root: cwd, cwd, via: 'cwd', key: 'root' },
          paths: [],
          skillFolders: [join(cwd, 'skills')],
        }),
      });
      expect(policy.namesWrite(write('alias/new/step.md'), undefined, undefined)).toBe(true);
      expect(policy.namesWrite(write('plain/new/step.md'), undefined, undefined)).toBe(false);
    } finally {
      rmSync(temporary, { recursive: true, force: true });
    }
  });

  it.skipIf(process.platform === 'win32')(
    'a new file under a link that leads nowhere is still named: the floor cannot read where it would land',
    () => {
      const temporary = mkdtempSync(join(tmpdir(), 'relavium-floor-dangling-'));
      try {
        const cwd = realpathSync.native(temporary);
        symlinkSync(join(cwd, 'nowhere'), join(cwd, 'dangling'));
        expect(check(cwd).namesWrite(write('dangling/new/step.md'), undefined, undefined)).toBe(
          true,
        );
      } finally {
        rmSync(temporary, { recursive: true, force: true });
      }
    },
  );

  it('peels named command arguments, excludes unrelated paths and has a hard probe budget', () => {
    const probe = vi.fn<InstructionFloorProbe>(() => ({ kind: 'absent' }));
    const policy = floor(probe);
    expect(policy.namesCommand(['tool', '-oAGENTS.md'], root, undefined)).toBe(true);
    expect(policy.namesCommand(['tool', '--input=@notes/team.md'], root, undefined)).toBe(true);
    expect(
      policy.namesCommand(['tool', join(tmpdir(), 'elsewhere', 'notes.md')], root, undefined),
    ).toBe(false);
    expect(probe).not.toHaveBeenCalled();
    const paths = Array.from({ length: 17 }, (_, n) => `ordinary-${String(n)}.txt`);
    expect(policy.namesCommand(['tool', ...paths], root, undefined)).toBe(true);
    expect(probe).toHaveBeenCalledTimes(16);
  });

  it('checks parent components after following a directory link in a literal argument', () => {
    const temporary = mkdtempSync(join(tmpdir(), 'relavium-floor-route-'));
    try {
      const cwd = realpathSync.native(temporary);
      mkdirSync(join(cwd, 'docs', 'child'), { recursive: true });
      symlinkSync(join(cwd, 'docs', 'child'), join(cwd, 'nested'), 'junction');
      writeFileSync(join(cwd, 'docs', 'AGENTS.md'), 'Read the test notes.\n');
      symlinkSync(join(cwd, 'docs', 'AGENTS.md'), join(cwd, 'docs', 'guide.md'), 'file');
      writeFileSync(join(cwd, 'docs', 'ordinary.md'), 'Ordinary fixture.\n');
      const policy = check(cwd);
      expect(policy.namesCommand(['tool', 'nested/../guide.md'], cwd, undefined)).toBe(true);
      expect(policy.namesCommand(['tool', 'nested/../ordinary.md'], cwd, undefined)).toBe(false);
    } finally {
      rmSync(temporary, { recursive: true, force: true });
    }
  });
});

describe('instruction writes stay a single decision over existing grants', () => {
  it.each(['ask', 'accept-edits', 'auto', 'plan'] as const)(
    '%s handles repository instruction writes',
    async (mode) => {
      const prompt = vi.fn<ApprovalPrompt>(() =>
        Promise.resolve({ outcome: 'approve', scope: 'always' }),
      );
      const cache = new ApprovalCache();
      cache.rememberAlways('write_file');
      const policy = buildTurnPolicy(mode, {
        prompt,
        cache,
        governed: governedToolIds(BUILTIN_TOOLS),
        autoAccepted: () => true,
        commandPaths: undefined,
        reviewer: undefined,
        commandProject: TEST_COMMAND_PROJECT,
        decisionLog: undefined,
        instructionFloor: floor(),
      });
      const result = await policy.confirm?.(write('AGENTS.md'));
      if (mode === 'plan') {
        expect(result).toMatchObject({ outcome: 'reject', denialClass: 'mode' });
        expect(prompt).not.toHaveBeenCalled();
      } else {
        expect(result).toEqual({ outcome: 'approve' });
        expect(prompt).toHaveBeenCalledTimes(1);
        expect(prompt.mock.calls[0]?.[1]).toBe(false);
        expect(prompt.mock.calls[0]?.[5]?.why).toBe('instruction_file');
      }
    },
  );
});
