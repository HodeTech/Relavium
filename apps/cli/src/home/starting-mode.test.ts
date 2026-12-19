import { appendFileSync, writeFileSync } from 'node:fs';
import type { AgentDefinition } from '@relavium/core';
import { AgentSchema } from '@relavium/shared';
import { describe, expect, it, vi } from 'vitest';
import { currentStep, highlightedRow } from '../popups/popup-reducer.js';
import { assertStartingModeDispatch } from '../chat/starting-mode.js';
import * as osKeychain from '../secrets/os-keychain.js';
import type { HomeChatSession } from '../render/tui/home-controller.js';
import { answerModelsPopup, openModelsPopup } from './models-popup.test-support.js';
import { plain, fullHint, deferred, fixture } from './starting-mode.test-support.js';

describe('Home configured starting modes and frozen clear binding', () => {
  it.each(['plan', 'invalid'])(
    'live doctor observes %s through the original owned authority',
    async (observed) => {
      const keychain = vi.spyOn(osKeychain, 'createOsKeychainStore').mockReturnValue({
        get: () => null,
        set: () => undefined,
        delete: () => false,
      });
      const f = await fixture({ mode: 'auto', owned: true });
      try {
        f.command('first');
        const prior = await f.ready();
        const selection = f.fresh[0]?.built.startingMode;
        const confirm = f.fresh[0]?.policy()?.confirm;
        if (selection === undefined || confirm === undefined)
          throw new Error('Missing original auto policy');
        const guard = () =>
          assertStartingModeDispatch(
            selection.authority,
            confirm,
            'write_file',
            new Set(['write_file']),
          );
        expect(guard).not.toThrow();
        if (observed === 'plan') f.writeMode('plan');
        else writeFileSync(f.configPath, '[preferences]\ndefault_mode="PRIVATE_INVALID_MODE"\n');
        f.command('/doctor');
        // `/doctor` is a popup over the chat now (ADR-0148 §8): its quick tier reads the configuration through the session's probes in the
        // work it starts. Once its checks have landed it is closed, as a person closes it, and the chat is in front again.
        const popups = f.props.popups;
        if (popups === undefined) throw new Error('the Home has a popup host');
        await vi.waitFor(() =>
          expect(popups.getSnapshot().frame?.steps[0]?.content.kind).toBe('list'),
        );
        popups.closeAll('escape');
        await f.ready();
        expect(guard, 'W2_STARTUP_HOME_DOCTOR_OBSERVATION').toThrow('revoked');
        expect(f.props.controller.getSnapshot().session).toBe(prior);
        expect(f.stdout.frames.join(' ')).not.toContain('PRIVATE_INVALID_MODE');
      } finally {
        await f.close();
        keychain.mockRestore();
      }
    },
  );
  it('reads MCP registrations added or disabled after Home opened on start and resume', async () => {
    const f = await fixture({ mode: 'ask' });
    try {
      appendFileSync(
        f.configPath,
        '\n[[mcp_servers]]\nname="fixture"\ntransport="stdio"\ncommand="fixture"\n',
      );
      f.command('first');
      await f.ready();
      expect(f.freshOptions[0]?.mcpRegistrations).toMatchObject([{ name: 'fixture' }]);
      f.command('/exit');
      await vi.waitFor(() => expect(f.props.controller.getSnapshot().mode).toBe('home'));
      appendFileSync(f.configPath, 'disabled=true\n');
      await f.resume();
      expect(f.resumedOptions[0]?.mcpRegistrations).toMatchObject([
        { name: 'fixture', disabled: true },
      ]);
    } finally {
      await f.close();
    }
  });

  it('binds first publication/frame and policy together for fresh, clear, resume and reseat', async () => {
    const f = await fixture({ mode: 'auto' });
    try {
      f.command('first');
      const first = await f.ready();
      expect(f.publications[0]?.mode).toBe('auto');
      expect(f.firstFrames.get(first)).toContain('auto mode');
      expect(f.publications[0]?.policy?.advertise?.('write_file')).toBe(true);
      expect(f.publications[0]?.policy?.advertise?.('http_request')).toBe(false);
      await expect(
        f.publications[0]?.policy?.confirm?.({
          toolId: 'write_file',
          action: 'fs_write',
          preview: { path: 'notes.md' },
        }),
      ).resolves.toMatchObject({ outcome: 'approve' });

      f.writeMode('plan');
      f.command('/clear');
      await f.confirmDiscard();
      const cleared = await f.ready(first);
      expect(cleared.sessionId).not.toBe(first.sessionId);
      expect(f.publications[1]?.mode).toBe('plan');
      expect(f.firstFrames.get(cleared)).toContain('plan mode');
      expect(f.publications[1]?.policy?.advertise?.('write_file')).toBe(false);
      expect(f.freshOptions[1]?.agent).toBe(f.fresh[0]?.built.agent);
      f.command('save the fresh conversation');
      await f.ready();
      f.command('/exit');
      await vi.waitFor(() => expect(f.props.controller.getSnapshot().mode).toBe('home'));

      f.writeMode('accept-edits');
      const resumed = await f.resume();
      expect(resumed.sessionId).toBe(cleared.sessionId);
      expect(f.publications[2]?.mode).toBe('accept-edits');
      expect(f.firstFrames.get(resumed)).toContain('accept-edits mode');
      const decision = f.publications[2]?.policy?.confirm?.({
        toolId: 'write_file',
        action: 'fs_write',
        preview: { path: 'notes.md' },
      });
      // accept-edits applies a file edit without a card (ADR-0130): the decision is immediate, nothing is asked.
      await expect(decision).resolves.toMatchObject({ outcome: 'approve' });
      expect(resumed.store.getSnapshot().approval).toBeUndefined();

      f.writeMode('ask');
      // The `/models` popup's `This chat` on opus (a real Home root is mounted: its slot acknowledges the popup's frames).
      await answerModelsPopup(f.props, 'claude-opus-5-5', { live: true });
      const reseated = await f.ready(resumed);
      expect(reseated.sessionId).toBe(resumed.sessionId);
      expect(f.publications[3]?.mode).toBe('ask');
      expect(f.firstFrames.get(reseated)).toContain('ask mode');
      // ask offers every granted tool and asks for each governed action (ADR-0130).
      expect(f.publications[3]?.policy?.advertise).toBeUndefined();
      const asked = f.publications[3]?.policy?.confirm?.({
        toolId: 'write_file',
        action: 'fs_write',
        preview: { path: 'notes.md' },
      });
      expect(reseated.store.getSnapshot().approval).toBeDefined();
      reseated.store.answerApproval({ outcome: 'reject' });
      await expect(asked).resolves.toMatchObject({ outcome: 'reject' });
    } finally {
      await f.close();
    }
  });

  it.each(['older-built-in', 'authored-same-id'] as const)(
    'clear preserves a frozen %s snapshot without upgrading its grant',
    async (kind) => {
      const agent: AgentDefinition = AgentSchema.parse({
        id: 'relavium-chat',
        model: 'claude-sonnet-4-6',
        provider: 'anthropic',
        system_prompt:
          kind === 'older-built-in'
            ? 'Older built-in read-only snapshot.'
            : 'Authored agent with the same id.',
        tools:
          kind === 'older-built-in' ? ['read_file', 'list_directory', 'git_status'] : ['read_file'],
      });
      const f = await fixture({ mode: 'plan', seedAgent: agent });
      try {
        const resumed = await f.resume();
        expect(f.restored[0]?.built.agent).toEqual(agent);
        f.writeMode('accept-edits');
        f.command('/clear');
        await f.confirmDiscard();
        const cleared = await f.ready(resumed);
        expect(cleared.sessionId).not.toBe('saved-frozen');
        expect(f.freshOptions[0]?.agent).toBe(f.restored[0]?.built.agent);
        expect(f.fresh[0]?.built.agent).toEqual(agent);
        expect(f.fresh[0]?.built.agent.tools).not.toContain('write_file');
        expect(f.fresh[0]?.built.agent.tools).not.toContain('edit_file');
        expect(f.freshOptions[0]?.cwd).toBe(f.cwd);
        expect(f.restored[0]?.built.fsPolicy).toBeDefined();
        expect(f.freshOptions[0]?.fsPolicy).toBe(f.restored[0]?.built.fsPolicy);
        expect(cleared.store.getSnapshot().mode).toBe('accept-edits');
      } finally {
        await f.close();
      }
    },
  );

  it('a failed narrower clear build revokes the retained auto host before publication', async () => {
    const f = await fixture({
      mode: 'auto',
      refuseFreshAttempt: 2,
    });
    try {
      f.command('first');
      const prior = await f.ready();
      const selection = f.fresh[0]?.built.startingMode;
      const hook = f.fresh[0]?.policy()?.confirm;
      if (selection === undefined || hook === undefined)
        throw new Error('Missing actual auto host policy');
      expect(() =>
        assertStartingModeDispatch(
          selection.authority,
          hook,
          'write_file',
          new Set(['write_file']),
        ),
      ).not.toThrow();
      f.writeMode('plan');
      f.command('/clear');
      await f.confirmDiscard();
      await vi.waitFor(() => expect(f.props.controller.getSnapshot().submitBusy).toBe(false));
      expect(f.props.controller.getSnapshot().session).toBe(prior);
      expect(f.freshOptions[1]?.startingMode?.mode).toBe('plan');
      expect(f.publications).toHaveLength(1);
      expect(() =>
        assertStartingModeDispatch(
          selection.authority,
          hook,
          'write_file',
          new Set(['write_file']),
        ),
      ).toThrow('revoked');
      f.command('/mode plan');
      expect(prior.store.getSnapshot().mode).toBe('plan');
      await f.ready();
      expect(f.fresh[0]?.policy()?.advertise?.('write_file')).toBe(false);
      f.command('continue after the refused replacement');
      await vi.waitFor(() => expect(prior.store.getSnapshot().state.turnCount).toBe(2));
      await f.ready();
      expect(f.props.controller.getSnapshot().session).toBe(prior);
      expect(prior.store.getSnapshot().state.turnCount).toBe(2);
      f.command('/exit');
      await vi.waitFor(() => expect(f.props.controller.getSnapshot().mode).toBe('home'));
    } finally {
      await f.close();
    }
  });

  it.each([false, true])(
    'malformed config refuses /models visibly without widening a retained host (chat=%s)',
    async (retained) => {
      const f = await fixture({ mode: 'auto', owned: retained });
      try {
        let prior: HomeChatSession | undefined;
        if (retained) {
          f.command('first');
          prior = await f.ready();
        }
        const selection = f.fresh[0]?.built.startingMode;
        const hook = f.fresh[0]?.policy()?.confirm;
        writeFileSync(f.configPath, '[preferences]\ndefault_mode="PRIVATE_INVALID_MODE"\n');
        // Both scopes now read all defaults on open. A failed read stops
        // selection before the form, including in a retained live chat.
        const popups = await openModelsPopup(f.props, { live: true });
        expect(popups.getSnapshot().frame?.steps[0]?.content).toMatchObject({
          kind: 'error',
          what: 'Could not read the chat settings.',
        });
        await vi.waitFor(() =>
          expect(
            f.stdout.frames.some((frame) =>
              plain(frame).includes('Could not read the chat settings.'),
            ),
          ).toBe(true),
        );
        expect(f.props.controller.getSnapshot().notice).toBeUndefined();
        popups.input('', { escape: true });
        expect(f.props.popups?.getSnapshot().open).toBe(false);
        expect(f.props.controller.getSnapshot().session).toBe(prior);
        expect(f.error()).toBeUndefined();
        expect(f.ownership?.registry.termination).toBeUndefined();
        expect(f.stdout.frames.map(plain).join(' ')).not.toContain('PRIVATE_INVALID_MODE');
        if (retained) {
          if (selection === undefined || hook === undefined)
            throw new Error('Missing retained auto policy');
          expect(() =>
            assertStartingModeDispatch(
              selection.authority,
              hook,
              'write_file',
              new Set(['write_file']),
            ),
          ).toThrow('revoked');
        }
      } finally {
        await f.close();
        if (f.ownership !== undefined) expect(f.ownership.registry.activeOwners).toBe(0);
      }
    },
  );
});

