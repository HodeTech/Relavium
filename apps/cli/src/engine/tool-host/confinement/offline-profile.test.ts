import { mkdtemp, mkdir, realpath, rm, writeFile, readFile, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createNodeFsCapability } from '../fs.js';
import { createNodeProcessCapability } from '../process.js';
import { offlineCommand } from './offline-command.js';
import { offlineProfile } from './offline-profile.js';
import { OfflineUncertain, outputFrames, runOfflineEngine } from './offline-engine.js';
import { previewIsolation } from './isolation.js';
import { allowedInput } from './offline-project.js';

vi.mock('./offline-engine.js', async (original) => ({
  ...(await original<typeof import('./offline-engine.js')>()),
  localEngine: () => ({ socketPath: '/run/docker.sock', identity: 'owned' }),
  toolsImage: () => Promise.resolve('sha256:' + 'a'.repeat(64)),
  runOfflineEngine: vi.fn(),
}));

const execute = vi.mocked(runOfflineEngine);
const success = { exit: 0, changes: [], omitted: false, setupMs: 10, workMs: 100, cleanupMs: 20 };
const signal = new AbortController().signal;
function admit() {
  signal.throwIfAborted();
}

describe('offline profile grammar', () => {
  it.each([
    'pnpm test',
    'tsc --noEmit',
    'vitest run',
    'pnpm run build',
    'pnpm run lint',
    'pnpm turbo run test build',
    'turbo run typecheck',
  ])('keeps %s intact', (line) => {
    expect(offlineCommand(line.split(' '))).toBe(true);
    expect(
      previewIsolation(line, 'isolated', { kind: 'off', offlineTools: 'selected' }).join(' '),
    ).toContain('private loopback');
  });
  it.each([
    'pnpm install',
    'pnpm run deploy',
    'turbo run test --filter=x',
    'vitest',
    'node -e',
    'pnpm run build extra',
  ])('does not promote %s', (line) => expect(offlineCommand(line.split(' '))).toBe(false));
  it.each([
    '.git/x.ts',
    '../a.js',
    'assets/.env',
    'node_modules/tool.ts',
    'secret.pem',
    'src/instructions.ts',
    'build/index.js',
  ])('omits sensitive or excluded file %s', (path) =>
    expect(allowedInput(path, '/work', ['src/instructions.ts'])).toBe(false),
  );
  it('requires bounded complete frames and a structured result', () => {
    const content = Buffer.from(JSON.stringify({ exit: 1, changes: [], omitted: false }));
    const frame = Buffer.alloc(8);
    frame[0] = 1;
    frame.writeUInt32BE(content.length, 4);
    expect(outputFrames(Buffer.concat([frame, content])).exit).toBe(1);
    expect(() => outputFrames(Buffer.concat([frame, content.subarray(1)]))).toThrow();
    frame[0] = 2;
    expect(() => outputFrames(Buffer.concat([frame, content]))).toThrow();
  });
});

