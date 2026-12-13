/**
 * ADR-0210/0211 qualification path. No production command, environment flag or
 * catalog fact selects this provider. The transport is an injected wire fixture.
 */
import { createHash } from 'node:crypto';
import { MoneyDurability, type SessionDeps } from '@relavium/core';
import {
  createModelSelectionStore,
  createSessionStore,
  createSessionUsageStore,
  createProviderStore,
  ModelSelectionError,
  type Db,
} from '@relavium/db';
import {
  catalogModel,
  evaluateModelOperation,
  LlmProviderError,
  outputTokensReservation,
} from '@relavium/llm';
import {
  createResponsesPilot,
  RESPONSES_PILOT_URL,
  responsesPilotBounds,
  type ResponsesPilot,
} from '@relavium/llm/adapters';
import {
  canonicalJson,
  DEFAULT_PRIMARY_MAX_ATTEMPTS,
  LocalModelSelectionSchema,
  matchModelSelection,
  modelPlanEntries,
  REASONING_EFFORTS,
  type Agent,
  type LocalModelSelection,
  type UsageInvocation,
} from '@relavium/shared';
import { resolveProviderProfile } from '@relavium/shared/provider-definition';

import type { SessionPersisterDeps } from '../chat/persister.js';
import type { SessionUsageWriter } from '../chat/session-host.js';
import { bundledProviderSetup } from './signed-catalog/setup-proposals.js';

type Selection = Extract<LocalModelSelection, { scope: 'session' }>;
const digest = (input: unknown) => createHash('sha256').update(canonicalJson(input)).digest('hex');

// The offline host records only a public account reference. A replacement,
// including one at the same address, must be selected again.
export function responsesPilotBinding(db: Db) {
  const provider = createProviderStore(db, {
    uuid: () => globalThis.crypto.randomUUID(),
    now: Date.now,
  }).get('openai');
  if (
    !provider?.isActive ||
    provider.baseUrl !== RESPONSES_PILOT_URL ||
    provider.apiKeyKeychainRef !== 'openai:default' ||
    !provider.nativeBindingRevision
  )
    return undefined;
  return digest([provider.id, provider.nativeBindingRevision]);
}

