import { lstat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join, parse, sep } from 'node:path';
import type { CliInvocation } from '../process/invocation.js';
import { titleEntry, qualifiedDiagnosticProfile } from '../process/title-entry.js';
import { duringCommand } from './source.js';

// Some hosts preserve trailing separators in HOME. A separator
// cannot change the directory, but internal components and links
// still require the writer's exact-path and native identity checks.
function operatorHome() {
  const home = homedir();
  const root = parse(home).root;
  let end = home.length;
  while (end > root.length && home[end - 1] === sep) end--;
  return home.slice(0, end);
}

export function diagnosticsAccess(invocation: CliInvocation | undefined) {
  const slot = invocation?.diagnostics;
  if (!invocation || !slot) return;
  return async () => {
    if (
      !qualifiedDiagnosticProfile(process.platform, process.arch) ||
      !process.getuid ||
      !titleEntry() ||
      invocation.registry.termination
    )
      return;
    const runtime = await import('./runtime.js');
    if (invocation.registry.termination) return;
    const home = operatorHome();
    if (!slot.current) {
      slot.current = runtime.diagnosticController(invocation.registry, home);
      slot.changed?.forEach((listener) => listener());
    }
    const current = slot.current;
    return { controller: current, home, format: runtime.reportText };
  };
}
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
  if (
    !slot ||
    !qualifiedDiagnosticProfile(process.platform, process.arch) ||
    !titleEntry() ||
    !process.getuid
  )
    return execute();
  try {
    const home = operatorHome();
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
