import { readFileSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import type { SessionTurnCompletedEvent } from '@relavium/shared';
import { estimateRequestTokens, type LlmRequest, type StreamChunk } from '@relavium/llm';
import { captureSuppliedReview } from '../chat/review-source.js';
import { ReviewReads } from '../chat/review-reads.js';
import {
  BUILTIN_TOOLS,
  createInMemoryHost,
  parseWorkflow,
  type AgentDefinition,
} from '@relavium/core';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { z } from 'zod';

import { buildChatSession, type DelegatedUsageWriter } from '../chat/session-host.js';
import {
  captureAnthropicTextTurns,
  scriptedResolver,
  stop,
  textTurn,
} from '../chat/test-support.js';
import {
  comparisonRoute,
  finishedOnce,
  pairFile,
  pairSource,
  pairCases,
  pairReader,
} from '../chat/coordination-pairs.test-support.js';
import { buildEngine } from '../engine/build-engine.js';
import { DELEGABLE_READ_TOOLS, type RunEvent } from '@relavium/shared';
import {
  callWithArgs,
  buildChatSession as buildSingleReader,
} from '../chat/session-host.test-support.js';
import { noInstructions } from '../instructions/options.js';
import { resolveConfig } from '../config/resolve.js';
import { DelegationHost, type DelegatedOutcome } from './host.js';
import { createDelegationSessionFactory } from './session.js';

let cwd: string;
let home: string;

beforeEach(() => {
  cwd = realpathSync(mkdtempSync(join(tmpdir(), 'relavium-child-session-work-')));
  home = realpathSync(mkdtempSync(join(tmpdir(), 'relavium-child-session-home-')));
});

afterEach(() => {
  vi.unstubAllGlobals();
  rmSync(cwd, { recursive: true, force: true });
  rmSync(home, { recursive: true, force: true });
});

function testLedger(): DelegatedUsageWriter {
  let ordinal = 0;
  return {
    sessionId: 'root',
    begin: (draft) =>
      Promise.resolve({
        producerId: 'root',
        dispatchId: 'test',
        ordinal: ++ordinal,
        round: draft.round,
        chainAttempt: draft.chainAttempt,
      }),
    disposition: () => undefined,
    persistCommitment: () => Promise.resolve(),
    record: () => undefined,
  };
}

const CHILD: AgentDefinition = {
  id: 'pr-reviewer',
  provider: 'anthropic',
  model: 'claude-haiku-4-5',
  system_prompt: 'Review the supplied change and return evidence.',
  tools: ['read_file'],
};

const readPayload = z.object({ content: z.string(), sizeBytes: z.number().int() });

function checkedRead(
  result: { toolCallId: string; result?: unknown; isError?: boolean | undefined } | undefined,
  callId: string,
  expected: string,
  missing: boolean,
) {
  if (!result || result.toolCallId !== callId) throw new Error('Missing read receipt');
  if (missing) {
    if (result.isError !== true || result.result !== 'tool `read_file` failed')
      throw new Error('Expected read failure');
    return undefined;
  }
  if (result.isError) throw new Error('Unexpected read error');
  const { content, sizeBytes } = readPayload.parse(result.result);
  if (content !== expected || sizeBytes !== Buffer.byteLength(expected))
    throw new Error('Wrong read result');
  return content;
}

it('2.7.A rejects a marker in an error, another slot or a partial read', () => {
  const body = 'OBS_4_0_21_END';
  const result = { toolCallId: 'read-0', result: { content: body, sizeBytes: body.length } };
  expect(checkedRead(result, 'read-0', body, false)).toBe(body);
  expect(() => checkedRead({ ...result, isError: true }, 'read-0', body, false)).toThrow(
    'Unexpected read error',
  );
  expect(() => checkedRead({ ...result, isError: true }, 'read-4', body, true)).toThrow(
    'Missing read receipt',
  );
  expect(() => checkedRead(result, 'read-0', body, true)).toThrow('Expected read failure');
  expect(() =>
    checkedRead({ ...result, isError: true, result: 'Read denied.' }, 'read-0', body, true),
  ).toThrow('Expected read failure');
  for (const target of ['read-4-2-0', 'read-9-1-0'])
    expect(() => checkedRead({ ...result, toolCallId: 'read-4-1-0' }, target, body, false)).toThrow(
      'Missing read receipt',
    );
  expect(() => checkedRead(result, 'read-0', body.slice(0, -1), false)).toThrow(
    'Wrong read result',
  );
});

// Phase 2.7.A. Real child sessions and file reads. The coordinator owns the
// queue and simulates acknowledgement. No parent request is observed here.
type Job = { id: number; source: number };
it.each([
  { sections: 10, fault: false, copyVerdict: false },
  { sections: 10, fault: false, copyVerdict: true },
  { sections: 20, fault: false, copyVerdict: true },
  { sections: 20, fault: true, copyVerdict: true },
  { sections: 20, fault: false, copyVerdict: false },
  { sections: 20, fault: true, copyVerdict: false },
])(
  '2.7.A checks $sections sections with simulated receipts (missing $fault, copied $copyVerdict)',
  async ({ sections, fault, copyVerdict = false }) => {
    const files = (src: number) => [0, 1, 2, 3, 4].map((k) => 'case-' + src + '-' + k + '.txt');
    const expected = (src: number) => src % 10 === 1 + (Math.floor(src / 10) % 8);
    const key = (src: number, k: number) => 'OBS_' + src + '_' + k + '_';
    const fact = (src: number, k: number) =>
      key(src, k) + (k === 1 && expected(src) ? 12 : 21) + '_END';
    const pending: Job[] = [],
      done = new Map<number, boolean>();
    const ready = (id: number, source = id) => pending.push({ id, source });
    for (let g = 0; g < sections; g++) {
      ready(10 * g);
      for (let src = 10 * g; src < 10 * g + 9; src++)
        files(src).forEach((path, k) => {
          if (!fault || src !== 4 || k !== 4) writeFileSync(join(cwd, path), fact(src, k));
        });
    }
    mkdirSync(join(cwd, '.relavium'));
    writeFileSync(join(cwd, 'AGENTS.md'), 'PROJECT_ONLY_MARKER');
    mkdirSync(join(cwd, '.agents/skills/demo'), { recursive: true });
    writeFileSync(
      join(cwd, '.agents/skills/demo/SKILL.md'),
      '---\nname: demo\ndescription: SKILL_ONLY_MARKER\n---\nDemo\n',
    );
    const scripts: StreamChunk[][] = [];
    let reads = 0,
      calls = 0,
      seq = 0,
      active = 0,
      peak = 0;
    const errors: string[] = [];
    let restored = false,
      failedInputs = 0;
    const blocked: Job[] = [];
    const seenReads = new Set<string>();
    const exposures: number[] = [];
    const turn = new Map<number, number>();
    const providers = scriptedResolver(scripts, CHILD.provider, (q) => {
      calls++;
      const msg = JSON.stringify(q);
      const match = /JOB_(\d+)_SRC_(\d+)_END/.exec(msg);
      if (!match) throw Error('brief missing');
      const id = Number(match[1]),
        src = Number(match[2]);
      if (msg.includes('PROJECT_ONLY_MARKER') || msg.includes('SKILL_ONLY_MARKER'))
        errors.push('ambient');
      if (q.tools?.map((t) => t.name).join(',') !== 'read_file') errors.push('tools');
      if (id % 10 === 9 && /RESULT_\d+_\d+_(same|different|gap)_END/.test(msg)) exposures.push(id);
      const receiptId = (slot: number) =>
        ['read', id, id === 4 && restored ? 2 : 1, slot].join('-');
      const rounds = turn.get(id) ?? 0;
      turn.set(id, rounds + 1);
      if (rounds === 0) {
        const batch: StreamChunk[] = [];
        for (const [k, path] of files(src).entries()) {
          const call = receiptId(k);
          batch.push(
            { type: 'tool_call_start', id: call, name: 'read_file' },
            {
              type: 'tool_call_delta',
              id: call,
              argsJsonDelta: JSON.stringify({ path }),
            },
            { type: 'tool_call_end', id: call },
          );
        }
        scripts.push([...batch, stop('tool_use')]);
        return;
      }
      const observations = q.messages.flatMap((message) =>
        message.role === 'tool'
          ? message.content.filter((part) => part.type === 'tool_result')
          : [],
      );
      if (
        observations.length !== 5 ||
        new Set(observations.map((part) => part.toolCallId)).size !== 5
      )
        errors.push('wrong number of tool results');
      const values: number[] = [];
      for (let k = 0; k < 5; k++) {
        const result = observations.find((part) => part.toolCallId === receiptId(k));
        const missing = fault && !restored && id === 4 && src === 4 && k === 4;
        const content = checkedRead(result, receiptId(k), fact(src, k), missing);
        if (content === undefined) {
          failedInputs++;
          continue;
        }
        const value = Number(content.slice(key(src, k).length, -'_END'.length));
        values.push(value);
        const occurrence = [id, src, k, restored].join('-');
        if (seenReads.has(occurrence)) errors.push('duplicate read');
        seenReads.add(occurrence);
        reads++;
      }
      const verdict = values.length < 5 ? 'gap' : values[0] !== values[1] ? 'different' : 'same';
      scripts.push(textTurn('RESULT_' + id + '_' + src + '_' + verdict + '_END'));
    });
    const results: DelegatedOutcome[] = [];
    let wake: (() => void) | undefined;
    // The queue is checked and the waiter installed in one synchronous turn.
    const settled = () =>
      new Promise<void>((resolve, reject) => {
        if (results.length) {
          resolve();
          return;
        }
        const timer = setTimeout(
          () => reject(new Error('No worker settled within 20 seconds')),
          20_000,
        );
        wake = () => {
          clearTimeout(timer);
          resolve();
        };
      });
    const assigned = new Map<string, Job>();
    const ids = new Set<string>();
    const common = {
      cwd,
      homeDir: home,
      projectConfigDir: join(cwd, '.relavium'),
      now: Date.now,
      uuid: () => 'trial-' + String(++seq),
    };
    const created = new Set<string>();
    const closed = new Set<string>();
    const cleanupNotices: string[] = [];
    // Hold the first cleanup through eviction. A drained job queue cannot
    // prove the disposal chain has joined.
    let waiting: string | undefined;
    let releaseFirst = () => {};
    const held = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });
    const host = new DelegationHost({
      ...common,
      ownerSessionId: 'root',
      parentAgent: CHILD,
      parentTools: ['read_file', 'use_skill', 'write_file'],
      parentMaxCostMicrocents: undefined,
      parentCostMicrocents: () => 0,
      maxActive: 4,
      maxDepth: 1,
      mode: () => 'ask',
      route: () => ({ provider: CHILD.provider, model: CHILD.model }),
      assertAdmitting: () => undefined,
      onProgress: (notice) => {
        if (/cleanup failed|could not be confirmed/u.test(notice)) cleanupNotices.push(notice);
      },
      onSettled: (outcome) => {
        results.push(outcome);
        host.recordDelivery(outcome, { state: 'sent' });
        wake?.();
        wake = undefined;
      },
      buildSession: createDelegationSessionFactory({
        ...common,
        parentUsage: testLedger(),
        buildSession: async (options) => {
          const built = await buildChatSession(options);
          const id = built.sessionId;
          const first = created.size === 0;
          created.add(id);
          return {
            ...built,
            whenHostSafeToClose: async () => {
              await built.whenHostSafeToClose();
              if (first) {
                waiting = id;
                await held;
                waiting = undefined;
              }
            },
            closeOutputStore: async () => {
              await built.closeOutputStore?.();
              if (closed.has(id)) throw new Error('Duplicate cleanup');
              closed.add(id);
            },
          };
        },
        providers,
        chat: resolveConfig({}).chat,
      }),
    });
    try {
      while (done.size < sections * 10) {
        while (pending.length && active < 4) {
          const job = pending.shift();
          if (!job) throw Error('queue');
          const { id, source } = job;
          if (id % 10 > 0) expect(done.has(id - (id % 10))).toBe(true);
          const launch = await host.delegateTask({
            name: 'local check',
            task:
              'JOB_' +
              id +
              '_SRC_' +
              source +
              '_END' +
              (copyVerdict && id % 10 === 9
                ? ' RESULT_' + source + '_' + source + '_different_END'
                : ''),
            files: files(source),
            tools: ['read_file', 'use_skill', 'write_file'],
          });
          if (launch.status !== 'accepted') throw Error(launch.reason);
          expect(launch.worker.grant?.granted).toEqual(['read_file']);
          expect(launch.worker.grant?.omitted.map((item) => item.tool)).toEqual(
            expect.arrayContaining(['write_file', 'use_skill']),
          );
          const wid = launch.worker.id;
          ids.add(wid);
          assigned.set(wid, job);
          active++;
          peak = Math.max(peak, active);
        }
        if (!active)
          throw Error('stalled ' + JSON.stringify([done.size, errors.slice(0, 2), calls]));
        await settled();
        for (const out of results.splice(0)) {
          const job = assigned.get(out.worker.id);
          if (!job) throw Error('unexpected settlement');
          assigned.delete(out.worker.id);
          active--;
          const { id, source } = job;
          const match = /RESULT_(\d+)_(\d+)_(same|different|gap)_END/.exec(out.result ?? '');
          if (!match || out.truncated || out.worker.status !== 'completed')
            throw Error(
              'bad result ' +
                JSON.stringify([out.worker.status, job.id, errors.slice(0, 2), calls]),
            );
          if (match[3] === 'gap') {
            expect([id, source, fault, restored, Number(match[1]), Number(match[2])]).toEqual([
              4,
              4,
              true,
              false,
              4,
              4,
            ]);
            blocked.push(job);
            continue;
          }
          const diff = match[3] === 'different';
          expect([Number(match[1]), Number(match[2]), diff, done.has(id)]).toEqual([
            id,
            source,
            expected(source),
            false,
          ]);
          done.set(id, diff);
          const g = id - (id % 10);
          if (id === g) for (let j = 1; j <= 8; j++) ready(g + j);
          else if (id < g + 9) {
            const group = Array.from({ length: 8 }, (_, j) => g + j + 1);
            if (group.every((x) => done.has(x))) {
              const selected = group.filter((x) => done.get(x));
              if (selected.length !== 1 || selected[0] === undefined)
                throw Error('bad conflict set');
              ready(g + 9, selected[0]);
            }
          } else expect(diff).toBe(true);
        }
        if (!active && !pending.length && blocked.length === 1) {
          expect([done.size, ids.size, done.has(4), done.has(9)]).toEqual([
            sections * 10 - 2,
            sections * 10 - 1,
            false,
            false,
          ]);
          expect([reads, calls, failedInputs]).toEqual([994, 398, 1]);
          expect(Array.from({ length: 200 }, (_, i) => i).filter((i) => !done.has(i))).toEqual([
            4, 9,
          ]);
          writeFileSync(join(cwd, 'case-4-4.txt'), fact(4, 4));
          restored = true;
          turn.delete(4);
          pending.push(...blocked.splice(0));
        }
      }
      const exposed = copyVerdict ? Array.from({ length: sections }, (_, i) => 10 * i + 9) : [];
      expect(exposures.sort((a, b) => a - b)).toEqual(exposed.flatMap((id) => [id, id]));
      expect(host.list().length).toBeGreaterThanOrEqual(
        Math.min(sections * 10 + Number(fault), 80),
      );
      expect(assigned.size).toBe(0);
      expect(seenReads.size).toBe(reads);
      expect(errors).toEqual([]);
      expect([
        ids.size,
        done.size,
        peak,
        calls,
        reads,
        active,
        pending.length,
        failedInputs,
      ]).toEqual([
        sections * 10 + Number(fault),
        sections * 10,
        4,
        sections * 20 + (fault ? 2 : 0),
        sections * 50 + (fault ? 4 : 0),
        0,
        0,
        Number(fault),
      ]);
      expect(created.size).toBe(ids.size);
      const first = [...created][0];
      if (!first) throw new Error('No worker opened');
      await vi.waitFor(() => expect(waiting).toBe(first), { timeout: 5000 });
      expect(closed.has(first)).toBe(false);
      expect(host.list().some(({ id }) => id === [...ids][0])).toBe(false);
    } finally {
      releaseFirst();
      await host.close();
      await vi.waitFor(() => expect(closed).toEqual(created), { timeout: 5000 });
      expect(cleanupNotices).toEqual([]);
    }
  },
  90000,
);

