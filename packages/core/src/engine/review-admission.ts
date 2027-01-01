/** ADR-0278. Pure preflight for a closed, read-only plan. All claims
 * are upper bounds. Preflight never grants a tool or starts work. */
import {
  DELEGATION_MAX_DEPTH,
  ReviewPlanSchema,
  REVIEW_LIMITS as cap,
  type ReviewPlan,
  type ReviewPosition,
} from '@relavium/shared';
import { serialisedByteLength } from './size-bounds.js';

export interface ReviewInventory {
  readonly id: string;
  readonly members: readonly string[];
  readonly bytes: number;
  /** Exact supplied byte sizes in inventory order. */
  readonly sizes: readonly number[];
  readonly current: () => boolean;
}

export interface ReviewAllowance {
  readonly attempts: number;
  readonly residents: number;
  readonly requests: number;
  readonly questions: number;
  readonly evidenceBytes: number;
  readonly microcents: number;
  readonly deadline: number;
}

export interface ReviewEstimate {
  readonly requests: number;
  readonly questions: number;
  readonly evidenceBytes: number;
  readonly microcents: number;
  readonly durationMs: number;
}

/** Isolated resident profile. The ordered prefix of quoted positions
 * stays live from the root down to the immediate parent of every leaf.
 * Captures are simultaneous return slots after unrelated commitments. */
interface Residency {
  readonly leads: readonly string[];
  readonly captures: number;
  readonly maxDepth: number;
}

export interface ReviewCapacity {
  readonly residency?: Residency;
  readonly inventory: ReviewInventory;
  readonly now: number;
  readonly preparationMicrocents: number;
  readonly allowance: ReviewAllowance;
  readonly close: ReviewEstimate;
  /** The host checks operator constraints, assignments, exact consumers,
   * independent join, revision and any explicit contingency together. */
  readonly reviewed: (plan: ReviewPlan, residency?: Residency) => boolean;
  /** The same permission must have a stable identity across aliases. */
  readonly quote: (
    position: ReviewPosition,
    repair: boolean,
  ) =>
    | {
        readonly permission: object;
        readonly scope: 'task' | 'chat' | 'inherited';
        readonly estimate: ReviewEstimate;
        readonly validThrough: number;
      }
    | undefined;
}

function order(plan: ReviewPlan, inventory: ReviewInventory) {
  const domain = new Set(inventory.members);
  if (
    domain.size !== inventory.members.length ||
    domain.size > cap.members ||
    inventory.id !== plan.source ||
    !bounded(inventory.bytes, cap.sourceBytes)
  )
    return;
  const sizes = new Map<string, number>();
  if (inventory.sizes.length !== domain.size) return;
  let total = 0;
  for (const [i, member] of inventory.members.entries()) {
    const bytes = inventory.sizes[i];
    if (bytes === undefined || !bounded(bytes, cap.sourceBytes)) return;
    sizes.set(member, bytes);
    total += bytes;
  }
  if (total !== inventory.bytes) return;
  const index = new Map(plan.positions.map((job) => [job.id, job]));
  if (index.size !== plan.positions.length || (plan.replacement && !index.has(plan.replacement)))
    return;
  const occurrences = new Map<string, Set<number>>();
  const covered = new Set<string>();
  const depths = new Map<string, number>();
  let edges = 0,
    observations = 0;
  for (const job of plan.positions) {
    const key = JSON.stringify([job.subject, job.predicate]);
    const used = occurrences.get(key) ?? new Set<number>();
    if (used.has(job.occurrence)) return;
    used.add(job.occurrence);
    occurrences.set(key, used);
    if (
      new Set(job.members).size !== job.members.length ||
      new Set(job.after).size !== job.after.length
    )
      return;
    observations += job.members.length;
    edges += job.after.length;
    if (observations > cap.observations || edges > cap.edges) return;
    for (const id of job.members) {
      if (!domain.has(id)) return;
      if (!job.when) covered.add(id);
    }
    if (job.when && !job.after.includes(job.when.position)) return;
    // Require topological input. A skipped predicate can never be a
    // prerequisite of an unconditional job in the initial profile.
    let depth = 1;
    for (const id of job.after) {
      const prior = depths.get(id);
      if (prior === undefined || index.get(id)?.when) return;
      depth = Math.max(depth, prior + 1);
    }
    if (depth > cap.depth) return;
    depths.set(job.id, depth);
  }
  if (covered.size !== domain.size) return;
  for (const used of occurrences.values()) if (Math.max(...used) !== used.size) return;
  return {
    sizes,
    observations,
    edges,
    depth: Math.max(0, ...depths.values()),
    replacement: plan.replacement ? index.get(plan.replacement) : undefined,
  };
}

