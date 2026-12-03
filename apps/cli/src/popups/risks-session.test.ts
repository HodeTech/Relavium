/**
 * `Risks` ([ADR-0174](../../../../docs/decisions/0174-auto-acts-on-its-own-once-the-person-has-accepted-its-risks.md) §3): the text a person reads and
 * accepts before `auto` acts on its own, a child of the `/mode` popup. Through the real popup host on a manual clock (the opening guard's real
 * timings): the frames, the gate (the whole text first), the one confirmation line and what it writes, the failure that applies nothing, and every
 * step back that writes nothing.
 */
import { AUTO_RISKS_VERSION } from '@relavium/shared';
import { describe, expect, it, vi } from 'vitest';

import {
  AUTO_RISKS_TEXT,
  READ_WHOLE_TEXT_FIRST,
  acceptAndUseQuestion,
  textChangedLine,
} from '../chat/auto-risks-text.js';
import { autoRisksFake } from './auto-risks.test-support.js';
import { currentStep } from './popup-reducer.js';
import { type PopupWorkOwner } from './popup-work.js';
import { risksReportLines } from './risks-session.js';
import { DOWN, ENTER, ESC, fakeModeMember, settingsRig } from './settings.test-support.js';
import { CTRL } from './doctor.test-support.js';

const END = { end: true } as const;

/** The rig with `/mode` open over a fake chat member whose risks are NOT accepted, its frame seen and settled. */
function openUnaccepted(
  options: Parameters<typeof fakeModeMember>[0] & {
    readonly risks?: Parameters<typeof autoRisksFake>[0];
  } = {},
) {
  const r = settingsRig();
  const fake = fakeModeMember({ autoAccepted: false, ...options });
  const risks = autoRisksFake({ accepted: false, ...options.risks });
  const member = { ...fake.member, autoRisks: risks };
  const owner: PopupWorkOwner = { enter: (operation) => operation(), failure: vi.fn() };
  const opened = r.open(
    { mode: member, workOwner: owner },
    'mode',
    member.scope === 'home' ? 'home' : 'standalone-chat',
  );
  expect(opened.opened).toBe(true);
  r.settle();
  return { ...r, fake, risks, owner };
}

type Rig = ReturnType<typeof openUnaccepted>;

const screen = (r: Rig): string => {
  const frame = r.host.getSnapshot().frame;
  if (frame === undefined) return '';
  const { content } = currentStep(frame).state;
  if (content.kind === 'report') return content.lines.join('\n');
  return content.kind === 'error' ? `${content.what}\n${content.next}` : content.kind;
};
const spec = (r: Rig) => r.host.getSnapshot().frame?.spec;
const depth = (r: Rig): number => r.host.getSnapshot().depth;
const notice = (r: Rig): string | undefined => r.host.getSnapshot().notice;

/** Highlight `auto` (the last row) and press `Enter`: `Risks` opens over the list. */
function chooseAuto(r: Rig): void {
  r.press('', END);
  r.press('', ENTER);
  r.settle();
}

/** Read to the end of the text (every row seen on a frame that was shown). */
function readToTheEnd(r: Rig): void {
  for (let i = 0; i < 12; i += 1) {
    r.press('', { pageDown: true });
    r.host.shown(r.host.getSnapshot());
  }
  r.settle();
}

describe('the text (version 1)', () => {
  it('the report opens with the title, carries every risk and every hard stop, and ends with how to withdraw', () => {
    const lines = risksReportLines(undefined);
    expect(lines[0]).toBe(AUTO_RISKS_TEXT.title);
    const text = lines.join(' ');
    for (const item of [...AUTO_RISKS_TEXT.risks, ...AUTO_RISKS_TEXT.stops])
      expect(text.replace(/\s+/gu, ' ')).toContain(item.slice(0, 30));
    expect(lines.at(-1)).toBe(AUTO_RISKS_TEXT.closing);
  });

  it('an older stored version puts one line at the top saying the text changed; the current version and none do not', () => {
    expect(risksReportLines(undefined)[0]).toBe(AUTO_RISKS_TEXT.title);
    expect(risksReportLines(AUTO_RISKS_VERSION)[0]).toBe(AUTO_RISKS_TEXT.title);
    expect(risksReportLines(0)[0]).toBe(textChangedLine(0));
  });
});

