// @ts-check
// Phase 2.7.E. One validated capture releases a seat. Its reserved
// return remains occupied until the silent consumer next drains.
import assert from 'node:assert/strict';
import { assessReview, ReviewPool } from '../../packages/core/dist/index.js';

/** @typedef {'arrival' | 'rotate' | 'stagger' | 'path'} Policy */
const positions = Array.from({ length: 100 }, (_, id) => id);
const policies = /** @type {const} */ (['arrival', 'rotate', 'stagger', 'path']);
const estimate = { requests: 1, questions: 0, microcents: 1, evidenceBytes: 16, durationMs: 12 };
const route = new Set(['local']);

/** @param {boolean} chain @param {boolean} reverse @param {boolean} stagger */
function inventory(chain, reverse, stagger) {
  const order = reverse ? [...positions].reverse() : positions;
  // Stagger from fixed positions, without knowing which jobs will be slow.
  // Preserve topological order for the last ten tasks in a chain.
  const ids = order.map((id, offset) => {
    if (chain && id >= 90) return reverse ? 189 - id : id;
    const section = Math.floor(offset / 10);
    return stagger ? order[section * 10 + ((offset + section) % 10)] : id;
  });
  const members = ids.map((id) => 'p' + id);
  const admitted = assessReview(
    {
      generation: 1,
      operation: 'work',
      source: 'pinned',
      recipient: 'root',
      purpose: 'inspect',
      objective: 'check',
      positions: members.map((id, index) => ({
        id,
        subject: id,
        occurrence: 1,
        predicate: 'check',
        role: 'reader',
        members: [id],
        method: 'independent',
        choice: { key: 'inherit' },
        after: chain && ids[index] > 90 ? [members[index - 1]] : [],
      })),
    },
    {
      inventory: {
        id: 'pinned',
        members,
        bytes: 100,
        sizes: ids.map(() => 1),
        current: () => true,
      },
      allowance: {
        attempts: 100,
        residents: 4,
        requests: 101,
        deadline: 5000,
        questions: 0,
        microcents: 101,
        evidenceBytes: 2000,
      },
      preparationMicrocents: 0,
      now: 0,
      close: estimate,
      reviewed: () => true,
      quote: () => ({ permission: {}, scope: 'chat', validThrough: 5000, estimate }),
    },
  );
  if (admitted.state !== 'eligible') throw new Error('Unexpected refusal');
  const next = new Map(positions.slice(chain ? 90 : 100, 99).map((id) => [id, id + 1]));
  return { admitted, ids, next };
}

/** @param {ReturnType<typeof inventory>} fixture @param {Policy} policy @param {Set<number>} slow */
function replay({ admitted, ids, next }, policy, slow) {
  const pool = new ReviewPool(
    admitted,
    ids.map((id) => ({
      id: 'p' + id,
      mayAsk: false,
      branch: policy === 'arrival' ? 'all' : 'b' + Math.floor(id / 10),
      // The oracle admits only its preferred lane. Other runs share a route.
      route: policy === 'path' ? 'p' + id : 'local',
    })),
  );
  const duration = positions.map((id) => (slow.has(id) ? 12 : 2));
  const path = [...duration];
  for (const [id, successor] of [...next].reverse()) path[id] += path[successor];
  const ready = new Map(ids.filter((id) => ![...next.values()].includes(id)).map((id) => [id, 0]));
  /** @type {Map<number, {lease: import('../../packages/core/dist/index.js').ReviewLease, end: number}>} */
  const running = new Map();
  /** @type {number[]} */
  const pending = [];
  /** @type {Set<number>} */
  const accepted = new Set();
  /** @type {Set<number>} */
  const started = new Set();
  let branches = 0,
    oldest = 0,
    missed = 0,
    idle = 0,
    peak = 0;
  for (let tick = 0; tick < 5000; tick++) {
    for (const [id, { lease, end }] of running) {
      if (end !== tick) continue;
      assert(pool.settle(lease, 'equal', tick));
      running.delete(id);
      pending.push(id);
      const successor = next.get(id);
      if (successor !== undefined) ready.set(successor, tick);
    }
    if (tick % 5 === 0) {
      for (const id of pending.splice(0, 4)) {
        assert(!accepted.has(id));
        accepted.add(id);
        if (tick >= 130) missed++;
      }
    }
    if (accepted.size === 100) {
      assert(positions.every((id) => accepted.has(id)));
      assert.equal(pool.inspect(tick).supported, 100);
      assert.equal(idle, tick * 4 - duration.reduce((a, b) => a + b, 0));
      assert(peak <= 8);
      return { branches, oldest, last: tick, missed, idle };
    }
    while (ready.size && running.size < 4 && running.size + pending.length < 8) {
      let routes = route;
      if (policy === 'path') {
        let best = -1;
        for (const id of ready.keys()) if (best < 0 || path[id] > path[best]) best = id;
        routes = new Set(['p' + best]);
      }
      const lease = pool.claim({ routes, now: tick, authorized: true });
      assert(lease);
      assert(routes.has(lease.route));
      if (policy === 'path') assert.equal(lease.route, lease.position);
      const id = Number(lease.position.slice(1));
      const since = ready.get(id);
      assert(since !== undefined);
      ready.delete(id);
      oldest = Math.max(oldest, tick - since);
      started.add(Math.floor(id / 10));
      if (started.size === 10 && branches === 0) branches = tick;
      running.set(id, { lease, end: tick + duration[id] });
      peak = Math.max(peak, running.size + pending.length);
    }
    idle += 4 - running.size;
  }
  throw new Error('No progress');
}

