import { RunEventSchema, type RunEvent } from '@relavium/shared';
import { describe, expect, it } from 'vitest';

import { renderFinalSummary } from './final-summary.js';
import { initialRunViewState, reduceRunEvent, type RunViewState } from './run-view-model.js';

const TS = '2026-06-23T12:00:00.000Z';
const RUN = 'run-1';

function reduceAll(events: readonly RunEvent[]): RunViewState {
  return events.reduce(reduceRunEvent, initialRunViewState());
}

describe('renderFinalSummary', () => {
  it('distinguishes three completed readers with identical downstream results', () => {
    const events: RunEvent[] = [];
    for (const delivery of ['missing', 'truncated', 'visible'] as const) {
      events.push({
        type: 'node:started',
        runId: RUN,
        nodeId: delivery,
        nodeType: 'agent',
        timestamp: TS,
        sequenceNumber: events.length + 1,
      });
      events.push({
        type: 'node:completed',
        runId: RUN,
        nodeId: delivery,
        output: 'private text',
        durationMs: 1,
        tokensUsed: { input: 1, output: 1 },
        timestamp: TS,
        sequenceNumber: events.length + 1,
        evidence: {
          stage: 'generation',
          send: 'received',
          delivery,
          stopReason: delivery === 'truncated' ? 'length' : 'stop',
          ...(delivery === 'visible'
            ? { requestEvidence: { effort: 'medium', outputTokens: 512 } }
            : {}),
        },
      });
    }
    events.push({
      type: 'run:completed',
      runId: RUN,
      timestamp: TS,
      sequenceNumber: events.length + 1,
      outputs: {},
      totalTokensUsed: { input: 3, output: 3 },
      totalCostMicrocents: 0,
      durationMs: 3,
    });
    const shown = renderFinalSummary(reduceAll(events));
    expect(shown).toContain('output missing / finish stop');
    expect(shown).toContain('output truncated / finish length');
    expect(shown).toContain('output visible / finish stop');
    expect(shown).toContain('Adapter effort medium / output limit 512');
    expect(shown).toContain('Adapter settings unknown');
    expect(shown).not.toContain('private text');
  });

  it('does not offer a resumption or takeover for a missing terminal', () => {
    expect(renderFinalSummary(initialRunViewState(), 'missing-terminal')).toBe(
      'Run ended without a confirmed result. Check the run log and any external changes before retrying.\n',
    );
  });
  it.each([1, 2])('retires %i unfinished gate rows without inventing their decisions', (count) => {
    const gates = Array.from({ length: count }, (_, i) => 'gate-' + String(i));
    const events: RunEvent[] = [];
    for (const gate of gates) {
      events.push({
        type: 'node:started',
        timestamp: TS,
        sequenceNumber: events.length,
        runId: RUN,
        nodeId: gate,
        nodeType: 'human_in_the_loop',
      });
      events.push({
        type: 'human_gate:paused',
        timestamp: TS,
        sequenceNumber: events.length,
        runId: RUN,
        nodeId: gate,
        gateId: gate,
        gateType: count === 1 ? 'input' : 'approval',
        message: '',
      });
    }
    events.push({
      type: 'run:paused',
      timestamp: TS,
      sequenceNumber: events.length,
      runId: RUN,
      gateIds: gates,
      pendingGateCount: count,
    });
    const paused = renderFinalSummary(reduceAll(events));
    const tree = renderFinalSummary({
      ...reduceAll(events),
      runId: RUN,
      childrenSummary: ['child waiting'],
    });
    expect(tree).toContain('run id ' + RUN);
    expect(tree).toContain('relavium status');
    expect(tree).toContain('Open the same workflow');
    expect(tree).not.toContain('relavium gate');
    expect(paused).not.toContain('running');
    expect(paused.match(/paused +gate-\d/gu)).toHaveLength(count);
    events.push({
      type: 'run:cancelled',
      timestamp: TS,
      sequenceNumber: events.length,
      runId: RUN,
    });
    const cancelled = renderFinalSummary(reduceAll(events));
    expect(cancelled).toContain('run cancelled');
    expect(cancelled).not.toMatch(/running|paused|relavium gate/u);
    expect(cancelled.match(/gate-\d - no final result recorded/gu)).toHaveLength(count);
  });
  it('retires an answered gate before a second pause and keeps the decision at completion', () => {
    const events: RunEvent[] = [
      {
        type: 'node:started',
        runId: RUN,
        timestamp: TS,
        sequenceNumber: 1,
        nodeId: 'first',
        nodeType: 'human_in_the_loop',
      },
      {
        type: 'human_gate:paused',
        runId: RUN,
        timestamp: TS,
        sequenceNumber: 2,
        nodeId: 'first',
        gateId: 'g1',
        gateType: 'approval',
        message: '',
      },
      {
        type: 'run:paused',
        runId: RUN,
        timestamp: TS,
        sequenceNumber: 3,
        pendingGateCount: 1,
        gateIds: ['g1'],
      },
      {
        type: 'human_gate:resumed',
        runId: RUN,
        timestamp: TS,
        sequenceNumber: 4,
        nodeId: 'first',
        gateId: 'g1',
        decision: 'approved',
        decidedBy: 'cli',
      },
    ];
    expect(reduceAll(events).summary).toBeUndefined();
    const next = renderFinalSummary(
      reduceAll([
        ...events,
        {
          type: 'run:paused',
          runId: RUN,
          timestamp: TS,
          sequenceNumber: 5,
          gateIds: ['g2'],
          pendingGateCount: 1,
        },
      ]),
    );
    expect(next).toMatch(/completed +first/u);
    expect(next).not.toContain('g1');
    const done = renderFinalSummary(
      reduceAll([
        ...events,
        {
          type: 'run:completed',
          runId: RUN,
          timestamp: TS,
          sequenceNumber: 5,
          totalTokensUsed: { input: 0, output: 0 },
          totalCostMicrocents: 0,
          durationMs: 9,
          outputs: {},
        },
      ]),
    );
    expect(done).toMatch(/completed +first/u);
    expect(done).not.toContain('no final result');
  });
  it('summarizes a completed run with cost, duration, tokens, and per-node status', () => {
    const state = reduceAll([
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
        tokensUsed: { input: 10, output: 5 },
        durationMs: 420,
      },
      {
        type: 'run:completed',
        runId: RUN,
        timestamp: TS,
        sequenceNumber: 3,
        outputs: {},
        totalTokensUsed: { input: 10, output: 5 },
        totalCostMicrocents: 5_000_000,
        durationMs: 1234,
      },
    ]);
    const out = renderFinalSummary(state);
    expect(out).toContain('run completed');
    expect(out).toContain('Est. $0.0500 recorded');
    expect(out).toContain('usage unverified');
    expect(out).toContain('1.2s');
    expect(out).toContain('Completed steps 10 in / 5 out');
    expect(out).toContain('✓ completed a (420ms)');
    expect(out.endsWith('\n')).toBe(true);
  });

  it('summarizes a failed run with the error code and message', () => {
    const state = reduceAll([
      {
        type: 'node:started',
        runId: RUN,
        timestamp: TS,
        sequenceNumber: 1,
        nodeId: 'a',
        nodeType: 'agent',
      },
      {
        type: 'node:failed',
        runId: RUN,
        timestamp: TS,
        sequenceNumber: 2,
        nodeId: 'a',
        error: { code: 'provider_unavailable', message: 'boom', retryable: false },
      },
      {
        type: 'run:failed',
        runId: RUN,
        timestamp: TS,
        sequenceNumber: 3,
        error: { code: 'provider_unavailable', message: 'upstream down', retryable: false },
        partialOutputs: {},
      },
    ]);
    const out = renderFinalSummary(state);
    expect(out).toContain('run failed (provider_unavailable)');
    expect(out).toContain('upstream down');
    expect(out).toContain('✗ failed    a — provider_unavailable');
  });

  it('clears the gate pause when a media branch advances, until a fresh pause', () => {
    const pause = {
      type: 'run:paused' as const,
      runId: RUN,
      timestamp: TS,
      sequenceNumber: 3,
      pendingGateCount: 1,
      gateIds: ['g1'],
    };
    const events: RunEvent[] = [
      {
        type: 'node:started',
        runId: RUN,
        timestamp: TS,
        sequenceNumber: 1,
        nodeId: 'media',
        nodeType: 'agent',
      },
      {
        type: 'human_gate:paused',
        runId: RUN,
        timestamp: TS,
        sequenceNumber: 2,
        nodeId: 'gate',
        gateId: 'g1',
        gateType: 'approval',
        message: '',
      },
      pause,
      {
        type: 'node:completed',
        runId: RUN,
        timestamp: TS,
        sequenceNumber: 4,
        nodeId: 'media',
        output: null,
        tokensUsed: { input: 0, output: 0 },
        durationMs: 900,
      },
    ];
    expect(reduceAll(events).summary).toBeUndefined();
    const next: RunEvent = {
      type: 'node:started',
      runId: RUN,
      timestamp: TS,
      sequenceNumber: 5,
      nodeId: 'downstream',
      nodeType: 'transform',
    };
    expect(reduceAll([...events, next]).summary).toBeUndefined();
    expect(renderFinalSummary(reduceAll([...events, next]))).not.toContain('--approve');
    const end: RunEvent = {
      type: 'node:completed',
      runId: RUN,
      timestamp: TS,
      sequenceNumber: 6,
      nodeId: 'downstream',
      output: null,
      tokensUsed: { input: 0, output: 0 },
      durationMs: 10,
    };
    expect(
      renderFinalSummary(reduceAll([...events, next, end, { ...pause, sequenceNumber: 7 }])),
    ).toContain('--approve');
  });
  it('summarizes a paused run with the gate ids', () => {
    const state = reduceAll([
      {
        type: 'run:paused',
        runId: RUN,
        timestamp: TS,
        sequenceNumber: 1,
        pendingGateCount: 1,
        gateIds: ['approve-1'],
      },
    ]);
    expect(renderFinalSummary(state)).toContain('run paused at gate approve-1');
  });

  it('shows the run id with the command that continues from the outcome (MVP-A2)', () => {
    const started: RunEvent = {
      type: 'run:started',
      runId: RUN,
      timestamp: TS,
      sequenceNumber: 1,
      workflowId: '00000000-0000-4000-8000-000000000001',
      inputs: {},
      executionMode: 'local',
    };
    const completed = reduceAll([
      started,
      {
        type: 'run:completed',
        runId: RUN,
        timestamp: TS,
        sequenceNumber: 2,
        outputs: {},
        durationMs: 10,
        totalTokensUsed: { input: 0, output: 0 },
        totalCostMicrocents: 0,
      },
    ]);
    expect(renderFinalSummary(completed)).toContain(
      `  run id ${RUN} — replay with \`relavium logs ${RUN}\``,
    );
    const paused = reduceAll([
      started,
      {
        type: 'human_gate:paused',
        runId: RUN,
        timestamp: TS,
        sequenceNumber: 2,
        nodeId: 'approve',
        gateId: 'approve-1',
        gateType: 'approval',
        message: 'approve?',
      },
      {
        type: 'run:paused',
        runId: RUN,
        timestamp: TS,
        sequenceNumber: 3,
        pendingGateCount: 1,
        gateIds: ['approve-1'],
      },
    ]);
    expect(renderFinalSummary(paused)).toContain(
      `  run id ${RUN} — check it with \`relavium status ${RUN}\``,
    );
    // Before any event the summary has no id to offer.
    expect(renderFinalSummary(reduceAll([]))).not.toContain('run id');
  });

  describe('a run id the shell would not take as one word is never put in a copyable command (PR #102 review)', () => {
    const HOSTILE = [
      ['a space', 'run-1 x'],
      ['a semicolon', 'run-1;touch x'],
      ['a backtick', 'run-1`touch x`'],
      ['a command substitution', 'run-1$(touch x)'],
      ['a newline', 'run-1\ntouch x'],
      ['a leading dash', '-rf'],
    ] as const;
    const stateFor = (runId: string, tail: readonly Partial<RunEvent>[]): RunViewState =>
      reduceAll([
        {
          type: 'run:started',
          runId,
          timestamp: TS,
          sequenceNumber: 1,
          workflowId: '00000000-0000-4000-8000-000000000001',
          inputs: {},
          executionMode: 'local',
        },
        ...tail.map(
          (event, index): RunEvent =>
            RunEventSchema.parse({
              runId,
              timestamp: TS,
              sequenceNumber: index + 2,
              ...event,
            }),
        ),
      ]);
    /** Every `relavium` command text between backticks in the lines the continuation wrote. */
    const commandsIn = (out: string): string[] =>
      out
        .split('\n')
        .filter((line) => line.startsWith('  run id'))
        .flatMap((line) => [...line.matchAll(/`([^`]*)`/gu)].map((match) => match[1] ?? ''));

    it.each(HOSTILE)(
      'writes no command that carries an id with %s, and still names the id in prose',
      (_name, id) => {
        const humanPaused = stateFor(id, [
          {
            type: 'human_gate:paused',
            nodeId: 'approve',
            gateId: 'approve-1',
            gateType: 'approval',
            message: 'approve?',
          },
          { type: 'run:paused', pendingGateCount: 1, gateIds: ['approve-1'] },
        ]);
        const ended = stateFor(id, [
          {
            type: 'run:completed',
            outputs: {},
            durationMs: 1,
            totalTokensUsed: { input: 0, output: 0 },
            totalCostMicrocents: 0,
          },
        ]);
        const mediaOnly = stateFor(id, [
          {
            type: 'run:paused',
            pendingGateCount: 0,
            gateIds: [],
            pendingMediaJobNodeIds: ['render'],
          },
        ]);
        const out = [ended, humanPaused, mediaOnly]
          .map((state) => renderFinalSummary(state))
          .join('');
        // The commands that were written are the bare ones: no id, so nothing a shell could split.
        expect(commandsIn(out).sort()).toEqual([
          'relavium logs',
          'relavium status',
          'relavium status',
        ]);
        // No line carries the raw tail of the hostile id after a command word, and no control character survives.
        expect(out).not.toMatch(/relavium (?:logs|status|gate) [^`]*(?:touch|-rf)/u);
        // eslint-disable-next-line no-control-regex -- the assertion is that no control survives
        expect(out.replaceAll('\n', '')).not.toMatch(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/u);
        // The id is still told, in prose, with no backtick a person could copy as a command.
        const proseLines = out.split('\n').filter((line) => line.startsWith('  run id'));
        expect(proseLines.length).toBeGreaterThan(0);
        for (const line of proseLines) expect(line).not.toMatch(/run id [^—]*`/u);
      },
    );

    it('keeps the exact commands for ids the shell takes as one word, a UUID among them', () => {
      for (const id of ['run-1', '3f2b8e9c-6a1d-4f7e-9b0a-1c2d3e4f5a6b', 'run_1.2:3']) {
        const ended = stateFor(id, [
          {
            type: 'run:completed',
            outputs: {},
            durationMs: 1,
            totalTokensUsed: { input: 0, output: 0 },
            totalCostMicrocents: 0,
          },
        ]);
        expect(renderFinalSummary(ended)).toContain(
          `  run id ${id} — replay with \`relavium logs ${id}\``,
        );
      }
    });
  });

  it('offers inspection commands, with decisions described only for verified pending gates', () => {
    const started: RunEvent = {
      type: 'run:started',
      runId: RUN,
      timestamp: TS,
      sequenceNumber: 1,
      workflowId: '00000000-0000-4000-8000-000000000001',
      inputs: {},
      executionMode: 'local',
    };
    const budgetPause: RunEvent = {
      type: 'budget:paused',
      runId: RUN,
      timestamp: TS,
      sequenceNumber: 2,
      nodeId: 'writer',
      spentMicrocents: 11,
      limitMicrocents: 10,
      gateId: 'budget-1',
    };
    const humanPause = (sequenceNumber: number, gateId: string, nodeId = 'approve'): RunEvent => ({
      type: 'human_gate:paused',
      runId: RUN,
      timestamp: TS,
      sequenceNumber,
      nodeId,
      gateId,
      gateType: 'approval',
      message: 'approve?',
    });
    const paused = (sequenceNumber: number, gateIds: string[]): RunEvent => ({
      type: 'run:paused',
      runId: RUN,
      timestamp: TS,
      sequenceNumber,
      pendingGateCount: gateIds.length,
      gateIds,
      ...(gateIds.length === 0 ? { pendingMediaJobNodeIds: ['render'] } : {}),
    });
    const logs = `  run id ${RUN} — replay with \`relavium logs ${RUN}\``;
    const status = `  run id ${RUN} — check it with \`relavium status ${RUN}\``;
    const linesOf = (events: readonly RunEvent[]): string[] =>
      renderFinalSummary(reduceAll(events))
        .split('\n')
        .filter((line) => line.startsWith('  run id'));

    const failed: RunEvent = {
      type: 'run:failed',
      runId: RUN,
      timestamp: TS,
      sequenceNumber: 2,
      error: { code: 'internal', message: 'boom', retryable: false },
      partialOutputs: {},
    };
    const cancelled: RunEvent = {
      type: 'run:cancelled',
      runId: RUN,
      timestamp: TS,
      sequenceNumber: 2,
    };
    expect(linesOf([started, failed])).toEqual([logs]);
    expect(linesOf([started, cancelled])).toEqual([logs]);
    expect(linesOf([started])).toEqual([status]);
    const mixed = [
      started,
      budgetPause,
      humanPause(3, 'approve-1'),
      paused(4, ['approve-1', 'budget-1']),
    ];
    const linked = [
      started,
      budgetPause,
      humanPause(3, 'budget-1', 'writer'),
      paused(4, ['budget-1']),
    ];
    for (const events of [[started, budgetPause, paused(3, ['budget-1'])], mixed, linked]) {
      const text = renderFinalSummary(reduceAll(events));
      expect(linesOf(events)).toEqual([status]);
      expect(text).toContain('legacy gate');
      expect(text).toContain('--abort');
      expect(text).not.toContain('--approve-amount');
      expect(text).not.toMatch(/`relavium (?:gate|budget)/u);
      expect(text.includes('--approve or --reject')).toBe(events === mixed);
    }
    const mediaOnly = [started, paused(2, [])];
    expect(linesOf(mediaOnly)).toEqual([status]);
    expect(renderFinalSummary(reduceAll(mediaOnly))).not.toMatch(/--approve|--abort|Human gate/u);
    // A resumed stream (`relavium gate`) carries no run:started; the id comes from its first event.
    const resumed: RunEvent = {
      type: 'human_gate:resumed',
      runId: RUN,
      timestamp: TS,
      sequenceNumber: 7,
      nodeId: 'approve',
      gateId: 'approve-1',
      decision: 'approved',
      decidedBy: 'cli',
    };
    const known = [resumed, humanPause(8, 'approve-2'), paused(9, ['approve-2'])];
    expect(linesOf(known)).toEqual([status]);
    expect(renderFinalSummary(reduceAll(known))).toContain('--approve or --reject');
    const unknown = [resumed, paused(8, ['budget-1'])];
    expect(linesOf(unknown)).toEqual([status]);
    expect(renderFinalSummary(reduceAll(unknown))).not.toMatch(/--approve|--abort/u);
    for (const events of [
      [resumed, humanPause(8, 'approve-2'), paused(9, ['approve-2', 'budget-1'])],
      [resumed, { ...budgetPause, sequenceNumber: 8 }, paused(9, ['budget-1', 'approve-2'])],
    ]) {
      expect(linesOf(events)).toEqual([status]);
      const text = renderFinalSummary(reduceAll(events));
      expect(text).toContain('Check the recorded gate type');
      expect(text).toContain('approve-2');
      expect(text).toContain('budget-1');
    }
  });

  it('is plain text — no ANSI escape codes (scrollback-safe / --no-color)', () => {
    const state = reduceAll([
      { type: 'run:cancelled', runId: RUN, timestamp: TS, sequenceNumber: 1 },
    ]);
    expect(renderFinalSummary(state).includes(String.fromCharCode(27))).toBe(false);
  });

  it('produces a meaningful summary when no terminal event was received (SIGINT / early exit)', () => {
    const out = renderFinalSummary(initialRunViewState()); // summary undefined → default headline
    expect(out).toContain('run ended');
    expect(out.endsWith('\n')).toBe(true);
  });

  it('lists produced media deliverables (handle + node attribution) under a section (2.S)', () => {
    const handle = `media://sha256-${'a'.repeat(64)}`;
    const state = reduceAll([
      {
        type: 'node:completed',
        runId: RUN,
        timestamp: TS,
        sequenceNumber: 1,
        nodeId: 'painter',
        output: {
          content: [
            {
              type: 'media',
              mimeType: 'image/png',
              source: { kind: 'handle', ref: handle },
              byteLength: 9,
            },
          ],
        },
        tokensUsed: { input: 0, output: 0 },
        durationMs: 5,
      },
      {
        type: 'run:completed',
        runId: RUN,
        timestamp: TS,
        sequenceNumber: 2,
        outputs: {},
        totalTokensUsed: { input: 0, output: 0 },
        totalCostMicrocents: 0,
        durationMs: 9,
      },
    ]);
    const out = renderFinalSummary(state);
    expect(out).toContain('produced media:');
    expect(out).toContain(`◆ image/png ${handle} (painter)`); // handle + node attribution, never bytes
  });

  it('omits the produced-media section when a run emitted none', () => {
    const state = reduceAll([
      { type: 'run:cancelled', runId: RUN, timestamp: TS, sequenceNumber: 1 },
    ]);
    expect(renderFinalSummary(state)).not.toContain('produced media');
  });

  it('projects every untrusted terminal value safely while retaining readable final-summary content (#57)', () => {
    const attack = '\x1b[2J\x1b]52;c;Zm9v\x07\x1bPtmux;\x1b\\\x9b2J\r\b\u202E';
    const nodeId = `node visible${attack}\nforged node row`;
    const state: RunViewState = {
      ...initialRunViewState(),
      nodeOrder: [nodeId],
      nodes: {
        [nodeId]: {
          nodeId,
          status: 'failed',
          errorCode: `node error visible${attack}\nforged node suffix`,
        },
      },
      producedMedia: [
        {
          nodeId: `media node visible${attack}\nforged media node`,
          mimeType: `image/png visible${attack}\nforged mime`,
          handle: `media://visible${attack}\nforged handle`,
        },
      ],
      summary: {
        outcome: 'failed',
        errorCode: `run error visible${attack}\nforged run suffix`,
        errorMessage: `failure visible${attack}\nsecond failure line`,
      },
    };
    const paused: RunViewState = {
      ...state,
      summary: {
        outcome: 'paused',
        pausedGateIds: [`gate visible${attack}\nforged gate`],
      },
    };

    const output = `${renderFinalSummary(state)}${renderFinalSummary(paused)}`;
    for (const forbidden of ['\x1b', '\x9b', '\r', '\b', '\u202E']) {
      expect(output).not.toContain(forbidden);
    }
    expect(output).toContain('run error visible');
    expect(output).toContain('failure visible');
    expect(output).toContain('second failure line'); // summary errors stay readable after a newline collapses
    expect(output).toContain('node visible');
    expect(output).toContain('node error visible');
    expect(output).toContain('image/png visible');
    expect(output).toContain('media://visible');
    expect(output).toContain('media node visible');
    expect(output).toContain('gate visible');
  });

  it('keeps an untrusted failure message on its one summary row (it cannot forge a node status)', () => {
    const state: RunViewState = {
      ...initialRunViewState(),
      summary: {
        outcome: 'failed',
        errorMessage: 'provider failed\n  ✓ deploy completed',
      },
    };

    const lines = renderFinalSummary(state).trimEnd().split('\n');
    expect(lines).toHaveLength(2); // headline + one labeled error row; no forged third status row
    expect(lines[1]).toContain('provider failed');
    expect(lines[1]).toContain('✓ deploy completed');
    expect(lines).not.toContain('  ✓ deploy completed');
  });

  it('masks a secret shape in the failure message before it reaches the terminal', () => {
    // A PR #96 review: the summary row collapsed separators but did not mask, unlike every other
    // untrusted diagnostic sink.
    const key = `sk-${'Qz7'.repeat(8)}`;
    const state: RunViewState = {
      ...initialRunViewState(),
      summary: {
        outcome: 'failed',
        errorMessage: `provider rejected Authorization: Bearer ${key}`,
      },
    };

    const output = renderFinalSummary(state);
    expect(output).not.toContain(key);
    expect(output).toContain('provider rejected');
    expect(output).toContain('[REDACTED]');
  });
});
