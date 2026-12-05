/** Every condition of ADR-0158 section 3 is one named row here, checked in the ADR's order, and the post-verdict re-check of the same section. */
import { REVIEWER_BOUNDS, type ReviewerSkip } from '@relavium/shared';
import { describe, expect, it } from 'vitest';

import {
  postVerdictHolds,
  reviewerGate,
  type PostVerdictFacts,
  type ReviewerGateInput,
} from './gate.js';

const PUSH = ['git', 'push', '--force-with-lease', 'origin', 'feature/cart'];
const ready = (over: Partial<ReviewerGateInput> = {}): ReviewerGateInput => ({
  mode: 'on',
  ready: true,
  breakerTripped: false,
  capReached: false,
  chatMode: 'auto',
  acceptanceCurrent: true,
  personCanAnswer: true,
  stop: 'remote',
  protectedPath: false,
  instructionPath: false,
  matchedStops: 1,
  carveOut: false,
  fit: {
    argv: PUSH,
    preview: PUSH.join(' '),
    previewIsWhole: true,
    executableTrusted: true,
    stopLayer: PUSH,
    removedOperands: [],
    home: '/Users/me',
    window: ['rebase onto main and force-push my branch'],
  },
  typedAheadQueued: false,
  argvDenied: false,
  turnRejected: false,
  turnAbstained: false,
  turnApprovals: 0,
  approvalsPerTurn: REVIEWER_BOUNDS.approvalsPerTurn,
  budgetAdmits: true,
  ...over,
});
const skipOf = (over: Partial<ReviewerGateInput>): ReviewerSkip | 'consult' => {
  const result = reviewerGate(ready(over));
  return result.kind === 'consult' ? 'consult' : result.reason;
};

describe('the gate', () => {
  it('consults when every condition holds, and says which stop', () => {
    expect(reviewerGate(ready())).toEqual({ kind: 'consult', stop: 'remote' });
    expect(reviewerGate(ready({ mode: 'shadow' }))).toEqual({ kind: 'consult', stop: 'remote' });
  });

  describe('condition 1: the setting and its readiness', () => {
    it('off is a skip', () => expect(skipOf({ mode: 'off' })).toBe('off'));
    it('a model or key that is not ready is a skip', () =>
      expect(skipOf({ ready: false })).toBe('not_ready'));
    it('a tripped breaker is a skip', () =>
      expect(skipOf({ breakerTripped: true })).toBe('breaker'));
    it('the call cap is a skip', () => expect(skipOf({ capReached: true })).toBe('cap'));
  });

  describe('condition 2: auto, accepted, a person to answer', () => {
    it('every other mode is a skip', () => {
      for (const chatMode of ['ask', 'accept-edits', 'plan'] as const)
        expect(skipOf({ chatMode })).toBe('not_auto');
    });
    it('an acceptance that is no longer current is a skip', () =>
      expect(skipOf({ acceptanceCurrent: false })).toBe('not_accepted'));
    it('no person to answer (a one-shot run, a plain chat) is a skip', () =>
      expect(skipOf({ personCanAnswer: false })).toBe('no_person'));
  });

  describe('condition 3: exactly one reviewable stop, the card’s top code', () => {
    it('no stop, or stop_privilege, is never put to it', () => {
      expect(skipOf({ stop: undefined })).toBe('not_reviewable');
      expect(skipOf({ stop: 'privilege' })).toBe('not_reviewable');
    });
    it('a protected path or an instruction path ranks above every stop', () => {
      expect(skipOf({ protectedPath: true })).toBe('not_reviewable');
      expect(skipOf({ instructionPath: true })).toBe('not_reviewable');
    });
    it('a carve-out is never put to it', () =>
      expect(skipOf({ carveOut: true })).toBe('carve_out'));
    it('a command with more than one stop, or none counted, is never put to it', () => {
      expect(skipOf({ matchedStops: 2 })).toBe('multiple_stops');
      expect(skipOf({ matchedStops: 0 })).toBe('multiple_stops');
    });
    it('each of the three reviewable stops is consulted, and the answer names it', () => {
      const argvs = {
        remote: PUSH,
        outside: ['rm', '-rf', '/x/y'],
        discard: ['git', 'reset', '--hard'],
      } as const;
      for (const stop of ['remote', 'outside', 'discard'] as const) {
        const argv = argvs[stop];
        const result = reviewerGate(
          ready({
            stop,
            fit: {
              ...ready().fit,
              argv,
              stopLayer: argv,
              preview: argv.join(' '),
              removedOperands: stop === 'outside' ? ['/x/y'] : [],
              window: ['delete /x/y and discard my changes and force-push'],
            },
          }),
        );
        expect(result).toEqual({ kind: 'consult', stop });
      }
    });
  });

  describe('condition 4: the host grammar', () => {
    it('a command that is not fit is a skip', () => {
      expect(skipOf({ fit: { ...ready().fit, executableTrusted: false } })).toBe('not_fit');
      expect(skipOf({ fit: { ...ready().fit, previewIsWhole: false } })).toBe('not_fit');
    });
  });

  describe('condition 5: typed words, and nothing queued behind this turn', () => {
    it('an empty window is a skip', () =>
      expect(skipOf({ fit: { ...ready().fit, window: [] } })).toBe('no_typed_words'));
    it('a typed-ahead message behind the turn is a skip', () =>
      expect(skipOf({ typedAheadQueued: true })).toBe('typed_ahead'));
  });

  describe('condition 6: the person’s last word wins', () => {
    it('a denied argv is a skip', () => expect(skipOf({ argvDenied: true })).toBe('argv_denied'));
    it('a rejection in this turn is a skip', () =>
      expect(skipOf({ turnRejected: true })).toBe('turn_rejected'));
    it('an abstention in this turn is a skip', () =>
      expect(skipOf({ turnAbstained: true })).toBe('turn_abstained'));
    it('the third approval of a turn is the last', () => {
      expect(skipOf({ turnApprovals: 2 })).toBe('consult');
      expect(skipOf({ turnApprovals: 3 })).toBe('turn_cap');
    });
  });

  describe('condition 7: the budget', () => {
    it('a refusal is a skip, not a failure', () =>
      expect(skipOf({ budgetAdmits: false })).toBe('budget'));
  });

  it('checks the conditions in the ADR’s order: the first failing row is the one reported', () => {
    const everythingWrong = ready({
      mode: 'on',
      ready: false,
      chatMode: 'ask',
      stop: undefined,
      budgetAdmits: false,
      argvDenied: true,
    });
    expect(reviewerGate(everythingWrong)).toEqual({ kind: 'skip', reason: 'not_ready' });
    expect(reviewerGate({ ...everythingWrong, mode: 'off' })).toEqual({
      kind: 'skip',
      reason: 'off',
    });
  });
});

