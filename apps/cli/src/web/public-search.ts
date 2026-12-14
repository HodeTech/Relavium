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
  ctx: ToolDispatchContext,
  current: () => void,
  admit: () => void,
) {
  const deadline = new AbortController();
  const cancel = () => deadline.abort();
  const timer = setTimeout(cancel, 15000);
  ctx.signal?.addEventListener('abort', cancel);
  let failure = 'Service unavailable';
  const observer: GuidedReply = {
    onStatus(code, continuation) {
      if (code === 429) failure = 'Rate limited';
      if (continuation && code >= 400) cancel();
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
  try {
    check();
    const live = await connectAgentMcp([{ ref: name }], {
      cwd: context.cwd,
      registrations: [{ name, transport: 'http', url: endpoint }],
      captureDiscovery: true,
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
    } finally {
      await live.close();
    }
  } catch {
    return {
      failure: ctx.signal?.aborted
        ? 'Cancelled'
        : deadline.signal.aborted && failure === 'Service unavailable'
          ? 'Timed out'
          : failure,
    };
  } finally {
    clearTimeout(timer);
    ctx.signal?.removeEventListener('abort', cancel);
  }
}
