/** ADR-0241. Pure ordering for one foreground operation. Time, real
 * reservations, account checks, evidence and cancellation belong to
 * the host. No promise, clock, provider or retained report lives here. */
import {
  ADAPTIVE_LIMITS as cap,
  AdaptiveOperationSchema,
  byCodeUnit,
  isAdaptiveReadPath,
  type AdaptiveJobState,
  type AdaptiveJobView,
  type AdaptiveObservation,
  type AdaptiveOperation,
  type AdaptivePlan,
  type AdaptiveStage,
  type AdaptiveStatus,
  type AdaptiveTask,
  type WorkerChoice,
} from '@relavium/shared';
import { linkedWorkflowAction } from '../tools/adaptive-workflow.js';

// Keep capacity for the planner, synthesis and final handoff. The same
// reserve bounds the advice shown to the active planner.
const plannerRequestReserve = 3;
export const workerRequestReserve = plannerRequestReserve + 1;

export interface AdaptiveAssignment {
  readonly id: string;
  readonly role: AdaptiveStage;
  readonly instruction: string;
  readonly reason: string;
  readonly choice: WorkerChoice;
  readonly inputs: AdaptiveTask['inputs'];
  readonly tools: AdaptiveTask['tools'];
  readonly dependsOn: readonly string[];
  readonly covers: readonly string[];
  readonly optional: boolean;
  readonly continueFrom?: { readonly id: string; readonly attempt: number } | undefined;
}

export interface AdaptiveAttempt {
  readonly assignment: AdaptiveAssignment;
  readonly revision: number;
  readonly attempt: number;
  readonly answer?: string;
}

type Pending = Extract<
  AdaptiveOperation,
  { action: 'follow' | 'preview' | 'start' | 'revise' | 'repair' | 'answer' | 'join' }
>;
export interface AdaptiveAdmission {
  /** The caller rechecks the whole affected set synchronously at commit. */
  readonly authorize: (operation: Pending, assignments: readonly AdaptiveAssignment[]) => boolean;
  /** A fixed, value-free local refusal is a decision too. */
  readonly withheld?: string;
  readonly reviewedRepair?: boolean;
  readonly reviewedChoices?: boolean;
  readonly reviewedOmissions?: readonly string[];
  readonly verifiedEmpty?: boolean;
}
export type AdaptiveSettlement =
  | { readonly state: 'usable'; readonly bytes: number }
  | { readonly state: 'question'; readonly question: string }
  | { readonly state: 'failed' | 'unknown' | 'cancelled' | 'stale'; readonly reason: string };

interface Job {
  readonly assignment: AdaptiveAssignment;
  readonly revision: number;
  attempt: number;
  state: AdaptiveJobState;
  reason?: string;
  question?: string;
  answer?: string;
}
type Decision = { readonly accepted: true } | { readonly accepted: false; readonly reason: string };
export type AdaptiveDecision = Decision & { readonly replayed?: true; readonly revision: number };
const frozenSource =
  'An approved synthesis source changed. Start a new review with current inputs.';
const yes = { accepted: true } as const;
const refuse = (reason: string): Decision => ({ accepted: false, reason });
const terminal = (status: AdaptiveStatus) =>
  status !== 'planning' && status !== 'active' && status !== 'paused' && status !== 'settling';
const matches = (a: WorkerChoice, b: WorkerChoice) => a.key === b.key && a.effort === b.effort;

function freeze<T>(value: T): T {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    for (const item of Object.values(value)) freeze(item);
    Object.freeze(value);
  }
  return value;
}

// A cancellation before the first claim leaves the earlier history intact.
// An uncertain send still owns exactly the earlier conversation. A
// reviewed repair creates a new attempt even when its job ID is reused.
function sourceKey(id: string, attempt: number) {
  return JSON.stringify([id, attempt]);
}
function reservedSource(job: Job) {
  if (job.state === 'cancelled' && job.attempt === 0) return;
  const source = job.assignment.continueFrom;
  return source && sourceKey(source.id, source.attempt);
}