const bounded = (value: number, max = Number.MAX_SAFE_INTEGER) =>
  Number.isSafeInteger(value) && value >= 0 && value <= max;

function validEstimate(estimate: ReviewEstimate) {
  return (
    bounded(estimate.requests, cap.physicalRequests) &&
    bounded(estimate.questions, cap.questions) &&
    bounded(estimate.evidenceBytes, cap.evidenceBytes) &&
    bounded(estimate.microcents) &&
    bounded(estimate.durationMs)
  );
}

function freezePlan(plan: ReviewPlan) {
  for (const job of plan.positions) {
    Object.freeze(job.members);
    Object.freeze(job.choice);
    Object.freeze(job.after);
    if (job.when) Object.freeze(job.when);
    Object.freeze(job);
  }
  Object.freeze(plan.positions);
  return Object.freeze(plan);
}

type Obstacle =
  | 'proposal'
  | 'inventory'
  | 'scope'
  | 'capacity'
  | 'permission'
  | 'budget'
  | 'deadline';
const hold = (reason: Obstacle) => ({ state: 'held', reason }) as const;

function residentPath(plan: ReviewPlan, input: Residency, residents: number) {
  const { leads, captures, maxDepth } = input;
  const depth = leads.length + 1;
  if (
    !bounded(maxDepth, DELEGATION_MAX_DEPTH) ||
    depth < 2 ||
    depth > maxDepth ||
    depth > residents ||
    depth > plan.positions.length ||
    !bounded(captures, cap.positions) ||
    depth > captures ||
    plan.replacement !== undefined
  )
    return;
  // Every lead waits for every descendant. No other wait edge,
  // contingent assignment or blind lead is valid in this profile.
  for (const [index, job] of plan.positions.entries()) {
    if (job.after.length || job.when) return;
    if (index < leads.length) {
      if (leads[index] !== job.id || job.method !== 'inspect') return;
    } else if (job.method !== 'independent') return;
  }
  return Object.freeze({ leads: Object.freeze([...leads]), captures, maxDepth });
}