// Deterministic draws without replacement. The trial never uses a
// random choice for a permission, a credential or a product decision.
let seed = 20261230;
function placement() {
  const left = [...positions];
  /** @type {Set<number>} */
  const slow = new Set();
  for (let i = 0; i < 10; i++) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    slow.add(left.splice(Math.floor((seed / 2 ** 32) * left.length), 1)[0]);
  }
  assert.equal(slow.size, 10);
  return slow;
}
const samples = Array.from({ length: 1000 }, placement);
assert.equal(new Set(samples.map((s) => [...s].sort((a, b) => a - b).join(','))).size, 1000);
const scattered = new Set(positions.filter((id) => id % 10 === 0));
const clustered = new Set(positions.slice(0, 10));

// Pinned p95 in fixture order (branches, oldest, last, missed, idle).
const expected = [
  [110, 120, 130, 2, 220], // arrival flat forward
  [6, 120, 130, 2, 220], // rotate flat forward
  [6, 120, 130, 2, 220], // stagger flat forward
  [120, 130, 140, 12, 260], // path flat forward
  [110, 120, 130, 2, 220], // arrival flat reverse
  [6, 120, 130, 2, 220], // rotate flat reverse
  [6, 120, 130, 2, 220], // stagger flat reverse
  [120, 130, 140, 12, 260], // path flat reverse
  [110, 110, 155, 7, 320], // arrival chain forward
  [6, 117, 135, 3, 240], // rotate chain forward
  [6, 117, 135, 3, 240], // stagger chain forward
  [115, 130, 140, 11, 260], // path chain forward
  [110, 120, 130, 2, 220], // arrival chain reverse
  [6, 117, 135, 3, 240], // rotate chain reverse
  [6, 119, 135, 3, 240], // stagger chain reverse
  [120, 130, 140, 11, 260], // path chain reverse
];
for (const [chain, reverse] of [
  [false, false],
  [false, true],
  [true, false],
  [true, true],
]) {
  const plain = inventory(chain, reverse, false);
  const offset = inventory(chain, reverse, true);
  for (const policy of policies) {
    const fixture = policy === 'stagger' ? offset : plain;
    const equal = replay(fixture, policy, new Set());
    const spread = replay(fixture, policy, scattered);
    const cluster = replay(fixture, policy, clustered);
    if (!reverse && !chain && (policy === 'rotate' || policy === 'arrival')) {
      assert.deepEqual([equal.branches, equal.last], policy === 'rotate' ? [5, 125] : [105, 125]);
      assert.deepEqual(
        [spread.branches, spread.last],
        policy === 'rotate' ? [24, 140] : [105, 125],
      );
    }
    const runs = samples.map((slow) => replay(fixture, policy, slow));
    const stats = [];
    for (const key of /** @type {const} */ (['branches', 'oldest', 'last', 'missed', 'idle'])) {
      const values = runs.map((r) => r[key]).sort((a, b) => a - b);
      stats.push([values[499], values[949], values[999]]);
    }
    assert.deepEqual(
      stats.map((row) => row[1]),
      expected.shift(),
    );
    console.log(JSON.stringify({ chain, reverse, policy, equal, spread, cluster, stats }));
  }
}
assert.equal(expected.length, 0);
