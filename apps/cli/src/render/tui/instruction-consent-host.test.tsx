import type { ClipboardWriter } from '../clipboard.js';
import { withoutStyles } from './harness-util.js';
import { sanitizeModelBoundText } from '@relavium/shared';
import { render } from 'ink';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { diffInstructionLines } from '../../instructions/line-diff.js';
import type { InstructionQuestion } from '../../instructions/loader.js';
import { OwnedTtyInput, OwnedTtyOutput } from '../../test-support.js';
import { redactSourceExcerpt } from '../sanitize.js';
import { ChatApp } from './chat-ink.js';
import { createChatStore } from './chat-store.js';
import {
  instructionDisplayPath,
  instructionModelPreview,
  openInstructionCard,
  prepareInstructionCard,
  projectInstructionCard,
  reduceInstructionKey,
} from './instruction-consent-card.js';
import { FULLSCREEN_TRANSCRIPT_BOUND, INLINE_TRANSCRIPT_BOUND } from './session-view-model.js';

const CTRL_Y = '\x19';
const CTRL_N = '\x0e';
const ESC = '\x1b';
const resources: Array<() => void> = [];

afterEach(() => {
  for (const close of resources.splice(0)) close();
});

function question(body: string, path = 'AGENTS.md', linkTarget?: string): InstructionQuestion {
  return {
    source: {
      kind: 'source',
      modelLabel: path,
      layer: 'project',
      rootKey: 'a'.repeat(64),
      path,
      ledgerPath: path,
      depth: 0,
      aliases: [],
      bytes: Buffer.from(body),
      normalizedText: body,
      sha256: 'b'.repeat(64),
      realDigest: 'c'.repeat(64),
      linkTarget,
      model: sanitizeModelBoundText(body),
      tokens: 20,
    },
    verdict: { kind: 'needs_consent', reasons: ['new'] },
  };
}

function mount(
  cols: number,
  rows: number,
  alternateScreen: boolean,
  reviewClipboard?: ClipboardWriter,
) {
  const input = new OwnedTtyInput();
  const output = new OwnedTtyOutput();
  const stderr = new OwnedTtyOutput();
  output.columns = cols;
  output.rows = rows;
  const store = createChatStore(
    false,
    undefined,
    alternateScreen ? FULLSCREEN_TRANSCRIPT_BOUND : INLINE_TRANSCRIPT_BOUND,
  );
  const onSubmit = vi.fn(() => Promise.resolve());
  const onError = vi.fn();
  const app = render(
    <ChatApp
      store={store}
      onSubmit={onSubmit}
      onError={onError}
      onExit={() => undefined}
      onModeChange={() => undefined}
      shouldStop={() => false}
      alternateScreen={alternateScreen}
      reviewClipboard={reviewClipboard}
    />,
    {
      stdin: input,
      stdout: output,
      stderr,
      interactive: true,
      exitOnCtrlC: false,
      patchConsole: false,
      alternateScreen,
    },
  );
  const owner = new AbortController();
  resources.push(() => {
    owner.abort();
    store.sealToolPreviews();
    app.unmount();
    input.destroy();
    output.destroy();
    stderr.destroy();
  });
  return {
    press: async (sequence: string) => {
      input.push(sequence);
      await new Promise<void>((resolve) => setTimeout(resolve, 40));
    },
    store,
    onError,
    onSubmit,
    text: () => withoutStyles(output.frames.join('')),
    settle: () => new Promise<void>((resolve) => setTimeout(resolve, 1_650)),
    request: (questions: readonly InstructionQuestion[]) =>
      store.requestInstructionConsent(
        prepareInstructionCard({ purpose: 'load', questions, ledgerUnreadable: false }),
        owner.signal,
      ),
    resize: (width: number, height: number) => {
      output.columns = width;
      output.rows = height;
      output.emit('resize');
    },
  };
}