/** Listing data may narrow the code qualification. It can never add another model. */
export function responsesPilotChoice(
  agent: Agent,
  toolAccess: Selection['toolAccess'],
  now: number,
  bindingRevision: string,
  activation: 'activated' | 'suspended' = 'activated',
): Selection | undefined {
  const definition = bundledProviderSetup('openai');
  const location = definition?.routes?.find((route) => route.id === 'responses');
  const row = definition?.models?.find(
    (model) => model.id === agent.model && model.route === 'responses',
  );
  const bounds = responsesPilotBounds(agent.model);
  const price = catalogModel(agent.model, 'openai');
  if (
    !/^[0-9a-f]{64}$/u.test(bindingRevision) ||
    agent.provider !== 'openai' ||
    agent.fallback_chain?.length ||
    definition === undefined ||
    location?.protocol !== 'openai-responses' ||
    location.base_url !== RESPONSES_PILOT_URL ||
    location.auth?.mode !== 'bearer' ||
    row === undefined ||
    bounds === undefined ||
    price === undefined ||
    row.capabilities?.streaming === false ||
    row.limits?.context_tokens !== bounds.context ||
    row.limits.max_output_tokens !== bounds.output ||
    price.contextWindowTokens !== bounds.context ||
    price.maxOutputTokens !== bounds.output ||
    agent.max_tokens === undefined ||
    agent.max_tokens < 16 ||
    agent.max_tokens > bounds.output ||
    agent.temperature !== undefined
  )
    return undefined;
  const profile = resolveProviderProfile(definition, 'responses', row.id);
  if (
    profile === undefined ||
    profile.compat.usage_layout !== 'responses' ||
    profile.compat.reasoning_control !== 'openai-effort'
  )
    return undefined;
  const model = { ...row, capabilities: { ...row.capabilities, streaming: true } };
  const efforts = REASONING_EFFORTS.filter((tier) => {
    const value = bounds.efforts[tier];
    return (
      value !== undefined &&
      row.reasoning?.effortValues?.includes(value) &&
      price.reasoning?.effortValues?.includes(value)
    );
  });
  // The saved selection binds the entire control ladder the adapter can send.
  if (efforts.length !== Object.keys(bounds.efforts).length) return undefined;
  const decision = evaluateModelOperation({
    provider: 'openai',
    route: 'responses',
    model,
    now,
    consumer: 'chat',
    installed: {
      consumer: 'chat',
      protocol: 'openai-responses',
      activation,
      qualified: true,
      effortTiers: efforts,
      tools: toolAccess === 'authored',
      vision: false,
    },
    target: {
      kind: 'official',
      // The pilot owner also qualifies the local occurrence in this offline fixture.
      declared: model,
      profile,
      requiresUpdate: false,
      approved: true,
      enabled: true,
      effortTiers: efforts,
    },
    connection: 'connected',
    prices: [{ kind: 'metered', unit: 'USD', selectable: true, source: 'catalog' }],
    requiresUsdRate: true,
    requiresStreaming: true,
    requiresTools: toolAccess === 'authored' && !!agent.tools?.length,
    ...(agent.reasoning_effort === undefined ? {} : { effort: agent.reasoning_effort }),
    selection: { kind: 'bound', approvedCount: 1 },
  });
  if (decision.reason !== undefined) return undefined;
  const entries = modelPlanEntries(agent, DEFAULT_PRIMARY_MAX_ATTEMPTS);
  const routeKey = digest({
    provider: 'openai',
    location,
    profile,
    implementation: 1,
    bindingRevision,
  });
  const choice = LocalModelSelectionSchema.parse({
    version: 1,
    scope: 'session',
    toolAccess,
    agent,
    planRevision: digest({ entries, toolAccess, agent, routeKey, price, bounds, row }),
    entries: [
      {
        ...entries[0],
        deployment: {
          kind: 'official',
          provider: 'openai',
          route: 'responses',
          protocol: 'openai-responses',
          routeKey,
        },
      },
    ],
  });
  return choice.scope === 'session' ? choice : undefined;
}

interface PilotOptions extends Pick<ResponsesPilot, 'exchange'> {
  /** The offline host can withdraw this consumer without changing the saved choice. */
  readonly suspended?: () => boolean;
  readonly db: Db;
  readonly sessionId: string;
  readonly agent: Agent;
  readonly now: () => number;
}

