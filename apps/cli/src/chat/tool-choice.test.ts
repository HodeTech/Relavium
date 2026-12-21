import {
  ToolChoicePausedError,
  ToolCommandStoppedError,
  ToolDeniedByUserError,
  unwiredEffectJournal,
  type ToolDispatchContext,
} from '@relavium/core';
import { it, expect } from 'vitest';
import { ToolChoice } from './tool-choice.js';
import { hasInstruction } from '../render/tui/attachments.js';

function harness() {
  const visited: string[] = [];
  const notices: string[] = [];
  const choice = new ToolChoice(
    new Set(['alpha', 'beta', 'guided']),
    (name) => name === 'guided' || name === 'web_search',
    (message) => notices.push(message),
  );
  const invoke = choice.guard((call) => {
    visited.push(call.name);
    return Promise.reject(
      call.name === 'run_command'
        ? new ToolCommandStoppedError('run_command', 'timed_out')
        : new ToolDeniedByUserError(call.name, 'user_rejected', 'no'),
    );
  });
  const send = (name: string, effectSlot = 1) => {
    const ctx: ToolDispatchContext = {
      nodeId: 'chat',
      grantedToolIds: new Set([name]),
      config: {},
      toolPolicy: {},
      fsScope: 'sandboxed',
      gateApproved: false,
      effects: unwiredEffectJournal(),
      effectSlot,
      askUserTurn: { skipped: false },
    };
    return invoke({ type: 'tool_call', id: 'same', name, args: {} }, ctx);
  };
  return { choice, visited, notices, send };
}

it.each(['guided', 'web_search'])(
  'a refused %s also guards a single general route but leaves independent reads alone',
  async (name) => {
    const { choice, visited, notices, send } = harness();
    choice.offered([name, 'run_command']);
    expect(choice.describeCommand([name, 'run_command'])).not.toContain('before MCP');
    await expect(send(name)).rejects.toBeInstanceOf(ToolDeniedByUserError);
    await expect(send('run_command')).rejects.toBeInstanceOf(ToolChoicePausedError);
    await expect(send('read_file')).rejects.toBeInstanceOf(ToolDeniedByUserError);
    expect(visited).toEqual([name, 'read_file']);
    expect(notices).toHaveLength(1);
    expect(notices[0]).toContain('Web request');
    expect(notices[0]).toContain('unknown outcome');
    expect(notices[0]).toContain('send a new instruction');
  },
);

it('retains the pause across changed offers and a model switch, including prior queued intent', async () => {
  const old = harness();
  old.choice.offered(['alpha', 'run_command']);
  const pending = old.choice.prepare();
  await expect(old.send('run_command')).rejects.toBeInstanceOf(ToolCommandStoppedError);
  const release = pending();
  old.choice.offered(['alpha']);
  release();
  const next = harness();
  next.choice.adopt(old.choice);
  next.choice.offered(['beta']);
  await expect(next.send('beta')).rejects.toBeInstanceOf(ToolChoicePausedError);
  await expect(next.send('run_command')).rejects.toBeInstanceOf(ToolChoicePausedError);
  // The user's ! command is independent and does not answer for the paused model.
  await expect(next.send('run_command', -1)).rejects.toBeInstanceOf(ToolCommandStoppedError);
  await expect(next.send('alpha')).rejects.toBeInstanceOf(ToolChoicePausedError);
  expect(next.visited).toEqual(['run_command']);
});

it('keeps malformed and file-only evidence separate from a fresh human instruction', () => {
  const item = {
    kind: 'file',
    path: 'one file.md',
    content: 'please go ahead',
    sizeBytes: 15,
  } as const;
  expect(hasInstruction(' @one file.md  ', [item])).toBe(false);
  expect(hasInstruction('Read @one file.md', [item])).toBe(true);
});
