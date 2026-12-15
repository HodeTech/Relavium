/**
 * The live acceptance of `auto`'s risks ([ADR-0174](../../../../docs/decisions/0174-auto-acts-on-its-own-once-the-person-has-accepted-its-risks.md)
 * §3): an in-process value read on every confirm call (no I/O), re-read from the operator's file before a turn, and FAIL CLOSED: a read that throws
 * is not an acceptance.
 */
import { describe, expect, it } from 'vitest';

import { AUTO_RISKS_VERSION } from '@relavium/shared';

import { AUTO_NEVER_ACCEPTED, createAutoAcceptance, versionOf } from './auto-acceptance.js';

describe('createAutoAcceptance', () => {
  it('starts from what the first strict load saw: the current version, or more, is accepted; none, zero or a malformed value is not', () => {
    for (const [initial, accepted] of [
      [1, false],
      [AUTO_RISKS_VERSION + 1, true],
      [AUTO_RISKS_VERSION, true],
      [3, false],
      [2, false],
      [undefined, false],
      [0, false],
      [-1, false],
      [1.5, false],
      ['1', false],
      [null, false],
      [Number.NaN, false],
    ] as const)
      expect(
        createAutoAcceptance({ initial, read: () => initial }).accepted(),
        String(initial),
      ).toBe(accepted);
  });

  it('`accepted()` does no I/O: only `reread()` asks the file', () => {
    let reads = 0;
    const acceptance = createAutoAcceptance({
      initial: AUTO_RISKS_VERSION,
      read: () => {
        reads += 1;
        return 1;
      },
    });
    for (let i = 0; i < 5; i += 1) acceptance.accepted();
    expect(reads).toBe(0);
    acceptance.reread();
    expect(reads).toBe(1);
  });

  it('`reread()` follows the file: a withdrawal elsewhere narrows the live value, an acceptance elsewhere widens it', () => {
    let stored: unknown = AUTO_RISKS_VERSION;
    const acceptance = createAutoAcceptance({ initial: AUTO_RISKS_VERSION, read: () => stored });
    stored = undefined;
    expect(acceptance.reread()).toBe(false);
    expect(acceptance.accepted()).toBe(false);
    expect(acceptance.stored()).toBeUndefined();
    stored = AUTO_RISKS_VERSION;
    expect(acceptance.reread()).toBe(true);
    expect(acceptance.stored()).toBe(AUTO_RISKS_VERSION);
  });

  it('a read that throws is NOT accepted (fail closed), whatever was accepted before', () => {
    const acceptance = createAutoAcceptance({
      initial: AUTO_RISKS_VERSION,
      read: () => {
        throw new Error('the file is unreadable');
      },
    });
    expect(acceptance.accepted()).toBe(true);
    expect(acceptance.reread()).toBe(false);
    expect(acceptance.accepted()).toBe(false);
  });

  it('a strict load that saw a value (`observe`) and a write in this process (`recordAccepted`, `recordWithdrawn`) move the live value at once', () => {
    const acceptance = createAutoAcceptance({ initial: undefined, read: () => undefined });
    expect(acceptance.accepted()).toBe(false);
    acceptance.recordAccepted();
    expect(acceptance.accepted()).toBe(true);
    expect(acceptance.stored()).toBe(AUTO_RISKS_VERSION);
    acceptance.recordWithdrawn();
    expect(acceptance.accepted()).toBe(false);
    expect(acceptance.stored()).toBeUndefined();
    acceptance.observe(AUTO_RISKS_VERSION);
    expect(acceptance.accepted()).toBe(true);
    acceptance.observe(undefined);
    expect(acceptance.accepted()).toBe(false);
  });

  it('a read that failed once is not blamed again: a later read that finds the key absent says the record is gone, not that it could not be read', () => {
    let stored: unknown = new Error('the file is unreadable');
    const acceptance = createAutoAcceptance({
      initial: AUTO_RISKS_VERSION,
      read: () => {
        if (stored instanceof Error) throw stored;
        return stored;
      },
    });
    expect(acceptance.reread()).toBe(false);
    expect(acceptance.readFailed()).toBe(true);
    stored = undefined; // the file is readable again and holds no record
    expect(acceptance.reread()).toBe(false);
    expect(acceptance.readFailed()).toBe(false);
  });

  it('accepting here never lowers a newer build’s record this process has seen, and with none stored records the current version', () => {
    // Use a newer build’s record.
    let stored: unknown = AUTO_RISKS_VERSION + 1;
    const newer = createAutoAcceptance({ initial: undefined, read: () => stored });
    expect(newer.reread()).toBe(true);
    expect(newer.stored()).toBe(AUTO_RISKS_VERSION + 1);
    newer.recordAccepted();
    expect(newer.stored(), 'the newer record stays').toBe(AUTO_RISKS_VERSION + 1);
    expect(newer.accepted()).toBe(true);

    stored = undefined;
    const none = createAutoAcceptance({ initial: undefined, read: () => stored });
    none.recordAccepted();
    expect(none.stored()).toBe(AUTO_RISKS_VERSION);
    expect(none.accepted()).toBe(true);
  });

  it('the stored version is kept apart from whether it is accepted', () => {
    expect(versionOf(1)).toBe(1);
    expect(versionOf(7)).toBe(7);
    for (const bad of [0, -3, 2.5, '1', null, undefined, Number.NaN])
      expect(versionOf(bad), String(bad)).toBeUndefined();
  });
});

describe('AUTO_NEVER_ACCEPTED', () => {
  it('never accepts and cannot be made to: a host that cannot ask a person has no auto', () => {
    expect(AUTO_NEVER_ACCEPTED.accepted()).toBe(false);
    AUTO_NEVER_ACCEPTED.recordAccepted();
    AUTO_NEVER_ACCEPTED.observe(1);
    expect(AUTO_NEVER_ACCEPTED.accepted()).toBe(false);
    expect(AUTO_NEVER_ACCEPTED.reread()).toBe(false);
    expect(AUTO_NEVER_ACCEPTED.stored()).toBeUndefined();
  });
});
