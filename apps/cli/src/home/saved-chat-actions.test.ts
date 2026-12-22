import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readSessionExportMarker } from '@relavium/core';
import { createClient, createSessionStore, runMigrations } from '@relavium/db';
import type { AgentSessionRecord } from '@relavium/shared';
import type { Key } from 'ink';
import { it, expect, vi } from 'vitest';
import { nameFixture } from '../chat/name-test-support.js';
import { flush, waitFor } from '../render/tui/harness-util.js';
import {
  createNativePromptChannel,
  type NativePromptSnapshot,
} from '../render/tui/native-prompt-channel.js';
import { runSessionPicker, resumePopup } from './session-picker.js';
import { savedChatActions } from './saved-chat-actions.js';

const key: Key = {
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

it.each(['home', 'chat', 'standalone'] as const)(
  'reviews the selected chat from %s Resume before writing and returns to the filtered row',
  async (origin) => {
    // Load the lazy view before the bounded prompt-turn waits.
    await import('../popups/export-popup.js');
    const root = realpathSync(mkdtempSync(join(tmpdir(), 'relavium-resume-export-')));
    const homeDir = join(root, 'home'),
      cwd = join(root, 'work');
    const client = createClient(':memory:');
    let now = 50000;
    const channel = createNativePromptChannel({ now: () => now });
    const { ui } = channel;
    let visible: NativePromptSnapshot | undefined;
    ui.bindVisibility((snapshot) => visible === snapshot);
    const show = async (kind: NativePromptSnapshot['kind']) => {
      const ready = () =>
        ui.getSnapshot().kind === kind && (kind !== 'picker' || !ui.getSnapshot().picker?.loading);
      await waitFor(ready);
      expect(ui.getSnapshot().kind).toBe(kind);
      if (kind === 'picker') expect(ui.getSnapshot().picker?.loading).not.toBe(true);
      visible = ui.getSnapshot();
      ui.shown(visible);
      now += 2500;
      return visible;
    };
    try {
      mkdirSync(homeDir);
      mkdirSync(cwd);
      runMigrations(client.db);
      const store = createSessionStore(client.db);
      const createdAt = '2026-12-17T00:00:00.000Z';
      const session: AgentSessionRecord = {
        id: 'a',
        agentSlug: 'coder',
        context: { workingDir: cwd, fsScopeTier: 'project' },
        status: 'ended',
        totalInputTokens: 0,
        totalOutputTokens: 0,
        totalCostMicrocents: 0,
        totalConservativeMicrocents: 0,
        createdAt,
        updatedAt: createdAt,
      };
      for (const id of ['a', 'b']) {
        store.createSession({ ...session, id });
        nameFixture(client.db, id, cwd, 'Same task');
      }
      const claimSessionWriter = vi.fn(() => () => {});
      const assertAdmitting = () => {};
      const flow = origin === 'standalone' ? channel.flow : resumePopup(channel.flow, origin);
      let held = false;
      const actions = savedChatActions({
        held: () => held,
        flow: { ...flow, chord: channel.flow.chord },
        opened: { db: client.db, store, claimSessionWriter, close: () => {} },
        cwd,
        homeDir,
        assertAdmitting,
      });
      const picked = runSessionPicker({
        flow,
        store,
        actions,
        cwd,
        assertAdmitting,
        runRead: (read) => read(),
        now: () => Date.parse(createdAt),
      });
      const down = { ...key, downArrow: true },
        enter = { ...key, return: true },
        escape = { ...key, escape: true },
        ctrl = { ...key, ctrl: true };
      const target = '.relavium/workflows/exported-session-a.relavium.yaml';
      const path = join(cwd, target);
      const selected = async () => {
        const row = await show('picker');
        expect(row.display).toBe('task');
        expect(row.options[row.selected]?.value).toBe('a');
        return row;
      };
      const expectRefused = async () => {
        await flush();
        expect(ui.getSnapshot().kind).toBe('chord');
        expect(claimSessionWriter).not.toHaveBeenCalled();
        expect(store.readExport('a')?.seed).toBe('pending');
        expect(existsSync(path)).toBe(false);
      };
      const review = async (checkUnseen = false) => {
        await selected();
        ui.input('x', ctrl);
        await show('select');
        ui.input('', down);
        await show('select');
        ui.input('', down);
        const menu = await show('select');
        expect(menu.options[menu.selected]?.label).toBe('Review export');
        ui.input('', enter);
        if (checkUnseen) {
          await waitFor(() => ui.getSnapshot().kind === 'chord');
          expect(ui.getSnapshot().kind).toBe('chord');
          // Let the opening lock expire without acknowledging the review frame.
          now += 2500;
          ui.input('y', ctrl);
          await expectRefused();
        }
        const chord = await show('chord');
        expect(chord.details).toContain(target);
        expect(chord.details.join(' ')).not.toContain('PRIVATE_EXAMPLE');
        expect(chord.details.join(' ')).toMatch(/new file.*scaffold/i);
        expect(existsSync(path)).toBe(false);
      };
      try {
        await show('picker');
        ui.paste('task');
        await show('picker');
        ui.input('', down);
        await review(true);
        ui.input('', escape);
        await review();
        ui.input('y', { ...ctrl, eventType: 'repeat' });
        await expectRefused();
        now += 2500;
        ui.input('n', ctrl);
        await review();
        held = true;
        ui.input('y', ctrl);
        expect((await selected()).note).toContain('Chat in use');
        expect(existsSync(path)).toBe(false);
        held = false;
        await review();
        expect(claimSessionWriter).not.toHaveBeenCalled();
        expect(store.readExport('a')?.seed).toBe('pending');
        store.appendMessage({
          id: 'm1',
          sessionId: 'a',
          role: 'user',
          sequenceNumber: 0,
          timestamp: createdAt,
          content: [{ type: 'text', text: 'PRIVATE_EXAMPLE' }],
        });
        store.appendMessage({
          id: 'm2',
          sessionId: 'a',
          role: 'assistant',
          sequenceNumber: 1,
          timestamp: createdAt,
          content: [{ type: 'text', text: 'Received.' }],
        });
        ui.input('y', ctrl);
        expect((await selected()).note).toContain('Export unavailable');
        expect(store.readExport('a')?.seed).toBe('pending');
        await review();
        ui.input('y', ctrl);
        expect((await show('select')).details).toContain(target);
        expect(readFileSync(path, 'utf8')).toContain('PRIVATE_EXAMPLE');
        expect(readSessionExportMarker(readFileSync(path, 'utf8'))).toBe('a');
        expect(store.readExport('a')?.seed).toBe('fixed');
        expect(store.readExport('b')?.seed).toBe('pending');
        ui.input('', enter);
        await selected();
        ui.input('', escape);
        expect(await picked).toBeUndefined();
      } finally {
        channel.flow.cancel();
        await picked;
      }
    } finally {
      ui.dispose();
      client.sqlite.close();
      rmSync(root, { recursive: true, force: true });
    }
  },
);