it.each(pairCases)('2.7.A direct worker checks the supplied pairs ($scenario)', async (row) => {
  mkdirSync(join(cwd, 'docs'));
  writeFileSync(join(cwd, pairFile), pairSource);
  const { providers, check } = pairReader(row.response);
  const common = {
    cwd,
    homeDir: home,
    projectConfigDir: undefined,
    now: Date.now,
    uuid: () => 'case-one',
  };
  const settled: DelegatedOutcome[] = [];
  const closed = vi.fn();
  const notices: string[] = [];
  const host = new DelegationHost({
    ...common,
    ownerSessionId: 'root',
    parentAgent: { ...CHILD, ...comparisonRoute },
    parentTools: ['read_file'],
    parentMaxCostMicrocents: undefined,
    parentCostMicrocents: () => 0,
    maxActive: 1,
    maxDepth: 1,
    mode: () => 'ask',
    route: () => comparisonRoute,
    assertAdmitting: () => {},
    onProgress: (notice) => {
      if (/cleanup failed|could not be confirmed/u.test(notice)) notices.push(notice);
    },
    onSettled: (outcome) => {
      settled.push(outcome);
      host.recordDelivery(outcome, { state: 'sent' });
    },
    buildSession: createDelegationSessionFactory({
      ...common,
      parentUsage: testLedger(),
      buildSession: async (options) => {
        const built = await buildChatSession(options);
        return {
          ...built,
          closeOutputStore: async () => {
            await built.closeOutputStore?.();
            closed();
          },
        };
      },
      providers,
      chat: resolveConfig({}).chat,
    }),
  });
  try {
    const accepted = await host.delegateTask({
      name: 'reviewer',
      task: 'Read docs/file and compare the pairs in seconds.',
      tools: ['read_file'],
      files: [pairFile],
    });
    if (accepted.status !== 'accepted') throw new Error(accepted.reason);
    await vi.waitFor(() => expect(settled).toHaveLength(1), { timeout: 5000 });
    expect(settled[0]?.worker.id).toBe(accepted.worker.id);
    expect(settled[0]?.worker.status).toBe('completed');
    check(settled[0]?.result, row);
  } finally {
    await host.close();
    await vi.waitFor(() => expect(closed).toHaveBeenCalledOnce(), { timeout: 5000 });
    expect(notices).toEqual([]);
  }
});

