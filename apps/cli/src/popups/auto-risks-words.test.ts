/**
 * The places where the acceptance of `auto`'s risks ([ADR-0174](../../../../docs/decisions/0174-auto-acts-on-its-own-once-the-person-has-accepted-its-risks.md)
 * §3) shows in the words of the settings popups: what `Enter` says on the `auto` row, the one confirmation that writes the acceptance with the
 * startup default, and the line `/permissions` draws under its mode note. Each is a pure function of its facts.
 */
import { AUTO_RISKS_VERSION } from '@relavium/shared';
import { describe, expect, it } from 'vitest';

import {
  acceptAndSaveStartupQuestion,
  acceptAndSaveWriterQuestion,
} from '../chat/auto-risks-text.js';
import { MODE_EFFECT } from '../chat/mode-effects.js';
import {
  CONFIRM_AUTO_LINE,
  confirmCard,
  confirmDetails,
  confirmWritesLine,
  splitConfirmMessage,
} from './mode-confirm.js';
import {
  MODE_KEEP_VERB,
  MODE_REVIEW_RISKS_VERB,
  MODE_SET_STARTUP_VERB,
  MODE_USE_VERB,
  modeEnterVerb,
} from './mode-popup.js';
import { autoRisksLine, permissionsContent } from './permissions-popup.js';
import type { PermissionsSnapshot } from '../permissions/chat-permissions.js';

const TARGET = '~/.relavium/config.toml';

describe('what `Enter` says on the `auto` row', () => {
  it('while the risks are not accepted it says `review risks`, in a chat and on the Home; any other mode keeps its own verb', () => {
    const chat = { surface: 'chat', current: 'ask', startup: 'ask', autoAccepted: false } as const;
    const home = { surface: 'home', startup: 'ask', autoAccepted: false } as const;
    expect(modeEnterVerb(chat, 'auto')).toBe(MODE_REVIEW_RISKS_VERB);
    expect(modeEnterVerb(home, 'auto')).toBe(MODE_REVIEW_RISKS_VERB);
    expect(modeEnterVerb(chat, 'plan')).toBe(MODE_USE_VERB);
    expect(modeEnterVerb(home, 'plan')).toBe(MODE_SET_STARTUP_VERB);
  });

  it('accepted, or not stated, it is the plain verb of the surface', () => {
    for (const autoAccepted of [true, undefined]) {
      const chat = { surface: 'chat', current: 'ask', startup: 'ask', autoAccepted } as const;
      const home = { surface: 'home', startup: 'ask', autoAccepted } as const;
      expect(modeEnterVerb(chat, 'auto')).toBe(MODE_USE_VERB);
      expect(modeEnterVerb(home, 'auto')).toBe(MODE_SET_STARTUP_VERB);
    }
  });

  it('the mode already in force keeps: nothing is changed, so no text is asked for', () => {
    const chat = { surface: 'chat', current: 'auto', startup: 'ask', autoAccepted: false } as const;
    expect(modeEnterVerb(chat, 'auto')).toBe(MODE_KEEP_VERB);
  });

  it('a startup default of auto keeps only while it is accepted: unaccepted, new chats start in ask, so the Home offers the text', () => {
    const accepted = { surface: 'home', startup: 'auto', autoAccepted: true } as const;
    const unaccepted = { surface: 'home', startup: 'auto', autoAccepted: false } as const;
    expect(modeEnterVerb(accepted, 'auto')).toBe(MODE_KEEP_VERB);
    expect(modeEnterVerb(unaccepted, 'auto')).toBe(MODE_REVIEW_RISKS_VERB);
  });
});

describe('the confirmation that writes the acceptance with the startup default', () => {
  const writerMessage = acceptAndSaveWriterQuestion();

  it('the writer’s acceptance question is understood: no risk sentence (the text was read), the acceptance flagged', () => {
    expect(splitConfirmMessage(writerMessage, 'auto')).toEqual({ accepting: true });
    expect(splitConfirmMessage(`${writerMessage} Project override selects ask.`, 'auto')).toEqual({
      accepting: true,
      override: 'Project override selects ask.',
    });
  });

  it('only for `auto`, and only in the writer’s own shape', () => {
    expect(splitConfirmMessage(writerMessage, 'plan')).toBeUndefined();
    expect(splitConfirmMessage(`${writerMessage}Extra`, 'auto')).toBeUndefined();
    // The old risk-sentence shape is still understood for a save that carries no acceptance.
    expect(
      splitConfirmMessage(
        `${MODE_EFFECT.auto.full} Save auto as the global startup default?`,
        'auto',
      ),
    ).toEqual({ risk: MODE_EFFECT.auto.full });
  });

  it('the card asks the person’s form of the question and names BOTH keys, which go out in one publication', () => {
    const facts = {
      target: TARGET,
      exists: true,
      mode: 'auto',
      parts: { accepting: true },
    } as const;
    const card = confirmCard(writerMessage, facts);
    expect(card.message).toBe(acceptAndSaveStartupQuestion());
    expect(card.details[0]).toBe(
      `Writes auto_risks_accepted = ${AUTO_RISKS_VERSION} and default_mode = auto.`,
    );
    expect(card.details).not.toContain(`Writes default_mode = auto for new chats.`);
    expect(card.details.join('\n')).not.toContain('Risk:');
  });

  it('a save with no acceptance keeps its own words (the control: the acceptance wording is not the default)', () => {
    expect(confirmWritesLine('auto')).toBe('Writes default_mode = auto for new chats.');
    expect(confirmWritesLine('auto', false)).toBe(confirmWritesLine('auto'));
    expect(confirmWritesLine('auto', true)).toContain('auto_risks_accepted');
    expect(confirmDetails({ target: TARGET, exists: true, mode: 'auto', parts: {} })).toContain(
      CONFIRM_AUTO_LINE,
    );
  });
});

describe('`/permissions` says whether `auto`’s risks are accepted', () => {
  // One approval, so the popup is a list (an empty chat has no rows to hang the line on and shows its own empty state).
  const snapshot: PermissionsSnapshot = { session: [{ argv: ['npm', 'test'], text: 'npm test' }] };
  const lineOf = (autoAccepted: boolean | undefined): string => {
    const content = permissionsContent(snapshot, 'ask', undefined, undefined, autoAccepted);
    if (content.kind !== 'list') throw new Error(`a list, not ${content.kind}`);
    return content.rows
      .filter((row) => row.id.startsWith('auto-risks:'))
      .map((row) => row.label)
      .join(' ');
  };

  it('draws the accepted version, or where to accept; and nothing when the host does not say', () => {
    expect(lineOf(true)).toBe(autoRisksLine(true));
    expect(lineOf(true)).toContain(`version ${AUTO_RISKS_VERSION}`);
    expect(lineOf(false)).toBe(autoRisksLine(false));
    expect(lineOf(false)).toContain('/mode');
    expect(lineOf(undefined)).toBe('');
  });
});