describe('Home hint acknowledgement through actual measured Ink output', () => {
  it.each([false, true])(
    'records only after complete displayed hint and rewrite disclosure (inline=%s)',
    async (inline) => {
      const f = await fixture({ hintShown: false, inline });
      try {
        f.command('first');
        const first = await f.ready();
        expect(f.hintFrames[0]).toBe(false);
        expect(f.rewriteFrames[0]).toBe(false);
        expect(f.hintRecorded()).toBe(true);
        expect(f.firstFrames.get(first)).toContain('ask mode');
        f.command('/clear');
        await f.confirmDiscard();
        const fresh = await f.ready(first);
        expect(
          fresh.store
            .getSnapshot()
            .state.transcript.some((entry) => entry.text.startsWith('You started in ask mode.')),
        ).toBe(false);
      } finally {
        await f.close();
      }
    },
  );

  it('does not record a clipped one-row hint and retries only on a new visible activation', async () => {
    const f = await fixture({
      hintShown: false,
      beforeFreshReturn: (_built, attempt, resize) => {
        if (attempt === 1) resize(1);
      },
    });
    try {
      f.command('first');
      const first = await f.ready();
      expect(f.hintFrames).toEqual([]);
      expect(f.hintRecorded()).toBe(false);
      f.resize(30);
      await vi.waitFor(() => expect(f.stdout.frames.some(fullHint)).toBe(true));
      expect(f.hintRecorded()).toBe(false);
      f.command('/clear');
      await f.confirmDiscard();
      await f.ready(first);
      expect(f.hintRecorded()).toBe(true);
    } finally {
      await f.close();
    }
  });

  it('does not record when the output closes during the actual hint paint', async () => {
    const f = await fixture({ hintShown: false });
    try {
      f.closeHintOutput();
      f.command('first');
      await f.outcome;
      expect(f.hintFrames[0]).toBe(false);
      expect(f.hintRecorded()).toBe(false);
      expect(String(f.error())).toContain('terminal output closed');
    } finally {
      await f.close();
    }
  });

  it('does not consume the hint in a background build discarded before active publication', async () => {
    const gate = deferred();
    const building = deferred();
    const f = await fixture({
      hintShown: false,
      beforeFreshReturn: async () => {
        building.release();
        await gate.promise;
      },
    });
    try {
      f.command('discard this build');
      await building.promise;
      expect(f.hintRecorded()).toBe(false);
      f.props.controller.handleKey('c', { ctrl: true });
      gate.release();
      await f.outcome;
      expect(f.publications).toEqual([]);
      expect(f.hintFrames).toEqual([]);
      expect(f.hintRecorded()).toBe(false);
    } finally {
      gate.release();
      await f.close();
    }
  });
});

