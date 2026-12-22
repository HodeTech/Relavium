/**
 * What a person is told when saving or withdrawing the acceptance of `auto`'s risks does not go as planned ([ADR-0174](../../../../docs/decisions/0174-auto-acts-on-its-own-once-the-person-has-accepted-its-risks.md)
 * §3): the next step of a refused write follows its closed reason (a link is replaced, a changed file is tried again, anything else is checked for
 * being writable), a withdrawal says when the directory sync is unconfirmed, a fault AFTER a saved write never says "Not changed" (the record IS
 * written, so the person is told what stands), and an acceptance whose `auto` the chat refused says so. Through the real popup host on a manual
 * clock, over fakes whose every answer is the test's.
 */
import { AUTO_RISKS_VERSION } from '@relavium/shared';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  ACCEPTED_NOT_APPLIED_NOTICE,
  AUTO_RISKS_REFUSAL,
  AUTO_RISKS_WITHDRAWN_NOTICE,
  AUTO_RISKS_WITHDRAWN_UNCONFIRMED_NOTICE,
  type AutoRisksWriteResult,
} from '../chat/auto-risks-text.js';
import { createStartingModeRuntime } from '../chat/starting-mode.js';
import { loadResolvedConfig } from '../config/load.js';
import { preparePermissionState } from '../engine/tool-host/fs-native-metadata.js';
import { displayWidth } from '../render/tui/viewport.js';
import { autoRisksFake } from './auto-risks.test-support.js';
import {
  AUTO_RISKS_ROW_ID,
  openAutoRisksWithdrawal,
  type OperatorAutoRisksPort,
} from './auto-risks-settings.js';
import { CTRL } from './doctor.test-support.js';
import { POPUP_NOTICE_MAX_COLUMNS } from './geometry.js';
import { createOperatorSettingsPort } from './operator-settings-port.js';
import { openOperatorSettings } from './operator-settings-session.js';
import type { PopupWorkOwner } from './popup-work.js';
import {
  depth,
  errorOf,
  openMember,
  openUnaccepted,
  screen,
  toAcceptLine,
} from './risks-rig.test-support.js';
import type { ModeSettingsPort } from './settings-port.js';
import { DOWN, fakeModeMember, settingsRig } from './settings.test-support.js';

const FILE = '~/.relavium/config.toml';

/** The next-step sentence of each closed reason, as a person reads it. */
const NEXT_STEP = {
  symlink: `${FILE} is a link: replace it with a regular file, or edit the file it points to by hand.`,
  changed: `${FILE} changed while saving. Try again.`,
  unreadable: `${FILE} could not be read: fix or remove it, then try again.`,
  repository: `${FILE} belongs to this repository and is read-only here: use a file of your own with --config, or leave --config out.`,
  failed: `Try again, or check that ${FILE} is writable.`,
} as const;

const REASONS = [
  ['a symbolic link', AUTO_RISKS_REFUSAL.symlink, NEXT_STEP.symlink],
  ['a file that changed while saving', AUTO_RISKS_REFUSAL.changed, NEXT_STEP.changed],
  ['a config that could not be read', AUTO_RISKS_REFUSAL.unreadable, NEXT_STEP.unreadable],
  ['a repository file chosen with --config', AUTO_RISKS_REFUSAL.repository, NEXT_STEP.repository],
  ['a write that failed', AUTO_RISKS_REFUSAL.failed, NEXT_STEP.failed],
] as const;

/** The withdrawal's short line open as a child of a parent popup (the `/settings` list in the product), its frame seen and settled. */
function openWithdrawal(
  port: Partial<OperatorAutoRisksPort> & Pick<OperatorAutoRisksPort, 'withdraw'>,
  settled: () => void = () => undefined,
) {
  const r = settingsRig();
  const owner: PopupWorkOwner = { enter: (operation) => operation(), failure: vi.fn() };
  const parent = r.host.openForUser({
    id: 'settings',
    title: '/settings',
    origin: 'home',
    steps: [{ name: 'Settings', content: { kind: 'report', lines: ['the settings list'] } }],
  });
  if (!parent.opened) throw new Error('the parent popup did not open');
  r.settle();
  const child = openAutoRisksWithdrawal({
    parent: parent.context,
    origin: 'home',
    port: { accepted: () => true, stored: () => 1, ...port },
    file: FILE,
    workOwner: owner,
    announce: (text) => r.announced.push(text),
    settled,
  });
  expect(child.opened).toBe(true);
  r.settle();
  return { ...r, owner };
}

