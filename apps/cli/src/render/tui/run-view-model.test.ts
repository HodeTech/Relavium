import type { RunEvent } from '@relavium/shared';
import { describe, expect, it } from 'vitest';

import { withGlyphForm } from './glyphs.js';
import {
  initialRunViewState,
  MAX_PRODUCED_MEDIA,
  MAX_TOKEN_CHARS,
  MAX_TOOL_LINES,
  MAX_WARNINGS,
  reduceRunEvent,
  type RunViewState,
} from './run-view-model.js';

const TS = '2026-06-23T12:00:00.000Z';
const RUN = 'run-1';

/** Fold a list of events through the reducer from the initial state. */
function reduceAll(events: readonly RunEvent[]): RunViewState {
  return events.reduce(reduceRunEvent, initialRunViewState());
}

describe('reduceRunEvent', () => {
  it('preserves current view state for a newer external runtime event', () => {
    const state = initialRunViewState();
    const result = reduceRunEvent(state, {
      // @ts-expect-error Runtime compatibility control: a newer event is outside today's closed type.
      type: 'future:event',
      runId: RUN,
      timestamp: TS,
      sequenceNumber: 1,
    });
    expect(result).toEqual({ ...state, lastSequenceNumber: 1 });
  });
  it('starts empty', () => {
    const s = initialRunViewState();
    expect(s.nodeOrder).toEqual([]);
    expect(s.cumulativeCostMicrocents).toBe(0);
    expect(s.gapDetected).toBe(false);
    expect(s.summary).toBeUndefined();
  });

  it('shows early reasoning, appends deltas, and preserves independent answer text', () => {
    const state = reduceAll([
      {
        type: 'agent:reasoning',
        runId: RUN,
        timestamp: TS,
        sequenceNumber: 1,
        nodeId: 'a',
        model: 'reasoner',
        text: 'consider ',
      },
      {
        type: 'agent:reasoning',
        runId: RUN,
        timestamp: TS,
        sequenceNumber: 2,
        nodeId: 'a',
        model: 'reasoner',
        text: 'this',
      },
      {
        type: 'agent:token',
        runId: RUN,
        timestamp: TS,
        sequenceNumber: 3,
        nodeId: 'a',
        model: 'reasoner',
        token: 'answer',
      },
    ]);
    expect(state.nodes['a']?.status).toBe('running');
    expect(state.activeNodeId).toBe('a');
    expect(state.activeModel).toBe('reasoner');
    expect(state.activeReasoning).toBe('consider this');
    expect(state.activeTokens).toBe('answer');
  });

  it('bounds reasoning and ignores duplicate or out-of-order deltas without losing the cost snapshot', () => {
    const first: RunEvent = {
      type: 'agent:reasoning',
      runId: RUN,
      timestamp: TS,
      sequenceNumber: 3,
      nodeId: 'a',
      model: 'reasoner',
      text: `${'x'.repeat(MAX_TOKEN_CHARS)}tail`,
      cumulativeCostMicrocents: 25,
    };
    const state = reduceAll([
      first,
      { ...first, text: 'duplicate' },
      { ...first, sequenceNumber: 2, text: 'old' },
    ]);
    expect(state.activeReasoning).toHaveLength(MAX_TOKEN_CHARS);
    expect(state.activeReasoning.endsWith('tail')).toBe(true);
    expect(state.activeReasoning).not.toContain('duplicate');
    expect(state.activeReasoning).not.toContain('old');
    expect(state.cumulativeCostMicrocents).toBe(25);
    expect(state.lastSequenceNumber).toBe(3);
  });

  it('resets both live buffers on node switch and on an explicit node start', () => {
    const reason: RunEvent = {
      type: 'agent:reasoning',
      runId: RUN,
      timestamp: TS,
      sequenceNumber: 1,
      nodeId: 'a',
      model: 'reasoner',
      text: 'first reasoning',
    };
    let state = reduceAll([
      reason,
      {
        type: 'agent:token',
        runId: RUN,
        timestamp: TS,
        sequenceNumber: 2,
        nodeId: 'b',
        model: 'other',
        token: 'other answer',
      },
    ]);
    expect(state.activeReasoning).toBe('');
    state = reduceRunEvent(state, { ...reason, sequenceNumber: 3 });
    expect(state.activeTokens).toBe('');
    expect(state.activeReasoning).toBe('first reasoning');
    state = reduceRunEvent(state, {
      type: 'node:started',
      runId: RUN,
      timestamp: TS,
      sequenceNumber: 4,
      nodeId: 'c',
      nodeType: 'agent',
    });
    expect(state.activeTokens).toBe('');
    expect(state.activeReasoning).toBe('');
    expect(state.activeModel).toBeUndefined();
  });

  it('records the runId from run:started', () => {
    const s = reduceAll([
      {
        type: 'run:started',
        runId: RUN,
        timestamp: TS,
        sequenceNumber: 1,
        workflowId: '00000000-0000-4000-8000-000000000001',
        inputs: {},
        executionMode: 'local',
      },
    ]);
    expect(s.runId).toBe(RUN);
  });

  it('tracks per-node status transitions in first-seen order', () => {
    const s = reduceAll([
      {
        type: 'node:started',
        runId: RUN,
        timestamp: TS,
        sequenceNumber: 1,
        nodeId: 'a',
        nodeType: 'agent',
      },
      {
        type: 'node:started',
        runId: RUN,
        timestamp: TS,
        sequenceNumber: 2,
        nodeId: 'b',
        nodeType: 'transform',
      },
      {
        type: 'node:completed',
        runId: RUN,
        timestamp: TS,
        sequenceNumber: 3,
        nodeId: 'a',
        output: null,
        tokensUsed: { input: 1, output: 2 },
        durationMs: 420,
      },
      {
        type: 'node:failed',
        runId: RUN,
        timestamp: TS,
        sequenceNumber: 4,
        nodeId: 'b',
        error: { code: 'provider_unavailable', message: 'boom', retryable: false },
      },
    ]);
    expect(s.nodeOrder).toEqual(['a', 'b']);
    expect(s.nodes['a']?.status).toBe('completed');
    expect(s.nodes['a']?.durationMs).toBe(420);
    expect(s.nodes['a']?.nodeType).toBe('agent');
    expect(s.nodes['b']?.status).toBe('failed');
    expect(s.nodes['b']?.errorCode).toBe('provider_unavailable');
  });

  it('streams tokens into the active node and resets the buffer when the active node changes', () => {
    const s = reduceAll([
      {
        type: 'node:started',
        runId: RUN,
        timestamp: TS,
        sequenceNumber: 1,
        nodeId: 'a',
        nodeType: 'agent',
      },
      {
        type: 'agent:token',
        runId: RUN,
        timestamp: TS,
        sequenceNumber: 2,
        nodeId: 'a',
        token: 'Hel',
        model: 'claude',
      },
      {
        type: 'agent:token',
        runId: RUN,
        timestamp: TS,
        sequenceNumber: 3,
        nodeId: 'a',
        token: 'lo',
        model: 'claude',
      },
    ]);
    expect(s.activeNodeId).toBe('a');
    expect(s.activeModel).toBe('claude');
    expect(s.activeTokens).toBe('Hello');

    const s2 = reduceRunEvent(s, {
      type: 'node:started',
      runId: RUN,
      timestamp: TS,
      sequenceNumber: 4,
      nodeId: 'b',
      nodeType: 'agent',
    });
    expect(s2.activeNodeId).toBe('b');
    expect(s2.activeTokens).toBe(''); // a fresh node's output region starts clean
  });

  it('bounds the active token buffer to the trailing MAX_TOKEN_CHARS (never drops events, only the displayed tail)', () => {
    const big = 'x'.repeat(MAX_TOKEN_CHARS + 500);
    const s = reduceAll([
      {
        type: 'node:started',
        runId: RUN,
        timestamp: TS,
        sequenceNumber: 1,
        nodeId: 'a',
        nodeType: 'agent',
      },
      {
        type: 'agent:token',
        runId: RUN,
        timestamp: TS,
        sequenceNumber: 2,
        nodeId: 'a',
        token: big,
        model: 'm',
      },
    ]);
    expect(s.activeTokens).toHaveLength(MAX_TOKEN_CHARS);
  });

  it('accumulates cost from cost:updated and snapshots the run total at completion', () => {
    const s = reduceAll([
      {
        type: 'cost:updated',
        runId: RUN,
        timestamp: TS,
        sequenceNumber: 1,
        nodeId: 'a',
        model: 'm',
        inputTokens: 10,
        outputTokens: 5,
        costMicrocents: 1_000_000,
        cumulativeCostMicrocents: 1_000_000,
      },
      {
        type: 'cost:updated',
        runId: RUN,
        timestamp: TS,
        sequenceNumber: 2,
        nodeId: 'b',
        model: 'm',
        inputTokens: 10,
        outputTokens: 5,
        costMicrocents: 2_000_000,
        cumulativeCostMicrocents: 3_000_000,
      },
    ]);
    expect(s.cumulativeCostMicrocents).toBe(3_000_000);

    const done = reduceRunEvent(s, {
      type: 'run:completed',
      runId: RUN,
      timestamp: TS,
      sequenceNumber: 3,
      outputs: {},
      totalTokensUsed: { input: 20, output: 10 },
      totalCostMicrocents: 3_000_000,
      durationMs: 1234,
    });
    expect(done.summary).toEqual({
      outcome: 'completed',
      totalCostMicrocents: 3_000_000,
      totalTokens: { input: 20, output: 10 },
      durationMs: 1234,
      outputs: {}, // carried for the final summary's outputs block (MVP-A1)
    });
  });

  it('snapshots the run:completed total even when it differs from the last cost:updated running total', () => {
    const s = reduceAll([
      {
        type: 'cost:updated',
        runId: RUN,
        timestamp: TS,
        sequenceNumber: 1,
        nodeId: 'a',
        model: 'm',
        inputTokens: 1,
        outputTokens: 1,
        costMicrocents: 3_000_000,
        cumulativeCostMicrocents: 3_000_000,
      },
      {
        type: 'run:completed',
        runId: RUN,
        timestamp: TS,
        sequenceNumber: 2,
        outputs: {},
        totalTokensUsed: { input: 1, output: 1 },
        totalCostMicrocents: 4_000_000,
        durationMs: 5,
      },
    ]);
    expect(s.cumulativeCostMicrocents).toBe(4_000_000); // the closing total wins over the live running total
    expect(s.summary?.totalCostMicrocents).toBe(4_000_000);
  });

  it('captures compact, bounded tool lines', () => {
    const events: RunEvent[] = [
      {
        type: 'node:started',
        runId: RUN,
        timestamp: TS,
        sequenceNumber: 1,
        nodeId: 'a',
        nodeType: 'agent',
      },
    ];
    for (let i = 0; i < MAX_TOOL_LINES + 3; i += 1) {
      events.push({
        type: 'agent:tool_call',
        runId: RUN,
        timestamp: TS,
        sequenceNumber: i + 2,
        nodeId: 'a',
        model: 'm',
        toolId: `tool-${i}`,
      });
    }
    const s = reduceAll(events);
    expect(s.toolLines).toHaveLength(MAX_TOOL_LINES); // bounded to the trailing window
    expect(s.toolLines.at(-1)).toBe(`▸ tool-${MAX_TOOL_LINES + 2}`);
  });

  it.each([true, false])(
    'shows the observed private exit before any summary (plain=%s)',
    (plain) => {
      const state = withGlyphForm(plain, () =>
        reduceAll([
          {
            type: 'agent:tool_result',
            runId: RUN,
            timestamp: TS,
            sequenceNumber: 1,
            nodeId: 'build',
            toolId: 'run_command',
            success: true,
            offlineExit: 7,
            outputSummary: 'success',
          },
        ]),
      );
      expect(state.toolLines[0]).toContain('failed (exit 7)');
      expect(state.toolLines[0]).toContain('private loopback only, removed');
      if (plain) expect(state.toolLines[0]).not.toContain('·');
      expect(state.toolLines[0]).not.toContain('success');
    },
  );

  it('bounds a wide tool summary in display columns', () => {
    const s = reduceAll([
      {
        type: 'agent:tool_result',
        runId: RUN,
        timestamp: TS,
        sequenceNumber: 1,
        nodeId: 'a',
        toolId: 'read_file',
        success: true,
        outputSummary: '界'.repeat(60),
      },
    ]);
    expect(s.toolLines).toEqual(['✓ completed read_file: ' + '界'.repeat(39) + '…']);
  });

  it('renders a tool_result line with a success marker and a clipped summary', () => {
    const s = reduceAll([
      {
        type: 'agent:tool_result',
        runId: RUN,
        timestamp: TS,
        sequenceNumber: 1,
        nodeId: 'a',
        toolId: 'read_file',
        success: true,
        outputSummary: 'ok',
      },
    ]);
    expect(s.toolLines).toEqual(['✓ completed read_file: ok']);
  });

  it('detects a sequenceNumber gap and warns (no drop in-process, so a gap signals a defect)', () => {
    const s = reduceAll([
      {
        type: 'node:started',
        runId: RUN,
        timestamp: TS,
        sequenceNumber: 1,
        nodeId: 'a',
        nodeType: 'agent',
      },
      // jump 2 -> 5: a gap of 3 missing events
      {
        type: 'node:completed',
        runId: RUN,
        timestamp: TS,
        sequenceNumber: 5,
        nodeId: 'a',
        output: null,
        tokensUsed: { input: 0, output: 0 },
        durationMs: 1,
      },
    ]);
    expect(s.gapDetected).toBe(true);
    expect(s.warnings.some((w) => w.includes('#1 → #5'))).toBe(true);
  });

  it('does not flag a gap for contiguous sequence numbers', () => {
    const s = reduceAll([
      {
        type: 'node:started',
        runId: RUN,
        timestamp: TS,
        sequenceNumber: 1,
        nodeId: 'a',
        nodeType: 'agent',
      },
      {
        type: 'node:completed',
        runId: RUN,
        timestamp: TS,
        sequenceNumber: 2,
        nodeId: 'a',
        output: null,
        tokensUsed: { input: 0, output: 0 },
        durationMs: 1,
      },
    ]);
    expect(s.gapDetected).toBe(false);
    expect(s.warnings).toEqual([]);
  });

  it('records a node:retrying transition with the attempt and a warning', () => {
    const s = reduceAll([
      {
        type: 'node:started',
        runId: RUN,
        timestamp: TS,
        sequenceNumber: 1,
        nodeId: 'a',
        nodeType: 'agent',
      },
      {
        type: 'node:retrying',
        runId: RUN,
        timestamp: TS,
        sequenceNumber: 2,
        nodeId: 'a',
        attemptNumber: 1,
        error: { code: 'provider_rate_limit', message: 'slow down', retryable: true },
        delayMs: 500,
      },
    ]);
    expect(s.nodes['a']?.status).toBe('retrying');
    expect(s.nodes['a']?.attempt).toBe(1);
    expect(s.warnings.some((w) => w.includes('retrying'))).toBe(true);
  });

  it('maps each terminal/parked event to a summary outcome', () => {
    const failed = reduceRunEvent(initialRunViewState(), {
      type: 'run:failed',
      runId: RUN,
      timestamp: TS,
      sequenceNumber: 1,
      error: { code: 'provider_unavailable', message: 'down', retryable: false },
      partialOutputs: {},
    });
    expect(failed.summary).toMatchObject({
      outcome: 'failed',
      errorCode: 'provider_unavailable',
      errorMessage: 'down',
    });

    const cancelled = reduceRunEvent(initialRunViewState(), {
      type: 'run:cancelled',
      runId: RUN,
      timestamp: TS,
      sequenceNumber: 1,
    });
    expect(cancelled.summary).toEqual({ outcome: 'cancelled' });

    const paused = reduceRunEvent(initialRunViewState(), {
      type: 'run:paused',
      runId: RUN,
      timestamp: TS,
      sequenceNumber: 1,
      pendingGateCount: 1,
      gateIds: ['g1'],
    });
    expect(paused.summary).toEqual({ outcome: 'paused', pausedGateIds: ['g1'] });
  });

  it('folds run:cancelled.cumulativeCostMicrocents into the summary + running total (2.S durable fail-cost)', () => {
    const s = reduceRunEvent(initialRunViewState(), {
      type: 'run:cancelled',
      runId: RUN,
      timestamp: TS,
      sequenceNumber: 1,
      cumulativeCostMicrocents: 4242,
    });
    // The durable terminal cost (a paid media job billed before the cancel) becomes the summary total + the
    // final running total — so the cancelled-run summary shows the billed figure, not a stale live value.
    expect(s.summary).toEqual({ outcome: 'cancelled', totalCostMicrocents: 4242 });
    expect(s.cumulativeCostMicrocents).toBe(4242);
  });

  it('folds run:failed.cumulativeCostMicrocents into the summary + running total (#W15-6)', () => {
    // The one terminal arm that ignored its own snapshot. The root-cause node's `node:failed` carries the
    // cumulative as of THAT node; a sibling's abandoned paid media job is folded only just BEFORE this
    // terminal (ADR-0045 §5), so the summary was showing the pre-cleanup figure.
    const s = reduceRunEvent(initialRunViewState(), {
      type: 'run:failed',
      runId: RUN,
      timestamp: TS,
      sequenceNumber: 1,
      error: { code: 'tool_failed', message: 'boom', retryable: false },
      partialOutputs: {},
      cumulativeCostMicrocents: 5150,
    });
    expect(s.summary).toEqual({
      outcome: 'failed',
      errorCode: 'tool_failed',
      errorMessage: 'boom',
      totalCostMicrocents: 5150,
    });
    expect(s.cumulativeCostMicrocents).toBe(5150);
  });

  it('folds node:failed.cumulativeCostMicrocents into the running total (2.S durable fail-cost)', () => {
    const s = reduceRunEvent(initialRunViewState(), {
      type: 'node:failed',
      runId: RUN,
      timestamp: TS,
      sequenceNumber: 1,
      nodeId: 'a',
      error: { code: 'tool_failed', message: 'boom', retryable: false },
      cumulativeCostMicrocents: 777,
    });
    // The node fails AND its durable cost snapshot folds into the running total (like node:completed), so a
    // billed-but-failed media job's cost survives a durable reconstruction (cost:updated is streamed-only).
    expect(s.nodes['a']?.status).toBe('failed');
    expect(s.cumulativeCostMicrocents).toBe(777);
  });

  it('does not mutate the input state (pure reducer)', () => {
    const s0 = initialRunViewState();
    const s1 = reduceRunEvent(s0, {
      type: 'node:started',
      runId: RUN,
      timestamp: TS,
      sequenceNumber: 1,
      nodeId: 'a',
      nodeType: 'agent',
    });
    expect(s0.nodeOrder).toEqual([]); // original untouched
    expect(s1.nodeOrder).toEqual(['a']);
    expect(s1).not.toBe(s0);
  });
});