describe.each([
  [80, 24, true],
  [100, 30, true],
  [80, 24, false],
] as const)('instruction consent at %i×%i, alternate screen %s', (cols, rows, alternate) => {
  it('requires the visible disclosure and a fresh deliberate approval chord', async () => {
    const f = mount(cols, rows, alternate);
    const answer = f.request([question('Use the test fi\u200Bxture.')]);
    void answer.catch(() => undefined);
    await f.press(CTRL_Y);
    await vi.waitFor(() => expect(f.text()).toContain('Review details before approving.'));
    expect(f.text()).toContain('Approving saves a fingerprint locally.');
    expect(f.text()).toContain('Withdraw later | /context then [t] | [r] revisits skipped files');
    await f.settle();
    await f.press('y');
    await f.press('\r');
    await f.press(CTRL_Y);
    expect(f.store.getSnapshot().instructionConsent).toBeDefined();
    await f.press('v');
    await vi.waitFor(() => expect(f.text()).toContain('<U+200B>'));
    await vi.waitFor(() =>
      expect(f.store.getSnapshot().instructionConsent?.inspected.has('0/0')).toBe(true),
    );
    expect(f.text()).not.toContain('\u200B');
    await f.press('b');
    await f.press(CTRL_Y);
    await vi.waitFor(() => expect(f.text()).toContain('[Ctrl+Y] Approve anyway'));
    expect(f.store.getSnapshot().instructionConsent).toBeDefined();
    await f.settle();
    await f.press(CTRL_Y);
    await vi.waitFor(() => expect(f.store.getSnapshot().instructionConsent).toBeUndefined());
    expect(await answer).toBe('approve');
    expect(f.onSubmit).not.toHaveBeenCalled();
    expect(f.onError).not.toHaveBeenCalled();
  });
});

it.each([
  [{ kind: 'written', characters: 20 }, 'Masked page · Sent to terminal · paste to check'],
  [{ kind: 'too-large', base64Length: 80000, limit: 74994 }, 'Masked page too large to copy'],
  [{ kind: 'failed' }, 'Clipboard request failed locally'],
] as const)('reports a %s instruction page copy without answering', async (outcome, message) => {
  const copy = vi.fn(() => outcome);
  const f = mount(80, 24, false, copy);
  void f.request([question('Use the ordinary fixture.')]).catch(() => undefined);
  await vi.waitFor(() => expect(f.text()).toContain('Approving saves'));
  await f.press('v');
  await vi.waitFor(() => expect(f.text()).toContain('[c] copy page'));
  await f.press('c');
  await vi.waitFor(() => expect(f.text()).toContain(message));
  expect(copy).toHaveBeenCalledOnce();
  expect(f.store.getSnapshot().instructionConsent?.screen).toBe('text');
  expect(f.onSubmit).not.toHaveBeenCalled();
  expect(f.onError).not.toHaveBeenCalled();
});

it('opens the changes first for a changed source and can switch to all held text', async () => {
  const f = mount(80, 24, false);
  const before = 'Use the ordinary fixture.\nRead the previous guide.\n';
  const after = 'Use the ordinary fixture.\nRead the replacement guide.\n';
  const answer = f.request([
    {
      ...question(after),
      verdict: {
        kind: 'needs_consent',
        approvedAt: '2026-11-30T09:00:00Z',
        reasons: ['drift'],
        diff: diffInstructionLines(before, after, 20),
      },
    },
  ]);
  void answer.catch(() => undefined);
  await vi.waitFor(() => expect(f.text()).toContain('Approving replaces the approved text'));
  expect(f.text()).toContain('read the changes');
  await f.press('v');
  await vi.waitFor(() => expect(f.text()).toContain('Instruction changes'));
  expect(f.text()).toContain('Read the previous guide.');
  expect(f.text()).toContain('Read the replacement guide.');
  expect(f.text()).not.toContain('Use the ordinary fixture.');
  await f.press('t');
  await vi.waitFor(() => expect(f.text()).toContain('Use the ordinary fixture.'));
  expect(f.store.getSnapshot().instructionConsent?.textKind).toBe('full');
  await f.press('b');
  await f.press(CTRL_N);
  expect(await answer).toBe('skip');
});

it('masks changed rows whose credential label is on an unchanged line', async () => {
  const f = mount(80, 24, false);
  const oldToken = 'fixture-only-old-value';
  const newToken = 'fixture-only-new-value';
  const before = `x-api-key:\n${oldToken}\nRead the old guide.\n`;
  const after = `x-api-key:\n${newToken}\nRead the new guide.\n`;
  const answer = f.request([
    {
      ...question(after),
      verdict: {
        kind: 'needs_consent',
        reasons: ['drift'],
        diff: diffInstructionLines(before, after, 20),
      },
    },
  ]);
  void answer.catch(() => undefined);
  await vi.waitFor(() => expect(f.text()).toContain('read the changes'));
  await f.press('v');
  await vi.waitFor(() => expect(f.text()).toContain('Read the new guide.'));
  expect(f.text()).toContain('[REDACTED]');
  expect(f.text()).toContain('Read the old guide.');
  expect(f.text()).not.toContain(oldToken);
  expect(f.text()).not.toContain(newToken);
  await f.press('t');
  await vi.waitFor(() => expect(f.text()).toContain('x-api-key:'));
  expect(f.text()).not.toContain(newToken);
  await f.press('b');
  await f.press(CTRL_N);
  expect(await answer).toBe('skip');
});

