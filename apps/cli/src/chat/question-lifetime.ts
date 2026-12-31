import type { AskUserDelegate, AskUserRequest } from '@relavium/core';
import type { AbortSignalLike } from '@relavium/shared';

import type { QuestionOwner } from '../delegation/port.js';
import type { LiveEvidence } from './live-evidence.js';

// A delegate can be the display or one more hop up the worker tree.
// Keep the authority private to this call, including when two requests
// have identical content. A delayed timer cannot extend a child's wait.
const active = new WeakMap<AbortSignalLike, () => boolean>();

export function questionCurrent(signal?: AbortSignalLike): boolean {
  if (!signal) return true;
  return !signal.aborted && (active.get(signal)?.() ?? true);
}

export async function askBoundQuestion(
  request: AskUserRequest,
  ask: AskUserDelegate,
  signal: AbortSignalLike | undefined,
  evidence: LiveEvidence,
  matches: readonly AbortSignal[],
  owner: QuestionOwner | undefined,
) {
  const retired = () => {
    return new DOMException('Worker question changed. Check /activity.', 'AbortError');
  };
  if (!evidence.questionCurrent()) {
    if (!signal?.aborted) evidence.questionInterrupted();
    throw retired();
  }
  if (!matches.length) return ask(request, signal);
  const parent = new AbortController();
  const cancel = () => parent.abort();
  const lifetime = AbortSignal.any([parent.signal, ...matches]);
  const current = () =>
    !lifetime.aborted && owner?.current() === true && evidence.questionCurrent();
  active.set(lifetime, current);
  signal?.addEventListener('abort', cancel);
  if (signal?.aborted) cancel();
  try {
    const answer = await ask(request, lifetime);
    if (!current()) throw retired();
    return answer;
  } catch (cause) {
    if (cause instanceof Error && cause.name === 'AbortError' && !signal?.aborted && !current())
      evidence.questionInterrupted();
    throw cause;
  } finally {
    active.delete(lifetime);
    signal?.removeEventListener('abort', cancel);
  }
}
