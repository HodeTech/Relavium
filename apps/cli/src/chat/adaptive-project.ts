import { fixedProjectWorkflow, type AdaptiveOccurrence } from '@relavium/authoring';
import type {
  ProjectResult,
  ProjectSelection,
  ProjectRecord,
  ProjectContext,
} from './adaptive-memory.js';
import { z } from 'zod';
import { randomBytes } from 'node:crypto';
import {
  AdaptiveRun,
  DEFAULT_TOOL_RESULT_LIMITS,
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
  type AdaptivePlan,
  type AdaptiveObservation,
} from '@relavium/shared';
import type { DelegationTree } from '../delegation/host.js';
import { withAuthoringFacts } from '../authoring/preflight.js';
import type { WorkerRoute } from '../delegation/worker-choices.js';
import { containsCredentialText } from '../providers/definition-text-safety.js';
import { AdaptiveEvidence, feasibleRead, type ListedKind } from './adaptive-evidence.js';
import {
  assessAssignment,
  assignmentPacket,
  projectStops,
  type AcceptedReport,
} from './adaptive-report.js';
import { synthesisPreference } from './adaptive-intent.js';
import { AdaptiveRoutes, documentFor, type ChoiceHost } from './adaptive-routes.js';
import type { RunAssignment } from './session-host.js';
import type { LiveEvidence } from './live-evidence.js';

const observedResult = z.object({
  observation: z.object({ run: z.string() }),
  information: z.object({
    reports: z.array(z.object({ id: z.string(), attempt: z.number(), report: z.string() })),
  }),
});
type Exchange = NonNullable<AdaptiveAttemptGuard['history']>[number];
export interface AdaptiveReview {
  readonly title: string;
  readonly lines: readonly string[];
  readonly action: string;
}
export interface ProjectGuidance {
  readonly recipient: string;
  readonly job: string;
  readonly submit: (text: string) => boolean;
}
export interface ProjectUsage {
  readonly id: string;
  readonly attempt: number;
  readonly recipient: string;
  readonly effort: string;
  readonly allowedEffort?: string;
  readonly outcome?: string;
  readonly reason?: string;
  readonly requests: number;
  readonly cost?: number;
  readonly costComplete?: boolean;
  readonly usageComplete?: boolean;
  readonly tokens?: { input: number; output: number };
}
export interface ProjectView {
  readonly observation: AdaptiveObservation;
  readonly assignments: readonly AdaptiveAssignment[];
  readonly usage: readonly ProjectUsage[];
  readonly questions: readonly { id: string; detail: string }[];
}
export interface ProjectOptions {
  /** Read current capability and route facts when preparing an optional fixed copy. */
  readonly authoringHome?: string;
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
  readonly current: (check: object) => boolean;
  readonly interrupt: () => void;
  readonly review: (decision: AdaptiveReview, signal: AbortSignal) => Promise<boolean>;
  readonly update: (view: ProjectView) => void;
  readonly now?: () => number;
  readonly durationMs?: number;
}
const refused = (reason: string): AdaptiveReply => ({ status: 'refused', reason });

