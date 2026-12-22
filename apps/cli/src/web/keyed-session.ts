import {
  ToolDeniedByUserError,
  ToolUnavailableError,
  type ToolDef,
  type ToolApprovalContext,
  type ToolDispatchContext,
} from '@relavium/core';
import { z } from 'zod';
import { GUIDED_SEARCH_ENDPOINT } from '../mcp/attachment-target.js';
import { researchDefinition, searchPreview } from './page-identity.js';
import { sendPublicSearch } from './public-search.js';
import type { NetworkSession } from '../mcp/network-session.js';
import { checkedNetworkPreview } from '../mcp/network-disclosure.js';
import { keyedBinding, type KeyedProfile } from './keyed-account.js';
import {
  EXA_SEARCH_ENDPOINT,
  projectSearch,
  usesPublicSearch,
  selectedSearchCurrent,
} from './project-search.js';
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
  publicWeb = false,
  cleanupUncertain?: (cause: unknown) => void,
) {
  const { recipients } = network;
  const calls = new WeakMap<
    Review,
    (args: unknown, ctx: ToolDispatchContext) => Promise<unknown>
  >();
  const selection = () => {
    try {
      const mode = publicWeb ? network.webMode() : network.mode();
      if (!mode) return undefined;
      const choice = projectSearch(context);
      const { profiles } = network;
      if (
        publicWeb &&
        profiles.publicWeb &&
        profiles.guidedSchema &&
        profiles.enabled('http', false, false) &&
        usesPublicSearch(choice)
      )
        return {
          version: choice.version,
          mode,
          binding: { route: 'exa-public' as const, version: profiles.guidedSchema },
        };
      if (mode === 'auto' && !profile.noninteractive()) return undefined;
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
      now.binding.route === pin.binding.route &&
      now.binding.version === pin.binding.version &&
      now.mode === pin.mode
      ? pin
      : undefined;
  };
  return {
    available: () => network.searchAvailable() && !!current(),
    register(original: ToolDef): ToolDef {
      if (original.source !== 'builtin' || original.id !== id) return refuse();
      const def: ToolDef = {
        ...original,
        parseArgs(raw) {
          const args = original.parseArgs(raw);
          if (args && typeof args === 'object' && 'maxResults' in args)
            z.object({
              maxResults:
                pin?.binding.route === 'exa-public' ? z.never() : z.number().int().min(1).max(10),
            }).parse(args);
          return args;
        },
        // Advertisement captures the route before the engine reads the
        // schema. Dispatch still validates the binding and exact turn.
        get llmVisibleParams() {
          return pin?.binding.route === 'exa-public'
            ? {
                type: 'object',
                properties: { query: { type: 'string', minLength: 1, maxLength: 600 } },
                required: ['query'],
                additionalProperties: false,
              }
            : {
                type: 'object',
                properties: {
                  query: { type: 'string', minLength: 1, maxLength: 600 },
                  maxResults: { type: 'integer', minimum: 1, maximum: 10 },
                },
                required: ['query'],
                additionalProperties: false,
              };
        },
        get description() {
          const description =
            pin?.binding.route === 'exa-public'
              ? 'Search public sources via account-free Exa MCP. Send only query in the user’s language, up to 600 characters and 75 words. Requests five results. No secrets or private details. Cite sources. Search results do not establish that you read a page.'
              : 'Search public sources via Exa API using account credits. Keep the exact query in the user’s language, up to 600 characters and 75 words. No secrets or private details. Request 1 to 10 hits (default 5). Cite source IDs and URLs. Highlights do not establish that you read a page.';
          return description + ' ' + network.guidance.search;
        },
        effect: () => 3,
        preview: () => ({
          kind: 'operation',
          target: pin?.binding.route === 'exa-public' ? 'Exa MCP' : 'Exa API',
          fields: [],
        }),
        dispatch(args, _host, ctx) {
          const send = ctx.reviewNetwork && calls.get(ctx.reviewNetwork);
          if (!send) return refuse();
          return send(args, ctx);
        },
      };
      return publicWeb ? researchDefinition(def) : def;
    },
    pending(approval: ToolApprovalContext | undefined) {
      const turn = network.webTurn();
      const captured = current();
      if (!turn || !captured || !network.owns(approval)) return refuse();
      const { binding } = captured;
      const anonymous = binding.route === 'exa-public';
      const endpoint = anonymous ? GUIDED_SEARCH_ENDPOINT : EXA_SEARCH_ENDPOINT;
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
          args.endpoint !== endpoint ||
          (anonymous
            ? 'credentialRef' in args
            : !('credentialRef' in args) || args.credentialRef !== binding.version)
        )
          return refuse();
        const query = prepareKeyedQuery({
          query: args.query,
          ...('maxResults' in args ? { maxResults: args.maxResults } : {}),
        });
        if (!query || (anonymous && query.numResults !== 5)) return refuse();
        const stopped = network.searchStopped();
        if (stopped) {
          summary = stopped.confirmed
            ? 'Previous search failed. Search not sent.'
            : 'Previous search outcome unknown. This search was not sent. Check credits before retrying.';
          throw new ToolDeniedByUserError(id, 'user_rejected', summary, {
            denialClass: 'mode',
            fatal: !stopped.confirmed,
            networkStop: 'search_stopped',
          });
        }
        reservation = turn.reserve('search');
        if (!reservation) {
          if (turn.status('search') !== 'limit') return refuse();
          summary = 'Search limit reached for this turn. Search not sent.';
          throw new ToolDeniedByUserError(id, 'user_rejected', summary, {
            denialClass: 'mode',
            networkStop: 'search_limit',
          });
        }
        input = args;
        admitted = query;
        const risk = query.query.length > 250 || /@|:\/\/|[A-Za-z0-9_-]{36}/u.test(query.query);
        const warning = risk
          ? [{ name: 'Review', value: 'Check this phrase for personal or private data.' }]
          : [];
        if (anonymous)
          return searchPreview(
            checkedNetworkPreview(id, 'Exa MCP · No account', [
              { name: 'Send', value: 'POST ' + endpoint + ' · web_search_exa' },
              { name: 'Query', value: JSON.stringify(query.query) },
              { name: 'Results', value: 'Same phrase in query and objective. Request 5 results.' },
              { name: 'Models', value: recipients.labels.join(', ') },
              ...warning,
            ]),
            risk,
          );
        const preview = checkedNetworkPreview(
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
            ...warning,
          ],
        );
        return searchPreview(preview, risk);
      };
      calls.set(reviewNetwork, async (args, ctx) => {
        if (!approved || started || input !== args || !admitted) return refuse();
        check();
        started = true;
        const admit = () => {
          if (sent || !reservation?.admit()) return refuse();
          sent = true;
        };
        if (anonymous) {
          const { evidence, failure, notSent } = await sendPublicSearch(
            context,
            binding.version,
            admitted.query,
            ctx,
            check,
            admit,
            cleanupUncertain,
          );
          if (notSent) sent = false;
          failed = !sent || !evidence || evidence.kind === 'No usable response';
          const limited = sent && failure === 'Rate limited';
          const responseSummary = () => {
            if (failed) {
              if (limited) return 'Exa MCP rate limited. No other search service contacted.';
              if (!sent) return (failure ?? 'No usable response') + '. Search not sent.';
              if (evidence?.kind === 'No usable response')
                return 'Search sent. ' + evidence.reason + '. Search paused for this turn.';
              return 'Could not confirm a response. Your query may have been sent to Exa MCP.';
            }
            return (
              'Exa MCP · Unverified server text' +
              (evidence && 'truncated' in evidence && evidence.truncated ? ' · shortened' : '') +
              (reservation?.exhausted() ? ' · Search limit reached' : '')
            );
          };
          summary = responseSummary();
          if (failed)
            network.stopSearch(turn, sent && (limited || evidence?.kind === 'No usable response'));
          if (!sent) throw new ToolUnavailableError(id, 'search');
          const searchEvidence = () => {
            if (evidence) {
              if (evidence.kind === 'No usable response') return evidence.reason;
              return 'Server text';
            }
            if (limited) return 'Rate limited';
            return 'Query may have been sent';
          };
          network.sources.guided(
            ctx.effectAttempt?.toolCallId,
            summary,
            evidence && 'text' in evidence ? evidence.text : '',
            !!evidence && 'truncated' in evidence && evidence.truncated,
            !failed && reservation?.exhausted(),
            searchEvidence(),
          );
          if (!evidence && failure !== 'Rate limited') throw new Error('Search outcome unknown.');
          return (
            evidence ?? {
              source: 'Exa MCP · web_search_exa',
              kind: failure,
              notice:
                'Answer with available evidence and state gaps. Do not retry or use another service.',
            }
          );
        }
        const reply = await sendKeyedSearch({
          home: context.home,
          profile,
          binding,
          query: admitted,
          signal: ctx.signal,
          work: ctx.hostCallOptions,
          current: check,
          admit,
          identify: network.sources.identifier,
        });
        sent = reply.sent;
        const limitReached = !!reply.evidence && reservation?.exhausted();
        summary = searchSummary(reply) + (limitReached ? ' Search limit reached.' : '');
        network.sources.search(
          ctx.effectAttempt?.toolCallId,
          summary,
          reply.evidence?.results ?? [],
          reply.evidence?.truncated ?? false,
          reply.sent ? reply.state : 'not-sent',
          limitReached,
        );
        if (!reply.sent) throw new ToolUnavailableError(id, 'search');
        if (!reply.evidence) {
          const uncertain = ['timeout', 'cancelled', 'unavailable'].includes(reply.state);
          network.stopSearch(turn, !uncertain && reply.state !== 'changed');
          failed = true;
          if (uncertain) throw new Error('Search outcome unknown.');
          return {
            source: 'Exa API',
            kind: summary,
            notice:
              'Answer with available evidence and state gaps. Do not retry or use another service.',
          };
        }
        return reply.evidence;
      });
      return {
        context: {
          config: {
            parameters: anonymous ? { endpoint } : { endpoint, credentialRef: binding.version },
          },
          reviewNetwork,
          networkReceipt: () => ({
            sent,
            failed,
            summary:
              summary ??
              (sent
                ? anonymous
                  ? 'Search sent · Outcome unknown.'
                  : 'Search sent · Outcome unknown. Check credits.'
                : 'Search not sent.'),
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
