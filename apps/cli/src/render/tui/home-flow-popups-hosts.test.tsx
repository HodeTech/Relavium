/**
 * The journeys of the flows that write, in the real hosts at 80×24 (the alternate screen's overlay and the inline renderer's floor; MVP-11
 * unit 6, 6.3; ADR-0148 §1, §3, §4, §6): `/init`, `/import`, `/pricing` and the `/workflows` popup's `[x]` on the Home, typed as a person types them;
 * `/export` in the stand-alone chat and the chat the Home hosts. Each is drawn as a popup (its title, `step N of M`, the rail's names, its
 * legend row), is answered only by `Ctrl+Y` after its guards, ends in a Done step that `Enter` closes, and leaves no residue: the Home's notice,
 * the chat's transcript and the notification row are what they were before it opened.
 *
 * The hosts' clocks are the real one, so the waits are real and named. The ports are fakes that count their one write (the cards' own suites
 * drive the real ports); `/init` runs over a temporary directory.
 */
import { existsSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, expect, it, vi } from 'vitest';

import { SESSION_EXPORT_REVIEW_CARD } from '../../chat/export.js';
import { createInlineWorkflowActivity } from '../../chat/inline-activity.js';
import { WorkerProjection } from '../../delegation/worker-activity.js';
import { createDelegationsActivityPort } from '../../home/hosted-activity.js';
import { buildDefinedModel } from '../../history/defined-model.js';
import { runHomeProjectInit } from '../../home/project-init.js';
import { highlightedRow } from '../../popups/popup-reducer.js';
import { POPUP_SELECT_SETTLE_MS } from '../../popups/opening-guard.js';
import type { ReportsPort } from '../../popups/report-port.js';
import { runExportCard, type ExportPort } from './export-card.js';
import { bracketed } from './harness-util.js';
import { runImportCard, type ImportPort } from './import-card.js';
import { runPricingCard, type PricingPort } from './pricing-card.js';
import {
  type ChatMount,
  mountHostedChat,
  mountStandaloneChat,
} from './surface-matrix/chat-host.js';
import { KEYS, mountHome, type HomeMount } from './surface-matrix/home-host.js';
import type { Variant } from './surface-matrix/variants.js';
import { APPROVAL_LOCKOUT_MS } from './tool-review-model.js';

/** Past the lockout (it runs from the moment the card appeared, not from the key that opened the flow or answered the step before) and the card's dwell, with room to spare. */
const PAST_THE_LOCKOUT_MS = APPROVAL_LOCKOUT_MS + 300;
/** Past the flow's opening settle. */
const PAST_THE_SETTLE_MS = POPUP_SELECT_SETTLE_MS + 100;
const pause = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));
/** A journey waits out real guards (the settle once, the lockout once): its own bound, named. */
const JOURNEY_TIMEOUT_MS = 30_000;
/** How many times a refused-`Ctrl+Y` test says `Esc` before it gives up, and how long it waits between: the card has to be gone for the test to go on. */
const ESCAPE_ATTEMPTS = 6;
const ESCAPE_RETRY_PAUSE_MS = 500;

const VARIANTS: readonly Variant[] = [
  { renderer: 'alt', color: false, size: { cols: 80, rows: 24 } },
  { renderer: 'inline', color: false, size: { cols: 80, rows: 24 } },
];

type FlowName = 'init' | 'import' | 'pricing' | 'export';

/**
 * What each flow's frames say: its title, the rail, the chord's legend row as its first frame draws it (its `Ctrl+Y` waits, `(wait)`, while the
 * lockout from the card's opening holds it; at 80 columns that longer part drops `[Ctrl+N]`, which `Esc` also gives), the Done step's sentence,
 * and where its chord is.
 */
const JOURNEY: Readonly<
  Record<
    FlowName,
    {
      readonly title: string;
      readonly names: readonly string[];
      readonly chordStep: number;
      readonly legend: string;
      readonly done: string;
    }
  >
> = {
  init: {
    title: '/init',
    names: ['Check', 'Confirm', 'Done'],
    chordStep: 2,
    legend: '[Ctrl+Y] Create them (wait) | [Ctrl+N] Create nothing | Esc denies',
    done: 'Created the project directories',
  },
  import: {
    title: '/import',
    names: ['Path', 'Review', 'Done'],
    chordStep: 2,
    legend: '[Ctrl+Y] Write the file (wait) | Esc denies',
    done: "Imported workflow 'nightly-report'",
  },
  pricing: {
    title: '/pricing',
    names: ['Action', 'Model', 'Rates', 'Confirm', 'Done'],
    chordStep: 4,
    legend: '[Ctrl+Y] Record the price (wait) | Esc denies',
    done: 'Recorded · gpt-5',
  },
  export: {
    title: 'Export',
    names: ['Review', 'Done'],
    chordStep: 1,
    legend: '[Ctrl+Y] Write the file (wait) | Esc denies',
    done: "Exported workflow 'nightly'",
  },
};

