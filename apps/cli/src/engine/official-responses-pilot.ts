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
  type Db,
  type SessionUsageReceipt,
} from '@relavium/db';
import { catalogModel, evaluateModelOperation } from '@relavium/llm';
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
} from '@relavium/shared';
import { resolveProviderProfile } from '@relavium/shared/provider-definition';

import { bundledProviderSetup } from './signed-catalog/setup-proposals.js';

type Selection = Extract<LocalModelSelection, { scope: 'session' }>;
const digest = (input: unknown) => createHash('sha256').update(canonicalJson(input)).digest('hex');

/** Listing data may narrow the code qualification. It can never add another model. */
export function responsesPilotChoice(
  agent: Agent,
  toolAccess: Selection['toolAccess'],
  now: number,
): Selection | undefined {
  const definition = bundledProviderSetup('openai');
  const location = definition?.routes?.find((route) => route.id === 'responses');
  const row = definition?.models?.find(
    (model) => model.id === agent.model && model.route === 'responses',
  );
  const bounds = responsesPilotBounds(agent.model);
  const price = catalogModel(agent.model, 'openai');
  if (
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
  const efforts = REASONING_EFFORTS.filter((tier) =>
    row.reasoning?.effortValues?.includes(bounds.efforts[tier]),
  );
  const decision = evaluateModelOperation({
    provider: 'openai',
    route: 'responses',
    model,
    now,
    consumer: 'chat',
    installed: {
      consumer: 'chat',
      protocol: 'openai-responses',
      activation: 'activated',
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
  const routeKey = digest({ provider: 'openai', location, profile, implementation: 1 });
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

interface PilotOptions extends Pick<ResponsesPilot, 'exchange' | 'bindingRevision' | 'current'> {
  readonly db: Db;
  readonly sessionId: string;
  readonly agent: Agent;
  readonly now: () => number;
}

/** Open only an explicit saved occurrence. The in-flight receipt outlives its selection. */
export function openResponsesPilot(options: PilotOptions) {
  const { db, sessionId, agent, exchange, bindingRevision, current, now } = options;
  const owner = { scope: 'session', ownerId: sessionId } as const;
  const selections = createModelSelectionStore(db);
  const { revision, selection } = selections.read(owner);
  if (selection?.scope !== 'session') return undefined;
  const approved = responsesPilotChoice(agent, selection.toolAccess, now());
  if (approved === undefined || canonicalJson(approved) !== canonicalJson(selection))
    return undefined;
  const routeKey = approved.entries[0].deployment.routeKey;
  const valid = () => {
    const live = selections.read(owner);
    return (
      live.revision === revision &&
      canonicalJson(live.selection) === canonicalJson(approved) &&
      responsesPilotChoice(agent, approved.toolAccess, now())?.planRevision ===
        approved.planRevision &&
      current()
    );
  };
  let admitted: SessionUsageReceipt | undefined;
  const adapter = createResponsesPilot({
    model: agent.model,
    toolAccess: approved.toolAccess,
    routeKey,
    bindingRevision,
    current: () => {
      if (!admitted || !valid()) return false;
      admitted = undefined;
      return true;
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
  const sessions = createSessionStore(db);
  const usage = createSessionUsageStore(db);
  const pending = new Map<number, SessionUsageReceipt>();
  const receipt = (ordinal?: number) => {
    const held = ordinal === undefined ? undefined : pending.get(ordinal);
    if (held === undefined) throw new Error('No matching Responses attempt.');
    return held;
  };
  const money = new MoneyDurability({
    beginUsageInvocation: (draft) => {
      if (!valid()) throw new Error('Review the Responses selection.');
      const held = usage.beginInvocation({
        sessionId,
        producerId: 'responses-pilot',
        dispatchId: draft.nodeId,
        round: draft.round,
        chainAttempt: draft.chainAttempt,
        model: draft.model,
        selection: { revision, slot: 0 },
      });
      pending.set(held.invocation.ordinal, held);
      admitted = held;
      return Promise.resolve(held.invocation);
    },
    emitUsageDisposition: (draft) => {
      const held = receipt(draft.invocation.ordinal);
      if (held === admitted) admitted = undefined;
      usage.disposition(held, draft.disposition);
      if (!draft.receiptPending) pending.delete(held.invocation.ordinal);
    },
    emit: (draft) => {
      const held = receipt(draft.invocation?.ordinal);
      sessions.recordSessionCost({
        ...draft,
        ts: now(),
        sessionId,
        id: globalThis.crypto.randomUUID(),
        usageReceipt: held,
      });
      pending.delete(held.invocation.ordinal);
    },
  });
  return {
    agent: selection.toolAccess === 'text-only' ? { ...agent, tools: [] } : agent,
    resolveModelEntry,
    money: money.turnPort(() => sessions.loadSession(sessionId)?.totalCostMicrocents ?? 0),
    reserveEffectTurnKey: () => sessions.reserveEffectTurnKey(sessionId, revision),
    revision,
  };
}
