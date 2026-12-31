import { assessReview } from '../src/engine/review-admission.js';
import { ReviewPool, type ReviewLease } from '../src/engine/review-pool.js';
import { ReviewDelivery } from '../src/engine/review-delivery.js';

export function group(
  size = 6,
  facts = 1,
  deadline = 5000,
  lanes?: { seats: number; route: (index: number) => string },
  dependencies: Readonly<Record<string, string[]>> = {},
  purpose: 'synthesize' | 'inspect' = 'synthesize',
  {
    evidenceBytes = 2048,
    requests = 2,
    repair = true,
  }: { evidenceBytes?: number; requests?: number; repair?: boolean } = {},
) {
  const positions = Array.from({ length: size }, (_, i) => ({
    id: 'p' + i,
    subject: 's' + i,
    occurrence: 1,
    predicate: 'compare',
    role: 'reader',
    method: 'independent',
    choice: { key: 'inherit' },
    after: dependencies['p' + i] ?? [],
    members: Array.from({ length: facts }, (_, n) => 'm' + i + '-' + n),
  }));
  const members = positions.flatMap((job) => job.members);
  const estimate = {
    requests,
    questions: 0,
    microcents: 10,
    evidenceBytes,
    durationMs: 1,
  };
  const admitted = assessReview(
    {
      operation: 'check',
      objective: 'compare',
      source: 'v1',
      recipient: 'root',
      generation: 1,
      purpose,
      ...(repair ? { replacement: 'p3' } : {}),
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
        attempts: size + Number(repair),
        residents: lanes?.seats ?? (size === 6 ? 2 : 20),
        requests: (size + Number(repair)) * requests + 2,
        questions: 0,
        microcents: 5000,
        evidenceBytes: 500000,
        deadline,
      },
      now: 0,
      preparationMicrocents: 0,
      reviewed: () => true,
      close: { ...estimate, requests: 2 },
      quote: () => ({ scope: 'chat', estimate, permission: {}, validThrough: deadline }),
    },
  );
  if (admitted.state !== 'eligible') throw new Error('Expected eligible comparison');
  const pool = new ReviewPool(
    admitted,
    positions.map((job, i) => ({
      id: job.id,
      branch: 's' + Math.floor(i / 2),
      mayAsk: false,
      route: lanes?.route(i) ?? 'public',
    })),
  );
  const delivery = new ReviewDelivery(pool);
  const window = { now: 1, routes: new Set(['public']), authorized: true };
  const reader = {};
  const revoked = new Set<string>();
  const owner = (lease: ReviewLease) => ({
    reader,
    owner: lease,
    assignment: 1,
    revision: 1,
    expires: 1000,
    contentVersion: 'v1',
    current: () => !revoked.has(lease.position),
  });
  function evidence(lease: ReviewLease) {
    const job = positions.find((row) => row.id === lease.position);
    if (!job) throw new Error('Missing position');
    const observations = job.members.map((member) => ({
      member,
      version: 'v1',
      unit: 'ms',
      value: lease.position === 'p1' ? 12 : 21,
    }));
    return {
      expected: observations.map((item) => ({ ...item, baseline: 21 })),
      report: { observations, verdict: lease.position === 'p1' ? 'different' : 'equal' },
    };
  }
  function take() {
    const lease = pool.claim(window);
    if (!lease) throw new Error('Missing claim');
    return lease;
  }
  return { admitted, pool, delivery, reader, revoked, owner, evidence, take, window, positions };
}