function pending(assignment: AdaptiveAssignment, revision: number, previous?: Job): Job {
  return {
    assignment: freeze(assignment),
    revision,
    state: 'queued',
    attempt: previous?.attempt ?? 0,
  };
}
function scout(plan: AdaptivePlan): AdaptiveAssignment {
  return { id: 'scout', role: 'scout', ...plan.scout, dependsOn: [], covers: [], optional: false };
}
/** Keep a fixed projection within the same input and tool limits as a live job. */
export function validAdaptiveInputs(task: AdaptiveAssignment): boolean {
  const refs = new Set(task.inputs.map((item) => item.id));
  const tools = new Set(task.tools);
  return (
    refs.size === task.inputs.length &&
    new Set(task.inputs.map((item) => item.path)).size === task.inputs.length &&
    tools.size === task.tools.length &&
    task.inputs.every(
      ({ path, kind }) => isAdaptiveReadPath(path) && (path !== '.' || kind === 'directory'),
    ) &&
    task.inputs.every((input) =>
      input.kind === 'file'
        ? tools.has('read_file')
        : task.tools.some((tool) => tool !== 'read_file'),
    )
  );
}
// Labels and prose are supplied by the planner. A held read scope
// stays held even after relabelling it or selecting another deployment.
function overlaps(left: AdaptiveAssignment, right: AdaptiveAssignment) {
  const normalized = (path: string) => path.normalize('NFKC').toLowerCase();
  return left.inputs.some((a) =>
    right.inputs.some((b) => {
      const x = normalized(a.path);
      const y = normalized(b.path);
      return (
        x === y ||
        (a.kind === 'directory' && (x === '.' || y.startsWith(x + '/'))) ||
        (b.kind === 'directory' && (y === '.' || x.startsWith(y + '/')))
      );
    }),
  );
}
function contained(source: AdaptiveAssignment, next: AdaptiveAssignment) {
  return next.inputs.every((input) =>
    source.inputs.some(
      (prior) =>
        (prior.path === input.path && prior.kind === input.kind) ||
        (prior.kind === 'directory' &&
          (prior.path === '.' || input.path.startsWith(prior.path + '/'))),
    ),
  );
}
// Both admission and forecasting count edges in the whole graph, including
// jobs that depend on discovery alongside an earlier review.
function dependencyFanOut(jobs: ReadonlyMap<string, Job>) {
  const fanOut = new Map<string, number>();
  for (const { assignment } of jobs.values()) {
    for (const dep of assignment.dependsOn) fanOut.set(dep, (fanOut.get(dep) ?? 0) + 1);
  }
  return fanOut;
}
function validGraph(jobs: ReadonlyMap<string, Job>, reserveJoin: boolean): boolean {
  for (const [dep, count] of dependencyFanOut(jobs)) {
    // Synthesis consumes every usable review, including intermediates.
    const reserved = reserveJoin && dep !== 'scout';
    if (!jobs.has(dep) || count + Number(reserved) > cap.fanOut) return false;
  }
  const depths = new Map<string, number>();
  function depth(id: string): number {
    const existing = depths.get(id);
    if (existing !== undefined) return existing;
    depths.set(id, Infinity);
    const task = jobs.get(id);
    if (!task) return Infinity;
    const value = 1 + Math.max(0, ...task.assignment.dependsOn.map(depth));
    depths.set(id, value);
    return value;
  }
  return [...jobs.keys()].every((id) => depth(id) <= cap.depth - Number(reserveJoin));
}
function coversSame(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((id) => b.includes(id));
}

export class AdaptiveRun {
  readonly #run: string;
  readonly #deadline: number;
  readonly #concurrency: number;
  readonly #ops = new Map<string, { wire: string; decision: AdaptiveDecision }>();
  readonly #requests = new Map<number, number>();
  readonly #running = new Map<AdaptiveAttempt, Job>();
  readonly #repaired = new Set<string>();
  #jobs = new Map<string, Job>();
  readonly #linked: AdaptiveAssignment | undefined;
  #plan: AdaptivePlan | undefined;
  #revision = 0;
  #sequence = 0;
  #now: number;
  #observation: object | undefined;
  #reply: object | undefined;
  #total = 0;
  #retries = 0;
  #bytes = 0;
  #rejections = 0;
  #invalid = 0;
  #partial = false;
  #phase: AdaptiveStatus = 'planning';
  #ending: 'cancelled' | 'interrupted' | 'failed' | undefined;