describe('reduceRunEvent — previously-uncovered events + edge cases', () => {
  it('node:skipped sets the node status to skipped', () => {
    const s = reduceAll([
      {
        type: 'node:skipped',
        runId: RUN,
        timestamp: TS,
        sequenceNumber: 1,
        nodeId: 'a',
        reason: 'branch_not_taken',
      },
    ]);
    expect(s.nodes['a']?.status).toBe('skipped');
  });

  it('run:timeout sets a failed summary AND a warning (the engine refines it with a terminal run:failed)', () => {
    const s = reduceAll([
      {
        type: 'run:timeout',
        runId: RUN,
        timestamp: TS,
        sequenceNumber: 1,
        elapsedMs: 30_000,
        timeoutMs: 25_000,
      },
    ]);
    expect(s.summary).toMatchObject({ outcome: 'failed' });
    expect(s.summary?.errorMessage).toContain('timed out');
    expect(s.warnings.some((w) => w.includes('timed out'))).toBe(true);
  });

  it('budget:warning and budget:paused each push a user-facing warning', () => {
    const warned = reduceAll([
      {
        type: 'budget:warning',
        runId: RUN,
        timestamp: TS,
        sequenceNumber: 1,
        spentMicrocents: 9,
        limitMicrocents: 10,
        thresholdPct: 90,
      },
    ]);
    expect(warned.warnings.some((w) => w.includes('90%'))).toBe(true);

    const paused = reduceAll([
      {
        type: 'budget:paused',
        runId: RUN,
        timestamp: TS,
        sequenceNumber: 1,
        nodeId: 'a',
        spentMicrocents: 11,
        limitMicrocents: 10,
        gateId: 'budget-1',
      },
    ]);
    expect(
      paused.warnings.some(
        (w) => w.includes('budget gate budget-1') && w.includes('legacy gate: no budget allowance'),
      ),
    ).toBe(true);
  });

  it('human_gate:paused and human_gate:resumed each push a warning', () => {
    const paused = reduceAll([
      {
        type: 'human_gate:paused',
        runId: RUN,
        timestamp: TS,
        sequenceNumber: 1,
        nodeId: 'a',
        gateId: 'g1',
        gateType: 'approval',
        message: 'approve?',
      },
    ]);
    expect(paused.warnings.some((w) => w.includes('"g1"') && w.includes('awaiting decision'))).toBe(
      true,
    );

    const resumed = reduceAll([
      {
        type: 'human_gate:resumed',
        runId: RUN,
        timestamp: TS,
        sequenceNumber: 1,
        nodeId: 'a',
        decision: 'approved',
        decidedBy: 'user-1',
      },
    ]);
    expect(resumed.warnings.some((w) => w.includes('gate resumed: approved'))).toBe(true);
  });

  it('media_job:submitted appends a tool line with the modality', () => {
    const s = reduceAll([
      {
        type: 'media_job:submitted',
        runId: RUN,
        timestamp: TS,
        sequenceNumber: 1,
        nodeId: 'a',
        jobId: 'job-1',
        provider: 'openai',
        model: 'sora',
        modality: 'video',
        startedAt: TS,
        deadlineAt: '2026-06-23T12:30:00.000Z',
      },
    ]);
    expect(s.toolLines.some((l) => l.includes('media job (video)'))).toBe(true);
  });

  it('agent:file_patch_proposed appends a tool line with singular/plural file count', () => {
    const one = reduceAll([
      {
        type: 'agent:file_patch_proposed',
        runId: RUN,
        timestamp: TS,
        sequenceNumber: 1,
        nodeId: 'a',
        patches: [{ uri: 'a.ts', unifiedDiff: '@@' }],
      },
    ]);
    expect(one.toolLines.at(-1)).toBe('✎ patch proposed (1 file)');

    const two = reduceAll([
      {
        type: 'agent:file_patch_proposed',
        runId: RUN,
        timestamp: TS,
        sequenceNumber: 1,
        nodeId: 'a',
        patches: [
          { uri: 'a.ts', unifiedDiff: '@@' },
          { uri: 'b.ts', unifiedDiff: '@@' },
        ],
      },
    ]);
    expect(two.toolLines.at(-1)).toBe('✎ patch proposed (2 files)');
  });

  it('switches the active region when a token arrives for a different node (parallel branch)', () => {
    const s = reduceAll([
      {
        type: 'node:started',
        runId: RUN,
        timestamp: TS,
        sequenceNumber: 1,
        nodeId: 'a',
        nodeType: 'agent',
      },
      {
        type: 'agent:token',
        runId: RUN,
        timestamp: TS,
        sequenceNumber: 2,
        nodeId: 'a',
        token: 'x',
        model: 'm1',
      },
      // a token for node 'b' (now active) WITHOUT an intervening node:started — exercises the `switching` reset
      {
        type: 'agent:token',
        runId: RUN,
        timestamp: TS,
        sequenceNumber: 3,
        nodeId: 'b',
        token: 'y',
        model: 'm2',
      },
    ]);
    expect(s.activeNodeId).toBe('b');
    expect(s.activeModel).toBe('m2');
    expect(s.activeTokens).toBe('y'); // buffer reset on switch, not 'xy'
    expect(s.nodes['b']?.status).toBe('running'); // a token before node:started still surfaces the node
  });

  it('omits the summary suffix for an empty tool_result outputSummary (no dangling "✓ id: ")', () => {
    const s = reduceAll([
      {
        type: 'agent:tool_result',
        runId: RUN,
        timestamp: TS,
        sequenceNumber: 1,
        nodeId: 'a',
        toolId: 'noop',
        success: true,
        outputSummary: '',
      },
    ]);
    expect(s.toolLines).toEqual(['✓ completed noop']);
  });

  it('carries cumulativeCostMicrocents from a node:completed snapshot', () => {
    const s = reduceAll([
      {
        type: 'node:started',
        runId: RUN,
        timestamp: TS,
        sequenceNumber: 1,
        nodeId: 'a',
        nodeType: 'agent',
      },
      {
        type: 'node:completed',
        runId: RUN,
        timestamp: TS,
        sequenceNumber: 2,
        nodeId: 'a',
        output: null,
        tokensUsed: { input: 1, output: 1 },
        durationMs: 5,
        cumulativeCostMicrocents: 7_500_000,
      },
    ]);
    expect(s.cumulativeCostMicrocents).toBe(7_500_000);
  });

  it('bounds the warnings window to the trailing MAX_WARNINGS', () => {
    const events: RunEvent[] = [];
    for (let i = 0; i < MAX_WARNINGS + 4; i += 1) {
      events.push({
        type: 'budget:warning',
        runId: RUN,
        timestamp: TS,
        sequenceNumber: i + 1,
        spentMicrocents: i,
        limitMicrocents: 100,
        thresholdPct: i,
      });
    }
    const s = reduceAll(events);
    expect(s.warnings).toHaveLength(MAX_WARNINGS);
  });

  it('a terminal run:failed refines the transient run:timeout summary (engine ordering)', () => {
    const s = reduceAll([
      {
        type: 'run:timeout',
        runId: RUN,
        timestamp: TS,
        sequenceNumber: 1,
        elapsedMs: 30_000,
        timeoutMs: 25_000,
      },
      {
        type: 'run:failed',
        runId: RUN,
        timestamp: TS,
        sequenceNumber: 2,
        error: {
          code: 'run_timeout',
          message: 'the run exceeded its time budget',
          retryable: false,
        },
        partialOutputs: {},
      },
    ]);
    expect(s.summary?.outcome).toBe('failed');
    expect(s.summary?.errorCode).toBe('run_timeout'); // the terminal event's closed code wins
    expect(s.summary?.errorMessage).not.toContain('timed out'); // the timeout fallback message is replaced
  });

  it('warns on a backward / duplicate seq, keeps the high-water mark, and does NOT apply the stale event', () => {
    const s = reduceAll([
      {
        type: 'node:started',
        runId: RUN,
        timestamp: TS,
        sequenceNumber: 5,
        nodeId: 'a',
        nodeType: 'agent',
      },
      // seq goes backwards 5 -> 3: out of order on a monotonic stream — the stale node:completed is ignored
      {
        type: 'node:completed',
        runId: RUN,
        timestamp: TS,
        sequenceNumber: 3,
        nodeId: 'a',
        output: null,
        tokensUsed: { input: 0, output: 0 },
        durationMs: 1,
      },
    ]);
    expect(s.gapDetected).toBe(true);
    expect(s.warnings.some((w) => w.includes('out of order'))).toBe(true);
    expect(s.lastSequenceNumber).toBe(5); // high-water mark retained, not lowered to 3
    expect(s.nodes['a']?.status).toBe('running'); // the stale node:completed was NOT applied
  });

  it('ignores a duplicate agent:token (no double append)', () => {
    const s = reduceAll([
      {
        type: 'node:started',
        runId: RUN,
        timestamp: TS,
        sequenceNumber: 1,
        nodeId: 'a',
        nodeType: 'agent',
      },
      {
        type: 'agent:token',
        runId: RUN,
        timestamp: TS,
        sequenceNumber: 2,
        nodeId: 'a',
        token: 'hi',
        model: 'm',
      },
      // a replay of seq 2 — must not append 'hi' a second time
      {
        type: 'agent:token',
        runId: RUN,
        timestamp: TS,
        sequenceNumber: 2,
        nodeId: 'a',
        token: 'hi',
        model: 'm',
      },
    ]);
    expect(s.activeTokens).toBe('hi'); // not 'hihi'
    expect(s.warnings.some((w) => w.includes('out of order'))).toBe(true);
  });
});