it('retains the scrub when the shown prefix ends inside a multiline credential', () => {
  const head = 'Read the fixture.\nsk-ant-api03-fixtureprefixabc';
  const original = head + '\nfixture-proof-tail9876\n';
  expect(redactSourceExcerpt(original, head.length)).not.toContain('fixtureprefixabc');
});

it('uses the source before visible escapes to catch terminal-normalized credentials', () => {
  const body = `Use the fixture.\nsk-proj-fixture\u001B[31mopaquevalue57486\nKeep ordinary prose.\n`;
  const { source } = question(body);
  expect(source.model.text).toContain('<U+001B>');
  expect(instructionModelPreview(source)).toBe('[REDACTED]\n[REDACTED]\n[REDACTED]\n');
});

it('checks a display path before transparent control escapes', () => {
  const name = `guides/sk-proj-fixture\u001B[31mopaquevalue57486/AGENTS.md`;
  expect(instructionDisplayPath(name)).toContain('[REDACTED]');
  expect(instructionDisplayPath(name)).not.toContain('opaquevalue57486');
  expect(instructionDisplayPath('guides/fixture\u200B/AGENTS.md')).toContain('<U+200B>');
  const query = 'https://example.org/?to\u001B[31mken=fixture-query-value';
  expect(redactSourceExcerpt(query)).not.toContain('fixture-query-value');
});

it('presents a model-window cut as conditional in the consent estimate', async () => {
  const f = mount(80, 24, false);
  const answer = f.request([{ ...question('Read the fixture.'), tokensRead: 0 }]);
  void answer.catch(() => undefined);
  await vi.waitFor(() => expect(f.text()).toContain('0 at current limit'));
  if (f.text().includes('review details')) await f.press('v');
  else {
    await f.press('v');
    await f.press('p');
  }
  await vi.waitFor(() => expect(f.text()).toContain('can change the estimate'));
  await f.press('b');
  await f.press(CTRL_N);
  expect(await answer).toBe('skip');
});

it('requires disclosure when a readable filename pushes the change summary off screen', async () => {
  const f = mount(80, 24, false);
  const name = `${'fixture-'.repeat(7)}/AGENTS.md`;
  const removedTag = String.fromCodePoint(0xe0061);
  const body = 'Read the guide.';
  const answer = f.request([
    {
      ...question(body, name),
      verdict: {
        kind: 'needs_consent',
        approvedAt: '2026-11-30T09:00:00Z',
        reasons: ['drift'],
        diff: diffInstructionLines('Prior text.', body, 20),
      },
    },
    question(body, `notes${removedTag}/AGENTS.md`),
  ]);
  void answer.catch(() => undefined);
  await vi.waitFor(() => expect(f.text()).toContain('Review details before approving.'));
  await f.press(CTRL_Y);
  expect(f.store.getSnapshot().instructionConsent).toBeDefined();
  await f.press('v');
  await vi.waitFor(() => expect(f.text()).toContain('Why it asks: changed beyond the drift limit'));
  await f.press('\t');
  await vi.waitFor(() => expect(f.text()).toContain('notes\\u{e0061}/AGENTS.md'));
  expect(f.text()).toContain('The file path contains hidden characters.');
  expect(f.text()).not.toContain(removedTag);
  await f.press('b');
  await f.press(CTRL_N);
  expect(await answer).toBe('skip');
});

it('discards disclosure evidence on resize and permits a skip below the terminal floor', async () => {
  const f = mount(100, 30, true);
  const answer = f.request([
    question('Read the build notes.', 'docs/AGENTS.md', 'notes/' + 'x'.repeat(100)),
  ]);
  void answer.catch(() => undefined);
  await vi.waitFor(() => expect(f.text()).toContain('Review details before approving.'));
  await f.press('v');
  await vi.waitFor(() =>
    expect(f.store.getSnapshot().instructionConsent?.inspected.has('0/0')).toBe(true),
  );
  await f.press('b');
  f.resize(62, 20);
  await vi.waitFor(() => expect(f.text()).toContain('Enlarge to 80x24'));
  expect(f.store.getSnapshot().instructionConsent?.inspected.size).toBe(0);
  await f.settle();
  await f.press(CTRL_Y);
  expect(f.store.getSnapshot().instructionConsent).toBeDefined();
  await f.press(CTRL_N);
  await vi.waitFor(() => expect(f.store.getSnapshot().instructionConsent).toBeUndefined());
  expect(await answer).toBe('skip');
});