  constructor(
    run: string,
    started: number,
    limits: { durationMs?: number; concurrency?: number; linked?: AdaptiveAssignment } = {},
  ) {
    const { durationMs = cap.defaultMs, concurrency = cap.concurrent } = limits;
    if (
      !/^adaptive-[0-9a-f]{32}$/u.test(run) ||
      !Number.isFinite(started) ||
      !Number.isSafeInteger(durationMs) ||
      durationMs <= 0 ||
      durationMs > cap.maximumMs ||
      !Number.isSafeInteger(concurrency) ||
      concurrency < 1 ||
      concurrency > cap.concurrent
    )
      throw new RangeError('Invalid workflow limits');
    this.#linked = limits.linked;
    this.#run = run;
    this.#concurrency = concurrency;
    this.#now = started;
    this.#deadline = started + durationMs;
  }
  get plan() {
    return this.#plan;
  }
  // No join can proceed without discovery or the one linked reviewer.
  // The turn can explain a skipped question without reopening the run.
  get skippedFinal() {
    return (
      this.#phase === 'failed' && this.#jobs.get(this.#linked?.id ?? 'scout')?.state === 'skipped'
    );
  }
  get terminal() {
    return terminal(this.#phase);
  }
  /** Keep the last operation available for the observation of a
   * separately scheduled final result. Waiting does not consume it. */
  get waitingForFinal() {
    const last = this.#jobs.get(this.#linked?.id ?? 'synthesis');
    return (
      this.#phase === 'active' &&
      this.#ops.size + this.#invalid === cap.operations - 1 &&
      (last?.state === 'queued' || last?.state === 'running')
    );
  }
  get sequence() {
    return this.#sequence;
  }
  /** A suggestion for the next action, without consuming a slot or an ID. */
  nextOperation() {
    let index = this.#ops.size + 1;
    while (this.#ops.has('step' + String(index))) index++;
    return 'step' + String(index);
  }
  get revision() {
    return this.#revision;
  }
  get running() {
    return [...this.#running.keys()];
  }

  /** Estimate the next optional revision from admissions, including reservations
   * that never reached the provider. Never promise capacity over unfinished work.
   * Each actual operation and request still goes through normal admission. */
  nextReviewBudget() {
    if (
      this.#phase !== 'active' ||
      this.#linked ||
      !this.#plan ||
      this.#running.size ||
      this.#jobs.has('synthesis') ||
      [...this.#jobs.values()].some((job) => job.state !== 'usable')
    )
      return;
    const synthesis = Number(!!this.#plan.synthesis);
    const taskSlots = cap.tasks - this.#jobs.size - synthesis;
    if (taskSlots < 1) return { limitedBy: 'tasks' } as const;
    const revisions = cap.revisions - this.#revision - synthesis;
    if (revisions < 1) return { limitedBy: 'revisions' } as const;
    // Revise, observe, join and an observation after any synthesis.
    const operations = cap.operations - this.#ops.size - this.#invalid - (3 + synthesis);
    if (operations < 0) return { limitedBy: 'operations' } as const;
    // The planner must still be able to request the revision on the old
    // counter. On the fresh one allow an observation before the join.
    const current = this.#requests.get(this.#revision) ?? 0;
    const oneRead = 2; // one tool round and one report
    const available = cap.requests - this.#total - 2 - workerRequestReserve;
    if (current + plannerRequestReserve >= cap.perRevision || available < oneRead)
      return { limitedBy: 'requests' } as const;
    // A single repair also needs a decision and observation. Do not
    // count it as a second reviewer or waive separate approval.
    const repair = 2 + oneRead;
    const oneReadRepairIncluded =
      revisions > 1 &&
      operations >= 2 &&
      this.#repaired.size < cap.repairs &&
      available >= oneRead + repair;
    const workerRequests = Math.min(
      cap.perRevision - workerRequestReserve - 1,
      available - (oneReadRepairIncluded ? repair : 0),
    );
    // workerRequests assumes a single observation. Separate completions
    // can each need a planner request AND an operation. Add back that
    // first observation when sizing a wave with one per reviewer.
    const maxOneReadWave = Math.min(
      this.#concurrency,
      taskSlots,
      operations + 1 - (oneReadRepairIncluded ? 2 : 0),
      Math.floor((workerRequests + 1) / (oneRead + 1)),
    );
    // A full scout can still leave room for checks of earlier reviews.
    const scoutEdgesRemaining = cap.fanOut - (dependencyFanOut(this.#jobs).get('scout') ?? 0);
    return { workerRequests, maxOneReadWave, scoutEdgesRemaining, oneReadRepairIncluded } as const;
  }
  #tick(now: number) {
    if (!Number.isFinite(now) || now < this.#now || now >= this.#deadline) this.stop('interrupted');
    this.#now = Math.max(this.#now, Number.isFinite(now) ? now : this.#deadline);
    return !this.terminal && !this.#ending;
  }

  // Physical retries reuse the same request identity. The outer chain
  // owns retry classification and timing. Reserve synthesis, a pending observation
  // and the root reply before spending a branch's last slot.
  readonly #sent = new WeakMap<object, number>();
  #admitFinalRequest(owner: 'observation' | 'reply', logical: object, now: number): boolean {
    if (
      (this.#phase !== 'complete' &&
        this.#phase !== 'partial' &&
        !(owner === 'reply' && this.skippedFinal)) ||
      now >= this.#deadline ||
      !Number.isFinite(now) ||
      now !== this.#now ||
      (owner === 'observation' &&
        (this.#reply || (this.#observation && this.#observation !== logical))) ||
      (owner === 'reply' &&
        (logical === this.#observation || (this.#reply && this.#reply !== logical)))
    )
      return false;
    if (owner === 'observation') this.#observation = logical;
    else this.#reply = logical;
    return true;
  }
  request(
    now: number,
    logical: object,
    owner: 'planner' | 'observation' | 'reply' | AdaptiveAttempt,
  ): boolean {
    const active = this.#tick(now);
    if (owner === 'reply' || owner === 'observation') {
      if (!this.#admitFinalRequest(owner, logical, now)) return false;
    } else if (!active) return false;
    const task = typeof owner === 'string' ? undefined : owner;
    if (task && !this.current(task)) return false;
    const revision = task?.revision ?? Math.max(this.#revision, 1);
    const count = this.#requests.get(revision) ?? 0;
    const sent = this.#sent.get(logical) ?? 0;
    const resolveReserve = () => {
      if (owner === 'reply') return 0;
      if (owner === 'observation') return 1;
      if (task?.assignment.role === 'synthesis') return 2;
      if (task) return workerRequestReserve;
      return plannerRequestReserve;
    };
    const reserve = resolveReserve();
    if (
      count + reserve >= cap.perRevision ||
      this.#total + reserve >= cap.requests ||
      sent >= 2 ||
      (sent > 0 && this.#retries >= cap.retries)
    )
      return false;
    this.#sent.set(logical, sent + 1);
    if (sent) this.#retries++;
    this.#total++;
    this.#requests.set(revision, count + 1);
    return true;
  }

  /** A pure inspection for the host decision surface. Stop before the
   * compare-and-apply point. The actual decision repeats all checks. */
  proposal(
    op: AdaptiveOperation,
    verifiedEmpty = false,
  ): readonly AdaptiveAssignment[] | undefined {
    if (
      this.terminal ||
      this.#ending ||
      this.#ops.has(op.operation) ||
      this.#ops.size + this.#invalid >= cap.operations ||
      op.action === 'stop' ||
      op.action === 'observe' ||
      op.action === 'lookup' ||
      op.action === 'skip' ||
      op.action === 'resume' ||
      op.action === 'pause'
    )
      return;
    const parsed = AdaptiveOperationSchema.safeParse(op);
    if (!parsed.success) return;
    if (this.#linked && !linkedWorkflowAction(parsed.data.action)) return;
    let proposal: readonly AdaptiveAssignment[] | undefined;
    this.#apply(freeze(parsed.data), {
      reviewedRepair: true,
      reviewedChoices: true,
      verifiedEmpty,
      ...(op.action === 'join' ? { reviewedOmissions: op.omissions } : {}),
      authorize: (_op, assignments) => {
        proposal = freeze(assignments);
        return false;
      },
    });
    return proposal;
  }

  /** The replay table is bounded by the operation limit. An operation
   * replay never allocates a second job, question answer or revision. */
  decide(raw: unknown, now: number, admission: AdaptiveAdmission): AdaptiveDecision {
    const result = AdaptiveOperationSchema.safeParse(raw);
    const active = this.#tick(now);
    const finalRead =
      !active &&
      (this.#phase === 'complete' || this.#phase === 'partial') &&
      now === this.#now &&
      now < this.#deadline &&
      result.data?.action === 'observe';
    if (!active && !finalRead)
      return { accepted: false, reason: 'Workflow closed.', revision: this.#revision };
    if (!result.success) return this.reject('Use the offered action and fields.');
    const op = freeze(result.data);
    if (this.#linked && !linkedWorkflowAction(op.action))
      return {
        accepted: false,
        reason: 'Only the selected assignment is authorized.',
        revision: this.#revision,
      };
    const wire = JSON.stringify(op);
    const old = this.#ops.get(op.operation);
    if (old)
      return old.wire === wire
        ? { ...old.decision, replayed: true }
        : this.reject('Operation ID already used.');
    if (this.#ops.size + this.#invalid >= cap.operations) {
      this.stop('failed');
      return { accepted: false, reason: 'Operation limit reached.', revision: this.#revision };
    }
    const outcome =
      admission.withheld !== undefined ? refuse(admission.withheld) : this.#apply(op, admission);
    const decision = Object.freeze({ ...outcome, revision: this.#revision });
    this.#ops.set(op.operation, { wire, decision });
    if (decision.accepted) this.#rejections = 0;
    else if (++this.#rejections >= 3) this.stop('failed');
    return decision;
  }

  reject(reason: string): AdaptiveDecision {
    this.#invalid++;
    if (this.#invalid + this.#ops.size > cap.operations || ++this.#rejections >= 3)
      this.stop('failed');
    return { accepted: false, reason, revision: this.#revision };
  }

  #apply(op: AdaptiveOperation, host: AdaptiveAdmission): Decision {
    if ('run' in op && (op.run !== this.#run || op.base !== this.#revision))
      return refuse('Refresh the run and revision.');
    if (
      op.action === 'lookup' ||
      op.action === 'observe' ||
      op.action === 'stop' ||
      op.action === 'pause' ||
      op.action === 'resume'
    )
      return this.#control(op);
    if (this.#phase === 'paused') return refuse('Resume before changing the plan.');
    if (
      this.#revision >= cap.revisions &&
      op.action !== 'skip' &&
      !(op.action === 'join' && !this.#plan?.synthesis)
    )
      return refuse('Revision limit reached.');
    if (op.action === 'follow') return this.#follow(op, host);
    if (op.action === 'preview' || op.action === 'start') return this.#start(op, host);
    const plan = this.#plan;
    if (!plan) return refuse('Start with a scout.');
    if (op.action === 'join') return this.#join(op, plan, host);
    if (op.action === 'revise') return this.#revise(op, plan, host);
    const job = this.#jobs.get(op.id);
    if (!job || job.attempt !== op.attempt) return refuse('Refresh the task and attempt.');
    if (op.action === 'repair') return this.#repair(op, job, host);
    return this.#answer(op, job, host);
  }
  #control(
    op: Extract<AdaptiveOperation, { action: 'lookup' | 'observe' | 'stop' | 'pause' | 'resume' }>,
  ): Decision {
    if (op.action === 'lookup') return this.#plan ? yes : refuse('Start discovery first.');
    if (op.action === 'observe')
      return op.after <= this.#sequence ? yes : refuse('Use the last observed sequence.');
    if (op.action === 'stop') {
      if (!op.id) {
        this.stop('cancelled');
        return yes;
      }
      return this.cancel(op.id) ? yes : refuse('Task is not pending.');
    }
    return this.pause(op.action === 'pause') ? yes : refuse('The requested state is already set.');
  }
  #follow(op: Extract<AdaptiveOperation, { action: 'follow' }>, host: AdaptiveAdmission): Decision {
    const job = this.#linked;
    if (
      !job ||
      this.#plan ||
      job.dependsOn.length ||
      job.continueFrom ||
      job.optional ||
      !['review', 'verify'].includes(job.role) ||
      !validAdaptiveInputs(job)
    )
      return refuse('Select an eligible reviewer in Activity.');
    const decision = this.#commit(op, [job], host);
    if (decision.accepted)
      this.#plan = freeze({
        goal: job.instruction,
        required: job.covers.map((id) => ({ id, deliverable: job.instruction })),
        scout: {
          instruction: job.instruction,
          reason: job.reason,
          tools: job.tools,
          inputs: job.inputs,
          choice: job.choice,
        },
        reviewers: [job.choice],
      });
    return decision;
  }

  #start(
    op: Extract<AdaptiveOperation, { action: 'preview' | 'start' }>,
    host: AdaptiveAdmission,
  ): Decision {
    if (this.#plan) return refuse('Only one start is allowed.');
    const ids = new Set(op.plan.required.map((item) => item.id));
    const first = scout(op.plan);
    if (ids.size !== op.plan.required.length || !validAdaptiveInputs(first))
      return refuse('Use unique coverage IDs, input IDs and paths with matching read tools.');
    if (op.action === 'preview')
      return host.authorize(op, [first]) ? yes : refuse('Review inputs and recipients.');
    const decision = this.#commit(op, [first], host);
    if (decision.accepted) this.#plan = op.plan;
    return decision;
  }

  #revise(
    op: Extract<AdaptiveOperation, { action: 'revise' }>,
    plan: AdaptivePlan,
    host: AdaptiveAdmission,
  ): Decision {
    if (this.#jobs.get('scout')?.state !== 'usable')
      return refuse('Wait for usable discovery evidence.');
    if (this.#jobs.has('synthesis')) return refuse('Synthesis has already been admitted.');
    const ids = new Set<string>();
    const incoming: AdaptiveAssignment[] = [];
    const reviewers = [...plan.reviewers];
    for (const task of op.tasks) {
      const entry = { ...task, optional: task.optional ?? false };
      const checked = this.#checkRevision(entry, ids, plan, reviewers, host);
      if (!checked.accepted) return checked;
      incoming.push(entry);
    }
    if (
      this.#jobs.size + incoming.filter((task) => !this.#jobs.has(task.id)).length >
      cap.tasks - (plan.synthesis ? 1 : 0)
    )
      return refuse('Keep room for the final result.');
    const change = this.#commit(op, incoming, host);
    if (change.accepted && reviewers.length !== plan.reviewers.length)
      this.#plan = freeze({ ...plan, reviewers });
    return change;
  }

  #checkRevision(
    entry: AdaptiveAssignment,
    ids: Set<string>,
    plan: AdaptivePlan,
    reviewers: WorkerChoice[],
    host: AdaptiveAdmission,
  ): Decision {
    const prior = this.#jobs.get(entry.id);
    if (
      entry.id === 'scout' ||
      entry.id === 'synthesis' ||
      ids.has(entry.id) ||
      (prior && (prior.attempt !== 0 || (prior.state !== 'queued' && prior.state !== 'blocked')))
    )
      return refuse('Use distinct IDs and edit only pending jobs.');
    ids.add(entry.id);
    const work = this.#checkCoverage(entry, plan);
    if (!work.accepted) return work;
    if (!reviewers.some((choice) => matches(choice, entry.choice))) {
      if (!host.reviewedChoices || reviewers.length >= 8)
        return refuse('Review a compatible recipient and effort first.');
      reviewers.push(entry.choice);
    }
    if (
      prior &&
      !prior.assignment.optional &&
      (entry.optional || !prior.assignment.covers.every((id) => entry.covers.includes(id)))
    )
      return refuse('Keep required work and coverage.');
    return this.#checkContinuation(entry);
  }
  #checkCoverage(entry: AdaptiveAssignment, plan: AdaptivePlan): Decision {
    if (!validAdaptiveInputs(entry))
      return refuse(
        'Use distinct input IDs and paths within a task. Files need read_file. Directories need a directory tool.',
      );
    if (!entry.dependsOn.length)
      return refuse(
        'Each task must depend on scout or an earlier job. Include its ID in dependsOn.',
      );
    if (entry.covers.some((id) => !plan.required.some((item) => item.id === id)))
      return refuse(
        'Use exact IDs from information.requiredIds in covers. File paths belong in inputs.',
      );
    if (!entry.optional && !entry.covers.length)
      return refuse(
        'Each required task needs at least one ID in covers. Reuse a required ID across tasks when they contribute to the same result. Use project-relative paths from discovery.',
      );
    if (
      [...this.#jobs.values()].some(
        (other) =>
          other.assignment.role !== 'scout' &&
          (['unknown', 'cancelled', 'failed', 'skipped', 'stale', 'question'].includes(
            other.state,
          ) ||
            (other.attempt > 0 && ['queued', 'blocked'].includes(other.state))) &&
          overlaps(other.assignment, entry),
      )
    )
      return refuse('Resolve the held assignment before proposing overlapping work.');
    return yes;
  }
  #checkContinuation(entry: AdaptiveAssignment): Decision {
    if (entry.continueFrom) {
      const source = this.#jobs.get(entry.continueFrom.id);
      if (
        source?.state !== 'usable' ||
        source.attempt !== entry.continueFrom.attempt ||
        !entry.dependsOn.includes(source.assignment.id) ||
        !matches(source.assignment.choice, entry.choice) ||
        source.assignment.role !== entry.role ||
        !contained(source.assignment, entry) ||
        entry.tools.some((tool) => !source.assignment.tools.includes(tool))
      )
        return refuse('Review the exact completed agent and its read permissions.');
    }
    return yes;
  }
  #repair(
    op: Extract<AdaptiveOperation, { action: 'repair' }>,
    job: Job,
    host: AdaptiveAdmission,
  ): Decision {
    // Joining freezes the exact source set. A replacement for this
    // synthesis would wait forever for a review we can no longer edit.
    if (
      job.assignment.role === 'synthesis' &&
      job.assignment.dependsOn.some((id) => this.#jobs.get(id)?.state !== 'usable')
    )
      return refuse(frozenSource);
    if (
      (this.#jobs.has('synthesis') && op.id !== 'synthesis') ||
      !host.reviewedRepair ||
      !['failed', 'stale'].includes(job.state) ||
      this.#repaired.has(op.id) ||
      this.#repaired.size >= cap.repairs
    )
      return refuse('This attempt cannot be retried. Check Activity.');
    const source = job.assignment.continueFrom;
    if (source && this.#jobs.get(source.id)?.attempt !== source.attempt)
      return refuse('Earlier reviewer evidence changed. Review the remaining gaps.');
    const decision = this.#commit(
      op,
      [{ ...job.assignment, instruction: op.instruction, reason: op.reason }],
      host,
    );
    if (decision.accepted) this.#repaired.add(op.id);
    return decision;
  }

  #answer(
    op: Extract<AdaptiveOperation, { action: 'skip' | 'answer' }>,
    job: Job,
    host: AdaptiveAdmission,
  ): Decision {
    if (job.state !== 'question' || job.question !== op.question)
      return refuse('Question no longer current.');
    if (op.action === 'skip') {
      job.state = 'skipped';
      delete job.question;
      if (this.#linked || job.assignment.role === 'scout') {
        job.reason = 'Question skipped. No report.';
        this.#phase = 'failed';
      }
      this.#changed();
      return yes;
    }
    return this.#commit(op, [job.assignment], host, op.answer);
  }

  #nextAssignments(op: Pending, assignments: readonly AdaptiveAssignment[], answer?: string) {
    const next = new Map(this.#jobs);
    let changed = false;
    for (const task of assignments) {
      const prior = next.get(task.id);
      if (
        op.action === 'revise' &&
        (prior?.state === 'queued' || prior?.state === 'blocked') &&
        JSON.stringify(prior.assignment) === JSON.stringify(task)
      )
        continue;
      changed = true;
      const job = pending(task, this.#revision + 1, prior);
      if (answer) job.answer = answer;
      next.set(task.id, job);
    }
    return { next, changed };
  }
  #commit(
    op: Pending,
    assignments: readonly AdaptiveAssignment[],
    host: AdaptiveAdmission,
    answer?: string,
  ): Decision {
    if (
      (this.#linked || assignments.some((task) => task.role === 'synthesis')) &&
      this.#ops.size + this.#invalid >= cap.operations - 1
    )
      return refuse('Leave one operation for the final observation.');
    const { next, changed } = this.#nextAssignments(op, assignments, answer);
    const continued = new Set<string>();
    for (const job of next.values()) {
      const source = reservedSource(job);
      if (source && continued.has(source)) return refuse('Continue from the latest assignment.');
      if (source) continued.add(source);
    }
    if ([...this.#running.values()].some((job) => next.get(job.assignment.id) !== job))
      return refuse('Wait for affected attempts to settle.');
    if (!changed) return refuse('No changes to apply.');
    const reserveJoin = !!this.#plan?.synthesis && !next.has('synthesis');
    if (reserveJoin && this.#revision + 1 >= cap.revisions)
      return refuse('Keep a revision available for synthesis.');
    if (next.size > cap.tasks || !validGraph(next, reserveJoin))
      return refuse('Resolve dependencies, cycles, depth or fan-out.');
    const sequence = this.#sequence;
    if (
      !host.authorize(op, Object.freeze(assignments)) ||
      sequence !== this.#sequence ||
      this.#ending
    )
      return refuse('Review current permissions, limits and inputs.');
    this.#jobs = next;
    this.#revision++;
    this.#phase = 'active';
    this.#changed();
    return yes;
  }

  #gaps() {
    const covered = new Set<string>();
    const missing: string[] = [];
    for (const { assignment, state } of this.#jobs.values()) {
      if (assignment.role === 'synthesis') continue;
      if (state === 'usable') for (const id of assignment.covers) covered.add(id);
      else if (!assignment.optional) missing.push('job:' + assignment.id);
    }
    for (const item of this.#plan?.required ?? [])
      if (!covered.has(item.id)) missing.push('required:' + item.id);
    return missing.sort(byCodeUnit);
  }

  #join(
    op: Extract<AdaptiveOperation, { action: 'join' }>,
    plan: AdaptivePlan,
    host: AdaptiveAdmission,
  ): Decision {
    if (
      this.#running.size ||
      [...this.#jobs.values()].some((job) => ['queued', 'question'].includes(job.state))
    )
      return refuse('Wait for pending work or stop the affected branch.');
    if (this.#jobs.has('synthesis'))
      return refuse('Inspect the existing synthesis before a repair.');
    if (this.#jobs.get('scout')?.state !== 'usable') return refuse('No usable discovery evidence.');
    const sources = [...this.#jobs.values()]
      .filter((job) => job.state === 'usable' && job.assignment.role !== 'scout')
      .map((job) => job.assignment.id)
      .sort(byCodeUnit);
    const empty = this.#jobs.size === 1 && host.verifiedEmpty;
    if (!sources.length && !empty)
      return refuse('No usable reviews. Verify discovery or repair a branch.');
    const gaps = empty ? [] : this.#gaps();
    if (!coversSame(gaps, op.omissions) || !coversSame(gaps, host.reviewedOmissions ?? []))
      return refuse('Review the exact gaps before a partial result.');
    const partial = gaps.length > 0;
    if (!plan.synthesis || empty) {
      const sequence = this.#sequence;
      if (!host.authorize(op, []) || sequence !== this.#sequence || this.#ending)
        return refuse('Recheck inputs and recipients.');
      this.#phase = partial ? 'partial' : 'complete';
      this.#sequence++;
      return yes;
    }
    const decision = this.#commit(
      op,
      [
        {
          id: 'synthesis',
          role: 'synthesis',
          instruction: plan.goal,
          reason: 'Reconcile the accepted evidence.',
          choice: plan.synthesis,
          dependsOn: sources,
          inputs: [],
          tools: [],
          covers: [],
          optional: false,
        },
      ],
      host,
    );
    if (decision.accepted) this.#partial = partial;
    return decision;
  }

  #changed() {
    this.#sequence++;
    for (const job of this.#jobs.values()) {
      if (job.state !== 'queued' && job.state !== 'blocked') continue;
      const source = job.assignment.continueFrom;
      job.state =
        job.assignment.dependsOn.every((id) => this.#jobs.get(id)?.state === 'usable') &&
        (!source || this.#jobs.get(source.id)?.attempt === source.attempt)
          ? 'queued'
          : 'blocked';
    }
  }

  pause(paused: boolean) {
    if (this.#phase !== (paused ? 'active' : 'paused')) return false;
    const last = this.#jobs.get(this.#linked?.id ?? 'synthesis');
    const phaseAfterSettlement = () => {
      if (paused) return 'paused';
      if (last?.state === 'usable') {
        if (this.#partial) return 'partial';
        return 'complete';
      }
      return 'active';
    };
    this.#phase = phaseAfterSettlement();
    this.#sequence++;
    return true;
  }

  claim(
    now: number,
    available: (assignment: AdaptiveAssignment) => boolean = () => true,
  ): AdaptiveAttempt | undefined {
    if (!this.#tick(now) || this.#phase !== 'active' || this.#running.size >= this.#concurrency)
      return;
    const sequence = this.#sequence;
    for (const job of this.#jobs.values()) {
      if (job.state !== 'queued' || !available(job.assignment)) continue;
      if (this.#sequence !== sequence) return;
      job.state = 'running';
      const token = Object.freeze({
        assignment: job.assignment,
        revision: job.revision,
        attempt: ++job.attempt,
        ...(job.answer ? { answer: job.answer } : {}),
      });
      this.#running.set(token, job);
      this.#sequence++;
      return token;
    }
    return undefined;
  }

  current(token: AdaptiveAttempt): boolean {
    return !this.#ending && this.#running.get(token)?.state === 'running';
  }
  #recordEvidence(job: Job, bytes: number) {
    if (
      !Number.isSafeInteger(bytes) ||
      bytes <= 0 ||
      bytes > cap.perTaskBytes ||
      bytes + this.#bytes > cap.evidenceBytes
    ) {
      job.state = 'failed';
      job.reason = 'Missing or oversized evidence.';
    } else {
      this.#bytes += bytes;
      job.state = 'usable';
      if (this.#phase !== 'paused' && (this.#linked || job.assignment.role === 'synthesis'))
        this.#phase = this.#partial ? 'partial' : 'complete';
    }
  }
  #recordQuestion(job: Job, question: string) {
    if (
      job.assignment.role === 'synthesis' ||
      job.answer ||
      !/^[a-z][a-z0-9_-]{0,39}$/u.test(question)
    ) {
      job.state = 'failed';
      job.reason = 'Question unavailable.';
    } else {
      job.state = 'question';
      job.question = question;
    }
  }
  settle(token: AdaptiveAttempt, result: AdaptiveSettlement, now: number): boolean {
    const job = this.#running.get(token);
    if (!job) return false;
    this.#tick(now);
    this.#running.delete(token);
    const eligible = job.state === 'running' && !this.#ending;
    if (result.state === 'unknown') {
      job.state = 'unknown';
      job.reason = result.reason;
    } else if (eligible) {
      if (result.state === 'usable') this.#recordEvidence(job, result.bytes);
      else if (result.state === 'question') this.#recordQuestion(job, result.question);
      else {
        job.state = result.state;
        job.reason = result.reason;
      }
    }
    if (this.#ending && !this.#running.size) this.#phase = this.#ending;
    this.#changed();
    return eligible && job.state === 'usable';
  }

  #markStale(job: Job, key: string, id: string) {
    if (!['unknown', 'cancelled', 'skipped'].includes(job.state)) {
      job.state = job.attempt ? 'stale' : 'blocked';
      if (this.#linked)
        job.reason =
          'Follow-up input changed. Review the current files before starting another assignment.';
      if (job.assignment.role === 'synthesis' && key !== id) job.reason = frozenSource;
      delete job.question;
    }
  }
  /** Invalidate the transitive closure only. A running attempt keeps
   * its slot until settlement and can never publish over a newer one. */
  invalidate(id: string): boolean {
    if (this.terminal || this.#ending || !this.#jobs.has(id)) return false;
    const stale = new Set([id]);
    for (const key of stale) {
      const job = this.#jobs.get(key);
      if (!job) continue;
      this.#markStale(job, key, id);
      for (const dep of this.#jobs.values())
        if (dep.assignment.dependsOn.includes(key)) stale.add(dep.assignment.id);
    }
    this.#changed();
    return true;
  }

  continued(id: string): boolean {
    const current = this.#jobs.get(id);
    if (!current) return false;
    const key = sourceKey(id, current.attempt);
    return [...this.#jobs.values()].some((job) => reservedSource(job) === key);
  }

  /** Without discovery, a committed synthesis or the one linked reviewer
   * no further decision can produce the requested result. */
  cancelStopsRun(id: string) {
    return this.#linked?.id === id || id === 'synthesis' || id === 'scout';
  }
  cancel(id: string): boolean {
    const job = this.#jobs.get(id);
    if (
      !job ||
      this.terminal ||
      this.#ending ||
      !['running', 'queued', 'blocked', 'question'].includes(job.state)
    )
      return false;
    if (this.cancelStopsRun(id)) {
      this.stop('cancelled');
      return true;
    }
    job.state = 'cancelled';
    delete job.question;
    this.#changed();
    return true;
  }
  stop(reason: 'cancelled' | 'interrupted' | 'failed' = 'cancelled', disposition?: string) {
    if (this.terminal || this.#ending) return;
    this.#ending = reason;
    this.#phase = this.#running.size ? 'settling' : reason;
    for (const job of this.#jobs.values()) {
      if (['running', 'queued', 'blocked', 'question'].includes(job.state)) {
        job.state = 'cancelled';
        if (disposition) job.reason = disposition;
      }
      delete job.question;
    }
    this.#changed();
  }

  observe(now: number): AdaptiveObservation {
    this.#tick(now);
    const jobs = [...this.#jobs.values()].map((job): AdaptiveJobView => {
      const { id, role, dependsOn, covers, optional } = job.assignment;
      return {
        id,
        role,
        dependsOn,
        covers,
        optional,
        revision: job.revision,
        attempt: job.attempt,
        state: job.state,
        ...(job.reason ? { reason: job.reason } : {}),
        ...(job.question ? { question: job.question } : {}),
      };
    });
    return {
      run: this.#run,
      sequence: this.#sequence,
      revision: this.#revision,
      status: this.#phase,
      jobs,
      gaps: this.#phase === 'complete' ? [] : this.#gaps(),
      optionalOmissions: jobs
        .filter(
          (j) =>
            j.optional &&
            !['usable', 'queued', 'running', 'question'].includes(j.state) &&
            (j.state !== 'blocked' || this.#jobs.has('synthesis') || terminal(this.#phase)),
        )
        .map((j) => 'job:' + j.id)
        .sort(byCodeUnit),
      requests: this.#total,
      remainingMs: Math.max(0, this.#deadline - this.#now),
    };
  }
}