/** The four flows wired to the Home's own channel, over counting fakes and (`/init`) a temporary directory. */
function homeWithFlows(variant: Variant) {
  const commits = vi.fn();
  const root = mkdtempSync(join(tmpdir(), 'relavium-flow-hosts-'));
  const home = join(root, 'home');
  const cwd = join(home, 'project');
  mkdirSync(cwd, { recursive: true });
  const importPort: ImportPort = {
    pathIssue: () => undefined,
    prepare: () => ({
      ok: true,
      offer: {
        kind: 'workflow',
        slug: 'nightly-report',
        source: 'shared/nightly-report.yaml',
        destination: '.relavium/workflows/nightly-report.relavium.yaml',
        target: '.relavium/workflows/nightly-report.relavium.yaml',
        bytes: 2048,
        warnings: [],
      },
      commit: () => {
        commits();
        return { ok: true, written: 'written' };
      },
    }),
  };
  const exportPort: ExportPort = {
    prepare: (slug) => ({
      ok: true,
      offer: { kind: 'workflow', slug, destination: `${slug}.relavium.yaml`, bytes: 4096 },
      commit: () => {
        commits();
        return { ok: true, written: 'written' };
      },
    }),
  };
  const pricingPort: PricingPort = {
    models: () => [{ modelId: 'gpt-5', provider: 'openai', hint: 'OpenAI · catalog price' }],
    providers: () => ['openai'],
    providerName: () => 'OpenAI',
    prepare: () => ({
      ok: true,
      offer: {
        kind: 'set',
        model: 'gpt-5',
        provider: 'openai',
        providerName: 'OpenAI',
        prices: [
          { id: 'input', label: 'Input price', amount: '$3 per M', microcents: 300_000_000 },
          { id: 'output', label: 'Output price', amount: '$9 per M', microcents: 900_000_000 },
        ],
        keeps: true,
        replaces: undefined,
        fallback: undefined,
      },
      commit: () => {
        commits();
        return { ok: true, written: 'Set user pricing for gpt-5 (OpenAI).' };
      },
    }),
  };
  const m: HomeMount = mountHome(variant, {
    nativePrompt: true,
    deps: (context) => {
      const channel = context.channel;
      if (channel === undefined) throw new Error('no channel');
      return {
        initializeProject: () =>
          runHomeProjectInit({
            cwd,
            home,
            flow: channel.flow,
            ui: channel.ui,
            flushVisible: context.flushVisible,
            assertAdmitting: () => {},
          }),
        importDefined: () => runImportCard({ flow: channel.flow, port: importPort }),
        pricing: () => runPricingCard({ flow: channel.flow, port: pricingPort }),
        exportDefined: (slug) => runExportCard({ flow: channel.flow, port: exportPort }, slug),
        defined: {
          read: () => ({
            model: buildDefinedModel({
              entries: [
                {
                  slug: 'nightly',
                  name: undefined,
                  nodeCount: 1,
                  path: 'nightly.relavium.yaml',
                  valid: true,
                },
              ],
              pins: [],
            }),
            slugOf: (index) => (index === 0 ? 'nightly' : undefined),
            pathOf: (index) => (index === 0 ? 'nightly.relavium.yaml' : undefined),
          }),
        },
        // What the `/workflows` popup's detail reads (MVP-11 unit 8): its `[x]` is the export's opener.
        workflowReads: {
          describe: () => ({
            description: undefined,
            inputs: [],
            inputsMore: 0,
            nodes: [{ id: 'start' }],
            nodesMore: 0,
          }),
          lastRuns: () => [],
        },
      };
    },
  });
  m.defer(() => {
    rmSync(root, { recursive: true, force: true });
  });
  const wrote = (): boolean => commits.mock.calls.length > 0 || existsSync(join(cwd, '.relavium'));
  return { m, commits, wrote };
}

/** Whether the prompt on the channel now is the frame on the terminal, measured and flushed. */
function shownNow(m: HomeMount): boolean {
  const channel = m.channel;
  if (channel === undefined) return false;
  try {
    channel.ui.assertVisible(channel.ui.getSnapshot());
    return true;
  } catch {
    return false;
  }
}

/** Type a command at the landing as a person does: the word, then `Enter` as a separate key. */
async function typed(m: HomeMount, line: string): Promise<void> {
  m.key(line);
  await vi.waitFor(() => expect(m.controller.getSnapshot().input.text).toBe(line));
  m.key(KEYS.enter);
}

/** The prompt of `kind` is the frame on screen; then the settle passes. */
async function onScreen(m: HomeMount, check: () => boolean): Promise<void> {
  await m.until(check, 2000);
  await m.until(() => shownNow(m), 2000);
  await pause(PAST_THE_SETTLE_MS);
}

