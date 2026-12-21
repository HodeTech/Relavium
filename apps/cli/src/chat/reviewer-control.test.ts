import type { AgentSession, AuxiliaryRequestResult } from '@relavium/core';
import { resolveReviewerSettings, type ReviewerSettings } from '@relavium/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { createChatStore, type ChatStoreController } from '../render/tui/chat-store.js';
import { FULLSCREEN_TRANSCRIPT_BOUND } from '../render/tui/session-view-model.js';
import { enqueueDraft } from '../render/tui/type-ahead-queue.js';
import { TEST_COMMAND_PROJECT } from './command-project.test-support.js';
import { createReviewerControl, type ReviewerControlInput } from './reviewer-control.js';
import type { ReviewerLive, ReviewerQuestion } from './reviewer-port.js';
import { reviewerDoctorChecks } from './reviewer-surfaces.js';

/**
 * The reviewer as one chat holds it ([ADR-0158](../../../../docs/decisions/0158-a-second-model-may-approve-what-auto-would-ask-and-can-never-refuse-or-grant.md)
 * sections 9 and 11): a port exists only when the reviewer is on or in shadow AND a person can answer, a host that did not say where the model came
 * from or whether the provider has a key gets the answer that keeps the reviewer unavailable, and a message queued behind the turn is read as the
 * person typing ahead.
 */
const MODEL = 'claude-haiku-4-5';
const APPROVE = '{"verdict":"approve","code":"serves_request"}';
const ARGV: readonly string[] = ['git', 'push', '--force-with-lease', 'origin', 'feature/cart'];

const store = (): ChatStoreController =>
  createChatStore(false, undefined, FULLSCREEN_TRANSCRIPT_BOUND);

const completed = (text: string): AuxiliaryRequestResult => ({
  kind: 'completed',
  stopReason: 'stop',
  content: [{ type: 'text', text }],
  text,
  usage: { input: 100, output: 10 },
});

// The control reads only the auxiliary entry of the session and the agent's provider and model; the rest of a built session is not under test.
const whileAsking: { run: (() => void) | undefined } = { run: undefined };
const session = {
  runAuxiliaryRequest: () => {
    whileAsking.run?.();
    return Promise.resolve(completed(APPROVE));
  },
} as unknown as AgentSession;
const agent = {
  id: 'chat',
  provider: 'anthropic',
  model: MODEL,
} as ReviewerControlInput['built']['agent'];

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

function control(
  settings: ReviewerSettings | undefined,
  options: {
    readonly isolation?: 'protected' | 'isolated';
    readonly interactive?: boolean;
    readonly modelOrigin?: 'operator' | 'repository' | 'omitted';
    readonly hasKey?: boolean | 'omitted';
    readonly endpointKind?: 'official' | 'custom' | 'omitted';
    readonly current?: (() => boolean) | 'omitted';
  } = {},
) {
  const real = store();
  const notices: string[] = [];
  const origin = options.modelOrigin ?? 'operator';
  const hasKey = options.hasKey ?? true;
  const endpointKind = options.endpointKind ?? 'official';
  const built: ReviewerControlInput['built'] = {
    session,
    agent,
    ...(settings === undefined ? {} : { reviewer: settings }),
    ...(options.isolation
      ? {
          projectConfinementObservation: {
            root: '/project',
            sessionId: 's',
            granted: false,
            preferences: {
              commandIsolation: options.isolation,
              nodeTestConfinement: undefined,
              confinement: undefined,
            },
          },
        }
      : {}),
    ...(options.current === 'omitted' ||
    (options.current === undefined && endpointKind !== 'official')
      ? {}
      : { reviewerConnectionCurrent: options.current ?? (() => true) }),
    ...(origin === 'omitted' ? {} : { modelOrigin: origin }),
    ...(hasKey === 'omitted' ? {} : { providerHasKey: () => hasKey }),
    ...(endpointKind === 'omitted' ? {} : { providerEndpointKind: () => endpointKind }),
    operatorHomeDir: '/Users/me',
  };
  return {
    store: real,
    notices,
    control: createReviewerControl({
      built,
      store: {
        reviewerState: real.reviewerState,
        getSnapshot: real.getSnapshot,
        notice: (text, hostLead, summary) => {
          real.notice(text, hostLead, summary);
          notices.push(text);
        },
      },
      interactive: options.interactive ?? true,
    }),
  };
}

