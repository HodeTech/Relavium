/** ADR-0291. Visible acknowledgement must not wait for a child's final join. */
import { expect, it, vi } from 'vitest';
import { WorkerProjection } from '../delegation/worker-activity.js';
import { createDelegationsActivityPort } from '../home/hosted-activity.js';
import { highlightedRow } from '../popups/popup-reducer.js';
import { releaseRow } from '../popups/release-session.js';
import { mountHostedChat, mountStandaloneChat } from '../render/tui/surface-matrix/chat-host.js';
import { KEYS } from '../render/tui/surface-matrix/home-host.js';
import { liveTerminal } from '../render/tui/surface-matrix/live-terminal.js';
import { FRAME_MS } from '../render/tui/tui-constants.js';
import { ReleaseHost } from './release-host.js';
import { cleanups, rig } from './release-run.test-support.js';

const cases = [
  { sections: 2, storageFault: false },
  { sections: 10, storageFault: true },
  { sections: 10, storageFault: false },
  { sections: 20, storageFault: false },
].flatMap((scenario) =>
  (['home-chat', 'standalone-chat'] as const).flatMap((surface) =>
    (['inline', 'alt'] as const).map((renderer) => ({ ...scenario, surface, renderer })),
  ),
);

it.each(cases)(
  'acknowledges Stop before releasing active readers in $surface $renderer with $sections sections (storage fault $storageFault)',
  async ({ sections, storageFault, surface, renderer }) => {
    const { context, input, requests, tree, policy, root, client } = await rig(sections);
    let unlock = () => {};
    const blocked = new Promise<void>((resolve) => {
      unlock = resolve;
    });
    let waiting = 0;
    const storage = {
      db: client.db,
      access: {
        sessionId: root.sessionId,
        project: 'a'.repeat(64),
        recipient: 'b'.repeat(64),
        current: () => true,
        policyRevision: () => 0,
        permits: () => true,
        now: context.host.now,
      },
    };
    let fail = () => {};
    const failure = new Promise<void>((resolve) => {
      fail = resolve;
    });
    let first = true;
    const release = new ReleaseHost(
      {
        ...context,
        ...(storageFault ? { storage } : {}),
        host: {
          ...context.host,
          buildSession: async (options) => {
            const child = await context.host.buildSession(options);
            const fails = first && sections !== 2;
            first = false;
            return {
              ...child,
              whenHostSafeToClose: async () => {
                await child.whenHostSafeToClose();
                waiting++;
                if (fails) {
                  await failure;
                  if (storageFault) waiting--;
                  throw Error('Cleanup unconfirmed');
                }
                await blocked;
                waiting--;
              },
              closeOutputStore: async () => {
                if (fails && !storageFault) {
                  await blocked;
                  waiting--;
                }
                await child.closeOutputStore?.();
              },
            };
          },
        },
      },
      () => input,
    );
    cleanups.push(() => release.close());
    const operator = { ...new WorkerProjection().operator, release };
    const activity = createDelegationsActivityPort({
      operator,
      list: () => [],
      stop: () => false,
      result: operator.result,
    });
    const terminal = liveTerminal(80, 24);
    const setup = { reports: { surface, activity }, hosted: { home: terminal.setup } };
    const variant = { renderer, color: false, size: { cols: 80, rows: 24 } };
    const options = { maxFps: Math.max(1, Math.round(1000 / FRAME_MS)) };
    const m =
      surface === 'home-chat'
        ? await mountHostedChat(variant, setup, options)
        : mountStandaloneChat(variant, setup, options);
    // The inline emulator keeps scrollback. Only the last screenful is visible.
    const screen = () => m.frame().slice(-variant.size.rows).join('\n');
    const visible = (label: string) => expect.poll(screen, { timeout: 3500 }).toContain(label);
    const closingWarnings = async () => {
      if (storageFault) {
        await visible('storage failed · cost uncertain');
        expect(screen()).not.toContain('0 s left');
      } else {
        await visible('cost uncertain');
        await visible('0 s left · unresolved sections 10 · undecided 10 · unchecked 0');
      }
    };
    const press = (key: string) => {
      m.skip(2300);
      m.key(key);
    };
    const shown = vi.spyOn(m.popups, 'shown');
    // The reducer can move before the renderer acknowledges its new
    // selection. A second key on that unseen frame can be ignored.
    const waitForPaint = () =>
      vi.waitFor(() => expect(shown.mock.calls.at(-1)?.[0]).toBe(m.popups.getSnapshot()), {
        timeout: 3000,
      });
    const selected = () => {
      const frame = m.popupFrame();
      return frame && highlightedRow(frame)?.id;
    };
    try {
      await m.settle();
      const view = release.review(storageFault);
      if (storageFault)
        client.sqlite.exec(
          "CREATE TRIGGER no_space BEFORE UPDATE ON session_artifacts BEGIN SELECT RAISE(ABORT,'full'); END",
        );
      const run = view && release.confirm(view, view.storage);
      if (!run) throw Error('Missing release');
      policy.onSend = () => {
        if (requests.length === 1) run.hold('spending', true);
      };
      await visible('Release review');
      await expect.poll(() => requests.length).toBe(1);
      press(KEYS.down);
      await visible('Inspect progress, pause or stop');
      press(KEYS.enter);
      await visible('Resume requests');
      for (let i = 0; i < 8 && selected() !== 'stop'; i++) {
        await waitForPaint();
        const before = selected();
        press(KEYS.down);
        await expect.poll(selected).not.toBe(before);
      }
      await waitForPaint();
      expect(selected()).toBe('stop');
      press(KEYS.enter);
      await visible('Stop every outstanding reader');
      press(KEYS.enter);
      await visible('Stop all remaining readers?');
      expect(run.inspect().reason).toBeUndefined();
      expect(screen()).not.toMatch(/\bstopped\b/u);
      press(KEYS.ctrlY);
      const stopped = (count: number) =>
        expect
          .poll(() => {
            const frame = screen();
            return /\bstopped\b/u.test(frame) && frame.includes(' ' + count + ' running');
          })
          .toBe(true);
      const readers = Math.min(4, sections);
      await stopped(readers);
      await expect.poll(() => waiting).toBe(readers);
      expect(tree.active).toBe(waiting);
      expect(run.inspect()).toMatchObject({ reason: 'stopped', busy: true, running: waiting });
      if (sections === 20) {
        // The physical join is still blocked. The first Stop must not
        // hide a later reconciliation failure or enable another reader.
        for (let i = 0; i < 6 && selected() !== 'read/4'; i++) {
          await waitForPaint();
          const before = selected();
          press(KEYS.down);
          await expect.poll(selected, { timeout: 3000 }).not.toBe(before);
        }
        await waitForPaint();
        expect(selected()).toBe('read/4');
        press(KEYS.enter);
        await visible('Attempt 4 · generation');
        fail();
        await visible('Review cost uncertain');
        await visible('Attempt 4 · generation');
        press(KEYS.escape);
        await visible('Check /cost. Do not retry.');
        await visible('Charges may increase');
        expect(selected()).toBe('read/4');
        await visible('unknown exposure');
        await visible('Recorded calls ' + run.inspect().requests);
        await stopped(readers);
        expect(run.inspect().unknownExposure).toBe(true);
        terminal.resize(m, { cols: 56, rows: 16 });
        await visible('Enlarge to 80x24');
        press(KEYS.ctrlY);
        await m.settle();
        terminal.resize(m, variant.size);
        await stopped(readers);
        await visible('unknown exposure');
        expect(run.repair()).toBeUndefined();
        expect(run.inspect().running).toBe(waiting);
      } else if (sections === 10) {
        // Distinguish a refused history write from a deadline while
        // other readers still own their slots and keep the join open.
        fail();
        if (!storageFault) {
          await visible('unknown exposure');
          policy.time = 300000;
        }
        await expect.poll(() => m.popupFrame()?.spec.id, { timeout: 3500 }).toBe('activity');
        await closingWarnings();
        await visible('Closing · check /cost');
        expect(release.current).toBe(run);
        expect(release.review()).toBeUndefined();
      }
      unlock();
      await run.done;
      if (sections === 10) {
        await expect.poll(() => release.current).toBeUndefined();
        await closingWarnings();
        await visible('Check provider usage');
      } else await stopped(0);
      if (sections === 20) {
        await visible('unknown exposure');
        expect(releaseRow(release).label).toContain('cost uncertain');
        expect(run.inspect().unknownExposure).toBe(true);
      }
      expect(waiting).toBe(0);
      expect(tree.active).toBe(0);
      expect(run.inspect()).toMatchObject({
        reason: storageFault ? 'withdrawn' : sections === 10 ? 'expired' : 'stopped',
        busy: false,
        running: 0,
      });
      expect(requests).toHaveLength(1);
      expect(m.submitted).toEqual([]);
    } finally {
      fail();
      unlock();
      shown.mockRestore();
      m.unmount();
    }
  },
);