it('returns from a plain inspection without entering its keystrokes into chat', async () => {
  const f = mount(80, 24, true);
  const answer = f.request([question('Read the build notes.')]);
  void answer.catch(() => undefined);
  await vi.waitFor(() => expect(f.text()).toContain('Files give advice'));
  await f.press('v');
  await vi.waitFor(() => expect(f.text()).toContain('Read the build notes.'));
  await f.press(CTRL_Y);
  expect(f.store.getSnapshot().instructionConsent?.screen).toBe('text');
  await f.press(ESC);
  await vi.waitFor(() => expect(f.store.getSnapshot().instructionConsent?.screen).toBe('sheet'));
  await f.press(CTRL_N);
  await vi.waitFor(() => expect(f.store.getSnapshot().instructionConsent).toBeUndefined());
  expect(await answer).toBe('skip');
  expect(f.onSubmit).not.toHaveBeenCalled();
});

it('requires a full review when a short file has more reasons than fit or a new target', () => {
  const size = { cols: 80, rows: 24 };
  const body = 'Use https://example.org/guide for the fixture.';
  const item: InstructionQuestion = {
    ...question(body),
    verdict: {
      kind: 'needs_consent',
      reasons: ['age', 'url', 'command', 'drift', 'growth'],
      diff: diffInstructionLines('Prior text.', body, 20),
      newTargets: ['https://example.org/guide'],
    },
  };
  const command: InstructionQuestion = {
    ...question('Run the fixture.'),
    verdict: {
      kind: 'needs_consent',
      reasons: ['command'],
      diff: diffInstructionLines('Prior text.', 'Run the fixture.', 20),
    },
  };
  const more = question('More.', 'guide.md');
  for (const questions of [[item], [item, more], [command, more]]) {
    const card = openInstructionCard(
      prepareInstructionCard({ purpose: 'load', questions, ledgerUnreadable: false }),
    );
    const sheet = projectInstructionCard(card, size, false);
    expect(sheet.rows).toContain('Review details before approving.');
    expect(sheet.keys.join(' ')).not.toContain('Ctrl+Y');
    expect(sheet.required).toContain('0/0');
    const page = projectInstructionCard({ ...card, screen: 'disclosure' }, size, false);
    expect(page.rows.join(' ')).toContain('new command');
    if (questions[0] === item)
      expect(page.rows.join(' ')).toContain('New address: https://example.org/guide');
    const reviewed = projectInstructionCard(
      { ...card, inspected: new Set(sheet.required) },
      size,
      false,
    );
    expect(reviewed.keys.join(' ')).toContain('Ctrl+Y');
    if (questions.length === 1) {
      expect(page.rows.join(' ')).toContain('approval needs renewal');
      expect(reviewed.keys.join(' ')).toContain('Approve changed text');
    }
  }
});

it('distinguishes a scheduled renewal from a content change and counts existing guidance separately', () => {
  const card = openInstructionCard(
    prepareInstructionCard({
      purpose: 'load',
      ledgerUnreadable: false,
      available: { owned: 1, approved: 2, autoAccepted: 3 },
      questions: [
        {
          ...question('Read the fixture.'),
          verdict: { kind: 'needs_consent', reasons: ['age'], approvedAt: '2026-11-30T09:00:00Z' },
        },
      ],
    }),
  );
  const sheet = projectInstructionCard(card, { cols: 80, rows: 24 }, false);
  expect(sheet.rows.join(' ')).toContain('1 global by ownership');
  expect(sheet.rows.join(' ')).toContain('2 approved');
  expect(sheet.rows.join(' ')).toContain('3 auto-accepted');
  expect(sheet.rows.join(' ')).toContain('1 pending');
  expect(sheet.rows.join(' ')).not.toContain('File changed');
  expect(sheet.keys.join(' ')).toContain('Renew approval');
});

