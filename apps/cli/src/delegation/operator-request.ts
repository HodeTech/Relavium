import { isDeepStrictEqual } from 'node:util';
import {
  tighterTurnLimit,
  DELEGATION_DEFAULT_MAX_ACTIVE,
  DELEGATION_WORKER_TIMEOUT_MS,
} from '@relavium/shared';
import type { AgentDefinition } from '@relavium/core';
import type { DelegationHostOptions } from './host.js';
import { formatUsdExact } from '../render/notation.js';
import { flowLine } from '../render/tui/flow-text.js';
import { looksLikeProviderKey } from '../render/provider-key-shape.js';

export interface OperatorRequest {
  readonly kind: 'spawn' | 'tell';
  readonly target: string;
  readonly text: string;
}
export interface WorkerReview {
  readonly details: readonly string[];
  readonly confirm: () => Promise<string>;
}

export const changedReview = 'Worker review expired or changed. Review the request again.';
export const reviewLifetime = 300_000;

/** Reject ambiguous previews. The host must show every line before enabling consent. */
export function workerRequest(
  kind: OperatorRequest['kind'],
  raw: string,
): OperatorRequest | undefined {
  const match = /^([^\s]+)[ ]+(.+)$/u.exec(raw);
  const target = match?.[1],
    text = match?.[2];
  if (
    !target ||
    !text ||
    !text.trim() ||
    flowLine(target) !== target ||
    text.length > 1000 ||
    !/^[a-zA-Z0-9_-]{1,128}$/u.test(target) ||
    (kind === 'tell' && !target.startsWith('work-')) ||
    text.trim() !== text ||
    flowLine(text) !== text ||
    looksLikeProviderKey(raw)
  )
    return;
  return Object.freeze({ kind, target, text });
}

/** The host retains these closures. Only the bounded review goes to the terminal. */
export function reviewDestinations(options: DelegationHostOptions, agent: AgentDefinition) {
  const providers = options.providers;
  if (
    !providers?.captureConnection ||
    flowLine(agent.id) !== agent.id ||
    looksLikeProviderKey(agent.id)
  )
    return;
  const root = structuredClone(options.route());
  const grant = [...options.parentTools];
  const routes = [agent, ...(agent.fallback_chain ?? [])];
  const checks: (() => boolean)[] = [];
  const destinations: string[] = [];
  for (const route of [root, ...routes]) {
    // A scrubbed destination could be mistaken for a different route.
    if (
      [route.provider, route.model].some(
        (id) => !id.trim() || flowLine(id) !== id || looksLikeProviderKey(id),
      )
    )
      return;
    const original =
      route === root
        ? options.parentDeployment
        : providers.inspectModelDeployment?.(route.provider, route.model);
    const deployment = original ? structuredClone(original) : undefined;
    const local = deployment?.route;
    if (
      local !== undefined &&
      (!local.trim() || flowLine(local) !== local || looksLikeProviderKey(local))
    )
      return;
    destinations.push(route.provider + '/' + route.model + (local ? ' · connection ' + local : ''));
    const check = providers.captureConnection(route.provider, original);
    if (!check) return;
    checks.push(
      () =>
        check() &&
        (route === root
          ? isDeepStrictEqual(root, options.route()) &&
            isDeepStrictEqual(deployment, options.parentDeployment)
          : isDeepStrictEqual(
              deployment,
              providers.inspectModelDeployment?.(route.provider, route.model),
            )),
    );
  }
  const mode = options.mode();
  const limits = () => [
    options.childTurns,
    options.childMaxCostMicrocents,
    options.childMaxTotalTokens,
    options.parentMaxCostMicrocents,
    options.parentCostWarn,
    options.workerTimeoutMs,
    options.maxActive,
    agent.limits,
    agent.reasoning_effort,
    agent.max_tokens,
  ];
  const captured = structuredClone(limits());
  const cost = (amount?: number) => (amount ? formatUsdExact(amount) : 'off');
  const details = [
    'Worker · ' + destinations.slice(1).join(' → '),
    'Turns ' +
      String(tighterTurnLimit(options.childTurns?.max, agent.limits?.max_turns) ?? 'unlimited') +
      ' · Tool rounds per turn ' +
      String(
        tighterTurnLimit(options.childTurns?.tools, agent.limits?.max_tool_turns) ?? 'unlimited',
      ),
    'Output tokens per request · ' +
      String(agent.max_tokens ?? 'provider default') +
      ' · Effort ' +
      (agent.reasoning_effort ?? 'default'),
    'Read-only · ' + (agent.tools?.join(', ') || 'no tools'),
    'Worker cap ' +
      cost(options.childMaxCostMicrocents) +
      ' · Follow-up tokens ' +
      String(options.childMaxTotalTokens || 'off'),
    'Live workers ' +
      String((options.maxActive ?? DELEGATION_DEFAULT_MAX_ACTIVE) || 'unlimited') +
      ' · Timeout ' +
      String((options.workerTimeoutMs ?? DELEGATION_WORKER_TIMEOUT_MS) / 1000) +
      's',
    'Chat ' +
      (options.parentCostWarn ? 'warning ' : 'cap ') +
      cost(options.parentMaxCostMicrocents) +
      ' · ' +
      mode,
    'Task and result may go to ' + destinations[0] + '.',
    'Worker and parent turns can cost money. Activity and chat may retain excerpts.',
  ];
  return {
    details,
    current: () => {
      try {
        return (
          options.signal?.aborted !== true &&
          mode === options.mode() &&
          isDeepStrictEqual(grant, options.parentTools) &&
          isDeepStrictEqual(captured, limits()) &&
          options.parentCurrent?.() !== false &&
          checks.every((check) => check())
        );
      } catch {
        return false;
      }
    },
  };
}
