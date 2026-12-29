import { fork } from 'node:child_process';
import {
  closeSync,
  linkSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  realpathSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import * as location from '../native-path.js';
import * as boot from './title-entry.js';
import { forkWriter } from './writer-fork.js';

vi.mock('node:child_process', () => ({ fork: vi.fn() }));

let home: string;
beforeEach(() => {
  home = realpathSync(mkdtempSync(join(tmpdir(), 'relavium-session-')));
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.clearAllMocks();
  rmSync(home, { recursive: true, force: true });
});

function fixture(windows: boolean, version = '0.2.0') {
  const root = join(home, windows ? 'Relavium' : '.local/share/relavium-native');
  const folder = join(root, 'versions', version);
  const executable = join(folder, 'runtime', windows ? 'Relavium.exe' : 'Relavium');
  const entry = join(folder, 'node_modules/relavium/dist/index.js');
  for (const file of [entry, executable]) {
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, '');
  }
  return { folder, entry, executable, sessions: join(root, 'sessions') };
}

it.each([false, true])('binds both files to one installed version (Windows %s)', (windows) => {
  const { folder, executable, entry } = fixture(windows);
  const check = (main: string, node: string) => location.nativePath(main, node, windows, home);
  expect(check(entry, executable)).toBe(folder);
  const future = fixture(windows, '1.0.0');
  expect(check(future.entry, future.executable)).toBe(future.folder);
  expect(check(entry, process.execPath)).toBeUndefined();
  expect(check(fixture(windows, '0.2.1').entry, executable)).toBeUndefined();
  expect(location.nativePath(entry, executable, windows, dirname(home))).toBeUndefined();
  const bad = fixture(windows, '0.02.0');
  expect(check(bad.entry, bad.executable)).toBeUndefined();
  rmSync(entry);
  expect(check(entry, executable)).toBeUndefined();
});

it.skipIf(process.platform === 'win32')(
  'ignores an npm descriptor and rejects an invalid native handoff',
  () => {
    const { folder, entry, sessions } = fixture(false);
    vi.spyOn(boot, 'titleEntry').mockReturnValue(entry);
    const hint = vi.spyOn(boot, 'sessionDescriptorHint');
    const native = vi.spyOn(location, 'nativePath').mockReturnValue(undefined);
    const start = () => forkWriter(boot.TITLE_CHILD, 'test');
    start();
    expect(fork).toHaveBeenCalledWith(
      entry,
      [boot.TITLE_CHILD],
      expect.objectContaining({ stdio: ['ignore', 'ignore', 'ignore', 'ipc'] }),
    );
    vi.mocked(fork).mockClear();
    native.mockReturnValue(folder);
    const fd = openSync(sessions, 'wx', 0o600);
    try {
      for (const value of [undefined, '0', '2', '3.0', '4294967296', String(fd) + 'x']) {
        hint.mockReturnValue(value);
        expect(start).toThrow('Unsupported internal writer');
      }
      hint.mockReturnValue(String(fd));
      const other = join(home, 'other');
      linkSync(sessions, other);
      expect(start).toThrow('Unsupported internal writer');
      rmSync(other);
      renameSync(sessions, other);
      writeFileSync(sessions, '', { mode: 0o600 });
      expect(start).toThrow('Unsupported internal writer');
      expect(fork).not.toHaveBeenCalled();
    } finally {
      closeSync(fd);
    }
  },
);
