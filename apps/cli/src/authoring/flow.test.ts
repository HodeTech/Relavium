import { mkdtempSync, mkdirSync, readFileSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Key } from 'ink';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createNativePromptChannel } from '../render/tui/native-prompt-channel.js';
import { createAuthoringPort, previewRows, runAuthoringFlow } from './flow.js';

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

describe('authoring native review', () => {
  let root: string;
  let cwd: string;
  let home: string;
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'relavium-authoring-flow-'));
    cwd = join(root, 'project');
    home = join(root, 'operator');
    mkdirSync(cwd);
    mkdirSync(home);
  });
  afterEach(() => rmSync(root, { recursive: true, force: true }));

  it('uses reversible code points when terminal safety would change a YAML line', () => {
    expect(previewRows('value: Ａ')).toEqual(
      expect.arrayContaining([expect.stringContaining('U+FF21')]),
    );
    expect(previewRows('value: A')).toEqual(['L1 value: A']);
  });

  it('keeps the draft on denial; a later visible save writes once and run stays separate', async () => {
    let now = 0;
    const channel = createNativePromptChannel({ now: () => now });
    channel.ui.bindVisibility((snapshot) => snapshot === channel.ui.getSnapshot());
    const launch = vi.fn(() => Promise.resolve('Started'));
    const port = createAuthoringPort({ cwd, home, launch }, channel.flow);
    const target = join(cwd, '.relavium', 'workflows', 'first-workflow.relavium.yaml');
    const acknowledge = () => {
      now += 1000;
      channel.ui.shown(channel.ui.getSnapshot());
      now += 1500;
    };
    const chooseSave = async () => {
      await vi.waitFor(() => expect(channel.ui.getSnapshot().kind).toBe('select'));
      acknowledge();
      channel.ui.input('', down);
      acknowledge();
      channel.ui.input('', enter);
      await vi.waitFor(() => expect(channel.ui.getSnapshot().kind).toBe('chord'));
      acknowledge();
    };
    const first = runAuthoringFlow(port, 'home', false, 'starter');
    await chooseSave();
    channel.ui.input('n', ctrl);
    expect(await first).toEqual({ kind: 'closed' });
    expect(existsSync(target)).toBe(false);
    const content = port.current()?.content;
    expect(content).toContain('first-workflow');
    const second = runAuthoringFlow(port, 'home', false, 'resume');
    await chooseSave();
    channel.ui.input('y', ctrl);
    await vi.waitFor(() => expect(existsSync(target)).toBe(true));
    await vi.waitFor(() => expect(channel.ui.getSnapshot().kind).toBe('select'));
    expect(launch).not.toHaveBeenCalled();
    expect(readFileSync(target, 'utf8')).toBe(content);
    acknowledge();
    channel.ui.input('', down);
    acknowledge();
    channel.ui.input('', enter);
    expect((await second).kind).toBe('saved');
    expect(launch).toHaveBeenCalledTimes(1);
    expect(port.current()).toBeUndefined();
    channel.ui.dispose();
  });
});
