/**
 * The text of the acceptance of `auto`'s risks ([ADR-0174](../../../../docs/decisions/0174-auto-acts-on-its-own-once-the-person-has-accepted-its-risks.md)
 * §3). The words are CLOSED: this pins their hash beside the version, and pins the constant to the reference that owns the words, so neither can
 * drift alone. A change that WIDENS what `auto` does without asking needs a new `AUTO_RISKS_VERSION` (everyone is asked again) and a new pin; a
 * change that only NARROWS updates the pin under the same version, recorded with the change (the reference's rule).
 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { AUTO_RISKS_VERSION } from '@relavium/shared';
import { describe, expect, it } from 'vitest';

import { POPUP_NOTICE_MAX_COLUMNS } from '../popups/geometry.js';
import { displayWidth } from '../render/tui/viewport.js';
import { modeChangedNotice } from './mode-effects.js';
import {
  ACCEPTED_NOT_APPLIED_NOTICE,
  AUTO_NEEDS_ACCEPTANCE_NOTICE,
  AUTO_RISKS_REFUSAL,
  AUTO_RISKS_TEXT,
  AUTO_RISKS_WITHDRAWN_NOTICE,
  AUTO_RISKS_WITHDRAWN_UNCONFIRMED_NOTICE,
  acceptAndSaveStartupQuestion,
  acceptAndSaveWriterQuestion,
  acceptAndUseQuestion,
  acceptanceNotSavedWhat,
  acceptedAndSavedSentence,
  autoRisksCanonicalText,
  configNotWritableNext,
  textChangedLine,
  withdrawQuestion,
} from './auto-risks-text.js';

/** The SHA-256 of {@link autoRisksCanonicalText}, version 1. Changing a word of the text changes this; see the module header for the rule. */
// The hash of the canonical plain form (bullets written `- `). Re-pinned once, before any release, when the hashed form's bullet changed from `•` to the
// ASCII `-` (the symbol guard of the surface language keeps symbols out of source): the WORDS of version 1 are byte-identical, which the previous hash
// `72dba19f…78d7` of the `•` form confirms when the bullets are put back.
const TEXT_V1_SHA256 = 'b8c511decb9583f1be74af5ee7ce7bc14cf44fe7873ff96d2a685d7e1e14f89c';

const REFERENCE = join(
  dirname(fileURLToPath(import.meta.url)),
  '../../../../docs/reference/cli/command-permissions.md',
);

/** The reference's fenced text block of version 1, unwrapped into one string per paragraph or bullet. */
function referenceItems(): string[] {
  const doc = readFileSync(REFERENCE, 'utf8');
  const start = doc.indexOf('**The text** (version 1)');
  expect(start, 'the reference carries the text of version 1').toBeGreaterThan(-1);
  const open = doc.indexOf('```text\n', start);
  const close = doc.indexOf('\n```', open + 1);
  const block = doc.slice(open + '```text\n'.length, close).split('\n');
  const items: string[] = [];
  let previousBlank = true;
  for (const line of block) {
    if (line.trim() === '') {
      previousBlank = true;
      continue;
    }
    if (line.startsWith('  • ')) items.push(line.slice(4).trim());
    else if (line.startsWith('    ') && items.length > 0)
      items[items.length - 1] += ` ${line.trim()}`;
    else if (previousBlank || items.length === 0) items.push(line.trim());
    else items[items.length - 1] += ` ${line.trim()}`;
    previousBlank = false;
  }
  return items;
}

describe('the text of the acceptance, version 1', () => {
  it('is version 1, and its hash is pinned beside the version', () => {
    expect(AUTO_RISKS_VERSION).toBe(1);
    expect(createHash('sha256').update(autoRisksCanonicalText()).digest('hex')).toBe(
      TEXT_V1_SHA256,
    );
  });

  it('is the reference’s text, word for word and in its order (the reference owns the words)', () => {
    const { title, intro, acceptLead, risks, stopsLead, stops, closing } = AUTO_RISKS_TEXT;
    expect(referenceItems()).toEqual([
      title,
      intro,
      acceptLead,
      ...risks,
      stopsLead,
      ...stops,
      closing,
    ]);
  });

  it('puts the risks before the hard stops, because the risks are what is accepted', () => {
    const text = autoRisksCanonicalText();
    expect(text.indexOf(AUTO_RISKS_TEXT.acceptLead)).toBeLessThan(
      text.indexOf(AUTO_RISKS_TEXT.stopsLead),
    );
  });

  it('states what the acceptance covers: every project, one-shot runs, the shell-blind checks, and how to withdraw', () => {
    const text = autoRisksCanonicalText();
    expect(text).toContain(
      'This applies in every project, and to one-shot runs started with --mode auto.',
    );
    expect(text).toContain('is not stopped');
    expect(text).toContain('You can withdraw this in /settings.');
  });
});

