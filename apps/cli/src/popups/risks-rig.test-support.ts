/**
 * Test support for the `Risks` popup ([ADR-0174](../../../../docs/decisions/0174-auto-acts-on-its-own-once-the-person-has-accepted-its-risks.md)
 * §3): the settings rig with `/mode` open over a member whose risks are not accepted, and the keys and reads every test of the acceptance routes
 * repeats (choose `auto`, read the text to its last line, what the step on screen says). Nothing here reaches a disk or a session.
 */
import { expect, vi } from 'vitest';

import { autoRisksFake } from './auto-risks.test-support.js';
import type { PopupContent } from './frame-model.js';
import { currentStep } from './popup-reducer.js';
import type { PopupWorkOwner } from './popup-work.js';
import type { ModeSettingsPort, SettingsOpenRequest } from './settings-port.js';
import { ENTER, fakeModeMember, settingsRig } from './settings.test-support.js';

export const END = { end: true } as const;

/** What a test needs of the rig to press keys and read the host. */
export type RisksRig = Pick<ReturnType<typeof settingsRig>, 'host' | 'press' | 'settle'>;

/** The rig with `/mode` open over `member`, its frame seen and settled; the work owner runs its work at once and records a fault. */
export function openMember(
  member: ModeSettingsPort,
  /** What the typed line asked for: `risksFirst` is a typed `/mode auto` without the acceptance. */
  extra: Pick<SettingsOpenRequest, 'risksFirst'> = {},
) {
  const r = settingsRig();
  const owner: PopupWorkOwner = { enter: (operation) => operation(), failure: vi.fn() };
  const opened = r.open(
    { mode: member, workOwner: owner },
    'mode',
    member.scope === 'home' ? 'home' : 'standalone-chat',
    extra,
  );
  expect(opened.opened).toBe(true);
  r.settle();
  return { ...r, owner };
}

/** The rig with `/mode` open over a fake member whose risks are NOT accepted (unless `risks` says so), its frame seen and settled. */
export function openUnaccepted(
  options: Parameters<typeof fakeModeMember>[0] & {
    readonly risks?: Parameters<typeof autoRisksFake>[0];
  } = {},
) {
  const fake = fakeModeMember({ autoAccepted: false, ...options });
  const risks = autoRisksFake({ accepted: false, ...options.risks });
  const r = openMember({ ...fake.member, autoRisks: risks });
  return { ...r, fake, risks };
}

export type Rig = ReturnType<typeof openUnaccepted>;

/** The words of the step on screen: a report's lines, an error's two halves, or the content's kind. */
export const screen = (r: RisksRig): string => {
  const frame = r.host.getSnapshot().frame;
  if (frame === undefined) return '';
  const { content } = currentStep(frame).state;
  if (content.kind === 'report') return content.lines.join('\n');
  return content.kind === 'error' ? `${content.what}\n${content.next}` : content.kind;
};
/** The content of the step on screen when it is an error: what happened, and what to try. */
export const errorOf = (r: RisksRig): Extract<PopupContent, { kind: 'error' }> | undefined => {
  const frame = r.host.getSnapshot().frame;
  if (frame === undefined) return undefined;
  const { content } = currentStep(frame).state;
  return content.kind === 'error' ? content : undefined;
};
export const spec = (r: RisksRig) => r.host.getSnapshot().frame?.spec;
export const depth = (r: RisksRig): number => r.host.getSnapshot().depth;
export const notice = (r: RisksRig): string | undefined => r.host.getSnapshot().notice;
/** The name of the step on screen. */
export const stepName = (r: RisksRig): string | undefined => {
  const frame = r.host.getSnapshot().frame;
  return frame === undefined ? undefined : currentStep(frame).spec.name;
};

/** Highlight `auto` (the last row) and press `Enter`: `Risks` opens over the list. */
export function chooseAuto(r: RisksRig): void {
  r.press('', END);
  r.press('', ENTER);
  r.settle();
}

/** Read to the end of the text (every row seen on a frame that was shown). */
export function readToTheEnd(r: RisksRig): void {
  for (let i = 0; i < 12; i += 1) {
    r.press('', { pageDown: true });
    r.host.shown(r.host.getSnapshot());
  }
  r.settle();
}

/** From `auto` chosen: read the text, press `Enter`, and let the short line settle: the `Accept` step is on screen and its answer is open. */
export function toAcceptLine(r: RisksRig): void {
  chooseAuto(r);
  readToTheEnd(r);
  r.press('', ENTER);
  r.settle();
}
