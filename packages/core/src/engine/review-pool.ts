import { ReviewAdmissionError } from './review-error.js';
/** ADR-0281. Synchronous transitions for the isolated scheduling profile.
 * No provider, filesystem, callback or automatic retry. A lease is local
 * to this pool. Its holder must finish teardown before returning it. */
import type { ReviewPosition } from '@relavium/shared';
import type { assessReview } from './review-admission.js';

type Admitted = Extract<ReturnType<typeof assessReview>, { state: 'eligible' }>;
interface Lane {
  readonly id: string;
  readonly branch: string;
  readonly route: string;
  readonly mayAsk: boolean;
}
interface Window {
  readonly now: number;
  readonly routes: ReadonlySet<string>;
  readonly authorized: boolean;
}
export interface ReviewLease {
  /** The only immediate return owner for a nested assignment. */
  readonly parent?: string;
  readonly position: string;
  readonly attempt: number;
  readonly repair: boolean;
  readonly generation: number;
  readonly route: string;
  readonly mayAsk: boolean;
}
type Resolution = 'equal' | 'different' | 'missing' | 'disputed' | 'cancelled';
type State =
  | 'pending'
  | 'ready'
  | 'joining'
  | 'running'
  | 'waiting'
  | 'stopping'
  | 'skipped'
  | Resolution;
interface Node {
  readonly job: ReviewPosition;
  readonly lane: Lane;
  readonly dependants: Node[];
  readonly index: number;
  unmet: number;
  state: State;
  since: number;
}
const verified = (state: State) => state === 'equal' || state === 'different';

export class ReviewPool {
  readonly #admitted: Admitted;
  readonly #nodes = new Map<string, Node>();
  readonly #ready = new Map<string, Set<Node>>();
  readonly #parents: ReviewLease[] = [];
  readonly #leads: number;
  readonly #live = new Map<ReviewLease, Node>();
  readonly #waiting = new Map<ReviewLease, number>();
  #attempts = 0;
  #stopped = false;
  #replaced = false;
  #holding = false;
  #time: number;
  readonly #questions = new Map<ReviewLease, number>();

