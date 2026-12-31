import type { Key } from 'ink';
import { expect, vi } from 'vitest';
import { createNativePromptChannel } from '../render/tui/native-prompt-channel.js';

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
const enter = { ...none, return: true };
const down = { ...none, downArrow: true };
const ctrl = { ...none, ctrl: true };

/** The visible frame and operator clock must advance before each key. */
export function procedureOperator(id: string) {
  let now = 0;
  const channel = createNativePromptChannel({ now: () => now });
  const { ui } = channel;
  ui.bindVisibility((s) => s === ui.getSnapshot());
  const press = (key: Key, text = '') => {
    now += 1000;
    ui.shown(ui.getSnapshot());
    now += 1700;
    ui.input(text, key);
  };
  const wait = async (kind: string) => {
    await vi.waitFor(() => expect(ui.getSnapshot().kind, ui.getSnapshot().message).toBe(kind), {
      timeout: 5000,
      interval: 5,
    });
    return ui.getSnapshot();
  };
  const choose = async (label: string) => {
    const s = await wait('select');
    const index = s.options.findIndex((o) => o.label === label);
    expect(
      index,
      s.message + ' · ' + s.options.map((o) => o.label).join(', '),
    ).toBeGreaterThanOrEqual(0);
    for (let i = s.selected; i < index; i++) press(down);
    for (let i = s.selected; i > index; i--) press({ ...none, upArrow: true });
    press(enter);
    await new Promise<void>((done) => setImmediate(done));
  };
  const read = async () => {
    for (let i = 0; i < 120; i++) {
      const s = await wait('select');
      if (s.options.some((o) => o.label === 'Finish reading')) return choose('Finish reading');
      await choose('Next page');
    }
    throw new Error('Unbounded example');
  };
  const submitName = async (name: string) => {
    await wait('text');
    ui.shown(ui.getSnapshot());
    now += 2000;
    ui.paste(name);
    press(enter);
  };
  const start = async (label: string) => {
    await choose(label);
    if (label.startsWith('Narrow')) {
      const prompt = await wait('chord');
      expect(prompt.details.join(' ')).toContain('cannot repeat discovery');
      expect(prompt.details.join(' ')).toContain('live roles, peer decisions');
      expect(prompt.details.join(' ')).toContain('Supply all six counts');
      expect(prompt.details.join(' ')).toContain('No optional context');
      press(ctrl, 'y');
    }
    await submitName(id);
    await read();
  };
  const confirm = async (choice: string, allow: boolean) => {
    await choose(choice);
    await read();
    await wait('chord');
    press(ctrl, allow ? 'y' : 'n');
    await new Promise<void>((done) => setImmediate(done));
  };
  return { channel, press, wait, choose, read, start, confirm, submitName, ctrl, enter };
}
