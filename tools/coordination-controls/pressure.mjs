// @ts-check
// Phase 2.7.F. Use the real window and governor with synthetic
// teardown, dispatch and cost, without a transport or credentials.
import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  assessReview,
  ReviewPool,
  ReviewDelivery,
  BudgetGovernor,
  ReviewWindow,
} from '../../packages/core/dist/index.js';
import { prepareOutputCapPlan } from '../../packages/llm/dist/index.js';

const model = /** @type {const} */ ({ provider: 'anthropic', model: 'claude-sonnet-4-6' });
const eligible = { now: 0, current: true, priced: true, deadline: 6000, held: false };
function request(output = 100) {
  const identity = /** @type {const} */ ({
    ...model,
    endpoint: 'official',
    maxTokens: output,
    providerOptions: undefined,
  });
  return /** @type {const} */ ({
    ...identity,
    route: 'text',
    inputTokensEstimate: 0,
    maxTokensEstimate: undefined,
    outputCapPlan: prepareOutputCapPlan(identity),
  });
}
function root(cap = 1_000_000_000) {
  return new BudgetGovernor({
    budget: { max_cost_microcents: cap, on_exceed: 'fail' },
    emit: async () => {},
  });
}

function heap() {
  if (!globalThis.gc) throw new Error('Use node --expose-gc for the memory sample');
  globalThis.gc();
  return process.memoryUsage().heapUsed;
}
/** @param {ReturnType<typeof repairedGroup>} group */
function collect(group) {
  for (let n = 0; n < 201; n++) {
    const job = group.claim(1, n === 200);
    assert(job);
    group.capture(job.lease, 1);
  }
}

// Compare retained engine objects at quiescent boundaries. The ratio to
// serialized bytes is specific to this fixture and engine. No child
// context, provider stream or saved history is constructed here.
function footprint() {
  const warm = repairedGroup();
  collect(warm);
  warm.encoded();
  warm.close(1);
  const count = 16;
  const before = heap();
  const groups = Array.from({ length: count }, repairedGroup);
  const admission = heap();
  for (const group of groups) collect(group);
  const captured = heap();
  const sizes = groups.map((group) => group.encoded());
  const assembled = heap();
  for (const group of groups) group.close(1);
  for (const sample of sizes) assert.deepEqual(sample, sizes[0]);
  const plan = Math.round((admission - before) / count);
  const receipts = Math.round((captured - admission) / count);
  const selected = Math.round((assembled - captured) / count);
  console.log(JSON.stringify({ plan, receipts, selected, ...sizes[0] }));
}

