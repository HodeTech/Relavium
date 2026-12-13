import type { HopResponse } from '@relavium/db';
import { nodeEgressDeps } from '@relavium/db';
import type { McpDiscovery } from '@relavium/mcp';
import { vi } from 'vitest';
import { z } from 'zod';

const envelope = z.object({
  id: z.union([z.string(), z.number()]).optional(),
  method: z.string(),
  params: z.object({ name: z.string().optional(), arguments: z.unknown().optional() }).optional(),
});

function response(status: number, result?: unknown): HopResponse {
  return {
    status,
    location: undefined,
    headers: { 'content-type': 'application/json' },
    body: {
      async *[Symbol.asyncIterator]() {
        await Promise.resolve();
        if (result !== undefined) yield Buffer.from(JSON.stringify(result));
      },
    },
    dispose: () => {},
  };
}

/** Use the installed SDK and real CLI policy up to DNS and the pinned native
 * connection. The enclosing test restores the spies before leaving the fixture. */
export function offlineMcpEndpoint(
  discovery: McpDiscovery,
  invoke?: (name: string, args: unknown) => unknown,
  callStatus = 200,
  continuation?: 'ok' | 'large' | 'throttled',
) {
  const resolve = vi.spyOn(nodeEgressDeps, 'resolveHost').mockResolvedValue(['93.184.216.34']);
  const methods: string[] = [];
  let pending: unknown;
  let resumes = 0;
  const eventStream = (status: number, data: string): HopResponse => ({
    ...response(status),
    headers: { 'content-type': 'text/event-stream' },
    body: {
      async *[Symbol.asyncIterator]() {
        await Promise.resolve();
        yield Buffer.from(data);
      },
    },
  });
  const start = vi.spyOn(nodeEgressDeps, 'openConnection').mockImplementation(async (request) => {
    if (continuation && request.method === 'GET' && pending) {
      resumes++;
      return continuation === 'throttled'
        ? response(429)
        : eventStream(200, 'id: evt2\ndata: ' + JSON.stringify(pending) + '\n\n');
    }
    if (request.method !== 'POST') return response(405);
    const message = envelope.parse(JSON.parse(request.body ?? 'null'));
    methods.push(message.method);
    if (message.id === undefined) return response(202);
    const reply = (result: unknown) => response(200, { jsonrpc: '2.0', id: message.id, result });
    switch (message.method) {
      case 'initialize':
        return reply({
          protocolVersion: discovery.identity.protocolVersion,
          capabilities: { tools: {} },
          serverInfo: { name: 'offline', version: discovery.identity.peerVersion },
        });
      case 'tools/list':
        return reply({ tools: discovery.tools });
      case 'tools/call':
        if (message.params?.name && invoke) {
          const result = await invoke(message.params.name, message.params.arguments);
          if (continuation) {
            pending = { jsonrpc: '2.0', id: message.id, result };
            return eventStream(200, 'retry: 10\nid: evt1\ndata: \n\n');
          }
          return callStatus === 200 ? reply(result) : response(callStatus, { error: 'fixture' });
        }
        throw new Error('Unexpected tool invocation');
      default:
        throw new Error('Unexpected request');
    }
  });
  return { resolve, start, methods, resumes: () => resumes };
}
