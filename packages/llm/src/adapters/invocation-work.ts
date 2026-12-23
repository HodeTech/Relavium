import { LlmProviderError, makeLlmError } from '../llm-error.js';
import { waitForDispatch } from '../dispatch-hold.js';
import type { AbortSignalLike } from '@relavium/shared';
import type {
  LlmInvocationOptions,
  ProviderId,
  LlmProvider,
  MediaGenRequest,
  MediaGenResult,
  UsageEvidence,
} from '../types.js';

const observePromise: unknown = Object.getOwnPropertyDescriptor(Promise.prototype, 'then')?.value;
const cancellations = new WeakSet<object>();
const nativeInvocationReporters = new WeakSet<object>();
const conservativeOutcomes = new WeakSet<object>();
const chatDispatchObservers = new WeakMap<LlmInvocationOptions, () => void>();
type DispatchHold = () => Promise<void> | undefined;
const chatDispatchHolds = new WeakMap<LlmInvocationOptions, DispatchHold>();
const chatDispatchGuards = new WeakMap<LlmInvocationOptions, () => void>();
type ReceiptObserver = (receipt: UsageEvidence) => void;
const chatReceipts = new WeakMap<LlmInvocationOptions, ReceiptObserver>();

type MediaMethod = NonNullable<LlmProvider['generateMedia']>;
const nativeMediaReporters = new WeakSet<object>();

/** Only owned methods that acknowledge every submission after local preparation may defer accounting. */
export function trackNativeMediaInvocation(provider: LlmProvider): LlmProvider {
  const method: unknown = Object.getOwnPropertyDescriptor(provider, 'generateMedia')?.value;
  if (typeof method === 'function') nativeMediaReporters.add(method);
  return provider;
}

/** Capture one exact method and receiver. A replacement or wrapper may send as soon as it is called. */
export function invokeMediaWithDispatch(
  provider: LlmProvider,
  method: MediaMethod,
  request: MediaGenRequest,
  key: string,
  options: LlmInvocationOptions | undefined,
  onDispatch: () => void,
): Promise<MediaGenResult> {
  if (!nativeMediaReporters.has(method)) {
    onDispatch();
    return Reflect.apply(
      method,
      provider,
      options === undefined ? [request, key] : [request, key, options],
    );
  }
  let dispatched = false;
  const authority: LlmInvocationOptions = {
    retainWork: options === undefined ? (factory) => factory() : options.retainWork.bind(options),
    nativeInvocationStarted: () => {
      if (dispatched || request.signal?.aborted) throw new ProviderInvocationCancelledError();
      dispatched = true;
      onDispatch();
    },
  };
  return Reflect.apply(method, provider, [request, key, authority]);
}

/** Native chat adapters acknowledge dispatch after their local request checks. */
export function trackNativeInvocation(provider: LlmProvider, conservative = true): LlmProvider {
  for (const method of ['generate', 'stream'] as const) {
    const entry: unknown = Object.getOwnPropertyDescriptor(provider, method)?.value;
    if (typeof entry === 'function') {
      nativeInvocationReporters.add(entry);
      if (conservative) conservativeOutcomes.add(entry);
    }
  }
  return provider;
}

export function reportsNativeInvocation(
  method: LlmProvider['generate'] | LlmProvider['stream'],
): boolean {
  return nativeInvocationReporters.has(method);
}

export function requiresConfirmedOutcome(
  method: LlmProvider['generate'] | LlmProvider['stream'],
): boolean {
  return conservativeOutcomes.has(method);
}

/** Only the chain's exact invocation options carry a dispatch observer. */
export function withChatDispatchObserver(
  options: LlmInvocationOptions,
  observer: (() => void) | undefined,
  guard?: () => void,
  receipt?: ReceiptObserver,
  hold?: DispatchHold,
): LlmInvocationOptions {
  if (hold !== undefined) chatDispatchHolds.set(options, hold);
  if (receipt !== undefined) chatReceipts.set(options, receipt);
  if (observer !== undefined) chatDispatchObservers.set(options, observer);
  if (guard !== undefined) chatDispatchGuards.set(options, guard);
  return options;
}

/** Only owned adapters report a validated receipt before the public terminal.
 * This observation cannot dispatch, settle an attempt or confirm a clean stop. */
export function chatReceiptObserver(
  options: LlmInvocationOptions | undefined,
): ReceiptObserver | undefined {
  return options === undefined ? undefined : chatReceipts.get(options);
}

