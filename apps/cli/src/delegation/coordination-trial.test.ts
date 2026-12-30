import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import type { StreamChunk } from '@relavium/llm';
import type { AgentDefinition } from '@relavium/core';
import { afterEach, beforeEach, expect, it } from 'vitest';

import { buildChatSession, type DelegatedUsageWriter } from '../chat/session-host.js';
import { scriptedResolver, stop, textTurn } from '../chat/test-support.js';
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
      const msg = JSON.stringify(q.messages);
      const match = /JOB_(\d+)_SRC_(\d+)_END/.exec(msg);
      if (!match) throw Error('brief missing');
      const id = Number(match[1]),
        src = Number(match[2]);
      if (msg.includes('PROJECT_ONLY_MARKER') || msg.includes('SKILL_ONLY_MARKER'))
        errors.push('ambient');
      if (q.tools?.map((t) => t.name).join(',') !== 'read_file') errors.push('tools');
      if (id % 10 === 9 && /RESULT_\d+_\d+_(same|different|gap)_END/.test(msg)) exposures.push(id);
      const rounds = turn.get(id) ?? 0;
      turn.set(id, rounds + 1);
      if (rounds === 0) {
        const batch: StreamChunk[] = [];
        for (const [k, path] of files(src).entries()) {
          const call = 'read-' + k;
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
        const result = observations.find((part) => part.toolCallId === 'read-' + k);
        const body = JSON.stringify(result?.result) ?? '';
        const v = new RegExp(key(src, k) + '([0-9]+)_END').exec(body)?.[1];
        if (v === undefined) {
          failedInputs++;
          continue;
        }
        if (!body.includes(fact(src, k))) errors.push('incorrect observation');
        values.push(Number(v));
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
      onProgress: () => undefined,
      onSettled: (outcome) => {
        results.push(outcome);
        host.recordDelivery(outcome, { state: 'sent' });
        wake?.();
        wake = undefined;
      },
      buildSession: createDelegationSessionFactory({
        ...common,
        parentUsage: testLedger(),
        buildSession: buildChatSession,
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
    } finally {
      await host.close();
    }
  },
  90000,
);
