import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import type { AgentDefinition } from '@relavium/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { buildChatSession } from '../chat/session-host.js';
import { scriptedResolver, textTurn } from '../chat/test-support.js';
import { resolveConfig } from '../config/resolve.js';
import { createDelegationSessionFactory } from './session.js';

let cwd: string;
let home: string;

beforeEach(() => {
  cwd = realpathSync(mkdtempSync(join(tmpdir(), 'relavium-child-session-work-')));
  home = realpathSync(mkdtempSync(join(tmpdir(), 'relavium-child-session-home-')));
});

afterEach(() => {
  rmSync(cwd, { recursive: true, force: true });
  rmSync(home, { recursive: true, force: true });
});

const CHILD: AgentDefinition = {
  id: 'pr-reviewer',
  provider: 'anthropic',
  model: 'claude-test',
  system_prompt: 'Review the supplied change and return evidence.',
  tools: ['read_file'],
};

describe('the delegated child-session factory', () => {
  it('builds a one-shot child with the host’s capabilities and no delegation of its own', async () => {
    const build = createDelegationSessionFactory({
      buildSession: buildChatSession,
      cwd,
      projectConfigDir: undefined,
      homeDir: home,
      providers: scriptedResolver([textTurn('the child answer')]),
      chat: resolveConfig({}).chat,
      now: Date.now,
      uuid: () => 'child-session',
    });
    const built = await build(CHILD, {
      maxCostMicrocents: 10_000_000,
      onListenerError: (note) => {
        throw new Error(note);
      },
    });
    const events: string[] = [];
    const unsubscribe = built.handle.subscribe((event) => {
      if (event.type === 'session:turn_completed')
        events.push(event.error?.message ?? event.stopReason);
    });
    try {
      built.session.start();
      await built.session.sendMessage('[Delegated task]\nReview the diff');
      expect(events).toEqual(['stop']);
      expect(built.wiredTools).toContain('read_file');
      for (const forbidden of [
        'delegate_task',
        'invoke_agent',
        'list_agents',
        'delegation_status',
        'delegation_control',
        'save_agent',
        'ask_user',
      ])
        expect(built.wiredTools).not.toContain(forbidden);
    } finally {
      unsubscribe();
      built.session.cancel();
      await built.whenHostSafeToClose();
      await built.closeOutputStore?.();
      await built.closeMcp?.();
    }
  });

  it('refuses a child whose provider has no usable key', async () => {
    const build = createDelegationSessionFactory({
      buildSession: buildChatSession,
      cwd,
      projectConfigDir: undefined,
      homeDir: home,
      providers: {
        resolveProvider: () => undefined,
        keyFor: () => {
          throw new Error('no key');
        },
        hasKey: () => false,
      },
      chat: resolveConfig({}).chat,
      now: Date.now,
      uuid: () => 'child-session',
    });
    await expect(
      build(CHILD, { maxCostMicrocents: undefined, onListenerError: vi.fn() }),
    ).rejects.toThrow(/key/i);
  });
});
