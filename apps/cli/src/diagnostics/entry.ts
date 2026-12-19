import { lstat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import type { CliInvocation } from '../process/invocation.js';
import { titleEntry } from '../process/title-entry.js';
import { duringCommand } from './source.js';

async function inspect(home: string) {
  const info = await lstat(join(home, '.relavium', 'diagnose-control', 'consent.json'), {
    bigint: true,
  });
  if (
    !info.isFile() ||
    info.nlink !== 1n ||
    info.size <= 256n ||
    info.size > 16384n ||
    (info.mode & 0o777n) !== 0o600n
  )
    return;
  return [info.dev, info.ino, info.birthtimeNs].map((n) => n.toString(16)).join('.');
}

async function candidate(home: string) {
  let timeout: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      inspect(home),
      new Promise<undefined>((resolve) => {
        timeout = setTimeout(() => resolve(undefined), 250);
        timeout.unref();
      }),
    ]);
  } finally {
    clearTimeout(timeout);
  }
}

/** An untrusted presence hint can only suppress an attempt. The worker
 * must still admit the exact private object under the operator lock. */
export async function eligible<T>(
  invocation: CliInvocation,
  execute: () => Promise<T>,
): Promise<T> {
  const slot = invocation.diagnostics;
  if (!slot || !titleEntry() || !process.getuid) return execute();
  try {
    const home = homedir();
    const match = await candidate(home);
    if (match && !invocation.registry.termination) {
      const runtime = await import('./runtime.js');
      if (!invocation.registry.termination) {
        const participant = runtime.diagnosticController(invocation.registry, home);
        slot.current = participant;
        await participant.join(match);
      }
    }
  } catch {
    /* Off or unavailable. No retrospective queue. */
  }
  return duringCommand(slot, execute);
}
