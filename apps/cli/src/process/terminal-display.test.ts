import { expect, it, vi } from 'vitest';
import { run } from '../run.js';
import { captureIo } from '../test-support.js';
import { EXIT_CODES } from './exit-codes.js';
import { terminalDisplay } from './terminal-display.js';

it.each(['dumb', 'UNKNOWN', '', undefined])(
  'leaves an unsupported terminal usable (%s)',
  async (TERM) => {
    for (const args of [
      [],
      ['permissions'],
      ['chat'],
      ['chat', 'resume'],
      ['chat-resume', 'example'],
    ]) {
      const capture = captureIo({ TERM });
      const prepareRenderer = vi.fn(() => Promise.resolve());
      const io = {
        ...capture.io,
        verifiedConsole: false,
        stdoutIsTty: true,
        stdinIsTty: true,
        prepareRenderer,
      };
      const open = vi.fn(() => Promise.resolve(EXIT_CODES.success));
      expect(await run(['node', 'relavium', '--color', ...args], io, open)).toBe(
        EXIT_CODES.invalidInvocation,
      );
      expect(capture.err()).toBe(
        'Use a terminal with cursor positioning or run relavium --help.\n',
      );
      expect(capture.out()).toBe('');
      expect(prepareRenderer).not.toHaveBeenCalled();
      expect(open).not.toHaveBeenCalled();
    }
  },
);

it('uses positive console evidence only for a missing description', () => {
  expect(terminalDisplay({ env: {}, verifiedConsole: true }).cursor).toBe(true);
  expect(terminalDisplay({ env: { TERM: 'dumb' }, verifiedConsole: true }).cursor).toBe(false);
  expect(terminalDisplay({ env: { TERM: 'xterm-256color' } })).toEqual({
    cursor: true,
    unicode: true,
    trueColor: false,
  });
  expect(
    terminalDisplay({
      env: {
        TERM: 'xterm-256color',
        COLORTERM: 'truecolor',
        LC_ALL: 'C',
        LANG: 'en_US.UTF-8',
      },
    }),
  ).toEqual({ cursor: true, unicode: false, trueColor: true });
  expect(terminalDisplay({ env: { LC_ALL: 'C.UTF-8' } }).unicode).toBe(true);
  expect(terminalDisplay({ env: { LC_CTYPE: 'zh_CN.GB18030' } }).unicode).toBe(false);
});