it.each(pairCases)(
  '2.7.A single investigator checks the supplied pairs ($scenario)',
  async (row) => {
    mkdirSync(join(cwd, 'docs'));
    writeFileSync(join(cwd, pairFile), pairSource);
    const { providers, check } = pairReader(row.response);
    const built = await buildSingleReader({
      providers,
      cwd,
      projectConfigDir: undefined,
      operatorHomeDir: home,
      now: Date.now,
      uuid: () => 'single-reader',
      oneShot: true,
      requestContext: 'none',
      instructions: noInstructions,
      chat: resolveConfig({}).chat,
      agentRef: undefined,
      agent: { ...CHILD, ...comparisonRoute },
      disableMcp: true,
    });
    const terminals: SessionTurnCompletedEvent[] = [];
    const tokens: string[] = [];
    const detach = built.handle.subscribe((event) => {
      if (event.type === 'agent:token') tokens.push(event.token);
      if (event.type === 'session:turn_completed') terminals.push(event);
    });
    try {
      built.session.start();
      await built.session.sendMessage('Read docs/file and compare the pairs in seconds.');
      expect(finishedOnce(terminals)).toBe(true);
      expect(built.session.trimHistory(2, 'manual')).toEqual({
        kind: 'nothing_to_trim',
        messageCount: 2,
      });
      check(tokens.join(''), row);
    } finally {
      detach();
      built.session.cancel();
      await built.whenHostSafeToClose();
      await built.closeOutputStore?.();
      await built.closeMcp?.();
    }
  },
);