it.each([false, true])(
  'suppresses a stale exit hint after Home archives the last saved chat (inline %s)',
  async (inline) => {
    const f = await fixture({ inline });
    const wait = async (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
    const until = async (check: () => void) => vi.waitFor(check, { timeout: 5000 });
    const popups = f.props.popups;
    let id = '';
    try {
      if (!popups) throw new Error('Missing popup host');
      const frame = () => popups.getSnapshot().frame;
      const state = () => {
        const current = frame();
        return current && currentStep(current).state;
      };
      const row = () => {
        const current = frame();
        return current && highlightedRow(current)?.id;
      };
      f.command('test');
      id = (await f.ready()).sessionId;
      f.command('/exit');
      await until(() => expect(f.props.controller.getSnapshot().mode).toBe('home'));
      f.command('/settings maintenance');
      await until(() => expect(row()).toBe('chat-history'));
      await wait(550);
      for (const next of ['workflow-history', 'activity-history', 'archive-history']) {
        f.input.push('\x1b[B');
        await until(() => expect(row()).toBe(next));
      }
      f.input.push('\r');
      await until(() => {
        expect(frame()?.spec.id).toBe('history-maintenance-archive');
        expect(state()?.content.kind).toBe('report');
      });
      await wait(550);
      f.input.push('\r');
      await until(() => expect(state()?.chordArmed).toBe(true));
      await wait(1550);
      f.input.push('\x19');
      await until(() =>
        expect(JSON.stringify(state()?.content)).toContain('Archived 1 conversation'),
      );
      expect(f.store.loadSession(id)).toBeUndefined();
    } finally {
      popups?.closeAll('escape');
      await f.close();
    }
    expect(f.stdout.frames.join('')).not.toContain('relavium chat resume ' + id);
  },
  30000,
);