function followAssignment(
  selection: Extract<ProjectSelection, { kind: 'follow' }>,
): AdaptiveAssignment {
  const { assignment: a } = selection.context;
  return {
    id: a.id,
    role: a.role,
    choice: { ...a.choice, key: 'inherit' },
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
// Match complete path references in the bounded JSON report.
function mentionsPath(report: string, path: string) {
  const token = JSON.stringify(path).slice(1, -1);
  if (!token) return false;
  for (let at = report.indexOf(token); at >= 0; at = report.indexOf(token, at + token.length)) {
    const end = at + token.length;
    if (at > 0 && !/[\s"'`(:[,=]/u.test(report.charAt(at - 1))) continue;
    if (
      end === report.length ||
      /[\s"'`),:;\]]/u.test(report.charAt(end)) ||
      (report.charAt(end) === '.' && /[\s"]/u.test(report.charAt(end + 1)))
    )
      return true;
  }
  return false;
}

// Paths are matched literally. Encode before the consent card folds
// compatibility forms, blanks host glyphs and collapses whitespace.
function exactPath(path: string) {
  return Array.from(path, (c) =>
    /^[a-zA-Z0-9_./]$/u.test(c) ? c : '\\u{' + c.codePointAt(0)?.toString(16) + '}',
  ).join('');
}
function review(
  op: AdaptiveOperation,
  routes: AdaptiveRoutes,
  tasks: readonly AdaptiveAssignment[],
  brief: string,
  previous: ReadonlyMap<string, AdaptiveAssignment>,
  plan: AdaptivePlan | undefined,
  comparisons: readonly string[],
): AdaptiveReview {
  const proposed = 'plan' in op ? op.plan : plan;
  const description = (task: AdaptiveAssignment) => [
    task.id + ' · ' + task.role + ' · ' + routes.describe(task.choice, task.role === 'synthesis'),
    task.instruction,
    task.reason,
    (task.optional ? 'Optional' : 'Required') +
      ' · ' +
      (task.covers.join(', ') || 'no direct coverage'),
    ...(task.inputs.length
      ? task.inputs.map((i) => 'Read ' + i.kind + ' ' + i.id + ' · ' + exactPath(i.path))
      : ['Reads · none']),
    'Tools · ' + (task.tools.join(', ') || 'none'),
    'Receives · ' + (task.dependsOn.join(', ') || 'brief'),
    ...(task.continueFrom
      ? [
          'Continues ' +
            task.continueFrom.id +
            ' · attempt ' +
            String(task.continueFrom.attempt) +
            '. Includes earlier assignments, replies and reports.',
        ]
      : []),
  ];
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
      ...('base' in op
        ? [
            'Current revision ' +
              String(op.base) +
              (['answer', 'repair', 'revise'].includes(op.action)
                ? ' · Proposed revision ' + String(op.base + 1)
                : ''),
          ]
        : []),
      brief,
      ...(comparisons.length
        ? [
            'Compare these other choices. The listed recipients may receive model names, capabilities, limits and prices derived from this comparison. The alternatives receive no assignments.',
            ...comparisons.map((label) => 'Comparison only · ' + label),
          ]
        : []),
      ...(tasks.some((task) => task.inputs.some((i) => exactPath(i.path) !== i.path))
        ? ['Read paths show special characters as Unicode code points, e.g. \\u{20} for a space.']
        : []),
      ...(proposed
        ? [
            proposed.goal,
            ...proposed.required.map((r) => r.id + ' · ' + r.deliverable),
            'Scout · ' + routes.describe(proposed.scout.choice),
            ...proposed.reviewers.map((c) => 'Reviewer · ' + routes.describe(c)),
            ...(proposed.synthesis
              ? [
                  'Synthesis · ' + routes.describe(proposed.synthesis, true),
                  'The final model receives all usable reviews, including optional ones. No project tools.',
                ]
              : ['No synthesis model.']),
          ]
        : []),
      ...('reason' in op ? [op.reason] : []),
      ...(op.action === 'answer'
        ? [
            'Answer for ' + op.id + ' · attempt ' + String(op.attempt) + ' · ' + op.question,
            op.answer,
            'Includes the earlier assignment and question.',
          ]
        : []),
      ...(op.action === 'join'
        ? op.omissions.map(
            (gap) =>
              'Missing · ' +
              gap +
              ' · ' +
              (gap.startsWith('job:')
                ? (previous.get(gap.slice(4))?.instruction ?? 'review')
                : (proposed?.required.find((r) => r.id === gap.slice(9))?.deliverable ??
                  'required work')),
          )
        : []),
      ...tasks.flatMap((task) => {
        const old = previous.get(task.id);
        return old && (op.action === 'revise' || op.action === 'repair')
          ? [
              'Previous assignment',
              ...description(old),
              'Proposed assignment',
              ...description(task),
            ]
          : description(task);
      }),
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
  readonly deadline: string;
  readonly #history = new Map<string, readonly Exchange[]>();
  readonly #usage: ProjectUsage[] = [];
  #shownUsage = 0;
  readonly #guidance = new Map<string, string>();
  // The reviewer can finish between two planner observations. Keep the
  // planner copy independently until the next observation is issued.
  readonly #newDirections = new Map<string, string>();
  #stale = false;
  readonly #issued = new WeakSet<AcceptedReport>();
  readonly #confirmed = new WeakSet<AcceptedReport>();
  readonly #questionEvidence = new Map<string, AdaptiveEvidence>();
  readonly #shownQuestions = new Set<string>();
  readonly #timer: ReturnType<typeof setTimeout>;
  readonly #expire: () => void;
  #wake: (() => void) | undefined;
  #busy = false;
  #closed = false;
  #globalStop?: keyof typeof projectStops;
  #paused = false;
  #operatorHold = false;
  #invocations = 0;
  #releaseHold = new Set<() => void>();
  #deliveredTerminal = false;
  // A new operation ID cannot re-open a declined repair for this attempt.
  readonly #declinedRepairs = new Map<string, number>();
  #idle = 0;
  #lastSequence = -1;
  #parkedObservation: number | undefined;
  #pauseEpoch = 0;
  #verifiedPlannerEpoch = 0;
  #resuming: Promise<void> | undefined;
  get checkingResume() {
    return !!this.#resuming;
  }
  #started = false;
  #prepared = false;
  #historical = false;
  #baseline: readonly AdaptiveEvidence[] | undefined;
  #pumpTimer: ReturnType<typeof setTimeout> | undefined;
  readonly #synthesisPreference: ReturnType<typeof synthesisPreference>;
  constructor(readonly options: ProjectOptions) {
    this.#synthesisPreference = synthesisPreference(options.brief);
    this.#clock = options.now ?? (() => performance.now());
    const durationMs = options.durationMs ?? cap.defaultMs;
    this.deadline = new Date(Date.now() + durationMs).toISOString();
    const source = options.selected;
    const linked = source ? followAssignment(source) : undefined;
    this.#state = new AdaptiveRun(this.#id, this.#clock(), {
      durationMs,
      ...(linked ? { linked } : {}),
    });
    this.#routes = new AdaptiveRoutes(options.choices, options.tools);
    if (linked && source) this.#routes.bind(linked, source.context.route, source.context.current);
    this.#expire = options.live.grants.workflow(this.#id, (check) => this.#valid(check));
    this.#timer = setTimeout(() => this.stop('interrupted'), durationMs);
    this.#timer.unref();
  }
  get finalRole() {
    return this.#synthesisPreference;
  }
  get started() {
    return this.#started;
  }
  get linked() {
    return !!this.options.selected;
  }
  get previewOnly() {
    return this.options.intent === 'preview';
  }
  readonly open = () =>
    !this.#closed &&
    !this.#abort.signal.aborted &&
    (!this.#state.terminal ||
      (!this.#deliveredTerminal &&
        ['complete', 'partial'].includes(this.#state.observe(this.#clock()).status)));
  recipient(id: string) {
    const job = this.#assignments.get(id);
    return job ? this.#routes.describe(job.choice, job.role === 'synthesis') : undefined;
  }
  #invoked() {
    this.#invocations++;
    // The attempt has started. Update only the display, never wake a
    // parked planner or let a detached listener change the send.
    if (this.#started && !this.#closed) {
      try {
        this.options.update(this.view);
      } catch {
        /* A detached display owns no request. */
      }
    }
  }
  get view(): ProjectView {
    return {
      observation: { ...this.#state.observe(this.#clock()), requests: this.#invocations },
      assignments: [...this.#assignments.values()],
      usage: [...this.#usage],
      questions: [...this.#questions].map(([id, detail]) => ({ id, detail })),
    };
  }
  #valid(check: object = {}) {
    if (
      this.#closed ||
      this.#abort.signal.aborted ||
      !this.options.current(check) ||
      (this.options.selected && !this.options.selected.owned())
    )
      return false;
    const state = this.#state.observe(this.#clock());
    return (
      state.remainingMs > 0 &&
      (this.#state.skippedFinal ||
        !['failed', 'settling', 'interrupted', 'cancelled'].includes(state.status)) &&
      this.#routes.current(check)
    );
  }
  get unavailableHistory() {
    return this.view.observation.jobs.flatMap((job, index) =>
      job.state === 'usable' &&
      ['review', 'verify'].includes(job.role) &&
      !this.#history.has(job.id)
        ? [job.role + '-' + String(index + 1)]
        : [],
    );
  }
  async #plannerReady() {
    if (this.#parkedObservation !== undefined) {
      const sequence = this.#parkedObservation;
      // A wait limit returns control to the host. It is not a change
      // in the evidence and cannot fund another idle provider call.
      while (
        this.#parkedObservation === sequence &&
        this.#state.sequence === sequence &&
        !this.#pending() &&
        this.open() &&
        this.#valid()
      ) {
        await this.#wait(sequence, cap.waitMs, this.#abort.signal);
      }
      this.#parkedObservation = undefined;
    }
    while (this.#state.waitingForFinal && this.#valid())
      await this.#wait(this.#state.sequence, cap.waitMs, this.#abort.signal);
    if (this.#operatorHold) await this.#ready(this.#abort.signal);
  }
  // Operator input can arrive during a witness read, including a
  // complete pause/resume cycle. Recheck the files after that hold.
  async #verifyPlanner() {
    for (;;) {
      await this.#plannerReady();
      const epoch = this.#pauseEpoch;
      if (this.#started && !(await this.#refresh(this.#abort.signal)))
        throw new Error('Workflow evidence unavailable.');
      if (!this.#operatorHold && epoch === this.#pauseEpoch) {
        this.#verifiedPlannerEpoch = epoch;
        return;
      }
      if (!this.#valid()) throw new Error('Workflow stopped.');
    }
  }
  readonly attempts: AdaptiveAttemptGuard = {
    resetPlanner: async () => {
      if (!this.#started) return false;
      await this.#verifyPlanner();
      if (!this.#stale) return false;
      this.#stale = false;
      this.#parkedObservation = undefined;
      this.#shownUsage = 0;
      this.#shownQuestions.clear();
      for (const record of this.#receipts.values()) this.#issued.delete(record);
      for (const [id, text] of this.#guidance) this.#newDirections.set(id, text);
      return true;
    },
    needsRecheck: () => this.#verifiedPlannerEpoch !== this.#pauseEpoch,
    ready: async () => {
      // Also guard a direct provider admission or a new hold after preparation.
      await this.#verifyPlanner();
      if (this.#started && this.#stale) throw new Error('Workflow evidence changed.');
    },
    confirmed: (results) => {
      for (const value of results) {
        const item = observedResult.safeParse(value);
        if (!item.success || item.data.observation.run !== this.#id) continue;
        for (const { id, attempt, report } of item.data.information.reports) {
          const source = this.#receipts.get(id);
          if (
            source?.task.attempt === attempt &&
            source.text === report &&
            this.#issued.has(source)
          )
            this.#confirmed.add(source);
        }
      }
    },
    invoked: () => {
      this.#invoked();
    },
    reserve: (logical, provider, model) =>
      this.#parkedObservation === undefined &&
      !this.#stale &&
      !this.#operatorHold &&
      this.#valid() &&
      provider === this.options.root.provider &&
      model === this.options.root.model &&
      this.#state.request(
        this.#clock(),
        logical,
        this.#deliveredTerminal ? 'reply' : this.#state.terminal ? 'observation' : 'planner',
      ),
    current: () => !this.#stale && !this.#operatorHold && this.#valid(),
  };
  #publish() {
    for (const [task, work] of this.#inflight) if (!this.#state.current(task)) work.abort.abort();
    this.#wake?.();
    this.options.update(this.view);
  }
  #resumeWaiting() {
    for (const resume of this.#releaseHold) resume();
  }
  async #ready(signal: AbortSignal) {
    while (this.#paused && !signal.aborted && this.open()) {
      await new Promise<void>((resolve) => {
        const resume = () => {
          signal.removeEventListener('abort', resume);
          this.#releaseHold.delete(resume);
          resolve();
        };
        signal.addEventListener('abort', resume, { once: true });
        this.#releaseHold.add(resume);
      });
    }
  }
  pause(value: boolean) {
    if (this.#resuming || !this.open()) return false;
    // A final request can settle during the operator hold. Releasing
    // that hold would seal completion immediately, so keep the project
    // paused and cancellable until its read witnesses are current.
    if (
      !value &&
      this.#paused &&
      this.view.observation.jobs.some(
        (job) => job.state === 'usable' && (this.linked || job.role === 'synthesis'),
      )
    ) {
      this.#operatorHold = true;
      const epoch = ++this.#pauseEpoch;
      this.#resuming = this.#checkResume(epoch);
      this.#publish();
      return true;
    }
    return this.#changePause(value);
  }
  async #checkResume(epoch: number) {
    let fresh = false;
    try {
      fresh = await this.#refresh(this.#abort.signal);
    } catch {
      // A lost witness may never promote a held result.
    }
    this.#resuming = undefined;
    if (this.#closed || this.#abort.signal.aborted || epoch !== this.#pauseEpoch || !this.#paused)
      return;
    if (!fresh) {
      const selected = this.options.selected;
      if (selected) {
        this.#state.invalidate(selected.context.assignment.id);
        this.#prune();
      }
      this.stop('interrupted');
      return;
    }
    this.#changePause(false);
  }
  #changePause(value: boolean) {
    if (!this.#state.pause(value)) return false;
    this.#paused = value;
    this.#operatorHold = value;
    this.#pauseEpoch++;
    if (!value) this.#resumeWaiting();
    this.#publish();
    this.#pump();
    return true;
  }
  cancelStopsRun(id: string) {
    return this.#state.cancelStopsRun(id);
  }
  cancel(id: string) {
    if (!this.#state.cancel(id)) return false;
    this.#questions.delete(id);
    this.#guidance.delete(id);
    this.#newDirections.delete(id);
    if (this.cancelStopsRun(id)) this.stop();
    else this.#publish();
    return true;
  }
  guidance(id: string): ProjectGuidance | undefined {
    const assignment = this.#assignments.get(id);
    const route = assignment ? this.#routes.route(assignment) : undefined;
    const observed = this.view.observation.jobs.find((job) => job.id === id);
    if (
      !assignment ||
      !observed ||
      !route ||
      !this.open() ||
      this.options.selected?.independent ||
      assignment.role === 'synthesis'
    )
      return;
    return {
      job: id,
      recipient: route.recipient,
      submit: (text) => {
        const latest = this.view.observation.jobs.find((job) => job.id === id);
        return (
          this.#valid() &&
          latest?.revision === observed.revision &&
          latest.attempt === observed.attempt &&
          this.#assignments.get(id) === assignment &&
          this.#guide(id, text)
        );
      },
    };
  }
  #guide(id: string, text: string) {
    const job = this.view.observation.jobs.find((item) => item.id === id);
    if (
      !this.open() ||
      !job ||
      !['running', 'queued', 'blocked', 'question'].includes(job.state) ||
      !text.trim() ||
      text.length > 2000 ||
      /[\p{Cc}\p{Cf}]|(?:work|choice|adaptive)-[a-f0-9]{32}/iu.test(text) ||
      this.#guidance.has(id) ||
      this.#newDirections.has(id) ||
      [...new Map([...this.#guidance, ...this.#newDirections]).values()].join('').length +
        text.length >
        2000 ||
      containsCredentialText(text)
    )
      return false;
    this.#guidance.set(id, text);
    this.#newDirections.set(id, text);
    this.#parkedObservation = undefined;
    this.#publish();
    return true;
  }
  stop(reason: 'cancelled' | 'interrupted' | 'failed' = 'cancelled') {
    if (this.#abort.signal.aborted) return;
    this.#state.stop(reason, this.#globalStop && projectStops[this.#globalStop]);
    this.#abort.abort();
    this.#resumeWaiting();
    this.#publish();
    if (!this.#closed) this.options.interrupt();
  }
  async close() {
    if (this.#closed) return;
    this.#closed = true;
    clearTimeout(this.#timer);
    clearTimeout(this.#pumpTimer);
    const final = this.view.observation;
    const settledFailure =
      final.status === 'active' &&
      // A declined partial result after a local stop or a skipped
      // question leaves a settled gap, not a global interruption.
      final.jobs.some((job) =>
        ['failed', 'stale', 'unknown', 'skipped', 'cancelled', 'blocked'].includes(job.state),
      ) &&
      !final.jobs.some((job) => ['queued', 'question', 'running'].includes(job.state));
    this.stop(settledFailure ? 'failed' : 'interrupted');
    await Promise.allSettled([
      this.#resuming,
      ...[...this.#inflight.values()].map((work) => work.done),
    ]);
    try {
      if (
        this.#started &&
        !this.#globalStop &&
        this.options.retain &&
        this.#routes.current() &&
        ['complete', 'partial', 'failed'].includes(this.view.observation.status)
      )
        this.#retain(this.options.retain);
    } finally {
      // Retire successful versions even when no successor fits the
      // retention budget or report delivery was not confirmed.
      this.options.selected?.finish(final.jobs.some((job) => job.state === 'usable'));
      this.#routes.release(this.#started);
      this.#expire();
    }
  }
  #dependencies(ids: readonly string[]) {
    const seen = new Set(ids);
    for (const id of seen)
      for (const dep of this.#assignments.get(id)?.dependsOn ?? []) seen.add(dep);
    return seen;
  }
  #retain(save: (record: ProjectRecord) => void) {
    const current = this.#routes.witnesses();
    const contexts: ProjectContext[] = [];
    const results: ProjectResult[] = [];
    const observation = this.view.observation;
    const jobs: AdaptiveOccurrence[] = [];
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
      const sources = [
        ...new Set([
          ...(this.#baseline ?? []),
          ...[...this.#dependencies([id])].flatMap((job) => {
            const prior = this.#receipts.get(job);
            return prior ? [prior.evidence] : [];
          }),
        ]),
      ];
      if (
        (observation.status !== 'partial' || assignment.role !== 'synthesis') &&
        this.#confirmed.has(report) &&
        this.#dependencies([id]).size <= sources.length
      )
        results.push({
          job: id,
          text: report.text,
          attempt: report.task.attempt,
          revision: observation.revision,
          current,
          sources,
        });
      const history = this.#history.get(id);
      if (
        history &&
        !this.#state.continued(id) &&
        (assignment.role === 'review' || assignment.role === 'verify')
      )
        contexts.push({
          // The host retains a route witness, never a one-run choice key.
          assignment: { ...assignment, choice: { ...assignment.choice, key: 'inherit' } },
          history,
          route,
          current,
          sources,
        });
    }
    let fixed: ProjectRecord['fixed'];
    if (
      !this.linked &&
      jobs.length === this.#assignments.size &&
      this.view.observation.status === 'complete'
    ) {
      try {
        const yaml = this.options.authoringHome
          ? withAuthoringFacts(this.options.authoringHome, (facts) =>
              fixedProjectWorkflow('project-review', jobs, facts),
            )
          : fixedProjectWorkflow('project-review', jobs);
        fixed = { yaml, current };
      } catch {
        /* A narrowing or a nonportable choice needs fresh authoring. */
      }
    }
    save({
      results,
      brief: this.linked ? '' : this.options.brief,
      contexts,
      ...(fixed ? { fixed } : {}),
    });
  }
  async #wait(after: number, ms: number, signal: AbortSignalLike | undefined) {
    if (!ms || this.#state.sequence !== after || signal?.aborted || !this.open()) return;
    await new Promise<void>((resolve) => {
      let batch: ReturnType<typeof setTimeout> | undefined;
      const wake = () => {
        clearTimeout(batch);
        this.#wake = undefined;
        clearTimeout(timer);
        signal?.removeEventListener('abort', wake);
        resolve();
      };
      const timer = setTimeout(wake, Math.min(this.view.observation.remainingMs, ms));
      // Coalesce closely spaced successes. A stop, a question, a pause
      // or the last settlement wakes the owner immediately.
      this.#wake = () => {
        if (
          !this.#inflight.size ||
          this.#abort.signal.aborted ||
          this.#questions.size ||
          this.#paused ||
          this.#guidance.size
        )
          wake();
        else batch ??= setTimeout(wake, 25);
      };
      signal?.addEventListener('abort', wake);
    });
  }
  #prune() {
    for (const job of this.view.observation.jobs) {
      if (job.state !== 'usable') this.#receipts.delete(job.id);
      if (job.state === 'stale') {
        this.#history.delete(job.id);
        this.#guidance.delete(job.id);
        this.#newDirections.delete(job.id);
      }
      if (job.state !== 'question') {
        this.#questions.delete(job.id);
        this.#shownQuestions.delete(job.id);
      }
      if (!['question', 'queued', 'running'].includes(job.state))
        this.#questionEvidence.delete(job.id);
    }
  }
  #invalidate(id: string) {
    this.#state.invalidate(id);
    this.#prune();
    // A linked reviewer has no plan to rediscover or repair. End the
    // affected follow-up before another request can use stale context.
    if (this.linked) {
      this.stop('failed');
      return;
    }
    this.#stale = true;
    this.#publish();
  }
  async #refresh(
    signal: AbortSignalLike | undefined,
    dependencies?: readonly string[],
    listed?: ListedKind,
  ) {
    // Account reads are synchronous. Let pending filesystem completions,
    // cancellation and operator input run between groups of live checks.
    await new Promise<void>((resolve) => setImmediate(resolve));
    if (this.#closed || this.#abort.signal.aborted || signal?.aborted) return false;
    const selected = this.options.selected;
    if (selected && !selected.independent) {
      if (!this.#baseline) {
        const snapshot: AdaptiveEvidence[] = [];
        for (const source of selected.context.sources) {
          if (!this.#valid() || signal?.aborted) return false;
          const checked = await source.baseline(signal);
          if (source !== checked) this.#historical = true;
          snapshot.push(checked);
        }
        this.#baseline = snapshot;
      } else
        for (const source of this.#baseline) {
          if (!(await source.current(signal))) {
            if (!signal?.aborted) this.stop('failed');
            return false;
          }
        }
    }
    const relevant = dependencies ? this.#dependencies(dependencies) : undefined;
    for (const [id, reader] of [...this.#questionEvidence]) {
      if (relevant && !relevant.has(id)) continue;
      if (!(await reader.current(signal)) && this.#questionEvidence.get(id) === reader) {
        if (signal?.aborted || this.#state.terminal) return false;
        this.#invalidate(id);
      }
    }
    for (const [id, record] of [...this.#receipts]) {
      if (relevant && !relevant.has(id)) continue;
      if (!this.#valid() || signal?.aborted) return false;
      const fresh = await record.evidence.current(
        signal,
        id === 'scout' && this.#confirmed.has(record) ? listed : undefined,
      );
      if (signal?.aborted) return false;
      if (!fresh && this.#receipts.get(id) === record) {
        if (this.#state.terminal) return false;
        this.#invalidate(id);
      }
    }
    return this.#valid();
  }

  async run(op: AdaptiveOperation, signal: AbortSignalLike | undefined): Promise<AdaptiveReply> {
    if (this.#globalStop) return refused(projectStops[this.#globalStop]);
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
      if (this.#state.terminal) {
        if (op.action !== 'observe')
          return refused('Only the pending final observation is available.');
        const read = this.#state.decide(op, this.#clock(), { authorize: () => false });
        if (!read.accepted) return refused(read.reason);
        if (read.replayed) return refused('Use a fresh operation ID for the final observation.');
        if (!(await this.#refresh(signal))) return refused('Review changed inputs.');
        return this.#reply();
      }
      const withhold = (reason: string) => {
        const decision = this.#state.decide(op, this.#clock(), {
          authorize: () => false,
          withheld: reason,
        });
        if (this.#state.terminal) this.stop('failed');
        return refused(decision.accepted ? reason : decision.reason);
      };
      if (op.action === 'repair' && this.#declinedRepairs.get(op.id) === op.attempt)
        return withhold('The user declined this repair. Do not ask again for this attempt.');
      const epoch = this.#pauseEpoch;
      const sequence = this.#state.sequence;
      if (this.#operatorHold && op.action === 'resume')
        return withhold('Only the person who paused the review may resume it in Activity.');
      if (!this.#prepared) {
        this.options.live.protect([{ id: this.#id, revision: 1, source: 'workflow-report' }]);
        this.#prepared = true;
      }
      // Check only paths already described to the planner. Reuse the
      // authorized, acknowledged discovery read. No probing of proposed
      // paths, extra reads or disclosure of missing entries.
      const kinds = new Map<string, 'file' | 'directory' | 'conflict'>();
      const discovery = this.#receipts.get('scout');
      if (op.action === 'revise' && discovery && this.#confirmed.has(discovery)) {
        for (const task of op.tasks)
          for (const item of task.inputs) {
            if (!mentionsPath(discovery.text, item.path)) continue;
            const prior = kinds.get(item.path);
            kinds.set(item.path, prior && prior !== item.kind ? 'conflict' : item.kind);
          }
      }
      let mismatch = false;
      const listed: ListedKind = (path, kind) => {
        if (kinds.has(path) && kinds.get(path) !== kind) mismatch = true;
      };
      if (
        (this.#started || op.action === 'follow') &&
        op.action !== 'stop' &&
        !(await this.#refresh(signal, undefined, kinds.size ? listed : undefined))
      )
        return withhold('Evidence unavailable.');
      if (this.#stale && op.action !== 'stop')
        return withhold('Evidence changed. Refresh current tasks.');
      if (
        op.action === 'revise' &&
        this.#receipts.has('scout') &&
        (!discovery || !this.#confirmed.has(discovery))
      )
        return withhold('Call observe to read the discovery report before assigning reviewers.');
      if (mismatch)
        return withhold(
          'Check the input kind against discovery. Use file with read_file for a file or directory with a permitted directory tool. Correct the revision with a fresh operation ID.',
        );
      if (op.action === 'join' && [...this.#receipts.values()].some((r) => !this.#confirmed.has(r)))
        return withhold('Call observe to read remaining reports before joining.');
      if (op.action === 'answer' && this.options.selected?.independent)
        return withhold(
          'Keep this reviewer independent. Skip the question and request a fresh operator instruction.',
        );
      const empty = this.#receipts.get('scout')?.empty === true;
      const jobs = this.#state.proposal(op, empty);
      if (
        jobs &&
        op.action === 'answer' &&
        (!this.#questionEvidence.has(op.id) || !this.#history.has(op.id))
      )
        return withhold('Earlier conversation unavailable. Skip this question or stop.');
      if (jobs?.some((job) => job.continueFrom && !this.#history.has(job.continueFrom.id)))
        return withhold(
          'Earlier conversation unavailable. Keep the report or request a fresh review.',
        );
      const conflicts = () =>
        op.action === 'revise' &&
        jobs?.some(
          (job) =>
            this.#guidance.has(job.id) &&
            JSON.stringify(job) !== JSON.stringify(this.#assignments.get(job.id)),
        );
      const held =
        'A task has operator guidance. Keep its assignment or request cancellation in Activity.';
      if (conflicts()) return withhold(held);
      const extension =
        op.action === 'revise' && jobs ? this.#routes.extend(jobs, this.options.brief) : undefined;
      const newChoice =
        op.action === 'revise' &&
        jobs?.some(
          (job) =>
            !this.#state.plan?.reviewers.some(
              (c) => c.key === job.choice.key && c.effort === job.choice.effort,
            ),
        );
      let issue = extension?.issue;
      let approved = false;
      const keys =
        jobs && op.action !== 'preview'
          ? this.options.live.grants.disclosures(this.options.live.current())
          : [];
      let comparisons: readonly string[] = [];
      if (jobs) {
        if ('plan' in op) {
          issue = this.#routes.resolve(op.plan, this.options.brief);
          if (this.finalRole === 'excluded' && op.plan.synthesis)
            issue = 'The brief excludes a final model. Omit synthesis from the plan.';
          if (this.finalRole === 'required' && !op.plan.synthesis)
            issue = 'Select a permitted final model before starting.';
        }
        if (!issue) {
          const facts = this.#routes.describeFacts(keys);
          if (!facts)
            issue =
              'Use only reviewed choices in this plan. Review contributing model permissions first.';
          else comparisons = facts;
        }
        if (!issue && !this.#routes.check(jobs))
          issue = jobs.some((job) => !feasibleRead(job))
            ? 'Use exact project-relative paths from discovery. Omit a leading ./ or trailing slash. Only directories can use . and files need the actual filename.'
            : 'Review tools and selected recipients.';
        const confirmation =
          (comparisons.length > 0 && this.#routes.undisclosed(keys)) ||
          (op.action === 'follow' || op.action === 'start'
            ? op.action === 'follow' ||
              this.options.intent === 'review' ||
              this.#routes.crossing ||
              !op.plan.scout.inputs.some(
                (input) => input.path === '.' && input.kind === 'directory',
              )
            : op.action === 'repair' ||
              (op.action === 'join' && op.omissions.length > 0) ||
              (op.action === 'revise' &&
                (newChoice ||
                  this.options.intent === 'review' ||
                  this.#routes.crossing ||
                  jobs.some(
                    (a) =>
                      !!a.continueFrom ||
                      a.inputs.some(
                        (input) =>
                          !this.#state.plan?.scout.inputs.some(
                            (root) =>
                              (root.kind === input.kind && root.path === input.path) ||
                              (root.kind === 'directory' &&
                                (root.path === '.' || input.path.startsWith(root.path + '/'))),
                          ),
                      ),
                  ))) ||
              (op.action === 'answer' && this.#routes.crossing));
        approved =
          !issue &&
          (!confirmation ||
            (await this.options.review(
              review(
                op,
                this.#routes,
                jobs,
                this.#historical
                  ? this.options.brief +
                      '\nInputs changed since the last review. Earlier reports are historical. The reviewer must inspect current inputs.'
                  : this.options.brief,
                this.#assignments,
                this.#state.plan,
                comparisons,
              ),
              this.#abort.signal,
            )));
        if (!approved && confirmation && !issue) {
          issue = 'Decision declined. Keep the original scope.';
          if (op.action === 'repair') {
            this.#declinedRepairs.set(op.id, op.attempt);
            issue = 'The user declined this repair. Do not ask again for this attempt.';
          }
          if (op.action === 'start' || op.action === 'follow') {
            this.stop();
            return refused(issue);
          }
        }
        if (approved && confirmation && (this.#started || op.action === 'follow'))
          approved = await this.#refresh(signal);
      }
      // A person may have taken the pause during the asynchronous checks.
      if ((this.#operatorHold || epoch !== this.#pauseEpoch) && op.action === 'resume')
        return withhold('Resume in Activity.');
      if (op.action === 'resume' && sequence !== this.#state.sequence)
        return withhold('The paused review changed. Observe before resuming.');
      // Activity remains available while a new recipient or scope is reviewed.
      if (conflicts()) {
        approved = false;
        issue = held;
      }
      const decision = this.#state.decide(op, this.#clock(), {
        ...(issue ? { withheld: issue } : {}),
        authorize: (_op, assignments) =>
          approved &&
          !signal?.aborted &&
          this.#valid() &&
          this.options.live.grants.mayPlan(this.options.live.current(), this.#id) &&
          JSON.stringify(jobs) === JSON.stringify(assignments) &&
          this.#routes.confirmFacts(keys, comparisons),
        reviewedChoices: approved && !!newChoice,
        reviewedRepair: approved,
        verifiedEmpty: empty,
        ...(op.action === 'join' && approved ? { reviewedOmissions: op.omissions } : {}),
      });
      extension?.finish(decision.accepted, () => this.stop('interrupted'));
      if (!decision.accepted) {
        // A linked follow-up has a single route bound when the operator
        // selected the worker. A stale observation must not consume it.
        if (!this.#started && !this.linked) this.#routes.release(false);
        if (this.#state.terminal) this.stop('failed');
        return { ...refused(decision.reason), observation: this.view.observation };
      }
      if (op.action === 'lookup') {
        const state = this.view.observation;
        const offset = (op.page - 1) * 4;
        const contexts = state.jobs.slice(offset, offset + 4).map((job) => {
          const continued = this.#state.continued(job.id);
          const eligible =
            !continued &&
            job.state === 'usable' &&
            this.#history.has(job.id) &&
            ['review', 'verify'].includes(job.role);
          return {
            id: job.id,
            role: job.role,
            attempt: job.attempt,
            revision: job.revision,
            state: job.state,
            coverage: job.covers,
            question: job.question,
            scope: 'current project',
            eligible,
            availability: eligible ? 'retained' : continued ? 'continued' : 'unavailable',
          };
        });
        return {
          status: 'ok',
          information: {
            run: state.run,
            revision: state.revision,
            sequence: state.sequence,
            contexts,
            more: state.jobs.length > offset + 4,
          },
        };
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
        if (jobs) this.#routes.identify(this.#state.revision);
        for (const job of jobs ?? []) {
          const prior = this.#assignments.get(job.id);
          if (op.action !== 'revise' || JSON.stringify(prior) !== JSON.stringify(job))
            this.#assignments.set(job.id, job);
        }
        if (op.action === 'pause' || op.action === 'resume') {
          this.#pauseEpoch++;
          this.#paused = op.action === 'pause';
          if (!this.#paused) this.#resumeWaiting();
        }
        if (op.action === 'stop' && (!op.id || this.cancelStopsRun(op.id))) this.stop();
        this.#prune();
        this.#publish();
        this.#pump();
        if ((op.action === 'join' || op.action === 'follow') && this.#inflight.size)
          await this.#wait(this.#state.sequence, cap.waitMs, signal);
      }
      const queued = this.view.observation.jobs.some((j) => j.state === 'queued');
      if (
        op.action === 'observe' &&
        (this.#inflight.size || this.#paused || queued) &&
        !this.#pending()
      ) {
        const last = this.#lastSequence;
        await this.#wait(op.after, op.waitMs ?? cap.waitMs, signal);
        // A short poll may return to the host, but never fund a chain of
        // unchanged planner requests. A new direction wakes the wait.
        if (
          this.#state.sequence === last &&
          !this.#pending() &&
          (this.#paused || this.#inflight.size > 0 || queued)
        )
          this.#parkedObservation = last;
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

  #pending() {
    return (
      this.#newDirections.size > 0 ||
      this.#shownUsage < this.#usage.length ||
      [...this.#receipts.values()].some((r) => !this.#issued.has(r)) ||
      [...this.#questions.keys()].some((id) => !this.#shownQuestions.has(id))
    );
  }

  // Offer the field layout only. Never infer jobs, recipients or coverage
  // from a listing. Examples are observations, never dispatch authority.
  #next(observation: AdaptiveObservation, requiredIds: readonly string[]) {
    const common = {
      operation: this.#state.nextOperation(),
      run: observation.run,
      base: observation.revision,
    };
    if (observation.status === 'paused' && !this.#operatorHold)
      return { example: { adaptive: { action: 'resume', ...common } } };
    if (observation.status !== 'active' || this.#paused || this.#questions.size) return {};
    if (observation.jobs.some((job) => job.state === 'running' || job.state === 'queued'))
      return {
        observe: {
          adaptive: { action: 'observe', ...common, after: observation.sequence, waitMs: 60000 },
        },
      };
    const scout = observation.jobs[0];
    if (
      !this.linked &&
      observation.jobs.length === 1 &&
      scout?.id === 'scout' &&
      scout.state === 'failed' &&
      scout.attempt === 1 &&
      !this.#declinedRepairs.has(scout.id)
    )
      return {
        example: {
          adaptive: {
            action: 'repair',
            ...common,
            id: scout.id,
            attempt: scout.attempt,
            reason: 'Discovery failed',
            instruction:
              'Inspect only assigned inputs and return the requested JSON. Use assigned input IDs for all areas.',
          },
        },
      };
    if (this.linked || !observation.jobs.every((job) => job.state === 'usable')) return {};
    if (!observation.gaps.length)
      return { example: { adaptive: { action: 'join', ...common, omissions: [] } } };
    if (observation.jobs.length !== 1 || !requiredIds.length || this.#receipts.get('scout')?.empty)
      return {};
    return {
      example: {
        adaptive: {
          action: 'revise',
          ...common,
          reason: '...',
          tasks: [
            {
              id: '...',
              role: 'review',
              reason: '...',
              instruction: '...',
              choice: { key: '...' },
              tools: ['...'],
              inputs: [{ id: '...', kind: 'file', path: '...' }],
              dependsOn: ['scout'],
              covers: requiredIds.length === 1 ? requiredIds : ['...'],
            },
          ],
        },
      },
    };
  }

  #reply(): AdaptiveReply {
    const { observation, questions } = this.view;
    if (
      observation.sequence === this.#lastSequence &&
      !this.#inflight.size &&
      !this.#paused &&
      !observation.jobs.some((j) => j.state === 'queued') &&
      !this.#pending()
    ) {
      if (++this.#idle >= 3) {
        this.stop('failed');
        return refused('No progress. Review the last workflow decision.');
      }
    } else this.#idle = 0;
    this.#lastSequence = observation.sequence;
    const reports: { id: string; attempt: number; report: string }[] = [];
    const requiredIds = this.#state.plan?.required.map((item) => item.id) ?? [];
    const information = {
      reports,
      questions: questions.slice(0, 0),
      guidance: [...this.#newDirections],
      requiredIds,
      usage: new Array<Omit<ProjectUsage, 'recipient'> & { choice: string }>(),
      moreReports: false,
    };
    const reply = { status: 'ok' as const, observation, information };
    const limit = DEFAULT_TOOL_RESULT_LIMITS.maxBytes;
    for (const item of questions) {
      if (this.#shownQuestions.has(item.id)) continue;
      information.questions.push(item);
      if (Buffer.byteLength(JSON.stringify(reply)) > limit) {
        information.questions.pop();
        break;
      }
      this.#shownQuestions.add(item.id);
    }
    for (const [id, record] of [...this.#receipts].sort(([a], [b]) =>
      a < b ? -1 : a > b ? 1 : 0,
    )) {
      if (this.#issued.has(record)) continue;
      reports.push({ id, attempt: record.task.attempt, report: record.text });
      if (Buffer.byteLength(JSON.stringify(reply)) > limit) {
        reports.pop();
        information.moreReports = true;
        break;
      }
      this.#issued.add(record);
    }
    // Only return the planner's opaque choice reference. Account names
    // and local connection labels belong to the human review.
    for (const entry of this.#usage.slice(this.#shownUsage)) {
      const { id, attempt, requests, effort, cost, costComplete, usageComplete, tokens } = entry;
      information.usage.push({
        id,
        attempt,
        requests,
        effort,
        ...(cost !== undefined ? { cost } : {}),
        costComplete: costComplete === true,
        usageComplete: usageComplete === true,
        ...(tokens ? { tokens } : {}),
        choice: this.linked
          ? 'linked reviewer'
          : (this.#assignments.get(id)?.choice.key ?? 'unavailable'),
      });
      if (Buffer.byteLength(JSON.stringify(reply)) > limit) {
        information.usage.pop();
        break;
      }
      this.#shownUsage++;
    }
    this.#newDirections.clear();
    information.moreReports = this.#pending();
    if (
      Buffer.byteLength(JSON.stringify(reply)) > limit ||
      (information.moreReports &&
        !reports.length &&
        !information.questions.length &&
        !information.usage.length)
    ) {
      this.stop('failed');
      return refused('Observation too large. Narrow the scope and inspect Activity.');
    }
    if (this.#state.terminal && !information.moreReports) this.#deliveredTerminal = true;
    // Advice is optional. Never evict a report or suggest joining a partial page.
    if (!information.moreReports && !this.#state.terminal) {
      const guided = {
        ...reply,
        information: { ...information, ...this.#next(observation, requiredIds) },
      };
      if (Buffer.byteLength(JSON.stringify(guided)) <= limit) return guided;
    }
    return reply;
  }

  #pump() {
    if (!this.open() || this.#paused || !this.#started) return;
    if (!this.#valid()) {
      this.stop('interrupted');
      return;
    }
    while (this.#inflight.size < cap.concurrent) {
      let waitingForSlot = false;
      const job = this.#state.claim(this.#clock(), () => {
        const admitted = this.options.slots.admit();
        waitingForSlot = !admitted;
        return admitted;
      });
      if (!job) {
        if (!this.#pumpTimer && waitingForSlot) {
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
            { state: 'failed', reason: 'Could not prepare this assignment.' },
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
    const sent =
      result.status === 'refused' || result.status === 'queued'
        ? undefined
        : result.summary?.find((item) => item.nodeId === 'inspect')?.evidence?.requestEvidence
            ?.effort;
    const jobs = this.view.observation.jobs;
    const index = jobs.findIndex(
      (job) => job.id === task.assignment.id && job.attempt === task.attempt,
    );
    const job = jobs[index];
    this.#usage.push({
      ...(job
        ? {
            outcome: job.role + '-' + String(index + 1) + ' · ' + job.state,
            ...(job.reason ? { reason: job.reason } : {}),
          }
        : {}),
      id: task.assignment.id,
      attempt: task.attempt,
      requests,
      recipient: route.recipient,
      effort: requests ? (sent ?? 'unknown') : 'unsent',
      ...(route.effort ? { allowedEffort: route.effort } : {}),
      costComplete: 'costComplete' in result && result.costComplete === true,
      usageComplete: 'usageComplete' in result && result.usageComplete === true,
      ...('costMicrocents' in result && result.costMicrocents !== undefined
        ? { cost: result.costMicrocents }
        : {}),
      ...('tokens' in result && result.tokens ? { tokens: result.tokens } : {}),
    });
  }

  async #execute(job: AdaptiveAttempt, signal: AbortSignal) {
    const plan = this.#state.plan;
    const a = job.assignment;
    const route = this.#routes.route(a);
    const current = () => !signal.aborted && this.#state.current(job) && this.#valid();
    if (
      !plan ||
      !route ||
      !current() ||
      !(await this.#refresh(signal, a.dependsOn)) ||
      !current()
    ) {
      this.#state.settle(
        job,
        { state: 'stale', reason: 'Review changed inputs or permissions.' },
        this.#clock(),
      );
      return;
    }
    let requests = 0;
    let result: RunWorkflowResult | undefined;
    try {
      const prior = job.answer ? this.#questionEvidence.get(a.id) : undefined;
      const evidence = new AdaptiveEvidence(a, prior);
      const { gaps: required, optionalOmissions = [] } = this.view.observation;
      const gaps = [...required, ...optionalOmissions];
      const guidance = this.#guidance.get(a.id);
      const packet = assignmentPacket(
        job,
        plan,
        this.#receipts,
        gaps,
        guidance,
        this.#historical,
        route.parallelToolCalls,
      );
      const source = job.answer ? a.id : a.continueFrom?.id;
      const history = source
        ? this.#history.get(source)
        : this.options.selected?.independent
          ? undefined
          : this.options.selected?.context.history;
      if ((source && !history) || (job.answer && !prior)) {
        this.#state.settle(
          job,
          { state: 'failed', reason: 'Earlier conversation unavailable.' },
          this.#clock(),
        );
        return;
      }
      let verifiedEpoch = this.#pauseEpoch;
      const attempts: AdaptiveAttemptGuard = {
        needsRecheck: () => verifiedEpoch !== this.#pauseEpoch,
        ...(history ? { history } : {}),
        ready: async () => {
          for (;;) {
            await this.#ready(signal);
            const epoch = this.#pauseEpoch;
            if (
              !current() ||
              !(await this.#refresh(signal, a.dependsOn)) ||
              !(await evidence.current(signal)) ||
              !current()
            ) {
              if (current()) this.#state.invalidate(a.id);
              throw new Error('Check changed evidence.');
            }
            if (!this.#paused && this.#pauseEpoch === epoch) {
              verifiedEpoch = epoch;
              return;
            }
          }
        },
        invoked: () => {
          requests++;
          this.#invoked();
        },
        reserve: (logical, provider, model, effort) => {
          if (
            this.#paused ||
            !current() ||
            route.provider !== provider ||
            route.model !== model ||
            (route.effort !== undefined && route.effort !== effort) ||
            !this.#state.request(this.#clock(), logical, job)
          )
            return false;
          return true;
        },
        current: () => !this.#paused && current(),
      };
      result = await this.options.execute(
        {
          yaml: documentFor(a, route),
          route,
          inputs: { packet },
          adaptive: { attempts, projectRead: evidence.projectRead, restrict: evidence.restrict },
        },
        signal,
      );
      const outcome = assessAssignment(job, evidence, result, gaps, requests > 0);
      if (outcome.result.state === 'usable' || outcome.result.state === 'question') {
        if (
          !current() ||
          !(await evidence.current(signal)) ||
          !(await this.#refresh(signal, a.dependsOn)) ||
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
      if (outcome.globalStop) {
        // Fence new admissions and signal every live sibling before
        // releasing this slot. Existing receipts still drain on close.
        this.#globalStop ??= outcome.globalStop;
        this.stop('failed');
        return;
      }
      if (accepted && outcome.report) this.#receipts.set(a.id, outcome.report);
      if (
        outcome.question &&
        this.view.observation.jobs.some((j) => j.id === a.id && j.state === 'question')
      ) {
        this.#questions.set(a.id, outcome.question);
        this.#questionEvidence.set(a.id, evidence);
      }
      const response = accepted ? outcome.report?.text : outcome.question;
      if (response) {
        const exchanges = [...(history ?? []), { assignment: packet, response }];
        if (Buffer.byteLength(JSON.stringify(exchanges)) <= cap.perTaskBytes)
          this.#history.set(a.id, exchanges);
        else this.#history.delete(a.id);
      }
      if (guidance === this.#guidance.get(a.id)) this.#guidance.delete(a.id);
    } catch {
      this.#state.settle(
        job,
        requests
          ? { state: 'unknown', reason: 'Check the assignment and provider usage.' }
          : { state: 'failed', reason: 'No request sent. Review the assignment and its inputs.' },
        this.#clock(),
      );
    } finally {
      // Preserve this disposition before an answer or repair replaces
      // the job. Only fixed host reasons belong in Activity.
      this.#record(
        job,
        route,
        requests,
        result ?? { status: 'failed', reason: 'Delivery unavailable.' },
      );
    }
  }
}
