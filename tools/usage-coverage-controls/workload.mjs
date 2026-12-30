import assert from 'node:assert/strict';
import { causalWitnesses } from './causal-witnesses.mjs';
import { mutations } from './mutations.mjs';

export const permanentId = 'permanent-native-and-scale';

/** Keep every mutation's three phases together and the native/scale cohort intact. */
export function usagePlan(requested) {
  const declared = new Set(mutations.map((entry) => entry.id));
  assert.equal(declared.size, mutations.length, 'Duplicate mechanism ID');
  assert.deepEqual(
    declared,
    new Set(Object.keys(causalWitnesses)),
    'Declared mechanism/witness inventory drift',
  );
  if (requested.length === 0) return { selected: mutations, permanent: true };
  const [option, value] = requested;
  assert.ok(
    requested.length === 2 &&
      (option === '--mechanism' || (option === '--shard' && ['1/2', '2/2'].includes(value))),
    'Usage: check.mjs [--mechanism declared-id | --shard 1/2 | --shard 2/2]',
  );
  if (option === '--mechanism') {
    const selected = mutations.filter((entry) => entry.id === value);
    assert.equal(selected.length, 1, 'Unknown declared mechanism');
    return { selected, permanent: false };
  }
  const permanent = value === '2/2';
  return {
    selected: permanent ? [] : mutations,
    permanent,
    shard: {
      index: permanent ? 2 : 1,
      count: 2,
      declared: mutations.length + 1,
      members: permanent ? [permanentId] : mutations.map((entry) => entry.id),
    },
  };
}

/** Mark the requested work complete only after exact inventories and the final source checks. */
export function finishUsage(plan, summary) {
  const identity = ({ id, group }) => ({ id, group });
  assert.deepEqual(
    summary.mechanisms.map(identity),
    plan.selected.map(identity),
    'Usage mechanism inventory drift',
  );
  if (plan.selected.length === mutations.length) {
    assert.deepEqual(
      new Set(summary.mechanisms.map((m) => m.group)),
      new Set([1, 2, 3, 4, 5, 6, 7, 8]),
    );
  }
  assert.equal(summary.permanent !== undefined, plan.permanent, 'Unexpected permanent inventory');
  if (plan.permanent) assertPermanentWorkload(summary.permanent);
  if (plan.shard) {
    const members = summary.mechanisms.map((entry) => entry.id);
    if (plan.permanent) members.push(permanentId);
    assert.deepEqual(summary.shard, { ...plan.shard, members, complete: false });
    summary.shard.complete = true;
  } else {
    summary.complete = true;
  }
}

export const ordinaryPhaseTimeoutMs = 300_000;
// Pinned complete cohort: 57 CLI crash, four causal crash and ten DB process children.
// Each native case already has a 20s bound; the full DB scale test permits 600s.
export const permanentWorkload = Object.freeze({ cases: 672, nativeChildren: 71 });
export const permanentPhaseTimeoutMs =
  ordinaryPhaseTimeoutMs + permanentWorkload.nativeChildren * 20_000 + 600_000;

export function assertPermanentWorkload(result) {
  assert.equal(result.tests.length, permanentWorkload.cases, 'Permanent case inventory drift');
  assert.equal(
    result.runtime.nativeChildren,
    permanentWorkload.nativeChildren,
    'Permanent native-child inventory drift',
  );
  assert.equal(result.runtime.readinessTimeoutChildren, 1, 'Missing/extra native timeout control');
}

/** Only the declared loaded-but-unready control may finish without a CUT/LOCKED barrier. */
export function assertNativeReadiness(child, events) {
  const records = events.filter((record) => record.pid === child.pid);
  if (child.mode !== 'readiness-timeout-control') {
    assert.ok(
      records.some((record) => record.stage === 'barrier'),
      'Native child did not reach real barrier',
    );
    return;
  }
  assert.deepEqual(
    records.map((record) => record.stage),
    ['spawn', 'not-ready', 'readiness-timeout', 'close'],
    'Native timeout control did not prove its ordered no-barrier lifecycle',
  );
  assert.ok(records.every((record) => record.mode === child.mode));
  assert.ok(records.every((record) => record.callerPid === child.callerPid));
  assert.equal(records[1].kind, 'WAITING');
  assert.equal(records[3].signal, 'SIGKILL');
  assert.equal(records[3].code, null);
}