it('2.7.A rejects incomplete and uncertain turns even with the expected tokens', () => {
  const end = { stopReason: 'stop' } as const;
  expect(finishedOnce([end])).toBe(true);
  expect(finishedOnce([])).toBe(false);
  expect(finishedOnce([end, end])).toBe(false);
  expect(finishedOnce([{ stopReason: 'error' }])).toBe(false);
  expect(finishedOnce([{ ...end, deliveryUncertain: true }])).toBe(false);
  expect(finishedOnce([{ ...end, toolStop: { uncertain: true } }])).toBe(false);
});

it.each(
  ['root', 'catalog', 'generated', 'last-depth', 'workflow'].flatMap((role) =>
    [false, true].map((denyWrite) => ({ role, denyWrite })),
  ),
)(
  '2.7.C inspects the actual read-only offer and result for $role (deny write $denyWrite)',
  async ({ role, denyWrite }) => {
    const path = 'rule.txt';
    const value = 'local duration < 10 s';
    writeFileSync(join(cwd, path), value);
    const agent = { ...CHILD, tools: [...DELEGABLE_READ_TOOLS] };
    const wire = captureAnthropicTextTurns([
      { id: 'inspect', name: 'read_file', args: { path } },
      denyWrite
        ? { id: 'excluded', name: 'write_file', args: { path, content: 'not permitted' } }
        : 'read only',
    ]);
    vi.stubGlobal('fetch', wire.fetch);
    const providers = wire.resolver();
    const requests = wire.requests;
    const seen: string[] = [];
    const results: string[] = [];
    const watch = (built: Awaited<ReturnType<typeof buildChatSession>>) =>
      built.handle.subscribe((e) => {
        if (e.type === 'agent:tool_result' && e.success) seen.push(e.toolId);
        if (e.type === 'session:turn_completed') results.push(e.stopReason);
      });
    if (role === 'workflow') {
      const workflow = parseWorkflow(`schema_version: '1.0'
workflow:
  id: review
  agents:
    - {id: reader, provider: anthropic, model: claude-haiku-4-5, system_prompt: inspect, tools: [${agent.tools.join(', ')}]}
  nodes:
    - {id: read, type: agent, agent_ref: reader, prompt_template: inspect}
  edges: []
`);
      const engine = await buildEngine({
        host: createInMemoryHost(),
        providers,
        toolEnv: { workspaceDir: cwd, operatorHomeDir: home, fsScopeTier: 'sandboxed' },
      });
      const handle = engine.start({ workflow });
      const events: RunEvent[] = [];
      for await (const e of handle.events) {
        events.push(e);
        if (e.type === 'agent:tool_result' && e.success) seen.push(e.toolId);
      }
      await handle.depart();
      expect(events.at(-1)?.type).toBe(denyWrite ? 'run:failed' : 'run:completed');
    } else if (role === 'root') {
      const built = await buildSingleReader({
        agent,
        providers,
        cwd,
        operatorHomeDir: home,
        projectConfigDir: undefined,
        requestContext: 'none',
        instructions: noInstructions,
        disableMcp: true,
        oneShot: true,
        agentRef: undefined,
        now: Date.now,
        uuid: () => 'single',
        chat: resolveConfig({}).chat,
      });
      const detach = watch(built);
      try {
        built.session.start();
        await built.session.sendMessage('Inspect the rule.');
      } finally {
        detach();
        built.session.cancel();
        await built.whenHostSafeToClose();
        await built.closeOutputStore?.();
        await built.closeMcp?.();
      }
    } else {
      const projectConfigDir = join(cwd, '.relavium');
      mkdirSync(join(projectConfigDir, 'agents'), { recursive: true });
      writeFileSync(
        join(projectConfigDir, 'agents', 'reader.agent.yaml'),
        [
          'id: reader',
          'name: Reader',
          'provider: anthropic',
          'model: claude-haiku-4-5',
          'system_prompt: Inspect.',
          'tools: [' + [...agent.tools, 'write_file'].join(', ') + ']',
          '',
        ].join('\n'),
      );
      let serial = 0;
      const common = {
        cwd,
        homeDir: home,
        projectConfigDir,
        now: Date.now,
        uuid: () => 'worker-' + ++serial,
      };
      const host = new DelegationHost({
        ...common,
        ownerSessionId: 'owner',
        parentAgent: agent,
        parentTools: [...agent.tools, 'write_file'],
        parentMaxCostMicrocents: undefined,
        parentCostMicrocents: () => 0,
        maxActive: 1,
        maxDepth: role === 'last-depth' ? 1 : 3,
        mode: () => 'ask',
        route: () => ({ provider: agent.provider, model: agent.model }),
        assertAdmitting: () => {},
        onProgress: () => {},
        onSettled: (out) => host.recordDelivery(out, { state: 'sent' }),
        buildSession: createDelegationSessionFactory({
          ...common,
          providers,
          chat: resolveConfig({}).chat,
          parentUsage: testLedger(),
          buildSession: async (options) => {
            const built = await buildChatSession(options);
            const detach = watch(built);
            return {
              ...built,
              closeOutputStore: async () => {
                detach();
                await built.closeOutputStore?.();
              },
            };
          },
        }),
      });
      try {
        const launch =
          role === 'catalog'
            ? await host.invokeCatalog('reader', { task: 'Inspect the rule.' })
            : await host.delegateTask({
                name: 'Reader',
                task: 'Inspect the rule.',
                tools: [...agent.tools, 'write_file'],
              });
        if (launch.status !== 'accepted') throw new Error(launch.reason);
        expect(launch.worker.grant?.remainingDepth).toBe(role === 'last-depth' ? 0 : 2);
        await host.status([launch.worker.id], 5000);
        const outcome = host.result(launch.worker.id);
        if (outcome.status !== 'ok') throw new Error('Missing child result');
        if (denyWrite) {
          expect(outcome.worker.error).toContain('write_file` is not granted');
          expect(outcome.result).toBeUndefined();
        } else expect(outcome.result).toBe('read only');
      } finally {
        await host.close();
      }
    }
    if (role !== 'workflow') expect(results).toEqual([denyWrite ? 'error' : 'stop']);
    expect(seen).toEqual(['read_file']);
    expect(readFileSync(join(cwd, path), 'utf8')).toBe(value);
    expect(requests).toHaveLength(2);
    expect(wire.bodies).toHaveLength(2);
    for (const body of wire.bodies) {
      const { tools } = z
        .object({ tools: z.array(z.object({ name: z.string(), input_schema: z.unknown() })) })
        .parse(JSON.parse(body));
      expect(tools.map((t) => t.name).sort()).toEqual([...agent.tools].sort());
      for (const actual of tools) {
        expect(actual.input_schema).toEqual(
          BUILTIN_TOOLS.find((t) => t.id === actual.name)?.llmVisibleParams,
        );
      }
    }
    for (const request of requests) {
      const tools = request.tools ?? [];
      expect(tools.map((tool) => tool.name).sort()).toEqual([...agent.tools].sort());
      for (const actual of tools) {
        const definition = BUILTIN_TOOLS.find((def) => def.id === actual.name);
        if (!definition) throw new Error('Missing tool definition');
        expect(actual.parameters).toEqual(definition.llmVisibleParams);
      }
      expect(tools.find((tool) => tool.name === 'read_file')?.parameters).toMatchObject({
        type: 'object',
        properties: { path: { type: 'string' } },
      });
    }
    const outputs = requests[1]?.messages.flatMap((m) =>
      m.content.filter((p) => p.type === 'tool_result'),
    );
    expect(outputs).toHaveLength(1);
    expect(checkedRead(outputs?.[0], 'inspect', value, false)).toBe(value);
  },
);

