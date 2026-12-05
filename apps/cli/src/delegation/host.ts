import {
  DELEGATION_MAX_ACTIVE,
  DELEGATION_RESULT_MAX_CHARS,
  type Agent,
  type DelegatedAgentSummary,
  type DelegatedTaskInput,
  type DelegationControl,
  type DelegationLaunch,
  type DelegationReceipt,
  type DelegationResult,
  type DelegationSaveDestination,
  type DelegationSaveResult,
  type DelegationSnapshot,
  type DelegationSource,
  type DelegationStatus,
  type EphemeralAgentSpec,
} from '@relavium/shared';
import type { AgentDefinition, SessionStreamHandleEvent, SessionTurnPolicy } from '@relavium/core';
import type { ProviderResolver } from '../engine/providers.js';
import type { ChatMode } from '../chat/chat-mode.js';
import { CliError } from '../process/cli-error.js';
import { looksLikeProviderKey } from '../render/provider-key-shape.js';
import { redactSourceExcerpt } from '../render/sanitize.js';
import {
  assertNoDelegationTools,
  buildEphemeralAgent,
  clampCatalogAgent,
  listDelegableAgents,
  normalizeDelegatedTask,
  renderDelegatedTask,
  renderFollowUp,
  resolveCatalogAgent,
  saveDelegatedDefinition,
  type SaveDefinitionResult,
} from './catalog.js';

/**
 * The slice of a built child session the delegation host consumes. A real `BuiltChatSession` satisfies it
 * structurally; a test supplies a tiny fake without constructing the whole chat host.
 */
export interface DelegatedChildSession {
  readonly session: {
    readonly start: () => void;
    readonly sendMessage: (text: string) => Promise<void>;
    readonly setTurnPolicy: (policy: SessionTurnPolicy) => void;
    readonly cancel: () => void;
  };
  readonly handle: {
    readonly subscribe: (listener: (event: SessionStreamHandleEvent) => void) => () => void;
  };
  readonly whenHostSafeToClose?: (() => Promise<void>) | undefined;
  readonly closeMcp?: (() => Promise<void>) | undefined;
  readonly closeOutputStore?: (() => Promise<void>) | undefined;
}

/** The child-session builder a host injects. It receives the already-clamped agent and must create a fresh session. */
export type DelegationSessionFactory = (
  agent: AgentDefinition,
  options: {
    readonly maxCostMicrocents: number | undefined;
    readonly onListenerError: (note: string) => void;
  },
) => Promise<DelegatedChildSession>;

export interface DelegationHostOptions {
  readonly ownerSessionId: string;
  readonly cwd: string;
  readonly projectConfigDir: string | undefined;
  readonly homeDir: string;
  readonly parentAgent: Agent;
  /** The tool ids the parent may actually offer this turn; every child grant is intersected with this. */
  readonly parentTools: readonly string[];
  readonly parentMaxCostMicrocents: number | undefined;
  /** The parent's realized spend now, read at each launch (the store is the authority). */
  readonly parentCostMicrocents: () => number;
  /** The current chat mode, used only to refuse a personal-library keep in plan mode. */
  readonly mode: () => ChatMode;
  readonly route: () => { readonly provider: Agent['provider']; readonly model: string };
  /** Required only for a personal-library save; a project save does not resolve a provider. */
  readonly providers?: ProviderResolver;
  readonly buildSession: DelegationSessionFactory;
  readonly now: () => number;
  readonly uuid: () => string;
  readonly assertAdmitting: () => void;
  /** Called when one worker settles. The surface batches and delivers the result to the parent model. */
  readonly onSettled: (worker: DelegatedOutcome) => void;
  /** A short, secret-free notice for the live transcript. */
  readonly onProgress: (notice: string) => void;
  /** The parent's abort signal: every worker is stopped and closed when it fires. */
  readonly signal?: AbortSignal;
}

/** The result of one settled worker, carrying its snapshot and the bounded text the parent may read. */
export interface DelegatedOutcome {
  readonly worker: DelegationSnapshot;
  readonly result: string | undefined;
  readonly truncated: boolean;
}

