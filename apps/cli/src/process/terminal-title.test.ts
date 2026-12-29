import { EventEmitter } from 'node:events';
import { expect, it, vi } from 'vitest';
import { suspendFullScreen } from '../render/suspend.js';
import { terminalRendererPreparation } from './terminal-renderer.js';
import { setTerminalTitle, suspendTerminalTitle } from './terminal-title.js';

const push = '\x1b[22;2t\x1b]2;Relavium\x1b\\';
const pop = '\x1b[23;2t';

function fixture(platform: NodeJS.Platform = 'darwin', TERM = 'xterm-256color') {
  const host = Object.assign(new EventEmitter(), { platform, title: 'node' });
  const io = { env: { TERM }, writeOut: vi.fn<(text: string) => void>() };
  return { host, io };
}

it.each([undefined, 'production'])(
  'sets one fixed title per native session (%s)',
  async (profile) => {
    const { host, io } = fixture();
    const prepare = terminalRendererPreparation(
      { NODE_ENV: profile },
      () => Promise.resolve(),
      () => setTerminalTitle(io, host),
    );
    expect(host.title).toBe('node');
    expect(io.writeOut).not.toHaveBeenCalled();
    await Promise.all([prepare(), prepare()]);
    expect(host.title).toBe('Relavium');
    expect(io.writeOut.mock.calls).toEqual([[push]]);
    host.emit('exit');
    expect(io.writeOut).toHaveBeenLastCalledWith(pop);
    expect(host.listenerCount('exit')).toBe(0);
  },
);

it.each(['', 'xterm-256color'])('lets the Windows console restore its own title (%s)', (term) => {
  const { host, io } = fixture('win32', term);
  // libuv may report the Node executable path in place of the original console title.
  host.title = 'C:\\Program Files\\nodejs\\node.exe';
  setTerminalTitle(io, host);
  expect(host.title).toBe('Relavium');
  expect(io.writeOut).not.toHaveBeenCalled();
  expect(host.listenerCount('exit')).toBe(0);
});

it('falls back to OSC on a Windows pseudo-terminal when the native setter has no effect', () => {
  const { host, io } = fixture('win32', '');
  Object.defineProperty(host, 'title', { get: () => 'node', set: () => undefined });
  setTerminalTitle({ ...io, env: { WT_SESSION: 'untitled' } }, host);
  host.emit('exit');
  expect(io.writeOut.mock.calls).toEqual([[push], [pop]]);
});

it('does not emit title sequences in a classic console if native naming fails', () => {
  const { host, io } = fixture('win32', '');
  Object.defineProperty(host, 'title', { writable: false });
  setTerminalTitle(io, host);
  host.emit('exit');
  expect(io.writeOut).not.toHaveBeenCalled();
});

it('does not pop a title if the initial control failed', () => {
  const { host, io } = fixture();
  io.writeOut.mockImplementation(() => {
    throw new Error('not writable');
  });
  expect(() => setTerminalTitle(io, host)).not.toThrow();
  expect(host.listenerCount('exit')).toBe(0);
});

it.each(['linux', 'VT100', 'ansi', 'cons25', 'sun', 'dumb', 'unknown'])(
  'keeps %s free of title controls',
  (term) => {
    const { host, io } = fixture('linux', term);
    setTerminalTitle(io, host);
    expect(host.title).toBe('Relavium');
    expect(io.writeOut).not.toHaveBeenCalled();
    expect(host.listenerCount('exit')).toBe(0);
  },
);

it('returns the title to an editor or job-control shell and reclaims it even on failure', async () => {
  const { host, io } = fixture('linux', 'screen-256color');
  const failure = new Error('editor exited');
  setTerminalTitle(io, host);
  await expect(
    suspendFullScreen(
      {
        suspendTerminal: (callback) => callback(),
        writeControl: io.writeOut,
        inkOwnsAltScreen: true,
        altActive: true,
        mouseActive: false,
      },
      () => {
        expect(io.writeOut.mock.calls).toEqual([[push], [pop]]);
        expect(suspendTerminalTitle()).toBeUndefined();
        return Promise.reject(failure);
      },
    ),
  ).rejects.toBe(failure);
  host.emit('exit');
  expect(io.writeOut.mock.calls).toEqual([[push], [pop], [push], [pop]]);
});

it('does not re-enter or pop twice when the process exits during a handoff', () => {
  const { host, io } = fixture();
  setTerminalTitle(io, host);
  const resume = suspendTerminalTitle();
  host.emit('exit');
  resume?.();
  expect(io.writeOut.mock.calls).toEqual([[push], [pop]]);
});

it('does not consume another saved title when reclaim fails', () => {
  const { host, io } = fixture();
  setTerminalTitle(io, host);
  const resume = suspendTerminalTitle();
  io.writeOut.mockImplementationOnce(() => {
    throw new Error('closed');
  });
  resume?.();
  host.emit('exit');
  expect(io.writeOut.mock.calls).toEqual([[push], [pop], [push]]);
});

it('tolerates an immutable process name and a terminal lost on exit', () => {
  const { host, io } = fixture();
  Object.defineProperty(host, 'title', { writable: false });
  setTerminalTitle(io, host);
  expect(io.writeOut).toHaveBeenCalledOnce();
  io.writeOut.mockImplementation(() => {
    throw new Error('closed');
  });
  expect(() => host.emit('exit')).not.toThrow();
});