function repairedGroup() {
  const positions = Array.from({ length: 200 }, (_, i) => ({
    id: 'p' + i,
    subject: 's' + i,
    occurrence: 1,
    predicate: 'compare',
    role: 'reader',
    method: 'independent',
    choice: { key: 'inherit' },
    after: [],
    members: Array.from({ length: 5 }, (_, k) => 'm' + i + '-' + k),
  }));
  const members = positions.flatMap((job) => job.members);
  const estimate = {
    requests: 2,
    questions: 0,
    microcents: 300000,
    evidenceBytes: 2048,
    durationMs: 24,
  };
  const deadline = eligible.deadline;
  const admitted = assessReview(
    {
      generation: 1,
      operation: 'replay',
      source: 'v1',
      recipient: 'root',
      purpose: 'inspect',
      objective: 'compare',
      replacement: 'p3',
      positions,
    },
    {
      inventory: {
        id: 'v1',
        members,
        bytes: members.length,
        sizes: members.map(() => 1),
        current: () => true,
      },
      allowance: {
        attempts: 201,
        residents: 4,
        requests: 405,
        questions: 0,
        deadline,
        evidenceBytes: 500000,
        microcents: 1_000_000_000,
      },
      now: 0,
      reviewed: () => true,
      preparationMicrocents: 0,
      close: estimate,
      quote: (job) => ({
        scope: 'chat',
        validThrough: deadline,
        permission: {},
        estimate:
          job.id === 'p38'
            ? { ...estimate, requests: 3, microcents: 450000, durationMs: 36 }
            : estimate,
      }),
    },
  );
  if (admitted.state !== 'eligible') throw new Error('Insufficient capacity');
  const pool = new ReviewPool(
    admitted,
    positions.map((job) => ({
      id: job.id,
      branch: 'all',
      mayAsk: false,
      route: 'local',
    })),
  );
  const receipts = new ReviewDelivery(pool);
  const reader = {};
  const routes = new Set(['local']);
  let reads = 0;
  return {
    /** One immediate capture per resident. A full pool cannot promise
     * an additional path for a new assignment in this interval.
     * @param {number} now */
    room(now) {
      const status = pool.inspect(now);
      return status.ready > 0 && status.residents < admitted.summary.residents;
    },
    encoded() {
      let index = 0;
      let cursor = 0;
      for (;;) {
        const page = receipts.reconcile(cursor, reader, 1);
        assert(page);
        index += Buffer.byteLength(JSON.stringify(page));
        if (!page.more) break;
        cursor = page.next;
      }
      let payload = 0;
      for (const { id } of positions) {
        const selected = receipts.select(id, reader, 1);
        assert(selected);
        payload += Buffer.byteLength(JSON.stringify(selected.report));
      }
      return { index, payload };
    },
    /** @param {number} now @param {boolean} repair */
    claim(now, repair) {
      const window = { now, routes, authorized: true };
      const lease = repair ? pool.repair(window) : pool.claim(window);
      if (!lease) return;
      if (repair) {
        assert.deepEqual(receipts.verify(reader, now).gaps, ['p3']);
        assert.equal(lease.position, 'p3');
        assert.equal(lease.attempt, 201);
      } else assert.equal(lease.position, 'p' + (lease.attempt - 1));
      return { lease, position: lease.attempt - 1, step: 1, retry: 0 };
    },
    /** @param {import('../../packages/core/dist/index.js').ReviewLease} lease @param {number} now */
    capture(lease, now) {
      const expected = positions[Number(lease.position.slice(1))].members.map((member) => ({
        member,
        version: 'v1',
        unit: 'ms',
        value: 21,
        baseline: 21,
      }));
      const missing = lease.position === 'p3' && !lease.repair;
      const observations = expected.map(({ member, version, unit, value }) => ({
        member,
        version,
        unit,
        value,
      }));
      if (missing) observations.pop();
      reads += observations.length;
      const verdict = missing ? 'incomplete' : 'equal';
      const origin = {
        owner: lease,
        reader,
        assignment: 1,
        revision: 1,
        expires: deadline,
        contentVersion: 'v1',
        current: () => true,
      };
      assert.equal(
        receipts.capture(lease, origin, expected, { observations, verdict }, now),
        missing ? 'missing' : 'equal',
      );
    },
    /** @param {number} now */
    close(now) {
      assert.equal(pool.inspect(now).attempts, 201);
      assert.equal(pool.inspect(now).residents, 0);
      assert.equal(reads, 1004);
      for (const job of positions) {
        const selection = receipts.select(job.id, reader, now);
        assert(selection);
        // Local inspection never acknowledges an outgoing model input.
        assert(!receipts.consumed(selection.handle, reader, selection.report, now));
      }
      const view = receipts.verify(reader, now);
      assert(view.complete);
      assert.equal(view.observations.verified, 1000);
      receipts.close();
    },
  };
}

/** @param {number} previous @param {number} completed
 * @param {boolean} refused @param {boolean} room */
function cleanIntervals(previous, completed, refused, room) {
  return completed > 0 && !refused && room ? previous + 1 : 0;
}

