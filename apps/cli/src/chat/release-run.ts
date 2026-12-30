import {
  prepareReleaseStorage,
  type ReleaseStorage,
  type ActiveReleaseStorage,
} from './release-recovery.js';
import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import {
  ReleaseBook,
  type ReleaseLease,
  type ReleaseReceipt,
  type ReleaseRepair,
  type ReleasePartial,
  type AgentDefinition,
  type ReviewWindow,
} from '@relavium/core';
import { priceModel, estimateResolvedRequestCost } from '@relavium/llm';
import { isBuiltInLlmProviderId } from '@relavium/shared';
import { retainConnection } from '../engine/providers.js';
import { verifiedOfficialTextRoute } from '../engine/verified-text-route.js';
import { assertPrivateEffort } from '../authoring/private-effort.js';
import { observePathIdentity, samePathIdentity } from '../run-core/artifact-identity.js';
import type { DelegationHost, DelegationTree } from '../delegation/host.js';
import type { DelegationSessionFactoryOptions } from '../delegation/session.js';
import type { GovernorWiring } from './session-host.js';
import { forecastReviewCost } from '../delegation/review-cost.js';
import { sharedWindow } from './comparison-host.js';
import type { ReleaseInput } from './release-input.js';
import { runReleaseReader, releaseProcedure } from './release-reader.js';

type Reserve = NonNullable<GovernorWiring['reserveRelease']>;
type Funds = NonNullable<ReturnType<Reserve>>;
export interface ReleaseContext {
  readonly storage?: ReleaseStorage;
  readonly host: DelegationSessionFactoryOptions;
  readonly delegation: Pick<DelegationHost, 'releasePolicy'>;
  /** Separate host qualification for the exact route and group size. */
  readonly enabled: (provider: string, model: string, maximum: number) => boolean;
  readonly publish: () => void;
}
const inputBound = 8192;
const turnMs = 5000;
const closeMs = 10000;
interface Port {
  readonly storage: ActiveReleaseStorage | undefined;
  readonly host: DelegationSessionFactoryOptions;
  readonly agent: AgentDefinition;
  readonly source: ReleaseInput;
  readonly tree: DelegationTree;
  readonly current: () => boolean;
  readonly reserve: (assignments: number) => Funds | undefined;
  readonly price: ReturnType<typeof priceModel>;
  readonly perRequest: number;
  readonly deadline: number;
  readonly window: ReviewWindow;
  readonly publish: () => void;
}
/** Keeps the general comparison unchanged. This separate table has a
 * two-request procedure per reader, bound to the approved input order. */