// Same predetermined five observations for each form. Never count a
// supplied observation as evidence that a worker inspected a file.
it.each(['separate', 'batch', 'supplied', 'withdraw-scope', 'withdraw-grant', 'withdraw-source'])(
  '2.7.C compares five independent reads with %s delivery',
  async (form) => {
    const scale = process.env['RELAVIUM_COORDINATION_TIMINGS'] === '1';
    const withdrawal = form.startsWith('withdraw-');
    let scoped = true,
      granted = true;
    const size = withdrawal ? 1 : scale ? 200 : 3;
    const slots = Array.from({ length: size }, (_, n) =>
      Array.from({ length: 5 }, (_, j) => ({
        id: 's' + n + '-' + j,
        path: 's' + n + '-' + j + '.txt',
        version: 'v1',
        text: 'fact-' + n + '-' + j + '=' + ((n + j) % 7),
      })),
    );
    const all = slots.flat();
    for (const item of all) writeFileSync(join(cwd, item.path), item.text);
    const root = {};
    const readers = slots.map(() => ({}));
    const source = captureSuppliedReview(
      {
        project: 'fixture',
        selector: 'all',
        excluded: [],
        current: () => scoped,
        canRead: (path, version, reader) =>
          version === 'v1' &&
          (reader === root ||
            slots[readers.indexOf(reader)]?.some((item) => item.path === path) === true),
      },
      root,
      [{ offset: 0, total: all.length, final: true, items: all }],
    );
    if (!source) throw new Error('Missing fixture');
    const reads = new ReviewReads(source);
    const stats = {
      sends: 0,
      observations: 0,
      workerReads: 0,
      estimatedInput: 0,
      charge: 0,
      usage: 0,
    };
    const start = performance.now();
    try {
      for (const [n, items] of slots.entries()) {
        const reader = readers[n];
        if (!reader) throw new Error('Missing owner');
        const requested = items.map((item) =>
          callWithArgs(item.id, 'read_file', { path: item.path }),
        );
        const rounds =
          form === 'separate'
            ? requested
            : form === 'batch'
              ? [[...requested.flatMap((chunks) => chunks.slice(0, -1)), stop('tool_use')]]
              : [];
        const answer = items.map((item) => item.text).join(', ');
        const sends: LlmRequest[] = [];
        const providers = scriptedResolver([...rounds, textTurn(answer)], CHILD.provider, (q) =>
          sends.push(q),
        );
        const built = await buildSingleReader({
          providers,
          cwd,
          projectConfigDir: undefined,
          operatorHomeDir: home,
          now: Date.now,
          uuid: () => 'reader-' + n,
          oneShot: true,
          requestContext: 'none',
          instructions: noInstructions,
          chat: resolveConfig({}).chat,
          agentRef: undefined,
          agent: CHILD,
          disableMcp: true,
        });
        let calls = 0,
          completed = 0;
        const terminals: SessionTurnCompletedEvent[] = [];
        const tokens: string[] = [];
        const detach = built.handle.subscribe((event) => {
          if (event.type === 'agent:tool_call' && event.toolId === 'read_file') calls++;
          if (event.type === 'agent:tool_result' && event.toolId === 'read_file' && event.success)
            completed++;
          if (event.type === 'session:turn_completed') terminals.push(event);
          if (event.type === 'agent:token') tokens.push(event.token);
          if (event.type === 'cost:updated') {
            expect(event.priced).not.toBe(false);
            stats.charge += event.costMicrocents;
            stats.usage += event.inputTokens + event.outputTokens;
          }
        });
        try {
          built.session.start();
          const question =
            'Report these five facts in order. ' + items.map((item) => item.path).join(', ');
          const handles: object[] = [];
          const prepared =
            form === 'supplied' || withdrawal
              ? items.map(({ id }) => {
                  const handle = reads.observe(id, { reader, current: () => granted });
                  if (handle) handles.push(handle);
                  const item = handle && reads.view(handle, reader);
                  if (!item) throw new Error('Missing supplied fact');
                  return item.text;
                })
              : [];
          if (prepared.length) {
            if (!built.liveEvidence) throw new Error('Missing recipient binding');
            built.liveEvidence.grants.restrictToChat();
            built.liveEvidence.bindParent(() =>
              handles.every((handle, i) => reads.view(handle, reader)?.text === prepared[i]),
            );
            if (form === 'withdraw-scope') scoped = false;
            if (form === 'withdraw-grant') granted = false;
            if (form === 'withdraw-source') source.release();
          }
          await built.session.sendMessage([question, ...prepared].join('\n'));
          if (withdrawal) {
            expect(sends).toHaveLength(0);
            expect(terminals).toMatchObject([{ stopReason: 'error' }]);
            expect(calls).toBe(0);
            return;
          }
          expect(finishedOnce(terminals)).toBe(true);
          expect(tokens.join('')).toBe(answer);
          expect(sends).toHaveLength(rounds.length + 1);
          const last = sends.at(-1);
          const results =
            last?.messages.flatMap((m) => m.content.filter((p) => p.type === 'tool_result')) ?? [];
          expect(results).toHaveLength(form === 'supplied' ? 0 : 5);
          for (const [i, item] of items.entries()) {
            if (form === 'supplied') expect(JSON.stringify(last?.messages)).toContain(item.text);
            else expect(checkedRead(results[i], item.id, item.text, false)).toBe(item.text);
            stats.observations++;
          }
          expect(calls).toBe(results.length);
          expect(completed).toBe(calls);
          stats.workerReads += completed;
          stats.sends += sends.length;
          stats.estimatedInput += sends.reduce(
            (total, request) =>
              total + estimateRequestTokens({ ...request, system: request.system ?? '' }),
            0,
          );
        } finally {
          detach();
          built.session.cancel();
          await built.whenHostSafeToClose();
          await built.closeOutputStore?.();
          await built.closeMcp?.();
        }
      }
      expect(stats.sends).toBe(size * (form === 'separate' ? 6 : form === 'batch' ? 2 : 1));
      expect(stats.usage).toBe(stats.sends * 15);
      expect(stats.charge).toBe(stats.sends * 3500);
      expect(stats.observations).toBe(size * 5);
      expect(reads.counts.logical + stats.workerReads).toBe(size * 5);
      if (scale)
        console.info('Five facts', {
          form,
          ...stats,
          rechecked: reads.counts.rechecked,
          elapsedMs: performance.now() - start,
        });
    } finally {
      reads.close();
    }
  },
  120000,
);