type TurnDisposition =
  | { readonly status: 'completed'; readonly result: string; readonly truncated: boolean }
  | { readonly status: 'failed'; readonly error: string }
  | { readonly status: 'stopped' };

interface Worker {
  readonly id: string;
  readonly name: string;
  readonly agentId: string;
  readonly source: DelegationSource;
  readonly taskSummary: string;
  readonly agent: AgentDefinition;
  readonly startedAt: number;
  status: DelegationStatus;
  built?: DelegatedChildSession;
  unsubscribe?: () => void;
  endedAt?: number;
  result?: string;
  truncated: boolean;
  error?: string;
  costMicrocents: number;
  tokens: { input: number; output: number };
  readonly pending: string[];
  assistantText: string;
  lastTurn?: TurnDisposition;
  turnRunning: boolean;
  /** The child's whole asynchronous lifecycle, so close can join a cancellation rather than orphan it. */
  run?: Promise<void>;
  /** The parent MODEL has already received this result through `delegation_status`/`_control`. */
  modelRead: boolean;
  savedPath?: string;
  settledOnce: boolean;
  settled: Promise<void>;
  resolveSettled: () => void;
}

function deferred(): { promise: Promise<void>; resolve: () => void } {
  let resolve: () => void = () => undefined;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

function boundedResult(text: string): { result: string; truncated: boolean } {
  if (text.length <= DELEGATION_RESULT_MAX_CHARS) return { result: text, truncated: false };
  return {
    result: `${text.slice(0, DELEGATION_RESULT_MAX_CHARS - 1)}…`,
    truncated: true,
  };
}

function summaryOf(task: string): string {
  const oneLine = task.replace(/\s+/gu, ' ').trim();
  return oneLine.length <= 280 ? oneLine : `${oneLine.slice(0, 279)}…`;
}

function isSettled(status: DelegationStatus): boolean {
  return status === 'completed' || status === 'failed' || status === 'stopped';
}

function isStopped(worker: Worker): boolean {
  return worker.status === 'stopped';
}

function isCompleted(worker: Worker): boolean {
  return worker.status === 'completed';
}

function refusal(reason: string): { readonly status: 'refused'; readonly reason: string } {
  return { status: 'refused', reason };
}

function expectedReason(cause: unknown): string | undefined {
  if (cause instanceof CliError) return cause.message;
  return undefined;
}

/**
 * The one chat-owned delegation host for Phase 2.6.N. It launches catalog agents and ephemeral,
 * read-clamped specialists as independent `AgentSession`s, keeps their state, delivers their results to
 * the parent at a safe boundary, and answers the six delegate tools.
 *
 * Safety boundaries in this increment:
 * - every child grant is the intersection of the parent's offered tools and {@link DELEGABLE_READ_TOOLS};
 * - a child has no ask-user card, no approval hook and no delegation delegates, so it cannot widen
 *   authority or start a grandchild;
 * - the parent's own cap and a per-child share bound spend; a launch is refused near the cap;
 * - child definitions are never persisted until an explicit, approval-gated `save_agent`.
 */
export class DelegationHost {
  readonly #options: DelegationHostOptions;
  readonly #workers = new Map<string, Worker>();
  #closed = false;

  constructor(options: DelegationHostOptions) {
    this.#options = options;
    options.signal?.addEventListener('abort', () => void this.close(), { once: true });
  }

  get delegates(): {
    readonly invokeAgent: (nodeId: string, input: unknown) => Promise<DelegationLaunch>;
    readonly listAgents: () => Promise<readonly DelegatedAgentSummary[]>;
    readonly delegateTask: (spec: EphemeralAgentSpec) => Promise<DelegationLaunch>;
    readonly delegationStatus: (
      ids: readonly string[] | undefined,
      waitMs: number | undefined,
    ) => Promise<readonly DelegationResult[]>;
    readonly delegationControl: (control: DelegationControl) => Promise<DelegationResult>;
    readonly saveAgent: (
      id: string,
      destination: DelegationSaveDestination,
    ) => Promise<DelegationSaveResult>;
  } {
    return {
      invokeAgent: (nodeId, input) => this.invokeCatalog(nodeId, input),
      listAgents: () => this.listAgents(),
      delegateTask: (spec) => this.delegateTask(spec),
      delegationStatus: (ids, waitMs) => this.status(ids, waitMs),
      delegationControl: (control) => this.control(control),
      saveAgent: (id, destination) => this.save(id, destination),
    };
  }

  /** Every worker, newest last, for `/activity`. */
  list(): readonly DelegationSnapshot[] {
    return [...this.#workers.values()].map((worker) => this.#snapshot(worker));
  }

  /** The bounded result text of one worker, or a refusal. An operator read never consumes the model's copy. */
  result(id: string): DelegationResult {
    const worker = this.#workers.get(id);
    if (worker === undefined) return refusal(`No delegated worker has id '${id}'.`);
    return this.#read(worker);
  }

  /** Whether the parent model already received this worker's current result in a tool call. */
  resultWasRead(id: string): boolean {
    return this.#workers.get(id)?.modelRead === true;
  }

  /** Stop one worker without closing the host; an operator action, not a model authority. */
  stop(id: string): boolean {
    const worker = this.#workers.get(id);
    if (worker === undefined) return false;
    this.#stop(worker);
    return true;
  }

  async close(): Promise<void> {
    if (this.#closed) return;
    this.#closed = true;
    const runs: Promise<void>[] = [];
    for (const worker of this.#workers.values()) {
      if (!isSettled(worker.status)) this.#stop(worker, false);
      if (worker.run !== undefined) runs.push(worker.run);
      this.#dispose(worker);
    }
    if (runs.length === 0) return;
    // Cancellation is cooperative; a provider stream that ignores its abort must not hold the parent's
    // teardown hostage. The grace bound mirrors the Home's hosted-leg close posture.
    await Promise.race([
      Promise.allSettled(runs).then(() => undefined),
      new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, 3_000);
        timer.unref?.();
      }),
    ]);
  }

  async listAgents(): Promise<readonly DelegatedAgentSummary[]> {
    await Promise.resolve();
    try {
      return listDelegableAgents({
        cwd: this.#options.cwd,
        projectConfigDir: this.#options.projectConfigDir,
        homeDir: this.#options.homeDir,
      });
    } catch {
      // A catalog read fault is not a reason to break the chat; the model can still start an ephemeral
      // specialist. The operator sees the fault on the catalog's own surfaces (/workflows, /agents).
      this.#options.onProgress(
        'The agent catalog could not be read; delegated workers can still be started.',
      );
      return [];
    }
  }

  async invokeCatalog(nodeId: string, input: unknown): Promise<DelegationLaunch> {
    try {
      const agent = resolveCatalogAgent(nodeId, {
        cwd: this.#options.cwd,
        projectConfigDir: this.#options.projectConfigDir,
        homeDir: this.#options.homeDir,
      });
      if (agent === undefined) {
        const available = (await this.listAgents()).map((entry) => entry.id);
        return refusal(
          available.length === 0
            ? `No catalog agent has id '${nodeId}', and this project has no agents. Use delegate_task for a one-off specialist.`
            : `No catalog agent has id '${nodeId}'. Available: ${available.slice(0, 12).join(', ')}${available.length > 12 ? '…' : ''}.`,
        );
      }
      const clamped = clampCatalogAgent(agent, this.#options.parentTools);
      assertNoDelegationTools(clamped.agent);
      const task = normalizeDelegatedTask(input);
      return await this.#launch({
        agent: clamped.agent,
        source: 'catalog',
        name: clamped.agent.name ?? clamped.agent.id,
        task,
        note:
          clamped.omittedTools.length === 0
            ? 'The worker inherits the catalog agent’s read-only tools.'
            : `The worker’s tools were clamped to the parent’s read-only grant; omitted: ${clamped.omittedTools.join(', ')}.`,
      });
    } catch (cause) {
      const reason = expectedReason(cause);
      if (reason !== undefined) return refusal(reason);
      throw cause;
    }
  }

  async delegateTask(spec: EphemeralAgentSpec): Promise<DelegationLaunch> {
    try {
      const built = buildEphemeralAgent({
        spec,
        parent: this.#options.parentAgent,
        parentTools: this.#options.parentTools,
        fallbackSlug: `worker-${this.#options.uuid().slice(0, 8)}`,
      });
      assertNoDelegationTools(built.agent);
      const task: DelegatedTaskInput = {
        task: spec.task,
        ...(spec.context === undefined ? {} : { context: spec.context }),
        ...(spec.files === undefined ? {} : { files: spec.files }),
      };
      return await this.#launch({
        agent: built.agent,
        source: 'ephemeral',
        name: built.agent.name ?? spec.name,
        task,
        note:
          built.omittedTools.length === 0
            ? 'A read-only specialist is running. Ask the operator later if it should be saved.'
            : `Only read-only tools the parent already offers were granted; omitted: ${built.omittedTools.join(', ')}.`,
      });
    } catch (cause) {
      const reason = expectedReason(cause);
      if (reason !== undefined) return refusal(reason);
      throw cause;
    }
  }

  async status(
    ids: readonly string[] | undefined,
    waitMs: number | undefined,
  ): Promise<readonly DelegationResult[]> {
    const selected =
      ids === undefined
        ? [...this.#workers.values()]
        : ids.map((id) => this.#workers.get(id)).filter((w): w is Worker => w !== undefined);
    const missing = ids === undefined ? [] : ids.filter((id) => !this.#workers.has(id));
    if (waitMs !== undefined && waitMs > 0 && selected.length > 0) {
      const pending = selected.filter((worker) => !isSettled(worker.status));
      if (pending.length > 0) {
        let timer: ReturnType<typeof setTimeout> | undefined;
        await Promise.race([
          Promise.all(pending.map((worker) => worker.settled)),
          new Promise<void>((resolve) => {
            timer = setTimeout(resolve, waitMs);
            timer.unref?.();
          }),
        ]);
        if (timer !== undefined) clearTimeout(timer);
      }
    }
    return [
      ...selected.map((worker) => this.#read(worker, true)),
      ...missing.map((id) => refusal(`No delegated worker has id '${id}'.`)),
    ];
  }

  async control(control: DelegationControl): Promise<DelegationResult> {
    await Promise.resolve();
    const worker = this.#workers.get(control.id);
    if (worker === undefined) return refusal(`No delegated worker has id '${control.id}'.`);
    if (control.action === 'stop') {
      if (isSettled(worker.status)) return this.#read(worker, true);
      this.#stop(worker);
      return this.#read(worker, true);
    }
    if (worker.status === 'starting')
      return refusal(
        'The worker is still starting; wait for its first turn before sending a follow-up.',
      );
    if (worker.status === 'stopped' || worker.status === 'failed')
      return refusal('The worker is no longer live; start a new worker instead.');
    if (control.message === undefined) return refusal('A follow-up needs a message.');
    if (
      redactSourceExcerpt(control.message) !== control.message ||
      looksLikeProviderKey(control.message)
    )
      return refusal(
        'The follow-up contains recognized credential-shaped text. Remove it and retry.',
      );
    worker.pending.push(renderFollowUp(control.message));
    this.#options.onProgress(
      `Follow-up queued for ${worker.name}${worker.turnRunning ? ' · it will be delivered at the next safe boundary' : ''}.`,
    );
    // An idle, completed worker reopens for the follow-up: the same worker, lineage and spend are retained.
    if (worker.status === 'completed' && !worker.turnRunning) {
      worker.status = 'running';
      delete worker.result;
      delete worker.endedAt;
      delete worker.error;
      worker.truncated = false;
      worker.modelRead = false;
      const next = deferred();
      worker.settled = next.promise;
      worker.resolveSettled = next.resolve;
      worker.settledOnce = false;
      void this.#runTurn(worker, worker.pending.shift() ?? '');
    }
    return this.#read(worker, true);
  }

  async save(id: string, destination: DelegationSaveDestination): Promise<DelegationSaveResult> {
    await Promise.resolve();
    const worker = this.#workers.get(id);
    if (worker === undefined) return refusal(`No delegated worker has id '${id}'.`);
    if (worker.source !== 'ephemeral')
      return refusal('Only a one-off specialist can be saved; a catalog agent is already a file.');
    if (worker.status !== 'completed')
      return refusal('Save a specialist after it has completed at least one turn.');
    if (worker.savedPath !== undefined)
      return { status: 'saved', destination, path: worker.savedPath };
    try {
      const saved: SaveDefinitionResult = saveDelegatedDefinition(worker.agent, {
        destination,
        cwd: this.#options.cwd,
        projectConfigDir: this.#options.projectConfigDir,
        homeDir: this.#options.homeDir,
        ownerSessionId: this.#options.ownerSessionId,
        mode: this.#options.mode,
        route: this.#options.route,
        ...(this.#options.providers === undefined ? {} : { providers: this.#options.providers }),
        assertAdmitting: this.#options.assertAdmitting,
      });
      if ('reason' in saved) return refusal(saved.reason);
      worker.savedPath = saved.path;
      return { status: 'saved', destination, path: saved.path };
    } catch (cause) {
      const reason = expectedReason(cause);
      return refusal(reason ?? 'The specialist could not be saved.');
    }
  }

  async #launch(input: {
    readonly agent: AgentDefinition;
    readonly source: DelegationSource;
    readonly name: string;
    readonly task: DelegatedTaskInput;
    readonly note: string;
  }): Promise<DelegationLaunch> {
    await Promise.resolve();
    this.#options.assertAdmitting();
    if (this.#closed) return refusal('This chat is closing; no new worker can start.');
    for (const text of [input.task.task, input.task.context ?? '']) {
      if (redactSourceExcerpt(text) !== text || looksLikeProviderKey(text))
        return refusal('The task contains recognized credential-shaped text. Remove it and retry.');
    }
    const active = [...this.#workers.values()].filter(
      (worker) => worker.status === 'starting' || worker.status === 'running',
    );
    if (active.length >= DELEGATION_MAX_ACTIVE)
      return refusal(
        `This chat already has ${DELEGATION_MAX_ACTIVE} live workers. Wait for one to finish or stop one.`,
      );
    const cap = this.#parentCap();
    if (cap !== undefined) {
      const spent = this.#options.parentCostMicrocents() + this.#delegatedCost();
      if (spent >= Math.floor(cap * 0.9))
        return refusal('The chat budget is nearly spent; delegated work cannot start now.');
    }
    const id = `work-${this.#options.uuid()}`;
    const settled = deferred();
    const worker: Worker = {
      id,
      name: input.name.slice(0, 64),
      agentId: input.agent.id,
      source: input.source,
      taskSummary: summaryOf(input.task.task),
      agent: input.agent,
      startedAt: this.#options.now(),
      status: 'starting',
      costMicrocents: 0,
      tokens: { input: 0, output: 0 },
      pending: [],
      assistantText: '',
      truncated: false,
      turnRunning: false,
      modelRead: false,
      settledOnce: false,
      settled: settled.promise,
      resolveSettled: settled.resolve,
    };
    this.#workers.set(id, worker);
    const receipt: DelegationReceipt = {
      id,
      name: worker.name,
      agentId: worker.agentId,
      source: worker.source,
      status: 'starting',
      task: worker.taskSummary,
      startedAt: worker.startedAt,
    };
    this.#options.onProgress(
      `${input.source === 'catalog' ? 'Agent' : 'Worker'} ${worker.name} started · its result will be delivered to the chat.`,
    );
    worker.run = this.#run(worker, input.task);
    return { status: 'accepted', worker: { ...receipt, status: 'starting' }, note: input.note };
  }

  async #run(worker: Worker, task: DelegatedTaskInput): Promise<void> {
    try {
      const parentCap = this.#parentCap();
      const childCap =
        parentCap === undefined ? undefined : Math.max(1, Math.floor(parentCap / 10));
      const built = await this.#options.buildSession(worker.agent, {
        maxCostMicrocents: childCap,
        onListenerError: (note) => this.#options.onProgress(`${worker.name}: ${note}`),
      });
      if (this.#closed) {
        await built.closeMcp?.().catch(() => undefined);
        throw new CliError('invalid_invocation', 'This chat is closing.');
      }
      worker.built = built;
      worker.unsubscribe = built.handle.subscribe((event) => this.#observe(worker, event));
      built.session.start();
      built.session.setTurnPolicy({ hostLabel: 'delegated', canAnswer: false });
      await this.#runTurn(worker, renderDelegatedTask(task));
    } catch (cause) {
      const reason = expectedReason(cause);
      if (reason !== undefined) {
        worker.status = 'failed';
        worker.error = reason;
      } else {
        worker.status = 'failed';
        worker.error = 'The worker could not start.';
      }
      this.#settle(worker);
    }
  }

  async #runTurn(worker: Worker, text: string): Promise<void> {
    const built = worker.built;
    if (built === undefined || worker.status === 'stopped') {
      worker.status = 'stopped';
      this.#settle(worker);
      return;
    }
    worker.status = 'running';
    worker.turnRunning = true;
    worker.assistantText = '';
    delete worker.lastTurn;
    let turnFailed = false;
    try {
      this.#options.assertAdmitting();
      await built.session.sendMessage(text);
    } catch (cause) {
      if (!isStopped(worker)) {
        const reason = expectedReason(cause);
        worker.status = 'failed';
        worker.error = reason ?? 'The worker’s turn failed.';
        turnFailed = true;
      }
    } finally {
      worker.turnRunning = false;
    }
    if (!turnFailed && !isStopped(worker)) this.#applyTurn(worker);
    if (!turnFailed && isCompleted(worker) && worker.pending.length > 0) {
      const next = worker.pending.shift();
      if (next !== undefined) {
        void this.#runTurn(worker, next);
        return;
      }
    }
    this.#settle(worker);
  }

  #observe(worker: Worker, event: SessionStreamHandleEvent): void {
    switch (event.type) {
      case 'agent:token':
        if (worker.assistantText.length < DELEGATION_RESULT_MAX_CHARS * 2)
          worker.assistantText += event.token;
        else worker.truncated = true;
        return;
      case 'agent:tool_call':
        // The final assistant message is the text after the last tool round-trip (the persister's rule).
        worker.assistantText = '';
        return;
      case 'cost:updated':
        if (
          Number.isSafeInteger(event.cumulativeCostMicrocents) &&
          event.cumulativeCostMicrocents >= 0
        )
          worker.costMicrocents = event.cumulativeCostMicrocents;
        return;
      case 'session:turn_completed': {
        if (event.error !== undefined) {
          worker.lastTurn = { status: 'failed', error: event.error.message };
          return;
        }
        if (event.stopReason === 'aborted') {
          worker.lastTurn = { status: 'stopped' };
          return;
        }
        worker.tokens = {
          input: worker.tokens.input + event.tokensUsed.input,
          output: worker.tokens.output + event.tokensUsed.output,
        };
        const bounded = boundedResult(worker.assistantText);
        worker.lastTurn = {
          status: 'completed',
          result: bounded.result,
          truncated: bounded.truncated || worker.truncated,
        };
        return;
      }
      case 'session:cancelled':
        worker.status = 'stopped';
        worker.lastTurn = { status: 'stopped' };
        return;
      default:
        return;
    }
  }

  #applyTurn(worker: Worker): void {
    if (worker.status === 'stopped') return;
    const turn = worker.lastTurn;
    if (turn === undefined) {
      worker.status = 'failed';
      worker.error = 'The worker ended without a completion event.';
      return;
    }
    if (turn.status === 'completed') {
      worker.status = 'completed';
      worker.result = turn.result;
      worker.truncated = turn.truncated;
      delete worker.error;
      return;
    }
    if (turn.status === 'failed') {
      worker.status = 'failed';
      worker.error = turn.error;
      if (worker.assistantText.length > 0) {
        const bounded = boundedResult(worker.assistantText);
        worker.result = bounded.result;
        worker.truncated = bounded.truncated;
      }
      return;
    }
    worker.status = 'stopped';
  }

  #stop(worker: Worker, deliver = true): void {
    if (worker.status === 'stopped' && worker.settledOnce) return;
    if (isSettled(worker.status) && worker.built === undefined) return;
    worker.status = 'stopped';
    worker.pending.length = 0;
    try {
      worker.built?.session.cancel();
    } catch {
      // A cancel of an already-terminal session is a no-op; the worker is stopped either way.
    }
    worker.endedAt ??= this.#options.now();
    if (deliver) this.#settle(worker);
    else worker.resolveSettled();
  }

  #settle(worker: Worker): void {
    if (worker.settledOnce) return;
    worker.settledOnce = true;
    if (this.#closed) {
      worker.resolveSettled();
      return;
    }
    if (worker.endedAt === undefined) worker.endedAt = this.#options.now();
    worker.resolveSettled();
    this.#options.onSettled(this.#outcome(worker));
    this.#options.onProgress(
      worker.status === 'completed'
        ? `${worker.name} completed · result delivered to the chat.`
        : worker.status === 'failed'
          ? `${worker.name} failed · its recorded disposition is available in the activity view.`
          : `${worker.name} stopped.`,
    );
  }

  #dispose(worker: Worker): void {
    worker.unsubscribe?.();
    delete worker.unsubscribe;
    const built = worker.built;
    delete worker.built;
    if (built === undefined) return;
    // The child's host work is registered under the parent's work owner, so the parent's teardown already
    // joins it; this chain still closes the child's own output store and MCP connections (none today).
    void (built.whenHostSafeToClose?.() ?? Promise.resolve())
      .then(() => built.closeMcp?.())
      .then(() => built.closeOutputStore?.())
      .catch(() => undefined);
  }

  /** A configured cap is positive; `0` is the config's unbounded value, exactly as the session governor reads it. */
  #parentCap(): number | undefined {
    const cap = this.#options.parentMaxCostMicrocents;
    return cap === undefined || cap <= 0 ? undefined : cap;
  }

  #delegatedCost(): number {
    let total = 0;
    for (const worker of this.#workers.values()) total += worker.costMicrocents;
    return total;
  }

  #snapshot(worker: Worker): DelegationSnapshot {
    const now = this.#options.now();
    const endedAt = worker.endedAt;
    const elapsedMs = Math.max(0, (endedAt === undefined ? now : endedAt) - worker.startedAt);
    return {
      id: worker.id,
      name: worker.name,
      agentId: worker.agentId,
      source: worker.source,
      status: worker.status,
      task: worker.taskSummary,
      startedAt: worker.startedAt,
      ...(endedAt === undefined ? {} : { endedAt }),
      elapsedMs,
      costMicrocents: worker.costMicrocents,
      tokens: { ...worker.tokens },
      pendingMessages: worker.pending.length,
      resultAvailable: worker.result !== undefined,
      ...(worker.agent.tools === undefined || worker.agent.tools.length === 0
        ? {}
        : { tools: [...worker.agent.tools] }),
      ...(worker.error === undefined ? {} : { error: worker.error }),
    };
  }

  #outcome(worker: Worker): DelegatedOutcome {
    return {
      worker: this.#snapshot(worker),
      result: worker.result,
      truncated: worker.truncated,
    };
  }

  #read(worker: Worker, forModel = false): DelegationResult {
    const snapshot = this.#snapshot(worker);
    if (worker.result === undefined) return { status: 'ok', worker: snapshot };
    // Only a MODEL-facing read consumes the automatic delivery; an operator reading /activity does not.
    if (forModel) worker.modelRead = true;
    return {
      status: 'ok',
      worker: snapshot,
      result: worker.result,
      ...(worker.truncated ? { truncated: true } : {}),
    };
  }
}
