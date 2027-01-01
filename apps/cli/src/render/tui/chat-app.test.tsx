import type { SessionStreamHandleEvent, ToolApprovalRequest } from '@relavium/core';
import { cleanup, render as renderCapture } from 'ink-testing-library';
import { useStdout } from 'ink';
import type { ComponentProps, ReactElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { ClipboardOutcome } from '../clipboard.js';
import type { ApprovalAnswer } from '../../chat/chat-mode.js';
import { createSuspendPort } from '../suspend.js';
import { ChatApp } from './chat-ink.js';
import { CHAT_HEADER_ROWS } from './chat-layout.js';
import { chatGrid } from './chat-grid.js';
import { liveAnswerRowBudget } from './chat-layout.js';
import { COPIED_TOAST_MS } from './tui-constants.js';
import { createChatStore, type ChatStoreController } from './chat-store.js';
import {
  FULLSCREEN_TRANSCRIPT_BOUND,
  INLINE_TRANSCRIPT_BOUND,
  assertRenderStoreAgree,
} from './session-view-model.js';
import { queueDraft } from './queue-host.js';
import { pauseQueue } from './type-ahead-queue.js';
import { bracketed, settleFrames, waitFor, withoutStyles } from './harness-util.js';

/**
 * Mounted-`ChatApp` component tests (2.6.F Step 3, ADR-0068 part f) — the harness's first end-to-end renders of a
 * REAL surface component through ink-testing-library. Where `chat-input.test.ts` unit-tests the pure reducers and
 * `home-controller.test.ts` drives the ink-free controller, this file exercises the parts that ONLY exist once the
 * component is mounted under ink 7: the `usePaste` bracketed-paste channel (separate from `useInput`), the
 * `Date.now()`-per-render live timer, and the store→`useSyncExternalStore` repaint economy.
 *
 * The two load-bearing pins here:
 *   • SECURITY (ADR-0057) — a bracketed paste can neither ANSWER the fail-closed per-tool approval floor nor LEAK
 *     into the compose buffer. Two facets, two independent discriminators: (1) a Ctrl+Y byte (the answer key —
 *     a bare 'y' answers nothing any more) pasted during a pending approval — ink routes it to `usePaste` (dropped),
 *     never `useInput`; were the handler removed, ink's no-listener fallback re-emits the pasted text to `useInput`,
 *     where the byte parses as Ctrl+Y and WOULD answer the floor (every timing guard is off in that test, so nothing
 *     else could refuse it), so facet 1 fails iff the CHANNEL wiring regresses. (2) a distinctive token pasted during the same approval must not appear in the
 *     frame; were `ChatApp`'s own `approvalPending` gate regressed, the paste would insert and render, so facet 2
 *     fails iff the GATE regresses (independent of the channel).
 *   • 2.5.H frozen-clock — the live-turn elapsed counter tracks WALL time (re-read each render), not a value frozen
 *     at turn start.
 *
 * `afterEach(cleanup)` unmounts every mounted instance even when an assertion throws, so a failing test cannot leak
 * a live ink tree (with its store + stdin listeners) into the rest of the run. Frame assertions poll via
 * {@link waitFor} (never a fixed single yield) because React 19's commit can be deferred under load.
 */

// ink-testing-library supplies an EventEmitter capture, not a native Writable. Declare its working
// output capability explicitly; production output failures are tested with real owned Writable ports.
function WritableCapture(props: { readonly children: ReactElement }): ReactElement {
  const { stdout } = useStdout();
  Object.defineProperty(stdout, 'writable', { value: true });
  return props.children;
}
function render(tree: ReactElement): ReturnType<typeof renderCapture> {
  return renderCapture(<WritableCapture>{tree}</WritableCapture>);
}

afterEach(cleanup);

/**
 * The frame below the chat's header (ADR-0146 §4): the first user line is the session title, drawn in the header's second half, so a message
 * that is the OLDEST entry of the conversation is on screen in the header whether or not the viewport still shows it. An assertion about what the
 * viewport shows reads the frame from the first row under the header.
 */
const belowHeader = (frame: string): string => frame.split('\n').slice(CHAT_HEADER_ROWS).join('\n');

/** Mount `ChatApp` with the minimal REQUIRED props (no optional ports) — the surface under test is the ink
 *  lifecycle + the raw-mode input/paste handlers, so the driver callbacks are inert stubs. */
function mountChat(
  store: ChatStoreController,
  opts: {
    onSuspend?: () => void;
    onActivated?: (flushNotice: () => Promise<void>) => void | Promise<void>;
    onSubmit?: (message: string, display?: string) => Promise<void>;
    runShellCommand?: ComponentProps<typeof ChatApp>['runShellCommand'];
  } = {},
): ReturnType<typeof render> {
  // Self-policing fixture (2.6.C): this helper mounts INLINE, so its store must carry the INLINE bound — the pairing
  // production builds. A divergent fixture would otherwise pass on a DEAD TREE: the tripwire throws inside the
  // component and ink swallows it (no-op error callbacks), leaving an empty frame and a green test.
  assertRenderStoreAgree(false, store.getSnapshot().state.transcriptBound);
  return render(
    <ChatApp
      store={store}
      onSubmit={opts.onSubmit ?? (async () => {})}
      shouldStop={() => false}
      onExit={() => {}}
      onError={() => {}}
      onModeChange={() => {}}
      {...(opts.onSuspend === undefined ? {} : { onSuspend: opts.onSuspend })}
      {...(opts.onActivated === undefined ? {} : { onActivated: opts.onActivated })}
      {...(opts.runShellCommand === undefined ? {} : { runShellCommand: opts.runShellCommand })}
    />,
  );
}

/**
 * The control bytes a terminal sends for the approval card's answer chords; ink maps a byte 0x01..0x1a to
 * `{ ctrl: true, input: <letter> }`. A bare letter is just the letter. Every key that ANSWERS a card is a chord: a letter
 * typed while a turn runs is typing (PR #99), so `y`, `a`, `n`, `c` answer nothing.
 */
const CTRL_Y = '\x19';
const CTRL_N = '\x0e';
const CTRL_R = '\x12';

const approvalReq: ToolApprovalRequest = {
  toolId: 'write_file',
  action: 'fs_write',
  preview: { path: 'notes.md' },
  unredactedPreview: { path: 'notes.md' },
};

const turnStarted = (timestamp: string): SessionStreamHandleEvent => ({
  type: 'session:turn_started',
  sessionId: 'sess-1',
  sequenceNumber: 1,
  timestamp,
});

describe('ChatApp mounted disclosure surface (ADR-0098)', () => {
  it('discloses diagnostic reason output and redacts the submitted approval explanation (ADR-0127)', async () => {
    const store = createChatStore(false, undefined, INLINE_TRANSCRIPT_BOUND);
    const h = mountChat(store);
    await waitFor(() => (h.lastFrame() ?? '').length > 0);
    const pending = store.requestApproval(approvalReq, false);
    await waitFor(() => (h.lastFrame() ?? '').includes('Esc stops the turn'));
    await settleFrames();
    expect(store.getSnapshot().review?.screen).toBe('card');
    // A bare `c` — the letter that used to open the reason box — opens nothing: a letter typed at a card is typing.
    h.stdin.write('c');
    await settleFrames();
    expect(store.getSnapshot().review?.denial, 'a bare c opens no reason box').toBeUndefined();
    h.stdin.write(CTRL_R); // the answer key: Ctrl+R opens the reason box on the card
    await waitFor(() => (h.lastFrame() ?? '').includes('private note'));
    await settleFrames();
    expect(store.getSnapshot().review?.denial).toBe('');
    let typed = '';
    for (const char of `please avoid sk-${'F'.repeat(60)}`) {
      typed += char;
      h.stdin.write(char);
      await waitFor(() => store.getSnapshot().review?.denial === typed);
      expect(store.getSnapshot().review?.denial).toBe(typed);
      await settleFrames();
    }
    h.stdin.write('\r');
    await expect(pending).resolves.toEqual({
      outcome: 'reject',
      reason: 'please avoid [REDACTED]',
    });
  });

  it('renders untrusted denial diagnostics with the neutral hint in the mounted standalone chat', async () => {
    const store = createChatStore(false, undefined, INLINE_TRANSCRIPT_BOUND);
    const h = mountChat(store);
    await waitFor(() => (h.lastFrame() ?? '').length > 0);
    store.apply(turnStarted('2026-11-15T00:00:00.000Z'));
    store.apply({
      type: 'session:turn_completed',
      sessionId: 'sess-1',
      sequenceNumber: 2,
      timestamp: '2026-11-15T00:00:01.000Z',
      stopReason: 'error',
      tokensUsed: { input: 0, output: 0 },
      error: {
        code: 'tool_denied',
        message: `user explanation: sk-${'G'.repeat(60)}`,
        retryable: false,
      },
    });
    await waitFor(() => (h.lastFrame() ?? '').includes('[REDACTED]'));
    expect(h.lastFrame()).toContain('The tool was denied.');
    expect(h.lastFrame()).not.toContain('sk-');
    expect(h.lastFrame()).not.toContain('switch with');
  });

  it.each([false, true])(
    'interrupts activation only with nothing to lose (carried queue: %s)',
    async (carried) => {
      const store = createChatStore(false, undefined, INLINE_TRANSCRIPT_BOUND);
      if (carried) {
        queueDraft(store, 'waiting', [], false);
        store.updateQueue(pauseQueue);
      }
      const submitted: string[] = [];
      let ready = () => {};
      const activation = new Promise<void>((resolve) => {
        ready = resolve;
      });
      const onActivated = vi.fn(() => activation);
      const h = mountChat(store, {
        onActivated,
        onSubmit: (line) => {
          submitted.push(line);
          return Promise.resolve();
        },
      });
      await waitFor(() => onActivated.mock.calls.length === 1);
      Object.defineProperty(h.stdout, 'columns', { value: 80, configurable: true });
      Object.defineProperty(h.stdout, 'rows', { value: 24, configurable: true });
      h.stdout.emit('resize');
      await settleFrames();
      h.stdin.write('\x03');
      await settleFrames();
      if (carried) {
        h.stdin.write('\r');
        await settleFrames();
      }
      ready();
      await settleFrames();
      expect(submitted).toEqual(carried ? [] : ['/cancel']);
      if (carried) {
        h.stdin.write('\r');
        await settleFrames();
        expect(submitted).toEqual([]);
        h.stdin.write('\x03');
        await waitFor(() => (h.lastFrame() ?? '').includes('Discard 1 waiting message?'));
        expect(h.lastFrame()).toContain('Discard 1 waiting message?');
        expect(store.getSnapshot().queue.items).toHaveLength(1);
        expect(submitted).toEqual([]);
      }
    },
  );

  it('activates after commit and displays a notice delivered by the activation hook', async () => {
    const store = createChatStore(false, undefined, INLINE_TRANSCRIPT_BOUND);
    const onActivated = vi.fn(() => store.notice('External effect needs attention.'));
    const h = render(
      <ChatApp
        store={store}
        onActivated={onActivated}
        onSubmit={async () => {}}
        shouldStop={() => false}
        onExit={() => {}}
        onError={() => {}}
        onModeChange={() => {}}
      />,
    );
    await waitFor(() => (h.lastFrame() ?? '').includes('External effect needs attention.'));
    expect(onActivated).toHaveBeenCalledTimes(1);
    store.tick();
    await settleFrames();
    expect(onActivated).toHaveBeenCalledTimes(1);
  });
});

describe('ChatApp `!` shell line (ADR-0118 §3)', () => {
  it('refuses a line with an open quote: nothing runs, nothing is sent, the person is told why', async () => {
    const store = createChatStore(false, undefined, INLINE_TRANSCRIPT_BOUND);
    const ran: string[] = [];
    const sent: string[] = [];
    const { lastFrame, stdin } = mountChat(store, {
      runShellCommand: (command) => {
        ran.push(command);
        return Promise.resolve({ kind: 'ran', exitCode: 0, stdout: '', stderr: '' });
      },
      onSubmit: (message) => {
        sent.push(message);
        return Promise.resolve();
      },
    });
    const frame = (): string => lastFrame() ?? '';
    await waitFor(() => frame().length > 0);
    stdin.write('!echo "oops');
    await waitFor(() => frame().includes('!echo "oops'));
    stdin.write('\r');
    await waitFor(() => frame().includes('a quote is still open'));
    expect(frame()).toContain('a quote is still open'); // waitFor only polls: assert what the person was told
    // The old tokenizer ran this as `echo oops`; what runs must be what was typed, so nothing runs, nothing goes to
    // the model, and the line stays in the editor so the quote can be closed.
    expect(ran).toEqual([]);
    expect(sent).toEqual([]);
    expect(frame()).toContain('!echo "oops');
  });
});

describe('ChatApp — raw Ctrl-Z job-control routing (G0)', () => {
  it.each([false, true])('routes raw Ctrl-Z while activation is pending (%s)', async (pending) => {
    const onSuspend = vi.fn();
    const h = mountChat(createChatStore(false, undefined, INLINE_TRANSCRIPT_BOUND), {
      onSuspend,
      ...(pending ? { onActivated: () => new Promise<void>(() => {}) } : {}),
    });
    await waitFor(() => (h.lastFrame() ?? '').length > 0);

    h.stdin.write('\x1a');
    await waitFor(() => onSuspend.mock.calls.length === 1);
    expect(onSuspend).toHaveBeenCalledTimes(1);
    expect(h.lastFrame() ?? '').not.toContain('^Z');
  });
});

describe('ChatApp bracketed paste — ink-7 usePaste channel (ADR-0068)', () => {
  it.each(['typed', 'pasted', 'split', 'suffix'] as const)(
    'keeps a %s /rename argument out of recall and display text',
    async (mode) => {
      const store = createChatStore(false, undefined, INLINE_TRANSCRIPT_BOUND);
      queueDraft(store, 'held', [], false);
      store.updateQueue(pauseQueue);
      const edits: string[] = [];
      store.bindRenameChat((raw) => {
        edits.push(raw);
      });
      const submitted: { line: string; display: string | undefined }[] = [];
      const { lastFrame, stdin } = mountChat(store, {
        onSubmit: (line, display) => {
          submitted.push({ line, display });
          return Promise.resolve();
        },
      });
      await waitFor(() => !!lastFrame());
      const before = store.getSnapshot().queue;
      const line = '/rename PrivateDraft  @literal';
      const at = mode === 'pasted' ? 0 : mode === 'typed' ? line.length : mode === 'split' ? 3 : 7;
      for (const char of line.slice(0, at)) stdin.write(char);
      if (at < line.length) stdin.write(bracketed(line.slice(at)));
      await settleFrames();
      expect(submitted).toEqual([]);
      expect(edits).toEqual([]);
      stdin.write('\r');
      await settleFrames();
      expect(submitted).toEqual([]);
      expect(edits).toEqual([line]);
      expect(store.getSnapshot().queue).toBe(before);
      stdin.write('\x1b[A');
      await settleFrames();
      expect(lastFrame()).not.toContain('PrivateDraft');
    },
  );

  it('keeps split and bundled rename closed during standalone submission preflight', async () => {
    const store = createChatStore(false, undefined, INLINE_TRANSCRIPT_BOUND);
    const edits: string[] = [];
    store.bindRenameChat((raw) => {
      edits.push(raw);
    });
    let sent = false;
    let finish = () => {};
    const pending = new Promise<void>((resolve) => {
      finish = resolve;
    });
    const { stdin, lastFrame } = mountChat(store, {
      onSubmit: () => {
        sent = true;
        return pending;
      },
    });
    try {
      await waitFor(() => !!lastFrame());
      stdin.write('hold');
      await settleFrames();
      stdin.write('\r');
      await waitFor(() => sent);
      expect(sent).toBe(true);
      stdin.write('\x18');
      await settleFrames();
      expect(store.getSnapshot().queueControls).toBeUndefined();
      stdin.write('\x18r');
      await settleFrames();
      expect(edits).toEqual([]);
    } finally {
      finish();
      await settleFrames();
    }
  });
  it.each(['/spawn reader ', '/tell work-1 ', '/rename '])(
    'hides sensitive input while editing %s',
    async (command) => {
      const store = createChatStore(false, undefined, INLINE_TRANSCRIPT_BOUND);
      const { lastFrame, stdin } = mountChat(store);
      await waitFor(() => !!lastFrame());
      const credential = 'sk-proj-' + 'aB93'.repeat(13);
      stdin.write(bracketed(command + credential));
      await settleFrames();
      expect(lastFrame()).not.toContain('aB93');
      expect(lastFrame()).toContain(command === '/rename ' ? '[name hidden]' : '[request hidden]');
    },
  );

  it.each(['/spawn reader Compare reports', '/tell work-1 Inspect again'])(
    'routes %s to a review at 80 by 24 without recall or chat send',
    async (line) => {
      const store = createChatStore(false, undefined, INLINE_TRANSCRIPT_BOUND);
      const received: string[] = [];
      store.bindWorkerCommand((raw) => received.push(raw));
      const submit = vi.fn(() => Promise.resolve());
      const h = mountChat(store, { onSubmit: submit });
      Object.defineProperty(h.stdout, 'columns', { value: 80, configurable: true });
      Object.defineProperty(h.stdout, 'rows', { value: 24, configurable: true });
      h.stdout.emit('resize');
      await settleFrames();
      h.stdin.write(bracketed(line));
      await settleFrames();
      h.stdin.write('\r');
      await settleFrames();
      expect(received).toEqual([line]);
      expect(submit).not.toHaveBeenCalled();
      h.stdin.write('\x1b[A');
      await settleFrames();
      expect(h.lastFrame()).not.toContain(line);
    },
  );
  it('inserts an idle paste into the compose buffer', async () => {
    const store = createChatStore(false, undefined, INLINE_TRANSCRIPT_BOUND);
    const { lastFrame, stdin } = mountChat(store);
    const frame = (): string => lastFrame() ?? '';
    await waitFor(() => frame().length > 0);
    stdin.write(bracketed('hello world'));
    await waitFor(() => frame().includes('hello world'));
    expect(lastFrame()).toContain('hello world');
  });

  it('collapses CRLF/CR in a pasted block to LF (three lines survive, no stray carriage returns)', async () => {
    const store = createChatStore(false, undefined, INLINE_TRANSCRIPT_BOUND);
    const { lastFrame, stdin } = mountChat(store);
    const frame = (): string => lastFrame() ?? '';
    await waitFor(() => frame().length > 0);
    // Distinctive per-line tokens so the POSITIVE assertion is meaningful: `X1\r\nY2\rZ3` must normalize to
    // `X1\nY2\nZ3` — three rendered lines. Asserting each token is present rules out a dropped paste, and asserting
    // no CR survives rules out a no-op; together they distinguish real CR→LF from CR-stripping (which would join
    // the tokens onto fewer lines) and from an inserted-nothing regression (which the no-CR check alone would miss).
    stdin.write(bracketed('X1\r\nY2\rZ3'));
    await waitFor(() => frame().includes('Z3'));
    const shown = frame();
    expect(shown).toContain('X1');
    expect(shown).toContain('Y2');
    expect(shown).toContain('Z3');
    expect(shown).not.toContain('\r');
  });

  it('SECURITY: a pasted approval token cannot answer the fail-closed floor nor leak into the buffer (ADR-0057)', async () => {
    // Every timing layer is off: the only thing that can keep a pasted Ctrl+Y from approving is the paste channel itself.
    const store = createChatStore(false, undefined, INLINE_TRANSCRIPT_BOUND, {
      approvalGuard: { settleMs: 0, quietMs: 0, typeaheadMs: 0, lockoutMs: 0 },
    });
    const { lastFrame, stdin } = mountChat(store);
    const frame = (): string => lastFrame() ?? '';
    await waitFor(() => frame().length > 0);
    let answered: ApprovalAnswer | undefined;
    void store.requestApproval(approvalReq, false).then((a) => {
      answered = a;
    });
    await waitFor(() => store.getSnapshot().approval !== undefined);
    expect(store.getSnapshot().approval).toBeDefined(); // the prompt is up and owns the keyboard
    await waitFor(() => frame().includes('Esc stops the turn'));
    await settleFrames();

    // Facet 1 — a pasted Ctrl+Y (the exact byte that answers the floor via `useInput`) cannot ANSWER it: ink delivers it
    // to `usePaste`, dropped behind the gate. Give any erroneous answer a bounded window to manifest, then confirm.
    stdin.write(bracketed(CTRL_Y));
    await waitFor(() => answered !== undefined || store.getSnapshot().approval === undefined, 12);
    expect(store.getSnapshot().approval).toBeDefined();
    expect(answered).toBeUndefined();

    // Facet 2 — a distinctive token cannot LEAK into the (still-rendered) compose buffer: the `approvalPending` gate
    // drops it. Give a leak a bounded window to render, then confirm it never appears.
    stdin.write(bracketed('zLEAKz'));
    await waitFor(() => frame().includes('zLEAKz'), 12);
    expect(lastFrame()).not.toContain('zLEAKz');

    // Positive control: the same byte typed for real DOES answer this very store, so facet 1 above was refused by the
    // paste channel — not because the byte, the card or the guards could not have answered.
    stdin.write(CTRL_Y);
    await waitFor(() => answered !== undefined);
    expect(answered).toEqual({ outcome: 'approve', scope: 'once' });
  });

  it('a REAL Ctrl+Y keystroke DOES answer the pending approval (the floor is answerable — just not by paste)', async () => {
    // The guard that makes a key a deliberate answer (E1) is off here: this pins the route, not the timing.
    const store = createChatStore(false, undefined, INLINE_TRANSCRIPT_BOUND, {
      approvalGuard: { settleMs: 0, quietMs: 0 },
    });
    const { lastFrame, stdin } = mountChat(store);
    const frame = (): string => lastFrame() ?? '';
    await waitFor(() => frame().length > 0);
    let answered: ApprovalAnswer | undefined;
    void store.requestApproval(approvalReq, false).then((a) => {
      answered = a;
    });
    await waitFor(() => frame().includes('Esc stops the turn'));
    await settleFrames();
    stdin.write(CTRL_Y); // a genuine keystroke on the `useInput` channel — NOT wrapped as a paste
    await waitFor(() => answered !== undefined);
    expect(answered).toEqual({ outcome: 'approve', scope: 'once' });
    expect(store.getSnapshot().approval).toBeUndefined();
  });

  it('a REAL bare "y" keystroke answers nothing — even with every timing guard off — and Ctrl+Y still answers afterwards', async () => {
    // Every timing layer is switched off, so the ONLY thing between the letter and an approval is the rule that an answer is a
    // chord. Were a bare `y` an answer again, "yes do it" typed while a card appeared would approve the write with its `y`.
    const store = createChatStore(false, undefined, INLINE_TRANSCRIPT_BOUND, {
      approvalGuard: { settleMs: 0, quietMs: 0, typeaheadMs: 0, lockoutMs: 0 },
    });
    const { lastFrame, stdin } = mountChat(store);
    const frame = (): string => lastFrame() ?? '';
    await waitFor(() => frame().length > 0);
    let answered: ApprovalAnswer | undefined;
    void store.requestApproval(approvalReq, false).then((a) => {
      answered = a;
    });
    await waitFor(() => frame().includes('Esc stops the turn'));
    await settleFrames();
    stdin.write('y');
    await waitFor(() => answered !== undefined || store.getSnapshot().approval === undefined, 12);
    expect(answered, 'a bare y must not answer').toBeUndefined();
    expect(store.getSnapshot().approval).toBeDefined();
    stdin.write(CTRL_Y);
    await waitFor(() => answered !== undefined);
    expect(answered).toEqual({ outcome: 'approve', scope: 'once' });
  });

  it('a REAL bare "n" keystroke denies nothing, and Ctrl+N denies at once', async () => {
    const store = createChatStore(false, undefined, INLINE_TRANSCRIPT_BOUND);
    const { lastFrame, stdin } = mountChat(store);
    const frame = (): string => lastFrame() ?? '';
    await waitFor(() => frame().length > 0);
    let answered: ApprovalAnswer | undefined;
    void store.requestApproval(approvalReq, false).then((a) => {
      answered = a;
    });
    await waitFor(() => frame().includes('Esc stops the turn'));
    await settleFrames();
    stdin.write('n');
    await waitFor(() => answered !== undefined || store.getSnapshot().approval === undefined, 12);
    expect(answered, 'a bare n must not deny').toBeUndefined();
    expect(store.getSnapshot().approval).toBeDefined();
    stdin.write(CTRL_N); // a plain deny needs no dwell and no quiet gap
    await waitFor(() => answered !== undefined);
    expect(answered).toEqual({ outcome: 'reject' });
    expect(store.getSnapshot().approval).toBeUndefined();
  });
});

describe('ChatApp live-turn timer — 2.5.H frozen-clock regression', () => {
  it('advances the elapsed counter as the wall clock moves across ticks', async () => {
    // Fake ONLY `Date` so `Date.now()` is deterministic while `setImmediate` (the `waitFor` poll) and ink's own
    // internals stay on real timers. The owner (`ChatApp`) reads `Date.now()` FRESH on every render — this pins that
    // the live counter tracks wall time, not a value frozen at turn start (the 2.5.H regression).
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      vi.setSystemTime(new Date('2026-07-09T10:00:00.000Z'));
      const store = createChatStore(false, undefined, INLINE_TRANSCRIPT_BOUND);
      const { lastFrame } = mountChat(store);
      const frame = (): string => lastFrame() ?? '';
      await waitFor(() => frame().length > 0);
      store.apply(turnStarted('2026-07-09T10:00:00.000Z')); // turnStartedAtMs = T0
      store.tick();
      await waitFor(() => frame().includes('Working... 0s'));
      expect(lastFrame()).toContain('Working... 0s');

      // Advance the wall clock 3s and repaint. The store state is unchanged, so `tick()` (a running turn) is what
      // forces the re-render — and the owner must re-read `Date.now()` for the counter to move.
      vi.setSystemTime(new Date('2026-07-09T10:00:03.000Z'));
      store.tick();
      await waitFor(() => frame().includes('Working... 3s'));
      expect(lastFrame()).toContain('Working... 3s');
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('ChatApp render economy — perf guard', () => {
  it('idle ticks do not repaint — each tick is flushed separately so a per-tick over-flush would show', async () => {
    const store = createChatStore(false, undefined, INLINE_TRANSCRIPT_BOUND);
    const { frames } = mountChat(store);
    await waitFor(() => frames.length > 0);
    const baseline = frames.length;
    // Poll AFTER EACH tick (not one trailing yield) so every would-be repaint commits its OWN frame — mirroring the
    // real setInterval frame loop. A correct store `tick()`s at idle WITHOUT flushing (no dirty state, no running
    // turn), so React never schedules a commit and `frames` cannot grow — the equality is robust under any load. A
    // regressed store that flushed on every tick would add ~20 frames and fail here. `frames.length` is the
    // ink-testing-library debug-mode React-commit count (un-deduped), so it is an exact repaint counter. (The
    // synchronous-burst shape this replaces coalesced all 20 ticks into one commit, which masked the regression —
    // Step-3 Opus review.)
    for (let i = 0; i < 20; i += 1) {
      store.tick();
      await waitFor(() => frames.length > baseline, 3);
    }
    expect(frames).toHaveLength(baseline);
  });
});

describe('ChatApp alt-screen transcript viewport (2.6.F Step 4b, ADR-0068 §c)', () => {
  // FULL-SCREEN bound, matching what production builds for an alt-screen store (`transcriptBoundFor(true)`). A store
  // built with the INLINE bound and then mounted with `alternateScreen` is a fixture that does not exist in
  // production — and it silently mis-tests the viewport (which is bound-sensitive, ADR-0068 (c)). The ChatView
  // tripwire now rejects that combination outright.
  const seed = (n: number): ChatStoreController => {
    const store = createChatStore(false, undefined, FULLSCREEN_TRANSCRIPT_BOUND);
    for (let i = 0; i < n; i += 1) store.appendUser(`MSG${i}`);
    return store;
  };

  const chatApp = (store: ChatStoreController): ReactElement => {
    assertRenderStoreAgree(true, store.getSnapshot().state.transcriptBound); // alt mount ⇒ full-screen store
    return (
      <ChatApp
        store={store}
        alternateScreen
        onSubmit={async () => {}}
        shouldStop={() => false}
        onExit={() => {}}
        onError={() => {}}
        onModeChange={() => {}}
      />
    );
  };

  /** Force the harness's (otherwise environment-derived) window size to a DETERMINISTIC value + fire ink 7's resize
   *  path, so `useWindowSize()` re-reads it — the harness `Stdout` has a hardcoded `columns` getter and NO `rows`
   *  (ink would otherwise fall through to `terminal-size` → the real `/dev/tty`, making a row-count assertion
   *  environment-dependent). Used to pin BOTH a stable size and the resize re-wrap/re-measure. */
  const setWindowSize = (
    stdout: ReturnType<typeof render>['stdout'],
    cols: number,
    rows: number,
  ): void => {
    Object.defineProperty(stdout, 'columns', { value: cols, configurable: true });
    Object.defineProperty(stdout, 'rows', { value: rows, configurable: true });
    stdout.emit('resize');
  };

  it('follows the tail: shows recent entries, drops the overflow off the top, bounded to the terminal rows', async () => {
    const h = render(chatApp(seed(40)));
    const frame = (): string => withoutStyles(h.lastFrame() ?? '');
    setWindowSize(h.stdout, 80, 24); // a deterministic 24-row terminal
    await waitFor(() => frame().includes('MSG39')); // the viewport measures + windows to the tail
    expect(frame()).toContain('MSG39'); // the newest entry is shown (following the tail)
    expect(belowHeader(frame())).not.toContain('MSG0'); // the oldest scrolled off the top — the alt buffer has no scrollback
    expect(frame().split('\n').length).toBeLessThanOrEqual(24 - 1); // virtualized — bounded to the frame (the terminal's rows less one)
  });

  it('SCROLLS the transcript: PgUp leaves the tail (pauses follow), PgDn back to the bottom resumes it (Step 4b-2)', async () => {
    const h = render(chatApp(seed(60)));
    const frame = (): string => withoutStyles(h.lastFrame() ?? '');
    // Each keypress is its own stdin event, as a real terminal delivers them — a concatenated escape burst in one
    // chunk is a harness artifact, not how PgUp/PgDn arrive, so settle between presses.
    const press = async (seq: string): Promise<void> => {
      h.stdin.write(seq);
      await settleFrames();
    };
    const PG_UP = '\x1b[5~';
    const PG_DOWN = '\x1b[6~';

    setWindowSize(h.stdout, 80, 12);
    await waitFor(() => frame().includes('MSG59')); // following the tail
    await settleFrames();
    expect(frame()).toContain('MSG59');

    // PgUp twice — scroll up off the tail; the newest entry leaves the window (following paused).
    await press(PG_UP);
    await press(PG_UP);
    expect(frame()).not.toContain('MSG59'); // scrolled up past the tail — the newest entry is off-screen

    // PgDn once — down a page but NOT yet to the bottom: a partial page-down must NOT resume follow.
    await press(PG_DOWN);
    expect(frame()).not.toContain('MSG59'); // still paused mid-page (the following↔paused boundary at the mount)

    // PgDn back down to the bottom — RESUMES following, so the tail is pinned again.
    await press(PG_DOWN);
    await press(PG_DOWN);
    expect(frame()).toContain('MSG59'); // back at the tail (following resumed on reaching the bottom)
  });

  it('does NOT scroll the transcript while the `/` palette owns the keyboard (overlay gate parity, Step 4b-2)', async () => {
    // Parity with the Home `noOverlay` gate: in `ChatApp` the overlays `return` ABOVE the scroll interception, so a
    // PgUp while the `/` palette is open reaches the PALETTE, never the transcript scroll reducer — else opening the
    // palette and paging would silently pause tail-follow behind the overlay. Following the tail, open the palette
    // (filtered to no match so it stays short), then PgUp: the tail must STAY put and the palette must stay open.
    const h = render(chatApp(seed(60)));
    const frame = (): string => withoutStyles(h.lastFrame() ?? '');
    setWindowSize(h.stdout, 80, 24);
    await waitFor(() => frame().includes('MSG59'));
    await settleFrames();
    expect(frame()).toContain('MSG59'); // following the tail

    h.stdin.write('/'); // open the `/` command palette
    await settleFrames();
    for (const ch of 'zzz') {
      h.stdin.write(ch); // filter to NO match → the palette stays open but short (leaves the viewport tall)
      await settleFrames();
    }
    expect(frame()).toContain('no matching command'); // the palette overlay is open (its row and its `Esc close` are on-screen)
    expect(frame()).toContain('Esc close');
    expect(frame()).toContain('MSG59'); // still following the tail

    h.stdin.write('\x1b[5~'); // PgUp — must be consumed by the palette, NOT the transcript scroll keymap
    await settleFrames();
    expect(frame()).toContain('no matching command'); // the palette still owns the keyboard
    expect(frame()).toContain('Esc close');
    expect(frame()).toContain('MSG59'); // the transcript did NOT scroll (follow was never paused behind the overlay)
  });

  it('Ctrl+Home jumps to the TOP (pauses follow), Ctrl+End resumes the tail (Step 4b-2)', async () => {
    const h = render(chatApp(seed(60)));
    const frame = (): string => withoutStyles(h.lastFrame() ?? '');
    setWindowSize(h.stdout, 80, 12);
    await waitFor(() => frame().includes('MSG59'));
    await settleFrames();

    h.stdin.write('\x1b[1;5H'); // Ctrl+Home → jump to the very top (ink parses this to key.home + key.ctrl)
    await settleFrames();
    expect(belowHeader(frame())).toContain('MSG0'); // the oldest entry is now at the top
    expect(frame()).not.toContain('MSG59'); // the tail scrolled off the bottom (following paused)

    h.stdin.write('\x1b[1;5F'); // Ctrl+End → jump back to the tail (resume following)
    await settleFrames();
    expect(frame()).toContain('MSG59'); // back at the tail
    expect(belowHeader(frame())).not.toContain('MSG0'); // the top scrolled off
  });

  it('re-wraps + re-bounds the viewport on a terminal RESIZE (ink 7 useWindowSize — the Step-4b-1 Opus fix)', async () => {
    const h = render(chatApp(seed(40)));
    const frame = (): string => withoutStyles(h.lastFrame() ?? '');
    setWindowSize(h.stdout, 80, 24);
    await waitFor(() => frame().split('\n').length === 23); // settled at the frame's 23 rows (the terminal's 24 less one)
    // Shrink the terminal: useWindowSize re-renders → the container re-bounds + the viewport re-measures to 2 rows (9 less the header and the block).
    setWindowSize(h.stdout, 80, 10);
    await waitFor(() => frame().split('\n').length <= 9);
    expect(frame().split('\n').length).toBeLessThanOrEqual(9); // re-bounded to the NEW rows (was 23)
    expect(frame()).toContain('MSG39'); // still tail-following after the resize
    expect(belowHeader(frame())).not.toContain('MSG0');
  });

  it('RE-CLAMPS a PAUSED (non-tail) scroll offset when the terminal SHRINKS — no blank/garbled frame (Step 4b-3)', async () => {
    // A frozen offset valid at 24 rows can exceed maxOffset once the terminal shrinks. effectiveOffset/windowLines
    // clamp on every render, so a paused scroll must re-settle to a valid contiguous window (never a blank slice past
    // the end) and Ctrl+End must still resume the tail. Pins the resize re-clamp of a paused offset at the mount.
    const h = render(chatApp(seed(60)));
    const frame = (): string => withoutStyles(h.lastFrame() ?? '');
    setWindowSize(h.stdout, 80, 24);
    await waitFor(() => frame().includes('MSG59'));
    await settleFrames();

    // Pause well up the transcript at the tall size (a large frozen offset), then shrink hard.
    h.stdin.write('\x1b[1;5H'); // Ctrl+Home → top (following paused, offset 0)
    await settleFrames();
    h.stdin.write('\x1b[6~'); // PgDn a page → a mid, non-tail frozen offset that was valid at 24 rows
    await settleFrames();
    expect(frame()).not.toContain('MSG59'); // paused, not at the tail

    setWindowSize(h.stdout, 80, 12); // shrink: maxOffset drops — the frozen offset must re-clamp, not blank out (12 − 1 − 7 = 4 viewport rows)
    await waitFor(() => frame().split('\n').length <= 11);
    const shrunk = frame();
    expect(shrunk.split('\n').length).toBeLessThanOrEqual(11); // re-bounded to the new rows
    expect(belowHeader(shrunk)).toMatch(/MSG\d+/); // a VALID contiguous slice is shown (not a blank past-the-end window)

    h.stdin.write('\x1b[1;5F'); // Ctrl+End still reaches the tail after the shrink+re-clamp
    await settleFrames();
    expect(frame()).toContain('MSG59');
  });

  it('MOUSE-WHEEL scrolls the transcript: wheel-up leaves the tail, wheel-down returns to it (Step 5)', async () => {
    const h = render(chatApp(seed(60)));
    const frame = (): string => withoutStyles(h.lastFrame() ?? '');
    const wheel = async (button: number): Promise<void> => {
      h.stdin.write(`\x1b[<${button};10;5M`); // SGR mouse: 64 = wheel up, 65 = wheel down
      await settleFrames();
    };
    setWindowSize(h.stdout, 80, 12);
    await waitFor(() => frame().includes('MSG59'));
    await settleFrames();
    expect(frame()).toContain('MSG59'); // following the tail

    await wheel(64); // wheel up (WHEEL_LINES per notch)
    await wheel(64);
    expect(frame()).not.toContain('MSG59'); // scrolled up off the tail

    await wheel(65); // wheel down back toward the tail
    await wheel(65);
    await wheel(65);
    expect(frame()).toContain('MSG59'); // back at the tail (following resumed)
  });

  it('a mouse report behind an OPEN OVERLAY is consumed — never types into the palette filter, never scrolls (Step 5)', async () => {
    // The overlays `return` above the old mouse intercept, so a wheel used to reach `foldPaletteKey` and type into the
    // filter. It must be swallowed at the top of the handler; the wheel also must not scroll behind the overlay.
    const h = render(chatApp(seed(60)));
    const frame = (): string => withoutStyles(h.lastFrame() ?? '');
    setWindowSize(h.stdout, 80, 24);
    await waitFor(() => frame().includes('MSG59'));
    await settleFrames();
    h.stdin.write('/'); // open the `/` palette
    await settleFrames();
    for (const ch of 'zzz') {
      h.stdin.write(ch); // filter to no match ⇒ the palette stays open but short
      await settleFrames();
    }
    expect(frame()).toContain('no matching command'); // the palette owns the keyboard
    expect(frame()).toContain('Esc close');

    h.stdin.write('\x1b[<64;10;5M'); // a wheel notch behind the overlay
    h.stdin.write('\x1b[<0;10;5M'); // …and a click
    await settleFrames();

    expect(frame()).toContain('no matching command'); // the palette is still open
    expect(frame()).toContain('Esc close');
    expect(frame()).not.toContain('<64;10'); // the mouse bytes did NOT enter the filter
    expect(frame()).not.toContain('<0;10');
    expect(frame()).toContain('MSG59'); // …and the transcript did not scroll behind the overlay
  });

  it('a MOUSE CLICK report is CONSUMED — its raw bytes never type into the prompt (Step 5)', async () => {
    const h = render(chatApp(seed(5)));
    const frame = (): string => withoutStyles(h.lastFrame() ?? '');
    setWindowSize(h.stdout, 80, 24);
    await waitFor(() => frame().includes('MSG4'));
    h.stdin.write('\x1b[<0;10;5M'); // a left-click report (button 0) — must be swallowed, not typed
    await settleFrames();
    h.stdin.write('hi'); // a normal edit still works
    await settleFrames();
    expect(frame()).toContain('hi'); // the typed text landed…
    expect(frame()).not.toContain('[<0;10;5M'); // …and the click's raw bytes did NOT leak into the prompt
    expect(frame()).not.toContain('<0;10'); // (defensive: no fragment of the SGR report either)
  });

  it('the INLINE renderer (no alternateScreen) keeps EVERY entry via <Static> — the mode discriminator', async () => {
    // This one mounts INLINE on purpose (it is the mode discriminator), so it needs an INLINE-bound store — the
    // describe's `seed()` builds FULL-SCREEN ones for the alt-screen mounts around it.
    const inlineSeed = createChatStore(false, undefined, INLINE_TRANSCRIPT_BOUND);
    for (let i = 0; i < 40; i += 1) inlineSeed.appendUser(`MSG${i}`);
    const { lastFrame } = mountChat(inlineSeed); // inline: no alternateScreen prop
    const frame = (): string => lastFrame() ?? '';
    await waitFor(() => frame().includes('MSG39'));
    expect(frame()).toContain('MSG0'); // `<Static>` prints ALL entries (native scrollback) — the oldest survives
    expect(frame()).toContain('MSG39');
  });

  it('renders without crashing on an EMPTY transcript (the viewport has no rows, only the live region)', async () => {
    const h = render(chatApp(createChatStore(false, undefined, FULLSCREEN_TRANSCRIPT_BOUND)));
    const frame = (): string => withoutStyles(h.lastFrame() ?? '');
    setWindowSize(h.stdout, 80, 24);
    await waitFor(() => frame().includes('[/] commands')); // the idle hint (live region) renders
    expect(frame()).toContain('[/] commands'); // no crash; the prompt/status line are shown below the empty viewport
  });

  it('a SINGLE entry taller than the window shows its BOTTOM rows (tail), bounded to the terminal', async () => {
    const store = createChatStore(false, undefined, FULLSCREEN_TRANSCRIPT_BOUND);
    const big = ['FIRSTLINE', ...Array.from({ length: 58 }, (_, i) => `mid${i}`), 'LASTLINE'].join(
      '\n',
    );
    store.appendUser(big); // one user entry of 60 logical lines — taller than the ~20-row viewport
    const h = render(chatApp(store));
    const frame = (): string => withoutStyles(h.lastFrame() ?? '');
    setWindowSize(h.stdout, 80, 24);
    await waitFor(() => frame().includes('LASTLINE'));
    expect(frame()).toContain('LASTLINE'); // the bottom of the over-tall entry (the tail)
    expect(belowHeader(frame())).not.toContain('FIRSTLINE'); // the top of the entry scrolled off — no scrollback (the title, in the header, is its first words)
    expect(frame().split('\n').length).toBeLessThanOrEqual(24 - 1);
  });

  /**
   * THE STREAMING ANSWER MUST NOT OVERFLOW THE FIXED-HEIGHT FRAME (2.6.F Step 6h, Sonnet review).
   *
   * The alt screen's root Box is `height: rows`, and ink clips the frame there. An unbounded busy line therefore does
   * not scroll — it COLLIDES with its siblings inside the box. Reproduced at 80x24 with a 900-character answer, well
   * under `MAX_LIVE_TOKEN_CHARS = 4000`, i.e. an ordinary response: the "Esc stops the turn" hint and the streamed text landed
   * on the SAME frame row, overwriting each other.
   */
  describe('ChatApp (alt screen) — the live streaming region is bounded', () => {
    const streaming = (store: ChatStoreController, chars: number): void => {
      store.apply({
        type: 'session:turn_started',
        sessionId: 's',
        sequenceNumber: 1,
        timestamp: '2026-01-01T00:00:00.000Z',
      });
      store.apply({
        type: 'agent:token',
        sessionId: 's',
        sequenceNumber: 2,
        timestamp: '2026-01-01T00:00:01.000Z',
        token: 'y'.repeat(chars),
        model: 'm',
        nodeId: 'n',
      });
      store.flush();
    };

    it('the "Esc stops the turn" hint never shares a row with the streamed text', async () => {
      const store = seed(30);
      const h = render(chatApp(store));
      setWindowSize(h.stdout, 80, 24);
      await settleFrames();
      streaming(store, 2000);
      await settleFrames();

      const rows = withoutStyles(h.lastFrame() ?? '').split('\n');
      const hintRow = rows.find((r) => r.includes('Esc stops the turn'));
      expect(hintRow).toBeDefined();
      expect(hintRow?.trim()).toMatch(/Esc stops the turn$/);
      expect(hintRow).not.toContain('yyyy');
      expect(rows.length).toBeLessThanOrEqual(24);
    });

    it('the streamed content fits the viewport and advertises paging', async () => {
      const store = seed(30);
      const h = render(chatApp(store));
      setWindowSize(h.stdout, 80, 24);
      await settleFrames();
      streaming(store, 2000);
      await settleFrames();

      const rows = (h.lastFrame() ?? '').split('\n');
      const contentRows = rows.filter((r) => r.includes('yyyy'));
      expect(contentRows.length).toBeLessThanOrEqual(liveAnswerRowBudget(24));
      expect(rows.some((r) => r.includes('PgUp to read'))).toBe(true);
    });

    it('the preceding transcript remains reachable while the answer fills the viewport', async () => {
      const store = seed(30);
      const h = render(chatApp(store));
      setWindowSize(h.stdout, 80, 24);
      await settleFrames();
      streaming(store, 2000);
      await settleFrames();
      expect(h.lastFrame() ?? '').not.toContain('MSG29');
      h.stdin.write('\x1b[5~');
      await settleFrames();
      h.stdin.write('\x1b[5~');
      await settleFrames();
      expect(h.lastFrame() ?? '').toContain('MSG29');
    });
  });
});

/**
 * The ADR-0068 §e suspend PORT (2.6.F Step 5d) — the repo's first React→core capability bridge. `suspendTerminal`
 * exists only inside a mounted ink tree, while the slash dispatch that runs `/scrollback` and `/edit` lives outside
 * it. These pin both halves: the port is filled while mounted and EMPTIED on unmount — the latter is what makes a
 * hatch say "needs an interactive terminal" between a `/clear` swap's unmount and the next mount, instead of calling
 * into a dead ink instance.
 */
describe('ChatApp — the suspend port (ADR-0068 §e)', () => {
  it('attaches a WORKING suspendTerminal while mounted, and detaches on unmount', async () => {
    const port = createSuspendPort();
    expect(port.current()).toBeUndefined();

    const h = render(
      <ChatApp
        store={createChatStore(false, undefined, INLINE_TRANSCRIPT_BOUND)}
        onSubmit={async () => {}}
        shouldStop={() => false}
        onExit={() => {}}
        onError={() => {}}
        onModeChange={() => {}}
        suspendPort={port}
      />,
    );
    await waitFor(() => port.current() !== undefined);
    const suspend = port.current();
    expect(suspend).toBeDefined();

    // It must be ink's REAL suspendTerminal, not a stub: drive a callback through it. ink 7 hands the method out
    // UNBOUND off its prototype, so this also pins that our method-call form never loses `this`.
    let ran = false;
    await suspend?.(() => {
      ran = true;
      return Promise.resolve();
    });
    expect(ran).toBe(true);

    h.unmount();
    await settleFrames();
    expect(port.current()).toBeUndefined(); // a dead ink instance is never left reachable
  });

  it('mounts fine with NO port (a driver/test that wires none) — the hatches degrade, nothing throws', async () => {
    const h = render(
      <ChatApp
        store={createChatStore(false, undefined, INLINE_TRANSCRIPT_BOUND)}
        onSubmit={async () => {}}
        shouldStop={() => false}
        onExit={() => {}}
        onError={() => {}}
        onModeChange={() => {}}
      />,
    );
    await settleFrames();
    expect(h.lastFrame()).toBeDefined();
  });
});

/**
 * Mouse SELECTION + copy-on-select (2.6.F Step 6), driven through REAL SGR bytes. The unit tests pin the parser, the
 * reducer, `cellAt` and the row splitting in isolation; this pins the WIRING — that a press/drag/release on the alt
 * screen reaches the reducer with the viewport's measured geometry, and that the release hands the clipboard exactly
 * the text the highlight covered.
 */
describe('ChatApp — mouse selection (ADR-0068 §e Step 6)', () => {
  /**
   * The 1-based terminal row of the viewport's n-th row (1 for the first): the header takes the rows above the viewport (ADR-0146 §4), and the
   * mouse mapping reads the viewport's measured top, so a press on the first transcript row is at row `CHAT_HEADER_ROWS + 1`.
   */
  const viewportRow = (n: number): number => CHAT_HEADER_ROWS + n;
  /**
   * The 1-based terminal column of the n-th CONTENT cell (1 for the first): the transcript stands on the chat's grid (MVP-11 unit 9), so its text
   * starts right of the margin, and the viewport reports that edge as its `left` (a press in the margin clamps to the first content cell).
   */
  const contentColumn = (n: number): number => chatGrid(100).margin + n;

  /** Three one-row transcript lines: notices render as their bare text, so the wrapped rows are exactly these. */
  const seedThree = (): ChatStoreController => {
    const store = createChatStore(false, undefined, FULLSCREEN_TRANSCRIPT_BOUND);
    store.notice('AAAA');
    store.notice('BBBB');
    store.notice('CCCC');
    return store;
  };

  const mountWithClipboard = (
    store: ChatStoreController,
    copied: string[],
  ): ReturnType<typeof render> =>
    render(
      <ChatApp
        store={store}
        alternateScreen
        onSubmit={async () => {}}
        shouldStop={() => false}
        onExit={() => {}}
        onError={() => {}}
        onModeChange={() => {}}
        clipboard={(text) => {
          copied.push(text);
          return { kind: 'written', characters: text.length };
        }}
      />,
    );

  it('a DRAG across the first row copies exactly the cells it covered', async () => {
    const copied: string[] = [];
    const h = mountWithClipboard(seedThree(), copied);
    await waitFor(() => (h.lastFrame() ?? '').includes('AAAA'));

    h.stdin.write(`\x1b[<0;1;${viewportRow(1)}M`); // press at column 1 (in the margin) ⇒ line 0, content column 0
    await settleFrames();
    h.stdin.write(`\x1b[<32;${contentColumn(3)};${viewportRow(1)}M`); // drag to the third content cell ⇒ column 2 (inclusive)
    await settleFrames();
    h.stdin.write(`\x1b[<0;${contentColumn(3)};${viewportRow(1)}m`); // release ⇒ copy
    await settleFrames();

    expect(copied).toEqual(['AAA']); // columns 0..2 of 'AAAA'
  });

  it('a MULTI-ROW drag copies first-partial + last-partial, newline-joined', async () => {
    const copied: string[] = [];
    const h = mountWithClipboard(seedThree(), copied);
    await waitFor(() => (h.lastFrame() ?? '').includes('CCCC'));

    h.stdin.write(`\x1b[<0;${contentColumn(3)};${viewportRow(1)}M`); // press line 0, column 2
    await settleFrames();
    h.stdin.write(`\x1b[<32;${contentColumn(2)};${viewportRow(3)}M`); // drag to line 2 ('CCCC'), column 1
    await settleFrames();
    h.stdin.write(`\x1b[<0;${contentColumn(2)};${viewportRow(3)}m`);
    await settleFrames();

    // First row from column 2 to its end, the middle row whole, the last row to its INCLUSIVE end column.
    expect(copied).toEqual(['AA\nBBBB\nCC']);
  });

  it('a plain CLICK copies NOTHING — it only clears any prior highlight', async () => {
    const copied: string[] = [];
    const h = mountWithClipboard(seedThree(), copied);
    await waitFor(() => (h.lastFrame() ?? '').includes('AAAA'));

    h.stdin.write('\x1b[<0;2;2M');
    await settleFrames();
    h.stdin.write('\x1b[<0;2;2m'); // release at the same cell
    await settleFrames();

    expect(copied).toEqual([]);
  });

  it('the WHEEL still scrolls while drag reporting is on, and never starts a selection', async () => {
    const copied: string[] = [];
    const store = createChatStore(false, undefined, FULLSCREEN_TRANSCRIPT_BOUND);
    for (let i = 0; i < 60; i += 1) store.notice(`row-${i}`);
    const h = mountWithClipboard(store, copied);
    await waitFor(() => (h.lastFrame() ?? '').includes('row-59'));

    h.stdin.write('\x1b[<64;5;5M'); // wheel up
    await settleFrames();
    expect(h.lastFrame() ?? '').not.toContain('row-59'); // the tail scrolled away
    h.stdin.write('\x1b[<64;5;5m'); // a wheel "release" is `other`/release — must not copy
    await settleFrames();
    expect(copied).toEqual([]);
  });

  it('after SCROLLING, a drag copies the line now shown on that row — not line 0', async () => {
    // The reason `offset` is in the viewport facts at all. A break that hardcodes `offset: 0` passes every test that
    // never scrolls first, and then silently copies the wrong lines for any user who did. The drag stays on an INNER
    // row: row 1 is the edge-scroll zone (see the auto-scroll tests below), and this test is about `offset`, not that.
    const copied: string[] = [];
    const store = createChatStore(false, undefined, FULLSCREEN_TRANSCRIPT_BOUND);
    for (let i = 0; i < 60; i += 1) store.notice(`row-${String(i).padStart(2, '0')}`);
    const h = mountWithClipboard(store, copied);
    await waitFor(() => (h.lastFrame() ?? '').includes('row-59'));

    for (let i = 0; i < 4; i += 1) {
      h.stdin.write('\x1b[<64;5;5M'); // wheel up: leave the tail
      await settleFrames();
    }
    const drawn = (h.lastFrame() ?? '').split('\n')[CHAT_HEADER_ROWS + 2];
    expect(drawn?.slice(0, chatGrid(100).margin)).toBe('note    ');
    const thirdRow = drawn?.slice(chatGrid(100).margin).trimEnd();
    expect(thirdRow).toMatch(/^row-\d\d$/);
    expect(thirdRow).not.toBe('row-02'); // we really did scroll away from the head

    h.stdin.write(`\x1b[<0;1;${viewportRow(3)}M`); // press the THIRD viewport row (terminal row 3)
    await settleFrames();
    h.stdin.write(`\x1b[<32;99;${viewportRow(3)}M`); // drag past its right edge ⇒ the whole row
    await settleFrames();
    h.stdin.write(`\x1b[<0;99;${viewportRow(3)}m`);
    await settleFrames();

    expect(copied).toEqual([thirdRow]); // exactly the line the user could SEE on that row
  });

  it('reduces against the LIVE transcript, not the last measured one (an append between commits)', async () => {
    // `onMeasure` lags by up to a commit. A drag on a row that only exists because of a just-appended line must still
    // select it — otherwise the reducer clamps to the stale last line and copies the row above.
    const copied: string[] = [];
    const store = seedThree();
    const h = mountWithClipboard(store, copied);
    await waitFor(() => (h.lastFrame() ?? '').includes('CCCC'));

    store.notice('DDDD'); // the ref still says 3 lines; the store says 4
    h.stdin.write(`\x1b[<0;1;${viewportRow(4)}M`); // press terminal row 4 ⇒ the new line
    h.stdin.write(`\x1b[<32;${contentColumn(4)};${viewportRow(4)}M`);
    h.stdin.write(`\x1b[<0;${contentColumn(4)};${viewportRow(4)}m`);
    await settleFrames();

    expect(copied).toEqual(['DDDD']); // NOT 'CCCC' — the stale clamp would have landed one row up
  });

  it('selects the WRAPPED visual rows, not the raw entries — a dragged second row is the line’s second half', async () => {
    // The viewport shows WRAPPED rows; the clipboard must index the same array. Copying from the raw transcript
    // entries instead passes every test whose lines are short enough never to wrap — and then mis-selects for anyone
    // whose model wrote a paragraph.
    const copied: string[] = [];
    const store = createChatStore(false, undefined, FULLSCREEN_TRANSCRIPT_BOUND);
    // cols = 100 in the harness: the content column is 84 wide (unit 9's grid) ⇒ the line wraps to two rows, the second ending in TAIL
    const long = 'x'.repeat(chatGrid(100).content) + 'TAIL';
    store.notice(long);
    const h = mountWithClipboard(store, copied);
    await waitFor(() => (h.lastFrame() ?? '').includes('TAIL'));

    h.stdin.write(`\x1b[<0;1;${viewportRow(2)}M`); // press the SECOND wrapped row
    await settleFrames();
    h.stdin.write(`\x1b[<32;99;${viewportRow(2)}M`); // drag to its end
    await settleFrames();
    h.stdin.write(`\x1b[<0;99;${viewportRow(2)}m`);
    await settleFrames();

    expect(copied).toEqual(['TAIL']); // the continuation row, not the (nonexistent) second entry
  });

  it('mounts without a clipboard port: selection still highlights, copy is inert (no throw)', async () => {
    const h = render(
      <ChatApp
        store={seedThree()}
        alternateScreen
        onSubmit={async () => {}}
        shouldStop={() => false}
        onExit={() => {}}
        onError={() => {}}
        onModeChange={() => {}}
      />,
    );
    await waitFor(() => (h.lastFrame() ?? '').includes('AAAA'));
    h.stdin.write(`\x1b[<0;1;${viewportRow(1)}M`);
    await settleFrames();
    h.stdin.write(`\x1b[<32;3;${viewportRow(1)}M`);
    await settleFrames();
    h.stdin.write(`\x1b[<0;3;${viewportRow(1)}m`);
    await settleFrames();
    expect(h.lastFrame()).toBeDefined();
  });

  /**
   * THE COPY-ON-SELECT CONFIRMATION TOAST (2.6.F Step 6i). Success was silent because the only notice channel —
   * `store.note` — appends a transcript entry that re-wraps and SHIFTS the lines just selected. The toast renders
   * OUTSIDE the transcript, so it confirms the copy without disturbing the selection.
   */
  describe('the "Sent to terminal · paste to check" toast', () => {
    /** Drive a press-drag-release that copies, and return the frame right after. */
    const copyOnce = async (h: ReturnType<typeof render>): Promise<void> => {
      await waitFor(() => (h.lastFrame() ?? '').includes('AAAA'));
      h.stdin.write(`\x1b[<0;1;${viewportRow(1)}M`);
      await settleFrames();
      h.stdin.write(`\x1b[<32;${contentColumn(3)};${viewportRow(1)}M`);
      await settleFrames();
      h.stdin.write(`\x1b[<0;${contentColumn(3)};${viewportRow(1)}m`);
      await settleFrames();
    };

    it.each([false, true])(
      'waits for local delivery and reports a fixed local failure (failed=%s)',
      async (failed) => {
        let deliver: (outcome: ClipboardOutcome) => void = () => {};
        const pending = new Promise<ClipboardOutcome>((resolve) => {
          deliver = resolve;
        });
        const h = render(
          <ChatApp
            store={seedThree()}
            alternateScreen
            onSubmit={async () => {}}
            shouldStop={() => false}
            onExit={() => {}}
            onError={() => {}}
            onModeChange={() => {}}
            clipboard={() => pending}
          />,
        );
        await copyOnce(h);
        expect(h.lastFrame() ?? '').not.toContain('Sent to terminal · paste to check');
        deliver(failed ? { kind: 'failed' } : { kind: 'written', characters: 3 });
        const wanted = failed
          ? 'Clipboard request failed locally'
          : 'Sent to terminal · paste to check';
        await waitFor(() => (h.lastFrame() ?? '').includes(wanted));
        expect(h.lastFrame() ?? '').toContain(wanted);
        if (failed) expect(h.lastFrame() ?? '').not.toContain('Sent to terminal · paste to check');
      },
    );

    it.each([false, true])(
      'discards delayed clipboard feedback after unmount (failed=%s)',
      async (failed) => {
        let deliver: (outcome: ClipboardOutcome) => void = () => {};
        const pending = new Promise<ClipboardOutcome>((resolve) => {
          deliver = resolve;
        });
        const store = seedThree();
        const note = vi.spyOn(store, 'note');
        const h = render(
          <ChatApp
            store={store}
            alternateScreen
            onSubmit={async () => {}}
            shouldStop={() => false}
            onExit={() => {}}
            onError={() => {}}
            onModeChange={() => {}}
            clipboard={() => pending}
          />,
        );
        await copyOnce(h);
        h.unmount();
        const timer = vi.spyOn(globalThis, 'setTimeout');
        try {
          deliver(failed ? { kind: 'failed' } : { kind: 'written', characters: 3 });
          await settleFrames();
          expect(note).not.toHaveBeenCalled();
          expect(timer.mock.calls.some((call) => call[1] === COPIED_TOAST_MS)).toBe(false);
        } finally {
          timer.mockRestore();
        }
      },
    );

    it('appears after a copy, ABOVE the footer, and does not touch the transcript', async () => {
      const copied: string[] = [];
      const h = mountWithClipboard(seedThree(), copied);
      await copyOnce(h);
      expect(copied).toHaveLength(1); // the write happened
      const rows = withoutStyles(h.lastFrame() ?? '').split('\n');
      const toastRow = rows.findIndex((r) => r.includes('Sent to terminal · paste to check'));
      const footerRow = rows.findIndex((r) => r.includes('turns'));
      expect(toastRow).toBeGreaterThanOrEqual(0);
      expect(toastRow).toBeLessThan(footerRow); // the toast sits just above the status footer
      // The transcript entries are unchanged — the toast is not a transcript line.
      expect(rows.some((r) => r.includes('AAAA'))).toBe(true);
    });

    it('auto-dismisses after COPIED_TOAST_MS', async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      try {
        const copied: string[] = [];
        const h = mountWithClipboard(seedThree(), copied);
        await copyOnce(h);
        expect(h.lastFrame() ?? '').toContain('Sent to terminal · paste to check');
        await vi.advanceTimersByTimeAsync(COPIED_TOAST_MS + 50);
        await settleFrames();
        expect(h.lastFrame() ?? '').not.toContain('Sent to terminal · paste to check');
      } finally {
        vi.useRealTimers();
      }
    });

    it('a TOO-LARGE selection shows the transcript note, NOT the toast', async () => {
      const h = render(
        <ChatApp
          store={seedThree()}
          alternateScreen
          onSubmit={async () => {}}
          shouldStop={() => false}
          onExit={() => {}}
          onError={() => {}}
          onModeChange={() => {}}
          clipboard={() => ({ kind: 'too-large', base64Length: 120_000, limit: 74_994 })}
        />,
      );
      await copyOnce(h);
      const frame = h.lastFrame() ?? '';
      expect(frame).toContain('too large'); // the note
      expect(frame).not.toContain('Sent to terminal · paste to check'); // …not the success toast
    });

    it('WITHOUT a clipboard port (copy-on-select off) there is no toast', async () => {
      const h = render(
        <ChatApp
          store={seedThree()}
          alternateScreen
          onSubmit={async () => {}}
          shouldStop={() => false}
          onExit={() => {}}
          onError={() => {}}
          onModeChange={() => {}}
        />,
      );
      await copyOnce(h);
      expect(h.lastFrame() ?? '').not.toContain('Sent to terminal · paste to check');
    });
  });
});