const SAVED: AutoRisksWriteResult = { kind: 'saved', durability: 'confirmed' };

describe('a refused write names the next step of its own reason', () => {
  it.each(REASONS)(
    'accepting: %s says what to do about it, and not the sentence of another reason',
    (_label, reason, next) => {
      const r = openUnaccepted({
        current: 'ask',
        startup: 'ask',
        risks: { result: { kind: 'refused', reason } },
      });
      toAcceptLine(r);
      r.press('y', CTRL);
      expect(r.risks.writes()).toBe(1);
      expect(r.fake.applied).toEqual([]);
      expect(errorOf(r)).toEqual({
        kind: 'error',
        what: `Not changed: your acceptance could not be saved (${reason}).`,
        next,
      });
    },
  );

  it.each(REASONS)(
    'withdrawing: %s says what to do about it, and not the sentence of another reason',
    (_label, reason, next) => {
      const withdraw = vi.fn((): AutoRisksWriteResult => ({ kind: 'refused', reason }));
      const r = openWithdrawal({ withdraw });
      r.press('y', CTRL);
      expect(withdraw).toHaveBeenCalledTimes(1);
      expect(errorOf(r)).toEqual({
        kind: 'error',
        what: `Not changed: the withdrawal could not be saved (${reason}).`,
        next,
      });
      expect(r.announced).toEqual([]);
    },
  );
});

describe('a withdrawal that was published', () => {
  it('confirmed: says the chats in auto will ask, and nothing about the disk', () => {
    const r = openWithdrawal({ withdraw: () => SAVED });
    r.press('y', CTRL);
    expect(r.announced).toEqual([AUTO_RISKS_WITHDRAWN_NOTICE]);
    expect(r.announced.join(' ')).not.toContain('not confirmed on disk');
  });

  it('unconfirmed (the directory sync could not be confirmed): says so, so the person knows a crash could bring the acceptance back', () => {
    const r = openWithdrawal({ withdraw: () => ({ kind: 'saved', durability: 'unconfirmed' }) });
    r.press('y', CTRL);
    expect(r.announced).toEqual([AUTO_RISKS_WITHDRAWN_UNCONFIRMED_NOTICE]);
    expect(r.announced.join(' ')).toContain('not confirmed on disk');
  });
});

describe('a fault after the write is never "Not changed"', () => {
  /** A chat's `/mode` over a member whose setter faults: the acceptance is written, THEN `auto` is applied to this chat. */
  function openWhereApplyFaults() {
    const risks = autoRisksFake({ accepted: false });
    const member: ModeSettingsPort = {
      scope: 'chat',
      current: () => 'ask',
      startup: () => 'ask',
      apply: () => {
        throw new Error('the mode setter broke');
      },
      saveStartupDefault: () => Promise.resolve({ kind: 'said' }),
      autoRisks: risks,
    };
    return { ...openMember(member), risks };
  }

  it('accepting: the acceptance is written, the mode setter faults, and the person is told what stands, with no "Not changed" anywhere', () => {
    const r = openWhereApplyFaults();
    toAcceptLine(r);
    r.press('y', CTRL);
    expect(r.risks.writes()).toBe(1);
    expect(r.announced).toEqual([ACCEPTED_NOT_APPLIED_NOTICE]);
    expect(r.announced.join(' ')).not.toContain('Not changed');
    expect(screen(r)).not.toContain('Not changed');
    expect(r.owner.failure).toHaveBeenCalledTimes(1); // the fault itself goes to the owner
  });

  it('accepting: a fault BEFORE the write is "Not changed", and nothing is announced as accepted', () => {
    const fake = fakeModeMember({ autoAccepted: false, current: 'ask', startup: 'ask' });
    const risks = {
      ...autoRisksFake({ accepted: false }),
      accept: (): AutoRisksWriteResult => {
        throw new Error('the closed setter broke');
      },
    };
    const r = openMember({ ...fake.member, autoRisks: risks });
    toAcceptLine(r);
    r.press('y', CTRL);
    expect(errorOf(r)).toEqual({
      kind: 'error',
      what: 'Not changed: your acceptance could not be saved.',
      next: NEXT_STEP.failed,
    });
    expect(r.announced).toEqual([]);
    expect(fake.applied).toEqual([]);
  });

  it.each([
    ['the chat in front moving to ask', 'afterWithdrawn'],
    ['the parent reading its rows again', 'settled'],
  ] as const)(
    'withdrawing: the record is gone, %s faults, and the person is told it was withdrawn, with no "Not changed"',
    (_label, faulting) => {
      const broke = (): never => {
        throw new Error('the host broke');
      };
      const r = openWithdrawal(
        {
          withdraw: () => SAVED,
          ...(faulting === 'afterWithdrawn' ? { afterWithdrawn: broke } : {}),
        },
        faulting === 'settled' ? broke : undefined,
      );
      r.press('y', CTRL);
      expect(r.announced).toEqual([AUTO_RISKS_WITHDRAWN_NOTICE]);
      expect(errorOf(r)).toBeUndefined();
      expect(screen(r)).not.toContain('Not changed');
      expect(r.owner.failure).toHaveBeenCalledTimes(1);
    },
  );

  it('withdrawing: a fault BEFORE the record was removed is "Not changed", and nothing is announced as withdrawn', () => {
    const r = openWithdrawal({
      withdraw: () => {
        throw new Error('the closed setter broke');
      },
    });
    r.press('y', CTRL);
    expect(errorOf(r)).toEqual({
      kind: 'error',
      what: 'Not changed: the withdrawal could not be saved.',
      next: NEXT_STEP.failed,
    });
    expect(r.announced).toEqual([]);
  });
});