describe('the re-check after the verdict', () => {
  const judged = PUSH;
  const now = (over: Partial<PostVerdictFacts> = {}): PostVerdictFacts => ({
    chatMode: 'auto',
    acceptanceCurrent: true,
    argv: judged,
    aborted: false,
    callEnded: false,
    stillReviewable: true,
    argvDenied: false,
    turnRejected: false,
    turnAbstained: false,
    turnApprovals: 0,
    approvalsPerTurn: REVIEWER_BOUNDS.approvalsPerTurn,
    typedAheadQueued: false,
    windowUnchanged: true,
    ...over,
  });
  it('lets an unchanged approval stand', () => expect(postVerdictHolds(now(), judged)).toBe(true));
  it.each([
    ['the mode left auto', { chatMode: 'ask' as const }],
    ['the acceptance went', { acceptanceCurrent: false }],
    ['the turn was aborted', { aborted: true }],
    ['the call’s timeout or cancellation fired first', { callEnded: true }],
    ['condition 3 no longer holds', { stillReviewable: false }],
    ['the person denied this argv meanwhile', { argvDenied: true }],
    ['the person rejected a card in this turn meanwhile', { turnRejected: true }],
    ['the reviewer abstained in this turn meanwhile', { turnAbstained: true }],
    ['the turn’s cap was reached meanwhile', { turnApprovals: 3 }],
    ['the person queued a message while the reviewer thought', { typedAheadQueued: true }],
    ['the words it was shown are no longer the person’s words', { windowUnchanged: false }],
  ])('turns the approval into the ordinary card when %s', (_name, over) => {
    expect(postVerdictHolds(now(over), judged)).toBe(false);
  });
  it('a rebuilt argv with the same words is a different command: identity, not equality', () => {
    expect(postVerdictHolds(now({ argv: [...judged] }), judged)).toBe(false);
  });
});