function capturePressure() {
  const group = repairedGroup();
  const held = Array.from({ length: 4 }, () => group.claim(1, false));
  const first = held[0];
  assert(first);
  assert(!group.room(1));
  assert.equal(cleanIntervals(2, 1, false, group.room(1)), 0);
  group.capture(first.lease, 1);
  assert(group.room(1));
  assert.equal(cleanIntervals(0, 1, false, group.room(1)), 1);
  for (const entry of held.slice(1)) {
    assert(entry);
    group.capture(entry.lease, 1);
  }
  for (let index = held.length; index < 201; index++) {
    const entry = group.claim(1, index === 200);
    assert(entry);
    group.capture(entry.lease, 1);
  }
  assert(!group.room(1));
  group.close(1);
}

/** @param {1|2|4} limit @param {boolean} adapt @param {boolean} retry */
async function replay(limit, adapt, retry) {
  const pool = new ReviewWindow(limit);
  const governor = root();
  /** @type {Map<string,number>} */
  const trace = new Map();
  const group = repairedGroup();
  /** @type {NonNullable<ReturnType<typeof group.claim>>[]} */
  const pending = [];
  /** @typedef {NonNullable<Awaited<ReturnType<BudgetGovernor['checkPreEgress']>>>} Charge */
  /** @type {Map<object, {job: typeof pending[number],key:string,failed:boolean,charge:Charge,end:number}>} */
  const active = new Map();
  /** @type {Set<number>} */
  const starts = new Set();
  /** @type {Set<number>} */
  const done = new Set();
  /** @type {Set<string>} */
  const denied = new Set();
  let allowance = Number(limit),
    streak = 0,
    completed = 0,
    refused = false,
    probes = 0,
    peak = 0;
  const recovery = [];
  const interval = 10;
  for (let now = 0; now < 6000; now++) {
    // Only count entire intervals after the verified reset. The
    // independent gate still requires the single successful probe.
    if (adapt && now > 130 && (now - 130) % interval === 0) {
      streak = cleanIntervals(streak, completed, refused, group.room(now));
      if (streak === 3 && allowance < limit) {
        allowance++;
        recovery.push(now);
        streak = 0;
      }
      completed = 0;
      refused = false;
    }
    if (now === 40) {
      // An external verified throttle on this same quota owner.
      pool.throttle(now, 130);
      if (adapt) allowance = Math.max(1, Math.floor(allowance / 2));
      streak = 0;
    }
    for (const [permit, entry] of active) {
      if (entry.end !== now) continue;
      active.delete(permit);
      const { job, key, charge, failed } = entry;
      assert(pool.release(permit, failed ? 'cancelled' : 'success'));
      assert(!pool.release(permit, 'success'));
      if (failed) {
        // One known rejection. A positive non-execution response
        // and zero billed work permit this single synthetic retry.
        charge.release();
        pending.push({ ...job, retry: 1 });
        if (now >= 130) refused = true;
        denied.add(key);
        continue;
      }
      const paid = 1000 + 10 * job.position + job.step;
      charge.settle(paid);
      trace.set(key, paid);
      if (job.step === 1) pending.push({ ...job, step: 2, retry: 0 });
      else {
        assert(!done.has(job.position));
        done.add(job.position);
        group.capture(job.lease, now);
      }
      if (now >= 130) completed++;
    }

    if (done.size === 201) {
      group.close(now);
      assert.equal(starts.size, 201);
      assert.equal(denied.size, Number(retry));
      assert.equal(trace.size, 402 + Number(retry));
      assert.equal(pool.active, 0);
      assert.equal(probes, 1);
      if (adapt) {
        // The slow probe ends at 142. The first clean interval ends
        // at 150. The rejection at 172 breaks the next streak.
        assert.deepEqual(recovery, retry ? [170, 210] : [170, 200]);
      }
      let total = 0;
      for (let i = 0; i <= 200; i++)
        for (const step of [1, 2]) {
          const extra = retry && i === 38 && step === 1;
          const key = [i, step, Number(extra)].join('/');
          const cost = 1000 + 10 * i + step;
          assert.equal(trace.get(key), cost);
          if (extra) assert.equal(trace.get('38/1/0'), 0);
          total += cost;
        }
      assert.equal(governor.exposureMicrocents, total);
      assert.equal(
        total,
        [...trace.values()].reduce((a, b) => a + b, 0),
      );
      return {
        limit,
        adapt,
        retry,
        peak,
        recovery,
        complete: now,
        starts: starts.size,
        sends: trace.size,
        total,
      };
    }
    while (pool.active < allowance) {
      if (!pending.length) {
        if (pool.inspect({ ...eligible, now }).state !== 'ready') break;
        const claimed = group.claim(now, done.size === 200);
        if (!claimed) break;
        pending.push(claimed);
      }
      const access = pool.acquire({ ...eligible, now });
      if (now >= 40 && now < 130) assert.equal(access.state, 'cooldown');
      if (access.state !== 'ready') break;
      if (now === 130 && access.state === 'ready') assert(access.probe);
      if (access.probe) {
        assert.equal(now, 130);
        probes++;
      }
      const job = pending.shift();
      assert(job);
      const { position, step, retry: extra } = job;
      const key = [position, step, extra].join('/');
      assert(!trace.has(key));
      trace.set(key, 0);
      const charge = await governor.checkPreEgress(request());
      assert(charge?.reservedMicrocents !== undefined && charge.reservedMicrocents >= 3002);
      assert(pool.current(access.permit));
      starts.add(position);
      const failed = retry && position === 38 && step === 1 && !extra;
      assert(!(access.probe && failed));
      active.set(access.permit, {
        job,
        key,
        failed,
        charge,
        end: now + (position % 10 === 0 ? 12 : 2),
      });
      peak = Math.max(peak, pool.active);
      assert(peak <= limit);
    }
  }
  throw new Error('Unfinished at deadline');
}