describe('`Enter` on `auto` while its risks are not accepted', () => {
  it('opens Risks over the list (the popup stays open, nothing is applied or written) and the row says `review risks`', () => {
    const r = openUnaccepted({ current: 'ask', startup: 'ask' });
    r.press('', END);
    expect(r.host.getSnapshot().frame?.steps[0]?.content).toBeDefined();
    r.press('', ENTER);
    expect(depth(r)).toBe(2); // the list stays open under it
    expect(spec(r)?.id).toBe('risks');
    expect(r.fake.applied).toEqual([]);
    expect(r.risks.writes()).toBe(0);
  });

  it('`Enter` before the end answers `Read the whole text first.` and goes nowhere', () => {
    const r = openUnaccepted({ current: 'ask', startup: 'ask' });
    chooseAuto(r);
    r.press('', ENTER);
    expect(notice(r)).toBe(READ_WHOLE_TEXT_FIRST);
    expect(spec(r)?.id).toBe('risks');
    expect(currentStep(r.host.getSnapshot().frame!).spec.name).toBe('Risks');
  });

  it('once the text is read, `Enter` shows the short line; `Ctrl+Y` writes the record, THEN applies auto to this chat', () => {
    const r = openUnaccepted({ current: 'ask', startup: 'ask' });
    chooseAuto(r);
    readToTheEnd(r);
    r.press('', ENTER);
    r.settle();
    const frame = r.host.getSnapshot().frame!;
    expect(currentStep(frame).spec.name).toBe('Accept');
    expect(screen(r)).toContain(acceptAndUseQuestion());
    expect(screen(r)).toContain('Saving rewrites ~/.relavium/config.toml');
    expect(r.risks.writes()).toBe(0);
    r.press('y', CTRL);
    expect(r.risks.writes()).toBe(1);
    expect(r.fake.applied).toEqual(['auto']);
    expect(depth(r)).toBe(0);
  });

  it('a file that does not exist yet is not said to be rewritten', () => {
    const r = openUnaccepted({ current: 'ask', startup: 'ask', risks: { exists: false } });
    chooseAuto(r);
    readToTheEnd(r);
    r.press('', ENTER);
    r.settle();
    expect(screen(r)).toContain(acceptAndUseQuestion());
    expect(screen(r)).not.toContain('rewrites');
  });

  it('a save that fails applies nothing, names its closed reason, and the mode stays', () => {
    const r = openUnaccepted({
      current: 'ask',
      startup: 'ask',
      risks: { result: { kind: 'refused', reason: 'the write failed' } },
    });
    chooseAuto(r);
    readToTheEnd(r);
    r.press('', ENTER);
    r.settle();
    r.press('y', CTRL);
    expect(r.risks.writes()).toBe(1);
    expect(r.fake.applied).toEqual([]);
    expect(r.fake.mode()).toBe('ask');
    expect(depth(r)).toBe(2);
    expect(screen(r)).toContain(
      'Not changed: your acceptance could not be saved (the write failed).',
    );
  });

  it('`Esc` on the line goes back to the text and on the text back to the list; neither writes anything', () => {
    const r = openUnaccepted({ current: 'ask', startup: 'ask' });
    chooseAuto(r);
    readToTheEnd(r);
    r.press('', ENTER);
    r.settle();
    r.press('', ESC);
    expect(currentStep(r.host.getSnapshot().frame!).spec.name).toBe('Risks');
    r.press('', ESC);
    expect(depth(r)).toBe(1);
    expect(spec(r)?.id).toBe('mode');
    expect(r.risks.writes()).toBe(0);
    expect(r.fake.applied).toEqual([]);
  });

  it('with the current version accepted `Enter` applies auto at once, as before: no text, no line', () => {
    const r = openUnaccepted({ current: 'ask', startup: 'ask', risks: { accepted: true } });
    r.press('', END);
    r.press('', ENTER);
    expect(depth(r)).toBe(0);
    expect(r.fake.applied).toEqual(['auto']);
    expect(r.risks.writes()).toBe(0);
  });

  it('`Enter` on `auto` when it is already the mode in force keeps, without the text', () => {
    const r = openUnaccepted({ current: 'auto', startup: 'ask' });
    r.press('', ENTER);
    expect(depth(r)).toBe(0);
    expect(r.risks.writes()).toBe(0);
  });

  it('a mode that is not auto never opens the text', () => {
    const r = openUnaccepted({ current: 'ask', startup: 'ask' });
    r.press('', DOWN);
    r.press('', ENTER);
    expect(depth(r)).toBe(0);
    expect(r.fake.applied).toEqual(['plan']);
  });
});

