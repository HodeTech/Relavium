import { createConnection } from 'node:net';

import type { EgressWorkOptions } from '@relavium/db';

const HOST = '127.0.0.1';
const TIMEOUT_MS = 550;

/** Fixed API shortcuts. A listening port is a hint until a compatible model list is observed. */
export const LOCAL_PROVIDER_DEFAULTS = [
  { id: 'ollama', name: 'Ollama', port: 11434 },
  { id: 'lm-studio', name: 'LM Studio', port: 1234 },
  { id: 'llama-cpp', name: 'llama.cpp', port: 9931 },
  { id: 'llama-cpp-legacy', name: 'llama.cpp (legacy port)', port: 8080 },
  { id: 'gpt4all', name: 'GPT4All', port: 4891 },
] as const;

export type LocalProviderHint = (typeof LOCAL_PROVIDER_DEFAULTS)[number] & {
  readonly base: string;
};

export function loopbackProviderBase(port: number): string {
  return `http://${HOST}:${port}/v1`;
}

type LocalPresenceCheck = (port: number, signal: AbortSignal) => Promise<boolean>;

const loopbackListening: LocalPresenceCheck = (port, signal) =>
  new Promise((resolve) => {
    if (signal.aborted) {
      resolve(false);
      return;
    }
    let socket: ReturnType<typeof createConnection>;
    try {
      socket = createConnection({ host: HOST, port });
    } catch {
      resolve(false);
      return;
    }
    let finished = false;
    const settle = (available: boolean): void => {
      if (finished) return;
      finished = true;
      signal.removeEventListener('abort', cancel);
      socket.destroy();
      resolve(available);
    };
    const cancel = () => settle(false);
    socket.once('connect', () => settle(true));
    socket.once('error', cancel);
    socket.once('close', cancel);
    signal.addEventListener('abort', cancel, { once: true });
    if (signal.aborted) cancel();
  });

/** An explicit wizard action checks only the fixed loopback sockets, without sending a request or key. */
export async function findLocalProviderHints(
  signal: AbortSignal,
  work?: EgressWorkOptions,
  check: LocalPresenceCheck = loopbackListening,
): Promise<readonly LocalProviderHint[]> {
  signal.throwIfAborted();
  const bounded = AbortSignal.any([signal, AbortSignal.timeout(TIMEOUT_MS)]);
  const pending = LOCAL_PROVIDER_DEFAULTS.map(async (candidate) => {
    const operation = () => check(candidate.port, bounded);
    const available = await (work?.retainWork === undefined
      ? operation()
      : work.retainWork(operation));
    return available && !bounded.aborted
      ? { ...candidate, base: loopbackProviderBase(candidate.port) }
      : undefined;
  });
  const candidates = await Promise.all(pending);
  signal.throwIfAborted();
  return candidates.filter((candidate) => candidate !== undefined);
}