/** Answer the steps before the chord of `name`, each on its own frame, as a person does. */
async function toChord(m: HomeMount, name: FlowName): Promise<void> {
  const snap = () => m.channel?.ui.getSnapshot();
  if (name === 'export') {
    await typed(m, '/workflows');
    // A bounded flush loop can finish before an asynchronous report
    // arrives. Start each real guard only after seeing its own frame.
    await vi.waitFor(() => expect(m.text()).toContain('nightly'), { timeout: 3000 });
    await m.settle();
    await pause(PAST_THE_SETTLE_MS);
    m.key(KEYS.enter); // the detail: `[x]` lives there
    await vi.waitFor(() => expect(m.text()).toContain('Last runs'), { timeout: 3000 });
    await m.settle();
    await pause(PAST_THE_SETTLE_MS);
    m.key('x');
  } else await typed(m, `/${name}`);
  if (name === 'import') {
    await onScreen(m, () => snap()?.kind === 'text');
    m.key(bracketed('shared/nightly-report.yaml'));
    await m.until(() => snap()?.display === 'shared/nightly-report.yaml');
    m.key(KEYS.enter);
  }
  if (name === 'pricing') {
    // The opening settle is the flow's, once: after it, each step needs only its own frame on screen.
    await onScreen(m, () => snap()?.kind === 'select');
    for (let step = 0; step < 8; step += 1) {
      await m.until(() => ['select', 'text', 'chord'].includes(snap()?.kind ?? ''), 2000);
      if (snap()?.kind === 'chord') break;
      const before = snap();
      await m.until(() => shownNow(m), 2000);
      const message = before?.message ?? '';
      if (/^Input price/u.test(message)) m.key(bracketed('3'));
      if (/^Output price/u.test(message)) m.key(bracketed('9'));
      await m.settle();
      m.key(KEYS.enter);
      await m.until(() => snap() !== before, 2000);
    }
  }
  await vi.waitFor(() => expect(snap()?.kind).toBe('chord'), { timeout: 3000 });
}

describe.each(VARIANTS)('the Home’s flows that write, $renderer at 80×24', (variant) => {
  it.each(['init', 'import', 'pricing', 'export'] as const)(
    '%s: a popup from its first frame; Ctrl+Y after its guards writes once; the Done step closes on Enter; nothing is left behind',
    async (name) => {
      const { m, wrote } = homeWithFlows(variant);
      try {
        await m.settle();
        const noticeBefore = m.controller.getSnapshot().notice;
        const journey = JOURNEY[name];
        await toChord(m, name);
        await vi.waitFor(() => expect(m.text()).toContain(journey.legend), { timeout: 3000 });
        const card = m.text();
        expect(card).toContain(journey.title);
        expect(card).toContain(
          `step ${String(journey.chordStep)} of ${String(journey.names.length)}`,
        );
        for (const step of journey.names) expect(card).toContain(step);
        expect(card).toContain(journey.legend);
        expect(wrote(), 'asking writes nothing').toBe(false);
        await m.until(() => shownNow(m), 2000);
        await pause(PAST_THE_LOCKOUT_MS);
        m.key(KEYS.ctrlY);
        await m.until(() => m.channel?.ui.getSnapshot().final === 'ok', 2000);
        await m.until(() => m.text().includes(journey.done), 2000);
        expect(wrote()).toBe(true);
        const done = m.text();
        expect(done).toContain(
          `step ${String(journey.names.length)} of ${String(journey.names.length)}`,
        );
        expect(done).toContain('Enter / Esc close');
        await m.until(() => shownNow(m), 2000);
        m.key(KEYS.enter);
        await m.until(() => m.controller.getSnapshot().nativeActionBusy === false, 2000);
        await m.settle();
        // No residue (ADR-0148 §6): the Home's notice as it was, no notification, the popup gone.
        expect(m.controller.getSnapshot().notice).toBe(noticeBefore);
        expect(m.notifications.getSnapshot().current).toBeUndefined();
        expect(m.text()).not.toContain(journey.done);
        expect(m.channel?.ui.getSnapshot().active).toBe(false);
      } finally {
        m.unmount();
      }
    },
    JOURNEY_TIMEOUT_MS,
  );

  it.each(['init', 'import', 'pricing', 'export'] as const)(
    '%s: a Ctrl+Y right after the card appeared writes nothing; Esc leaves it with one notification and no Home notice',
    async (name) => {
      const { m, wrote } = homeWithFlows(variant);
      let stopRecording: (() => void) | undefined;
      try {
        await m.settle();
        await toChord(m, name);
        await m.until(() => shownNow(m), 2000);
        m.key(KEYS.ctrlY);
        await pause(150);
        expect(wrote()).toBe(false);
        expect(m.channel?.ui.getSnapshot().kind).toBe('chord');
        const recorded = recordNotifications(m);
        stopRecording = recorded.stop;
        // `Esc` leaves, and a refused `Ctrl+Y` just before it is input the Home has to work through first: on a slow runner the card was still
        // open after the one `Esc` the test sent (CI of PR #103: card `chord`, busy, the `(wait)` still drawn), so the test says `Esc` again, a
        // pause apart, until the card is gone, and counts how many it took (the message below names it).
        let escapes = 0;
        for (; escapes < ESCAPE_ATTEMPTS; escapes += 1) {
          m.key(KEYS.escape);
          if (await m.until(() => m.controller.getSnapshot().nativeActionBusy === false, 400))
            break;
          await pause(ESCAPE_RETRY_PAUSE_MS);
        }
        expect(wrote()).toBe(false);
        expect(m.controller.getSnapshot().notice).toBeUndefined();
        // The notification is READ FROM THE RECORD, not by looking at the channel at one moment: a notification shows for NOTIFICATION_MS of real time,
        // and on a loaded CI runner the waits above can outlast that, so a look after them found it already gone (this assertion failed there on every
        // run since unit 6 while it passed on a fast machine). The recorder listens from before `Esc` and keeps every text that was ever shown.
        await m.until(() => recorded.shown.length > 0 || recorded.mostQueued > 0, 2000);
        // One notification on the Home's channel. The `/workflows` popup is closed while its export is: nothing draws its legend, so the channel holds it until the
        // screen is left (`notifications.ts`), and it waits there rather than showing.
        expect(
          recorded.shown.length === 0 ? recorded.mostQueued : recorded.shown.length,
          // What was on screen and in the channel when it was not there: the one place a slow runner's failure can be read from.
          `${name}: no notification after ${String(escapes + 1)} Esc; card ${String(m.channel?.ui.getSnapshot().kind)}, busy ${String(
            m.controller.getSnapshot().nativeActionBusy,
          )}, channel ${JSON.stringify(m.notifications.getSnapshot())}, recorded ${JSON.stringify(
            recorded,
          )}, frame tail ${JSON.stringify(m.text().split('\n').slice(-8))}`,
        ).toBe(1);
        for (const text of recorded.shown)
          expect(text).toMatch(/^(Nothing was written\.|Project initialization cancelled\.)$/u);
      } finally {
        stopRecording?.();
        m.unmount();
      }
    },
    JOURNEY_TIMEOUT_MS,
  );
});

