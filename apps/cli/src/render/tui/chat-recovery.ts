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
}

function home(advice: TurnAdvice | undefined): string {
  if (advice?.host === 'plain') return 'Check the provider connection before another invocation.';
  if (!advice) return 'Review Providers on the Home (/providers).';
  const path =
    advice.host === 'home-chat'
      ? 'Use /exit to return to the Home, then open /providers.'
      : 'Open the Home by starting Relavium without arguments, then use /providers.';
  const saved =
    advice.saved === 'saved'
      ? 'Use /resume on the Home for saved turns.'
      : advice.saved === 'failed'
        ? 'Saving failed. Copy what you need before leaving.'
        : advice.saved === 'empty'
          ? 'No saved turns yet. Copy your draft before leaving.'
          : 'Copy your draft before leaving.';
  return saved + ' ' + path;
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
  return tighter
    ? 'The agent sets a lower limit. '
    : configured && configured.value === limit
      ? configured.source + ' limit. '
      : '';
}

export function turnAdvice(cap: number | undefined, advice?: TurnAdvice) {
  const session = cap !== undefined;
  const limit = session ? cap : advice?.toolRounds;
  const configured = session ? advice?.sources?.max_turns : advice?.sources?.max_tool_turns;
  const owner = limitSource(limit, configured);
  const review =
    advice?.host === 'plain'
      ? 'Check the turn limits before another invocation.'
      : 'Review /settings limits. Changes apply to new or reopened chats.';
  if (session)
    return (
      'Session turn limit reached (limit ' +
      cap +
      '). No message was sent. ' +
      owner +
      review +
      ' Saved turns still count. Copy waiting drafts before starting a new chat.'
    );
  return (
    'This task reached a tool limit. The session is still active. ' +
    (limit ? 'Tool rounds · ' + limit + '. ' + owner : '') +
    review
  );
}
