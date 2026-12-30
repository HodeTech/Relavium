import { retainModelPlans } from '../engine/model-plan.js';
import { randomUUID } from 'node:crypto';
import type {
  ChildInvocation,
  ChildOutcome,
  CompositionPlan,
  RunHandle,
  WorkflowEngine,
} from '@relavium/core';
import { EngineStateError, resolveAndValidateWorkflowInputs } from '@relavium/core';
import {
  createEffectJournalPort,
  createEffectJournalStore,
  createEffectResumePort,
  compositionDescendants,
  compositionInvocationDigest,
  createRunHistoryStore,
  createRunLeasePort,
  findCompositionChild,
  loadCompositionSnapshot,
  type CompositionOwner,
  type Db,
  type RunHistoryStore,
} from '@relavium/db';
import {
  canonicalJson,
  type GateDecision,
  type HumanGatePausedEvent,
  type RunEvent,
} from '@relavium/shared';
import { catalogModel } from '@relavium/llm';
import type { ProviderResolver } from '../engine/providers.js';
import { verifiedOfficialTextRoute } from '../engine/verified-text-route.js';
import { buildEngine, type BuildEngineOptions } from '../engine/build-engine.js';
import {
  budgetQuestion,
  sameGate,
  createHistoryCheckpointer,
  readHistoryCheckpoint,
} from '../engine/checkpointer.js';
import { compositionOutboxPath, readHeldTerminalRunIds } from '../engine/terminal-outbox.js';
import { createCliHost } from '../engine/host.js';
import { CliError } from '../process/errors.js';
import type { ReviewedComposition } from '../workflows/composition-files.js';

export function compositionRoute(
  providers: ProviderResolver,
  route: CompositionPlan['routes'][number]['route'],
  prices?: BuildEngineOptions['resolvePrice'],
) {
  const { provider, model } = route;
  const verified = verifiedOfficialTextRoute(providers, provider, model);
  const price = prices?.get(model) ?? catalogModel(model, provider);
  if (price?.provider !== provider) return;
  return verified && price ? canonicalJson({ verified, price }) : undefined;
}
function routesCurrent(
  plan: CompositionPlan,
  providers?: ProviderResolver,
  prices?: BuildEngineOptions['resolvePrice'],
): boolean {
  return (
    plan.routes.every(
      (entry) => providers && compositionRoute(providers, entry.route, prices) === entry.approval,
    ) && plan.calls.every(({ child }) => routesCurrent(child, providers, prices))
  );
}

export interface ChildProgress {
  readonly runId: string;
  readonly status: 'active' | 'waiting' | 'completed' | 'cancelled' | 'failed';
  readonly paid?: number;
  readonly warning?: boolean;
}
interface TreeRun {
  readonly report?: (item: ChildProgress) => void;
  readonly providers?: ProviderResolver;
  readonly prices?: BuildEngineOptions['resolvePrice'];
  readonly maxTokensEstimate?: number | undefined;
  readonly notify?: Pick<BuildEngineOptions, 'onUnpriced' | 'onEffortWithheld' | 'noticeSurface'>;
  readonly protect?: (id: string) => void;
  readonly db: Db;
  readonly reviewed: ReviewedComposition;
  readonly homeDir: string;
  readonly inputs: Readonly<Record<string, unknown>>;
  readonly current: () => boolean;
  readonly gate: (
    request: HumanGatePausedEvent,
    signal: AbortSignal,
  ) => Promise<GateDecision | 'park' | undefined>;
  readonly observe?: (event: RunEvent) => void;
  readonly terminalOutboxPath?: string;
}
const refused = () =>
  new CliError(
    'invalid_invocation',
    'The reviewed workflow tree could not be verified. Inspect the original run before continuing.',
  );
