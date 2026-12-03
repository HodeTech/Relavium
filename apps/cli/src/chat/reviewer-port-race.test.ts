import type { AuxiliaryRequestInput, AuxiliaryRequestResult } from '@relavium/core';
import { CommitmentDurabilityError } from '@relavium/core';
import { resolveReviewerSettings } from '@relavium/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { TEST_COMMAND_PROJECT } from './command-project.test-support.js';
import {
  createReviewerPort,
  type ReviewerHost,
  type ReviewerLive,
  type ReviewerPort,
  type ReviewerQuestion,
} from './reviewer-port.js';
import { ReviewerState } from './reviewer-state.js';

/**
 * What can change while the reviewer thinks, and how long the card may be kept waiting for it
 * ([ADR-0158](../../../../docs/decisions/0158-a-second-model-may-approve-what-auto-would-ask-and-can-never-refuse-or-grant.md) sections 3, 7 and 10).
 * An approval is only as good as the words it was given, so a person who types "wait" while the call runs turns the approval into the card; a call
 * that no abort can stop is a timeout all the same; and an exception that is not the money ledger's is a failed call, never a failed turn. POSIX paths.
 */
const posix = process.platform !== 'win32';

const APPROVE = '{"verdict":"approve","code":"serves_request"}';
const ARGV: readonly string[] = ['git', 'push', '--force-with-lease', 'origin', 'feature/cart'];
const completed = (text: string): AuxiliaryRequestResult => ({
  kind: 'completed',
  stopReason: 'stop',
  content: [{ type: 'text', text }],
  text,
  usage: { input: 100, output: 10 },
});

interface Rig {
  readonly port: ReviewerPort;
  readonly state: ReviewerState;
  readonly flags: { typedAheadQueued: boolean };
  readonly question: ReviewerQuestion;
  readonly live: ReviewerLive;
}

function rig(
  script: (input: AuxiliaryRequestInput) => Promise<AuxiliaryRequestResult>,
  mode: 'on' | 'shadow' = 'on',
): Rig {
  const state = new ReviewerState();
  state.beginTurn(['rebase onto main and force-push my branch']);
  const flags = { typedAheadQueued: false };
  let drawn = 0;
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
    typedAheadQueued: () => flags.typedAheadQueued,
    home: '/Users/me',
    token: () => {
      drawn += 1;
      return drawn.toString(16).padStart(32, '0');
    },
    notify: () => undefined,
  };
  const port = createReviewerPort(host, mode);
  return {
    port: {
      ...port,
      async consult(...args: Parameters<typeof port.consult>) {
        const result = await port.consult(...args);
        if (result.kind !== 'approve') return result;
        result.settle?.(true);
        return { kind: 'approve' } as const;
      },
    },
    state,
    flags,
    question: {
      argv: ARGV,
      preview: ARGV.join(' '),
      previewIsWhole: true,
      executableTrusted: true,
      cwd: '/work',
      project: TEST_COMMAND_PROJECT,
      facts: { stop: 'remote', protectedPath: false, instructionPath: false },
    },
    live: {
      chatMode: () => 'auto',
      acceptanceCurrent: () => true,
      argv: () => ARGV,
      facts: () => ({ stop: 'remote', protectedPath: false, instructionPath: false }),
    },
  };
}

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

describe.skipIf(!posix)('a verdict that arrives after the person spoke', () => {
  it('stands when nothing changed (the control)', async () => {
    const t = rig(() => Promise.resolve(completed(APPROVE)));
    expect(await t.port.consult(t.question, t.live, undefined)).toEqual({ kind: 'approve' });
  });

  it('is the card when the person queued a message while the reviewer thought', async () => {
    const t = rig(() => {
      t.flags.typedAheadQueued = true;
      return Promise.resolve(completed(APPROVE));
    });
    expect(await t.port.consult(t.question, t.live, undefined)).toEqual({
      kind: 'not_approved',
      record: 'abstain',
    });
    expect(t.state.tally().approvals).toBe(0);
  });

  it('is the card when the words it was shown are no longer the person’s words', async () => {
    const t = rig(() => {
      t.state.personSpoke();
      return Promise.resolve(completed(APPROVE));
    });
    expect(await t.port.consult(t.question, t.live, undefined)).toEqual({
      kind: 'not_approved',
      record: 'abstain',
    });
  });
});

describe.skipIf(!posix)('a call that nothing can stop', () => {
  it('is a timeout at the configured deadline, whatever the adapter does with the abort', async () => {
    const t = rig(() => new Promise<AuxiliaryRequestResult>(() => undefined));
    let end: unknown;
    void t.port.consult(t.question, t.live, undefined).then((value) => {
      end = value;
    });
    await vi.advanceTimersByTimeAsync(1999);
    expect(end).toBeUndefined();
    await vi.advanceTimersByTimeAsync(1);
    expect(end).toEqual({ kind: 'not_approved', record: 'timeout' });
    expect(t.state.tally().failures).toBe(1);
  });

  it('frees the slot, so the next question is asked at once', async () => {
    let calls = 0;
    const t = rig(() => {
      calls += 1;
      return calls === 1
        ? new Promise<AuxiliaryRequestResult>(() => undefined)
        : Promise.resolve(completed(APPROVE));
    });
    const first = t.port.consult(t.question, t.live, undefined);
    await vi.advanceTimersByTimeAsync(2600);
    await first;
    // A fresh turn: the hung call took the slot of the first, so only the state's own record is under test here.
    t.state.beginTurn(['force-push my branch']);
    expect(await t.port.consult(t.question, t.live, undefined)).toEqual({ kind: 'approve' });
  });

  it('is a shadow call that ends too, and leaves the slot free', async () => {
    const t = rig(() => new Promise<AuxiliaryRequestResult>(() => undefined), 'shadow');
    const handle = t.port.shadow(t.question, t.live, undefined);
    expect(handle).toBeDefined();
    await vi.advanceTimersByTimeAsync(2600);
    expect(handle?.peek()).toBeUndefined();
    expect(t.state.tally().failures).toBe(1);
  });
});

describe.skipIf(!posix)('an exception from the engine entry', () => {
  it('that is not the ledger’s is a failed call: the card, never a failed turn', async () => {
    const t = rig(() => Promise.reject(new TypeError('boom')));
    expect(await t.port.consult(t.question, t.live, undefined)).toEqual({
      kind: 'not_approved',
      record: 'error',
    });
    expect(t.state.tally().failures).toBe(1);
  });

  it('that is the money ledger’s is not a reviewer failure: it propagates, and the slot is freed', async () => {
    let calls = 0;
    const t = rig(() => {
      calls += 1;
      return calls === 1
        ? Promise.reject(new CommitmentDurabilityError(new Error('disk')))
        : Promise.resolve(completed(APPROVE));
    });
    await expect(t.port.consult(t.question, t.live, undefined)).rejects.toBeInstanceOf(
      CommitmentDurabilityError,
    );
    expect(t.state.tally().failures).toBe(0);
    expect(await t.port.consult(t.question, t.live, undefined)).toEqual({ kind: 'approve' });
  });
});
