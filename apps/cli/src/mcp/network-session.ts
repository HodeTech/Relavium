import type {
  SessionTurnPolicy,
  ToolApprovalContext,
  ToolDef,
  ToolDispatchContext,
  ToolPreview,
} from '@relavium/core';
import { ToolDeniedByUserError, ToolUnavailableError } from '@relavium/core';
import type { McpClient } from '@relavium/mcp';
import type { ChatMode } from '@relavium/shared';
import { networkSelection, type ChatModeSelection } from '../chat/starting-mode.js';
import { mcpToolNotSent } from '../engine/mcp-fetch.js';
import type { WebRecipients } from '../web/project-search.js';
import { currentWebRecipients } from '../web/recipient-plan.js';
import { liveSources } from '../web/live-sources.js';
import { createWebTurns, webGuidance } from '../web/web-turn.js';
import type { NetworkMcpProfiles, NetworkAttachmentTarget } from './attachment-target.js';
import { prepareGuidedQuery } from '../web/search-request.js';
import { networkDisclosure, readGuidedReply } from './network-disclosure.js';

type Review = NonNullable<ToolDispatchContext['reviewNetwork']>;
type CallState = ReturnType<ReturnType<typeof createWebTurns>['begin']>;

export interface NetworkTool {
  readonly target: NetworkAttachmentTarget;
  readonly name: string;
  readonly original: ToolDef;
  readonly selection?: string;
  readonly live: McpClient;
  readonly available: () => boolean;
  readonly retain: () => () => void;
}

function refuse(id: string): never {
  throw new ToolDeniedByUserError(
    id,
    'user_rejected',
    'Network access changed or this request cannot be reviewed. Check permissions and refresh tools.',
    { denialClass: 'mode', fatal: true },
  );
}

/** One session, never carried across a reseat. Only the host-selected
 * interactive policy may own the approval or the native send. */