interface Leg {
  readonly plan: CompositionPlan;
  readonly owner: CompositionOwner;
  readonly parentLane?: ChildInvocation['parentLane'];
  readonly inputs: Readonly<Record<string, unknown>>;
}
interface ReadyLeg {
  readonly store: RunHistoryStore;
  readonly engine: WorkflowEngine;
  readonly start: () => RunHandle;
  readonly reopen: () => Promise<RunHandle>;
  readonly pending: readonly HumanGatePausedEvent[];
}

function terminalOutcome(leg: Leg, store: RunHistoryStore): ChildOutcome | undefined {
  const { runId, ancestors } = leg.owner;
  const checkpoint = readHistoryCheckpoint(store, runId);
  if (
    !checkpoint ||
    checkpoint.catalogAdmissionVersion !== 3 ||
    checkpoint.parentRunId !== ancestors.at(-1)?.runId ||
    checkpoint.executionMode !== 'local' ||
    canonicalJson(checkpoint.admittedInputs) !== canonicalJson(leg.inputs)
  )
    throw refused();
  switch (checkpoint.runStatus) {
    case 'completed': {
      const outputs = new Map<string, unknown>();
      for (const node of leg.plan.definition.workflow.nodes) {
        const state = checkpoint.nodeStates.get(node.id);
        if (node.type === 'output' && state?.status === 'completed')
          outputs.set(node.id, state.output);
      }
      return { status: 'completed', outputs };
    }
    case 'failed':
      if (!checkpoint.failureCode) throw refused();
      return { status: 'failed', code: checkpoint.failureCode };
    case 'cancelled':
      return { status: 'cancelled' };
    default:
      return;
  }
}

/** A gate answer is for exactly this event. Close its UI if the call ends,
 * the engine times out the request, or its parent departs. */