/**
 * Every notification the Home's channel shows from now on, as a record that does not depend on when the test looks: the texts shown, and the most that
 * waited at once (a notification held while the screen is left, which is never drawn).
 */
function recordNotifications(m: HomeMount): {
  readonly shown: string[];
  mostQueued: number;
  readonly stop: () => void;
} {
  const record = { shown: [] as string[], mostQueued: 0, stop: () => {} };
  const note = (): void => {
    const now = m.notifications.getSnapshot();
    if (now.current !== undefined && !record.shown.includes(now.current.text))
      record.shown.push(now.current.text);
    record.mostQueued = Math.max(record.mostQueued, now.queued);
  };
  note();
  record.stop = m.notifications.subscribe(note);
  return record;
}

/** The chat's `/export` port: a fake whose one write is counted. */
function exportPort(target = '.relavium/workflows/fix-the-test.relavium.yaml') {
  const commit = vi.fn(() => ({ target: '.relavium/workflows/fix-the-test.relavium.yaml' }));
  const port: ReportsPort = {
    surface: 'standalone-chat',
    export: {
      prepare: () => ({
        target,
        overwrites: false,
      }),
      commit,
      failure: () => 'The export failed.',
      review: SESSION_EXPORT_REVIEW_CARD,
    },
  };
  return { port, commit };
}

describe.each(['standalone-chat', 'chat'] as const)('inline export in %s', (host) => {
  it.each([30, 64, 128])(
    'preserves scrollback on shrink with %i slug characters',
    async (length) => {
      const variant = { renderer: 'inline' as const, color: false, size: { cols: 80, rows: 24 } };
      const { port, commit } = exportPort(
        '.relavium/workflows/' + 'a'.repeat(length) + '.relavium.yaml',
      );
      const m =
        host === 'chat'
          ? await mountHostedChat(variant, { reports: { ...port, surface: 'home-chat' } })
          : mountStandaloneChat(variant, { reports: port });
      try {
        await m.settle();
        await m.typeLine('/export');
        // The first export also loads the report modules in a cold standalone host.
        await vi.waitFor(() => expect(m.text()).toContain('Write the file'), { timeout: 5000 });
        await m.settle();
        const offset = m.raw().length;
        m.resize(80, 17);
        await m.settle();
        m.resize(80, 24);
        await m.settle();
        expect(m.raw().slice(offset)).not.toContain('[3J');
        expect(commit).not.toHaveBeenCalled();
      } finally {
        m.unmount();
      }
    },
  );
});

describe.each(VARIANTS)('/export in a chat, $renderer at 80×24', (variant) => {
  it.each(['standalone-chat', 'chat'] as const)(
    'in the %s host: a typed /export opens the confirmation (never dispatched), Ctrl+Y after its guards writes once, the Done step names the file, and the transcript is as it was',
    async (host) => {
      const { port, commit } = exportPort();
      const m =
        host === 'chat'
          ? await mountHostedChat(variant, { reports: { ...port, surface: 'home-chat' } })
          : mountStandaloneChat(variant, { reports: port });
      try {
        await m.settle();
        const transcriptBefore = JSON.stringify(m.store.getSnapshot().state.transcript);
        await m.typeLine('/export');
        await vi.waitFor(
          () => {
            expect(m.text()).toContain('A new file in the project.');
            expect(m.text()).toContain('fix-the-test.relavium.yaml');
          },
          { timeout: 5000 },
        );
        const card = m.text();
        expect(card).toContain('/export');
        expect(card).toContain('A new file in the project.');
        expect(card).toContain('Ctrl+Y');
        expect(card).toContain('Write the file');
        expect(m.submitted, 'the line is the popup’s, never the chat’s dispatch').toEqual([]);
        await pause(PAST_THE_LOCKOUT_MS);
        m.key(KEYS.ctrlY);
        await m.until(() => m.text().includes('Exported this chat as a workflow'), 2000);
        expect(m.text(), 'the file is on a row of its own').toContain('.relavium/workflows/');
        expect(commit).toHaveBeenCalledTimes(1);
        await m.settle();
        m.key(KEYS.enter);
        await m.until(() => m.popups.getSnapshot().open === false, 2000);
        expect(JSON.stringify(m.store.getSnapshot().state.transcript)).toBe(transcriptBefore);
        expect(m.notifications.getSnapshot().current).toBeUndefined();
      } finally {
        m.unmount();
      }
    },
    JOURNEY_TIMEOUT_MS,
  );
});