export function chatDispatchHold(
  options: LlmInvocationOptions | undefined,
): DispatchHold | undefined {
  return options === undefined ? undefined : chatDispatchHolds.get(options);
}

export function chatDispatchObserver(
  options: LlmInvocationOptions | undefined,
): (() => void) | undefined {
  return options === undefined ? undefined : chatDispatchObservers.get(options);
}

/** Observe an actual Promise without reading callback-owned catch/then properties. */
export function ignoreObserverRejection(result: unknown): void {
  if (typeof result === 'object' && result !== null && typeof observePromise === 'function') {
    Reflect.apply(observePromise, result, [undefined, () => {}]);
  }
}

class ProviderInvocationCancelledError extends Error {
  constructor() {
    super('provider invocation cancelled');
    this.name = 'ProviderInvocationCancelledError';
    cancellations.add(this);
  }
}

/** Identity-only local classification; it never inspects a foreign thrown value. */
export function isProviderInvocationCancelled(error: unknown): boolean {
  return (
    ((typeof error === 'object' && error !== null) || typeof error === 'function') &&
    cancellations.has(error)
  );
}

/** Host-only fetch options: never part of RequestInit, SDK data, quotes or history. */
export interface ProviderFetchWorkOptions extends LlmInvocationOptions {
  readonly signal: AbortSignal;
  readonly markChatDispatched?: () => void;
  readonly assertChatDispatch?: () => void;
  readonly dispatchHold?: DispatchHold | undefined;
  readonly protectResponseCredential?: (value: string) => void;
  /** Notify a keyless one-shot before the first eager body pull. */
  readonly onReceiptHeaders?: () => void;
}

export type ProviderFetch = (
  input: string | URL | Request,
  init?: RequestInit,
  options?: ProviderFetchWorkOptions,
) => Promise<Response>;

/** Capture behavioral authority synchronously, preserving its receiver across a lazy stream. */
export function captureInvocationOptions(
  options: LlmInvocationOptions | undefined,
): LlmInvocationOptions | undefined {
  if (options === undefined) return undefined;
  return withChatDispatchObserver(
    Object.freeze({
      retainWork: options.retainWork.bind(options),
      ...(options.nativeInvocationStarted === undefined
        ? {}
        : { nativeInvocationStarted: options.nativeInvocationStarted.bind(options) }),
      ...(options.beforeNativeRetry === undefined
        ? {}
        : { beforeNativeRetry: options.beforeNativeRetry.bind(options) }),
    }),
    chatDispatchObserver(options),
    chatDispatchGuards.get(options),
    chatReceiptObserver(options),
    chatDispatchHolds.get(options),
  );
}

/** One invocation's admitted SDK work and transitive transport children, never ambient state. */
export class ProviderInvocationWork {
  readonly #done: Promise<void>;
  readonly #controller = new AbortController();
  readonly #caller: AbortSignalLike | undefined;
  readonly #chatDispatched: (() => void) | undefined;
  readonly dispatchHold: DispatchHold | undefined;
  readonly #guardChatDispatch: (() => void) | undefined;
  #acknowledge: () => void = () => {};
  #pending = 0;
  #sealed = false;
  #complete = false;
  #callerAttached = false;

