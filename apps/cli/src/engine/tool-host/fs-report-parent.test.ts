import { constants } from 'node:fs';
import {
  access,
  chmod,
  mkdir,
  mkdtemp,
  readFile,
  realpath,
  rm,
  stat,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import {
  BUILTIN_TOOLS,
  createInMemoryEffectJournal,
  createToolRegistry,
  type ToolApprovalDecision,
} from '@relavium/core';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { createNodeFsCapability, PROTECTED_PATH_REFUSAL } from './fs.js';

let base: string;
let project: string;
beforeEach(async () => {
  base = await realpath(await mkdtemp(join(tmpdir(), 'relavium-report-')));
  project = join(base, 'project');
  await mkdir(project);
  await mkdir(join(base, 'home'));
  await writeFile(join(project, '.gitignore'), '/ignored/\n');
});
afterEach(async () => rm(base, { recursive: true, force: true }));

function fixture() {
  const fs = createNodeFsCapability({
    operatorHomeDir: join(base, 'home'),
    tier: 'sandboxed',
    workspaceDir: project,
    readOnly: false,
  });
  const registry = createToolRegistry({ tools: BUILTIN_TOOLS, host: { fs } });
  const confirm = vi.fn(
    (): Promise<ToolApprovalDecision> => Promise.resolve({ outcome: 'approve' }),
  );
  let next = 0;
  function write(path: string, createDirs = false) {
    const id = String(++next);
    const effects = createInMemoryEffectJournal({
      kind: 'run',
      runId: id,
      nodeId: 'report',
      attempt: 1,
    });
    return registry.dispatch(
      { type: 'tool_call', id, name: 'write_file', args: { path, content: 'hello', createDirs } },
      {
        nodeId: 'report',
        grantedToolIds: new Set(['write_file']),
        config: {},
        toolPolicy: {},
        fsScope: 'sandboxed',
        gateApproved: false,
        effectSlot: 0,
        effectAttempt: { providerAttempt: 1, toolCallId: id },
        effects,
        approval: { confirm },
      },
    );
  }
  return { fs, confirm, write };
}

it('keeps ignored and visible report destinations identical through preparation, refusal and publication', async () => {
  const { fs, confirm, write } = fixture();
  for (const folder of ['ignored', 'visible']) {
    await mkdir(join(project, folder));
    const parent = join(project, folder, 'new');
    const report = folder + '/new/report.md';
    confirm.mockClear();
    await expect(write(report)).rejects.toMatchObject({
      runErrorCode: 'tool_failed',
      recoverable: true,
      retryable: false,
      message: 'The folder is missing. To create it with the file, set createDirs to true.',
    });
    expect(confirm).not.toHaveBeenCalled();
    await expect(stat(parent)).rejects.toMatchObject({ code: 'ENOENT' });
    confirm.mockResolvedValueOnce({ outcome: 'reject' });
    await expect(write(report, true)).rejects.toMatchObject({
      runErrorCode: 'tool_denied',
      recoverable: true,
    });
    expect(confirm).toHaveBeenCalledOnce();
    await expect(stat(parent)).rejects.toMatchObject({ code: 'ENOENT' });
    await write(report, true);
    await write(folder + '/report.md');
    expect(confirm).toHaveBeenCalledTimes(3);
    for (const file of [report, folder + '/report.md']) {
      expect(await readFile(join(project, file), 'utf8')).toBe('hello');
      expect((await fs.readFile(file, {})).content).toBe('hello');
    }
  }
  for (const glob of ['report.md', '**/report.md']) {
    const expected = glob === 'report.md' ? [] : ['visible/new/report.md', 'visible/report.md'];
    const found = await fs.findFiles?.('.', { glob });
    const searched = await fs.searchFiles?.('.', { pattern: 'hello', glob });
    expect(found?.files.map(({ path }) => path.replaceAll('\\', '/')).sort()).toEqual(expected);
    expect(searched?.matches.map(({ path }) => path.replaceAll('\\', '/')).sort()).toEqual(
      expected,
    );
    expect(found?.stats.incomplete).toBe(false);
    expect(searched?.stats.incomplete).toBe(false);
  }
});

it('does not suggest creating directories through a broken link or a file', async () => {
  const { write, confirm } = fixture();
  await symlink(
    join(project, 'absent'),
    join(project, 'alias'),
    process.platform === 'win32' ? 'junction' : 'dir',
  );
  await writeFile(join(project, 'regular'), 'untouched');
  for (const path of ['alias/report.md', 'alias/sub/report.md', 'regular/report.md']) {
    await expect(write(path)).rejects.toMatchObject({ recoverable: false });
  }
  expect(confirm).not.toHaveBeenCalled();
});

it('refuses a different folder plan after approval', async () => {
  const { write, confirm } = fixture();
  confirm.mockImplementationOnce(async () => {
    await mkdir(join(project, 'changed'));
    return { outcome: 'approve' };
  });
  await expect(write('changed/new/report.md', true)).rejects.toThrow();
  expect(confirm).toHaveBeenCalledOnce();
  await expect(stat(join(project, 'changed/new'))).rejects.toMatchObject({ code: 'ENOENT' });
});

it.each(['.npmrc', '.bashrc', '.env.local', '.docker/config.json', 'gh/hosts.yml'])(
  'refuses %s as a parent before lookup or creating an earlier directory',
  async (name) => {
    const { write, confirm } = fixture();
    const path = 'nested/' + name + '/report.md';
    const refusal = {
      runErrorCode: 'tool_denied',
      recoverable: true,
      message: PROTECTED_PATH_REFUSAL,
    };
    await expect(write(path)).rejects.toMatchObject(refusal);
    await expect(write(path, true)).rejects.toMatchObject(refusal);
    await expect(stat(join(project, 'nested'))).rejects.toMatchObject({ code: 'ENOENT' });
    const file = join(project, 'nested', name);
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, 'untouched');
    await expect(write(path)).rejects.toMatchObject(refusal);
    await rm(file);
    await symlink(project, file, process.platform === 'win32' ? 'junction' : 'dir');
    await expect(write(path, true)).rejects.toMatchObject(refusal);
    expect(confirm).not.toHaveBeenCalled();
  },
);