export function reviewRelease(context: ReleaseContext, source: ReleaseInput) {
  const { host, delegation } = context;
  const original = delegation.releasePolicy();
  const parent = host.parentUsage;
  const governor = parent?.governor;
  const reserve = governor?.reserveRelease;
  const plan = structuredClone(source.plan);
  const positions = plan.sections.length * 10;
  if (
    !original ||
    !parent?.bindChild ||
    parent.sessionId !== original.sessionId ||
    !original.rootCap ||
    original.rootCap !== parent.usdMaximum ||
    !reserve ||
    governor.exposureMicrocents === undefined ||
    !source.current()
  )
    return;
  const { capture, ...terms } = original;
  const { provider, model, effort, tree } = terms;
  if (!context.enabled(provider, model, positions) || !isBuiltInLlmProviderId(provider)) return;
  const route = verifiedOfficialTextRoute(host.providers, provider, model);
  const connection = host.providers.captureConnection?.(provider);
  const binding = capture();
  if (!binding?.() || !connection?.() || !route) return;
  const workspace = observePathIdentity(host.cwd, 'directory');
  const price = structuredClone(priceModel(model, parent.resolvePrice));
  const output = Math.min(1024, host.chat.maxTokens ?? 1024, price.maxOutputTokens);
  if (
    price.provider !== provider ||
    !Number.isSafeInteger(output) ||
    output < 512 ||
    price.inputPerMtokMicrocents <= 0 ||
    price.outputPerMtokMicrocents <= 0 ||
    (terms.workerTokens > 0 && terms.workerTokens < 2 * (inputBound + output))
  )
    return;
  assertPrivateEffort(provider, model, effort, output);
  const estimate = estimateResolvedRequestCost(
    model,
    inputBound,
    output,
    [],
    parent.resolvePrice,
    true,
  );
  if (estimate.kind !== 'priced' || estimate.unpricedModalities.length || estimate.microcents <= 0)
    return;
  const perRequest = estimate.microcents;
  const perReader = 2 * perRequest;
  if (terms.workerCost > 0 && terms.workerCost < perReader) return;
  const fits = (assignments: number) =>
    forecastReviewCost({
      cap: terms.rootCap,
      spent: governor.exposureMicrocents ?? Infinity,
      outstanding: 0,
      starts: Array.from({ length: assignments }, () => ({ direct: true, microcents: perReader })),
      close: 0,
    }).state === 'fits';
  const residents = Math.min(4, terms.workers || 4);
  const now = host.now(),
    reviewBy = now + 30 * 60_000;
  const liveMs = 300000;
  const duration = (assignments: number) => Math.ceil(assignments / residents) * turnMs + closeMs;
  if (!fits(positions) || !Number.isSafeInteger(reviewBy) || duration(positions) >= liveMs) return;
  const active = () => {
    try {
      const policy = delegation.releasePolicy();
      return (
        context.enabled(provider, model, positions) &&
        !!policy &&
        policy.tree === tree &&
        host.parentUsage === parent &&
        parent.governor === governor &&
        connection() &&
        binding() &&
        isDeepStrictEqual({ ...policy, capture }, original) &&
        samePathIdentity(workspace, observePathIdentity(host.cwd, 'directory')) &&
        isDeepStrictEqual(route, verifiedOfficialTextRoute(host.providers, provider, model)) &&
        isDeepStrictEqual(price, priceModel(model, parent.resolvePrice))
      );
    } catch {
      return false;
    }
  };
  const agent: AgentDefinition = {
    id: 'release-reader',
    provider,
    model,
    tools: ['read_file'],
    max_tokens: output,
    system_prompt: releaseProcedure,
    limits: { max_turns: 2, max_tool_turns: 1 },
    ...(effort ? { reasoning_effort: effort } : {}),
  };
  const quote = (assignments: number, expires: number) => {
    const start = host.now();
    if (
      start < now ||
      start + duration(assignments) >= expires ||
      !active() ||
      !source.current() ||
      !fits(assignments)
    )
      return;
    return reserve({ provider, model, assignments, perRequest, retry: false });
  };

  const recovery =
    context.storage && prepareReleaseStorage(context.storage, plan, parent.sessionId);
  if (context.storage && !recovery) return;
  const view = Object.freeze({
    storage: recovery?.terms,
    id: randomUUID(),
    operation: plan.operation,
    recipient: plan.recipient,
    provider,
    model,
    effort: effort ?? 'default',
    output,
    residents,
    reviewBy,
    liveMs,
    positions,
    initial: plan.sections.length * 9,
    conditional: plan.sections.length,
    originals: plan.sections.length * 45,
    requests: positions * 2,
    perReader,
    maximum: positions * perReader,
    cap: terms.rootCap,
  });
  let consumed = false;
  return {
    view,
    current: () =>
      !consumed &&
      (!recovery || recovery.current()) &&
      host.now() >= now &&
      host.now() < reviewBy &&
      active() &&
      source.current() &&
      fits(positions),
    confirm(shown: typeof view, consent?: typeof view.storage) {
      if (consumed || shown !== view || (recovery && (!consent || consent !== recovery.terms)))
        return;
      consumed = true;
      const started = host.now();
      if (started < now || started >= reviewBy || !Number.isSafeInteger(started)) return;
      const expires = started + liveMs;
      const book = new ReleaseBook(plan, { now: started, expires, residents, attempts: positions });
      const window = sharedWindow(provider, started, expires, 4);
      if (window.limit < residents || !isDeepStrictEqual(plan, source.plan)) return;
      const funds = quote(positions, expires);
      if (!funds) return;
      let storage: ActiveReleaseStorage | undefined;
      try {
        if (recovery && consent) storage = recovery.activate(consent);
      } catch {
        funds.release();
        return;
      }
      const port: Port = {
        storage,
        host: { ...host, providers: retainConnection(host.providers, provider, connection) },
        tree,
        agent,
        source,
        current: active,
        reserve: (count) => quote(count, expires),
        price,
        perRequest,
        deadline: expires,
        window,
        publish: context.publish,
      };
      return new ReleaseRun(port, book, funds);
    },
  };
}

