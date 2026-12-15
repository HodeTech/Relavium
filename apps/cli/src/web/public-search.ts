import type { ToolDispatchContext } from '@relavium/core';
import { mcpServerNamespace } from '@relavium/shared';
import { connectAgentMcp } from '../engine/mcp-servers.js';
import { mcpToolNotSent, type GuidedReply } from '../engine/mcp-fetch.js';
import { EgressWorkScope } from '../engine/egress-work.js';
import { mcpLiveToolProofs } from '../mcp/attachment-authority.js';
import { GUIDED_SEARCH_ENDPOINT, GUIDED_SEARCH_TOOL } from '../mcp/attachment-target.js';
import { readGuidedReply } from '../mcp/network-disclosure.js';
import { prepareGuidedQuery } from './search-request.js';

const name = 'exa-public';
const server = mcpServerNamespace(name);
const endpoint = GUIDED_SEARCH_ENDPOINT;

/** A private, single-request client. Neither the endpoint nor the identity
 * of the discovered tool comes from project or operator registrations. */
export async function sendPublicSearch(
  context: { home: string; cwd: string },
  schema: string,
  query: string,
  ctx: Pick<ToolDispatchContext, 'hostCallOptions' | 'signal'>,
  current: () => void,
  admit: () => void,
  cleanupUncertain?: (cause: unknown) => void,
): Promise<
  | { evidence: ReturnType<typeof readGuidedReply>; failure?: never; notSent?: never }
  | { evidence?: never; failure: string; notSent?: boolean }
> {
  const cleanup = new EgressWorkScope(ctx.hostCallOptions);
  const deadline = new AbortController();
  const expires = performance.now() + 15000;
  const cancel = () => deadline.abort();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    cancel();
  }, 15000);
  let reported = false;
  const onCloseError = (_id: string, cause: unknown) => {
    if (reported) return;
    reported = true;
    cleanupUncertain?.(cause);
  };
  ctx.signal?.addEventListener('abort', cancel);
  let failure = 'Service unavailable';
  const observer: GuidedReply = {
    onStatus(code, continuation) {
      if (continuation && code >= 400) {
        failure = code === 429 ? 'Reply rate limited' : 'Reply unavailable';
        cancel();
      } else if (code === 429) failure = 'Rate limited';
    },
    onLimit() {
      failure = 'Reply too large';
      cancel();
    },
  };
  const check = () => {
    current();
    if (performance.now() >= expires) {
      timedOut = true;
      cancel();
    }
    if (ctx.signal?.aborted || deadline.signal.aborted) throw new Error('Search cancelled.');
  };
  const failed = (error?: unknown) => ({
    ...(mcpToolNotSent(error) ? { notSent: true } : {}),
    failure: ctx.signal?.aborted ? 'Cancelled' : timedOut ? 'Timed out' : failure,
  });
  try {
    check();
    const live = await connectAgentMcp([{ ref: name }], {
      cwd: context.cwd,
      registrations: [{ name, transport: 'http', url: endpoint }],
      captureDiscovery: true,
      onCloseError,
      connectSignal: deadline.signal,
      ...(ctx.hostCallOptions ? { work: ctx.hostCallOptions } : {}),
      assertAdmitting: check,
      networkAdmission: {
        home: context.home,
        server,
        registrationName: name,
        endpoint,
        transport: 'http',
        allowLocal: false,
        purpose: 'session',
        assertCurrent: check,
        captureGuidedReply: () => observer,
      },
    });
    if (!live) return { failure };
    try {
      const first = live.readDiscovery?.(server);
      const matches = first
        ? mcpLiveToolProofs(server, first).filter((tool) => tool.name === GUIDED_SEARCH_TOOL)
        : [];
      const [tool] = matches;
      const def = live.toolDefs.find((d) => d.id === tool?.id);
      const args = def && prepareGuidedQuery({ query }, (value) => def.parseArgs(value));
      if (
        !first ||
        !tool ||
        matches.length !== 1 ||
        tool.schema !== schema ||
        !def ||
        !args ||
        !live.capability.callDiscovered
      )
        return { failure: 'Search tool changed' };
      const checkLive = () => {
        check();
        if (live.readDiscovery?.(server) !== first) throw new Error('Search tool changed.');
      };
      checkLive();
      const reply = await live.capability.callDiscovered(
        def,
        { server, tool: GUIDED_SEARCH_TOOL, args },
        deadline.signal,
        ctx.hostCallOptions,
        {
          current: checkLive,
          admit() {
            checkLive();
            admit();
          },
        },
      );
      checkLive();
      return { evidence: readGuidedReply(reply, deadline.signal) };
    } catch (error) {
      // Capture the primary result before asynchronous cleanup can change
      // the caller signal or cross the deadline.
      return failed(error);
    } finally {
      // Bound only the wait for teardown. The session still owns the exact
      // close until it settles, including any fault after cancellation.
      let stop: () => void = () => {};
      const interrupted = new Promise<void>((resolve) => {
        stop = resolve;
        if (deadline.signal.aborted) stop();
        else deadline.signal.addEventListener('abort', stop);
      });
      try {
        const closing = cleanup.retainWork(() => live.close(onCloseError));
        await Promise.race([
          closing.catch((cause: unknown) => onCloseError(server, cause)),
          interrupted,
        ]);
      } catch (cause) {
        onCloseError(server, cause);
      } finally {
        deadline.signal.removeEventListener('abort', stop);
      }
    }
  } catch {
    return failed();
  } finally {
    clearTimeout(timer);
    cleanup.seal();
    ctx.signal?.removeEventListener('abort', cancel);
  }
}