it('checks the resolved name of a proposed parent under an alias', async () => {
  const { write, confirm } = fixture();
  await mkdir(join(project, '.docker'));
  await symlink(
    join(project, '.docker'),
    join(project, 'alias'),
    process.platform === 'win32' ? 'junction' : 'dir',
  );
  for (const createDirs of [false, true]) {
    await expect(write('alias/config.json/report.md', createDirs)).rejects.toMatchObject({
      recoverable: false,
    });
  }
  expect(confirm).not.toHaveBeenCalled();
  await expect(stat(join(project, '.docker/config.json'))).rejects.toMatchObject({
    code: 'ENOENT',
  });
});

it.skipIf(process.platform === 'win32')(
  'never offers a correction under an unwritable ancestor',
  async (ctx) => {
    const { write, confirm } = fixture();
    const dir = join(project, 'read-only');
    await mkdir(dir, { mode: 0o555 });
    try {
      if (
        await access(dir, constants.W_OK).then(
          () => true,
          () => false,
        )
      )
        ctx.skip();
      for (const createDirs of [false, true]) {
        await expect(write('read-only/new/report.md', createDirs)).rejects.toMatchObject({
          recoverable: false,
          retryable: false,
          runErrorCode: 'tool_denied',
        });
      }
      expect(confirm).not.toHaveBeenCalled();
    } finally {
      await chmod(dir, 0o700);
    }
  },
);

it('does not suggest a correction through an existing alias beneath a protected parent', async () => {
  const { write, confirm } = fixture();
  const sub = join(project, '.env.local', 'sub');
  await mkdir(sub, { recursive: true });
  await symlink(sub, join(project, 'alias'), process.platform === 'win32' ? 'junction' : 'dir');
  for (const path of ['alias/new/report.md', 'alias/report.md']) {
    for (const createDirs of [false, true]) {
      await expect(write(path, createDirs)).rejects.toMatchObject({
        recoverable: false,
        runErrorCode: 'tool_denied',
      });
    }
  }
  expect(confirm).not.toHaveBeenCalled();
  await expect(stat(join(sub, 'new'))).rejects.toMatchObject({ code: 'ENOENT' });
  await expect(stat(join(sub, 'report.md'))).rejects.toMatchObject({ code: 'ENOENT' });
});

it.each(['new/' + 'r'.repeat(256), 'new/' + 'r'.repeat(256) + '/report.md'])(
  'refuses an impossible component before offering or creating parents for %s',
  async (path) => {
    const { write, confirm } = fixture();
    for (const createDirs of [false, true])
      await expect(write(path, createDirs)).rejects.toMatchObject({ recoverable: false });
    expect(confirm).not.toHaveBeenCalled();
    await expect(stat(join(project, 'new'))).rejects.toMatchObject({ code: 'ENOENT' });
  },
);

it.skipIf(process.platform === 'win32')(
  'checks the complete resolved target before suggesting creation',
  async () => {
    const { write, confirm } = fixture();
    const limit = process.platform === 'darwin' ? 1024 : 4096;
    const long = join(project, 'p'.repeat(150));
    await mkdir(long);
    await symlink(long, join(project, 'short'), 'dir');
    const parts = ['new'];
    while (Buffer.byteLength(join(long, ...parts)) + 201 < limit) parts.push('d'.repeat(100));
    const path = ['short', ...parts, 'f'.repeat(200)].join('/');
    expect(Buffer.byteLength(join(project, path))).toBeLessThan(limit);
    for (const createDirs of [false, true])
      await expect(write(path, createDirs)).rejects.toMatchObject({
        recoverable: false,
        retryable: false,
      });
    expect(confirm).not.toHaveBeenCalled();
    await expect(stat(join(long, 'new'))).rejects.toMatchObject({ code: 'ENOENT' });
  },
);

it.runIf(process.platform === 'win32')(
  'checks Windows targets before a surrogate name can pass preparation',
  async () => {
    const { write, confirm } = fixture();
    for (const path of ['new/report:part', 'new/aux.log', 'new/bad?/report', 'new/report.']) {
      for (const createDirs of [false, true])
        await expect(write(path, createDirs)).rejects.toMatchObject({ recoverable: false });
    }
    expect(confirm).not.toHaveBeenCalled();
    await expect(stat(join(project, 'new'))).rejects.toMatchObject({ code: 'ENOENT' });
  },
);
