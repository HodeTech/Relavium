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