async function consumeChild(
  options: TreeRun,
  leg: Leg,
  ready: ReadyLeg,
  handle: RunHandle,
  call: ChildInvocation,
): Promise<ChildOutcome> {
  const cancel = () => handle.cancel();
  const prompts = new Map<string, { stop: AbortController; node: string }>();
  const pending = new Set<Promise<void>>();
  let parked: ReturnType<RunHandle['depart']> | undefined;
  let needsPark = false;
  // A restored question is not necessarily an aggregate pause. A second
  // pause may be published while the previous departure is unwinding.
  let paused =
    ready.pending.length > 0 &&
    readHistoryCheckpoint(ready.store, handle.runId)?.runStatus === 'paused';
  let generation = 0;
  function park() {
    if (parked) return;
    for (const { stop } of prompts.values()) stop.abort();
    const epoch = generation;
    const work = handle.depart();
    parked = work;
    void work.then((result) => {
      if (result.kind !== 'continue' || work !== parked) return;
      parked = undefined;
      if (generation !== epoch && paused) park();
    }, cancel);
  }
  call.signal.addEventListener('abort', cancel);
  if (call.signal.aborted) cancel();
  const ask = async (request: HumanGatePausedEvent, stop: AbortController) => {
    try {
      const answer = await options.gate(request, stop.signal);
      if (stop.signal.aborted) return;
      if (
        answer === 'park' ||
        (answer && !call.signal.aborted && (!options.current() || !options.reviewed.current()))
      ) {
        needsPark = true;
        if (paused) park();
        return;
      }
      if (!answer || call.signal.aborted) {
        cancel();
        return;
      }
      const gate = readHistoryCheckpoint(ready.store, handle.runId, request)?.pendingGates.find(
        (g) => g.gateId === request.gateId,
      );
      if (!gate || gate.nodeId !== request.nodeId) return;
      if (gate.expiresAt && Date.parse(gate.expiresAt) <= Date.now()) return;
      await ready.engine.resume(handle.runId, request.gateId, answer);
    } catch (error) {
      if (stop.signal.aborted) return;
      if (
        !call.signal.aborted &&
        error instanceof EngineStateError &&
        error.code === 'invalid_decision'
      ) {
        needsPark = true;
        if (paused) park();
        return;
      }
      cancel();
    }
  };
  function show(event: HumanGatePausedEvent) {
    if (prompts.has(event.gateId) || call.signal.aborted) return;
    const stop = new AbortController();
    prompts.set(event.gateId, { stop, node: event.nodeId });
    const result = ask(event, stop);
    pending.add(result);
    void result.finally(() => pending.delete(result));
  }
  try {
    for (const event of ready.pending) show(event);
    for await (const event of handle.events) {
      try {
        options.observe?.(event);
        if (
          event.type === 'cost:attempt_settled' ||
          event.type === 'budget:warning' ||
          event.type === 'human_gate:paused' ||
          event.type === 'human_gate:resumed' ||
          event.type === 'run:dispatch_blocked'
        ) {
          options.report?.({
            runId: handle.runId,
            status:
              event.type === 'human_gate:paused' || event.type === 'run:dispatch_blocked'
                ? 'waiting'
                : 'active',
            ...(event.type === 'cost:attempt_settled'
              ? { paid: event.cumulativeCostMicrocents }
              : {}),
            ...(event.type === 'budget:warning' ? { warning: true } : {}),
          });
        }
      } catch {
        cancel();
      }
      if (event.type === 'run:paused' || event.type === 'run:dispatch_blocked') {
        paused = true;
        generation++;
      }
      if (event.type === 'human_gate:resumed') paused = false;
      if (
        event.type === 'run:dispatch_blocked' ||
        (event.type === 'run:paused' && (needsPark || event.pendingChildRunIds?.length))
      )
        park();
      if (event.type === 'human_gate:paused') {
        show(event);
      } else if (event.type === 'human_gate:resumed') {
        for (const [id, { stop: controller, node }] of prompts)
          if (event.gateId ? event.gateId === id : node === event.nodeId) {
            controller.abort();
            prompts.delete(id);
          }
      }
    }
    let departure = await (parked ?? handle.depart());
    if (departure.kind === 'continue') departure = await handle.depart();
    if (
      parked &&
      departure.kind === 'detached' &&
      handle.durability() === 'pending' &&
      departure.moneyDurability === 'durable' &&
      !departure.effectNeedsAttention
    ) {
      const state = readHistoryCheckpoint(ready.store, handle.runId);
      if (
        state?.runStatus !== 'paused' ||
        state.catalogAdmissionVersion !== 3 ||
        state.parentRunId !== call.parentRunId ||
        (!state.pendingDispatchHold && !state.childWaits?.size && !state.pendingGates.length)
      )
        throw refused();
      return { status: 'waiting', runId: handle.runId };
    }
    if (
      handle.durability() === 'uncertain' &&
      options.terminalOutboxPath &&
      readHeldTerminalRunIds(compositionOutboxPath(options.terminalOutboxPath)).has(handle.runId)
    ) {
      return { status: 'waiting', runId: handle.runId };
    }
    if (
      handle.durability() !== 'durable' ||
      departure.kind !== 'closed' ||
      departure.moneyDurability !== 'durable' ||
      departure.effectNeedsAttention
    )
      throw refused();
    const result = terminalOutcome(leg, ready.store);
    if (!result) throw refused();
    return result;
  } finally {
    call.signal.removeEventListener('abort', cancel);
    for (const { stop } of prompts.values()) stop.abort();
    await Promise.allSettled(pending);
  }
}

/** First execution path for an already reviewed tree. A fresh caller
 * cannot select a descendant as root. All participants share history. */
