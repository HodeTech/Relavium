import {
  prepareReleaseStorage,
  type ReleaseStorage,
  type ActiveReleaseStorage,
} from './release-recovery.js';
import { setImmediate } from 'node:timers/promises';
import { reviewGrant } from './review-grant.js';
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
import { isBuiltInLlmProviderId, releaseTests } from '@relavium/shared';
import { retainConnection } from '../engine/providers.js';
import { verifiedOfficialTextRoute } from '../engine/verified-text-route.js';
import { assertPrivateEffort } from '../authoring/private-effort.js';
import { observePathIdentity, samePathIdentity } from '../run-core/artifact-identity.js';
import type { DelegationHost, DelegationTree } from '../delegation/host.js';
import type { DelegationSessionFactoryOptions } from '../delegation/session.js';
import type { GovernorWiring } from './session-host.js';
import { forecastReviewCost } from '../delegation/review-cost.js';
import { sharedWindow } from './comparison-host.js';
import { releaseDispatchReady, type ReleaseInput } from './release-input.js';
import { runReleaseReader, releaseProcedure, type ReaderPhase } from './release-reader.js';
import { releaseTiming } from './release-timing.js';

type Reserve = NonNullable<GovernorWiring['reserveRelease']>;
type Funds = NonNullable<ReturnType<Reserve>>;
export interface ReleaseContext {
  /** Only the qualifying host can opt into a measured two-call reader allowance. */
  readonly readReaderMs?: () => number | undefined;
  readonly readReaderCeilingMs?: () => number | undefined;
  readonly refused?: (reason: 'storage' | 'budget' | 'route' | 'time') => void;
  readonly storage?: ReleaseStorage;
  readonly host: DelegationSessionFactoryOptions;
  readonly delegation: Pick<DelegationHost, 'releasePolicy'>;
  /** Separate host qualification for the exact route and group size. */
  readonly enabled: (provider: string, model: string, maximum: number) => boolean;
  readonly publish: () => void;
}
const inputBound = 8192;
const defaultReaderMs = 5000;
const closeMs = 10000;
interface Balance {
  readonly available: number;
  readonly paid: number;
  readonly conservative: number;
}
export interface ReleasePriority {
  readonly section: string;
  readonly revision: number;
  readonly generation: number;
  readonly until: number;
  readonly resumeBefore: number;
  readonly recipient: string;
  readonly before: readonly string[];
  readonly after: readonly string[];
}
interface Port {
  readonly readerMs: number;
  readonly readerCeilingMs: number;
  readonly balance: () => Balance;
  readonly storage: ActiveReleaseStorage | undefined;
  readonly host: DelegationSessionFactoryOptions;
  readonly agent: AgentDefinition;
  readonly source: ReleaseInput;
  readonly tree: DelegationTree;
  readonly current: () => boolean;
  readonly resumeBefore: (count: number) => number;
  readonly recipient: string;
  readonly reserve: (
    assignments: number,
    renewal: object,
    reviewed: Balance,
    replacements: number,
  ) => Funds | undefined;
  readonly price: ReturnType<typeof priceModel>;
  readonly perRequest: number;
  readonly deadline: number;
  readonly window: ReviewWindow;
  readonly publish: () => void;
}
/** Keeps the general comparison unchanged. This separate table has a
 * two-request procedure per reader, bound to the approved input order. */
