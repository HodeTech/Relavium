import { createSessionHandle, RunEventBus } from '@relavium/core';
import { describe, expect, it, vi } from 'vitest';

import { AUTO_RISKS_TEXT } from '../../chat/auto-risks-text.js';
import { SessionWorkOwner } from '../../chat/session-work-owner.js';
import { autoRisksFake } from '../../popups/auto-risks.test-support.js';
import type { SettingsPort } from '../../popups/settings-port.js';
import { invocationFixture } from '../../process/invocation.test-support.js';
import { OwnedTtyInput, OwnedTtyOutput } from '../../test-support.js';
import { createSuspendPort } from '../suspend.js';
import { driveInk } from './chat-ink.js';
import { createChatStore } from './chat-store.js';
import { INLINE_TRANSCRIPT_BOUND } from './session-view-model.js';

/**
 * A typed `/mode auto` without the operator's acceptance opens the `/mode` popup with the text of the risks over its list
 * ([ADR-0174](../../../../../docs/decisions/0174-auto-acts-on-its-own-once-the-person-has-accepted-its-risks.md) §3): the stand-alone chat's real
 * `driveInk` over an installed Ink routes the line to the popup AND asks it to open on the text (the routing's `risksFirst`), so the line never
 * reaches the session's dispatch, nothing is applied, and the person reads before anything can be accepted.
 */
describe('driveInk opens the text for a typed `/mode auto` without the acceptance', () => {
  it('draws the text of the risks (not the plain list), keeps the line from the session, and applies nothing', async () => {
    const f = invocationFixture();
    const owner = new SessionWorkOwner(f.invocation, 'chat', {
      cancel: () => undefined,
      cleanup: () => Promise.resolve(),
    });
    const input = new OwnedTtyInput();
    const output = new OwnedTtyOutput();
    const stderr = new OwnedTtyOutput();
    const store = createChatStore(false, undefined, INLINE_TRANSCRIPT_BOUND);
    const popupClosed = vi.spyOn(store, 'noteQueueOverlayEscape');
    const bus = new RunEventBus({ now: () => new Date(0).toISOString() });
    const handle = createSessionHandle(bus, 'risks-first', () => undefined, 16, 'subscribe-only');
    const lines: string[] = [];
    let requestedExit = false;
    let activated = false;
    const applied: string[] = [];
    const risks = autoRisksFake({ accepted: false });
    const settings: SettingsPort = {
      surface: 'standalone-chat',
      announce: () => undefined,
      mode: {
        scope: 'chat',
        current: () => 'ask',
        startup: () => 'ask',
        apply: (mode) => {
          applied.push(mode);
          return true;
        },
        saveStartupDefault: () => Promise.resolve({ kind: 'said' }),
        autoRisks: risks,
      },
    };
    let interrupt: (() => void) | undefined;
    const driving = driveInk({
      workOwner: owner,
      handle,
      store,
      suspendPort: createSuspendPort(),
      subscribeInterrupt: (listener) => {
        interrupt = listener;
        return () => {
          interrupt = undefined;
        };
      },
      startSession: () => undefined,
      onActivated: () => {
        activated = true;
      },
      processLine: (line) => {
        lines.push(line);
        if (line === '/exit') requestedExit = true;
        return Promise.resolve();
      },
      shouldStop: () => requestedExit,
      stopReason: () => 'exit',
      settings,
      setAnnouncer: vi.fn(),
      io: {
        env: {},
        stdoutIsTty: true,
        stdinIsTty: true,
        stdin: input,
        nativeStdin: input,
        nativeStdout: output,
        nativeStderr: stderr,
        writeOut: (text) => {
          output.write(text);
        },
        writeErr: (text) => {
          stderr.write(text);
        },
        writeOutAcknowledged: (text) =>
          new Promise<void>((resolve, reject) => {
            output.write(text, (cause) =>
              cause === null || cause === undefined ? resolve() : reject(cause),
            );
          }),
        writeErrAcknowledged: (text) =>
          new Promise<void>((resolve, reject) => {
            stderr.write(text, (cause) =>
              cause === null || cause === undefined ? resolve() : reject(cause),
            );
          }),
      },
      global: {
        configPath: undefined,
        cwd: process.cwd(),
        json: false,
        color: false,
        verbosity: 'normal',
        noAltScreen: true,
      },
    });
    const settled = driving.then(
      () => undefined,
      () => undefined,
    );
    try {
      await vi.waitFor(() => expect(activated).toBe(true));
      input.push('/mode auto');
      await vi.waitFor(() => expect(output.frames.join('')).toContain('/mode auto'));
      input.push('\r');
      await vi.dynamicImportSettled();
      // The first thing on screen is the text of the risks: its title is the first line a person reads.
      await vi.waitFor(() => expect(output.frames.join('')).toContain(AUTO_RISKS_TEXT.title));
      expect(lines).toEqual([]); // the line never reached the session's dispatch
      expect(applied).toEqual([]);
      expect(risks.writes()).toBe(0);
      // Wait for the list and then its close so a pending Esc cannot absorb the next key.
      const beforeList = output.frames.length;
      input.push('\u001b');
      await vi.waitFor(() =>
        expect(output.frames.slice(beforeList).join('')).toContain('Choose how the agent'),
      );
      expect(popupClosed).not.toHaveBeenCalled();
      input.push('\u001b');
      await vi.waitFor(() => expect(popupClosed).toHaveBeenCalledOnce());
      const beforeExit = output.frames.length;
      input.push('/exit');
      await vi.waitFor(() => expect(output.frames.slice(beforeExit).join('')).toContain('/exit'));
      input.push('\r');
      await vi.waitFor(() => expect(lines).toEqual(['/exit']));
      await driving;
    } finally {
      // Wake the driver on a failed assertion so teardown cannot hide it.
      requestedExit = true;
      interrupt?.();
      await settled;
    }
  });
});