/** The terminal can show the list before the host has acknowledged its exact frame.
 * Observe the real acknowledgement before sending the single Up that returns to chat.
 */
async function checkWorkSheetReturn(m: ChatMount): Promise<void> {
  const shown = vi.spyOn(m.popups, 'shown');
  try {
    await m.settle();
    m.key(KEYS.down);
    await vi.waitFor(
      () => {
        const snapshot = m.popups.getSnapshot();
        expect(snapshot.open).toBe(true);
        expect(shown.mock.lastCall?.[0]).toBe(snapshot);
        expect(m.text()).toContain('inline-review');
        expect(m.text()).toContain('Workflows 1');
        expect(m.text()).toContain('Agents 0');
      },
      { timeout: 5000 },
    );
    m.key(KEYS.up);
    await vi.waitFor(() => expect(m.popups.getSnapshot().open).toBe(false), { timeout: 5000 });
    m.key(KEYS.up);
    await m.settle();
    expect(m.submitted).toEqual([]);
    expect(m.popups.getSnapshot().open).toBe(false);
    expect(m.text()).not.toContain('No background work');
  } finally {
    shown.mockRestore();
  }
}

describe.each(VARIANTS)('/activity in the standalone chat, $renderer at 80×24', (variant) => {
  it(
    'opens the same work sheet with Down on an empty composer',
    async () => {
      const run = {
        id: 'run-1',
        workflowId: 'inline-review',
        status: 'completed' as const,
        startedAt: 1,
        endedAt: 2,
        elapsedMs: 1,
        costMicrocents: 12,
        tokens: { input: 10, output: 4 },
        summary: [{ nodeId: 'start', status: 'completed' as const }],
      };
      const m = mountStandaloneChat(variant, {
        reports: {
          surface: 'standalone-chat',
          activity: {
            snapshot: () => ({ active: undefined, launching: false, last: undefined }),
            watch: () => Promise.resolve(),
            stop: () => Promise.resolve(),
            inline: { list: () => [run], detail: () => run, stop: () => true },
          },
        },
      });
      try {
        await checkWorkSheetReturn(m);
      } finally {
        m.unmount();
      }
    },
    JOURNEY_TIMEOUT_MS,
  );
});

describe.each(VARIANTS)('/activity in the Home chat, $renderer at 80×24', (variant) => {
  it(
    'opens the work sheet with Down on an empty composer and shows inline workflows',
    async () => {
      const run = {
        id: 'run-1',
        workflowId: 'inline-review',
        status: 'completed' as const,
        startedAt: 1,
        endedAt: 2,
        elapsedMs: 1,
        costMicrocents: 12,
        tokens: { input: 10, output: 4 },
        summary: [{ nodeId: 'start', status: 'completed' as const }],
      };
      const m = await mountHostedChat(variant, {
        reports: {
          surface: 'home-chat',
          activity: {
            snapshot: () => ({ active: undefined, launching: false, last: undefined }),
            watch: () => Promise.resolve(),
            stop: () => Promise.resolve(),
            inline: { list: () => [run], detail: () => run, stop: () => true },
          },
        },
      });
      try {
        await checkWorkSheetReturn(m);
      } finally {
        m.unmount();
      }
    },
    JOURNEY_TIMEOUT_MS,
  );

  it(
    'opens an operator-only view and returns to the unchanged chat',
    async () => {
      const watch = vi.fn(() => Promise.resolve());
      const stop = vi.fn(() => Promise.resolve());
      const m = await mountHostedChat(variant, {
        reports: {
          surface: 'home-chat',
          activity: {
            snapshot: () => ({
              active: { leg: 'start', runId: 'sample-workflow', cancelling: false },
              launching: false,
              last: undefined,
            }),
            watch,
            stop,
          },
        },
      });
      try {
        await m.settle();
        const before = JSON.stringify(m.store.getSnapshot().state.transcript);
        await m.typeLine('/activity');
        await vi.waitFor(
          () => {
            expect(m.text()).toContain('Saved workflow · running');
          },
          { timeout: 5000 },
        );
        expect(m.text()).toContain('Stop saved workflow');
        expect(m.text()).toContain('sample-workflow');
        expect(m.submitted).toEqual([]);
        await pause(PAST_THE_LOCKOUT_MS);
        m.key(KEYS.escape);
        // Esc is decoded on a timer. A fixed number of render flushes can end while
        // the popup still owns the keyboard and swallow the next /activity command.
        await vi.waitFor(
          () => {
            expect(m.popups.getSnapshot().open).toBe(false);
            expect(m.text()).not.toContain('Saved workflow · running');
            expect(m.text()).toContain('type a message');
          },
          { timeout: 5000 },
        );
        expect(watch).not.toHaveBeenCalled();
        expect(stop).not.toHaveBeenCalled();
        expect(JSON.stringify(m.store.getSnapshot().state.transcript)).toBe(before);

        await m.typeLine('/activity');
        await vi.waitFor(
          () => {
            expect(m.text()).toContain('Saved workflow · running');
          },
          { timeout: 5000 },
        );
        await pause(PAST_THE_LOCKOUT_MS);
        m.key(KEYS.enter);
        await vi.waitFor(() => expect(watch).toHaveBeenCalledOnce(), { timeout: 5000 });
        expect(watch).toHaveBeenCalledWith({ runId: 'sample-workflow', leg: 'start' });
        expect(stop).not.toHaveBeenCalled();
        expect(m.submitted).toEqual([]);
      } finally {
        m.unmount();
      }
    },
    JOURNEY_TIMEOUT_MS,
  );
});

