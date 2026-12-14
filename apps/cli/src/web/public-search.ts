import type { ToolDispatchContext } from '@relavium/core';
import { mcpServerNamespace } from '@relavium/shared';
import { connectAgentMcp } from '../engine/mcp-servers.js';
import type { GuidedReply } from '../engine/mcp-fetch.js';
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
) {
  const deadline = new AbortController();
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
    if (ctx.signal?.aborted || deadline.signal.aborted) throw new Error('Search cancelled.');
  };
  const failed = () => ({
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
    } catch {
      // Capture the primary result before asynchronous cleanup can change
      // the caller signal or cross the deadline.
      return failed();
    } finally {
      clearTimeout(timer);
      try {
        await live.close(onCloseError);
      } catch (cause) {
        onCloseError(server, cause);
      }
    }
  } catch {
    return failed();
  } finally {
    clearTimeout(timer);
    ctx.signal?.removeEventListener('abort', cancel);
  }
}
