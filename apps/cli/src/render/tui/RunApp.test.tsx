import { cleanup, render } from 'ink-testing-library';
import { afterEach, describe, expect, it } from 'vitest';

import { waitFor } from './harness-util.js';
import { captureIo } from '../../test-support.js';
import { createSurfaceDisplay } from '../surface-display.js';
import { paintRoot } from './text.js';
import { displayWidth } from './viewport.js';
import { RunApp } from './RunApp.js';
import type { RunStore, RunStoreSnapshot } from './run-store.js';
import {
  initialRunViewState,
  reduceRunEvent,
  MAX_ACTIVE_TOKEN_LINES,
  type RunViewState,
} from './run-view-model.js';

afterEach(cleanup);

/**
 * A deliberately mixed terminal-control payload: CSI cursor/erase, OSC-52 clipboard, DCS passthrough,
 * C1 CSI, C0 carriage-return/backspace, and a bidi override. Each value below also carries a readable
 * label, so this regression proves the display retains content while removing the control channel.
 */
const ATTACK = '\x1b[2J\x1b]52;c;Zm9v\x07\x1bPtmux;\x1b\\\x9b2J\r\b\u202E';

function staticStore(state: RunViewState, color = false): RunStore {
  const snapshot: RunStoreSnapshot = { state, tick: 0, color };
  return {
    subscribe: () => () => {},
    getSnapshot: () => snapshot,
  };
}