const on = resolveReviewerSettings({ mode: 'on' });
const shadow = resolveReviewerSettings({ mode: 'shadow' });
const TYPED = { text: 'rebase onto main and force-push my branch' };

describe('the port a chat holds', () => {
  it.each(['protected', 'isolated'] as const)(
    'keeps the reviewer idle when %s owns the command decision',
    (isolation) => {
      const { control: c, notices } = control(on, { isolation });
      expect(c.port).toBeUndefined();
      expect(c.facts()).toBeUndefined();
      c.typedTurn([TYPED]);
      expect(notices).toEqual([]);
    },
  );

  it('is there when the reviewer is on and a person can answer', () => {
    const { control: c } = control(on);
    expect(c.model.ok).toBe(true);
    expect(c.port?.mode).toBe('on');
  });

  it('leaves even official review unavailable without live account evidence', () => {
    for (const current of [
      'omitted',
      () => {
        throw new Error('unavailable');
      },
    ] as const) {
      const t = control(on, { current });
      t.control.typedTurn([TYPED]);
      expect(t.control.model).toEqual({ ok: false, reason: 'connection_changed' });
      expect(t.control.state.window()).toEqual([]);
      expect(t.notices[0]).toContain('Reconnect in /models');
      expect(t.store.getSnapshot().state.transcript[0]).not.toHaveProperty('disclosure');
    }
  });
  it('is there in shadow too', () => {
    expect(control(shadow).control.port?.mode).toBe('shadow');
  });

  it('describes a built-in provider on a custom endpoint as a local check only', () => {
    const { control: c } = control(on, { endpointKind: 'custom', current: () => true });
    expect(c.model.ok).toBe(true);
    expect(c.facts()?.localCheckOnly).toBe(true);
    expect(JSON.stringify(reviewerDoctorChecks(c.facts(), true))).toContain(
      'local connection check only',
    );
  });

  it.each(['custom', 'omitted'] as const)(
    'leaves decisions with the person when the endpoint is %s',
    (endpointKind) => {
      const { control: c } = control(on, { endpointKind });
      expect(c.model).toEqual({ ok: false, reason: 'route_unqualified' });
      expect(c.facts()?.availability).toEqual({ ok: false, reason: 'route_unqualified' });
      expect(c.port).toBeUndefined();
    },
  );

  it.each([on, shadow])(
    'announces the change and excludes unqualified messages after a switch ($mode)',
    (mode) => {
      const official = control(mode);
      official.control.typedTurn([TYPED]);
      const custom = control(mode, { endpointKind: 'custom' });
      custom.control.state.adopt(official.control.state);
      custom.control.typedTurn([TYPED]);
      custom.control.typedTurn([TYPED]);
      expect(custom.notices).toHaveLength(1);
      expect(custom.notices[0]).toContain('Use Session model on a verified connection');
      expect(custom.control.state.window()).toEqual([]);
      const back = control(mode);
      back.control.state.adopt(custom.control.state);
      back.control.typedTurn([{ text: 'new intent' }]);
      expect(back.notices).toHaveLength(1);
      expect(back.control.state.window()).toEqual(['new intent']);
    },
  );

  it('is not there while the reviewer is off: nothing is asked and nothing changes', () => {
    expect(control(resolveReviewerSettings({ mode: 'off' })).control.port).toBeUndefined();
    expect(control(undefined).control.port).toBeUndefined();
  });

  it('is not there when nobody can answer, even though the reviewer is on (a one-shot run, a pipe)', () => {
    const { control: c } = control(on, { interactive: false });
    expect(c.model.ok, 'the model itself is fine: only the surface is not').toBe(true);
    expect(c.port).toBeUndefined();
  });

  it('says nothing at the first turn on a surface with no one to answer, and once on one that has', () => {
    const quiet = control(on, { interactive: false });
    quiet.control.typedTurn([TYPED]);
    expect(quiet.notices).toEqual([]);
    const spoken = control(on);
    spoken.control.typedTurn([TYPED]);
    spoken.control.typedTurn([TYPED]);
    expect(spoken.notices).toHaveLength(1);
    expect(spoken.store.getSnapshot().state.transcript).toMatchObject([
      {
        text: spoken.notices[0],
        disclosure: { summary: 'Reviewer on · Extra call may approve in error' },
      },
    ]);
    const observing = control(shadow);
    observing.control.typedTurn([TYPED]);
    expect(observing.store.getSnapshot().state.transcript).toMatchObject([
      {
        text: observing.notices[0],
        disclosure: { summary: 'Shadow review · Extra model call, no approvals' },
      },
    ]);
  });
});

