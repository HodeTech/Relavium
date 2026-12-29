import { fork, type ForkOptions } from 'node:child_process';
import { fstatSync, lstatSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { nativePath } from '../native-path.js';
import { DIAGNOSTIC_CHILD, TITLE_CHILD, sessionDescriptorHint, titleEntry } from './title-entry.js';

function unavailable() {
  return new Error('Unsupported internal writer');
}

/** A duplicate of the same open file description keeps the launcher's flock
 * through a blocked native write, even after parent death. IPC stays on fd 3. */
function writerStdio(uid: number): NonNullable<ForkOptions['stdio']> {
  const folder = nativePath();
  const hint = sessionDescriptorHint();
  if (!folder && hint === undefined) return ['ignore', 'ignore', 'ignore', 'ipc'];
  if (!folder || !hint || !/^[1-9]\d{0,9}$/u.test(hint)) throw unavailable();
  const fd = Number(hint);
  if (fd < 3 || fd > 2_147_483_647) throw unavailable();
  try {
    const path = lstatSync(join(folder, '../..', 'sessions'), { bigint: true });
    const file = fstatSync(fd, { bigint: true });
    if (
      path.isFile() &&
      file.isFile() &&
      file.dev === path.dev &&
      file.ino === path.ino &&
      file.uid === BigInt(uid) &&
      file.nlink === 1n &&
      file.size === 0n &&
      (file.mode & 0o022n) === 0n
    )
      return ['ignore', 'ignore', 'ignore', 'ipc', fd];
  } catch {
    // A missing or replaced lease must disable this writer.
  }
  throw unavailable();
}

/** Both private protocols require POSIX ownership. Keep external commands,
 * source hosts and unqualified platforms outside the inheritance path. */
export function forkWriter(kind: typeof TITLE_CHILD | typeof DIAGNOSTIC_CHILD, channel: string) {
  const entry = titleEntry();
  if (!entry || !process.getuid || (kind !== TITLE_CHILD && kind !== DIAGNOSTIC_CHILD))
    throw unavailable();
  const parent = String(process.pid);
  return fork(entry, [kind], {
    execPath: process.execPath,
    execArgv: [],
    cwd: dirname(entry),
    stdio: writerStdio(process.getuid()),
    serialization: 'json',
    env:
      kind === TITLE_CHILD
        ? { RELAVIUM_TITLE_CHANNEL: channel, RELAVIUM_TITLE_PARENT: parent }
        : { RELAVIUM_DIAGNOSTIC_CHANNEL: channel, RELAVIUM_DIAGNOSTIC_PARENT: parent },
  });
}
