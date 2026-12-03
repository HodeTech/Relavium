/**
 * The routes to `Risks` that start from a startup default ([ADR-0174](../../../../docs/decisions/0174-auto-acts-on-its-own-once-the-person-has-accepted-its-risks.md)
 * §3): the bare Home whose saved default already is `auto` while the acceptance is missing (new chats start in `ask`, so `Enter` on that row offers
 * the text instead of saying the default is kept), and the typed `/mode auto` whose request for the text is honoured by the FIRST opening only, so a
 * step back from the startup confirmation does not bring the `use` route back over the list.
 */
import { describe, expect, it, vi } from 'vitest';

import { READ_WHOLE_TEXT_FIRST } from '../chat/auto-risks-text.js';
import { autoRisksFake } from './auto-risks.test-support.js';
import { currentStep } from './popup-reducer.js';
import { MODE_REVIEW_RISKS_VERB } from './mode-popup.js';
import {
  END,
  depth,
  notice,
  openMember,
  openUnaccepted,
  readToTheEnd,
  spec,
  stepName,
  type Rig,
} from './risks-rig.test-support.js';
import { ENTER, ESC, fakeModeMember } from './settings.test-support.js';

/** What `Enter` says on the `auto` row of the list on screen. */
function enterVerbOfAuto(r: Rig): string | false | undefined {
  const frame = r.host.getSnapshot().frame;
  if (frame === undefined) return undefined;
  const { content } = currentStep(frame).state;
  if (content.kind !== 'list') return undefined;
  return content.rows.find((row) => row.id === 'auto')?.enterVerb;
}

describe('the bare Home whose startup default is already `auto` without the acceptance', () => {
  it('the list opens on `auto`, says `review risks`, and `Enter` opens the text over it: it does not say the default is kept, and nothing is written', () => {
    const r = openUnaccepted({ scope: 'home', startup: 'auto' });
    expect(r.rows().highlighted).toBe('auto');
    expect(enterVerbOfAuto(r)).toBe(MODE_REVIEW_RISKS_VERB);
    r.press('', ENTER);
    expect(spec(r)?.id).toBe('risks');
    expect(depth(r)).toBe(2); // the list stays open under it
    expect(spec(r)?.steps).toHaveLength(1); // the startup route: the text alone, no confirmation line of its own
    expect(r.announced).toEqual([]);
    expect(r.fake.saved).toEqual([]);
    expect(r.risks.writes()).toBe(0);
  });

  it('once the whole text is read, `Enter` hands the popup to the startup flow with the acceptance asked for, and this popup writes nothing', async () => {
    const r = openUnaccepted({ scope: 'home', startup: 'auto' });
    r.press('', ENTER);
    r.settle();
    r.press('', ENTER);
    expect(notice(r)).toBe(READ_WHOLE_TEXT_FIRST);
    expect(r.fake.saved).toEqual([]);
    readToTheEnd(r);
    r.press('', ENTER);
    await vi.waitFor(() => expect(r.fake.saved).toEqual(['auto']));
    expect(r.fake.acceptedWithSave).toEqual([true]); // saveStartupDefault('auto', true): the card writes both keys
    expect(r.risks.writes()).toBe(0);
    expect(depth(r)).toBe(0);
  });

  it('`Esc` on the text goes back to the list and saves nothing', () => {
    const r = openUnaccepted({ scope: 'home', startup: 'auto' });
    r.press('', ENTER);
    r.settle();
    r.press('', ESC);
    expect(depth(r)).toBe(1);
    expect(spec(r)?.id).toBe('mode');
    expect(r.fake.saved).toEqual([]);
    expect(r.announced).toEqual([]);
  });

  it('with the acceptance given, `Enter` on that row keeps: one notification, no text, nothing saved', () => {
    const r = openUnaccepted({ scope: 'home', startup: 'auto', risks: { accepted: true } });
    expect(enterVerbOfAuto(r)).toBe('keep');
    r.press('', ENTER);
    expect(depth(r)).toBe(0);
    expect(r.announced).toEqual(['Startup default is already auto']);
    expect(r.fake.saved).toEqual([]);
  });
});

describe('a typed `/mode auto` that was stepped back from the startup confirmation', () => {
  /** A chat's `/mode` opened as the typed `/mode auto` opens it (`risksFirst`), its startup confirmation answering `outcome`. */
  function openTyped(outcome: NonNullable<Parameters<typeof fakeModeMember>[0]['outcome']>) {
    const fake = fakeModeMember({
      autoAccepted: false,
      current: 'ask',
      startup: 'ask',
      outcome,
    });
    const risks = autoRisksFake({ accepted: false });
    const r = openMember({ ...fake.member, autoRisks: risks }, { risksFirst: true });
    return { ...r, fake, risks };
  }

  it('the typed line opens the `use` route over the list; `Esc`, `[s]` on auto and the whole text hand over; stepping back from the card returns to the startup text, not the `use` route', async () => {
    const r = openTyped({ kind: 'back' });
    // The typed `/mode auto`: the text with its confirmation line, over the list.
    expect(spec(r)?.id).toBe('risks');
    expect(spec(r)?.steps.map((step) => step.name)).toEqual(['Risks', 'Accept']);
    r.press('', { escape: true });
    r.settle();
    expect(depth(r)).toBe(1);
    expect(spec(r)?.id).toBe('mode');

    // `[s]` on auto: the startup route (the text alone), read, handed over; the confirmation answers `back`.
    r.press('', END);
    r.press('s', {});
    r.settle();
    expect(spec(r)?.steps.map((step) => step.name)).toEqual(['Risks']);
    readToTheEnd(r);
    r.press('', ENTER);
    await vi.waitFor(() => expect(r.fake.saved).toEqual(['auto']));
    await vi.waitFor(() => expect(spec(r)?.id).toBe('risks'));

    // The reopened list carries the startup text over it, once: never the `use` route (two steps, a Ctrl+Y line that applies auto here).
    expect(depth(r)).toBe(2);
    expect(spec(r)?.steps.map((step) => step.name)).toEqual(['Risks']);
    expect(stepName(r)).toBe('Risks');
    expect(r.risks.writes()).toBe(0);
    expect(r.fake.applied).toEqual([]);

    // `Esc` returns to the list, and the list is what is visible: its own popup, not a second text.
    r.settle();
    r.press('', ESC);
    expect(depth(r)).toBe(1);
    expect(spec(r)?.id).toBe('mode');
    expect(r.fake.acceptedWithSave).toEqual([true]);
  });

  it('a step back that carried no acceptance reopens the plain list: the typed request is spent', async () => {
    const r = openTyped({ kind: 'back' });
    r.press('', { escape: true });
    r.settle();
    // `[s]` on `plan`: no acceptance is involved, the confirmation answers `back`.
    r.press('', { downArrow: true });
    r.press('s', {});
    await vi.waitFor(() => expect(r.fake.saved).toEqual(['plan']));
    await vi.waitFor(() => expect(spec(r)?.id).toBe('mode'));
    expect(depth(r)).toBe(1);
    expect(r.fake.acceptedWithSave).toEqual([false]);
  });
});