describe('an acceptance whose `auto` the chat refused', () => {
  it('is written, and the person is told it was accepted and auto was not applied', () => {
    const r = openUnaccepted({ current: 'ask', startup: 'ask', accepts: false });
    toAcceptLine(r);
    r.press('y', CTRL);
    expect(r.risks.writes()).toBe(1);
    expect(r.fake.applied).toEqual(['auto']);
    expect(r.fake.mode()).toBe('ask');
    expect(depth(r)).toBe(0);
    expect(r.announced.at(-1)).toBe(ACCEPTED_NOT_APPLIED_NOTICE);
  });

  it('when the chat applies auto the person is not told it was refused', () => {
    const r = openUnaccepted({ current: 'ask', startup: 'ask' });
    toAcceptLine(r);
    r.press('y', CTRL);
    expect(r.fake.mode()).toBe('auto');
    expect(r.announced).not.toContain(ACCEPTED_NOT_APPLIED_NOTICE);
  });
});

describe('a withdrawal whose follow-ups fault closes its own popup first', () => {
  /** The parent is one popup deep, so "closed" is the depth the parent had before the withdrawal's child opened. */
  const PARENT_DEPTH = 1;
  const broke = (): never => {
    throw new Error('the host broke');
  };
  const DURABILITY = [
    { durability: 'confirmed', notice: AUTO_RISKS_WITHDRAWN_NOTICE },
    { durability: 'unconfirmed', notice: AUTO_RISKS_WITHDRAWN_UNCONFIRMED_NOTICE },
  ] as const;
  const FOLLOW_UPS = [
    { label: 'the parent reading its rows again', faulting: 'settled' },
    { label: 'the chat in front moving to ask', faulting: 'afterWithdrawn' },
  ] as const;

  it.each(FOLLOW_UPS.flatMap((followUp) => DURABILITY.map((form) => ({ ...followUp, ...form }))))(
    '$label faults after a $durability write: the popup is closed, and the person is told the withdrawal in its $durability form, never "Not changed"',
    ({ faulting, durability, notice }) => {
      const r = openWithdrawal(
        {
          withdraw: () => ({ kind: 'saved', durability }),
          ...(faulting === 'afterWithdrawn' ? { afterWithdrawn: broke } : {}),
        },
        faulting === 'settled' ? broke : undefined,
      );
      expect(depth(r), 'the withdrawal is on screen over its parent').toBe(PARENT_DEPTH + 1);
      r.press('y', CTRL);
      expect(depth(r)).toBe(PARENT_DEPTH);
      expect(r.announced).toEqual([notice]);
      expect(r.announced.join(' ')).not.toContain('Not changed');
      expect(r.owner.failure).toHaveBeenCalledTimes(1); // the fault itself goes to the owner
    },
  );

  it('when nothing faults the popup closes the same way, once, and the parent read its rows once (the control of the cases above)', () => {
    const settled = vi.fn();
    const afterWithdrawn = vi.fn();
    const r = openWithdrawal({ withdraw: () => SAVED, afterWithdrawn }, settled);
    r.press('y', CTRL);
    expect(depth(r)).toBe(PARENT_DEPTH);
    expect(settled).toHaveBeenCalledTimes(1);
    expect(afterWithdrawn).toHaveBeenCalledTimes(1);
    expect(r.announced).toEqual([AUTO_RISKS_WITHDRAWN_NOTICE]);
    expect(r.owner.failure).not.toHaveBeenCalled();
  });
});