export class ReleaseRun {
  readonly #id = randomUUID();
  readonly #port: Port;
  readonly #book: ReleaseBook;
  readonly #active = new Map<ReleaseLease, AbortController>();
  readonly #wake = new Set<() => void>();
  #funds: Funds;
  #done: Promise<void>;
  #busy = true;
  #index = 0;
  #spending = false;
  readonly #paused = new Set<string>();
  #pause = false;
  #storageFailed = false;
  #stopped = false;
  #repair: ReleaseRepair | undefined;
  constructor(port: Port, book: ReleaseBook, funds: Funds) {
    this.#port = port;
    this.#book = book;
    this.#funds = funds;
    this.#done = Promise.resolve().then(() => this.#drain());
  }
  get perReader() {
    return this.#port.perRequest * 2;
  }
  get done() {
    return this.#done;
  }
  #changed() {
    this.#repair = undefined;
    for (const signal of [...this.#wake]) signal();
    try {
      this.#port.publish();
    } catch {
      this.stop();
    }
  }
  #wait() {
    return new Promise<void>((resolve) => {
      const wake = () => {
        clearTimeout(timer);
        this.#wake.delete(wake);
        resolve();
      };
      const timer = setTimeout(wake, 50);
      this.#wake.add(wake);
    });
  }
  #now() {
    return this.#port.host.now();
  }
  #visible() {
    try {
      if (this.#port.current() && this.#port.source.current()) return true;
    } catch {
      // Withhold the entire batch on an unreadable originating grant.
    }
    this.stop('withdrawn');
    return false;
  }
  evidence(assignment: number) {
    if (!this.#visible()) return;
    return this.#book.evidence(assignment, this.#now());
  }
  partial() {
    if (this.#busy || this.#stopped || !this.#visible()) return;
    this.#repair = undefined;
    return this.#book.partial(this.#now());
  }
  acceptPartial(view: ReleasePartial) {
    if (
      this.#busy ||
      this.#stopped ||
      !this.#visible() ||
      !this.#book.acceptPartial(view, this.#now())
    )
      return false;
    this.#changed();
    return true;
  }
  inspect() {
    this.#visible();
    const status = this.#book.inspect(this.#now());
    return {
      ...status,
      busy: this.#busy,
      storageFailed: this.#storageFailed,
      captured: this.#port.storage?.count(),
      spendingHeld: this.#spending,
      startsHeld: this.#pause,
    };
  }
  branch(section: string, state: 'active' | 'paused' | 'stopped') {
    if (
      this.#stopped ||
      !this.#busy ||
      !this.#visible() ||
      !this.#book.branch(section, state, this.#now())
    )
      return false;
    if (state === 'paused') this.#paused.add(section);
    else this.#paused.delete(section);
    if (state === 'stopped')
      for (const [lease, controller] of this.#active)
        if (lease.section === section) controller.abort();
    this.#changed();
    return true;
  }
  hold(scope: 'starts' | 'spending', value: boolean) {
    if (this.#stopped || !this.#busy) return false;
    if (scope === 'spending') this.#spending = value;
    else this.#pause = value;
    this.#book.hold(this.#spending || this.#pause);
    this.#changed();
    return true;
  }
  stop(reason: 'stopped' | 'uncertain' | 'withdrawn' | 'expired' = 'stopped') {
    if (this.#stopped) {
      this.#book.stop(reason);
      return;
    }
    this.#stopped = true;
    this.#book.stop(reason);
    for (const controller of this.#active.values()) controller.abort();
    this.#changed();
  }
  async close() {
    this.stop('withdrawn');
    await this.#done;
    this.#port.storage?.close();
    this.#port.source.release();
  }
  repair() {
    if (this.#busy || this.#stopped || !this.#visible()) return;
    this.#repair = this.#book.repair(this.#now());
    return this.#repair;
  }
  approve(view: ReleaseRepair, total: number) {
    if (this.#busy || this.#stopped || view !== this.#repair || total !== view.required)
      return false;
    const funds = this.#port.reserve(view.pending);
    if (!funds) return false;
    if (!this.#book.approve(view, total, this.#now())) {
      funds.release();
      return false;
    }
    this.#repair = undefined;
    this.#funds = funds;
    this.#index = 0;
    this.#busy = true;
    this.#done = Promise.resolve().then(() => this.#drain());
    this.#changed();
    return true;
  }
  async #drain() {
    const pending = new Set<Promise<void>>();
    const { tree, window } = this.#port;
    try {
      while (!this.#stopped) {
        const state = this.#book.inspect(this.#now());
        if (!this.#port.current()) {
          this.stop('withdrawn');
          break;
        }
        if (state.reason || this.#stopped || !this.#funds.current()) {
          this.stop(state.reason ?? 'withdrawn');
          break;
        }
        if (!state.ready && !state.running && !state.held && !this.#paused.size) break;
        const lane = window.inspect({
          now: this.#now(),
          deadline: this.#port.deadline,
          current: true,
          held: state.held,
          priced: true,
        });
        if (lane.state === 'review' || lane.state === 'expired') {
          this.stop(lane.state === 'review' ? 'uncertain' : 'expired');
          break;
        }
        if (state.ready && lane.state === 'ready' && tree.admit()) {
          const lease = this.#book.claim(this.#now());
          if (lease) {
            const controller = new AbortController();
            this.#active.set(lease, controller);
            const work = this.#execute(lease, controller).finally(() => {
              this.#active.delete(lease);
              pending.delete(work);
              tree.release();
              this.#changed();
            });
            pending.add(work);
            this.#changed();
            continue;
          }
          tree.release();
        }
        await this.#wait();
      }
    } catch {
      this.stop('uncertain');
    } finally {
      await Promise.allSettled(pending);
      this.#funds.release();
      this.#busy = false;
      this.#changed();
    }
  }
  async #execute(lease: ReleaseLease, controller: AbortController) {
    const { host, deadline, agent, source, price, perRequest, window } = this.#port;
    const pair = this.#funds.assignments[this.#index++];
    const timer = setTimeout(
      () => controller.abort(),
      Math.min(turnMs, Math.max(0, deadline - this.#now())),
    );
    let permit: object | undefined;
    let calls = 0;
    const current = () =>
      !this.#stopped &&
      !controller.signal.aborted &&
      this.#port.current() &&
      this.#book.current(lease, this.#now()) &&
      (!permit || window.current(permit));
    const held = () => this.#spending || this.#paused.has(lease.section);
    const wait = () => (held() && current() ? this.#wait() : undefined);
    let receipt: ReleaseReceipt = {
      reads: [],
      answer: undefined,
      uncertain: true,
      microcents: 0,
      requests: 0,
    };
    try {
      if (!pair) throw Error('Missing release reservation.');
      receipt = await runReleaseReader({
        session: host,
        begin: (child) => {
          try {
            this.#port.storage?.begin(lease, child);
          } catch (error) {
            this.#storageFailed = true;
            this.stop('stopped');
            throw error;
          }
        },
        agent,
        sources: source,
        price,
        lease,
        worker: 'release-' + this.#id + '-' + String(lease.assignment),
        signal: controller.signal,
        current,
        wait,
        ceiling: perRequest * 2,
        uncertain: () => this.stop('uncertain'),
        pressure: () => window.throttle(this.#now()),
        preEgress: async (info) => {
          if (
            !current() ||
            info.route !== 'text' ||
            info.inputTokensEstimate > inputBound ||
            calls >= 2
          )
            throw Error('Reader outside reviewed limits.');
          try {
            this.#port.storage?.ready();
          } catch (error) {
            this.#storageFailed = true;
            this.stop('stopped');
            throw error;
          }
          const ticket = calls++ === 0 ? pair.read : pair.answer;
          if (permit) {
            window.release(permit, 'success');
            permit = undefined;
          }
          for (;;) {
            if (!current()) throw Error('Release expired.');
            const acquired = window.acquire({
              now: this.#now(),
              deadline,
              current: true,
              held: held(),
              priced: true,
            });
            if (acquired.state === 'ready') {
              permit = acquired.permit;
              return ticket.preEgress(info);
            }
            if (acquired.state === 'review' || acquired.state === 'expired')
              throw Error('Review the release route.');
            await this.#wait();
          }
        },
      });
    } catch {
      this.stop('uncertain');
    } finally {
      clearTimeout(timer);
      if (permit)
        window.release(
          permit,
          receipt.uncertain ? 'uncertain' : receipt.requests === 2 ? 'success' : 'cancelled',
        );
      pair?.read.release();
      pair?.answer.release();
      if (!this.#port.current()) this.stop('withdrawn');
      this.#book.settle(lease, receipt, this.#now());
      if (this.#port.storage) {
        const verdict = this.#book.disposition(lease);
        let committed = false;
        if (verdict) {
          try {
            this.#port.storage.settle(lease, receipt, verdict);
            committed = true;
          } catch {
            /* Keep the prior commit and fence the group below. */
          }
        }
        if (!committed) {
          this.#storageFailed = true;
          this.stop('stopped');
        }
      }
    }
  }
}