describe.skipIf(process.platform === 'win32')('offline project authority', () => {
  let base: string, home: string, workspace: string;
  const build = () =>
    offlineProfile({
      workspace,
      home,
      fs: () =>
        createNodeFsCapability({
          workspaceDir: workspace,
          operatorHomeDir: home,
          tier: 'sandboxed',
          readOnly: false,
        }),
      interactive: true,
    });
  let service: ReturnType<typeof build>;
  const settings = () =>
    createNodeProcessCapability({
      workspaceDir: workspace,
      offline: service,
      commandIsolation: 'protected',
    });
  async function grant() {
    const review = await service.review(false, signal);
    await review.confirm(signal, admit);
  }
  beforeEach(async () => {
    base = await realpath(await mkdtemp(join(tmpdir(), 'relavium-profile-')));
    home = join(base, 'home');
    workspace = join(base, 'project');
    await mkdir(home, { mode: 0o700 });
    await mkdir(workspace, { mode: 0o700 });
    await writeFile(join(workspace, 'main.ts'), 'export const answer=42;\n');
    await writeFile(join(workspace, '.env'), 'private');
    service = build();
    execute.mockReset().mockResolvedValue(success);
  });
  afterEach(async () => {
    service.close();
    await rm(base, { recursive: true, force: true });
  });
  it('separates review, enrollment and actual launch with no user environment', async () => {
    expect(service.state()).toBe('off');
    const review = await service.review(false, signal);
    expect(review.lines).toContain('main.ts');
    expect(review.lines).not.toContain('.env');
    expect(service.state()).toBe('off');
    await review.confirm(signal, admit);
    expect(service.state()).toBe('selected');
    const processHost = settings();
    await expect(processHost.spawn('pnpm', ['test'], { FOO: 'bar' }, {})).rejects.toThrow();
    await expect(processHost.spawn('pnpm', ['test'], {}, { cwd: 'sub' })).rejects.toThrow();
    expect(execute).not.toHaveBeenCalled();
    const prepared = await processHost.prepareCommand?.('pnpm', ['test'], {}, {});
    await expect(prepared?.dispatch(undefined, { kind: 'release' })).rejects.toThrow();
    await prepared?.dispatch(undefined, { kind: 'require' });
    expect(execute).toHaveBeenCalledOnce();
    expect(execute.mock.calls[0]?.[0].files.map((item) => item.name)).toEqual(['main.ts']);
    expect(prepared?.execution).toMatchObject({ route: 'isolated', exitCode: 0 });
  });
  it('keeps the enrolled route mandatory across withdrawal and stale approval', async () => {
    await grant();
    const current = await settings().prepareCommand?.('pnpm', ['test'], {}, {});
    const other = build();
    await (await other.review(true, signal)).confirm(signal, admit);
    expect(service.state()).toBe('withdrawn');
    await expect(current?.dispatch(undefined, { kind: 'require' })).rejects.toThrow();
    expect(
      (await settings().prepareCommand?.('pnpm', ['test'], {}, {}))?.facts.isolation?.route,
    ).toBe('blocked');
    expect(execute).not.toHaveBeenCalled();
  });
  it('refuses added source names or aliases even after review', async () => {
    await grant();
    await writeFile(join(workspace, 'new.ts'), 'new');
    await expect(settings().spawn('pnpm', ['test'], {}, {})).rejects.toThrow();
    await rm(join(workspace, 'new.ts'));
    await rm(join(workspace, 'main.ts'));
    await symlink(join(workspace, '.env'), join(workspace, 'main.ts'));
    await expect(settings().spawn('pnpm', ['test'], {}, {})).rejects.toThrow();
    expect(execute).not.toHaveBeenCalled();
  });
  it('keeps a failing exit separate from cleanup uncertainty and stops further starts', async () => {
    await grant();
    execute
      .mockResolvedValueOnce({ ...success, exit: 7 })
      .mockRejectedValueOnce(new OfflineUncertain());
    await expect(settings().spawn('pnpm', ['test'], {}, {})).resolves.toMatchObject({
      exitCode: 7,
    });
    await expect(settings().spawn('pnpm', ['test'], {}, {})).rejects.toMatchObject({
      code: 'unverified',
    });
    await expect(settings().spawn('pnpm', ['test'], {}, {})).rejects.toThrow();
    expect(execute).toHaveBeenCalledTimes(2);
  });
  it('preserves newer content between review and publication', async () => {
    await grant();
    execute.mockResolvedValueOnce({
      ...success,
      changes: [{ name: 'main.ts', text: 'formatted' }],
    });
    await settings().spawn('pnpm', ['run', 'format'], {}, {});
    const pending = service.change('1');
    await writeFile(join(workspace, 'main.ts'), 'newer');
    await expect(pending.confirm(signal, admit)).rejects.toThrow();
    expect(await readFile(join(workspace, 'main.ts'), 'utf8')).toBe('newer');
  });
  it('never sends an output proposal to the model or publishes it after withdrawal', async () => {
    await grant();
    execute.mockResolvedValueOnce({
      ...success,
      changes: [
        { name: 'dist/main.js', text: 'PRIVATE OUTPUT' },
        { name: '../unsafe.ts', text: 'omitted' },
      ],
    });
    const result = await settings().spawn('pnpm', ['run', 'build'], {}, {});
    expect(result.stdout).not.toContain('PRIVATE OUTPUT');
    expect(service.pending()).toHaveLength(1);
    const pending = service.change('1');
    await (await build().review(true, signal)).confirm(signal, admit);
    await expect(pending.confirm(signal, admit)).rejects.toThrow();
    await expect(readFile(join(workspace, 'dist/main.js'))).rejects.toThrow();
  });
});
