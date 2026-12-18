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

export type ChoiceHost = Pick<
  WorkerChoices,
  'admit' | 'retained' | 'reviewReturn' | 'workflowFacts' | 'inheritedLimit'
>;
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
  readonly #approved = new Set<string>();
  readonly #facts = new Set<string>();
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
  admitContributions(keys: readonly string[]) {
    if (!keys.length) return true;
    if (this.#linked || !this.choices.workflowFacts(keys, this.#approved, this)) return false;
    for (const key of keys) this.#facts.add(key);
    return true;
  }
  witnesses() {
    const choices = this.choices;
    const routes = [...this.#routes.values()];
    const tests = routes.map((route) => choices.retained(this.#facts, route));
    const linked = this.#linked;
    return (
      linked ??
      (() => {
        const inspect = inspectRoutes();
        return (
          tests.every((check) => check(inspect)) &&
          routes.every((route) => {
            if (route.scope !== 'inherited') return true;
            const limit = choices.inheritedLimit('workflow');
            return !limit || (!limit.expired && limit.effort === route.effort);
          })
        );
      })
    );
  }
  get recipients() {
    return [...this.#routes.values()].map(
      (route) => route.recipient + ' · ' + (route.effort ?? 'default effort'),
    );
  }
  describe(choice: WorkerChoice, synthesis = false) {
    const route = this.#routes.get(routeId(choice, synthesis));
    return route ? route.recipient + ' · ' + (route.effort ?? 'default effort') : 'unavailable';
  }
  // An approved revision can add a previously unknown reviewer. Stage the
  // claims until the same atomic decision that admits the assignments.
  extend(jobs: readonly AdaptiveAssignment[], brief: string) {
    const entries = new Map(this.#routes);
    const keys = new Set(this.#approved);
    const facts = new Set(this.#facts);
    let issue: string | undefined;
    const required = requestedRecipient(brief, 'review');
    for (const job of jobs) {
      const id = routeId(job.choice, false);
      if (!this.#routes.has(id)) {
        const next = this.choices.admit(job.choice, 'workflow', true, this);
        if ('reason' in next) {
          issue = next.reason;
          break;
        }
        this.#routes.set(id, next);
        this.#approved.add(job.choice.key);
      }
      if (!matchesRecipient(required, this.route(job))) {
        issue = 'Review the required reviewer model before continuing.';
        break;
      }
    }
    return {
      issue,
      finish: (accepted: boolean, stop: () => void) => {
        const released = new Set<string>();
        for (const job of jobs) {
          const id = routeId(job.choice, false);
          const route = this.#routes.get(id);
          if (!route || entries.has(id)) continue;
          if (accepted) this.#releases.push(route.revoke(() => stop()));
          else {
            this.#routes.delete(id);
            if (!keys.has(job.choice.key) && !released.has(job.choice.key)) {
              route.releaseClaim();
              released.add(job.choice.key);
              this.#approved.delete(job.choice.key);
            }
          }
          entries.set(id, route);
        }
        if (!accepted) for (const key of this.#facts) if (!facts.has(key)) this.#facts.delete(key);
      },
    };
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
      this.#approved.add(choice.key);
      return;
    };
    for (const choice of [plan.scout.choice, ...plan.reviewers]) {
      const reason = add(choice, false);
      if (reason) return reason;
    }
    const reason = plan.synthesis ? add(plan.synthesis, true) : undefined;
    if (reason) return reason;
    if (
      plan.reviewers.some(
        (choice) =>
          !matchesRecipient(
            requestedRecipient(brief, 'review'),
            this.#routes.get(routeId(choice, false)),
          ),
      ) ||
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
        this.choices.reviewReturn('Workflow follow-up', this.recipients.join(' · '), () => stop()),
      );
    for (const route of this.#routes.values()) this.#releases.push(route.revoke(() => stop()));
  }
  current() {
    try {
      return this.#linked
        ? this.#linked()
        : [...this.#routes.values()].every(inspectRoutes()) &&
            this.choices.workflowFacts([...this.#facts], this.#approved, this);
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
    this.#approved.clear();
    this.#facts.clear();
  }
}