describe.each(VARIANTS)('/activity operator tree, $renderer at 80×24', (variant) => {
  it.each(['home-chat', 'standalone-chat'] as const)(
    'returns from a streaming tree without recalling the queue on %s',
    async (surface) => {
      const projection = new WorkerProjection();
      const stop = vi.fn(() => true);
      const owner = {
        stop,
        canStop: () => true,
        result: () => ({ status: 'refused' as const, reason: 'Not ready' }),
        transcript: () => [],
      };
      const worker = {
        id: 'root',
        name: 'Lead',
        agentId: 'review',
        depth: 1,
        source: 'ephemeral' as const,
        status: 'running' as const,
        task: 'Read the report',
        startedAt: Date.now(),
        elapsedMs: 0,
        costMicrocents: 0,
        tokens: { input: 0, output: 0 },
        pendingMessages: 0,
        resultAvailable: false,
        revision: 1,
        provider: 'Local',
        model: 'Reviewer',
        turns: 0,
        turnModels: [],
        usageComplete: false,
        calls: 0,
        successes: 0,
        errors: 0,
      };
      projection.register(worker, undefined, owner);
      projection.register(
        { ...worker, id: 'child', name: 'Terms', depth: 2, question: 'Check wording?' },
        'root',
        owner,
      );
      projection.assignments.add('child', { task: 'Check the terms' });
      const activity = createDelegationsActivityPort({
        operator: projection.operator,
        list: () => [],
        result: owner.result,
        stop,
      });
      const setup = { reports: { surface, activity } };
      const m =
        surface === 'home-chat'
          ? await mountHostedChat(variant, setup)
          : mountStandaloneChat(variant, setup);
      const shown = vi.spyOn(m.popups, 'shown');
      const expectShown = (): void => {
        expect(shown.mock.lastCall?.[0]).toBe(m.popups.getSnapshot());
      };
      try {
        m.store.apply({
          type: 'session:turn_started',
          sessionId: 'matrix-session',
          sequenceNumber: 1,
          timestamp: '2026-11-26T00:00:00.000Z',
        });
        m.store.updateQueue((queue) => ({
          ...queue,
          paused: true,
          items: [{ text: 'next', attachments: [], noteEligible: true, bytes: 4 }],
        }));
        await m.settle();
        const queue = m.store.getSnapshot().queue;
        expect(m.text()).toContain('1 running | 1 waiting');
        m.key(KEYS.down);
        // The host accepts navigation only on the exact frame the renderer acknowledged.
        await vi.waitFor(
          () => {
            expect(m.text()).toContain('Agents 2');
            expectShown();
          },
          { timeout: 5000 },
        );
        expect(m.text()).toContain('return to chat');
        expect(m.text()).toContain('Terms');
        m.skip(PAST_THE_SETTLE_MS);
        m.key(KEYS.down);
        await m.settle();
        await vi.waitFor(() => {
          const tree = m.popupFrame();
          expect(tree && highlightedRow(tree)?.id).toBe('delegate:child');
          expectShown();
        });
        m.key(KEYS.enter);
        // A painted row can precede the child popup's frame acknowledgement.
        // Wait for the actual assignment and flush before advancing its clock.
        await vi.waitFor(
          () => {
            const child = m.popupFrame();
            expect(child && highlightedRow(child)?.id).toBe('assignment');
            expect(m.text()).toContain('Submitted · not sent');
            expectShown();
          },
          { timeout: 5000 },
        );
        await m.settle();
        m.skip(PAST_THE_SETTLE_MS);
        m.key(KEYS.enter);
        await vi.waitFor(() => expect(m.text()).toContain('Check the terms'), { timeout: 5000 });
        m.key(KEYS.escape);
        await vi.waitFor(() => expect(m.popupFrame()?.stepIndex).toBe(0));
        m.key(KEYS.escape);
        await vi.waitFor(() => {
          expect(m.popups.getSnapshot().depth).toBe(1);
          expectShown();
        });
        m.key(KEYS.up);
        await m.settle();
        expect(m.popups.getSnapshot().open).toBe(true);
        await vi.waitFor(expectShown);
        m.key(KEYS.up);
        await vi.waitFor(() => expect(m.popups.getSnapshot().open).toBe(false));
        m.key(KEYS.up);
        await m.settle();
        expect(m.store.getSnapshot().queue).toBe(queue);
        expect(m.store.getSnapshot().state.status).toBe('running');
        expect(m.submitted).toEqual([]);
        expect(stop).not.toHaveBeenCalled();
      } finally {
        shown.mockRestore();
        m.unmount();
      }
    },
    JOURNEY_TIMEOUT_MS,
  );
});