/** Open only an explicit saved occurrence. The in-flight receipt outlives its selection. */
export function openResponsesPilot(options: PilotOptions) {
  const { db, sessionId, agent, exchange, now } = options;
  const bindingRevision = responsesPilotBinding(db);
  if (!bindingRevision) return undefined;
  const owner = { scope: 'session', ownerId: sessionId } as const;
  const selections = createModelSelectionStore(db);
  const { revision, selection } = selections.read(owner);
  if (selection?.scope !== 'session') return undefined;
  const currentChoice = () =>
    responsesPilotChoice(
      agent,
      selection.toolAccess,
      now(),
      bindingRevision,
      options.suspended?.() ? 'suspended' : 'activated',
    );
  const approved = currentChoice();
  if (approved === undefined || canonicalJson(approved) !== canonicalJson(selection))
    return undefined;
  const routeKey = approved.entries[0].deployment.routeKey;
  const valid = () => {
    const live = selections.read(owner);
    return (
      live.revision === revision &&
      canonicalJson(live.selection) === canonicalJson(approved) &&
      currentChoice()?.planRevision === approved.planRevision &&
      responsesPilotBinding(db) === bindingRevision
    );
  };
  let admitted: UsageInvocation | undefined;
  const adapter = createResponsesPilot({
    model: agent.model,
    toolAccess: approved.toolAccess,
    routeKey,
    bindingRevision,
    current: () => {
      const held = admitted;
      admitted = undefined;
      return held !== undefined && valid();
    },
    exchange,
  });
  if (adapter === undefined || !valid()) return undefined;
  const resolveModelEntry: NonNullable<SessionDeps['resolveModelEntry']> = (request) => {
    if (
      request.owner !== sessionId ||
      request.operation !== undefined ||
      request.entry.index !== 0 ||
      request.entry !== request.entries[0] ||
      !valid()
    )
      return undefined;
    const matched = matchModelSelection(selection, approved.planRevision, request.entries);
    return matched?.[0]?.routeKey === routeKey ? adapter : undefined;
  };
  // Even with automatic compaction disabled, remeasure every tool round
  // including the retained continuation and the actual selected output cap.
  const preEgress: NonNullable<SessionDeps['preEgress']> = (info) => {
    const window = adapter.contextLimit?.(info.model);
    if (
      !valid() ||
      info.route !== 'text' ||
      info.endpoint !== 'official' ||
      info.provider !== agent.provider ||
      info.model !== agent.model ||
      window === undefined ||
      info.outputCapPlan.effectiveCap !== agent.max_tokens
    )
      throw new LlmProviderError({
        provider: 'openai',
        kind: 'bad_request',
        retryable: false,
        message: 'Review the selected Responses model and output limit.',
      });
    const output = outputTokensReservation(info.outputCapPlan, info.maxTokensEstimate);
    if (
      !Number.isSafeInteger(info.inputTokensEstimate) ||
      info.inputTokensEstimate < 0 ||
      info.inputTokensEstimate > window - output
    )
      throw new LlmProviderError({
        provider: 'openai',
        kind: 'context_overflow',
        retryable: false,
        message: 'The request and reserved output exceed the selected context window.',
      });
  };
  const sessions = createSessionStore(db);
  const usage = createSessionUsageStore(db);
  // Use the ordinary persister for both transcript and usage. Bind every
  // write to this revision, including the status-only flush on cancellation.
  let writer: SessionUsageWriter | undefined;
  const requiredWriter = () => {
    if (!writer) throw new ModelSelectionError('unavailable');
    return writer;
  };
  const persistence: Pick<SessionPersisterDeps, 'store' | 'usageStore' | 'attachUsageWriter'> = {
    store: {
      ...sessions,
      writeTurn: (turn) => sessions.writeTurn({ ...turn, selectionRevision: revision }),
      updateSession: (session) =>
        sessions.writeTurn({ session, messages: [], selectionRevision: revision }),
      reserveEffectTurnKey: (id) => sessions.reserveEffectTurnKey(id, revision),
    },
    usageStore: {
      ...usage,
      beginInvocation: (input) =>
        usage.beginInvocation({ ...input, selection: { revision, slot: 0 } }),
    },
    attachUsageWriter: (attached) => {
      if (writer) throw new ModelSelectionError('invalid');
      writer = attached;
    },
  };
  const money = new MoneyDurability({
    beginUsageInvocation: async (draft) => {
      if (admitted || !valid()) throw new ModelSelectionError('stale');
      admitted = await requiredWriter().begin(draft);
      return admitted;
    },
    emitUsageDisposition: (draft) => {
      if (admitted === draft.invocation) admitted = undefined;
      return requiredWriter().disposition(draft);
    },
    emit: (draft, cumulative) => requiredWriter().record(draft, cumulative),
  });
  return {
    agent: selection.toolAccess === 'text-only' ? { ...agent, tools: [] } : agent,
    resolveModelEntry,
    preEgress,
    money: money.turnPort(() => sessions.loadSession(sessionId)?.totalCostMicrocents ?? 0),
    persistence,
    revision,
  };
}
