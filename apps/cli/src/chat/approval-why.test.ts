/**
 * The reason a card says it was raised (ADR-0154's closed vocabulary): fixed host words, never the model's. The four hard stops of `auto`
 * (ADR-0174 §2) each have their own sentence on a security card, so a sentence moved to another stop would tell the person the wrong thing.
 */
import { describe, expect, it } from 'vitest';

import { APPROVAL_WHY } from './approval-why.js';

describe('the reasons of the four hard stops', () => {
  it('each says what its stop is, in its own words', () => {
    expect({
      stop_privilege: APPROVAL_WHY.stop_privilege,
      stop_remote: APPROVAL_WHY.stop_remote,
      stop_outside: APPROVAL_WHY.stop_outside,
      stop_discard: APPROVAL_WHY.stop_discard,
    }).toEqual({
      stop_privilege: 'needs admin rights or wider permissions',
      stop_remote: 'changes something outside this machine',
      stop_outside: 'changes things outside this project',
      stop_discard: 'throws away uncommitted work',
    });
  });

  it('are four different sentences, none the sentence of a mode', () => {
    const stops = [
      APPROVAL_WHY.stop_privilege,
      APPROVAL_WHY.stop_remote,
      APPROVAL_WHY.stop_outside,
      APPROVAL_WHY.stop_discard,
    ];
    expect(new Set(stops).size).toBe(4);
    for (const mode of [APPROVAL_WHY.mode_ask, APPROVAL_WHY.mode_accept_edits])
      expect(stops).not.toContain(mode);
  });
});