describe.each(VARIANTS)('Workflow Activity at 80×24 in $renderer', (variant) => {
  it.each(['home-chat', 'standalone-chat'] as const)(
    'hands a live detail to a new question in %s',
    async (surface) => {
      const inline = createInlineWorkflowActivity({ now: () => 2 });
      const stop = vi.fn();
      const activity = createDelegationsActivityPort(
        { list: () => [], result: () => ({ status: 'refused', reason: 'unknown' }), stop },
        inline,
      );
      const setup = { reports: { surface, activity } };
      const m =
        surface === 'home-chat'
          ? await mountHostedChat(variant, setup)
          : mountStandaloneChat(variant, setup);
      const asking = new AbortController();
      try {
        await m.settle();
        inline.start({ workflowId: 'read-sample', id: 'sample', startedAt: 1, stop });
        await vi.waitFor(() => expect(m.text()).toContain('1 workflow'), { timeout: 5000 });
        m.key(KEYS.down);
        await vi.waitFor(() => expect(m.text()).toContain('read-sample'), { timeout: 5000 });
        m.skip(PAST_THE_SETTLE_MS);
        m.key(KEYS.enter);
        await vi.waitFor(() => expect(m.popups.getSnapshot().depth).toBe(2));
        inline.node('sample', 'heading', 'completed');
        await vi.waitFor(() => expect(m.text()).toContain('heading'), { timeout: 5000 });
        const answer = vi.fn();
        const question = m.store
          .requestQuestion(
            {
              questions: [
                {
                  header: 'Pick',
                  question: 'Which report?',
                  multiSelect: false,
                  options: [
                    { label: 'One', description: 'First' },
                    { label: 'Two', description: 'Second' },
                  ],
                },
              ],
            },
            asking.signal,
          )
          .then(answer, () => undefined);
        inline.finish('sample', { status: 'failed', reason: 'failure after question' });
        await vi.waitFor(() => expect(m.popups.getSnapshot().open).toBe(false), { timeout: 5000 });
        await vi.waitFor(() => expect(m.text()).toContain('Which report?'), { timeout: 5000 });
        expect(answer).not.toHaveBeenCalled();
        expect(m.submitted).toEqual([]);
        expect(stop).not.toHaveBeenCalled();
        asking.abort();
        await question;
      } finally {
        asking.abort();
        m.unmount();
      }
    },
    JOURNEY_TIMEOUT_MS,
  );
});

