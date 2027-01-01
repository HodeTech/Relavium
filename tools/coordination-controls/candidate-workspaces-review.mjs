// IntegrationReview owns the record, never the edits. The local fixture owner
// supplies findings, command observations and physical file dispositions.
// Negative observations are deliberately altered copies outside the live path.
import { deepEqual, equal, ok } from 'node:assert/strict';
import { IntegrationReview } from '../../packages/core/dist/index.js';

function prepare(plan) {
  const owner = {};
  const review = new IntegrationReview(owner, plan);
  equal(review.seal(owner, review.preview()), false);
  for (const change of plan.changes) {
    const observation = {
      file: change.file,
      version: change.before,
      reader: 'fixture-owner',
      rule: change.rule,
      evidence: change.rule,
      proposal: change.after,
      severity: 'high',
    };
    equal(review.observeFinding(observation), 'recorded');
    equal(review.observeFinding({ ...observation, reader: 'duplicate' }), 'duplicate');
  }
  // One proposal prefers the old numeric conversion. Its arrival must
  // retire the previous preview, even when all other findings match.
  const old = review.preview();
  const adapter = plan.changes.find((row) => row.file.endsWith('.N03.flows.ts'));
  ok(adapter);
  equal(
    review.observeFinding({
      file: adapter.file,
      version: adapter.before,
      reader: 'numeric-reader',
      rule: adapter.rule,
      evidence: 'numeric-proposal',
      proposal: 'drop-leading-zeros',
      severity: 'medium',
    }),
    'recorded',
  );
  equal(review.seal(owner, old), false);
  const preview = review.preview();
  deepEqual(preview.disagreements, [adapter.file]);
  equal(review.seal({}, preview), false);
  ok(review.seal(owner, preview));
  return { owner, review };
}

function track(plan, apply) {
  const { owner, review } = prepare(plan);
  let candidate = plan.baseline;
  for (const [index, change] of plan.changes.entries()) {
    const ticket = review.begin(owner, plan.scope, candidate, 'write-' + index, change);
    ok(ticket);
    const current = apply(index, change);
    ok(review.settle(owner, ticket, 'applied', current));
    candidate = current.candidate;
    ok(review.inspect(plan.scope, candidate).current);
  }
  const started = review.startCheck(owner, plan.scope, candidate, 'verify', plan.command);
  ok(started);
  return {
    interrupt() {
      review.stop(owner);
    },
    invalidate() {
      review.invalidate(owner);
    },
    finish(result) {
      ok(review.finishCheck(owner, started, result));
      return review.inspect(plan.scope, candidate);
    },
  };
}

function rejectChangedReceipts(plan, receipt) {
  const checks = {
    noTests: { observed: [] },
    skipped: {
      observed: receipt.observed.map((row, i) => (i ? row : { ...row, result: 'skipped' })),
    },
    unrelated: { observed: [{ id: 'passing-unrelated', result: 'passed' }] },
    wrongDirectory: { command: { ...plan.command, directory: 'other' } },
    wrongTool: { command: { ...plan.command, executable: 'other' } },
    isolationChanged: { command: { ...plan.command, isolation: 'other' } },
    incomplete: { complete: false },
    oldCandidate: { candidate: plan.baseline },
    staleOutput: { operation: 'previous' },
  };
  const results = {};
  for (const key of [
    ...Object.keys(checks),
    'uncertain',
    'denied',
    'interrupted',
    'changedDuring',
  ]) {
    const replay = track(plan, (_, change) => ({
      content: change.after,
      candidate: change.expectedCandidate,
      operatorEdits: plan.operatorEdits,
    }));
    if (key === 'interrupted') replay.interrupt();
    if (key === 'changedDuring') replay.invalidate();
    const inspected = replay.finish(
      key === 'uncertain' || key === 'denied' ? key : { ...receipt, ...checks[key] },
    );
    ok(inspected.check !== 'verified');
    results[key] = inspected.check;
  }
  return results;
}

function withholdWrites(plan) {
  const results = [];
  for (const [index, effect] of [
    [0, 'denied'],
    [1, 'denied'],
    [1, 'uncertain'],
    [1, 'conflict'],
  ]) {
    const { owner, review } = prepare(plan);
    let candidate = plan.baseline;
    for (let i = 0; i <= index; i++) {
      const change = plan.changes[i];
      const ticket = review.begin(owner, plan.scope, candidate, 'write-' + i, change);
      ok(ticket);
      if (i === index) {
        ok(review.settle(owner, ticket, effect));
      } else {
        candidate = change.expectedCandidate;
        ok(
          review.settle(owner, ticket, 'applied', {
            candidate,
            content: change.after,
            operatorEdits: plan.operatorEdits,
          }),
        );
      }
    }
    equal(review.begin(owner, plan.scope, candidate, 'extra', plan.changes[index + 1]), undefined);
    equal(review.startCheck(owner, plan.scope, candidate, 'verify', plan.command), undefined);
    const state = review.inspect(plan.scope, candidate);
    ok(state.stopped);
    const effects = state.files.map((file) => file.effect);
    deepEqual(
      effects,
      plan.changes.map((_, i) => (i < index ? 'applied' : i === index ? effect : 'skipped')),
    );
    results.push(effects);
  }
  return results;
}

export async function reviewCorrection(plan, apply, measure) {
  const live = track(plan, apply);
  const measurement = await measure();
  const observed = measurement.observed.flatMap((row) =>
    row.selected.map((name) => ({
      id: row.id + '.' + name,
      result: row.failures.includes(name) ? 'failed' : 'passed',
    })),
  );
  const receipt = {
    candidate: measurement.candidate,
    operation: 'verify',
    command: plan.command,
    exit: measurement.failures ? 1 : 0,
    observed,
    complete: true,
  };
  const state = live.finish(receipt);
  equal(state.check, 'verified');
  deepEqual(state.evidence.observed, observed);
  const applied = state.files.filter((row) => row.effect === 'applied').length;
  equal(applied, plan.changes.length);
  return {
    ...measurement,
    record: {
      check: state.check,
      applied,
      controls: rejectChangedReceipts(plan, receipt),
      withheld: withholdWrites(plan),
    },
  };
}