describe('reduceRunEvent — produced media (2.S, the node:completed handle surfacing)', () => {
  const HANDLE_A = `media://sha256-${'a'.repeat(64)}`;
  const HANDLE_B = `media://sha256-${'b'.repeat(64)}`;
  /** A durable (handle-only) media part — the shape a media-producing node's output carries post-de-inline. */
  const mediaPart = (ref: string, mimeType = 'image/png'): Record<string, unknown> => ({
    type: 'media',
    mimeType,
    source: { kind: 'handle', ref },
    byteLength: 256,
  });
  const completed = (nodeId: string, output: unknown, seq: number): RunEvent => ({
    type: 'node:completed',
    runId: RUN,
    timestamp: TS,
    sequenceNumber: seq,
    nodeId,
    output,
    tokensUsed: { input: 0, output: 0 },
    durationMs: 5,
  });

  it('surfaces a produced handle (handle + mime + node) — never inline bytes, without disturbing node fields', () => {
    const s = reduceAll([completed('a', { content: [mediaPart(HANDLE_A)] }, 1)]);
    expect(s.producedMedia).toEqual([{ nodeId: 'a', handle: HANDLE_A, mimeType: 'image/png' }]);
    // The media branch must not clobber the node's own lifecycle patch (status / durationMs).
    expect(s.nodes['a']?.status).toBe('completed');
    expect(s.nodes['a']?.durationMs).toBe(5);
  });

  it('stays empty for a text-only / null node output', () => {
    expect(reduceAll([completed('a', { text: 'hi' }, 1)]).producedMedia).toEqual([]);
    expect(reduceAll([completed('a', null, 1)]).producedMedia).toEqual([]);
  });

  it('stays empty for a media-shaped part that collectDurableMediaHandles skips (missing byteLength / unknown mime)', () => {
    // A handle part with no Y3 `byteLength`, or a mime that maps to no modality, is NOT a recordable durable
    // part (content.ts durableMediaMetaOf returns undefined) — the reducer must yield no deliverable, never a
    // malformed entry. Guards the reducer's reliance on the upstream skip arms.
    const noByteLength = {
      type: 'media',
      mimeType: 'image/png',
      source: { kind: 'handle', ref: HANDLE_A },
    };
    const unknownMime = {
      type: 'media',
      mimeType: 'application/zip',
      source: { kind: 'handle', ref: HANDLE_A },
      byteLength: 8,
    };
    expect(reduceAll([completed('a', { content: [noByteLength] }, 1)]).producedMedia).toEqual([]);
    expect(reduceAll([completed('a', { content: [unknownMime] }, 1)]).producedMedia).toEqual([]);
  });

  it('surfaces every distinct handle in one node output, all attributed to that node', () => {
    const s = reduceAll([
      completed('a', { content: [mediaPart(HANDLE_A), mediaPart(HANDLE_B, 'audio/mpeg')] }, 1),
    ]);
    // Both handles, attributed to node 'a' — assert order-independently (the collector's walk order is a
    // stack-walk artifact, not a contract).
    expect(s.producedMedia).toHaveLength(2);
    expect(s.producedMedia.every((m) => m.nodeId === 'a')).toBe(true);
    expect(new Set(s.producedMedia.map((m) => m.handle))).toEqual(new Set([HANDLE_A, HANDLE_B]));
    expect(s.producedMedia.find((m) => m.handle === HANDLE_B)?.mimeType).toBe('audio/mpeg');
  });

  it('accumulates across nodes, attributing each distinct handle to its emitting node', () => {
    const s = reduceAll([
      completed('a', { content: [mediaPart(HANDLE_A)] }, 1),
      completed('b', { content: [mediaPart(HANDLE_B, 'audio/mpeg')] }, 2),
    ]);
    expect(s.producedMedia.map((m) => [m.nodeId, m.mimeType])).toEqual([
      ['a', 'image/png'],
      ['b', 'audio/mpeg'],
    ]);
  });

  it('dedups the same handle across nodes (one deliverable; first-seen attribution wins)', () => {
    // An output node's save_to re-emits the SAME content-addressed handle its upstream producer already
    // surfaced — it is ONE artifact, listed once, attributed to the node that first produced it.
    const afterProducer = reduceAll([completed('producer', { content: [mediaPart(HANDLE_A)] }, 1)]);
    const afterSaver = reduceRunEvent(
      afterProducer,
      completed('saver', { content: [mediaPart(HANDLE_A)] }, 2),
    );
    expect(afterSaver.producedMedia).toEqual([
      { nodeId: 'producer', handle: HANDLE_A, mimeType: 'image/png' },
    ]);
    // The pure-duplicate event re-uses the SAME producedMedia array reference (the early-return on no fresh
    // handles) — no needless state churn; a regression that re-allocated an equal array would trip this.
    expect(afterSaver.producedMedia).toBe(afterProducer.producedMedia);
  });

  it('bounds the deliverables list to the trailing MAX_PRODUCED_MEDIA', () => {
    const handle = (i: number): string => `media://sha256-${String(i).padStart(64, '0')}`;
    const events = Array.from({ length: MAX_PRODUCED_MEDIA + 5 }, (_, i) =>
      completed('a', { content: [mediaPart(handle(i))] }, i + 1),
    );
    const s = reduceAll(events);
    expect(s.producedMedia).toHaveLength(MAX_PRODUCED_MEDIA);
    // The trailing entries are kept: the last-emitted handle is present, the earliest dropped.
    expect(s.producedMedia[s.producedMedia.length - 1]?.handle).toBe(
      handle(MAX_PRODUCED_MEDIA + 4),
    );
    expect(s.producedMedia.some((m) => m.handle === handle(0))).toBe(false);
  });
});