describe('the startup default on `auto` (`[s]` in a chat, `Enter` on the Home)', () => {
  it('`[s]` opens Risks with no chord and nothing written; the whole text then hands over to the confirmation with the acceptance asked for', async () => {
    const r = openUnaccepted({ current: 'ask', startup: 'ask' });
    r.press('', END);
    r.press('s', {});
    r.settle();
    expect(spec(r)?.id).toBe('risks');
    expect(spec(r)?.steps).toHaveLength(1);
    r.press('', ENTER);
    expect(notice(r)).toBe(READ_WHOLE_TEXT_FIRST);
    readToTheEnd(r);
    r.press('', ENTER);
    await vi.waitFor(() => expect(r.fake.saved).toEqual(['auto']));
    expect(r.fake.acceptedWithSave).toEqual([true]);
    expect(r.risks.writes()).toBe(0); // the card's ONE publication writes both keys, not this popup
    expect(depth(r)).toBe(0);
  });

  it('the Home: `Enter` on auto opens Risks and then the confirmation; with the risks accepted it goes straight to the confirmation', async () => {
    const r = openUnaccepted({ scope: 'home', startup: 'ask' });
    r.press('', END);
    r.press('', ENTER);
    r.settle();
    expect(spec(r)?.id).toBe('risks');
    readToTheEnd(r);
    r.press('', ENTER);
    await vi.waitFor(() => expect(r.fake.saved).toEqual(['auto']));
    expect(r.fake.acceptedWithSave).toEqual([true]);
  });

  it('a step back from the confirmation returns to Risks, over the list, and writes nothing', async () => {
    const r = openUnaccepted({
      current: 'ask',
      startup: 'ask',
      outcome: { kind: 'back' },
    });
    r.press('', END);
    r.press('s', {});
    r.settle();
    readToTheEnd(r);
    r.press('', ENTER);
    await vi.waitFor(() => expect(r.fake.saved).toEqual(['auto']));
    await vi.waitFor(() => expect(spec(r)?.id).toBe('risks'));
    expect(depth(r)).toBe(2);
    expect(r.risks.writes()).toBe(0);
  });

  it('with the risks accepted `[s]` saves as before, with no acceptance asked for', async () => {
    const r = openUnaccepted({ current: 'ask', startup: 'ask', risks: { accepted: true } });
    r.press('', END);
    r.press('s', {});
    await vi.waitFor(() => expect(r.fake.saved).toEqual(['auto']));
    expect(r.fake.acceptedWithSave).toEqual([false]);
  });
});

describe('a typed `/mode auto` without the acceptance (risksFirst)', () => {
  function openTyped(options: Parameters<typeof fakeModeMember>[0] = {}) {
    const r = settingsRig();
    const fake = fakeModeMember({
      autoAccepted: false,
      current: 'ask',
      startup: 'ask',
      ...options,
    });
    const risks = autoRisksFake({ accepted: options.autoAccepted ?? false });
    const member = { ...fake.member, autoRisks: risks };
    const owner: PopupWorkOwner = { enter: (operation) => operation(), failure: vi.fn() };
    const opened = r.open({ mode: member, workOwner: owner }, 'mode', 'standalone-chat', {
      risksFirst: true,
    });
    expect(opened.opened).toBe(true);
    r.settle();
    return { ...r, fake, risks };
  }

  it('opens the one `/mode` popup with Risks already over its list, and applies nothing', () => {
    const r = openTyped();
    expect(r.host.getSnapshot().depth).toBe(2);
    expect(r.host.getSnapshot().frame?.spec.id).toBe('risks');
    expect(r.fake.applied).toEqual([]);
    expect(r.risks.writes()).toBe(0);
  });

  it('the whole text, then `Ctrl+Y`, writes the record and applies auto: the same steps as `Enter` on the row', () => {
    const r = openTyped();
    for (let i = 0; i < 12; i += 1) {
      r.press('', { pageDown: true });
      r.host.shown(r.host.getSnapshot());
    }
    r.settle();
    r.press('', ENTER);
    r.settle();
    r.press('y', CTRL);
    expect(r.risks.writes()).toBe(1);
    expect(r.fake.applied).toEqual(['auto']);
  });

  it('`Esc` goes back to the list and writes nothing', () => {
    const r = openTyped();
    r.press('', ESC);
    expect(r.host.getSnapshot().depth).toBe(1);
    expect(r.fake.applied).toEqual([]);
    expect(r.risks.writes()).toBe(0);
  });

  it('with the risks accepted, or `auto` already in force, the flag opens the plain list (the route never sets it then, and a stale flag must not open the text)', () => {
    for (const options of [{ autoAccepted: true }, { current: 'auto' as const }]) {
      const r = openTyped(options);
      expect(r.host.getSnapshot().depth, JSON.stringify(options)).toBe(1);
    }
  });
});
