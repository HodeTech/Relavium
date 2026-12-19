import { adaptiveJobDocument } from '@relavium/authoring';
import type { AdaptiveAssignment } from '@relavium/core';
import type { AdaptivePlan, WorkerChoice } from '@relavium/shared';
import {
  inspectRoutes,
  type ConnectionCaptures,
  type WorkerChoices,
  type WorkerRoute,
} from '../delegation/worker-choices.js';
import { requestedRecipient, matchesRecipient } from './adaptive-intent.js';
import { feasibleRead } from './adaptive-evidence.js';

export type ChoiceHost = Pick<
  WorkerChoices,
  'admit' | 'retained' | 'reviewReturn' | 'workflowFacts' | 'identifyAssignment' | 'watch'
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
  undisclosed(keys: readonly string[]) {
    return keys.some((key) => !this.#facts.has(key));
  }
  describeFacts(keys: readonly string[]) {
    if (!keys.length) return [];
    if (this.#linked) return;
    return this.choices.workflowFacts(keys, this.#approved, this);
  }
  confirmFacts(keys: readonly string[], shown: readonly string[]) {
    if (!keys.length) return true;
    const current = this.describeFacts(keys);
    if (!current || JSON.stringify(shown) !== JSON.stringify(current)) return false;
    for (const key of keys) this.#facts.add(key);
    return true;
  }
  identify(revision: number) {
    this.choices.identifyAssignment(this, 'Project workflow', revision);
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
        return tests.every((check) => check(inspect));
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
    const captures: ConnectionCaptures = new Map();
    const add = (choice: WorkerChoice, synthesis: boolean) => {
      const id = routeId(choice, synthesis);
      if (this.#routes.has(id)) return;
      const selected = this.choices.admit(
        choice,
        synthesis ? 'synthesis' : 'workflow',
        !synthesis,
        this,
        captures,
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
    // A linked reviewer can still depend on another recipient's
    // reviewed evidence. Its own route only sees direct withdrawals.
    this.#releases.push(
      this.choices.watch((inspect) => {
        if (this.#linked) {
          if (!this.current()) stop();
        } else if (
          this.#facts.size &&
          !this.choices.workflowFacts([...this.#facts], this.#approved, this, inspect)
        )
          stop();
      }),
    );
    for (const route of this.#routes.values()) this.#releases.push(route.revoke(() => stop()));
  }
  current(check?: object) {
    try {
      const inspect = inspectRoutes(check);
      return this.#linked
        ? this.#linked()
        : [...this.#routes.values()].every(inspect) &&
            this.choices.workflowFacts([...this.#facts], this.#approved, this, inspect) !==
              undefined;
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
