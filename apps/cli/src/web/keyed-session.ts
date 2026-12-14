import {
  ToolDeniedByUserError,
  ToolUnavailableError,
  type ToolDef,
  type ToolApprovalContext,
  type ToolDispatchContext,
} from '@relavium/core';
import type { NetworkSession } from '../mcp/network-session.js';
import { checkedNetworkPreview } from '../mcp/network-disclosure.js';
import { keyedBinding, type KeyedProfile } from './keyed-account.js';
import { EXA_SEARCH_ENDPOINT, projectSearch, selectedSearchCurrent } from './project-search.js';
import { prepareKeyedQuery } from './search-request.js';
import { sendKeyedSearch, searchSummary } from './keyed-transport.js';

const id = 'web_search';
type Review = NonNullable<ToolDispatchContext['reviewNetwork']>;
type Turn = NonNullable<ReturnType<NetworkSession['webTurn']>>;
function refuse(): never {
  throw new ToolDeniedByUserError(
    id,
    'user_rejected',
    'Search unavailable. Check this project in /permissions.',
    { denialClass: 'mode', fatal: true },
  );
}

/** Decorate just the CLI chat registry's copy of the first-party definition.
 * Keep the workflow implementation and config-only parameter exclusions intact. */
export function keyedSession(
  context: { home: string; cwd: string },
  profile: KeyedProfile,
  network: NetworkSession,
) {
  const { recipients } = network;
  const calls = new WeakMap<
    Review,
    (args: unknown, ctx: ToolDispatchContext) => Promise<unknown>
  >();
  const selection = () => {
    try {
      const mode = network.mode();
      if (!mode || (mode === 'auto' && !profile.noninteractive())) return undefined;
      const choice = projectSearch(context);
      if (choice.value?.route !== 'exa-api') return undefined;
      const binding = keyedBinding(context.home, profile);
      if (!binding || !selectedSearchCurrent(context, choice.version, binding, recipients))
        return undefined;
      return { version: choice.version, binding, mode };
    } catch {
      return undefined;
    }
  };
  let active: Turn | undefined;
  let pin: ReturnType<typeof selection>;
  const current = () => {
    const turn = network.webTurn();
    if (!turn) return selection();
    if (active !== turn) {
      active = turn;
      pin = selection();
      return pin;
    }
    if (!pin) return undefined;
    const now = selection();
    return now?.version === pin.version &&
      now.binding.version === pin.binding.version &&
      now.mode === pin.mode
      ? pin
      : undefined;
  };
  return {
    available: () => network.searchAvailable() && !!current(),
    register(original: ToolDef): ToolDef {
      if (original.source !== 'builtin' || original.id !== id) return refuse();
      return {
        ...original,
        description:
          'Search public sources via Exa API using account credits. Keep the exact query in the user’s language, up to 600 characters and 75 words. No secrets or private details. Request 1 to 10 hits (default 5). Cite source IDs and URLs. Highlights do not establish that you read a page.',
        effect: () => 3,
        preview: () => ({ kind: 'operation', target: 'Exa API · May use credits', fields: [] }),
        dispatch(args, _host, ctx) {
          const send = ctx.reviewNetwork && calls.get(ctx.reviewNetwork);
          if (!send) return refuse();
          return send(args, ctx);
        },
      };
    },
    pending(approval: ToolApprovalContext | undefined) {
      const turn = network.webTurn();
      const captured = current();
      const unavailable = () => {
        if (
          turn &&
          (turn.status('search') === 'limit' ||
            (turn.status('search') === 'available' && !network.searchAvailable()))
        ) {
          const limit = turn.status('search') === 'limit';
          throw new ToolDeniedByUserError(
            id,
            'user_rejected',
            limit ? 'Search limit reached for this turn.' : 'Search stopped for this turn.',
            {
              denialClass: 'mode',
              fatal: true,
              networkStop: limit ? 'search_limit' : 'search_stopped',
            },
          );
        }
        return refuse();
      };
      if (!turn || !captured || !network.owns(approval) || !network.searchAvailable())
        return unavailable();
      const { binding } = captured;
      let closed = false,
        approved = false,
        sent = false,
        started = false,
        failed = false;
      let summary: string | undefined;
      let reservation: ReturnType<Turn['reserve']>;
      let admitted: ReturnType<typeof prepareKeyedQuery>;
      let input: unknown;
      const check = () => {
        if (
          closed ||
          !network.owns(approval) ||
          network.webTurn() !== turn ||
          current() !== captured
        )
          return refuse();
      };
      const reviewNetwork: Review = (args) => {
        check();
        if (
          reservation ||
          !args ||
          typeof args !== 'object' ||
          !('query' in args) ||
          !('endpoint' in args) ||
          args.endpoint !== EXA_SEARCH_ENDPOINT ||
          !('credentialRef' in args) ||
          args.credentialRef !== binding.version
        )
          return refuse();
        const query = prepareKeyedQuery({
          query: args.query,
          ...('maxResults' in args ? { maxResults: args.maxResults } : {}),
        });
        if (!query) return refuse();
        reservation = turn.reserve('search');
        if (!reservation) return unavailable();
        input = args;
        admitted = query;
        return checkedNetworkPreview(
          id,
          (recipients.labels.length > 1 ? recipients.labels.length + ' models - ' : '') +
            'Exa API - May use credits',
          [
            { name: 'Send', value: 'POST ' + EXA_SEARCH_ENDPOINT },
            { name: 'Query', value: JSON.stringify(query.query) },
            {
              name: 'Results',
              value: String(query.numResults) + ' requested, type auto, highlights only',
            },
            {
              name: 'Access',
              value:
                'HTTPS port 443. Saved search key. Model budgets do not cap search charges, including queued Auto turns.',
            },
            { name: 'Models', value: recipients.labels.join(', ') },
          ],
        );
      };
      calls.set(reviewNetwork, async (args, ctx) => {
        if (!approved || started || input !== args || !admitted) return refuse();
        check();
        started = true;
        const reply = await sendKeyedSearch({
          home: context.home,
          profile,
          binding,
          query: admitted,
          signal: ctx.signal,
          work: ctx.hostCallOptions,
          current: check,
          admit() {
            if (sent || !reservation?.admit()) return refuse();
            sent = true;
          },
          identify: network.sources.identifier,
        });
        summary = searchSummary(reply) + (reservation?.exhausted() ? ' Search limit reached.' : '');
        network.sources.search(
          ctx.effectAttempt?.toolCallId,
          summary,
          reply.evidence?.results ?? [],
          reply.evidence?.truncated ?? false,
          reply.sent ? reply.state : 'not-sent',
        );
        if (!reply.sent) throw new ToolUnavailableError(id, 'search');
        if (!reply.evidence) {
          network.stopSearch(turn);
          failed = true;
          if (['timeout', 'cancelled', 'unavailable'].includes(reply.state))
            throw new Error('Search outcome unknown.');
          return {
            source: 'Exa API',
            kind: summary,
            notice: 'Stop searching. Do not retry or use another service.',
          };
        }
        return reply.evidence;
      });
      return {
        context: {
          config: { parameters: { endpoint: EXA_SEARCH_ENDPOINT, credentialRef: binding.version } },
          reviewNetwork,
          networkReceipt: () => ({
            failed,
            summary:
              summary ??
              (sent ? 'Search sent · Outcome unknown. Check credits.' : 'Search not sent.'),
          }),
        },
        admit() {
          check();
          if (!reservation || approved) return refuse();
          approved = true;
        },
        close() {
          closed = true;
          calls.delete(reviewNetwork);
          reservation?.release();
        },
      };
    },
  };
}