describe('an unconfirmed withdrawal through the real `/settings` list', () => {
  let home: string;
  beforeAll(preparePermissionState);
  beforeEach(() => {
    home = mkdtempSync(join(tmpdir(), 'relavium-auto-risks-failures-'));
    mkdirSync(join(home, 'project'));
    mkdirSync(join(home, '.relavium'));
    writeFileSync(
      join(home, '.relavium', 'config.toml'),
      `[preferences]\nauto_risks_accepted = ${String(AUTO_RISKS_VERSION)}\n`,
    );
  });
  afterEach(() => rmSync(home, { force: true, recursive: true }));

  /** `/settings` on the Models section over the real port; the closed setter really removes the key, then reports the directory sync as unconfirmed. */
  function openList(durability: 'confirmed' | 'unconfirmed') {
    const cwd = join(home, 'project');
    const state = settingsRig();
    const runtime = createStartingModeRuntime(loadResolvedConfig({ cwd, home }), true);
    const afterWithdrawn = vi.fn();
    const real = createOperatorSettingsPort(
      runtime,
      cwd,
      { configPath: undefined },
      () => {},
      afterWithdrawn,
    );
    const risks = real.autoRisks;
    if (risks === undefined) throw new Error('the real port carries the acceptance');
    const port = {
      ...real,
      autoRisks: {
        ...risks,
        withdraw: (): AutoRisksWriteResult => {
          const result = risks.withdraw();
          return result.kind === 'saved' ? { kind: 'saved', durability } : result;
        },
      },
    };
    const opened = openOperatorSettings(
      {
        host: state.host,
        port: { surface: 'home', operator: port, announce: (text) => state.announced.push(text) },
        command: 'operator',
        section: 'safeguards',
        origin: 'home',
      },
      port,
    );
    expect(opened.opened).toBe(true);
    const key = (input: string, event: Parameters<typeof state.press>[1] = {}) => {
      state.settle();
      state.press(input, event);
    };
    for (let i = 0; i < 30 && state.rows().highlighted !== AUTO_RISKS_ROW_ID; i += 1) key('', DOWN);
    expect(state.rows().highlighted).toBe(AUTO_RISKS_ROW_ID);
    return { ...state, key, afterWithdrawn, runtime };
  }

  it('the host is told it was not confirmed on disk, in the words that survive the notification channel', () => {
    const t = openList('unconfirmed');
    t.key('d');
    expect(depth(t)).toBe(2); // the withdrawal's line is over the list
    t.key('y', CTRL);
    expect(readFileSync(join(home, '.relavium', 'config.toml'), 'utf8')).not.toContain(
      'auto_risks_accepted',
    );
    expect(t.announced).toEqual([AUTO_RISKS_WITHDRAWN_UNCONFIRMED_NOTICE]);
    const [said] = t.announced;
    const phrase = 'not confirmed on disk';
    const end = (said?.indexOf(phrase) ?? -1) + phrase.length;
    expect(end, 'the notice says it').toBeGreaterThanOrEqual(phrase.length);
    // Cut at the channel's width, as the popup's legend row cuts it, the person still reads that the disk did not confirm it.
    expect(displayWidth(said?.slice(0, end) ?? '')).toBeLessThanOrEqual(POPUP_NOTICE_MAX_COLUMNS);
    expect(displayWidth(said ?? '')).toBeLessThanOrEqual(POPUP_NOTICE_MAX_COLUMNS);
    // The popup closed over the list, which read its rows again: the row says what stands now.
    expect(depth(t)).toBe(1);
    expect(t.rows().all).toContain('Auto mode risks not accepted');
    expect(t.afterWithdrawn).toHaveBeenCalledTimes(1);
  });

  it('a confirmed withdrawal says nothing about the disk (the control of the case above)', () => {
    const t = openList('confirmed');
    t.key('d');
    t.key('y', CTRL);
    expect(t.announced).toEqual([AUTO_RISKS_WITHDRAWN_NOTICE]);
    expect(t.announced.join(' ')).not.toContain('not confirmed on disk');
  });
});
