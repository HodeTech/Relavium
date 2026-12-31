import type { DriverSources } from '../../delegation/driver-limits.js';
import type { Surface } from '../surface.js';
import { formatUsdExact } from '../notation.js';

/** Local display evidence at settlement. Never infer a past owner from
 * a file reread on resize, model change or resume. */
export interface TurnAdvice {
  readonly host: Extract<Surface, 'home-chat' | 'standalone-chat'> | 'plain';
  readonly saved?: 'saved' | 'empty' | 'failed';
  readonly sources?: DriverSources;
  readonly toolRounds?: number | undefined;
  readonly directWorkers?: { readonly registered: number; readonly ongoing: number };
}

function home(advice: TurnAdvice | undefined): string {
  if (advice?.host === 'plain') return 'Check the provider connection before another invocation.';
  if (!advice) return 'Review Providers on the Home (/providers).';
  const path =
    advice.host === 'home-chat'
      ? 'Use /exit to return to the Home, then open /providers.'
      : 'End with /exit. Start Relavium without arguments and open /providers.';
  if (advice.saved === 'saved') return path + ' Then use /resume for saved turns.';
  const savingWarning = () => {
    if (advice.saved === 'failed') return 'Saving failed. Copy what you need before leaving.';
    if (advice.saved === 'empty') return 'No saved turns yet. Copy your draft before leaving.';
    return 'Copy your draft before leaving.';
  };
  const warning = savingWarning();
  return warning + ' ' + path;
}

export function providerAdvice(rejected: boolean, advice?: TurnAdvice) {
  const action = rejected
    ? 'Update the rejected key and reconnect the model.'
    : 'Check the key or unlock the OS keychain, then choose the connection again.';
  return (
    'Provider authentication failed. ' +
    action +
    ' ' +
    home(advice) +
    ' The session is still active.'
  );
}

export function creditAdvice(advice?: TurnAdvice) {
  const action = 'Check the provider balance or reset time.';
  if (advice?.host === 'plain') return action;
  return (
    action +
    ' Check Account usage where available, or choose another connection in /models. ' +
    home(advice)
  );
}

export const ROUTE_CHARGE_HELD = 'The model route charge remains unconfirmed.';

export function routeAdvice(message: string, advice?: TurnAdvice): string | undefined {
  const models = advice?.host === 'plain' ? 'the selected connection' : '/models';
  switch (message) {
    case 'The chat USD limit blocked this model route.':
      return 'The chat USD limit blocked this route. ' + spendingAdvice(message, advice);
    case 'The native credit limit blocked this model route.':
      return (
        'Check the local native credit limit for this connection.' +
        (advice?.host === 'plain' ? '' : ' Review alternatives in /models.')
      );
    case 'The model route price changed.':
      return 'The model route price changed. Review pricing in ' + models + '.';
    case 'The model route could not admit this request.':
      return 'Check the connection, price and token limits in ' + models + '.';
    case 'The request exceeds the approved route limit.':
      return (
        'The last attempt was not sent. Earlier attempts may have reached a provider. Shorten the prompt or history, lower max_tokens or check ' +
        models +
        '.'
      );
    case ROUTE_CHARGE_HELD:
      return (
        'Usage unconfirmed. Check the provider account' +
        (advice?.host === 'plain' ? '' : ' and /cost') +
        ' before sending again.'
      );
    default:
      return undefined;
  }
}

export function spendingAdvice(message?: string, advice?: TurnAdvice) {
  const policy = advice?.sources?.chat_max_cost_microcents;
  const route =
    advice?.host === 'plain'
      ? 'Check the model and its verified pricing before another invocation.'
      : 'Review the connection and price in /models.';
  const receipt = advice?.host === 'plain' ? '' : ' Check /cost for recorded usage and holds.';
  const owner =
    policy?.value && !policy.warnOnly
      ? policy.source + ' chat budget · ' + formatUsdExact(policy.value) + '. '
      : '';
  // Match only diagnostics emitted by the governor. Model identifiers and
  // provider text in those diagnostics must never become recovery copy.
  if (message === 'This route needs a matching native credit cap.')
    return 'The model route requires a matching credit limit. ' + route;
  if (
    message === 'The local spending limit was reached.' ||
    message === 'This request needs a USD cap or a reviewed non-metered route.'
  )
    return 'The local model spending policy blocked the request. ' + route + receipt;
  if (
    message ===
      'This spending policy requires a verified tariff and usage profile for the selected route.' ||
    message ===
      'A one-use, unpriced grant can only be used without a financial cap or strict pricing.' ||
    message?.includes('(strict_cost_cap is on).') ||
    message?.startsWith('pre-egress budget check failed: the cap of ')
  ) {
    const strict =
      advice?.sources?.strict && message.includes('(strict_cost_cap is on).')
        ? advice.sources.strict + ' strict pricing applies. '
        : '';
    return owner + strict + 'Cannot verify this price for the spending policy. ' + route;
  }
  const settings =
    advice?.host === 'plain'
      ? 'Check the active spending policy.'
      : 'Review the active and saved limits in /settings delegation.';
  const change = owner ? ' Changes apply on chat start, resume, model switch or tool refresh.' : '';
  return (
    (owner || 'A spending check stopped this turn. ') +
    settings +
    receipt +
    change +
    ' The session is still active. No automatic retry.'
  );
}