export function assessReview(value: unknown, host: ReviewCapacity) {
  const size = serialisedByteLength(value);
  if (size === undefined || size > cap.proposalBytes) return hold('proposal');
  const result = ReviewPlanSchema.safeParse(value);
  if (!result.success) return hold('proposal');
  const plan = freezePlan(result.data);
  const { inventory, now, preparationMicrocents } = host;
  const close = { ...host.close };
  const allowance = { ...host.allowance };
  if (!inventory.current()) return hold('inventory');
  const graph = order(plan, inventory);
  const required = host.residency;
  const residency = required && residentPath(plan, required, allowance.residents);
  if (required && !residency) return hold('capacity');
  if (!graph || !(residency ? host.reviewed(plan, residency) : host.reviewed(plan)))
    return hold('scope');
  const jobs = plan.positions.slice();
  if (graph.replacement) jobs.push(graph.replacement);
  if (!bounded(now) || !bounded(allowance.deadline) || now >= allowance.deadline)
    return hold('deadline');
  if (
    !bounded(allowance.attempts, cap.attempts) ||
    jobs.length > allowance.attempts ||
    !bounded(allowance.residents, cap.positions) ||
    (jobs.length > 0 && !allowance.residents) ||
    !bounded(allowance.requests, cap.physicalRequests) ||
    !bounded(allowance.evidenceBytes, cap.evidenceBytes) ||
    !bounded(allowance.questions, cap.questions) ||
    !bounded(allowance.microcents) ||
    !bounded(preparationMicrocents) ||
    !validEstimate(close)
  )
    return hold('capacity');

  const permissions = new Map<object, 'chat' | 'task' | 'inherited'>();
  let { requests, questions, microcents, durationMs, evidenceBytes } = close;
  microcents += preparationMicrocents;
  const reservations: ReviewEstimate[] = [];
  let readBytes = 0;
  let expires = allowance.deadline;
  for (const [index, job] of jobs.entries()) {
    const quote = host.quote(job, index === plan.positions.length);
    if (!quote || !bounded(quote.validThrough)) return hold('permission');
    const prior = permissions.get(quote.permission);
    if (prior === 'task' || (prior && quote.scope === 'task')) return hold('permission');
    permissions.set(quote.permission, quote.scope);
    expires = Math.min(expires, quote.validThrough);
    const e = quote.estimate;
    if (!validEstimate(e) || !e.requests || !e.evidenceBytes || !e.durationMs)
      return hold('capacity');
    if (residency && e.questions) return hold('capacity');
    // Reserve each required read independently. Sharing may reduce
    // actual usage, but losing a shared receipt cannot erase the promise.
    const required = job.members.reduce((sum, id) => sum + (graph.sizes.get(id) ?? 0), 0);
    if (required > e.evidenceBytes) return hold('capacity');
    reservations.push(
      Object.freeze({
        requests: e.requests,
        questions: e.questions,
        evidenceBytes: e.evidenceBytes,
        durationMs: e.durationMs,
        microcents: e.microcents,
      }),
    );
    readBytes += required;
    requests += e.requests;
    questions += e.questions;
    microcents += e.microcents;
    durationMs += e.durationMs;
    evidenceBytes += e.evidenceBytes;
  }
  if (
    requests > allowance.requests ||
    questions > allowance.questions ||
    evidenceBytes > allowance.evidenceBytes
  )
    return hold('capacity');
  if (microcents > allowance.microcents) return hold('budget');
  // Deliberately conservative until the host can prove overlap.
  if (now + durationMs >= expires) return hold('deadline');
  if (!inventory.current()) return hold('inventory');
  // Review, quote and even the final inventory check can refresh
  // the host limits synchronously. Never issue a stale reservation.
  const current = host.allowance;
  const closing = host.close;
  const path = host.residency;
  if (
    current.attempts !== allowance.attempts ||
    current.residents !== allowance.residents ||
    current.requests !== allowance.requests ||
    current.questions !== allowance.questions ||
    current.evidenceBytes !== allowance.evidenceBytes ||
    current.microcents !== allowance.microcents ||
    current.deadline !== allowance.deadline ||
    host.preparationMicrocents !== preparationMicrocents ||
    closing.durationMs !== close.durationMs ||
    closing.questions !== close.questions ||
    closing.requests !== close.requests ||
    closing.microcents !== close.microcents ||
    closing.evidenceBytes !== close.evidenceBytes ||
    path?.captures !== residency?.captures ||
    path?.maxDepth !== residency?.maxDepth ||
    path?.leads.length !== residency?.leads.length ||
    residency?.leads.some((id, index) => path?.leads[index] !== id)
  )
    return hold('capacity');
  if (!jobs.length) return { state: 'empty', plan } as const;
  return {
    state: 'eligible',
    plan,
    residency,
    start: now,
    expires,
    reservations: Object.freeze(reservations),
    summary: Object.freeze({
      positions: plan.positions.length,
      attempts: jobs.length,
      residents: Math.min(
        plan.positions.length,
        allowance.residents,
        residency?.captures ?? cap.positions,
      ),
      physicalRequests: requests,
      questions,
      preparationMicrocents,
      microcents,
      evidenceBytes,
      durationMs,
      readBytes,
      observations: graph.observations,
      receiptCapacity: graph.observations + (graph.replacement?.members.length ?? 0),
      edges: graph.edges,
      depth: graph.depth,
    }),
  } as const;
}
