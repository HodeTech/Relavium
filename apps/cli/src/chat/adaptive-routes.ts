import { adaptiveJobDocument } from '@relavium/authoring';
import type { AdaptiveAssignment } from '@relavium/core';
import type { AdaptivePlan, WorkerChoice } from '@relavium/shared';
import {
  inspectRoutes,
  type WorkerChoices,
  type WorkerRoute,
} from '../delegation/worker-choices.js';
import { requestedRecipient, matchesRecipient } from './adaptive-intent.js';
import { feasibleRead } from './adaptive-evidence.js';

export type ChoiceHost = Pick<WorkerChoices, 'admit' | 'retained' | 'reviewReturn'>;
const routeId = (choice: WorkerChoice, synthesis: boolean) =>
  JSON.stringify([synthesis, choice.key, choice.effort]);
export function documentFor(assignment: AdaptiveAssignment, route: WorkerRoute) {
  return adaptiveJobDocument({
    assignment,
    model: route.model,
    provider: route.provider,
    ...(route.effort ? { effort: route.effort } : {}),
  });
}

/** Task grants refer to one foreground workflow. Each occurrence still
 * gets its own resolver. No positional lookup or portable account name. */
export class AdaptiveRoutes {
  readonly #routes = new Map<string, WorkerRoute>();
  readonly #releases: (() => void)[] = [];
  constructor(
    readonly choices: ChoiceHost,
    readonly tools: readonly string[],
  ) {}
  #linked: (() => boolean) | undefined;
  bind(job: AdaptiveAssignment, route: WorkerRoute, current: () => boolean) {
    this.#routes.set(routeId(job.choice, false), route);
    this.#linked = current;
  }
  witnesses() {
    const tests = [...this.#routes.values()].map((route) => this.choices.retained([], route));
    const linked = this.#linked;
    return linked ?? (() => tests.every((check) => check()));
  }
  get recipients() {
    return [...this.#routes.values()].map(
      (route) => route.recipient + ' · ' + (route.effort ?? 'default effort'),
    );
  }
  get crossing() {
    return [...this.#routes.values()].some((route) => route.scope !== 'inherited');
  }
  route(a: AdaptiveAssignment) {
    return this.#routes.get(routeId(a.choice, a.role === 'synthesis'));
  }
  resolve(plan: AdaptivePlan, brief: string) {
    const add = (choice: WorkerChoice, synthesis: boolean) => {
      const id = routeId(choice, synthesis);
      if (this.#routes.has(id)) return;
      const selected = this.choices.admit(
        choice,
        synthesis ? 'synthesis' : 'workflow',
        !synthesis,
        this,
      );
      if ('reason' in selected) return selected.reason;
      this.#routes.set(id, selected);
      return;
    };
    for (const choice of [plan.scout.choice, ...plan.reviewers]) {
      const reason = add(choice, false);
      if (reason) return reason;
    }
    const reason = plan.synthesis ? add(plan.synthesis, true) : undefined;
    if (reason) return reason;
    if (
      !matchesRecipient(
        requestedRecipient(brief, 'scout'),
        this.#routes.get(routeId(plan.scout.choice, false)),
      ) ||
      !matchesRecipient(
        requestedRecipient(brief, 'synthesis'),
        plan.synthesis ? this.#routes.get(routeId(plan.synthesis, true)) : undefined,
      )
    )
      return 'Required model unavailable for this role. Review Models or agree on a revised brief before starting.';
    return;
  }
  check(jobs: readonly AdaptiveAssignment[]) {
    if (!this.current()) return false;
    for (const job of jobs) {
      const route = this.route(job);
      if (!route || !feasibleRead(job) || job.tools.some((id) => !this.tools.includes(id)))
        return false;
      documentFor(job, route);
    }
    return true;
  }
  watch(stop: () => void) {
    if (this.#linked)
      this.#releases.push(
        this.choices.reviewReturn('Workflow follow-up', this.recipients.join(' · '), stop),
      );
    for (const route of this.#routes.values()) this.#releases.push(route.revoke(stop));
  }
  current() {
    try {
      return this.#linked ? this.#linked() : [...this.#routes.values()].every(inspectRoutes());
    } catch {
      return false;
    }
  }
  release(used: boolean) {
    for (const release of this.#releases.splice(0)) release();
    if (!this.#linked)
      for (const route of this.#routes.values()) {
        if (used) route.releaseReturn();
        else route.releaseClaim();
      }
    this.#routes.clear();
  }
}