export function limitSource(
  limit: number | undefined,
  configured: DriverSources['max_turns'] | undefined,
) {
  const tighter =
    limit !== undefined &&
    configured &&
    (configured.value === undefined || limit < configured.value);
  if (tighter) return 'The agent sets a lower limit. ';
  if (configured && configured.value === limit) return configured.source + ' limit. ';
  return '';
}

type Completed = Extract<
  import('@relavium/core').SessionStreamHandleEvent,
  { type: 'session:turn_completed' }
>;
export function replyProgress(event: Completed) {
  const coverage = event.usageCoverage;
  return {
    ...(event.toolHistory && {
      recorded: event.toolHistory.length,
      ok: event.toolHistory.filter((pair) => pair.result.outcome === 'ok').length,
    }),
    ...(coverage && {
      pending: coverage.pendingInvocations,
      unknown: coverage.unknownCalls,
      unverified: coverage.unverified,
    }),
  };
}

export function blockedReply(
  width: import('@relavium/shared').SessionInterruption['responseLimit'],
  progress?: ReturnType<typeof replyProgress>,
  workers?: TurnAdvice['directWorkers'],
) {
  if (
    !width ||
    !Number.isSafeInteger(width.requested) ||
    !Number.isSafeInteger(width.allowed) ||
    width.allowed <= 0 ||
    width.requested <= width.allowed
  )
    return;
  const parts = [
    `${width.requested} tool calls in one reply (limit ${width.allowed}). None from that reply ran.`,
  ];
  if (progress?.recorded !== undefined)
    parts.push(
      `Earlier in this turn, ${progress.ok} of ${progress.recorded} recorded calls returned OK.`,
    );
  if (workers)
    parts.push(
      `Direct workers on record at that point · ${workers.registered} registered, ${workers.ongoing} ongoing.`,
    );
  if (progress?.unverified || progress?.unknown || progress?.pending)
    parts.push(
      `Usage unresolved · ${progress.pending} pending, ${progress.unknown} unknown. Check provider usage before continuing.`,
    );
  return parts.join(' ');
}

export function turnAdvice(
  message?: string,
  cap?: number,
  advice?: TurnAdvice,
  width?: import('@relavium/shared').SessionInterruption['responseLimit'],
  progress?: ReturnType<typeof replyProgress>,
) {
  const review =
    advice?.host === 'plain'
      ? 'Check the turn limits before another invocation.'
      : 'Review /settings limits. Changes apply to new or reopened chats.';
  if (cap !== undefined)
    return (
      'Session turn limit reached (limit ' +
      cap +
      '). No message was sent. ' +
      limitSource(cap, advice?.sources?.max_turns) +
      review +
      ' Saved turns still count. Copy waiting drafts before starting a new chat.'
    );
  // These failures all share turn_limit. Only name the configured ceiling
  // if the engine reported that exact stop. Never echo the diagnostic.
  const active = 'The session is still active. ';
  const blocked = blockedReply(width, progress, advice?.directWorkers);
  if (blocked) {
    const inspect =
      advice?.host === 'plain' ? 'Check earlier results' : 'Check /activity for earlier work';
    return `${blocked} ${inspect} before continuing in smaller groups. The session is still active.`;
  }
  const limit = advice?.toolRounds;
  if (limit !== undefined && message === `agent exceeded the ${limit}-round tool-call limit`)
    return (
      active +
      'Tool rounds · ' +
      limit +
      '. ' +
      limitSource(limit, advice?.sources?.max_tool_turns) +
      review
    );
  if (message === 'the tool-round checkpoint could not be answered, so the turn was stopped')
    return active + 'The checkpoint could not be answered. Ask for a smaller step.';
  if (
    message &&
    /^the model requested \d+ tool calls in one response, its limit of \d+$/u.test(message)
  )
    return active + 'Ask for fewer tool calls in each reply.';
  if (
    message &&
    /^the response's tool calls produced \d+ media attachments, over the limit of \d+$/u.test(
      message,
    )
  )
    return active + 'Ask for fewer media attachments in each reply.';
  return active + 'A turn limit was reached. Ask for a smaller step.';
}
