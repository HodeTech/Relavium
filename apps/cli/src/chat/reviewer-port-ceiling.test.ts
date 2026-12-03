import type { AuxiliaryRequestInput, AuxiliaryRequestResult } from '@relavium/core';
import { resolveReviewerSettings } from '@relavium/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { TEST_COMMAND_PROJECT } from './command-project.test-support.js';
import {
  createReviewerPort,
  type ReviewerHost,
  type ReviewerLive,
  type ReviewerQuestion,
} from './reviewer-port.js';
import { ReviewerState } from './reviewer-state.js';

/**
 * The ceiling of a call nothing can stop
 * ([ADR-0158](../../../../docs/decisions/0158-a-second-model-may-approve-what-auto-would-ask-and-can-never-refuse-or-grant.md) section 10): the engine
 * entry is aborted when it is reached, and WHY it ended is told apart: a call the person stopped is their stop, a call that ran out of time is a
 * reviewer that failed and counts toward the breaker. POSIX paths.
 */
const posix = process.platform !== 'win32';
const ARGV: readonly string[] = ['git', 'push', '--force-with-lease', 'origin', 'feature/cart'];

function rig(
  script: (input: AuxiliaryRequestInput) => Promise<AuxiliaryRequestResult>,
  mode: 'on' | 'shadow' = 'on',
) {
  const state = new ReviewerState();
  state.beginTurn(['rebase onto main and force-push my branch']);
  const host: ReviewerHost = {
    settings: { ...resolveReviewerSettings({ mode }), timeoutMs: 2000 },
    model: () => ({
      ok: true,
      provider: 'anthropic',
      model: 'small',
      request: { maxOutputTokens: 64, temperature: 0 },
    }),
    session: () => ({ runAuxiliaryRequest: script }),
    state,
    personCanAnswer: () => true,
    typedAheadQueued: () => false,
    home: '/Users/me',
    token: () => '0'.repeat(32),
    notify: () => undefined,
  };
  const question: ReviewerQuestion = {
    argv: ARGV,
    preview: ARGV.join(' '),
    previewIsWhole: true,
    executableTrusted: true,
    cwd: '/work',
    project: TEST_COMMAND_PROJECT,
    facts: { stop: 'remote', protectedPath: false, instructionPath: false },
  };
  const live: ReviewerLive = {
    chatMode: () => 'auto',
    acceptanceCurrent: () => true,
    argv: () => ARGV,
    facts: () => ({ stop: 'remote', protectedPath: false, instructionPath: false }),
  };
  return { port: createReviewerPort(host, mode), state, question, live };
}

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

describe.skipIf(!posix)('a call the adapter does not stop, at its ceiling', () => {
  it('signals abort even when the engine request never settles', async () => {
    let aborted: boolean | undefined;
    const t = rig((input) => {
      // The adapter ignores the abort: the promise never settles, but the signal is still the engine's to read.
      setTimeout(() => {
        aborted = input.signal?.aborted;
      }, 3000);
      return new Promise<AuxiliaryRequestResult>(() => undefined);
    });
    void t.port.consult(t.question, t.live, undefined);
    await vi.advanceTimersByTimeAsync(3100);
    expect(aborted).toBe(true);
  });

  it('is a timeout, and counts as a failure, when nobody stopped it', async () => {
    const t = rig(() => new Promise<AuxiliaryRequestResult>(() => undefined));
    const done = t.port.consult(t.question, t.live, undefined);
    await vi.advanceTimersByTimeAsync(2600);
    expect(await done).toEqual({ kind: 'not_approved', record: 'timeout' });
    expect(t.state.tally().failures).toBe(1);
  });

  it('is the person’s stop, and no failure, when they stopped it and the adapter did not listen', async () => {
    const t = rig(() => new Promise<AuxiliaryRequestResult>(() => undefined));
    const controller = new AbortController();
    const done = t.port.consult(t.question, t.live, controller.signal);
    await vi.advanceTimersByTimeAsync(500);
    controller.abort();
    await vi.advanceTimersByTimeAsync(2100);
    expect(await done).toEqual({ kind: 'cancelled' });
    expect(t.state.tally().failures, 'the breaker is for reviewers that fail').toBe(0);
  });

  it('keeps a cancelled active consultation out of the breaker after the adapter timeout', async () => {
    const t = rig(
      () => new Promise((resolve) => setTimeout(() => resolve({ kind: 'cancelled' }), 2200)),
    );
    const controller = new AbortController();
    const done = t.port.consult(t.question, t.live, controller.signal);
    await vi.advanceTimersByTimeAsync(2100);
    controller.abort();
    await vi.advanceTimersByTimeAsync(100);
    expect(await done).toEqual({ kind: 'cancelled' });
    expect(t.state.tally().failures).toBe(0);
  });

  it('does not count a cancelled shadow call that outlives the card', async () => {
    const t = rig(() => new Promise(() => undefined), 'shadow');
    const handle = t.port.shadow(t.question, t.live, undefined);
    expect(handle).toBeDefined();
    handle?.cancel();
    await vi.advanceTimersByTimeAsync(2600);
    expect(handle?.peek()).toBeUndefined();
    expect(t.state.tally().failures).toBe(0);
  });
});
