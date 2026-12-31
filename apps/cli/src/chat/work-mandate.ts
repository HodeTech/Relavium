import type { WorkTarget } from '../delegation/report-selection.js';
import type { ToolRegistry } from '@relavium/core';
import { z } from 'zod';
import {
  AdaptiveOperationSchema,
  ModelInquirySchema,
  DelegationControlSchema,
} from '@relavium/shared';
import type { DelegationDelegates } from '../delegation/port.js';

type Call = Parameters<ToolRegistry['dispatch']>[0];
const workflowInquiry = z
  .object({
    view: z.literal('models'),
    inquiry: ModelInquirySchema,
    page: z.number().int().positive().safe().optional(),
  })
  .strict();
const adaptiveCall = z.object({ adaptive: AdaptiveOperationSchema }).strict();
const launches = new Set(['delegate_task', 'invoke_agent', 'run_workflow', 'author_workflow']);
type Origin = 'assignment' | 'user' | 'automatic' | 'single-read-return' | 'attachment' | 'derived';

/** Bound by the host holding the turn lock. Model text, tool results,
 * project instructions and relay cards cannot manufacture an origin. */
export class WorkMandate {
  #origin: Origin | undefined;
  #adaptive: import('@relavium/core').AdaptiveWorkflowHost | undefined;
  #textOnly = false;
  get textOnly() {
    return this.#textOnly;
  }
  explain() {
    if (!this.#origin || this.#target || this.#adaptive)
      throw new Error('Explanation unavailable in this turn.');
    this.#textOnly = true;
  }
  get adaptive() {
    return this.#adaptive;
  }
  restrict(host: import('@relavium/core').AdaptiveWorkflowHost) {
    if (
      !this.#origin ||
      this.#target ||
      this.#adaptive ||
      this.#textOnly ||
      (!host.previewOnly && !this.user)
    )
      throw new Error('Workflow unavailable in this turn.');
    this.#adaptive = host;
  }
  get statusOnly() {
    return this.#origin === 'single-read-return';
  }
  workflowOffer(id: string) {
    if (this.#textOnly) return false;
    if (this.statusOnly) return id === 'delegation_status';
    if (this.#origin === 'automatic' && !this.#adaptive && launches.has(id)) return false;
    return (
      !this.#adaptive ||
      (this.#adaptive.open?.() !== false &&
        (id === 'run_workflow' ||
          (id === 'delegation_status' && !this.#adaptive.linked) ||
          id === 'ask_user'))
    );
  }
  #target: WorkTarget | undefined;
  #claim: 'available' | 'taken' | 'accepted' = 'available';
  #turn: object = {};
  get turn() {
    return this.#turn;
  }
  get targeted() {
    return !!this.#target;
  }
  /** Capture once per request. Dispatch still owns the atomic claim. */
  targetOffer(): string | false | undefined {
    if (!this.#target) return;
    if (this.#claim !== 'available' || !this.#target.current()) return false;
    return this.#target.intent === 'continue' ? 'delegation_control' : 'delegate_task';
  }
  get accepted() {
    return this.#claim === 'accepted';
  }
  /** Taking an action prevents replay even if the host refuses it. */
  accept(target: WorkTarget) {
    if (this.#claim === 'taken' && this.#target === target) this.#claim = 'accepted';
  }
  take() {
    if (
      this.#claim !== 'available' ||
      !this.#target?.current() ||
      this.#observe?.(this.#target.id) !== this.#target.revision
    )
      return;
    this.#claim = 'taken';
    return this.#target;
  }
  #observe: ReturnType<NonNullable<DelegationDelegates['observe']>> | undefined;
  get observed() {
    return this.#observe;
  }
  get assigned() {
    return this.#origin === 'assignment';
  }
  get user() {
    return this.#origin === 'user';
  }
  begin(origin: Origin, target?: WorkTarget) {
    this.#turn = {};
    this.#target = target;
    this.#claim = 'available';
    this.#origin = origin;
    this.#observe = undefined;
    return () => {
      this.#textOnly = false;
      this.#adaptive = undefined;
      this.#origin = undefined;
      this.#target = undefined;
      this.#claim = 'available';
      this.#observe = undefined;
    };
  }

  offered(delegation?: DelegationDelegates) {
    this.#observe = delegation?.observe?.();
  }

  check(calls: readonly Call[]): string | undefined {
    if (this.#textOnly && calls.length) return 'Explain the example in text without using tools.';
    if (this.statusOnly) {
      return calls.some((call) => call.name !== 'delegation_status' || call.providerExecuted)
        ? 'Automatic single-read results allow status checks only. Report distinct workers and gaps. Do not start, retry or replace work.'
        : undefined;
    }
    if (this.#adaptive) return this.#checkProject(calls, this.#adaptive);
    if (this.#target) return this.#checkTarget(calls, this.#target);
    return this.#checkChanges(calls);
  }
  #checkProject(calls: readonly Call[], project: NonNullable<WorkMandate['adaptive']>) {
    const blocked =
      'Use one local model inquiry, question or workflow action for the active project.';
    const [call] = calls;
    if (!call || calls.length !== 1 || call.providerExecuted || !this.workflowOffer(call.name))
      return blocked;
    if (call.name === 'ask_user') return;
    if (call.name === 'delegation_status') {
      if (project.linked) return blocked;
      const inquiry = workflowInquiry.safeParse(call.args);
      return inquiry.success && ['workflow', 'synthesis'].includes(inquiry.data.inquiry.purpose)
        ? undefined
        : blocked;
    }
    const op = adaptiveCall.safeParse(call.args);
    if (!op.success) return this.#invalidProject(op.error, project);
    if (
      project.linked
        ? !['follow', 'observe', 'pause', 'resume', 'answer', 'skip', 'stop'].includes(
            op.data.adaptive.action,
          )
        : op.data.adaptive.action === 'follow'
    )
      return blocked;
    return !project.previewOnly || op.data.adaptive.action === 'preview' ? undefined : blocked;
  }
  #invalidProject(error: z.ZodError, project: NonNullable<WorkMandate['adaptive']>) {
    // Only the closed schema's field paths, never rejected keys or values.
    const fields = error.issues.slice(0, 4).map((issue) => issue.path.join('.') || 'adaptive');
    const extra = error.issues.some((issue) => issue.code === 'unrecognized_keys');
    const extraHint = project.linked
      ? ' Remove extra fields.'
      : ' Remove extra fields. Only start and preview take plan.';
    const lookupHint = project.linked ? '' : ' Use lookup with page to recover them.';
    return (
      'Check ' +
      fields.join(', ') +
      '. Use one adaptive object, a fresh operation ID and the fields for this action.' +
      (extra ? extraHint : '') +
      (!project.linked && fields.some((field) => field.includes('.covers'))
        ? ' Copy exact IDs from information.requiredIds into covers. File paths belong in inputs.'
        : '') +
      (project.started ? ' Copy run and base from run and revision.' + lookupHint : '')
    );
  }
  #checkTarget(calls: readonly Call[], target: WorkTarget) {
    const [only] = calls;
    const blocked =
      'Use only the selected worker action in a single call. Review the selection in Activity if it changed.';
    if (
      this.#claim !== 'available' ||
      !only ||
      calls.length !== 1 ||
      only.providerExecuted ||
      !target.current() ||
      this.#observe?.(target.id) !== target.revision
    )
      return blocked;
    if (target.intent !== 'continue') {
      if (only.name !== 'delegate_task') return blocked;
      if (z.object({ single_read: z.literal(true) }).safeParse(only.args).success)
        return 'A selected Activity action cannot guarantee a single read. Start a separate direct assignment.';
      return;
    }
    const parsed = DelegationControlSchema.safeParse(only.args);
    if (only.name !== 'delegation_control' || !parsed.success) return blocked;
    const { id, action, assignmentRevision } = parsed.data;
    return action === 'send' &&
      (id === target.id || id === 'selected') &&
      (assignmentRevision === undefined || assignmentRevision === target.revision)
      ? undefined
      : blocked;
  }
  #recordChange(
    id: string,
    action: string,
    assignmentRevision: number | undefined,
    changed: Set<string>,
  ) {
    const observed = this.#observe?.(id);
    if (
      this.#observe &&
      (observed === undefined ||
        (assignmentRevision !== undefined && observed !== assignmentRevision))
    )
      return 'Worker changed. Refresh delegation_status with view contexts before trying again.';
    if (action === 'report') return undefined;
    if (changed.has(id)) return 'Send only one change per worker per response.';
    changed.add(id);
    return undefined;
  }
  #canLaunch() {
    return this.#origin === undefined || this.#origin === 'assignment' || this.user;
  }
  #checkChanges(calls: readonly Call[]) {
    const changed = new Set<string>();
    for (const call of calls) {
      if (call.name === 'delegation_control') {
        const result = DelegationControlSchema.safeParse(call.args);
        if (!result.success) continue;
        const { action, id, assignmentRevision } = result.data;
        const issue = this.#recordChange(id, action, assignmentRevision, changed);
        if (issue) return issue;
        if (action !== 'send') continue;
      } else if (!launches.has(call.name)) continue;
      if (!this.#canLaunch())
        return this.#origin === 'automatic'
          ? 'This automatic return cannot authorize new work. Report what started and what is missing. Do not retry.'
          : 'Only a new user instruction can authorize this work.';
    }
    return undefined;
  }
}