describe('RunApp terminal projection', () => {
  it.each(['missing', 'truncated', 'visible', 'unknown'] as const)(
    'shows %s delivery on a completed hosted reader',
    async (delivery) => {
      const base = { runId: 'run-1', nodeId: 'reader', timestamp: '2026-10-16T00:00:00.000Z' };
      const start = reduceRunEvent(initialRunViewState(), {
        ...base,
        sequenceNumber: 1,
        type: 'node:started',
        nodeType: 'agent',
      });
      const state = reduceRunEvent(start, {
        ...base,
        sequenceNumber: 2,
        type: 'node:completed',
        tokensUsed: { input: 1, output: 1 },
        durationMs: 42,
        output: 'private-text',
        ...(delivery === 'unknown'
          ? {}
          : {
              evidence: {
                stage: 'generation' as const,
                send: 'received' as const,
                delivery,
                stopReason: delivery === 'truncated' ? ('length' as const) : ('stop' as const),
              },
            }),
      });
      const { lastFrame } = render(<RunApp store={staticStore(state)} columns={80} />);
      const expected =
        delivery === 'unknown'
          ? 'delivery unknown'
          : delivery + ' / ' + (delivery === 'truncated' ? 'length' : 'stop');
      await waitFor(() => (lastFrame() ?? '').includes(expected));
      expect(lastFrame()).not.toContain('private-text');
    },
  );

  it('renders reduced reasoning with a bounded tail in a real color-disabled Ink frame', async () => {
    const text = Array.from({ length: 12 }, (_, i) => `reasoning row ${i}`).join('\n');
    const state = reduceRunEvent(initialRunViewState(), {
      type: 'agent:reasoning',
      runId: 'run-1',
      nodeId: 'thinker',
      model: 'reasoner',
      timestamp: '2026-10-16T00:00:00.000Z',
      sequenceNumber: 1,
      text,
    });
    const { lastFrame } = render(<RunApp store={staticStore(state)} />);
    await waitFor(() => (lastFrame() ?? '').includes('reasoning row 11'));
    const frame = lastFrame() ?? '';
    expect(frame).toContain('thinking | thinker');
    expect(frame).not.toContain('reasoning row 0');
    expect(frame.match(/reasoning row/g)).toHaveLength(MAX_ACTIVE_TOKEN_LINES);
    expect(frame).not.toContain('\x1b');
  });

  it('spreads a model line’s tabs to the terminal’s stops and blanks the host’s marker glyphs in it', async () => {
    const state = reduceRunEvent(initialRunViewState(), {
      type: 'agent:reasoning',
      runId: 'run-1',
      nodeId: 'thinker',
      model: 'reasoner',
      timestamp: '2026-10-16T00:00:00.000Z',
      sequenceNumber: 1,
      text: 'col\tstop › marked ▸ again ⇄ swap',
    });
    const { lastFrame } = render(<RunApp store={staticStore(state)} />);
    await waitFor(() => (lastFrame() ?? '').includes('stop'));
    const frame = lastFrame() ?? '';
    // `col` is three columns, so its tab runs to column 8: five spaces, never the tab character the terminal would stretch by its own stops.
    expect(frame).toContain('col     stop');
    expect(frame).not.toContain('\t');
    for (const marker of ['›', '▸', '⇄']) expect(frame).not.toContain(marker);
    expect(frame).toContain('marked');
  });

  it('keeps the live footer on one row however long the run id is', async () => {
    const runId = `run-${'x'.repeat(300)}`;
    const state = reduceRunEvent(initialRunViewState(), {
      type: 'run:started',
      runId,
      timestamp: '2026-10-16T00:00:00.000Z',
      sequenceNumber: 1,
      workflowId: '00000000-0000-4000-8000-000000000001',
      inputs: {},
      executionMode: 'local',
    });
    const { lastFrame } = render(<RunApp store={staticStore(state)} />);
    await waitFor(() => (lastFrame() ?? '').includes('run run-xxxx'));
    const rows = (lastFrame() ?? '').split('\n').filter((row) => row.includes('xxxx'));
    expect(rows).toHaveLength(1);
    // ink-testing-library draws at 100 columns: a footer that wrapped would be one row per hundred characters of id.
    expect([...(rows[0] ?? '')].length).toBeLessThanOrEqual(100);
  });

  it('shows the run id in the live footer once the run has started (MVP-A2)', async () => {
    const state = reduceRunEvent(initialRunViewState(), {
      type: 'run:started',
      runId: 'run-visible-1',
      timestamp: '2026-10-16T00:00:00.000Z',
      sequenceNumber: 1,
      workflowId: '00000000-0000-4000-8000-000000000001',
      inputs: {},
      executionMode: 'local',
    });
    const { lastFrame } = render(<RunApp store={staticStore(state)} />);
    await waitFor(() => (lastFrame() ?? '').includes('run run-visible-1'));
    expect(lastFrame() ?? '').toContain('run run-visible-1 | Usage unavailable | usage unverified');
  });

  it('removes terminal and bidi controls from every untrusted display field in a real Ink frame (#56)', async () => {
    const nodeId = `node visible${ATTACK}\nforged row`;
    const state: RunViewState = {
      nodeOrder: [nodeId],
      nodes: {
        [nodeId]: {
          nodeId,
          status: 'failed',
          errorCode: `error visible${ATTACK}\nforged suffix`,
        },
      },
      activeNodeId: nodeId,
      activeModel: `model visible${ATTACK}\nforged model`,
      activeReasoning: `reasoning visible${ATTACK}\nsecond reasoning visible`,
      activeTokens: `token visible${ATTACK}\nsecond token visible`,
      toolLines: [`tool visible${ATTACK}\nforged tool row`],
      cumulativeCostMicrocents: 0,
      gapDetected: false,
      warnings: [`warning visible${ATTACK}\nforged warning row`],
      pendingBudgetNotices: [],
      pendingHumanGates: [],
      producedMedia: [
        {
          nodeId: `media node visible${ATTACK}\nforged media node`,
          mimeType: `image/png visible${ATTACK}\nforged mime`,
          handle: `media://visible${ATTACK}\nforged handle`,
        },
      ],
    };

    const { lastFrame } = render(<RunApp store={staticStore(state)} />);
    await waitFor(() => (lastFrame() ?? '').includes('token visible'));
    const frame = lastFrame() ?? '';

    // Ink is explicitly color-disabled above. Any remaining ESC/C1/C0/bidi byte therefore came from the
    // untrusted payload, rather than the renderer's own control protocol.
    for (const forbidden of ['\x1b', '\x9b', '\r', '\b', '\u202E']) {
      expect(frame).not.toContain(forbidden);
    }
    expect(frame).toContain('node visible');
    expect(frame).toContain('error visible');
    expect(frame).toContain('model visible');
    expect(frame).toContain('token visible');
    expect(frame).toContain('reasoning visible');
    expect(frame).toContain('thinking');
    expect(frame).toContain('tool visible');
    expect(frame).toContain('warning visible');
    expect(frame).toContain('image/png visible');
    expect(frame).toContain('media://visible');
  });
});