export function reviewRelease(context: ReleaseContext, source: ReleaseInput) {
  const refuse = (reason: 'storage' | 'budget' | 'route' | 'time') => {
    context.refused?.(reason);
    return undefined;
  };
  const { host, delegation } = context;
  const original = delegation.releasePolicy();
  const parent = host.parentUsage;
  const governor = parent?.governor;
  const reserve = governor?.reserveRelease;
  const plan = structuredClone(source.plan);
  const offered = source.tests;
  const tests = offered === undefined ? undefined : releaseTests(plan, offered);
  if (offered !== undefined && (!tests || context.storage)) return;
  const positions = plan.sections.length * 10 + (tests ? 2 : 0);
  if (
    !original ||
    parent?.usageStop?.stopped() ||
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
  if (!context.enabled(provider, model, positions) || !isBuiltInLlmProviderId(provider))
    return refuse('route');
  const route = verifiedOfficialTextRoute(host.providers, provider, model);
  const captureConnection = host.providers.captureConnection;
  const connection = captureConnection?.call(host.providers, provider);
  const binding = capture();
  if (!binding?.() || !connection?.() || !route) return refuse('route');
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
  if (terms.workerCost > 0 && terms.workerCost < perReader) return refuse('budget');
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
  const allowance = () => {
    const supplied = context.readReaderMs?.();
    return supplied === undefined ? defaultReaderMs : supplied;
  };
  const readerMs = allowance();
  if (!Number.isSafeInteger(readerMs) || readerMs < defaultReaderMs || readerMs > 10000)
    return refuse('time');
  const ceiling = () => {
    const supplied = context.readReaderCeilingMs?.();
    return supplied === undefined ? readerMs : supplied;
  };
  const readerCeilingMs = ceiling();
  if (
    !Number.isSafeInteger(readerCeilingMs) ||
    readerCeilingMs < readerMs ||
    readerCeilingMs > 10000
  )
    return refuse('time');
  // The source, comparison and
  // selected recheck can form a serial chain of up to three waves.
  const duration = (assignments: number) => {
    const chain = Math.min(3, assignments);
    return (chain + Math.ceil((assignments - chain) / residents)) * readerMs + closeMs;
  };
  if (!fits(positions)) return refuse('budget');
  if (!Number.isSafeInteger(reviewBy) || duration(positions) >= liveMs) return refuse('time');
  // The tool host and retained provider check the same approval,
  // including checks between dispatch and the next visible refresh.
  const authorized = reviewGrant();
  const active = () =>
    authorized(() => {
      const policy = delegation.releasePolicy();
      return (
        context.enabled(provider, model, positions) &&
        allowance() === readerMs &&
        ceiling() === readerCeilingMs &&
        !!policy &&
        policy.tree === tree &&
        host.parentUsage === parent &&
        parent.sessionId === terms.sessionId &&
        parent.governor === governor &&
        host.providers.captureConnection === captureConnection &&
        connection() &&
        binding() &&
        isDeepStrictEqual({ ...policy, capture }, original) &&
        samePathIdentity(workspace, observePathIdentity(host.cwd, 'directory')) &&
        isDeepStrictEqual(route, verifiedOfficialTextRoute(host.providers, provider, model)) &&
        isDeepStrictEqual(price, priceModel(model, parent.resolvePrice))
      );
    });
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
  // A sibling can settle under the same cap. Recheck the displayed
  // balance even when a new reservation would still fit.
  const balance = (): Balance => ({
    available: terms.rootCap - (governor.exposureMicrocents ?? Infinity),
    paid: governor.realizedCostMicrocents,
    conservative: governor.conservativeState().microcents,
  });
  const initial = balance();
  const quote = (
    assignments: number,
    expires: number,
    reviewed: Balance,
    renewal?: object,
    replacements?: number,
  ) => {
    if (
      parent.usageStop?.stopped() ||
      !active() ||
      !source.current() ||
      !fits(assignments) ||
      !isDeepStrictEqual(balance(), reviewed)
    )
      return;
    const start = host.now();
    if (!Number.isSafeInteger(start) || start < now || start + duration(assignments) >= expires)
      return 'time' as const;
    return reserve(
      {
        provider,
        model,
        assignments,
        perRequest,
        retry: false,
        ...(replacements === undefined ? {} : { replacements }),
      },
      renewal,
    );
  };

  const recovery =
    context.storage && prepareReleaseStorage(context.storage, plan, parent.sessionId);
  if (context.storage && !recovery) return refuse('storage');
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
    readerMs,
    readerCeilingMs,
    positions,
    tests,
    initial: plan.sections.length * 9,
    conditional: plan.sections.length,
    originals: plan.sections.length * 45 + (tests?.length ?? 0),
    requests: positions * 2,
    perReader,
    maximum: positions * perReader,
    cap: terms.rootCap,
    available: initial.available,
  });
  let consumed = false;
  return {
    view,
    current: () =>
      !consumed &&
      !parent.usageStop?.stopped() &&
      (!recovery || recovery.current()) &&
      host.now() >= now &&
      host.now() < reviewBy &&
      active() &&
      source.current() &&
      fits(positions) &&
      isDeepStrictEqual(balance(), initial),
    confirm(shown: typeof view, consent?: typeof view.storage) {
      if (consumed || shown !== view || (recovery && (!consent || consent !== recovery.terms)))
        return;
      consumed = true;
      const started = host.now();
      if (started < now || started >= reviewBy || !Number.isSafeInteger(started)) return;
      const expires = started + liveMs;
      const book = new ReleaseBook(plan, {
        now: started,
        expires,
        residents,
        attempts: positions,
        ...(tests ? { tests } : {}),
      });
      const quota = sharedWindow(provider, started, expires);
      const { window } = quota;
      if (
        window.limit < residents ||
        !isDeepStrictEqual(plan, source.plan) ||
        !isDeepStrictEqual(tests, source.tests)
      )
        return;
      // Resolve live configuration before acquiring a paid hold or
      // activating a writer. A stale preview cannot own either.
      let snapshot: DelegationSessionFactoryOptions;
      let publish: ReleaseContext['publish'];
      try {
        snapshot = {
          ...host,
          providers: retainConnection(host.providers, provider, () => authorized(connection)),
        };
        if (Math.min(1024, snapshot.chat.maxTokens ?? 1024, price.maxOutputTokens) !== output)
          return;
        publish = context.publish;
      } catch {
        return;
      }
      const funds = quote(positions, expires, initial);
      if (funds === 'time') return refuse('time');
      if (!funds) return refuse('budget');
      if (parent.usageStop?.stopped()) {
        funds.release();
        return;
      }
      let storage: ActiveReleaseStorage | undefined;
      try {
        if (recovery && consent) storage = recovery.activate(consent);
      } catch {
        funds.release();
        return refuse('storage');
      }
      const port: Port = {
        readerMs,
        readerCeilingMs,
        storage,
        host: snapshot,
        tree,
        agent,
        source,
        current: active,
        resumeBefore: (count) => expires - duration(count),
        recipient: plan.recipient,
        balance,
        reserve: (count, renewal, reviewed, replacements) => {
          const next = quote(count, expires, reviewed, renewal, replacements);
          return next === 'time' ? undefined : next;
        },
        price,
        perRequest,
        deadline: expires,
        window,
        publish,
      };
      const run = new ReleaseRun(port, book, funds);
      quota.commit();
      return run;
    },
  };
}