describe.each(VARIANTS)('Activity with a pinned card at 80×24 in $renderer', (variant) => {
  it.each(
    (['home-chat', 'standalone-chat'] as const).flatMap((surface) =>
      (['approval', 'question', 'checkpoint'] as const).map((card) => ({ surface, card })),
    ),
  )(
    'keeps the $surface draft and $card through local inspection',
    async ({ surface, card }) => {
      const inline = createInlineWorkflowActivity({ now: () => 2 });
      const stop = vi.fn();
      const activity = createDelegationsActivityPort(
        { list: () => [], result: () => ({ status: 'refused', reason: 'unknown' }), stop },
        inline,
      );
      const setup = { reports: { surface, activity } };
      const m =
        surface === 'home-chat'
          ? await mountHostedChat(variant, setup)
          : mountStandaloneChat(variant, setup);
      const asking = new AbortController();
      const answer = vi.fn();
      try {
        await m.settle();
        inline.start({ workflowId: 'read-originals', id: 'reading', startedAt: 1, stop });
        m.key('taslak');
        await vi.waitFor(() => expect(m.text()).toContain('taslak'));
        const request =
          card === 'checkpoint'
            ? m.store.requestCheckpoint({ rounds: 12, interval: 8 }, asking.signal)
            : card === 'approval'
              ? m.store.requestApproval(
                  { toolId: 'write_file', action: 'fs_write', preview: { path: 'proposal.md' } },
                  true,
                  asking.signal,
                )
              : m.store.requestQuestion(
                  {
                    questions: [
                      {
                        header: 'Kaynak',
                        question: 'Hangi rapor incelensin?',
                        multiSelect: false,
                        options: [
                          { label: 'Yeni', description: 'Son sürüm' },
                          { label: 'Önceki', description: 'Önceki sürüm' },
                        ],
                      },
                    ],
                  },
                  asking.signal,
                );
        void request.then(answer, () => {});
        await m.settle();
        expect(m.store.getSnapshot()[card]).toBeDefined();
        m.key('\u001b[1;5B');
        await vi.waitFor(() => expect(m.popupFrame()?.spec.id).toBe('activity'));
        expect(m.text()).toContain('read-originals');
        m.skip(PAST_THE_SETTLE_MS);
        m.key(bracketed('1\r'));
        m.key(KEYS.ctrlY);
        m.key('\x1b[110;5:1u');
        m.key('\x1b[114;5:1u');
        await m.settle();
        expect(answer).not.toHaveBeenCalled();
        m.key(KEYS.escape);
        await vi.waitFor(() => expect(m.popupFrame()).toBeUndefined());
        await m.settle();
        await new Promise((resolve) => setTimeout(resolve, 550));
        m.key('\x1b[114;5:2u');
        await m.settle();
        expect(m.store.getSnapshot().review?.denial).toBeUndefined();
        m.key('\x1b[110;5:2u');
        await m.settle();
        m.key(KEYS.escape);
        await new Promise((resolve) => setTimeout(resolve, 90));
        await m.settle();
        expect(m.store.getSnapshot()[card]).toBeDefined();
        expect(answer).not.toHaveBeenCalled();
        expect(m.text()).not.toMatch(/unavailable|enlarge the terminal/iu);
        if (card === 'question') {
          await new Promise((resolve) => setTimeout(resolve, 1650));
          m.key('2');
          await vi.waitFor(() => expect(answer).toHaveBeenCalledTimes(1));
          expect(JSON.stringify(answer.mock.calls)).toContain('Önceki');
        } else if (card === 'checkpoint') {
          m.key('\u001b[1;5B');
          await vi.waitFor(() => expect(m.popupFrame()?.spec.id).toBe('activity'));
          m.skip(PAST_THE_SETTLE_MS);
          m.key('\x1b[99;5:1u');
          await vi.waitFor(() => expect(m.popupFrame()).toBeUndefined());
          await new Promise((resolve) => setTimeout(resolve, 550));
          m.key(KEYS.down);
          await m.settle();
          m.key('\x1b[99;5:2u');
          await m.settle();
          expect(answer).not.toHaveBeenCalled();
          expect(m.store.getSnapshot().checkpoint).toBeDefined();
          m.key('\x1b[99;5:1u');
          await vi.waitFor(() => expect(answer).toHaveBeenCalledWith('stop'));
        } else asking.abort();
        await vi.waitFor(() => expect(m.text()).toContain('taslak'));
        expect(m.submitted).toEqual([]);
        expect(stop).not.toHaveBeenCalled();
      } finally {
        asking.abort();
        m.unmount();
      }
    },
    JOURNEY_TIMEOUT_MS,
  );
});

describe.each(VARIANTS)('Activity closing Enter in $renderer', (variant) => {
  it.each(['home-chat', 'standalone-chat'] as const)(
    'does not choose a hidden option in %s',
    async (surface) => {
      const activity = createDelegationsActivityPort({
        list: () => [],
        result: () => ({ status: 'refused', reason: 'unknown' }),
        stop: vi.fn(),
      });
      const setup = { reports: { surface, activity } };
      const m =
        surface === 'home-chat'
          ? await mountHostedChat(variant, setup)
          : mountStandaloneChat(variant, setup);
      const asking = new AbortController(),
        answer = vi.fn();
      try {
        await m.settle();
        const pending = m.store.requestQuestion(
          {
            questions: [
              {
                header: 'Source',
                question: 'Choose a report',
                multiSelect: false,
                options: [
                  { label: 'Alpha', description: 'First' },
                  { label: 'Beta', description: 'Second' },
                ],
              },
            ],
          },
          asking.signal,
        );
        void pending.then(answer, () => {});
        await m.settle();
        m.key('\u001b[1;5B');
        await vi.waitFor(() => expect(m.popupFrame()?.spec.id).toBe('activity'));
        m.skip(PAST_THE_SETTLE_MS);
        m.key('\u001b[F');
        await m.settle();
        m.skip(PAST_THE_SETTLE_MS);
        m.key(KEYS.enter);
        await vi.waitFor(() => expect(m.popupFrame()).toBeUndefined());
        await new Promise((resolve) => setTimeout(resolve, 550));
        m.key(KEYS.enter);
        await m.settle();
        expect(answer).not.toHaveBeenCalled();
        expect(m.store.getSnapshot().question).toBeDefined();
        m.key(KEYS.down);
        await m.settle();
        m.key(KEYS.enter);
        await vi.waitFor(() => expect(answer).toHaveBeenCalledTimes(1));
        expect(JSON.stringify(answer.mock.calls)).toContain('Beta');
        expect(m.submitted).toEqual([]);
      } finally {
        asking.abort();
        m.unmount();
      }
    },
    JOURNEY_TIMEOUT_MS,
  );
});