it('names each layer and reserves the review requirement on a full mixed sheet', () => {
  const layers = ['global', 'extra', 'project', 'local', 'nested', 'skill'] as const;
  const fixture = question('safe\u200btext');
  const request = prepareInstructionCard({
    purpose: 'load',
    ledgerUnreadable: true,
    questions: layers.map((layer, index) => ({
      ...fixture,
      source: {
        ...fixture.source,
        layer,
        path: 'guide-' + String(index),
        ...(layer === 'nested' ? { includedFrom: 'guide-1' } : {}),
      },
    })),
  });
  const card = openInstructionCard(request);
  const size = { cols: 80, rows: 24 };
  const sheet = projectInstructionCard(card, size, false);
  expect(sheet.rows[0]).toBe('Read these instructions?');
  expect(sheet.rows).toContain('Local approval history unavailable. You may be asked again.');
  expect(sheet.rows).toContain('Review details before approving.');
  expect(sheet.rows.length + sheet.keys.length).toBeLessThanOrEqual(12);
  expect(sheet.keys.join(' ')).not.toContain('Ctrl+Y');
  for (const [selected, name] of [
    'Global',
    'Explicit file',
    'Project',
    'Local override',
    'Included text · Nested',
    'Skill',
  ].entries()) {
    const frame = projectInstructionCard({ ...card, screen: 'disclosure', selected }, size, false);
    expect(frame.rows).toContain(name);
    expect(frame.rows.join(' ')).not.toContain('Saved locally');
    expect(frame.rows.join(' ')).toContain('~/.relavium/instruction-consent.ndjson');
  }
});

it('keeps the acknowledged instruction identity through clock ticks and refuses a bare Enter', async () => {
  const request = prepareInstructionCard({
    purpose: 'load',
    ledgerUnreadable: false,
    questions: [question('Read the fixture.')],
  });
  const store = createChatStore(false, undefined, INLINE_TRANSCRIPT_BOUND);
  const active = new AbortController();
  const answer = store.requestInstructionConsent(request, active.signal);
  void answer.catch(() => undefined);
  try {
    const before = store.getSnapshot();
    expect(before.instructionFrame).toBeDefined();
    for (let count = 0; count < 1_000; count += 1) store.tick();
    expect(store.getSnapshot().instructionFrame).toBe(before.instructionFrame);
    expect(
      reduceInstructionKey(openInstructionCard(request), undefined, '\r', { return: true }),
    ).toEqual({
      kind: 'foreign',
    });
  } finally {
    active.abort();
  }
  await expect(answer).rejects.toMatchObject({ name: 'AbortError' });
});

it('an answer at the consent card is the person’s last word: what they typed before it is spent for the reviewer', async () => {
  const f = mount(80, 24, false);
  f.store.reviewerState.beginTurn(['force-push my branch']);
  expect(f.store.reviewerState.window()).toEqual(['force-push my branch']);
  const answer = f.request([question('Read the fixture.')]);
  void answer.catch(() => undefined);
  await vi.waitFor(() => expect(f.text()).toContain('Files give advice'));
  await f.settle();
  await f.press(CTRL_N);
  await vi.waitFor(() => expect(f.store.getSnapshot().instructionConsent).toBeUndefined());
  expect(await answer).toBe('skip');
  expect(f.store.reviewerState.window()).toEqual([]);
});

it.each([true, false])(
  'selects the exact filtered model after measured review (alternate %s)',
  async (alternate) => {
    const f = mount(80, 24, alternate);
    const decision = vi.fn();
    const control = new AbortController();
    const answer = f.store.requestInstructionConsent(
      {
        ledgerUnreadable: false,
        questions: [],
        modelReview: {
          purpose: 'worker',
          decision,
          prepare: (indices) => Promise.resolve(indices.length === 1 && indices[0] === 1),
          options: [
            { title: 'One', connection: 'Account Alpha', facts: 'No charge' },
            { title: 'Two', connection: 'Account Beta', facts: 'Price unknown', efforts: ['low'] },
          ],
        },
      },
      control.signal,
    );
    void answer.catch(() => undefined);
    await vi.waitFor(() => expect(f.text()).toContain('Review models for this task'));
    await f.press('/');
    await f.press('b');
    await f.press('e');
    await f.press('t');
    await f.press('a');
    await f.press('\r');
    await vi.waitFor(() => expect(f.store.getSnapshot().instructionConsent?.selected).toBe(1));
    await f.press(' ');
    await f.press('\t');
    await f.press('e');
    await f.press('\r');
    await vi.waitFor(() =>
      expect(f.store.getSnapshot().instructionConsent?.models).toMatchObject({
        scope: 'task',
        selected: [1],
        effort: 'low',
        confirming: true,
      }),
    );
    expect(decision).not.toHaveBeenCalled();
    await f.settle();
    for (let i = 0; i < 5 && !f.text().includes('[Ctrl+Y]'); i++) await f.press('\x1b[C');
    await f.press(CTRL_Y);
    await vi.waitFor(() => expect(decision).toHaveBeenCalledWith([1], 'task', 'low'), {
      timeout: 1800,
    });
    expect(await answer).toBe('approve');
    expect(f.onSubmit).not.toHaveBeenCalled();
    expect(f.onError).not.toHaveBeenCalled();
  },
  14000,
);