describe('budget notice removal uses the resumed gate identity', () => {
  it.each([
    ['current gate', RUN, 'agent', 'current', true],
    ['old gate', RUN, 'agent', 'old', false],
    ['other run', 'other-run', 'agent', 'current', false],
    ['other node', RUN, 'other-node', 'current', false],
    ['legacy companion', RUN, 'agent', undefined, true],
  ] as const)('%s removes only its matching notice', (_label, runId, nodeId, gateId, removes) => {
    const pause: Extract<RunEvent, { type: 'budget:paused' }> = {
      type: 'budget:paused',
      runId: RUN,
      timestamp: TS,
      sequenceNumber: 1,
      nodeId: 'agent',
      gateId: 'current',
      spentMicrocents: 0,
      limitMicrocents: 1,
    };
    const before = reduceRunEvent(initialRunViewState(), pause);
    const after = reduceRunEvent(before, {
      type: 'human_gate:resumed',
      runId,
      timestamp: TS,
      sequenceNumber: 2,
      nodeId,
      ...(gateId === undefined ? {} : { gateId }),
      decision: 'approved',
      decidedBy: 'offline',
    });
    expect(after.pendingBudgetNotices).toEqual(removes ? [] : before.pendingBudgetNotices);
    const repeated = reduceRunEvent(after, { ...pause, sequenceNumber: 3 });
    expect(
      repeated.warnings.filter((line) => line.startsWith('budget gate current ')),
    ).toHaveLength(removes ? 2 : 1);
  });
});

