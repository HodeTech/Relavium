import { mkdtemp, mkdir, realpath, rm, writeFile, readFile, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createNodeFsCapability } from '../fs.js';
import { createNodeProcessCapability } from '../process.js';
import { wrapRows } from '../../../popups/frame-model.js';
import { scrubPopupText } from '../../../popups/popup-text.js';
import * as transfers from './offline-packages.js';
import { offlineCommand } from './offline-command.js';
import { offlineProfile } from './offline-profile.js';
import {
  cleanupUncertain,
  OfflineUncertain,
  outputFrames,
  runOfflineEngine,
} from './offline-engine.js';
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
  const build = (observation?: object) =>
    offlineProfile({
      observation,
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
      preparePackages: true,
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
    vi.restoreAllMocks();
    await rm(base, { recursive: true, force: true });
  });
  it('separates review, enrollment and actual launch with no user environment', async () => {
    expect(service.state()).toBe('off');
    const review = await service.review(false, signal);
    expect(review.lines).toContain('main.ts');
    expect(review.lines.join(' ')).toContain('even in Standard');
    expect(review.lines.map(scrubPopupText)).toEqual(review.lines);
    expect(review.lines).not.toContain('.env');
    expect(review.lines).toContain('1 file - 24 bytes');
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
  it('cannot save an enrollment that lost its owner while confirming the image', async () => {
    const review = await service.review(false, signal);
    const confirming = review.confirm(signal, admit);
    service.close();
    await expect(confirming).rejects.toThrow();
    expect(build().state()).toBe('off');
  });
  it('compares a workflow cwd to the real project root and rejects subfolders and escapes', async () => {
    await grant();
    execute.mockResolvedValue(success);
    for (const cwd of ['./', workspace]) await settings().spawn('pnpm', ['test'], {}, { cwd });
    await mkdir(join(workspace, 'sub'));
    for (const cwd of ['sub', '../', 'missing'])
      await expect(settings().spawn('pnpm', ['test'], {}, { cwd })).rejects.toThrow();
    expect(execute).toHaveBeenCalledTimes(2);
  });
  it('keeps a pending withdrawal with its original owner', async () => {
    await grant();
    const review = await service.review(true, signal);
    service.close();
    await expect(review.confirm(signal, admit)).rejects.toThrow();
    expect(build().state()).toBe('selected');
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
  it.each([0, 7])(
    'reports exit %i through the workflow process only after confirmed removal',
    async (exit) => {
      await grant();
      const onOfflineExit = vi.fn();
      execute
        .mockResolvedValueOnce({ ...success, exit })
        .mockRejectedValueOnce(new OfflineUncertain('unconfirmed', exit));
      const host = settings();
      const run = () => host.spawnIsolated?.('pnpm', ['test'], {}, { onOfflineExit });
      await expect(run()).resolves.toMatchObject({ exitCode: exit });
      expect(onOfflineExit).toHaveBeenCalledWith(exit);
      await expect(run()).rejects.toMatchObject({ code: 'unverified' });
      expect(onOfflineExit).toHaveBeenCalledOnce();
    },
  );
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
  it('preserves spaces across the narrowest report and shows undo coverage', async () => {
    await grant();
    const changes = ['y', ' y'].map((suffix, index) => ({
      name: 'dist/file' + String(index) + '.txt',
      text: 'x'.repeat(57) + suffix,
    }));
    execute.mockResolvedValueOnce({ ...success, changes });
    await settings().spawn('pnpm', ['run', 'build'], {}, {});
    const [left, right] = ['1', '2'].map((key) =>
      service
        .change(key)
        .lines.filter((line) => line.startsWith('+ '))
        .flatMap((line) => wrapRows(scrubPopupText(line), 58)),
    );
    expect(left).not.toEqual(right);
    expect(right?.join(' ')).toContain(' y');
    await expect(service.change('1').confirm(signal, admit)).resolves.toContain('Undo');
  });
  it('can publish siblings without accepting other source changes', async () => {
    await writeFile(join(workspace, 'next.ts'), 'original');
    await grant();
    for (const script of ['build', 'format']) {
      const names =
        script === 'build' ? ['dist/first.js', 'dist/second.js'] : ['main.ts', 'next.ts'];
      const content = 'const text = items[0] + "Ａ";';
      execute.mockResolvedValueOnce({
        ...success,
        changes: names.map((name) => ({ name, text: content })),
      });
      await settings().spawn('pnpm', ['run', script], {}, {});
      expect(service.pending()).toHaveLength(2);
      for (const item of service.pending()) {
        const review = service.change(item.key);
        const line = review.lines.find((x) => x.startsWith('+ '));
        expect(review.lines.map(scrubPopupText)).toEqual(review.lines);
        expect(JSON.parse(line?.slice(2) ?? '')).toEqual(content);
        await expect(review.confirm(signal, admit)).resolves.toContain('Applied one');
      }
      for (const name of names)
        expect(await readFile(join(workspace, name), 'utf8')).toEqual(content);
    }
  });
  it('invalidates a publication on input additions and discards the remainder', async () => {
    await grant();
    execute.mockResolvedValueOnce({
      ...success,
      changes: [
        { name: 'dist/one.js', text: 'one' },
        { name: 'dist/two.js', text: 'two' },
      ],
    });
    await settings().spawn('pnpm', ['run', 'build'], {}, {});
    await writeFile(join(workspace, 'late.ts'), 'late');
    await expect(service.change('1').confirm(signal, admit)).rejects.toThrow();
    await service.discard().confirm(signal, admit);
    expect(service.pending()).toHaveLength(0);
    await expect(readFile(join(workspace, 'dist/one.js'))).rejects.toThrow();
  });
  it('does not use the model search ceiling for the host inventory', async () => {
    for (let i = 0; i < 201; i++) await writeFile(join(workspace, String(i) + '.ts'), 'test');
    const review = await service.review(false, signal);
    expect(review.lines).toContain('200.ts');
    expect(review.lines).toContain('main.ts');
    expect(review.lines.join(' ')).toContain('even in Standard');
  });
  it('blocks local release when the profile becomes mandatory', async () => {
    const prepared = await settings().prepareCommand?.('pnpm', ['test'], {}, {});
    const localReview = prepared?.facts.isolation?.binding;
    expect(localReview).toBeTruthy();
    await grant();
    if (!prepared || !localReview) throw new Error('expected command');
    await expect(prepared.dispatch(signal, { kind: 'release', localReview })).rejects.toThrow();
    expect(execute).not.toHaveBeenCalled();
  });
  it('retains a verified exit on uncertain retirement', async () => {
    await grant();
    execute.mockRejectedValueOnce(new OfflineUncertain('unconfirmed', 7));
    await expect(settings().spawn('pnpm', ['test'], {}, {})).rejects.toMatchObject({
      managed: true,
      offline: 'unconfirmed',
      managedProgress: { exitCode: 7, cleanup: 'unconfirmed' },
    });
  });
  it('retains an unresolved offline job across a model or tool refresh', async () => {
    await grant();
    const observation = {};
    const first = build(observation);
    const replacement = build(observation);
    execute.mockRejectedValueOnce(new OfflineUncertain('retired'));
    await expect(first.run(['pnpm', 'test'], first.binding(), 5000)).rejects.toThrow();
    first.close();
    expect(replacement.state()).toBe('uncertain');
    expect(() => replacement.binding()).toThrow();
    expect(service.state()).toBe('selected');
    replacement.close();
  });
  it('reports a failed private install separately from uncertain cleanup', async () => {
    await grant();
    const failure = cleanupUncertain(true, {
      exit: 125,
      installFailed: true,
      changes: [],
      omitted: false,
    });
    expect(failure.exit).toBeUndefined();
    execute.mockRejectedValueOnce(failure);
    await expect(settings().spawn('pnpm', ['test'], {}, {})).rejects.toMatchObject({
      offline: 'install-failed',
      managedProgress: undefined,
    });
    expect(service.activity()[0]?.details.join(' ')).toContain('Command not started');
    expect(service.state()).toBe('uncertain');
  });
  it('stops additional requests after a new eligible input appears in an empty directory', async () => {
    await mkdir(join(workspace, 'new'));
    await grant();
    vi.spyOn(transfers, 'packagePolicy').mockReturnValue('absent');
    vi.spyOn(transfers, 'packagePlan').mockReturnValue([
      { id: 'one@1.0.0', integrity: 'mock', path: '/one' },
    ]);
    const sent = vi.fn();
    vi.spyOn(transfers, 'fetchPackages').mockImplementation(
      async (_plan, _stop, check, contact) => {
        check();
        contact();
        sent();
        await writeFile(join(workspace, 'new', 'index.ts'), 'new');
        check();
        contact();
        sent();
        return [];
      },
    );
    const review = await service.packages?.('pnpm test', signal);
    expect(await review?.confirm(signal, admit)).toContain('Download incomplete');
    expect(sent).toHaveBeenCalledTimes(1);
    expect(service.prepared()).toBeUndefined();
    vi.mocked(transfers.fetchPackages).mockRejectedValueOnce(new Error('no route'));
    await rm(join(workspace, 'new', 'index.ts'));
    const retry = await service.packages?.('pnpm test', signal);
    expect(await retry?.confirm(signal, admit)).toContain('Check network');
  });
  it.each(['cancel', 'close'])(
    'shows partial contact during %s and never retains a late batch',
    async (action) => {
      await grant();
      vi.spyOn(transfers, 'packagePolicy').mockReturnValue('absent');
      vi.spyOn(transfers, 'packagePlan').mockReturnValue([
        { id: 'one@1.0.0', integrity: 'mock', path: '/one' },
      ]);
      let resume!: () => void;
      const pause = new Promise<void>((resolve) => {
        resume = resolve;
      });
      let started!: () => void;
      const arrived = new Promise<void>((resolve) => {
        started = resolve;
      });
      vi.spyOn(transfers, 'fetchPackages').mockImplementation(
        async (_plan, _stop, check, contact) => {
          check();
          contact();
          started();
          await pause;
          check();
          return [];
        },
      );
      const cancel = new AbortController();
      const review = await service.packages?.('pnpm test', signal);
      const pending = review?.confirm(cancel.signal, admit);
      await arrived;
      if (action === 'cancel') cancel.abort();
      else service.close();
      expect(service.activity()[0]?.title).toContain('Cancelling');
      expect(service.activity()[0]?.details[0]).toContain('registry.npmjs.org - 1');
      await expect(service.packages?.('pnpm test', signal)).rejects.toThrow('still settling');
      resume();
      expect(await pending).toContain('may have received');
      expect(service.prepared()).toBeUndefined();
    },
  );
  it('expires review and prepared bytes independently and records a discard', async () => {
    await grant();
    vi.spyOn(transfers, 'packagePolicy').mockReturnValue('absent');
    vi.spyOn(transfers, 'packagePlan').mockReturnValue([
      { id: 'one@1.0.0', integrity: 'mock', path: '/one' },
    ]);
    const fetch = vi
      .spyOn(transfers, 'fetchPackages')
      .mockResolvedValue([{ path: '/one', base64: 'aGk=' }]);
    const clock = vi.spyOn(performance, 'now').mockReturnValue(5);
    const stale = await service.packages?.('pnpm test', signal);
    clock.mockReturnValue(300006);
    await stale?.confirm(signal, admit);
    expect(fetch).not.toHaveBeenCalled();
    const ready = await service.packages?.('pnpm test', signal);
    await ready?.confirm(signal, admit);
    expect(service.activity()[0]?.details).toContain('1 verified archive. No command started.');
    service.dropPackages();
    expect(service.activity()[0]?.title).toContain('discarded');
    const again = await service.packages?.('pnpm test', signal);
    await again?.confirm(signal, admit);
    const cmd = await settings().prepareCommand?.('pnpm', ['test'], {}, {});
    clock.mockReturnValue(600007);
    await expect(cmd?.dispatch(signal, { kind: 'require' })).rejects.toThrow();
    expect(execute).not.toHaveBeenCalled();
    expect(service.activity().some((e) => e.title.includes('consumed'))).toBe(true);
  });
  it('burns one batch before the first launch await and refuses drift', async () => {
    await grant();
    vi.spyOn(transfers, 'packagePolicy').mockReturnValue('absent');
    vi.spyOn(transfers, 'packagePlan').mockReturnValue([
      { id: 'one@1.0.0', integrity: 'mock', path: '/one' },
    ]);
    const fetch = vi
      .spyOn(transfers, 'fetchPackages')
      .mockResolvedValue([{ path: '/one', base64: 'aGk=' }]);
    if (!service.packages) throw new Error('package setup missing');
    const review = await service.packages('pnpm test', signal);
    expect(review.lines.map(scrubPopupText)).toEqual(review.lines);
    expect(fetch).not.toHaveBeenCalled();
    await review.confirm(signal, admit);
    await expect(review.confirm(signal, admit)).rejects.toThrow();
    expect(fetch).toHaveBeenCalledOnce();
    const a = await settings().prepareCommand?.('pnpm', ['test'], {}, {});
    const b = await settings().prepareCommand?.('pnpm', ['test'], {}, {});
    const running = a?.dispatch(signal, { kind: 'require' });
    await expect(b?.dispatch(signal, { kind: 'require' })).rejects.toThrow();
    await running;
    expect(execute).toHaveBeenCalledOnce();
    expect(execute.mock.calls[0]?.[0].packages).toHaveLength(1);
    expect(service.prepared()).toBeUndefined();
    expect(JSON.stringify(service.activity())).not.toContain('aGk=');
    await (await service.packages('pnpm test', signal)).confirm(signal, admit);
    await writeFile(join(workspace, 'main.ts'), 'changed');
    await expect(settings().spawn('pnpm', ['test'], {}, {})).rejects.toThrow();
    expect(execute).toHaveBeenCalledOnce();
    expect(service.prepared()).toBeUndefined();
  });
  it('preserves newer content between review and publication', async () => {
    await grant();
    execute.mockResolvedValueOnce({
      ...success,
      changes: [{ name: 'main.ts', text: 'formatted' }],
    });
    await settings().spawn('pnpm', ['run', 'format'], {}, {});
    expect(service.activity()[0]?.details).toContain(
      '1 file offered for review. No automatic writes.',
    );
    expect(service.activity()[0]?.details).not.toContain('');
    expect(service.discard().lines).toContain('Discard 1 pending file?');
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
