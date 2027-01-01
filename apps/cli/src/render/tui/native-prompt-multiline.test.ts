import type { Key } from 'ink';
import { describe, expect, it } from 'vitest';

import { createNativePromptChannel } from './native-prompt-channel.js';

const NONE: Key = {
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
const ENTER: Key = { ...NONE, return: true };

describe('opt-in multiline paste for attended review', () => {
  it('shows visible line and tab markers and validates exactly the pasted bytes on Enter only', async () => {
    const { flow, ui } = createNativePromptChannel();
    flow.begin();
    const raw = 'Başlık\r\n\tBir PR\n';
    let validated = '';
    const read = flow.text({
      message: 'Text',
      multilinePaste: true,
      validate: (value) => {
        validated = value;
        return undefined;
      },
    });
    ui.paste(raw);
    expect(validated).toBe('');
    expect(JSON.stringify(ui.getSnapshot())).toContain('Başlık␍␊␉Bir PR␊');
    ui.input('\r', ENTER);
    expect(await read).toBe(raw);
    expect(validated).toBe(raw);
    const other = flow.text({ message: 'One line' });
    ui.paste(raw);
    expect(ui.getSnapshot().error).not.toBe('');
    flow.cancel();
    expect(typeof (await other)).toBe('symbol');
    await flow.end();
  });
  it.each(['a␊b', 'a\u001bb', 'a\u202eb', 'A'.repeat(4096) + '\n'])(
    'rejects a whole unsafe or overlong paste %#',
    async (text) => {
      const { flow, ui } = createNativePromptChannel();
      flow.begin();
      const read = flow.text({ message: 'Text', multilinePaste: true });
      ui.paste(text);
      expect(ui.getSnapshot().error).not.toBe('');
      ui.input('\r', ENTER);
      flow.cancel();
      expect(typeof (await read)).toBe('symbol');
      await flow.end();
    },
  );
});