export function createNetworkSession(
  profiles: NetworkMcpProfiles,
  recipients: WebRecipients,
  initial: ChatModeSelection,
  limits: import('@relavium/shared').WebTurnLimits = {},
) {
  const tools = new Map<string, NetworkTool>();
  const reviews = new Map<AbortController, string>();
  const invalidate = (server?: string) => {
    for (const [controller, id] of reviews)
      if (server === undefined || server === id) controller.abort();
  };
  const failed = new Map<string, { readonly incompatible?: number }>();
  const checkClients = new Set<() => void>();
  const pending = new WeakMap<
    Review,
    {
      readonly tool: NetworkTool;
      readonly dispatch: (args: unknown, ctx: ToolDispatchContext) => Promise<unknown>;
    }
  >();
  const turns = createWebTurns(limits);
  const guidance = webGuidance(limits);
  const sources = liveSources();
  let turn: CallState | undefined;
  // Only a returned failure permits feedback for later, unsent calls.
  let stopped: { active: CallState; confirmed: boolean } | undefined;
  const stopSearch = (active: CallState | undefined, confirmed: boolean) => {
    if (active && active === turn) stopped = { active, confirmed };
  };
  let observer: import('../engine/mcp-fetch.js').GuidedReply | undefined;
  const searchAvailable = () =>
    !turn || (stopped?.active !== turn && turn.status('search') === 'available');
  let selection: ChatModeSelection | undefined = initial;
  let policy: SessionTurnPolicy | undefined;
  const mode = (research = false): ChatMode | undefined => {
    try {
      const current = selection;
      if (
        !current ||
        current.authority !== initial.authority ||
        !current.authority.interactive ||
        (current.mode === 'plan' && !(research && profiles.publicWeb)) ||
        !profiles.current() ||
        !currentWebRecipients(recipients)
      )
        return undefined;
      current.authority.assertDispatch(current, 'mcp');
      if (current.mode === 'auto' && !current.authority.acceptance.reread()) return undefined;
      return current.mode;
    } catch {
      return undefined;
    }
  };
  return {
    profiles,
    guidance,
    sources,
    recipients,
    mode: () => mode(),
    webMode: () => mode(true),
    includes: (id: string) => tools.has(id),
    isGuidedSearch: (id: string) => tools.get(id)?.target.network.purpose === 'guided-search',
    guidedVersion: (id: string) => {
      const tool = tools.get(id);
      return tool?.target.network.purpose === 'guided-search' ? tool.selection : undefined;
    },
    failed,
    invalidate,
    watch: (check: () => void) => {
      checkClients.add(check);
    },
    // An Auto worker result temporarily installs an Ask hook. No connection
    // work is permitted under it and the ordinary policy is restored after it.
    suspended: () => selection === undefined,
    policyChanged(next: SessionTurnPolicy | undefined) {
      if (next === policy && next) return;
      invalidate();
      turns.invalidate();
      turn = undefined;
      policy = next;
      selection = networkSelection(next?.confirm);
      if (selection) for (const check of checkClients) check();
    },
    begin(active: SessionTurnPolicy | undefined) {
      turn = active && active === policy && active.confirm ? turns.begin() : undefined;
      if (turn) sources.begin();
    },
    end() {
      turns.invalidate();
      turn = undefined;
      stopped = undefined;
    },
    searchAvailable,
    searchStopped: () => (turn && stopped?.active === turn ? stopped : undefined),
    webTurn: () => turn,
    owns: (approval: ToolApprovalContext | undefined) =>
      !!approval?.confirm && approval.confirm === policy?.confirm,
    stopSearch,
    captureGuidedReply: () => observer,
    register(tool: NetworkTool): ToolDef {
      const { original, target } = tool;
      const { id } = original;
      const guided = target.network.purpose === 'guided-search';
      if (tools.has(id)) return refuse(id);
      tools.set(id, tool);
      return {
        ...original,
        ...(guided
          ? {
              description:
                'Search for public sources using a single public phrase (up to 600 Unicode characters and 75 words). Exa MCP is asked for five results and returns unverified server text. Do not send secrets or project details. A suggestion is not a page read. ' +
                guidance.search,
              llmVisibleParams: {
                type: 'object',
                properties: { query: { type: 'string' } },
                required: ['query'],
                additionalProperties: false,
              },
              parseArgs(raw: unknown) {
                const request = prepareGuidedQuery(raw, (value) => original.parseArgs(value));
                if (!request) throw new Error('Invalid public search phrase.');
                return request;
              },
            }
          : {}),
        dispatch(args, _host, ctx) {
          const proof = ctx.reviewNetwork && pending.get(ctx.reviewNetwork);
          if (!proof || proof.tool !== tool) return refuse(id);
          return proof.dispatch(args, ctx);
        },
      };
    },
    pending(id: string, approval: ToolApprovalContext | undefined) {
      const tool = tools.get(id);
      if (!tool) return undefined;
      const { target, name, original, live } = tool;
      const guided = target.network.purpose === 'guided-search';
      const active = turn;
      const captured = policy;
      const confirm = approval?.confirm;
      const snapshot = live.readDiscovery?.(target.id);
      const review = new AbortController();
      const cancelReview = () => review.abort();
      const reviewOnce: NonNullable<ToolApprovalContext['confirm']> = async (
        request,
        signal,
        fields,
      ) => {
        if (!confirm || !fields?.privateReview) return refuse(id);
        current();
        if (signal?.aborted) cancelReview();
        signal?.addEventListener('abort', cancelReview);
        reviews.set(review, target.id);
        try {
          const result = await confirm(request, review.signal, fields);
          // A simultaneous policy change must never replace a person's explicit refusal.
          if (
            (result.outcome === 'reject' && (result.denialClass ?? 'user') === 'user') ||
            !review.signal.aborted ||
            signal?.aborted
          )
            return result;
        } catch (error) {
          if (!review.signal.aborted || signal?.aborted) throw error;
        } finally {
          reviews.delete(review);
          signal?.removeEventListener('abort', cancelReview);
        }
        return refuse(id);
      };
      let reservation: ReturnType<CallState['reserve']>;
      let input: unknown;
      let serialized: string | undefined;
      let approved = false;
      let started = false;
      let sent = false;
      let closed = false;
      let summary: string | undefined;
      let failed = false;
      let status: number | undefined;

      const current = () => {
        if (
          closed ||
          review.signal.aborted ||
          !confirm ||
          captured?.confirm !== confirm ||
          !active ||
          turn !== active ||
          policy !== captured ||
          !snapshot ||
          live.readDiscovery?.(target.id) !== snapshot ||
          !tool.available() ||
          (serialized !== undefined && JSON.stringify(input) !== serialized)
        )
          return refuse(id);
      };
      const reviewNetwork: Review = (args): ToolPreview => {
        current();
        if (serialized !== undefined) return refuse(id);
        if (guided) {
          if (active && (active.status('search') === 'limit' || stopped?.active === active)) {
            const limit = stopped?.active !== active;
            const searchSummary = () => {
              if (limit) return 'Search limit reached for this turn. Search not sent.';
              if (stopped?.confirmed) return 'Previous search failed. Search not sent.';
              return 'Previous search outcome unknown. This search was not sent.';
            };
            summary = searchSummary();
            throw new ToolDeniedByUserError(id, 'user_rejected', summary, {
              denialClass: 'mode',
              fatal: !limit && !stopped?.confirmed,
              networkStop: limit ? 'search_limit' : 'search_stopped',
            });
          }
          if (!searchAvailable()) return refuse(id);
          reservation = active?.reserve('search');
          if (!reservation) return refuse(id);
        }
        input = args;
        serialized = JSON.stringify(args);
        if (!serialized) return refuse(id);
        return networkDisclosure(id, target, name, args, recipients);
      };
      pending.set(reviewNetwork, {
        tool,
        async dispatch(args, ctx) {
          const invoke = live.capability.callDiscovered?.bind(live.capability);
          if (!approved || !invoke || started || args !== input) return refuse(id);
          current();
          started = true;
          const release = tool.retain();
          const deadline = guided ? new AbortController() : undefined;
          const cancel = () => deadline?.abort();
          const expires = deadline ? performance.now() + 15_000 : undefined;
          const expire = () => {
            if (!deadline || deadline.signal.aborted || closed) return;
            summary = sent
              ? 'Timed out. Search sent · Outcome unknown. Check before trying again.'
              : 'Timed out. Search not sent.';
            cancel();
          };
          const timer = deadline ? setTimeout(expire, 15_000) : undefined;
          const checkDeadline = () => {
            if (expires !== undefined && performance.now() >= expires) expire();
            if (deadline?.signal.aborted) return refuse(id);
          };
          const onStatus = (code: number, continuation: boolean) => {
            if (closed || !sent) return;
            if (!continuation) {
              status ??= code;
              return;
            }
            if (code >= 400) {
              summary =
                code === 429
                  ? 'Reply rate limited. Search sent · Outcome unknown. Check before trying again.'
                  : 'Reply unavailable. Search sent · Outcome unknown. Check before trying again.';
              cancel();
            }
          };
          let result: unknown;
          try {
            if (deadline) {
              observer = {
                onStatus,
                onLimit() {
                  if (closed) return;
                  summary =
                    'Reply too large. Search sent · Outcome unknown. Check before trying again.';
                  cancel();
                },
              };
              ctx.signal?.addEventListener('abort', cancel);
              if (ctx.signal?.aborted) cancel();
            }
            result = await invoke(
              original,
              { server: target.id, tool: name, args },
              deadline?.signal ?? ctx.signal,
              ctx.hostCallOptions,
              {
                current() {
                  current();
                  checkDeadline();
                },
                admit() {
                  checkDeadline();
                  if (sent || (guided && !reservation?.admit())) return refuse(id);
                  sent = true;
                },
              },
            );
            checkDeadline();
          } catch (error) {
            if (mcpToolNotSent(error)) sent = false;
            if (sent && guided && status === 429 && !ctx.signal?.aborted) {
              stopSearch(active, true);
              failed = true;
              summary = 'Exa MCP rate limited. No other search service contacted.';
              sources.guided(
                ctx.effectAttempt?.toolCallId,
                summary,
                '',
                false,
                false,
                'Rate limited',
              );
              return {
                source: 'Exa MCP · web_search_exa',
                kind: 'Rate limited',
                notice:
                  'Answer with available evidence and state gaps. Do not retry or use another service.',
              };
            }
            if (sent) {
              if (guided) {
                stopSearch(active, false);
                summary ??=
                  'Could not confirm a response. Your query may have been sent to Exa MCP.';
                sources.guided(
                  ctx.effectAttempt?.toolCallId,
                  summary,
                  '',
                  false,
                  false,
                  'Query may have been sent',
                );
              }
              throw error;
            }
            // The POST was either refused before admission or its fresh
            // socket failed before HTTP could send the request.
            closed = true;
            throw new ToolUnavailableError(id, 'mcp');
          } finally {
            release();
            if (deadline) {
              clearTimeout(timer);
              if (observer?.onStatus === onStatus) observer = undefined;
              ctx.signal?.removeEventListener('abort', cancel);
            }
          }
          if (!sent) return refuse(id);
          if (!guided) {
            failed =
              typeof result === 'object' &&
              result !== null &&
              'isError' in result &&
              result.isError === true;
            summary = failed ? 'MCP server reported an error.' : 'MCP server replied.';
            return result;
          }
          const evidence = readGuidedReply(result, ctx.signal);
          if (evidence.kind === 'No usable response') {
            stopSearch(active, true);
            failed = true;
            summary = 'Search sent. ' + evidence.reason + '. Search paused for this turn.';
          } else
            summary =
              'Exa MCP · Unverified server text' +
              (evidence.truncated ? ' · shortened' : '') +
              (reservation?.exhausted() ? ' · Search limit reached' : '');
          sources.guided(
            ctx.effectAttempt?.toolCallId,
            summary,
            'text' in evidence ? evidence.text : '',
            'truncated' in evidence && evidence.truncated,
            !failed && reservation?.exhausted(),
            evidence.kind === 'No usable response' ? evidence.reason : 'Server text',
          );
          return evidence;
        },
      });
      return {
        context: {
          ...(confirm ? { approval: { ...approval, confirm: reviewOnce } } : {}),
          reviewNetwork,
          networkReceipt: () => ({
            sent,
            failed,
            summary:
              summary ??
              (sent ? 'Sent · Outcome unknown. Check before trying again.' : 'Not sent.'),
          }),
        },
        admit() {
          if (!serialized || approved) return refuse(id);
          current();
          approved = true;
        },
        close() {
          closed = true;
          reviews.delete(review);
          pending.delete(reviewNetwork);
          reservation?.release();
        },
      };
    },
  };
}
export type NetworkSession = ReturnType<typeof createNetworkSession>;
