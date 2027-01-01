import { it, expect, vi } from 'vitest';
import type { Key } from 'ink';
import type { HumanGatePausedEvent } from '@relavium/shared';
import { createNativePromptChannel } from '../render/tui/native-prompt-channel.js';
import { homeComposition } from './composition-card.js';
const none: Key = {
  upArrow: false,
  downArrow: false,
  leftArrow: false,
  rightArrow: false,
  pageDown: false,
  pageUp: false,
  home: false,
  end: false,
  return: false,
  escape: false,
  ctrl: false,
  shift: false,
  tab: false,
  backspace: false,
  delete: false,
  meta: false,
  super: false,
  hyper: false,
  capsLock: false,
  numLock: false,
};
const ctrl: Key = { ...none, ctrl: true };

const request: HumanGatePausedEvent = {
  type: 'human_gate:paused',
  runId: '8b93fad6-53fd-4bdc-9571-e9c653662648',
  nodeId: 'measure',
  gateId: 'gate-1',
  gateType: 'approval',
  timestamp: '2026-12-30T08:02:10.000Z',
  sequenceNumber: 4,
  message: 'Use this observation?',
};
it('respects the launch card, shows the exact queued request and releases input after Ctrl+N', async () => {
  const channel = createNativePromptChannel({ now: () => 10000 });
  const { flow, ui } = channel;
  ui.bindVisibility((s) => s === ui.getSnapshot());
  const port = homeComposition(flow, ui);
  const signal = flow.begin();
  const review = port.review({ message: 'Run this tree once?', details: ['Root', 'Leaf'] }, signal);
  expect(ui.getSnapshot().details).toContain('Leaf');
  ui.shown(ui.getSnapshot());
  ui.input('n', ctrl);
  expect(await review).toBe(false);
  const ask = port.prompter.prompt(request, undefined, new AbortController().signal);
  expect(ui.getSnapshot().kind).not.toBe('chord');
  await flow.end();
  await vi.waitFor(() => expect(ui.getSnapshot().kind).toBe('chord'));
  expect(ui.getSnapshot().details.join(' ')).toContain(request.runId);
  expect(ui.getSnapshot().details.join(' ')).toContain(request.gateId);
  ui.shown(ui.getSnapshot());
  ui.input('n', ctrl);
  expect(await ask).toMatchObject({ decision: 'rejected' });
  expect(ui.getSnapshot().active).toBe(false);
  ui.dispose();
});
it('a cancelled child waiting for input leaves the active flow alone', async () => {
  const { flow, ui } = createNativePromptChannel();
  const owner = flow.begin();
  const controller = new AbortController();
  const answer = homeComposition(flow, ui).prompter.prompt(request, undefined, controller.signal);
  controller.abort();
  expect(await answer).toBeNull();
  expect(owner.aborted).toBe(false);
  await flow.end();
  ui.dispose();
});

it.each(['answer', 'cancel'])(
  'pages a long input gate before allowing a field · %s',
  async (mode) => {
    let now = 12000;
    const { flow, ui } = createNativePromptChannel({ now: () => now });
    ui.bindVisibility((s) => s === ui.getSnapshot());
    const signal = new AbortController();
    const message = 'Bir değer girin '.repeat(150).slice(0, 2395) + 'bitti';
    expect(message).toHaveLength(2400);
    const answer = homeComposition(flow, ui).prompter.prompt(
      { ...request, gateType: 'input', message },
      undefined,
      signal.signal,
    );
    const seen: string[] = [];
    try {
      await vi.waitFor(() => expect(ui.getSnapshot().active).toBe(true), { interval: 5 });
      for (let index = 0; index < 12; index++) {
        const page = ui.getSnapshot();
        expect(page.note.length).toBeLessThan(700);
        ui.shown(page);
        now += 2500;
        if (page.kind === 'text') {
          expect(index).toBeGreaterThan(1);
          expect(mode).toBe('answer');
          expect(seen.join('') + page.note).toContain(message);
          ui.input('4', none);
          ui.input('', { ...none, return: true });
          expect(await answer).toMatchObject({ decision: 'input_provided', payload: '4' });
          expect(ui.getSnapshot().active).toBe(false);
          return;
        }
        expect(page.kind).toBe('select');
        expect(page.details.length).toBeLessThanOrEqual(10);
        seen.push(...page.details);
        if (index === 1 && mode === 'cancel') {
          signal.abort();
          expect(await answer).toBeNull();
          expect(ui.getSnapshot().active).toBe(false);
          return;
        }
        ui.input('', { ...none, return: true });
        await vi.waitFor(() => expect(ui.getSnapshot().message).not.toBe(page.message), {
          interval: 5,
        });
      }
      throw Error('Missing input prompt');
    } finally {
      signal.abort();
      await answer;
      ui.dispose();
    }
  },
  6000,
);