for (const kind of ['cost:updated', 'node:completed', 'node:failed'] as const) {
  it(`${kind} retains the highest nonterminal absolute snapshot across parallel boundaries`, () => {
    let state = { ...initialRunViewState(), cumulativeCostMicrocents: 100 };
    for (const [sequenceNumber, amount] of [10, 100, 150, 50].entries()) {
      const base = { runId: RUN, timestamp: TS, sequenceNumber, cumulativeCostMicrocents: amount };
      const event: RunEvent =
        kind === 'cost:updated'
          ? {
              ...base,
              type: kind,
              nodeId: 'a',
              model: 'm',
              inputTokens: 1,
              outputTokens: 1,
              costMicrocents: 1,
            }
          : kind === 'node:completed'
            ? {
                ...base,
                type: kind,
                nodeId: 'a',
                output: null,
                tokensUsed: { input: 1, output: 1 },
                durationMs: 1,
              }
            : {
                ...base,
                type: kind,
                nodeId: 'a',
                error: { code: 'internal', message: 'failed', retryable: false },
              };
      state = reduceRunEvent(state, event);
      expect(state.cumulativeCostMicrocents).toBe(sequenceNumber < 2 ? 100 : 150);
    }
    const duplicate: RunEvent = {
      type: 'cost:updated',
      runId: RUN,
      timestamp: TS,
      sequenceNumber: 1,
      nodeId: 'a',
      model: 'm',
      inputTokens: 0,
      outputTokens: 0,
      costMicrocents: 0,
      cumulativeCostMicrocents: 1,
    };
    expect(reduceRunEvent(state, duplicate).cumulativeCostMicrocents).toBe(150);
  });
}