  constructor(options: LlmInvocationOptions | undefined, caller: AbortSignalLike | undefined) {
    this.#caller = caller;
    this.#chatDispatched = chatDispatchObserver(options);
    this.dispatchHold = options === undefined ? undefined : chatDispatchHolds.get(options);
    this.#guardChatDispatch = options === undefined ? undefined : chatDispatchGuards.get(options);
    this.#done = new Promise<void>((resolve) => {
      this.#acknowledge = resolve;
    });
    // The parent transfer precedes SDK construction and lies outside SDK classifiers. Nothing
    // capable of reflecting a host's opaque thrown value has entered if this transfer refuses.
    try {
      void options?.retainWork(() => this.#done);
      if (caller !== undefined) {
        // Registration can throw after installing the listener; retirement still owns removal.
        this.#callerAttached = true;
        caller.addEventListener('abort', this.#onAbort);
        if (caller.aborted) this.#onAbort();
      }
    } catch (error) {
      try {
        this.retire();
      } catch {
        // The original entry failure stays primary; retirement has still aborted and joined quiet work.
      }
      throw error;
    }
  }

  readonly #onAbort = (): void => {
    this.#controller.abort();
  };

  get signal(): AbortSignal {
    return this.#controller.signal;
  }
  get done(): Promise<void> {
    return this.#done;
  }

  assertActive(): void {
    if (this.#sealed || this.signal.aborted) {
      throw new ProviderInvocationCancelledError();
    }
  }

  readonly retainWork = <T>(factory: () => Promise<T>): Promise<T> => {
    this.assertActive();
    this.#pending += 1;
    let raw: Promise<T>;
    try {
      raw = factory();
    } catch (error) {
      this.#finish();
      throw error;
    }
    try {
      if (typeof observePromise !== 'function') throw new Error('native observer unavailable');
      Reflect.apply(observePromise, raw, [() => this.#finish(), () => this.#finish()]);
    } catch {
      // No observable native settlement means no positive completion ACK. Keep this slot owed.
    }
    return raw;
  };

  readonly assertChatDispatch = (): void => {
    this.assertActive();
    // A repeated observer notification is harmless. A second transport start is not.
    if (this.#chatDispatched !== undefined && this.#dispatched)
      throw new ProviderInvocationCancelledError();
    this.#guardChatDispatch?.();
  };

  /** Record the first admitted connection or a confirmed response for this invocation. */
  readonly markChatDispatched = (): void => {
    if (this.#dispatched) return;
    this.#chatDispatched?.();
    this.#dispatched = true;
  };

  /** Only after the chain has settled the previous refusal and admitted a new attempt. */
  prepareRepair(): void {
    this.assertActive();
    this.#dispatched = false;
  }

  #dispatched = false;
  get dispatched(): boolean {
    return this.#dispatched;
  }

  /** Closure-bound to exactly one SDK client/invocation, including delayed request preparation. */
  bindFetch(
    fetcher: ProviderFetch,
    deferDispatch = false,
    protectResponseCredential?: (value: string) => void,
  ): ProviderFetch {
    return (input, init) => {
      this.assertActive();
      const send = (): Promise<Response> => {
        if ((init?.signal ?? (input instanceof Request ? input.signal : undefined))?.aborted)
          throw new ProviderInvocationCancelledError();
        if (!deferDispatch) {
          const hold = this.dispatchHold?.();
          if (hold) {
            const cancelled = () => new ProviderInvocationCancelledError();
            const waiting = waitForDispatch(hold, this.signal, cancelled);
            const signal = init?.signal ?? (input instanceof Request ? input.signal : undefined);
            return (
              signal && signal !== this.signal
                ? waitForDispatch(waiting, signal, cancelled)
                : waiting
            ).then(send);
          }
          this.assertChatDispatch();
          this.markChatDispatched();
        }
        return fetcher(
          input,
          init,
          protectResponseCredential === undefined
            ? this
            : {
                signal: this.signal,
                retainWork: this.retainWork,
                markChatDispatched: this.markChatDispatched,
                assertChatDispatch: this.assertChatDispatch,
                dispatchHold: this.dispatchHold,
                protectResponseCredential,
              },
        );
      };
      return this.retainWork(send);
    };
  }

  /** An admitted SDK iterator keeps its pending reads and actual return independently owed. */
  ownIterator<T>(source: AsyncIterable<T>): AsyncIterable<T> {
    return new ProviderIteratorWork(this, source);
  }

  /** A cleanup-only failure is observable, non-retryable and retains billed usage.
   * Never pass a caller's opaque exception to the provider classifier. */
  finishSuccess(provider: ProviderId, usage: UsageEvidence): void {
    try {
      this.retire();
    } catch {
      throw new LlmProviderError({
        ...makeLlmError({
          provider,
          kind: 'unknown',
          message: 'The provider attempt cleanup could not be completed.',
        }),
        usage,
      });
    }
  }

  /** After a classified failure or stream terminal, a caller's detach
   * exception cannot replace that outcome. retire still seals, aborts and
   * acknowledges joined work in its finally blocks. */
  retireAfterOutcome(): void {
    try {
      this.retire();
    } catch {
      // Foreign detach faults have no authority to reclassify a completed attempt.
    }
  }

  retire(): void {
    if (this.#sealed) return;
    this.#sealed = true;
    try {
      if (this.#callerAttached) this.#caller?.removeEventListener('abort', this.#onAbort);
    } finally {
      try {
        this.#controller.abort();
      } finally {
        // A foreign listener-removal fault cannot strand an otherwise positively completed scope.
        this.#acknowledgeIfQuiet();
      }
    }
  }

  #finish(): void {
    this.#pending -= 1;
    this.#acknowledgeIfQuiet();
  }
  #acknowledgeIfQuiet(): void {
    if (this.#complete || !this.#sealed || this.#pending !== 0) return;
    this.#complete = true;
    this.#acknowledge();
  }
}

/** The cleanup right was admitted before exposure; retiring new work never revokes it. */
class ProviderIteratorWork<T> implements AsyncIterable<T>, AsyncIterator<T> {
  readonly #parent: ProviderInvocationWork;
  readonly #iterator: AsyncIterator<T>;
  #acknowledge: () => void = () => {};
  #pending = 0;
  #ended = false;
  #closed: Promise<IteratorResult<T>> | undefined;

  constructor(parent: ProviderInvocationWork, source: AsyncIterable<T>) {
    this.#parent = parent;
    const done = new Promise<void>((resolve) => {
      this.#acknowledge = resolve;
    });
    void parent.retainWork(() => done);
    try {
      this.#iterator = source[Symbol.asyncIterator]();
    } catch (error) {
      this.#ended = true;
      this.#quiet();
      throw error;
    }
  }

  [Symbol.asyncIterator](): AsyncIterator<T> {
    return this;
  }

  async next(): Promise<IteratorResult<T>> {
    if (this.#ended) return { done: true, value: undefined };
    try {
      this.#parent.assertActive();
      const result = await this.#hold(() => this.#iterator.next());
      if (result.done === true) {
        this.#ended = true;
        this.#quiet();
      }
      return result;
    } catch (error) {
      try {
        void this.return();
      } catch {
        /* Cleanup cannot replace the established SDK read fault. */
      }
      throw error;
    }
  }

  return(): Promise<IteratorResult<T>> {
    if (this.#closed !== undefined) return this.#closed;
    if (this.#ended) return Promise.resolve({ done: true, value: undefined });
    try {
      this.#closed = this.#hold(() =>
        this.#iterator.return === undefined
          ? Promise.resolve({ done: true, value: undefined })
          : this.#iterator.return(),
      );
    } finally {
      this.#ended = true;
      this.#quiet();
    }
    return this.#closed;
  }

  #hold(factory: () => Promise<IteratorResult<T>>): Promise<IteratorResult<T>> {
    this.#pending += 1;
    let raw: Promise<IteratorResult<T>>;
    try {
      raw = factory();
    } catch (error) {
      this.#finish();
      throw error;
    }
    try {
      if (typeof observePromise !== 'function') throw new Error('native observer unavailable');
      Reflect.apply(observePromise, raw, [() => this.#finish(), () => this.#finish()]);
    } catch {
      /* Unobservable raw work still holds its admitted slot. */
    }
    return raw;
  }

  #finish(): void {
    this.#pending -= 1;
    this.#quiet();
  }
  #quiet(): void {
    if (this.#ended && this.#pending === 0) this.#acknowledge();
  }
}

/** Request retirement synchronously even if the async generator queues return behind a raw next. */
export function retiringStream<T>(
  open: (setWork: (work: ProviderInvocationWork) => void) => AsyncGenerator<T, void, unknown>,
): AsyncIterable<T> {
  let work: ProviderInvocationWork | undefined;
  const iterator = open((admitted) => {
    work = admitted;
  });
  const close = async (
    operation: () => Promise<IteratorResult<T, void>>,
    establishedFailure: boolean,
  ): Promise<IteratorResult<T, void>> => {
    let retirementFailure: { readonly error: unknown } | undefined;
    try {
      // A previously observed cancellation remains primary. A standalone
      // detach failure must still surface after the generator has exited.
      if (work?.signal.aborted) work.retireAfterOutcome();
      else work?.retire();
    } catch (error) {
      retirementFailure = { error };
    }
    // Immediate retirement must never prevent the generator from entering its own cleanup.
    // A consumer throw is already the primary failure; normal generator propagation owns it.
    let result: IteratorResult<T, void>;
    try {
      result = await operation();
    } catch (error) {
      throw !establishedFailure && retirementFailure !== undefined
        ? retirementFailure.error
        : error;
    }
    if (!establishedFailure && retirementFailure !== undefined) throw retirementFailure.error;
    return result;
  };
  return {
    [Symbol.asyncIterator]() {
      return {
        next: () => iterator.next(),
        return: () => close(() => iterator.return(), false),
        throw: (error: unknown) => close(() => iterator.throw(error), true),
      };
    },
  };
}