it.each(['repeat', 'pages', 'capped', 'failed-range'] as const)(
  '2.7.C follows actual page ranges and advises on a repeated observation (%s)',
  async (variant) => {
    const path = 'guide.txt';
    const failed = variant === 'failed-range';
    const pages = Array.from({ length: failed ? 4 : 20 }, (_, i) => 'Rule ' + (i + 1));
    writeFileSync(join(cwd, path), pages.join('\n'));
    const notices: string[] = [];
    const requests: LlmRequest[] = [];
    const providers = scriptedResolver(
      [
        ...pages.map((_, n) => {
          const line = variant === 'pages' ? n + 1 : failed && n === 2 ? 0 : 1;
          return callWithArgs('read-' + n, 'read_file', {
            path,
            range: { unit: 'lines', start: line, end: line },
            ...(n % 2 ? { glob: false } : {}),
          });
        }),
        textTurn('done'),
      ],
      CHILD.provider,
      (q) => requests.push(q),
    );
    const built = await buildSingleReader({
      agent: CHILD,
      providers,
      cwd,
      operatorHomeDir: home,
      projectConfigDir: undefined,
      requestContext: 'none',
      instructions: noInstructions,
      disableMcp: true,
      agentRef: undefined,
      noticeSurface: 'tui',
      onRequestContextFault: (line) => {
        notices.push(line);
      },
      now: Date.now,
      uuid: () => 'read-progress',
      chat: { ...resolveConfig({}).chat, ...(variant === 'capped' ? { maxToolTurns: 4 } : {}) },
    });
    const results: string[] = [];
    const detach = built.handle.subscribe((event) => {
      if (event.type === 'agent:tool_result' && event.success) results.push(event.toolId);
    });
    try {
      built.session.start();
      await built.session.sendMessage('Inspect the rule.');
    } finally {
      detach();
      built.session.cancel();
      await built.whenHostSafeToClose();
      await built.closeOutputStore?.();
      await built.closeMcp?.();
    }
    expect(results).toEqual(
      Array.from({ length: variant === 'capped' ? 4 : failed ? 3 : 20 }, () => 'read_file'),
    );
    expect(requests).toHaveLength(results.length + 1 + Number(failed));
    for (const [i, q] of requests.slice(1).entries()) {
      const observed = q.messages
        .flatMap((m) => m.content.filter((p) => p.type === 'tool_result'))
        .at(-1);
      expect(observed?.toolCallId).toBe('read-' + i);
      if (failed && i === 2) {
        expect(observed?.isError).toBe(true);
        continue;
      }
      const payload = z.object({ content: z.string() }).parse(observed?.result);
      expect(payload.content.trim()).toBe(pages[variant === 'pages' ? i : 0]);
    }
    expect(notices.filter((line) => line.includes('Three identical reads'))).toHaveLength(
      variant === 'repeat' ? 1 : 0,
    );
    expect(JSON.stringify(requests)).not.toContain('Three identical reads');
  },
);
