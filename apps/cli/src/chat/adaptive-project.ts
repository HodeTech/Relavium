import { fixedProjectWorkflow, type AdaptiveOccurrence } from '@relavium/authoring';
import type { ProjectSelection, ProjectRecord, ProjectContext } from './adaptive-memory.js';
import { randomBytes } from 'node:crypto';
import {
  AdaptiveRun,
  type AdaptiveAssignment,
  type AdaptiveAttempt,
  type AdaptiveReply,
  type AdaptiveWorkflowHost,
  type AdaptiveAttemptGuard,
  type RunWorkflowResult,
} from '@relavium/core';
import {
  ADAPTIVE_LIMITS as cap,
  type AbortSignalLike,
  type AdaptiveOperation,
  type AdaptiveObservation,
} from '@relavium/shared';
import type { DelegationTree } from '../delegation/host.js';
import type { WorkerRoute } from '../delegation/worker-choices.js';
import { containsCredentialText } from '../providers/definition-text-safety.js';
import { AdaptiveEvidence } from './adaptive-evidence.js';
import { assessAssignment, assignmentPacket, type AcceptedReport } from './adaptive-report.js';
import { AdaptiveRoutes, documentFor, type ChoiceHost } from './adaptive-routes.js';
import type { RunAssignment } from './session-host.js';
import type { LiveEvidence } from './live-evidence.js';

type Exchange = NonNullable<AdaptiveAttemptGuard['history']>[number];
export interface AdaptiveReview {
  readonly title: string;
  readonly lines: readonly string[];
  readonly action: string;
}
export interface ProjectUsage {
  readonly id: string;
  readonly attempt: number;
  readonly recipient: string;
  readonly effort: string;
  readonly requests: number;
  readonly cost?: number;
  readonly tokens?: { input: number; output: number };
}
export interface ProjectView {
  readonly observation: AdaptiveObservation;
  readonly assignments: readonly AdaptiveAssignment[];
  readonly usage: readonly ProjectUsage[];
  readonly questions: readonly { id: string; detail: string }[];
}
export interface ProjectOptions {
  readonly selected?: Extract<ProjectSelection, { kind: 'follow' }>;
  readonly retain?: (record: ProjectRecord) => void;
  readonly intent: 'preview' | 'run' | 'review';
  readonly brief: string;
  readonly live: LiveEvidence;
  readonly root: { model: string; provider: string };
  readonly choices: ChoiceHost;
  readonly tools: readonly string[];
  readonly execute: RunAssignment;
  readonly slots: Pick<DelegationTree, 'admit' | 'release' | 'retention'>;
  readonly current: () => boolean;
  readonly review: (decision: AdaptiveReview, signal: AbortSignal) => Promise<boolean>;
  readonly update: (view: ProjectView) => void;
  readonly now?: () => number;
  readonly durationMs?: number;
  readonly requiresSynthesis?: boolean;
}
const refused = (reason: string): AdaptiveReply => ({ status: 'refused', reason });

function followAssignment(
  selection: Extract<ProjectSelection, { kind: 'follow' }>,
): AdaptiveAssignment {
  const { assignment: a } = selection.context;
  return {
    id: a.id,
    role: a.role,
    choice: a.choice,
    tools: a.tools,
    inputs: a.inputs,
    optional: false,
    dependsOn: [],
    instruction: selection.instruction,
    covers: ['followup'],
    reason: selection.independent
      ? 'Independent reviewer. No previous context.'
      : 'Same reviewer. Includes prior instructions, reports and replies as historical data. Re-read current inputs.',
  };
}
function review(
  op: AdaptiveOperation,
  routes: AdaptiveRoutes,
  tasks: readonly AdaptiveAssignment[],
  brief: string,
): AdaptiveReview {
  const title =
    op.action === 'repair'
      ? 'Review one new attempt'
      : op.action === 'join'
        ? 'Review partial coverage'
        : op.action === 'start'
          ? 'Review this project workflow'
          : 'Review changed work';
  return {
    title,
    lines: [
      brief,
      ...('plan' in op
        ? [op.plan.goal, ...op.plan.required.map((r) => r.id + ' · ' + r.deliverable)]
        : []),
      ...('reason' in op ? [op.reason] : []),
      ...('answer' in op ? [op.answer] : []),
      ...(op.action === 'join' ? ['Missing · ' + op.omissions.join(', ')] : []),
      ...routes.recipients,
      ...tasks.flatMap((task) => [
        task.id + ' · ' + task.role + ' · ' + (routes.route(task)?.recipient ?? 'unavailable'),
        task.instruction,
        task.reason,
        'Reads · ' + (task.inputs.map((i) => i.kind + ' ' + i.path).join(', ') || 'none'),
        'Tools · ' + (task.tools.join(', ') || 'none'),
        'Receives · ' + (task.dependsOn.join(', ') || 'brief'),
      ]),
      'One workflow. Recipients receive the goal, their assignment, selected project data and dependency reports. The chat receives results and questions.',
      'Up to 16 tasks and 128 requests including planning. Existing cost limits apply. Each new request can cost money. Missing prices remain unknown.',
    ],
    action:
      op.action === 'repair'
        ? 'Retry this task'
        : op.action === 'join'
          ? 'Accept these gaps'
          : op.action === 'start'
            ? 'Run this plan'
            : 'Allow this change',
  };
}