describe.each([false, true])('live workflow usage at 80×24 (colour %s)', (color) => {
  it('fits exact receipts ahead of an untrusted id without losing a coverage warning', () => {
    const state: RunViewState = {
      ...initialRunViewState(),
      runId: ATTACK + 'İ界'.repeat(256) + ' $0.0000',
      cumulativeCostMicrocents: 1,
      receipts: {
        hasBasis: true,
        media: false,
        unpriced: 1,
        refused: false,
        settled: { tokens: 165, calls: 2, incomplete: false },
        partial: { tokens: 0, calls: 0, incomplete: false },
      },
      usageCoverage: { unverified: false, pendingInvocations: 1, unknownCalls: 2 },
    };
    const frame =
      render(<RunApp store={staticStore(state, color)} columns={80} />)
        .lastFrame()
        ?.trim() ?? '';
    expect(frame).toContain('165 known tokens');
    expect(frame).toContain('incomplete');
    expect(frame).toContain('pending');
    expect(frame).toContain('unknown');
    expect(frame).toContain('price unknown');
    expect(frame).not.toMatch(/[\n$界…]/u);
    expect(frame).not.toContain('Est.');
    expect(displayWidth(frame)).toBeLessThanOrEqual(68);
  });
  it('shows an exact estimate and drops the run id before clipping its digits', () => {
    const state: RunViewState = {
      ...initialRunViewState(),
      runId: 'x'.repeat(256),
      cumulativeCostMicrocents: Number.MAX_SAFE_INTEGER,
      receipts: {
        hasBasis: true,
        media: false,
        unpriced: 0,
        refused: false,
        settled: { tokens: 165, calls: 1, incomplete: false },
        partial: { tokens: 0, calls: 0, incomplete: false },
      },
      usageCoverage: { unverified: false, pendingInvocations: 0, unknownCalls: 0 },
    };
    const frame =
      render(<RunApp store={staticStore(state, color)} columns={80} />)
        .lastFrame()
        ?.trim() ?? '';
    expect(frame).toContain('165 tokens' + (color ? ' · ' : ' | ') + 'Est. $90071992.54740991');
    expect(displayWidth(frame)).toBeLessThanOrEqual(68);
    expect(frame).not.toContain('…');
  });
});

it('uses the host plain form on a colour-capable terminal without Unicode', () => {
  const display = createSurfaceDisplay(captureIo({ TERM: 'xterm', LC_ALL: 'C' }).io, {
    color: true,
  });
  display.start({ altScreen: true, mouse: false, copyOnSelect: false });
  const state: RunViewState = {
    ...initialRunViewState(),
    runId: 'id',
    nodes: { a: { nodeId: 'a', status: 'running' } },
    nodeOrder: ['a'],
    summary: { outcome: 'completed', totalCostMicrocents: 1 },
  };
  const frame =
    render(
      paintRoot(<RunApp store={staticStore(state, true)} columns={80} />, display),
    ).lastFrame() ?? '';
  expect(frame).toContain('~  running');
  expect(frame).toContain('Est. $0.00000001 recorded | usage unverified');
  expect(frame).not.toMatch(/[·⠋]/u);
});