describe('pending human gates are the ones this stream announced (MVP-A2)', () => {
  const humanPause = (
    nodeId: string,
    gateId: string,
    sequenceNumber: number,
  ): Extract<RunEvent, { type: 'human_gate:paused' }> => ({
    type: 'human_gate:paused',
    runId: RUN,
    timestamp: TS,
    sequenceNumber,
    nodeId,
    gateId,
    gateType: 'approval',
    message: 'approve?',
  });

  it('records an announced human gate, one per run and node', () => {
    const state = reduceAll([
      humanPause('a', 'g1', 1),
      humanPause('b', 'g2', 2),
      humanPause('a', 'g3', 3),
    ]);
    expect(state.pendingHumanGates).toEqual([
      { runId: RUN, nodeId: 'b', gateId: 'g2', gateType: 'approval' },
      { runId: RUN, nodeId: 'a', gateId: 'g3', gateType: 'approval' },
    ]);
  });

  it("does not record a budget gate's human companion", () => {
    const state = reduceAll([
      {
        type: 'budget:paused',
        runId: RUN,
        timestamp: TS,
        sequenceNumber: 1,
        nodeId: 'a',
        gateId: 'budget-1',
        spentMicrocents: 11,
        limitMicrocents: 10,
      },
      humanPause('a', 'budget-1', 2),
    ]);
    expect(state.pendingHumanGates).toEqual([]);
    expect(state.pendingBudgetNotices).toEqual([
      { runId: RUN, nodeId: 'a', gateId: 'budget-1', allowance: { kind: 'legacy' } },
    ]);
  });

  it.each([
    ['current gate', RUN, 'a', 'g1', true],
    ['old gate', RUN, 'a', 'old', false],
    ['other run', 'other-run', 'a', 'g1', false],
    ['other node', RUN, 'other-node', 'g1', false],
    ['legacy resume', RUN, 'a', undefined, true],
  ] as const)('%s removes only its matching gate', (_label, runId, nodeId, gateId, removes) => {
    const before = reduceRunEvent(initialRunViewState(), humanPause('a', 'g1', 1));
    const after = reduceRunEvent(before, {
      type: 'human_gate:resumed',
      runId,
      timestamp: TS,
      sequenceNumber: 2,
      nodeId,
      ...(gateId === undefined ? {} : { gateId }),
      decision: 'approved',
      decidedBy: 'cli',
    });
    expect(after.pendingHumanGates).toEqual(removes ? [] : before.pendingHumanGates);
  });

  it('a terminal clears them', () => {
    const state = reduceAll([
      humanPause('a', 'g1', 1),
      { type: 'run:cancelled', runId: RUN, timestamp: TS, sequenceNumber: 2 },
    ]);
    expect(state.pendingHumanGates).toEqual([]);
  });
});
