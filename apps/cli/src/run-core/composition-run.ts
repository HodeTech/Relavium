import { randomUUID } from 'node:crypto';
import type {
  ChildInvocation,
  ChildOutcome,
  CompositionPlan,
  RunHandle,
  WorkflowEngine,
} from '@relavium/core';
import { resolveAndValidateWorkflowInputs } from '@relavium/core';
import {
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
import { createHistoryCheckpointer, readHistoryCheckpoint } from '../engine/checkpointer.js';
import { createCliHost } from '../engine/host.js';
import { CliError } from '../process/errors.js';
import type { ReviewedComposition } from '../workflows/composition-files.js';

export function compositionRoute(
  providers: ProviderResolver,
  route: CompositionPlan['routes'][number]['route'],
) {
  const { provider, model } = route;
  const verified = verifiedOfficialTextRoute(providers, provider, model);
  const price = catalogModel(model, provider);
  return verified && price ? canonicalJson({ verified, price }) : undefined;
}
function routesCurrent(plan: CompositionPlan, providers?: ProviderResolver): boolean {
  return (
    plan.routes.every(
      (entry) => providers && compositionRoute(providers, entry.route) === entry.approval,
    ) && plan.calls.every(({ child }) => routesCurrent(child, providers))
  );
}

interface TreeRun {
  readonly providers?: ProviderResolver;
  readonly db: Db;
  readonly reviewed: ReviewedComposition;
  readonly homeDir: string;
  readonly inputs: Readonly<Record<string, unknown>>;
  readonly current: () => boolean;
  readonly gate: (
    request: HumanGatePausedEvent,
    signal: AbortSignal,
  ) => Promise<GateDecision | undefined>;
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
      return { status: 'failed', code: 'internal' };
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
  call.signal.addEventListener('abort', cancel);
  if (call.signal.aborted) cancel();
  const ask = async (request: HumanGatePausedEvent, stop: AbortController) => {
    try {
      const answer = await options.gate(request, stop.signal);
      if (stop.signal.aborted) return;
      if (!answer || call.signal.aborted || !options.current() || !options.reviewed.current()) {
        cancel();
        return;
      }
      const gate = readHistoryCheckpoint(ready.store, handle.runId, request)?.pendingGates.find(
        (g) => g.gateId === request.gateId,
      );
      if (!gate || gate.nodeId !== request.nodeId) return;
      if (gate.expiresAt && Date.parse(gate.expiresAt) <= Date.now()) return;
      await ready.engine.resume(handle.runId, request.gateId, answer);
    } catch {
      if (!stop.signal.aborted) cancel();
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
      } catch {
        cancel();
      }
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
    const departure = await handle.depart();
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
  const { planDigest, project, snapshotJson } = reviewed;
  const current = () =>
    options.current() && reviewed.current() && routesCurrent(reviewed.plan, options.providers);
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
      operatorHomeDir: homeDir,
      runLeases: createRunLeasePort(store),
      checkpointer: createHistoryCheckpointer(store),
      ...(options.terminalOutboxPath ? { terminalOutboxPath: options.terminalOutboxPath } : {}),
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
      const ready = await prepare(child, !!prior);
      if (prior) {
        const result = terminalOutcome(child, ready.store);
        if (result) return result;
      }
      if (call.signal.aborted || !current()) throw refused();
      const handle = prior ? await ready.reopen() : ready.start();
      return consumeChild(options, child, ready, handle, call);
    };
    const wiring: BuildEngineOptions = {
      host,
      composition: { plan, join },
      ...(options.providers ? { providers: options.providers } : {}),
      checkDispatchAdmission: (nodeId, config, candidate) => {
        const agent = config.resolvedAgent;
        if (
          !agent ||
          agent.tools?.length ||
          config.node.tools?.length ||
          !options.providers ||
          !current()
        )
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
        store.armCatalogAdmission({ version: 3, definitionJson });
        return engine.start({
          workflow: definition,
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
          store.visitRunEventsForReplay(runId, (event) => {
            if (event.type === 'human_gate:paused' && ids.delete(event.gateId)) pending.push(event);
          });
          if (ids.size) throw refused();
        }
        return engine.resumeFromCheckpoint({ runId, workflow: definition, inputs, composition });
      },
    };
  }
  const ready = await prepare(root, !!reopenRoot);
  return {
    runId: root.owner.runId,
    engine: ready.engine,
    store: ready.store,
    pending: ready.pending,
    begin: reopenRoot ? ready.reopen : async () => await Promise.resolve(ready.start()),
  };
}