describe('a host that did not say what the reviewer needs to know', () => {
  it('keeps the reviewer unavailable when it did not record where the model came from', () => {
    expect(control(on, { modelOrigin: 'omitted' }).control.model).toEqual({
      ok: false,
      reason: 'model_not_operator',
    });
  });

  it('keeps it unavailable when it did not say whether the provider has a key', () => {
    expect(control(on, { hasKey: 'omitted' }).control.model).toEqual({
      ok: false,
      reason: 'no_key',
    });
  });

  it('is unavailable for a repository’s model', () => {
    expect(control(on, { modelOrigin: 'repository' }).control.model).toEqual({
      ok: false,
      reason: 'model_not_operator',
    });
  });
});

describe('a message queued behind the turn', () => {
  const queue = (t: ReturnType<typeof control>): void => {
    t.store.updateQueue((state) => {
      const next = enqueueDraft(state, 'and also delete the tag', [], false);
      return typeof next === 'string' ? state : next;
    });
  };
  const consult = async (when: 'never' | 'before' | 'during') => {
    const t = control(on);
    t.control.typedTurn([TYPED]);
    whileAsking.run = when === 'during' ? () => queue(t) : undefined;
    if (when === 'before') queue(t);
    if (t.control.port === undefined) throw new Error('Expected a reviewer port.');
    return t.control.port.consult(question, live, undefined);
  };
  afterEach(() => {
    whileAsking.run = undefined;
  });

  it('rejects a late approval even when the final account check blocked the timer', async () => {
    let now = 0;
    let checking = false;
    const clock = vi.spyOn(performance, 'now').mockImplementation(() => now);
    try {
      const t = control(on, {
        current: () => {
          if (checking) now += on.timeoutMs + 1;
          return true;
        },
      });
      t.control.typedTurn([TYPED]);
      whileAsking.run = () => {
        checking = true;
      };
      expect(await t.control.port?.consult(question, live, undefined)).toEqual({
        kind: 'not_approved',
        record: 'timeout',
      });
    } finally {
      clock.mockRestore();
    }
  });

  it('discards an approval if the bound custom account changed while reviewing', async () => {
    let current = true;
    const t = control(on, { endpointKind: 'custom', current: () => current });
    t.control.typedTurn([TYPED]);
    whileAsking.run = () => {
      current = false;
    };
    expect(await t.control.port?.consult(question, live, undefined)).toMatchObject({
      kind: 'not_approved',
    });
    expect(current).toBe(false);
  });

  it('does not change the verdict when there is none (the control)', async () => {
    const outcome = await consult('never');
    expect(outcome.kind).toBe('approve');
    expect(outcome.kind === 'approve' && typeof outcome.settle).toBe('function');
  });

  it('is not asked about at all when it was queued before the question', async () => {
    expect(await consult('before')).toEqual({ kind: 'skip', reason: 'typed_ahead' });
  });

  it('is the person typing ahead when it arrives while the reviewer thinks: the verdict is not acted on, the card opens', async () => {
    expect(await consult('during')).toEqual({ kind: 'not_approved', record: 'abstain' });
  });
});