  constructor(admitted: Admitted, lanes: readonly Lane[]) {
    this.#admitted = admitted;
    this.#time = admitted.start;
    this.#leads = admitted.residency?.leads.length ?? 0;
    if (lanes.length !== admitted.plan.positions.length)
      throw new ReviewAdmissionError('invalid_review', 'Missing review routes.');
    for (const [index, job] of admitted.plan.positions.entries()) {
      const lane = lanes[index];
      if (
        !lane ||
        lane.id !== job.id ||
        !lane.branch ||
        !lane.route ||
        lane.mayAsk !== Boolean(admitted.reservations[index]?.questions)
      )
        throw new ReviewAdmissionError(
          'invalid_review',
          'Review route does not match its position.',
        );
      const node: Node = {
        job,
        index,
        lane: Object.freeze({ ...lane }),
        dependants: [],
        unmet: job.after.length,
        state: 'pending',
        since: this.#time,
      };
      for (const prior of job.after) {
        const source = this.#nodes.get(prior);
        if (!source)
          throw new ReviewAdmissionError('invalid_review', 'Missing review prerequisite.');
        source.dependants.push(node);
      }
      this.#nodes.set(job.id, node);
      if (!node.unmet && (!this.#leads || !index)) this.#enqueue(node);
    }
  }
  get expires() {
    return this.#admitted.expires;
  }
  /** Nested returns belong to the immediate parent. The flat
   * comparison journal cannot represent their audience. */
  get nested() {
    return this.#leads > 0;
  }
  get plan() {
    return this.#admitted.plan;
  }

  #joined(node: Node) {
    if (node.state !== 'joining') return false;
    for (const child of this.#nodes.values())
      if (child.index > node.index && !verified(child.state)) return false;
    return true;
  }

  reservation(lease: ReviewLease, now = this.#time) {
    if (!Number.isSafeInteger(now) || now < this.#time || now >= this.expires) return;
    const entry = this.#live.get(lease);
    if (!entry || this.#stopped || (entry.state !== 'running' && !this.#joined(entry))) return;
    return this.#admitted.reservations[lease.repair ? this.#nodes.size : entry.index];
  }

  #advance(now: number) {
    if (!Number.isSafeInteger(now) || now < this.#time) return false;
    this.#time = now;
    return true;
  }
  #enqueue(node: Node) {
    node.state = 'ready';
    node.since = this.#time;
    const branch = node.lane.branch;
    const queue = this.#ready.get(branch) ?? new Set<Node>();
    queue.add(node);
    this.#ready.set(branch, queue);
  }
  #available(window: Window) {
    const summary = this.#admitted.summary;
    return (
      !this.#stopped &&
      !this.#holding &&
      window.authorized &&
      this.#advance(window.now) &&
      window.now < this.#admitted.expires &&
      this.#live.size < summary.residents &&
      this.#attempts < summary.attempts
    );
  }
  #issue(node: Node, repair = false) {
    node.state = 'running';
    const parent = this.#parents.at(-1);
    const questions =
      this.#admitted.reservations[repair ? this.#nodes.size : node.index]?.questions ?? 0;
    const lease = Object.freeze({
      ...(parent ? { parent: parent.position } : {}),
      position: node.job.id,
      attempt: ++this.#attempts,
      repair,
      generation: this.#admitted.plan.generation,
      route: node.lane.route,
      mayAsk: questions > 0,
    });
    this.#questions.set(lease, questions);
    this.#live.set(lease, node);
    if (node.index < this.#leads) this.#parents.push(lease);
    return lease;
  }

  /** After request and tool teardown. Retain the lead and its return
   * slot. Only its direct children become eligible in this transition. */
  join(lease: ReviewLease, now: number) {
    const node = this.#live.get(lease);
    if (
      node?.state !== 'running' ||
      lease !== this.#parents.at(-1) ||
      !this.#advance(now) ||
      now >= this.expires
    )
      return false;
    node.state = 'joining';
    const next = node.index + 1;
    for (const child of this.#nodes.values()) {
      if (child.state !== 'pending' || child.index < next) continue;
      if (next === this.#leads || child.index === next) this.#enqueue(child);
    }
    return true;
  }

  /** Rotate only the granted section. A busy route retains its place.
   * Admission order breaks ties within a section. */
  claim(window: Window) {
    if (!this.#available(window)) return;
    const last = this.#live.size + 1 === this.#admitted.summary.residents;
    // Keep the first eligible questioner in reserve while looking for
    // independent work that can use this window. Only a grant rotates
    // the queue. No route or readiness counts survive across windows.
    let fallback: Node | undefined;
    let chosen: Node | undefined;
    for (const queue of this.#ready.values()) {
      let asking: Node | undefined;
      for (const node of queue) {
        if (!window.routes.has(node.lane.route)) continue;
        if (last && node.lane.mayAsk) {
          if (!fallback && (!asking || node.index < asking.index)) asking = node;
        } else if (!chosen || node.index < chosen.index) chosen = node;
      }
      if (chosen) break;
      fallback ??= asking;
    }
    const node = chosen ?? fallback;
    if (!node) return;
    const section = node.lane.branch;
    const queue = this.#ready.get(section);
    if (!queue?.delete(node)) return;
    this.#ready.delete(section);
    if (queue.size) this.#ready.set(section, queue);
    return this.#issue(node);
  }

  /** Called only after the return owner checks and commits the evidence.
   * One attempt can release capacity once, even after cancellation. */
  settle(lease: ReviewLease, result: Resolution, now: number) {
    const node = this.#live.get(lease);
    if (!node || !this.#advance(now)) return false;
    // Teardown can beat the expiry wake. After the deadline only the
    // physical release matters, regardless of descendant callback order.
    if (now >= this.expires) this.#parents.length = 0;
    else if (node.index < this.#leads && !this.#stopped) {
      // A return cannot abandon an occupied descendant. Stop the tree
      // explicitly to cancel live work. A failed join can never certify
      // a successful parent.
      if (this.#parents.at(-1) !== lease || this.#live.size !== this.#parents.length) return false;
      if (verified(result)) {
        if (!this.#joined(node)) return false;
      } else {
        this.#ready.clear();
        for (const child of this.#nodes.values())
          if (child.state === 'pending' || child.state === 'ready') child.state = 'cancelled';
      }
      this.#parents.pop();
      node.state = 'running';
    }
    this.#waiting.delete(lease);
    this.#live.delete(lease);
    this.#questions.delete(lease);
    if (node.state !== 'running' || this.#stopped || now >= this.#admitted.expires) {
      node.state = 'cancelled';
      return false;
    }
    node.state = result;
    if (!verified(result)) return true;
    for (const next of node.dependants) {
      if (--next.unmet !== 0) continue;
      const condition = next.job.when;
      if (condition && this.#nodes.get(condition.position)?.state !== condition.outcome)
        next.state = 'skipped';
      else this.#enqueue(next);
    }
    return true;
  }

  repair(window: Window) {
    const id = this.#admitted.plan.replacement;
    if (!id || this.#replaced || this.#ready.size || this.#live.size || !this.#available(window))
      return;
    const node = this.#nodes.get(id);
    if (node?.state !== 'missing' || !window.routes.has(node.lane.route)) return;
    this.#replaced = true;
    return this.#issue(node, true);
  }
  question(lease: ReviewLease, now: number, until: number) {
    const node = this.#live.get(lease);
    if (
      !node ||
      !lease.mayAsk ||
      node.state !== 'running' ||
      !this.#advance(now) ||
      !Number.isSafeInteger(until) ||
      until <= now ||
      until > this.#admitted.expires ||
      !this.#questions.get(lease)
    )
      return false;
    this.#questions.set(lease, (this.#questions.get(lease) ?? 1) - 1);
    node.state = 'waiting';
    this.#waiting.set(lease, until);
    return true;
  }
  answer(lease: ReviewLease, now: number) {
    const node = this.#live.get(lease);
    const until = this.#waiting.get(lease);
    if (!node || until === undefined || !this.#advance(now) || now >= until || this.#holding)
      return false;
    this.#waiting.delete(lease);
    node.state = 'running';
    return true;
  }

  /** Return owners to cancel. Expiry never releases a physical resource. */
  expire(now: number) {
    const stop: ReviewLease[] = [];
    if (!this.#advance(now)) return stop;
    if (now >= this.#admitted.expires) return this.stop();
    for (const [lease, until] of this.#waiting)
      if (until <= now) {
        const node = this.#live.get(lease);
        this.#waiting.delete(lease);
        if (node) {
          node.state = 'stopping';
          stop.push(lease);
        }
      }
    return stop;
  }
  hold(value: boolean) {
    this.#holding = value;
  }
  stop() {
    if (this.#stopped) return [];
    this.#stopped = true;
    this.#parents.length = 0;
    this.#ready.clear();
    this.#waiting.clear();
    const stop: ReviewLease[] = [];
    for (const [lease, node] of this.#live) {
      if (node.state !== 'stopping') stop.push(lease);
      node.state = 'stopping';
    }
    for (const node of this.#nodes.values())
      if (node.state === 'ready' || node.state === 'pending') node.state = 'cancelled';
    return this.#leads ? stop.reverse() : stop;
  }
  /** A snapshot never advances the clock, rotates a section, or releases
   * an expired question. The host supplies the same routes as for claim. */
  inspect(now: number, routes?: ReadonlySet<string>) {
    let ready = 0,
      routable = 0,
      stopping = 0;
    let supported = 0,
      oldestReadyMs = 0;
    const gaps: string[] = [],
      positions: { id: string; state: State }[] = [];
    for (const [id, node] of this.#nodes) {
      if (verified(node.state)) supported++;
      if (node.state === 'stopping') stopping++;
      if (node.state === 'ready') {
        ready++;
        if (routes?.has(node.lane.route)) routable++;
        oldestReadyMs = Math.max(oldestReadyMs, now - node.since);
      }
      if (node.state === 'missing' || node.state === 'disputed') gaps.push(id);
      positions.push({ id, state: node.state });
    }
    const full = this.#live.size >= this.#admitted.summary.residents;
    const wait = () => {
      if (this.#stopped || (!ready && !this.#waiting.size)) return;
      const until = Math.min(this.expires, ...this.#waiting.values());
      if (!Number.isSafeInteger(now) || now < this.#time || now >= this.expires)
        return { cause: 'clock', until } as const;
      if (this.#holding) return { cause: 'hold', until } as const;
      if (this.#waiting.size && (full || !ready) && this.#waiting.size === this.#live.size)
        return { cause: 'questions', until } as const;
      if (full || (!ready && stopping))
        return { cause: stopping ? 'teardown' : 'residents', until } as const;
      if (!ready && this.#waiting.size) return { cause: 'questions', until } as const;
      if (ready && routes && !routable) return { cause: 'routes', until } as const;
      return undefined;
    };
    return {
      ready,
      stopping,
      wait: wait(),
      positions,
      supported,
      gaps,
      oldestReadyMs,
      attempts: this.#attempts,
      residents: this.#live.size,
      waiting: this.#waiting.size,
      holding: this.#holding,
      stopped: this.#stopped,
    };
  }
}
