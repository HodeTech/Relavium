import { REVIEWER_BOUNDS } from '@relavium/shared';
import { describe, expect, it } from 'vitest';

import { ReviewerState, typedReviewerText } from './reviewer-state.js';

/**
 * What the reviewer remembers of a chat ([ADR-0158](../../../../docs/decisions/0158-a-second-model-may-approve-what-auto-would-ask-and-can-never-refuse-or-grant.md)
 * sections 3, 4, 7 and 11): the typed words, the spent mark, the turn's pauses, the denied argv, the calls and the breaker.
 */
describe('which submissions are typed words', () => {
  it('is the text of a plain message', () => {
    expect(typedReviewerText({ text: 'push my branch with force' })).toBe(
      'push my branch with force',
    );
  });

  it.each([
    ['no source (a draft that was not eligible evidence)', undefined],
    ['a blank message', { text: '   ' }],
    ['a message with an @ file marker', { text: 'look at @src/a.ts then push', fileMarkers: [] }],
    ['a message with a ! line', { text: 'run it\n!ls' }],
    ['a message that holds a picked marker', { text: 'see @a.ts please', fileMarkers: ['@a.ts'] }],
  ] as const)(
    'is dropped whole for %s, never trimmed to the part that is left',
    (_name, source) => {
      expect(typedReviewerText(source)).toBeUndefined();
    },
  );
});

describe('the typed window', () => {
  it('is the last messages, oldest first', () => {
    const state = new ReviewerState();
    state.beginTurn(['one']);
    state.beginTurn(['two', 'three']);
    expect(state.window()).toEqual(['one', 'two', 'three']);
  });

  it('keeps at most the bound, the newest', () => {
    const state = new ReviewerState();
    const all = Array.from({ length: REVIEWER_BOUNDS.messages + 3 }, (_, at) => `m${String(at)}`);
    state.beginTurn(all);
    expect(state.window()).toEqual(all.slice(-REVIEWER_BOUNDS.messages));
  });

  it('is ended before a message the reviewer may not be shown: the words before it are spent', () => {
    const state = new ReviewerState();
    state.beginTurn(['push with force']);
    state.beginTurn([undefined]);
    expect(state.window()).toEqual([]);
    state.beginTurn(['again']);
    expect(state.window()).toEqual(['again']);
  });

  it('is spent by a rejection: the words typed before it no longer count', () => {
    const state = new ReviewerState();
    state.beginTurn(['push with force']);
    state.personRejected(['git', 'push', '--force']);
    expect(state.window()).toEqual([]);
    state.beginTurn(['push with force']);
    expect(state.window()).toEqual(['push with force']);
  });

  it('is spent by the turn after one in which the reviewer approved, and not before', () => {
    const state = new ReviewerState();
    state.beginTurn(['publish 1.2.0']);
    state.beginCall();
    state.endCall('approve');
    expect(state.window(), 'still the same turn').toEqual(['publish 1.2.0']);
    state.beginTurn(['and then?']);
    expect(state.window()).toEqual(['and then?']);
  });
});

describe('the turn', () => {
  it('a rejection closes it to the reviewer, and the next turn opens it again', () => {
    const state = new ReviewerState();
    state.beginTurn(['x']);
    state.personRejected(undefined);
    expect(state.turnRejected).toBe(true);
    state.beginTurn(['y']);
    expect(state.turnRejected).toBe(false);
  });

  it('an abstention, a timeout and an error pause it for the turn; an approval counts toward the per-turn cap', () => {
    for (const end of ['abstain', 'timeout', 'error'] as const) {
      const state = new ReviewerState();
      state.beginCall();
      state.endCall(end);
      expect(state.turnAbstained, end).toBe(true);
    }
    const state = new ReviewerState();
    state.beginCall();
    state.endCall('approve');
    expect(state.turnApprovals).toBe(1);
    expect(state.turnAbstained).toBe(false);
    state.beginTurn(['next']);
    expect(state.turnApprovals).toBe(0);
  });

  it('tracks hypothetical outcomes for the active turn without spending its words', () => {
    const state = new ReviewerState();
    state.beginTurn(['my request']);
    for (const end of ['shadow_approve', 'shadow_abstain', 'shadow_failure'] as const) {
      state.beginCall();
      state.endCall(end);
    }
    expect(state.turnAbstained).toBe(true);
    expect(state.turnApprovals).toBe(1);
    expect(state.tally().approvals).toBe(0);
    const former = state.turnNumber;
    state.beginTurn(['another request']);
    state.endCall('shadow_abstain', former);
    expect(state.turnAbstained).toBe(false);
    expect(state.window()).toEqual(['my request', 'another request']);
  });
});

