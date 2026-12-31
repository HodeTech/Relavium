import type { DelegationTree } from '../delegation/host.js';
import { strict as assert } from 'node:assert';
import { ReviewExchange } from '@relavium/core';
import { priceModel } from '@relavium/llm';
import type { DelegationSessionFactoryOptions } from '../delegation/session.js';
import { runReviewPeer } from './review-exchange.js';

export const peerVariants = ['disabled', 'private', 'fresh', 'challenge', 'owner'] as const;
export const peerCases = [
  { baseline: 71, actual: 71, error: 72 },
  { baseline: 87, actual: 86, error: 87 },
  { baseline: 63, actual: 63, error: 62 },
  { baseline: 28, actual: 29, error: 28 },
] as const;

export function peerTrial(
  host: DelegationSessionFactoryOptions,
  tree: DelegationTree,
  model: string,
  variant: (typeof peerVariants)[number],
  row: (typeof peerCases)[number],
  workload: 'correction' | 'common',
  perAttempt: number,
  dissent = false,
) {
  const parent = host.parentUsage;
  assert(parent);
  const price = priceModel(model);
  const funds = parent.governor?.reserveReview?.({
    provider: price.provider,
    model,
    attempts: 2,
    perAttempt,
    close: 0,
  });
  assert(funds);
  const operator = {};
  const publisher = {},
    reader = {},
    blind = {};
  const actors = [publisher, reader, blind];
  const expires = Date.now() + 240000;
  const addressed = variant === 'challenge' || variant === 'owner';
  const first = workload === 'correction' ? row.error : row.actual;
  let observed: number = first;
  // A separate fixture table drives the second origin. Deliberately
  // reverse only this table in the disagreement control.
  const record = new Map<number, readonly [number, number]>([
    [71, [71, 72]],
    [87, [86, 87]],
    [63, [63, 62]],
    [28, [29, 28]],
  ]).get(row.baseline);
  assert(record);
  let calibrated = workload === 'common';
  const member = 'member0',
    version = 'v2',
    unit = 'ms';
  const exchange = new ReviewExchange(
    {
      project: 'local',
      chat: parent.sessionId,
      operation: 'pilot',
      generation: 1,
      expires,
      peers: actors.map((_, i) => ({
        position: 'p' + i,
        role: 'reader',
        execution: 'run' + i,
        occurrence: 1,
        attempt: 1,
        assignment: 1,
        destination: model,
        method: 'independent',
        blind: i === 2,
        after: [],
      })),
      channels: [
        {
          publisher: 'p0',
          reader: 'p1',
          purpose: 'inspect',
          source: member,
          version,
          evidence: 'local-evidence',
          fields: 'member-version-unit-value',
          ask: variant === 'challenge',
          reply: false,
          expires,
        },
      ],
    },
    {
      operator,
      profile: 'pilot',
      now: Date.now,
      receipts: 12,
      bytes: 16384,
      questions: 2,
      qualify: (p) => p.chat === parent.sessionId,
      identity: (p) => actors[Number(p.position.slice(1))],
      check: (p, id) => p.position === id,
      allow: () => addressed,
      // Two distinct instruments can still share a calibration error.
      originals: () =>
        ['sensor', 'record'].map((origin, i) => ({
          origin,
          member: i ? 'second' : member,
          version,
          unit,
          value: i ? record[calibrated === dissent ? 1 : 0] : observed,
          conclusive: true,
        })),
    },
  );
  function publish(report: number) {
    assert.equal(
      exchange.publish(publisher, {
        member,
        version,
        unit,
        value: observed,
        report,
        content: report,
      })?.admitted,
      1,
      'Unverified publication',
    );
    assert.equal(exchange.pending(blind).length, 0);
  }
  async function read(index: 0 | 1, value: number) {
    const isolated = index === 1 && variant === 'fresh';
    const actor = isolated ? blind : reader;
    const ticket = funds?.starts[index];
    assert(ticket);
    const notice = exchange.pending(actor)[0];
    assert.equal(!!notice, addressed);
    assert(tree.admit());
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 30000);
    try {
      const result = await runReviewPeer({
        actor,
        exchange,
        project: 'local',
        host,
        model,
        price,
        ticket,
        perAttempt,
        signal: controller.signal,
        role: notice ? { kind: 'addressed', notice } : { kind: isolated ? 'blind' : 'targeted' },
        row: { member, version, unit, section: 'a', baseline: row.baseline, value },
        check: isolated ? 'p2' : 'p1',
        current: () => true,
        uncertain: () => {
          throw Error('Uncertain peer call');
        },
      });
      assert(
        result?.sent && result.usageComplete && result.verified && result.current(),
        'Unverified reading',
      );
      return result;
    } finally {
      clearTimeout(timer);
      ticket.release();
      tree.release();
    }
  }
  let initial: Awaited<ReturnType<typeof read>> | undefined;
  return {
    async seal() {
      assert(!initial);
      if (addressed) publish(1);
      initial = await read(0, first);
      return { correct: first === row.actual, cost: initial.cost };
    },
    async revise() {
      assert(initial && initial.current());
      let staleMs: number | undefined;
      const exposures = exchange.inspect(operator)?.exposures;
      if (variant === 'challenge') {
        assert(exchange.ask(reader, { source: member, version, kind: 'challenge', report: 1 }));
        const challenge = exchange.pending(publisher)[0];
        assert(challenge && exchange.send(publisher, challenge));
      }
      if (addressed) {
        calibrated = !calibrated;
        observed = workload === 'correction' ? row.actual : row.error;
        const start = performance.now();
        publish(2);
        assert.deepEqual(exchange.inspect(operator)?.stale, ['p1']);
        staleMs = performance.now() - start;
        assert(!initial.current());
      }
      const value = variant === 'fresh' ? row.actual : observed;
      const final = variant === 'disabled' ? initial : await read(1, value);
      assert(final.current());
      assert.equal(exchange.pending(blind).length, 0);
      return {
        correct: value === row.actual,
        unchanged: value === first,
        exposures,
        staleMs,
        added: variant === 'disabled' ? 0 : final.cost,
      };
    },
    close() {
      exchange.close();
      funds.release();
    },
  };
}
