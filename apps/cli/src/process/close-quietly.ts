import { incident } from '../diagnostics/source.js';
import type { CliIo } from './io.js';

/** Owned resource labels only: native failures may contain paths, credentials or hostile text. */
type ResourceLabel =
  | 'chat host'
  | 'delegation'
  | 'session store'
  | 'history database'
  | 'effect journal'
  | 'persister'
  | 'MCP'
  | 'tool previews'
  | 'output store';

/** A secondary cleanup failure cannot replace the command result or prevent remaining teardown. */
export function warnTeardown(io: Pick<CliIo, 'writeErr'>, label: ResourceLabel): void {
  incident('cleanup_failed', { stage: 'cleanup' });
  try {
    io.writeErr(`warning: ${label} teardown failed\n`);
  } catch {
    // The diagnostic sink has failed too. Preserve the primary outcome; never retry on stdout.
  }
}

/**
 * Synchronous best-effort cleanup. Persisted resources close after their real owner joins;
 * ephemeral preview sealing instead ends view admission before that join.
 */
export function closeQuietly(
  io: Pick<CliIo, 'writeErr'>,
  label: ResourceLabel,
  close: () => void,
): void {
  try {
    close();
  } catch {
    warnTeardown(io, label);
  }
}

/** Both chat hosts must still emit their terminal and release stores if a child close fails. */
export async function closeDelegationsQuietly(
  io: Pick<CliIo, 'writeErr'>,
  retire: readonly (() => void)[],
  join: () => Promise<void> | undefined,
): Promise<void> {
  for (const release of retire) closeQuietly(io, 'delegation', release);
  try {
    await join();
  } catch {
    warnTeardown(io, 'delegation');
  }
}