async function closeBudget() {
  const sample = await root().checkPreEgress(request());
  assert(sample);
  const unit = sample.reservedMicrocents;
  assert(unit);
  sample.release();
  const owner = root(3 * unit);
  const held = owner.reserveReview({ ...model, attempts: 2, perAttempt: unit, close: unit });
  assert(held?.close);
  const [reader, optional] = await Promise.allSettled([
    held.starts[0].preEgress(request()),
    owner.checkPreEgress(request()),
  ]);
  assert.equal(optional.status, 'rejected');
  assert.equal(optional.reason.code, 'budget_exceeded');
  assert.equal(optional.reason.reason, 'allowance_exhausted');
  assert(reader.status === 'fulfilled' && reader.value);
  reader.value.settle(unit);
  const second = await held.starts[1].preEgress(request());
  assert(second);
  second.settle(unit);
  assert.equal(held.remaining(), unit);
  await assert.rejects(held.close.preEgress(request(200)), {
    code: 'budget_exceeded',
    reason: 'allowance_exhausted',
  });
  assert.equal(owner.exposureMicrocents, 2 * unit);
  held.release();
  return unit;
}

function independent() {
  const route = new ReviewWindow(1);
  const started = route.acquire(eligible);
  assert(started.state === 'ready');
  assert.equal(route.acquire(eligible).state, 'busy');
  if (process.argv[2] !== 'child') {
    const child = spawnSync(process.execPath, [fileURLToPath(import.meta.url), 'child'], {
      encoding: 'utf8',
      timeout: 15000,
    });
    assert.equal(child.status, 0, child.stderr);
    assert.equal(child.stdout.trim(), 'released');
    assert.equal(route.active, 1);
    route.throttle(0, 90);
    assert(!route.current(started.permit));
    assert.equal(route.acquire({ ...eligible, now: 90 }).state, 'busy');
  }
  assert(route.release(started.permit, 'cancelled'));
  assert.equal(route.active, 0);
}
if (process.argv[2] === 'footprint') footprint();
else independent();
if (process.argv[2] === 'child') console.log('released');
else if (process.argv[2] !== 'footprint') {
  capturePressure();
  console.log('One reserved call in microcents', await closeBudget());
  for (const limit of /** @type {const} */ ([1, 2, 4]))
    for (const retry of [false, true])
      for (const adapt of limit === 4 ? [false, true] : [false])
        console.log(JSON.stringify(await replay(limit, adapt, retry)));
}
