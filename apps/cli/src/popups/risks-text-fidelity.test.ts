/**
 * What a person reads and answers in `Risks` is exactly what they accept ([ADR-0174](../../../../docs/decisions/0174-auto-acts-on-its-own-once-the-person-has-accepted-its-risks.md)
 * §3): the popup's wrapped lines say the closed text word for word at every width a popup can be, and the one line that answers it holds its answer
 * to the chord (`Ctrl+Y`, after the line was seen and settled): an early `Ctrl+Y`, a plain `Enter` or a plain `y` writes nothing.
 */
import { describe, expect, it } from 'vitest';

import { autoRisksCanonicalText } from '../chat/auto-risks-text.js';
import { glyph } from '../render/tui/glyphs.js';
import { CTRL } from './doctor.test-support.js';
import { currentStep } from './popup-reducer.js';
import { risksReportLines } from './risks-session.js';
import {
  chooseAuto,
  depth,
  notice,
  openUnaccepted,
  readToTheEnd,
  stepName,
  toAcceptLine,
  type Rig,
} from './risks-rig.test-support.js';
import { ENTER } from './settings.test-support.js';

const normalised = (text: string): string => text.replace(/\s+/gu, ' ').trim();

describe('the text on screen is the canonical text', () => {
  it.each([30, 40, 60, 76, 100])(
    'at %d columns every word of every risk and every hard stop is there, in order, and nothing is cut',
    (columns) => {
      const drawn = risksReportLines(undefined, undefined, columns)
        .join(' ')
        .split(glyph('bullet'))
        .join('-');
      expect(normalised(drawn)).toBe(normalised(autoRisksCanonicalText()));
    },
  );
});

describe('the line that answers the acceptance', () => {
  it('is a confirmation held to the chord, offered once the line is on screen', () => {
    const r = openUnaccepted({ current: 'ask', startup: 'ask' });
    toAcceptLine(r);
    const frame = r.host.getSnapshot().frame;
    if (frame === undefined) throw new Error('no popup is open');
    const step = currentStep(frame).spec;
    expect(step.name).toBe('Accept');
    expect(step.holds).toBe('chord');
    expect(step.chordOnDemand).toBe(true);
    expect(frame.spec.steps[0]?.holds).toBeUndefined(); // the text itself answers nothing
  });

  it('a deliberate `Ctrl+Y` on the settled line writes the record once (the control of the cases below)', () => {
    const r = openUnaccepted({ current: 'ask', startup: 'ask' });
    toAcceptLine(r);
    r.press('y', CTRL);
    expect(r.risks.writes()).toBe(1);
    expect(r.fake.applied).toEqual(['auto']);
  });

  /** The line is on screen but the answer is early, or is not the chord: the person typed ahead, or held a key. */
  const EARLY = [
    [
      'a `Ctrl+Y` before the line was drawn',
      (r: Rig) => {
        r.press('', ENTER); // the text read to its end: the line is set and armed, but no frame of it was seen yet
        r.press('y', CTRL);
      },
    ],
    [
      'a `Ctrl+Y` the moment the line was drawn (inside its settle time)',
      (r: Rig) => {
        r.press('', ENTER);
        r.host.shown(r.host.getSnapshot());
        r.press('y', CTRL);
      },
    ],
    [
      'a plain `y` on the settled line',
      (r: Rig) => {
        r.press('', ENTER);
        r.settle();
        r.press('y', {});
      },
    ],
    [
      'a plain `Enter` on the settled line',
      (r: Rig) => {
        r.press('', ENTER);
        r.settle();
        r.press('', ENTER);
      },
    ],
    [
      'a `Ctrl+Y` on the text itself, before the line was asked for',
      (r: Rig) => {
        r.press('y', CTRL);
      },
    ],
  ] as const;

  it.each(EARLY)('%s writes nothing and applies nothing', (_label, act) => {
    const r = openUnaccepted({ current: 'ask', startup: 'ask' });
    chooseAuto(r);
    readToTheEnd(r);
    act(r);
    expect(r.risks.writes()).toBe(0);
    expect(r.fake.applied).toEqual([]);
    expect(r.fake.mode()).toBe('ask');
    expect(depth(r)).toBe(2); // the person is still in the popup, nothing was accepted
  });

  it('a terminal shrunk below the floor while the line is up closes the popup unanswered: nothing is left pending behind the notice', () => {
    const r = openUnaccepted({ current: 'ask', startup: 'ask' });
    toAcceptLine(r);
    r.host.resized(79, 24);
    expect(depth(r)).toBe(0);
    expect(r.risks.writes()).toBe(0);
    expect(r.fake.applied).toEqual([]);
  });

  it('the same shrink while only the text is up leaves it open: the text answers nothing, so nothing is pending', () => {
    const r = openUnaccepted({ current: 'ask', startup: 'ask' });
    chooseAuto(r);
    readToTheEnd(r);
    r.host.resized(79, 24);
    expect(depth(r)).toBe(2);
  });

  it('an early `Ctrl+Y` says nothing was saved, rather than staying silent', () => {
    const r = openUnaccepted({ current: 'ask', startup: 'ask' });
    chooseAuto(r);
    readToTheEnd(r);
    r.press('', ENTER);
    r.press('y', CTRL);
    expect(notice(r)).toMatch(/^Nothing saved: /u);
    expect(stepName(r)).toBe('Risks'); // the refused line is disarmed: the person is back on the text, with nothing accepted
    expect(r.risks.writes()).toBe(0);
  });
});