export interface TestAddition {
  readonly tests: NonNullable<ReturnType<typeof releaseTests>>;
  readonly operation: string;
  readonly revision: number;
  readonly generation: number;
  readonly recipient: string;
  readonly resumeBefore: number;
  readonly until: number;
  readonly active: number;
}

export class ReleaseRun {
  #addition: { view: TestAddition; reviewed: Balance } | undefined;
  readonly #id = randomUUID();
  readonly #port: Port;
  readonly #book: ReleaseBook;
  // Bounded by active readers. Never persist paths, model content or clock origins.
  readonly #phases = new Map<ReleaseLease, { phase: ReaderPhase; since: number; start: number }>();
  // At most one short trace per admitted attempt, including a replacement.
  // Use one clock origin so different attempts can be compared without wall time.
  readonly #origin = performance.now();
  #queued = 0;
  readonly #timings = new Map<number, { phase: ReaderPhase; at: number; allowanceMs?: number }[]>();
  readonly #active = new Map<ReleaseLease, AbortController>();
  readonly #clocks = new Map<ReleaseLease, { limit: number; left: () => number }>();
  readonly #acknowledged = new Map<ReleaseLease, { requests: number; microcents: number }>();
  readonly #wake = new Set<() => void>();
  #funds: Funds;
  #done: Promise<void>;
  #busy = true;
  #index = 0;
  #spending = false;
  readonly #paused = new Set<string>();
  #pause = false;
  #storageFailed = false;
  #fenced = false;
  #stopped = false;
  #withdrawals = 0;
  #budgetStopped = false;
  #priority: { view: ReleasePriority; reviewed: Balance } | undefined;
  #repair: { view: ReleaseRepair; reviewed: Balance } | undefined;
  constructor(port: Port, book: ReleaseBook, funds: Funds) {
    this.#port = port;
    this.#book = book;
    this.#funds = funds;
    this.#done = this.#start();
  }
  #start() {
    this.#queued = Math.floor(performance.now() - this.#origin);
    const work = () => Promise.resolve().then(() => this.#drain());
    try {
      return this.#port.host.workOwner?.work.retainWork(work) ?? work();
    } catch {
      this.#busy = false;
      this.stop();
      return Promise.resolve();
    }
  }
  get storageFailed() {
    return this.#storageFailed;
  }
  get operation() {
    return this.#id;
  }
  get perReader() {
    return this.#port.perRequest * 2;
  }
  get done() {
    return this.#done;
  }
  #changed() {
    this.#addition = undefined;
    this.#priority = undefined;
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
  #reconcileWithdrawals() {
    const lost = this.#port.source.withdrawn();
    if (!lost.length) return true;
    if (!this.#port.source.current()) {
      this.stop('withdrawn');
      return false;
    }
    this.#withdrawals++;
    for (const reader of lost) this.#book.withdraw(reader);
    for (const [reader, controller] of this.#active)
      if (this.#book.withdrawn(reader)) controller.abort();
    const state = this.#book.inspect(this.#now());
    for (const section of state.sections)
      if (section.state === 'stopped') this.#paused.delete(section.section);
    this.#releaseUnused(this.#now());
    this.#changed();
    // A manually stopped section can retain valid paid evidence.
    if (
      state.sections.length &&
      state.sections.every((s) => s.state === 'stopped') &&
      !this.#book.progress(this.#now()).history.length
    ) {
      this.stop('withdrawn');
      return false;
    }
    return true;
  }
  #visible(lease?: ReleaseLease) {
    if (this.#fenced) return false;
    try {
      if (this.#now() >= this.#port.deadline) {
        this.stop('expired');
        return false;
      }
      if (this.#port.current() && this.#port.source.current()) {
        if (!this.#reconcileWithdrawals()) return false;
        if (this.#port.storage) this.#port.storage.ready(lease);
        return !lease || !this.#book.withdrawn(lease);
      }
    } catch {
      // Withhold the entire batch on an unreadable originating grant.
    }
    this.stop('withdrawn');
    return false;
  }
  /** Copy only the selected attempt. The shared progress frame remains inert. */
  timing(assignment: number) {
    return this.#timings.get(assignment)?.map((item) => ({ ...item })) ?? [];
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
    this.#funds.release();
    this.#changed();
    return true;
  }
  // Spending permission can disappear independently of access to earlier evidence.
  #usageStopped() {
    return this.#port.host.parentUsage?.usageStop?.stopped() === true;
  }
  inspect() {
    this.#visible();
    const now = this.#now();
    const status = this.#book.progress(now);
    const repairBefore = this.#port.resumeBefore(
      status.ceiling + Math.max(1, status.missing.length) - status.attempts,
    );
    const repairExpired = status.canRepair && now >= repairBefore;
    const measured = performance.now();
    const pendingReaders = Array.from(this.#phases, ([lease, item]) => ({
      assignment: lease.assignment,
      phase: item.phase,
      stopping: this.#active.get(lease)?.signal.aborted === true,
      elapsedMs: Math.max(0, Math.floor(measured - item.start)),
      allowanceMs: this.#clocks.get(lease)?.limit,
      phaseMs: Math.max(0, Math.floor(measured - item.since)),
    }));
    let { requests, microcents } = status;
    for (const update of this.#acknowledged.values()) {
      requests += update.requests;
      microcents += update.microcents;
    }
    return {
      pendingReaders,
      ...status,
      withdrawals: this.#withdrawals,
      budgetStopped: this.#budgetStopped,
      recipient: status.canRepair ? this.#port.recipient : undefined,
      repairBefore,
      repairExpired,
      canRepair: status.canRepair && !repairExpired && !this.#usageStopped(),
      requests,
      microcents,
      provider: this.#port.agent.provider,
      model: this.#port.agent.model,
      effort: this.#port.agent.reasoning_effort ?? 'default',
      testReserve: status.testOffer && this.#busy ? 2 * this.perReader : 0,
      remainingExposure: this.#busy
        ? Math.max(
            0,
            (status.running +
              (status.reason ? 0 : status.ceiling - status.attempts + (status.testOffer ? 2 : 0))) *
              this.perReader -
              (microcents - status.microcents),
          )
        : this.#funds.remaining(),
      perReader: this.perReader,
      available: this.#port.balance().available,
      busy: this.#busy,
      storageFailed: this.#storageFailed,
      captured: this.#port.storage?.count(),
      spendingHeld: this.#spending,
      startsHeld: this.#pause,
      resumeBefore: this.#resumeBefore(status),
    };
  }
  proposeTests() {
    this.#addition = undefined;
    if (!this.#busy || !this.#pause || this.#stopped || !this.#visible() || !this.#funds.current())
      return;
    const state = this.#book.inspect(this.#now());
    if (!state.testOffer) return;
    const view = Object.freeze({
      tests: state.testOffer,
      operation: state.operation,
      revision: state.revision,
      generation: state.generation,
      recipient: this.#port.recipient,
      until: this.#port.deadline,
      active: state.running,
      resumeBefore: this.#resumeBefore(state, 2),
    });
    const reviewed = this.#port.balance();
    this.#addition = { view, reviewed };
    if (this.testsCurrent(view)) return view;
    this.cancelTests(view);
    return undefined;
  }
  cancelTests(view: TestAddition) {
    if (this.#addition?.view === view) this.#addition = undefined;
  }
  // Look through the local pause without acquiring a permit. A
  // verified cooldown can still fit. Unknown pressure requires review.
  #testWindow(now: number, cutoff: number) {
    if (!(now < cutoff)) return false;
    const lane = this.#port.window.inspect({
      now,
      deadline: this.#port.deadline,
      current: true,
      priced: true,
      held: false,
    });
    return (
      lane.state === 'ready' ||
      lane.state === 'busy' ||
      (lane.state === 'cooldown' && lane.at < cutoff)
    );
  }
  #testTime(view: TestAddition) {
    const offer = this.#addition;
    if (
      !offer ||
      this.#usageStopped() ||
      offer.view !== view ||
      this.#stopped ||
      !this.#busy ||
      !this.#pause ||
      !this.#visible() ||
      !this.#funds.current() ||
      !isDeepStrictEqual(this.#port.balance(), offer.reviewed)
    )
      return;
    const now = this.#now();
    if (offer === this.#addition && this.#testWindow(now, view.resumeBefore)) return now;
    return undefined;
  }
  testsCurrent(view: TestAddition) {
    if (this.#testTime(view) !== undefined) return true;
    this.cancelTests(view);
    return false;
  }
  addTests(view: TestAddition) {
    const now = this.#testTime(view);
    this.cancelTests(view);
    if (now === undefined || view.active || !this.#book.addTests(view.revision, now)) return false;
    this.#changed();
    return true;
  }
  #releaseUnused(now: number) {
    const state = this.#book.inspect(now);
    // Replacements can have another ticket offset. Retire only the
    // unused tail. Issued readers own their tickets through settlement.
    const keep = this.#index + state.ceiling - state.attempts + (state.testOffer ? 2 : 0);
    for (const ticket of this.#funds.assignments.slice(keep)) {
      ticket.read.release();
      ticket.answer.release();
    }
  }
  #retireTests() {
    if (!this.#book.retireTests()) return;
    for (const ticket of this.#funds.assignments.slice(-2)) {
      ticket.read.release();
      ticket.answer.release();
    }
    this.#changed();
  }
  #orderable() {
    if (!this.#busy || !this.#pause || this.#stopped || !this.#visible() || !this.#funds.current())
      return;
    const state = this.#book.inspect(this.#now());
    if (
      state.moved ||
      state.service.length < 2 ||
      !(this.#now() < this.#port.resumeBefore(state.ceiling - state.attempts))
    )
      return;
    return state;
  }
  priority(section: string) {
    this.#priority = undefined;
    const state = this.#orderable();
    if (!state) return;
    const selected = state.service.find((row) => row.section === section);
    if (!selected || selected === state.service[0]) return;
    const describe = (row: typeof selected) => row.section + ' / ' + row.role + ' / ' + row.subject;
    const view = Object.freeze({
      section,
      revision: state.revision,
      generation: state.generation,
      until: this.#port.deadline,
      resumeBefore: this.#port.resumeBefore(state.ceiling - state.attempts),
      recipient: this.#port.recipient,
      before: Object.freeze(state.service.map(describe)),
      after: Object.freeze(
        [selected, ...state.service.filter((item) => item !== selected)].map(describe),
      ),
    });
    this.#priority = { view, reviewed: this.#port.balance() };
    return view;
  }
  cancelPriority(view: ReleasePriority) {
    if (this.#priority?.view === view) this.#priority = undefined;
  }
  #priorityTime(view: ReleasePriority) {
    const pending = this.#priority;
    if (
      !pending ||
      pending.view !== view ||
      !isDeepStrictEqual(this.#port.balance(), pending.reviewed)
    )
      return;
    // Read the clock after consulting the ledger. Use this same instant for the move.
    const now = this.#now();
    if (pending === this.#priority && now < view.resumeBefore) return now;
    return undefined;
  }
  priorityCurrent(view: ReleasePriority) {
    return this.#priorityTime(view) !== undefined;
  }
  prioritize(view: ReleasePriority) {
    const pending = this.#priority;
    if (!pending || pending.view !== view) return false;
    const state = this.#orderable();
    const now =
      state?.generation === view.generation && this.#priority === pending
        ? this.#priorityTime(view)
        : undefined;
    if (now === undefined) {
      this.cancelPriority(view);
      return false;
    }
    this.#priority = undefined;
    if (!this.#book.prioritize(view.section, view.revision, now)) return false;
    this.#changed();
    return true;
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
    if (state === 'stopped') {
      this.#releaseUnused(this.#now());
      for (const [lease, controller] of this.#active)
        if (lease.section === section) controller.abort();
    }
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
  #finished(state: ReturnType<ReleaseBook['inspect']>) {
    return state.complete || (!state.ready && !state.running && !state.held && !this.#paused.size);
  }
  /** A confirmation can outlive a whole batch or span a fresh repair.
   * This decision only applies to outstanding work in the displayed generation. */
  stopRemaining(generation: number, section?: string) {
    if (!this.#busy || this.#stopped) return false;
    const state = this.#book.inspect(this.#now());
    if (state.reason || state.generation !== generation || this.#finished(state)) return false;
    if (section !== undefined) return this.branch(section, 'stopped');
    this.stop();
    return true;
  }
  stop(reason: 'stopped' | 'uncertain' | 'withdrawn' | 'expired' = 'stopped') {
    // Stop accepting observations before signalling readers. Native
    // cleanup can finish long after a chat's visible exit deadline.
    if (!this.#fenced && (reason === 'withdrawn' || reason === 'expired')) {
      this.#fenced = true;
      this.#port.storage?.close();
    }
    if (this.#stopped) {
      this.#book.stop(reason);
      if (reason !== 'uncertain')
        for (const controller of this.#active.values()) controller.abort();
      // The operator can stop first and a charge can become uncertain
      // during teardown. Refresh the visible list before the last join.
      if (reason === 'uncertain') this.#changed();
      return;
    }
    this.#stopped = true;
    this.#book.stop(reason);
    // Do not abort dispatched siblings or release their charges early.
    // Explicit withdrawal and expiry still cancel them during the drain.
    if (reason !== 'uncertain' || !this.#active.size) {
      this.#funds.release();
      for (const controller of this.#active.values()) controller.abort();
    }
    this.#changed();
  }
  async close() {
    this.stop('withdrawn');
    await this.#done;
    this.#port.source.release();
  }
  repair() {
    if (this.#usageStopped()) return;
    if (this.#busy || this.#stopped || !this.#visible()) return;
    this.#repair = undefined;
    const view = this.#book.repair(this.#now());
    if (!view || !(this.#now() < this.#port.resumeBefore(view.pending))) return;
    this.#repair = { view, reviewed: this.#port.balance() };
    return view;
  }
  cancelRepair(view: ReleaseRepair) {
    if (this.#repair?.view === view) this.#repair = undefined;
  }
  repairCurrent(view: ReleaseRepair) {
    if (this.#usageStopped()) return false;
    const pending = this.#repair;
    if (
      !pending ||
      pending.view !== view ||
      !isDeepStrictEqual(this.#port.balance(), pending.reviewed) ||
      !(this.#now() < this.#port.resumeBefore(view.pending))
    ) {
      this.cancelRepair(view);
      return false;
    }
    return pending === this.#repair;
  }
  approve(view: ReleaseRepair, total: number) {
    if (
      this.#busy ||
      this.#stopped ||
      this.#usageStopped() ||
      !this.#repair ||
      view !== this.#repair.view ||
      total !== view.required
    )
      return false;
    const { reviewed } = this.#repair;
    this.#repair = undefined;
    if (!this.#visible() || this.#book.inspect(this.#now()).revision !== view.revision)
      return false;
    const funds = this.#port.reserve(
      view.pending,
      this.#funds.renewal,
      reviewed,
      view.replacements.length,
    );
    if (!funds) return false;
    const now = this.#now();
    if (
      this.#usageStopped() ||
      !(now < this.#port.resumeBefore(view.pending)) ||
      !this.#book.approve(view, total, now)
    ) {
      funds.release();
      return false;
    }
    this.#funds = funds;
    this.#index = 0;
    this.#busy = true;
    this.#done = this.#start();
    this.#changed();
    return true;
  }
  #timing(state: { running: number; ceiling: number; attempts: number }, extra = 0) {
    const waiting = state.ceiling - state.attempts + extra;
    const { readerMs, readerCeilingMs, resumeBefore } = this.#port;
    // Only reader clocks track settlement synchronously. The physical
    // tree slot can remain occupied until the following microtask.
    let longest = state.running === this.#clocks.size ? 0 : readerCeilingMs;
    for (const clock of this.#clocks.values()) longest = Math.max(longest, clock.left());
    return releaseTiming(
      readerMs,
      readerCeilingMs,
      resumeBefore(state.running + waiting),
      resumeBefore(waiting),
      longest,
    );
  }
  #resumeBefore(state: { running: number; ceiling: number; attempts: number }, extra = 0) {
    return this.#timing(state, extra).resumeBefore;
  }

  async #drain() {
    const pending = new Set<Promise<void>>();
    const { tree, window } = this.#port;
    try {
      while (!this.#stopped) {
        if (!this.#visible()) break;
        const state = this.#book.inspect(this.#now());
        // A sibling's missing receipt is a fence on new spending, not
        // a cancellation or a missing receipt for this review.
        if (this.#usageStopped()) break;
        if (state.reason || this.#stopped || !this.#funds.current()) {
          if (!state.reason && !this.#stopped) this.#budgetStopped = true;
          this.stop(state.reason ?? 'stopped');
          break;
        }
        if (state.testOffer && !this.#testWindow(this.#now(), this.#resumeBefore(state, 2))) {
          this.#retireTests();
          continue;
        }
        // A hold fences new work. It cannot keep unused conditional
        // reservations alive once every required result is verified.
        if (this.#finished(state)) break;
        if (!(this.#now() < this.#resumeBefore(state))) {
          this.stop('stopped');
          break;
        }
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
        // A new claim starts with its full allowance. It must fit even
        // if a sibling has just released a previously occupied slot.
        if (
          state.ready &&
          lane.state === 'ready' &&
          this.#now() < this.#timing(state).claimBefore &&
          tree.admit()
        ) {
          const now = this.#now();
          const limit = this.#timing(state).allowance(now);
          const lease = limit === undefined ? undefined : this.#book.claim(now);
          if (lease && limit !== undefined) {
            const controller = new AbortController();
            this.#active.set(lease, controller);
            const work = this.#execute(lease, controller, limit).finally(() => {
              this.#phases.delete(lease);
              this.#active.delete(lease);
              pending.delete(work);
              tree.release();
              this.#record(lease, 'released');
              this.#changed();
            });
            pending.add(work);
            this.#changed();
            continue;
          }
          tree.release();
        }
        await this.#wait();
        // A fast adapter can settle an entire batch through microtasks.
        // Let input, progress and expiry run before the next admission.
        // All grants and holds are checked again at the top of the loop.
        if (!this.#stopped) await setImmediate();
      }
    } catch {
      this.stop('uncertain');
    } finally {
      await Promise.allSettled(pending);
      if (this.#usageStopped() && !this.#stopped && !this.#book.inspect(this.#now()).complete)
        this.stop('stopped');
      this.#retireTests();
      const status = this.#book.progress(this.#now());
      // The original conditional reservation remains in the same
      // governor during deliberation. Do not spend it on a sibling.
      if (
        status.reason ||
        status.complete ||
        status.partialAccepted ||
        (!status.canRepair && !status.unassigned)
      )
        this.#funds.release();
      this.#busy = false;
      const queued = this.#queued;
      this.#changed();
      // The host has been notified. This is not a measurement of paint
      // or of assistive speech on the operator's device.
      const at = Math.floor(performance.now() - this.#origin);
      for (const trace of this.#timings.values()) {
        if (trace[0]?.at === queued && trace.at(-1)?.phase === 'released')
          trace.push({ phase: 'group published', at });
      }
    }
  }
  #record(lease: ReleaseLease, phase: ReaderPhase, allowanceMs?: number) {
    const trace = this.#timings.get(lease.assignment);
    if (!trace) return;
    const at = Math.max(0, Math.floor(performance.now() - this.#origin));
    const last = trace.at(-1);
    if (last?.phase === phase) {
      if (phase === 'last token') last.at = at;
    } else if (trace.length < 48)
      trace.push({ phase, at, ...(allowanceMs !== undefined ? { allowanceMs } : {}) });
  }
  async #execute(lease: ReleaseLease, controller: AbortController, limit: number) {
    const { host, deadline, agent, source, price, perRequest, window } = this.#port;
    const pair = this.#funds.assignments[this.#index++];
    const start = performance.now();
    let invoked = 0;
    const phase = (value: ReaderPhase) => {
      if (value === 'invoked') invoked++;
      if (!this.#active.has(lease)) return;
      this.#record(lease, value);
      if (value !== 'last token' && this.#phases.get(lease)?.phase !== value)
        this.#phases.set(lease, { phase: value, start, since: performance.now() });
    };
    this.#timings.set(lease.assignment, [{ phase: 'group queued', at: this.#queued }]);
    this.#record(lease, 'claimed', limit);
    const cancel = () => this.#record(lease, 'cancel requested');
    controller.signal.addEventListener('abort', cancel, { once: true });
    phase('building');
    const expire = () => {
      if (!controller.signal.aborted)
        phase(this.#now() >= deadline ? 'release deadline' : 'reader timeout');
      controller.abort();
    };
    const deadlineTimer = setTimeout(expire, Math.max(0, deadline - this.#now()));
    let remaining = limit;
    let started = performance.now();
    let suspended = false;
    // Compare against the absolute boundary. Subtracting a fractional start
    // from that same boundary can make a zero balance look positive.
    const left = () =>
      suspended ? remaining : Math.min(remaining, started + remaining - performance.now());
    this.#clocks.set(lease, { limit, left });
    let timer = setTimeout(expire, remaining);
    let permit: object | undefined;
    let calls = 0;
    let registered = false;
    const authorized = () =>
      (!this.#stopped || invoked === 2) &&
      !controller.signal.aborted &&
      this.#port.current() &&
      this.#book.current(lease, this.#now(), invoked === 2) &&
      (!permit || window.current(permit));
    // A spending hold must not invalidate authorized observations that
    // have already been sent. Check both at every new admission.
    const canSpend = () => !this.#stopped && !this.#usageStopped();
    const current = () => canSpend() && authorized();
    const held = () => this.#spending || this.#paused.has(lease.section);
    // Suspend only while this reader is actually waiting for an
    // operator hold before dispatch. In-flight work, route pressure
    // and the operation's absolute deadline keep their own clocks.
    const wait = () => {
      if (!held() || !current()) return;
      clearTimeout(timer);
      remaining = left();
      suspended = true;
      if (remaining <= 0) {
        expire();
        return;
      }
      return this.#wait().finally(() => {
        started = performance.now();
        suspended = false;
        timer = setTimeout(expire, remaining);
      });
    };
    let receipt: ReleaseReceipt = {
      reads: [],
      answer: undefined,
      uncertain: true,
      microcents: 0,
      requests: 0,
    };
    try {
      if (!pair) throw new Error('Missing release reservation.');
      receipt = await runReleaseReader({
        phase,
        session: host,
        begin: (child) => {
          if (!current() || !this.#visible(lease)) throw new Error('Reader withdrawn.');
          try {
            this.#port.storage?.begin(lease, child);
            registered = true;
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
        current: authorized,
        wait,
        dispatchable: (scope) => {
          if (!releaseDispatchReady(scope, authorized, canSpend) || !this.#visible(lease))
            return false;
          const state = this.#book.inspect(this.#now());
          if (!(this.#now() < this.#resumeBefore(state))) {
            this.stop();
            return false;
          }
          // Timers can be delayed by synchronous approval and storage work.
          // Check the same allowance again at the physical dispatch boundary.
          if (left() <= 0) {
            expire();
            return false;
          }
          return true;
        },
        ceiling: perRequest * 2,
        acknowledged: (microcents) => {
          const previous = this.#acknowledged.get(lease);
          this.#acknowledged.set(lease, { requests: (previous?.requests ?? 0) + 1, microcents });
          this.#changed();
        },
        uncertain: () => {
          phase('usage unresolved');
          this.stop('uncertain');
          controller.abort();
        },
        pressure: () => window.throttle(this.#now()),
        preEgress: async (info) => {
          phase('admission');
          if (
            !current() ||
            info.route !== 'text' ||
            info.inputTokensEstimate > inputBound ||
            calls >= 2
          )
            throw new Error('Reader outside reviewed limits.');
          // The answer belongs to the tool-result round. An engine
          // retry of the opening prompt cannot consume this ticket.
          const context = info.allowanceQuoteContext;
          const last = context?.route === 'text' ? context.request.messages.at(-1) : undefined;
          if (
            calls === 0
              ? last?.role !== 'user'
              : last?.role !== 'tool' || !last.content.some((part) => part.type === 'tool_result')
          )
            throw new Error('Reader outside the reviewed rounds.');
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
            if (!current()) throw new Error('Release expired.');
            const acquired = window.acquire({
              now: this.#now(),
              deadline,
              current: true,
              held: held(),
              priced: true,
            });
            if (acquired.state === 'ready') {
              permit = acquired.permit;
              const admission = await ticket.preEgress(info);
              if (!current()) {
                admission?.release();
                throw new Error('Reader admission changed.');
              }
              phase(calls === 1 ? 'reading' : 'answering');
              return admission;
            }
            if (acquired.state === 'review' || acquired.state === 'expired')
              throw new Error('Review the release route.');
            await (wait() ?? this.#wait());
          }
        },
      });
      // A synchronous final callback can run past the reader timer
      // before the event loop dispatches it. Keep the paid receipt.
      if (receipt.answer !== undefined) {
        if (left() <= 0 || this.#now() >= deadline) {
          expire();
          receipt = { ...receipt, answer: undefined };
        } else phase('return captured');
      }
    } catch {
      if (invoked || this.#acknowledged.has(lease)) this.stop('uncertain');
      else receipt = { ...receipt, uncertain: false };
    } finally {
      this.#clocks.delete(lease);
      clearTimeout(timer);
      clearTimeout(deadlineTimer);
      controller.signal.removeEventListener('abort', cancel);
      if (permit)
        window.release(
          permit,
          receipt.uncertain ? 'uncertain' : receipt.requests === 2 ? 'success' : 'cancelled',
        );
      pair?.read.release();
      pair?.answer.release();
      this.#visible();
      const now = this.#now();
      if (now >= deadline) this.stop('expired');
      // Hand the same cumulative figures to the book exactly once,
      // even if the reader failed after emitting an acknowledged charge.
      const live = this.#acknowledged.get(lease);
      this.#acknowledged.delete(lease);
      if (live && (live.requests > receipt.requests || live.microcents > receipt.microcents)) {
        receipt = {
          ...receipt,
          requests: Math.max(receipt.requests, live.requests),
          microcents: Math.max(receipt.microcents, live.microcents),
          uncertain: true,
        };
      }
      this.#book.settle(lease, receipt, now);
      this.#releaseUnused(now);
      if (!this.#fenced && registered && !this.#book.withdrawn(lease) && this.#port.storage) {
        const verdict = this.#book.disposition(lease);
        let committed = false;
        if (verdict) {
          try {
            this.#port.storage.settle(lease, receipt, verdict);
            this.#record(lease, 'committed');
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