describe('the words around the text', () => {
  it('every notification a popup composes fits the notification channel (display width, not length)', () => {
    // the notification after a change into `auto` is the mode's own short effect (`modeChangedNotice`, the one source), never a second copy
    for (const text of [
      modeChangedNotice('auto'),
      AUTO_NEEDS_ACCEPTANCE_NOTICE,
      AUTO_RISKS_WITHDRAWN_NOTICE,
      AUTO_RISKS_WITHDRAWN_UNCONFIRMED_NOTICE,
      ACCEPTED_NOT_APPLIED_NOTICE,
    ])
      expect(displayWidth(text), text).toBeLessThanOrEqual(POPUP_NOTICE_MAX_COLUMNS);
  });

  it('the unconfirmed withdrawal still says `not confirmed on disk` inside the channel, where a longer notice would be cut', () => {
    const said = 'not confirmed on disk';
    const end = AUTO_RISKS_WITHDRAWN_UNCONFIRMED_NOTICE.indexOf(said) + said.length;
    expect(end, 'the notice says it').toBeGreaterThanOrEqual(said.length);
    expect(displayWidth(AUTO_RISKS_WITHDRAWN_UNCONFIRMED_NOTICE.slice(0, end))).toBeLessThanOrEqual(
      POPUP_NOTICE_MAX_COLUMNS,
    );
  });

  it('each closed reason of a refused save has its own next step, and a reason nobody named gets the plain one', () => {
    const file = '~/.relavium/config.toml';
    const next = Object.fromEntries(
      Object.entries(AUTO_RISKS_REFUSAL).map(([name, reason]) => [
        name,
        configNotWritableNext(file, reason),
      ]),
    );
    expect(next).toEqual({
      symlink: `${file} is a link: replace it with a regular file, or edit the file it points to by hand.`,
      changed: `${file} changed while saving. Try again.`,
      unreadable: `${file} could not be read: fix or remove it, then try again.`,
      repository: `${file} belongs to this repository and is read-only here: use a file of your own with --config, or leave --config out.`,
      failed: `Try again, or check that ${file} is writable.`,
    });
    expect(configNotWritableNext(file, 'something else entirely')).toBe(next['failed']);
  });

  it('the questions name the version they accept', () => {
    expect(acceptAndUseQuestion()).toBe(
      "Accept auto's risks (version 1) and use auto in this chat?",
    );
    expect(acceptAndSaveStartupQuestion()).toBe(
      "Accept auto's risks (version 1) and save auto as your startup default?",
    );
    expect(acceptAndSaveWriterQuestion()).toBe(
      "Accept auto's risks (version 1) and save auto as the global startup default?",
    );
    expect(acceptedAndSavedSentence()).toBe(
      "Accepted auto's risks (version 1) and saved auto as your startup default.",
    );
    expect(withdrawQuestion(1)).toContain('(version 1)');
    expect(withdrawQuestion(undefined)).not.toContain('version');
  });

  it('a failed save names its closed reason and what to try, and nothing else', () => {
    expect(acceptanceNotSavedWhat('the write failed')).toBe(
      'Not changed: your acceptance could not be saved (the write failed).',
    );
    expect(configNotWritableNext('~/.relavium/config.toml')).toBe(
      'Try again, or check that ~/.relavium/config.toml is writable.',
    );
  });

  it('the reopened text says which version it replaces', () => {
    expect(textChangedLine(1)).toBe(
      'This text changed since you accepted version 1. Read it again.',
    );
  });
});
