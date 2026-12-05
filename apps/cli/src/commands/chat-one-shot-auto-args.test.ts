/**
 * The shape of `--mode` and `--accept-auto-risks` (ADR-0174 §3.5): which invocations are usage errors and which are the one-shot `auto` run.
 * Whether the operator's acceptance is on record is the command's to decide, before any session starts (`chat-one-shot-auto.test.ts`).
 */
import { AUTO_RISKS_VERSION } from '@relavium/shared';
import { describe, expect, it } from 'vitest';

import { AUTO_RISKS_TEXT } from '../chat/auto-risks-text.js';
import { buildChatArgs, type CommandInput } from './dispatch.js';

const input = (options: CommandInput['options']): CommandInput => ({ positionals: [], options });
const failure = (options: CommandInput['options']): string => {
  try {
    buildChatArgs(input(options));
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
  return '';
};

describe('--mode', () => {
  it('is accepted with -p, as ask or auto', () => {
    expect(buildChatArgs(input({ print: 'task', mode: 'auto' }))).toMatchObject({ mode: 'auto' });
    expect(buildChatArgs(input({ print: 'task', mode: 'ask' }))).toMatchObject({ mode: 'ask' });
  });

  it('is a usage error without -p', () => {
    expect(failure({ mode: 'auto' })).toBe('chat: --mode is only for one-shot runs (-p).');
  });

  it('is a usage error with any other value', () => {
    expect(failure({ print: 'task', mode: 'plan' })).toBe('chat: --mode takes ask or auto.');
    expect(failure({ print: 'task', mode: 'accept-edits' })).toBe(
      'chat: --mode takes ask or auto.',
    );
  });

  it('control: a one-shot run without --mode carries no mode (it is ask, whatever default_mode says)', () => {
    expect(buildChatArgs(input({ print: 'task' }))).not.toHaveProperty('mode');
  });
});

describe('--accept-auto-risks', () => {
  const only = 'chat: --accept-auto-risks is only for a one-shot run with --mode auto.';

  it('is the build’s version with -p and --mode auto, and nothing else is carried', () => {
    const args = buildChatArgs(
      input({ print: 'task', mode: 'auto', acceptAutoRisks: String(AUTO_RISKS_VERSION) }),
    );
    expect(args).toMatchObject({ mode: 'auto', acceptAutoRisks: AUTO_RISKS_VERSION });
  });

  it('is a usage error without -p, without --mode, or with --mode ask, and says so before it says anything about --mode', () => {
    const version = String(AUTO_RISKS_VERSION);
    expect(failure({ mode: 'auto', acceptAutoRisks: version })).toBe(only);
    expect(failure({ acceptAutoRisks: version })).toBe(only);
    expect(failure({ print: 'task', acceptAutoRisks: version })).toBe(only);
    expect(failure({ print: 'task', mode: 'ask', acceptAutoRisks: version })).toBe(only);
    // A bad mode beside the flag: the flag's own message comes first.
    expect(failure({ print: 'task', mode: 'bogus', acceptAutoRisks: version })).toBe(only);
  });

  it.each(['0', String(AUTO_RISKS_VERSION + 1), '01', '1.0', 'abc', '', '-1', '999999999999'])(
    'names the right number and prints the text for %j',
    (value) => {
      const message = failure({ print: 'task', mode: 'auto', acceptAutoRisks: value });
      expect(message).toContain(
        `chat: auto's risks are version ${String(AUTO_RISKS_VERSION)}; read them below and pass --accept-auto-risks ${String(AUTO_RISKS_VERSION)} to accept them for this run.`,
      );
      expect(message).toContain(AUTO_RISKS_TEXT.title);
      expect(message).toContain(AUTO_RISKS_TEXT.stops[0]);
    },
  );
});