export class AdaptiveProject implements AdaptiveWorkflowHost {
  readonly #id = 'adaptive-' + randomBytes(16).toString('hex');
  readonly #clock: () => number;
  readonly #state: AdaptiveRun;
  readonly #routes: AdaptiveRoutes;
  readonly #abort = new AbortController();
  readonly #inflight = new Map<AdaptiveAttempt, { abort: AbortController; done: Promise<void> }>();
  readonly #receipts = new Map<string, AcceptedReport>();
  readonly #questions = new Map<string, string>();
  readonly #assignments = new Map<string, AdaptiveAssignment>();
  readonly #history = new Map<string, readonly Exchange[]>();
  readonly #usage: ProjectUsage[] = [];
  readonly #guidance = new Map<string, string>();
  readonly #issued = new Set<AcceptedReport>();
  readonly #timer: ReturnType<typeof setTimeout>;
  readonly #expire: () => void;
  #wake: (() => void) | undefined;
  #busy = false;
  #closed = false;
  #paused = false;
  #idle = 0;
  #lastSequence = -1;
  #started = false;
  #prepared = false;
  #pumpTimer: ReturnType<typeof setTimeout> | undefined;
  constructor(readonly options: ProjectOptions) {
    this.#clock = options.now ?? (() => performance.now());
    const durationMs = options.durationMs ?? cap.defaultMs;
    const source = options.selected;
    const linked = source ? followAssignment(source) : undefined;
    this.#state = new AdaptiveRun(this.#id, this.#clock(), {
      durationMs,
      ...(linked ? { linked } : {}),
    });
    this.#routes = new AdaptiveRoutes(options.choices, options.tools);
    if (linked && source) this.#routes.bind(linked, source.context.route, source.context.current);
    this.#expire = options.live.grants.workflow(this.#id, () => this.#valid());
    this.#timer = setTimeout(() => this.stop('interrupted'), durationMs);
    this.#timer.unref();
  }
  get linked() {
    return !!this.options.selected;
  }
  get previewOnly() {
    return this.options.intent === 'preview';
  }
  readonly open = () => !this.#closed && !this.#state.terminal && !this.#abort.signal.aborted;
  get view(): ProjectView {
    return {
      observation: this.#state.observe(this.#clock()),
      assignments: [...this.#assignments.values()],
      usage: [...this.#usage],
      questions: [...this.#questions].map(([id, detail]) => ({ id, detail })),
    };
  }
  #valid() {
    if (this.#closed || this.#abort.signal.aborted || !this.options.current()) return false;
    const state = this.#state.observe(this.#clock());
    return (
      state.remainingMs > 0 &&
      !['failed', 'settling', 'interrupted', 'cancelled'].includes(state.status) &&
      this.#routes.current()
    );
  }
  readonly attempts: AdaptiveAttemptGuard = {
    reserve: (logical, provider, model) =>
      this.#valid() &&
      provider === this.options.root.provider &&
      model === this.options.root.model &&
      this.#state.request(this.#clock(), logical, this.#state.terminal ? 'reply' : 'planner'),
    current: () => this.#valid(),
  };
  #publish() {
    for (const [task, work] of this.#inflight) if (!this.#state.current(task)) work.abort.abort();
    this.#wake?.();
    this.options.update(this.view);
  }
  pause(value: boolean) {
    if (!this.#state.pause(value)) return false;
    this.#paused = value;
    this.#publish();
    this.#pump();
    return true;
  }
  cancel(id: string) {
    if (!this.#state.cancel(id)) return false;
    this.#questions.delete(id);
    this.#publish();
    return true;
  }
  guide(id: string, text: string) {
    const job = this.view.observation.jobs.find((item) => item.id === id);
    if (
      !this.open() ||
      !job ||
      !['running', 'queued', 'blocked', 'question'].includes(job.state) ||
      !text.trim() ||
      text.length > 2000 ||
      containsCredentialText(text)
    )
      return false;
    this.#guidance.set(id, text);
    this.#publish();
    return true;
  }
  stop(reason: 'cancelled' | 'interrupted' | 'failed' = 'cancelled') {
    this.#state.stop(reason);
    this.#abort.abort();
    this.#publish();
  }
  async close() {
    if (this.#closed) return;
    this.#closed = true;
    clearTimeout(this.#timer);
    clearTimeout(this.#pumpTimer);
    this.stop('interrupted');
    await Promise.allSettled([...this.#inflight.values()].map((work) => work.done));
    try {
      if (
        this.#started &&
        this.options.retain &&
        this.#routes.current() &&
        ['complete', 'partial'].includes(this.view.observation.status)
      )
        this.#retain(this.options.retain);
    } finally {
      this.#routes.release(this.#started);
      this.#expire();
    }
  }
  #retain(save: (record: ProjectRecord) => void) {
    const current = this.#routes.witnesses();
    const contexts: ProjectContext[] = [];
    const jobs: AdaptiveOccurrence[] = [];
    const used = new Set(
      [...this.#assignments.values()].flatMap((job) =>
        job.continueFrom ? [job.continueFrom.id] : [],
      ),
    );
    for (const [id, assignment] of this.#assignments) {
      const report = this.#receipts.get(id);
      const route = this.#routes.route(assignment);
      if (!route || !report) continue;
      if (
        !route.deployment &&
        assignment.choice.key === 'inherit' &&
        report.task.attempt === 1 &&
        !report.task.answer
      )
        jobs.push({
          assignment,
          model: route.model,
          provider: route.provider,
          ...(route.effort ? { effort: route.effort } : {}),
        });
      const history = this.#history.get(id);
      if (
        history &&
        !used.has(id) &&
        (assignment.role === 'review' || assignment.role === 'verify')
      )
        contexts.push({ assignment, history, route, current });
    }
    let fixed: ProjectRecord['fixed'];
    if (
      !this.linked &&
      jobs.length === this.#assignments.size &&
      this.view.observation.status === 'complete'
    ) {
      try {
        fixed = { yaml: fixedProjectWorkflow('project-review', jobs), current };
      } catch {
        /* A narrowing or a nonportable choice needs fresh authoring. */
      }
    }
    save({ brief: this.linked ? '' : this.options.brief, contexts, ...(fixed ? { fixed } : {}) });
  }
  async #wait(after: number, ms: number, signal: AbortSignalLike | undefined) {
    if (!ms || this.#state.sequence !== after || signal?.aborted || !this.open()) return;
    await new Promise<void>((resolve) => {
      const wake = () => {
        this.#wake = undefined;
        clearTimeout(timer);
        signal?.removeEventListener('abort', wake);
        resolve();
      };
      const timer = setTimeout(wake, Math.min(this.view.observation.remainingMs, ms));
      this.#wake = wake;
      signal?.addEventListener('abort', wake);
    });
  }
  #prune() {
    for (const job of this.view.observation.jobs) {
      if (job.state !== 'usable') this.#receipts.delete(job.id);
      if (job.state !== 'question') this.#questions.delete(job.id);
    }
  }
  async #refresh(signal: AbortSignalLike | undefined) {
    for (const [id, record] of [...this.#receipts]) {
      if (!this.open() || signal?.aborted) return false;
      const fresh = await record.evidence.current(signal);
      if (signal?.aborted) return false;
      if (!fresh && this.#receipts.get(id) === record) {
        this.#state.invalidate(id);
        this.#prune();
        this.#publish();
      }
    }
    return this.#valid();
  }

  async run(op: AdaptiveOperation, signal: AbortSignalLike | undefined): Promise<AdaptiveReply> {
    if (
      this.#busy ||
      signal?.aborted ||
      !this.open() ||
      (this.previewOnly && op.action !== 'preview')
    )
      return refused('Use the active workflow decision.');
    this.#busy = true;
    const stop = () => this.stop();
    signal?.addEventListener('abort', stop);
    try {
      if (
        !this.#valid() ||
        !this.options.live.grants.mayPlan(this.options.live.current(), this.#id) ||
        containsCredentialText(op)
      )
        return refused('Review the workflow scope, protected inputs and permissions.');
      if (!this.#prepared) {
        this.options.live.protect([{ id: this.#id, revision: 1, source: 'workflow-report' }]);
        this.#prepared = true;
      }
      if (this.#started && op.action !== 'stop' && !(await this.#refresh(signal)))
        return refused('Evidence unavailable.');
      const empty = this.#receipts.get('scout')?.empty === true;
      const jobs = this.#state.proposal(op, empty);
      let issue: string | undefined;
      let approved = false;
      if (jobs) {
        if ('plan' in op) {
          issue = this.#routes.resolve(op.plan, this.options.brief);
          if (this.options.requiresSynthesis && !op.plan.synthesis)
            issue = 'Select a permitted final model before starting.';
        }
        if (!issue && !this.#routes.check(jobs)) issue = 'Review tools and selected recipients.';
        const confirmation =
          op.action === 'follow' || op.action === 'start'
            ? op.action === 'follow' || this.options.intent === 'review' || this.#routes.crossing
            : op.action === 'repair' ||
              (op.action === 'join' && op.omissions.length > 0) ||
              (op.action === 'revise' &&
                (this.#routes.crossing || jobs.some((a) => !!a.continueFrom))) ||
              (op.action === 'answer' && this.#routes.crossing);
        approved =
          !issue &&
          (!confirmation ||
            (await this.options.review(
              review(op, this.#routes, jobs, this.options.brief),
              this.#abort.signal,
            )));
        if (!approved && confirmation && !issue)
          issue = 'Decision declined. Keep the original scope.';
        if (approved && confirmation && this.#started) approved = await this.#refresh(signal);
      }
      const decision = this.#state.decide(op, this.#clock(), {
        authorize: (_op, assignments) =>
          approved &&
          !signal?.aborted &&
          this.#valid() &&
          this.options.live.grants.mayPlan(this.options.live.current(), this.#id) &&
          JSON.stringify(jobs) === JSON.stringify(assignments),
        reviewedRepair: approved,
        verifiedEmpty: empty,
        ...(op.action === 'join' && approved ? { reviewedOmissions: op.omissions } : {}),
      });
      if (!decision.accepted) {
        if (!this.#started) this.#routes.release(false);
        if (this.#state.terminal) this.stop('failed');
        return { ...refused(issue ?? decision.reason), observation: this.view.observation };
      }
      if (!decision.replayed) {
        if (op.action === 'preview') {
          this.#routes.release(false);
          return { status: 'ok', information: { preview: true, started: false } };
        }
        if (op.action === 'start' || op.action === 'follow') {
          this.#started = true;
          this.#routes.watch(() => this.stop('interrupted'));
        }
        for (const job of jobs ?? []) this.#assignments.set(job.id, job);
        if (op.action === 'pause' || op.action === 'resume') this.#paused = op.action === 'pause';
        this.#prune();
        this.#publish();
        this.#pump();
        if (op.action === 'observe' && (this.#inflight.size || this.#paused))
          await this.#wait(op.after, op.waitMs ?? cap.waitMs, signal);
        if (op.action === 'join' && this.#inflight.size)
          await this.#wait(this.#state.sequence, cap.waitMs, signal);
      }
      return this.#reply();
    } catch {
      this.stop('failed');
      return refused('Workflow stopped. Inspect Activity and usage before retrying.');
    } finally {
      signal?.removeEventListener('abort', stop);
      this.#busy = false;
    }
  }

  #reply(): AdaptiveReply {
    const { observation, questions } = this.view;
    if (observation.sequence === this.#lastSequence && !this.#inflight.size && !this.#paused) {
      if (++this.#idle >= 3) {
        this.stop('failed');
        return refused('No progress. Review the last workflow decision.');
      }
    } else this.#idle = 0;
    this.#lastSequence = observation.sequence;
    let remaining = 18 * 1024;
    const reports = [];
    for (const [id, record] of [...this.#receipts].sort(([a], [b]) =>
      a < b ? -1 : a > b ? 1 : 0,
    )) {
      if (this.#issued.has(record)) continue;
      const size = Buffer.byteLength(record.text);
      if (size <= remaining) {
        remaining -= size;
        reports.push({ id, report: record.text });
        this.#issued.add(record);
      } else
        reports.push({
          id,
          unavailable: 'Report exceeds this observation. Narrow scope before relying on it.',
        });
    }
    return {
      status: 'ok',
      observation,
      information: { reports, questions, guidance: [...this.#guidance] },
    };
  }

  #pump() {
    if (!this.open() || this.#paused || !this.#started) return;
    if (!this.#valid()) {
      this.stop('interrupted');
      return;
    }
    while (this.#inflight.size < cap.concurrent) {
      const job = this.#state.claim(this.#clock(), () => this.options.slots.admit());
      if (!job) {
        if (
          !this.#pumpTimer &&
          !this.#inflight.size &&
          this.view.observation.jobs.some((j) => j.state === 'queued')
        ) {
          this.#pumpTimer = setTimeout(() => {
            this.#pumpTimer = undefined;
            this.#pump();
          }, 250);
        }
        return;
      }
      const abort = new AbortController();
      const done = Promise.resolve()
        .then(() => this.#execute(job, abort.signal))
        .catch(() => {
          this.#state.settle(
            job,
            { state: 'unknown', reason: 'Check the assignment and provider usage.' },
            this.#clock(),
          );
        })
        .finally(() => {
          this.options.slots.release();
          this.#inflight.delete(job);
          this.#prune();
          this.#publish();
          this.#pump();
        });
      this.#inflight.set(job, { abort, done });
      this.#publish();
    }
  }

  #record(task: AdaptiveAttempt, route: WorkerRoute, requests: number, result: RunWorkflowResult) {
    this.#usage.push({
      id: task.assignment.id,
      attempt: task.attempt,
      requests,
      recipient: route.recipient,
      effort: route.effort ?? 'default',
      ...('costMicrocents' in result &&
      result.costComplete !== false &&
      result.costMicrocents !== undefined
        ? { cost: result.costMicrocents }
        : {}),
      ...('tokens' in result && result.usageComplete !== false && result.tokens
        ? { tokens: result.tokens }
        : {}),
    });
  }

  async #execute(job: AdaptiveAttempt, signal: AbortSignal) {
    const plan = this.#state.plan;
    const a = job.assignment;
    const route = this.#routes.route(a);
    const current = () => !signal.aborted && this.#state.current(job) && this.#valid();
    if (!plan || !route || !current() || !(await this.#refresh(signal)) || !current()) {
      this.#state.settle(
        job,
        { state: 'stale', reason: 'Review changed inputs or permissions.' },
        this.#clock(),
      );
      return;
    }
    const evidence = new AdaptiveEvidence(a);
    const gaps = this.view.observation.gaps;
    const guidance = this.#guidance.get(a.id);
    const packet = assignmentPacket(job, plan, this.#receipts, gaps, guidance);
    const source = a.continueFrom?.id ?? (job.answer ? a.id : undefined);
    const history = source
      ? this.#history.get(source)
      : this.options.selected?.independent
        ? undefined
        : this.options.selected?.context.history;
    if (source && !history) {
      this.#state.settle(
        job,
        { state: 'failed', reason: 'Earlier conversation unavailable.' },
        this.#clock(),
      );
      return;
    }
    let requests = 0;
    const attempts: AdaptiveAttemptGuard = {
      ...(history ? { history } : {}),
      reserve: (logical, provider, model, effort) => {
        if (
          !current() ||
          route.provider !== provider ||
          route.model !== model ||
          (route.effort !== undefined && route.effort !== effort) ||
          !this.#state.request(this.#clock(), logical, job)
        )
          return false;
        requests++;
        return true;
      },
      current,
    };
    const result = await this.options.execute(
      {
        yaml: documentFor(a, route),
        route,
        inputs: { packet },
        adaptive: { attempts, projectRead: evidence.projectRead, restrict: evidence.restrict },
      },
      signal,
    );
    this.#record(job, route, requests, result);
    const outcome = assessAssignment(job, evidence, result, gaps, requests > 0);
    if (outcome.result.state === 'usable' || outcome.result.state === 'question') {
      if (
        !current() ||
        !(await evidence.current(signal)) ||
        !(await this.#refresh(signal)) ||
        !current()
      ) {
        this.#state.settle(
          job,
          { state: 'stale', reason: 'Evidence changed. Review affected assignments.' },
          this.#clock(),
        );
        return;
      }
    }
    const accepted = this.#state.settle(job, outcome.result, this.#clock());
    if (accepted && outcome.report) this.#receipts.set(a.id, outcome.report);
    if (outcome.question) this.#questions.set(a.id, outcome.question);
    const response = accepted ? outcome.report?.text : outcome.question;
    if (response) {
      const exchanges = [...(history ?? []), { assignment: packet, response }];
      if (Buffer.byteLength(JSON.stringify(exchanges)) <= cap.perTaskBytes)
        this.#history.set(a.id, exchanges);
      else this.#history.delete(a.id);
    }
    if (guidance === this.#guidance.get(a.id)) this.#guidance.delete(a.id);
  }
}