export async function prepareCompositionRun(options: TreeRun, reopenRoot?: string) {
  const { db, reviewed, homeDir } = options;
  const { planDigest, workspace: project, snapshotJson } = reviewed;
  const current = () =>
    options.current() &&
    reviewed.current() &&
    routesCurrent(reviewed.plan, options.providers, options.prices);
  if (!current()) throw refused();
  const admitted = resolveAndValidateWorkflowInputs(reviewed.plan.definition, options.inputs);
  if (!admitted.ok) throw refused();
  if (reopenRoot && loadCompositionSnapshot(db, reopenRoot).snapshotJson !== snapshotJson)
    throw refused();
  function invocation(plan: CompositionPlan, inputs: Readonly<Record<string, unknown>>) {
    return compositionInvocationDigest(
      planDigest,
      project,
      JSON.stringify(plan.definition),
      inputs,
    );
  }
  const root: Leg = {
    plan: reviewed.plan,
    inputs: admitted.inputs,
    owner: {
      runId: reopenRoot ?? randomUUID(),
      ancestors: [],
      planDigest,
      snapshotJson,
      invocationDigest: invocation(reviewed.plan, admitted.inputs),
    },
  };

  async function prepare(leg: Leg, rejoining: boolean): Promise<ReadyLeg> {
    const { owner, plan, inputs } = leg;
    const { runId, ancestors } = owner;
    const definition = plan.definition;
    const { id, name } = definition.workflow;
    const definitionJson = JSON.stringify(definition);
    const store = createRunHistoryStore(db, {
      uuid: randomUUID,
      now: Date.now,
      projectRoot: project,
      composition: owner,
      workflow: { slug: id, name: name ?? id, definitionJson },
    });
    const pending: HumanGatePausedEvent[] = [];
    const host = createCliHost(store, {
      composition: true,
      operatorHomeDir: homeDir,
      runLeases: createRunLeasePort(store),
      checkpointer: createHistoryCheckpointer(store),
      ...(options.terminalOutboxPath
        ? { terminalOutboxPath: compositionOutboxPath(options.terminalOutboxPath) }
        : {}),
    });
    const parent = ancestors.at(-1);
    const composition = {
      plan,
      current,
      runId,
      owns: (fence: ChildInvocation['fence']) => {
        const active = store.leases.read(runId);
        return (
          active?.live === true &&
          active.ownerId === fence.ownerId &&
          active.generation === fence.generation
        );
      },
      ...(rejoining
        ? {
            descendantUsage: () => {
              let realized = 0,
                conservative = 0;
              for (const link of compositionDescendants(db, owner, project)) {
                const state = readHistoryCheckpoint(store, link.runId);
                if (
                  !state ||
                  state.executionMode !== 'local' ||
                  state.catalogAdmissionVersion !== 3 ||
                  state.unresolvedDispatches?.length ||
                  state.providerManagedDispatches?.length ||
                  state.parentRunId !== link.parentRunId
                )
                  throw refused();
                realized += state.cumulativeCostMicrocents;
                conservative += state.conservativeCostMicrocents;
              }
              return { realized, conservative };
            },
          }
        : {}),
      ...(parent ? { parentRunId: parent.runId } : {}),
      ...(leg.parentLane ? { parentLane: leg.parentLane } : {}),
    };
    const join = async (call: ChildInvocation): Promise<ChildOutcome> => {
      if (call.signal.aborted || call.parentRunId !== runId || !current()) throw refused();
      const invocationDigest = invocation(call.plan, call.inputs);
      const prior = findCompositionChild(db, runId, call.nodeId, call.attempt, invocationDigest);
      if (!prior && call.rejoinOnly) throw refused();
      const child: Leg = {
        parentLane: call.parentLane,
        plan: call.plan,
        inputs: call.inputs,
        owner: {
          planDigest,
          invocationDigest,
          runId: prior ?? randomUUID(),
          ancestors: [
            ...ancestors,
            { ...call.fence, runId, nodeId: call.nodeId, attempt: call.attempt },
          ],
        },
      };
      const id = child.owner.runId;
      options.report?.({ runId: id, status: 'active' });
      const ready = await prepare(child, !!prior);
      const settle = (result: ChildOutcome) => {
        const state = readHistoryCheckpoint(ready.store, id);
        options.report?.({
          runId: id,
          status: result.status,
          ...(state ? { paid: state.cumulativeCostMicrocents } : {}),
        });
        return result;
      };
      if (prior) {
        const result = terminalOutcome(child, ready.store);
        if (result) return settle(result);
      }
      if (call.signal.aborted || !current()) throw refused();
      const handle = prior ? await ready.reopen() : ready.start();
      return settle(await consumeChild(options, child, ready, handle, call));
    };
    const effects = createEffectJournalStore(db, { uuid: randomUUID, now: Date.now });
    const wiring: BuildEngineOptions = {
      host,
      ...options.notify,
      effectResume: createEffectResumePort(effects),
      effectJournal: (correlation) =>
        createEffectJournalPort(effects, correlation, { providerAttempt: 1, toolCallId: 'run' }),
      ...(options.prices?.size ? { resolvePrice: options.prices } : {}),
      ...(options.maxTokensEstimate === undefined
        ? {}
        : { maxTokensEstimate: options.maxTokensEstimate }),
      composition: { plan, join },
      ...(options.providers ? { providers: retainModelPlans(options.providers) } : {}),
      checkDispatchAdmission: (nodeId, config, candidate) => {
        const agent = config.resolvedAgent;
        if (!agent || agent.tools?.length || config.node.tools?.length || !options.providers)
          return 'authority_changed';
        const model = candidate?.model ?? config.node.model ?? agent.model;
        const provider = candidate?.provider ?? agent.provider;
        return plan.routes.some(
          (entry) =>
            entry.nodeId === nodeId &&
            entry.route.provider === provider &&
            entry.route.model === model,
        )
          ? true
          : 'route_changed';
      },
    };
    const engine = await buildEngine(wiring);
    let used = false;
    function claim() {
      if (used || !current()) throw refused();
      used = true;
    }
    return {
      engine,
      store,
      pending,
      start: () => {
        claim();
        if (ancestors.length === 0) options.protect?.(runId);
        store.armCatalogAdmission({ version: 3, definitionJson });
        return engine.start({
          workflow: definition,
          eventConsumption: 'iterated',
          inputs,
          composition,
          catalogAdmissionVersion: 3,
          admittedRunId: runId,
        });
      },
      reopen: async () => {
        claim();
        const state = readHistoryCheckpoint(store, runId);
        if (!state || state.catalogAdmissionVersion !== 3) throw refused();
        const ids = new Set(state.pendingGates.map((gate) => gate.gateId));
        if (ids.size) {
          const projected = new Map<string, HumanGatePausedEvent>();
          const displayed = new Map<string, HumanGatePausedEvent>();
          store.visitRunEventsForReplay(runId, (event) => {
            if (event.type === 'human_gate:paused' && ids.has(event.gateId))
              displayed.set(event.gateId, event);
            if (event.type === 'budget:authorization' && ids.has(event.gateId)) {
              const question = budgetQuestion(event);
              if (question) projected.set(event.gateId, question);
            }
          });
          for (const gate of state.pendingGates) {
            const question = projected.get(gate.gateId);
            const shown = displayed.get(gate.gateId) ?? question;
            if (
              !shown ||
              shown.nodeId !== gate.nodeId ||
              (gate.isBudgetGate && (!question || !sameGate(question, shown, true)))
            )
              throw refused();
            pending.push(shown);
          }
        }
        return engine.resumeFromCheckpoint({
          runId,
          workflow: definition,
          inputs,
          composition,
          ...(state.releasedDispatchBasis?.length &&
          !state.pendingDispatchHold &&
          !state.pendingGates.length &&
          state.runStatus === 'running' &&
          !state.unsafeReleasedDispatch
            ? { releasedDispatchSequenceNumber: state.lastSequenceNumber }
            : {}),
          ...(state.pendingDispatchHold
            ? { dispatchHoldSequenceNumber: state.pendingDispatchHold.sequenceNumber }
            : {}),
        });
      },
    };
  }
  const ready = await prepare(root, !!reopenRoot);
  return {
    runId: root.owner.runId,
    engine: ready.engine,
    store: ready.store,
    pending: ready.pending,
    start: () => {
      if (reopenRoot) throw refused();
      return ready.start();
    },
    begin: reopenRoot ? ready.reopen : async () => await Promise.resolve(ready.start()),
  };
}