describe('the denied argv', () => {
  it('remembers a command a person rejected, by its exact words', () => {
    const state = new ReviewerState();
    state.personRejected(['git', 'push', '--force', 'origin', 'main']);
    expect(state.argvDenied(['git', 'push', '--force', 'origin', 'main'])).toBe(true);
    expect(state.argvDenied(['git', 'push', '--force', 'origin', 'dev'])).toBe(false);
    expect(state.argvDenied(['git', 'push', '--force', 'origin main'])).toBe(false);
  });

  it('closes further consultations at its bound, including after a reseat', () => {
    const state = new ReviewerState();
    for (let at = 0; at < 300; at += 1) state.personRejected(['rm', `d${String(at)}`]);
    expect(state.argvDenied(['rm', 'd0'])).toBe(true);
    expect(state.argvDenied(['rm', 'd299'])).toBe(true);
    const reseated = new ReviewerState();
    reseated.adopt(state);
    reseated.beginTurn(['continue']);
    expect(reseated.argvDenied(['rm', 'new'])).toBe(true);
  });
});

describe('the calls', () => {
  it('allows one at a time', () => {
    const state = new ReviewerState();
    expect(state.beginCall()).toBe(true);
    expect(state.inFlight).toBe(true);
    expect(state.beginCall()).toBe(false);
    state.releaseCall();
    expect(state.beginCall()).toBe(true);
  });

  it('counts a call toward the cap, and a refused one is not a call', () => {
    const state = new ReviewerState();
    state.beginCall();
    state.endCall('abstain');
    expect(state.capReached(1)).toBe(true);
    expect(state.capReached(2)).toBe(false);
    state.beginCall();
    state.refundCall();
    expect(state.tally().calls).toBe(1);
    expect(state.inFlight).toBe(false);
  });

  it('keeps a released call counted (it went out)', () => {
    const state = new ReviewerState();
    state.beginCall();
    state.releaseCall();
    expect(state.tally().calls).toBe(1);
  });

  it('adds usage and never a negative amount', () => {
    const state = new ReviewerState();
    state.addUsage(100, 10);
    state.addUsage(-5, -5);
    expect(state.tally()).toMatchObject({ inputTokens: 100, outputTokens: 10 });
  });
});

describe('the breaker', () => {
  const fail = (state: ReviewerState) => {
    state.beginCall();
    return state.endCall('error');
  };

  it('trips on the third failure in a row, once, and says so once', () => {
    const state = new ReviewerState();
    expect(fail(state).tripped).toBe(false);
    expect(fail(state).tripped).toBe(false);
    expect(fail(state).tripped).toBe(true);
    expect(state.breakerTripped).toBe(true);
    expect(fail(state).tripped, 'already tripped').toBe(false);
  });

  it('is reset by any verdict between failures', () => {
    for (const verdict of ['approve', 'abstain', 'shadow_approve', 'shadow_abstain'] as const) {
      const state = new ReviewerState();
      fail(state);
      fail(state);
      state.beginCall();
      state.endCall(verdict);
      fail(state);
      fail(state);
      expect(state.breakerTripped, verdict).toBe(false);
    }
  });

  it('a timeout and a shadow failure count like an error', () => {
    const state = new ReviewerState();
    for (const end of ['timeout', 'shadow_failure', 'error'] as const) {
      state.beginCall();
      state.endCall(end);
    }
    expect(state.breakerTripped).toBe(true);
  });

  it('reports the first approval and the first failure once each', () => {
    const state = new ReviewerState();
    state.beginCall();
    expect(state.endCall('approve').firstApproval).toBe(true);
    state.beginCall();
    expect(state.endCall('approve').firstApproval).toBe(false);
    state.beginCall();
    expect(state.endCall('timeout').firstFailure).toBe(true);
    state.beginCall();
    expect(state.endCall('timeout').firstFailure).toBe(false);
  });
});

describe('a /models reseat', () => {
  it('carries the words, the denied argv, the calls, the breaker and the notices heard; not a call in flight', () => {
    const old = new ReviewerState();
    old.beginTurn(['push with force']);
    old.personRejected(['rm', '-rf', 'x']);
    old.beginTurn(['publish it']);
    old.beginCall();
    old.endCall('timeout');
    old.beginCall();
    old.endCall('timeout');
    old.beginCall();
    old.endCall('timeout');
    old.announceStart();
    old.beginCall(); // in flight when the session went away

    const next = new ReviewerState();
    next.adopt(old);
    expect(next.window()).toEqual(['publish it']);
    expect(next.argvDenied(['rm', '-rf', 'x'])).toBe(true);
    expect(next.breakerTripped).toBe(true);
    expect(next.tally().calls).toBe(old.tally().calls);
    expect(next.inFlight).toBe(false);
    expect(next.announceStart(), 'the start notice was already heard').toBe(false);
  });

  it('copies: later changes to either side do not reach the other', () => {
    const old = new ReviewerState();
    old.beginTurn(['one']);
    const next = new ReviewerState();
    next.adopt(old);
    old.personRejected(['x']);
    next.beginTurn(['two']);
    expect(next.argvDenied(['x'])).toBe(false);
    expect(old.window()).toEqual([]);
    expect(next.window()).toEqual(['one', 'two']);
  });

  it('adopting itself changes nothing', () => {
    const state = new ReviewerState();
    state.beginTurn(['one']);
    state.adopt(state);
    expect(state.window()).toEqual(['one']);
  });
});

describe('the start notice', () => {
  it('is due once', () => {
    const state = new ReviewerState();
    expect(state.announceStart()).toBe(true);
    expect(state.announceStart()).toBe(false);
  });
});
