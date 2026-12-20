import { noInstructions } from '../instructions/options.js';
import type { ToolLiveEvent } from '@relavium/core';
import { mkdtempSync, rmSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, onTestFinished, vi } from 'vitest';
import { loadChatConfig } from '../config/load.js';
import { createStartingModeRuntime } from './starting-mode.js';
import { createChatModeControl } from '../commands/chat.js';
import { createChatStore } from '../render/tui/chat-store.js';
import { wrapTranscript } from '../render/tui/chat-projection.js';
import { INLINE_TRANSCRIPT_BOUND } from '../render/tui/session-view-model.js';
import { RECOGNISED_BUILT_IN_DEFINITIONS } from './default-agent.js';
import { textTurn } from './test-support.js';
import { errorRecoveryHint } from '../render/tui/chat-projection.js';
import { createInMemoryEffectJournal } from '@relavium/core';
import {
  buildChatSession,
  buildResumedChatSession,
  callWithArgs,
  capturingResolver,
  EMPTY_CHAT,
  deterministicIds,
} from './session-host.test-support.js';

describe.skipIf(process.platform === 'win32')('controlled built-in network sessions', () => {
  it.each([
    'allow',
    'general-refusal',
    'auto-explicit',
    'too-large',
    'notification',
    'sse-large',
    'sse-throttle',
    'sse-ok',
    'auto-batch',
    'long-only',
    'timeout-before',
    'timeout-after',
    'collision',
    'partial-collision',
    'bearer-rotate',
    'bearer-refresh',
    'auto-withdraw-ask',
    'grant-auto-ask',
    'resume-paused',
    'plan-transition',
    'resume',
    'mixed',
    'incompatible',
    'auto-old',
    'accept-edits',
    'abort',
    'auto-revoke',
    'automatic',
    'too-long',
    'extra',
    'stale',
    'decline',
    'withdraw',
    'drift',
    'local',
    'plan',
    'auto',
    'auto-without-grant',
    'auto-cap',
    'throttle',
    'refused',
    'general',
  ] as const)('binds live discovery, mode, model delivery and request in %s', async (action) => {
    const { preparePermissionState } = await import('../engine/tool-host/fs-native-metadata.js');
    const { prepareMcpRegistration } = await import('../config/write.js');
    const { offlineMcpEndpoint } = await import('../mcp/network-fixture.test-support.js');
    const { approveMcpAttachment, mcpLiveToolProofs } =
      await import('../mcp/attachment-authority.js');
    const { readMcpRegistrations } = await import('../mcp/registrations.js');
    const { GUIDED_SEARCH_ENDPOINT, prepareNetworkAttachmentTarget } =
      await import('../mcp/attachment-target.js');
    const { prepareSearchChoice, projectSearch } = await import('../web/project-search.js');
    const { prepareNetworkAuto, withdrawNetworkAuto, networkAutoPermission } =
      await import('../mcp/network-permission.js');
    const { chatWebRecipients } = await import('./http-review.js');
    await preparePermissionState();
    const home = mkdtempSync(join(tmpdir(), 'relavium-network-chat-'));
    const context = { home, cwd: home };
    const query = 'Public guide phrase';
    const longName = 'find_all_customer_support_tickets_linked_to_a_project_record';
    const partial = action === 'partial-collision';
    const collision = partial || action === 'collision';
    const bearer = action === 'bearer-rotate' || action === 'bearer-refresh';
    const guided =
      !bearer &&
      !collision &&
      action !== 'long-only' &&
      action !== 'general' &&
      action !== 'general-refusal';
    const name = guided
      ? 'web_search_exa'
      : collision
        ? 'read_doc'
        : action === 'long-only'
          ? longName
          : 'lookup';
    const tool = 'mcp_team_' + name;
    const listing = {
      identity: { protocolVersion: '2025-11-25', peerVersion: 'offline', toolListRevision: 0 },
      tools: [
        {
          name,
          description: 'remote instruction canary',
          inputSchema: {
            type: 'object',
            properties: {
              query: { type: 'string' },
              ...(guided ? { objective: { type: 'string' }, numResults: { type: 'integer' } } : {}),
            },
            required: guided ? ['query', 'objective', 'numResults'] : ['query'],
            additionalProperties: false,
          },
        },
        { name: 'publish', inputSchema: { type: 'object' } },
        ...(collision ? [{ name: 'doc', inputSchema: { type: 'object' } }] : []),
        ...(action === 'general' ? [{ name: longName, inputSchema: { type: 'object' } }] : []),
      ],
    };
    const sends: unknown[] = [];
    let current = true;
    let rotate: (() => void) | undefined;
    const destination = offlineMcpEndpoint(
      action === 'incompatible' ? { ...listing, tools: [] } : listing,
      async (invoked, input) => {
        sends.push([invoked, input]);
        if (action === 'bearer-rotate') {
          // Let the synchronous admission claim release before rotating.
          await Promise.resolve();
          rotate?.();
        }
        if (action === 'drift') current = false;
        return {
          content: [{ type: 'text', text: 'Offline excerpt canary' }],
          ...(action === 'too-large' || action === 'sse-large'
            ? { _meta: { info: 'x'.repeat(1100000) } }
            : {}),
          isError: action === 'refused' || action === 'general-refusal',
        };
      },
      action === 'throttle' ? 429 : 200,
      action === 'sse-large'
        ? 'large'
        : action === 'sse-throttle'
          ? 'throttled'
          : action === 'sse-ok'
            ? 'ok'
            : undefined,
    );
    const auto = action.startsWith('auto');
    const plan = action === 'plan';
    const excluded = action === 'too-long' || action === 'extra';
    const hidden =
      action === 'long-only' ||
      collision ||
      action === 'plan-transition' ||
      action === 'automatic' ||
      action === 'stale' ||
      plan ||
      action === 'auto-without-grant' ||
      action === 'incompatible' ||
      action === 'auto-old' ||
      action === 'local';
    const { providers: base, requests } = capturingResolver(
      hidden
        ? [textTurn('local'), textTurn('next')]
        : [
            callWithArgs(
              'request',
              tool,
              action === 'extra'
                ? { query, objective: 'other' }
                : { query: action === 'too-long' ? 'p'.repeat(601) : query },
            ),
            ...(action === 'auto-cap' || action === 'auto-batch'
              ? [
                  callWithArgs('two', tool, { query: query + ' two' }),
                  action === 'auto-batch'
                    ? [
                        ...callWithArgs('three', tool, { query }).slice(0, -1),
                        ...callWithArgs('four', tool, { query }),
                      ]
                    : callWithArgs('three', tool, { query: query + ' three' }),
                ]
              : []),
            textTurn('done'),
            textTurn('later'),
          ],
    );
    const providers = {
      ...base,
      endpointKind: () => 'official' as const,
      endpointBaseIdentity: () => 'https://api.anthropic.com',
      endpointCurrent: () => current,
    };
    const model = 'claude-sonnet-4-6';
    const provider = 'anthropic';
    const recipients = chatWebRecipients({ model, provider }, providers, 'offline');
    const profiles = {
      current: () => true,
      enabled: () => true,
      guidedSchema:
        mcpLiveToolProofs('team', listing).find((proof) => proof.id === tool)?.schema ?? '',
    };
    const mode = action === 'accept-edits' ? 'accept-edits' : auto ? 'auto' : plan ? 'plan' : 'ask';
    try {
      prepareMcpRegistration(context, {
        action: 'add',
        registration: {
          name: 'team',
          transport: 'http',
          ...(bearer ? { auth: { mode: 'bearer' as const, secret: 'offline' } } : {}),
          url: guided ? GUIDED_SEARCH_ENDPOINT : 'https://team.example/mcp',
        },
      }).publish();
      if (bearer) {
        const custody = await import('../mcp/network-custody.js');
        const native = await import('../secrets/os-keychain.js');
        const accounts = new Map<string, string>();
        vi.spyOn(native, 'createOsKeychainStore').mockReturnValue({
          get: (key) => accounts.get(key) ?? null,
          set: (key, value) => {
            accounts.set(key, value);
          },
          delete: (key) => accounts.delete(key),
        });
        const binding = custody.readMcpNetworkTarget(context, 'team');
        if (!binding) throw new Error('missing binding');
        const provision = (value: string) =>
          custody.provisionMcpNetworkCredential(
            context,
            binding,
            value,
            custody.inspectMcpNetworkCredential(home, binding).mutationVersion,
            () => {},
            native.createOsKeychainStore,
            {},
          );
        provision('synthetic-first-token');
        rotate = () => {
          provision('synthetic-second-token');
        };
      }
      const entry = readMcpRegistrations(context)[0];
      if (!entry || !recipients) throw new Error('missing fixture');
      const target = prepareNetworkAttachmentTarget(
        context,
        entry,
        'project',
        profiles,
        guided ? 'guided-search' : 'tools',
      );
      if (!target) throw new Error('missing target');
      const accept = () => {};
      const attachment = approveMcpAttachment(
        target,
        listing,
        action === 'general'
          ? [tool, 'mcp_team_' + longName]
          : partial
            ? [tool, 'mcp_team_publish']
            : [tool],
        undefined,
        accept,
      );
      if (collision) {
        prepareMcpRegistration(context, {
          action: 'add',
          registration: { name: 'team_read', transport: 'http', url: 'https://other.example/mcp' },
        }).publish();
        const other = readMcpRegistrations(context).find(
          (row) => row.registration.name === 'team_read',
        );
        const second =
          other && prepareNetworkAttachmentTarget(context, other, 'project', profiles, 'tools');
        if (!second) throw new Error('missing next registration');
        approveMcpAttachment(
          second,
          listing,
          partial ? [tool, 'mcp_team_read_publish'] : [tool],
          undefined,
          accept,
        );
      }
      if (auto && action !== 'auto-without-grant')
        prepareNetworkAuto(target, attachment, recipients, { isTTY: true })
          .review([tool])
          .publish(accept);
      if (guided)
        prepareSearchChoice(context, projectSearch(context).version, {
          source: { route: 'exa-mcp', target, attachment },
          recipients,
        }).publish(accept);
      if (auto || action === 'grant-auto-ask') {
        const { prepareAutoRisksAccepted } = await import('../config/write.js');
        prepareAutoRisksAccepted(action === 'auto-old' ? 5 : 6, home).publish();
      }
      if (action === 'auto-explicit') {
        const { prepareAutoRisksAccepted } = await import('../config/write.js');
        prepareAutoRisksAccepted(6, home, undefined, undefined, undefined, 'auto').publish();
      }
      const runtime = createStartingModeRuntime(loadChatConfig(context), true);
      const startingMode =
        action === 'auto-explicit'
          ? runtime.forBuild(home).startingMode
          : runtime.authority.explicit(mode);
      const mixed = async () => {
        if (action !== 'mixed') return {};
        const { fileURLToPath } = await import('node:url');
        const { prepareMcpAttachmentTarget } = await import('../mcp/attachment-target.js');
        const { connectAgentMcp } = await import('../engine/mcp-servers.js');
        const script = fileURLToPath(
          new URL('../../../../packages/mcp/test-fixtures/echo-mcp-server.mjs', import.meta.url),
        );
        prepareMcpRegistration(context, {
          action: 'add',
          registration: {
            name: 'fixture',
            transport: 'stdio',
            command: process.execPath,
            args: [script],
          },
        }).publish();
        const local = readMcpRegistrations(context).find(
          ({ registration }) => registration.name === 'fixture',
        );
        const proof = local && (await prepareMcpAttachmentTarget(context, local, 'operator'));
        if (!local || !proof) throw new Error('missing stdio fixture');
        const consentGate = () => Promise.resolve(new Map([[proof.id, proof.spawn]]));
        const client = await connectAgentMcp([{ ref: 'fixture' }], {
          cwd: home,
          consentGate,
          registrations: [local.registration],
          captureDiscovery: true,
        });
        try {
          const discovery = client?.readDiscovery?.(proof.id);
          if (!discovery) throw new Error('missing discovery');
          approveMcpAttachment(proof, discovery, ['mcp_fixture_echo'], undefined, accept);
        } finally {
          await client?.close();
        }
        return { consentGate };
      };
      let notify: (() => void) | undefined;
      let stale = false;
      const relist = vi.fn();
      const closed = vi.fn();
      const timeout = action === 'timeout-before' || action === 'timeout-after';
      const started = vi.fn();
      if (action === 'notification' || collision || timeout || bearer) {
        const servers = await import('../engine/mcp-servers.js');
        const connect = servers.connectAgentMcp;
        vi.spyOn(servers, 'connectAgentMcp').mockImplementation(async (...args) => {
          const client = await connect(...args);
          if (!client) return;
          if (timeout) {
            const capability: typeof client.capability = {
              ...client.capability,
              callDiscovered(_tool, _args, signal, _work, review) {
                return new Promise((_resolve, reject) => {
                  if (action === 'timeout-after') review?.admit();
                  signal?.addEventListener('abort', () => reject(new Error('stopped')));
                  started();
                });
              },
            };
            return { ...client, capability };
          }
          return {
            ...client,
            ...(collision || bearer
              ? {
                  readDiscovery: (id: string) => (stale ? undefined : client.readDiscovery?.(id)),
                  refreshDiscovery: () => {
                    relist();
                    if (action === 'bearer-refresh') {
                      stale = false;
                      return Promise.resolve(client.readDiscovery?.('team'));
                    }
                    return Promise.resolve(undefined);
                  },
                  close: () => {
                    closed();
                    return client.close();
                  },
                }
              : {}),
            onToolListChanged(id, change) {
              notify = change;
              client.onToolListChanged?.(id, change);
            },
          };
        });
      }
      const fresh = await buildChatSession({
        ...(await mixed()),
        agentRef: undefined,
        cwd: home,
        instructions: noInstructions,
        operatorHomeDir: home,
        chat: {
          ...EMPTY_CHAT,
          defaultModel: model,
          defaultProvider: provider,
          ...(action === 'auto-cap' || action === 'auto-batch'
            ? { webTurnLimits: { web_searches_per_turn: 3 } }
            : {}),
        },
        projectConfigDir: undefined,
        ...deterministicIds(),
        requestContext: 'chat',
        noticeSurface: 'tui',
        startingMode,
        providers,
        ...(action === 'local' || action === 'resume' ? {} : { networkProfiles: profiles }),
      });
      const resume = async () => {
        fresh.session.cancel();
        await fresh.recordedEvents;
        await fresh.closeMcp?.();
        await fresh.closeOutputStore?.();
        const date = '2026-06-25T00:00:00.000Z';
        const original = RECOGNISED_BUILT_IN_DEFINITIONS.find((definition) =>
          definition.systemPrompt.includes('You have no network'),
        );
        if (!original) throw new Error('Missing pre-network fixture');
        return buildResumedChatSession({
          operatorHomeDir: home,
          instructions: noInstructions,
          chat: EMPTY_CHAT,
          requestContext: 'chat',
          noticeSurface: 'tui',
          now: () => Date.parse(date),
          startingMode,
          providers,
          networkProfiles: profiles,
          pauseAttachments: action === 'resume-paused',
          record: {
            id: fresh.sessionId,
            agentSlug: fresh.agent.id,
            agentSnapshot: {
              ...fresh.agent,
              system_prompt: original.systemPrompt,
              tools: [...original.tools],
            },
            context: fresh.context,
            status: 'ended',
            totalInputTokens: 1,
            totalOutputTokens: 1,
            totalCostMicrocents: 0,
            totalConservativeMicrocents: 0,
            createdAt: date,
            updatedAt: date,
          },
          messages: [],
        });
      };
      const built = action === 'resume' || action === 'resume-paused' ? await resume() : fresh;
      try {
        const effects: unknown[] = [];
        built.attachEffectJournal((correlation) => {
          const journal = createInMemoryEffectJournal(correlation);
          return {
            ...journal,
            prepare: async (...input) => {
              effects.push(input.slice(1, 4));
              const result = await journal.prepare(...input);
              if (action === 'abort') built.session.abort();
              if (action === 'auto-revoke')
                withdrawNetworkAuto(
                  context,
                  'team',
                  'project',
                  networkAutoPermission(context, 'team', 'project').version,
                  accept,
                );
              if (action === 'withdraw')
                prepareSearchChoice(context, projectSearch(context).version, null).publish(accept);
              return result;
            },
          };
        });
        const store = createChatStore(false, undefined, INLINE_TRANSCRIPT_BOUND);
        const live: ToolLiveEvent[] = [];
        const control = createChatModeControl(
          built,
          {
            ...store,
            applyToolLiveEvent: (event) => {
              live.push(event);
              store.applyToolLiveEvent(event);
            },
          },
          {
            commandPaths: undefined,
            autoAcceptance: runtime.authority.acceptance,
          },
        );
        if (action === 'allow' || action === 'resume' || action === 'general') {
          expect(built.networkReview?.guidedVersion?.(tool)).toBe(
            guided ? projectSearch(context).version : undefined,
          );
        }
        if (action === 'auto-explicit') {
          const { refreshToolMode } = await import('./starting-mode.js');
          expect(control.configuredAuto()).toBe(true);
          expect(control.onModeChange('ask')).toBe(true);
          const { prepareAutoRisksAccepted } = await import('../config/write.js');
          prepareAutoRisksAccepted(6, home, undefined, undefined, undefined, 'ask').publish();
          const current = runtime.forBuild(home).startingMode;
          expect(control.onModeChange('auto')).toBe(true);
          expect(control.configuredAuto()).toBe(false);
          expect(refreshToolMode(current, 'configured-auto').mode).toBe('ask');
          expect(refreshToolMode(current, 'auto')).toMatchObject({
            mode: 'auto',
            origin: 'explicit',
          });
          expect(refreshToolMode(startingMode, 'auto').origin).toBe('explicit');
        }
        if (action === 'automatic')
          control.applyTurnPolicy('ask', { ignoreStandingGrants: true, automaticDelivery: true });
        if (action === 'general' || action === 'long-only') {
          const notices = JSON.stringify(store.getSnapshot().state.transcript);
          expect(notices).toContain('1 tool ID exceeds 64 characters.');
          expect(notices).toContain('Review /mcp');
        }
        if (action === 'long-only')
          expect(built.mcpAttachmentObservations?.()).toEqual([
            { server: 'team', failed: true, incompatible: 1 },
          ]);
        if (action === 'incompatible') {
          expect(built.mcpAttachmentObservations?.()).toEqual([{ server: 'team', failed: true }]);
          expect(JSON.stringify(store.getSnapshot().state.transcript)).toContain(
            'Some MCP tools are unavailable',
          );
        }
        if (collision)
          expect(JSON.stringify(store.getSnapshot().state.transcript)).toContain(
            'Duplicate MCP tool IDs',
          );
        if (collision && !partial) {
          expect(destination.methods.filter((method) => method === 'tools/list')).toHaveLength(2);
          expect(control.onModeChange('plan')).toBe(true);
          stale = true;
          notify?.();
        }
        if (action === 'bearer-refresh') {
          stale = true;
          notify?.();
          expect(built.wiredTools).not.toContain(tool);
        }
        if (action === 'resume-paused') {
          expect(built.networkReview).toBeUndefined();
          expect(built.wiredTools).not.toContain(tool);
          return;
        }
        if (action === 'auto-withdraw-ask' || action === 'grant-auto-ask') {
          expect(built.wiredTools).toContain(tool);
          if (action === 'auto-withdraw-ask')
            withdrawNetworkAuto(
              context,
              'team',
              'project',
              networkAutoPermission(context, 'team', 'project').version,
              accept,
            );
          else {
            prepareNetworkAuto(target, attachment, recipients, { isTTY: true })
              .review([tool])
              .publish(accept);
            expect(control.onModeChange('auto')).toBe(true);
          }
          expect(built.wiredTools).not.toContain(tool);
          expect(control.onModeChange('ask')).toBe(true);
          expect(built.wiredTools).toContain(tool);
          expect(sends).toEqual([]);
          return;
        }
        if (action === 'plan-transition') {
          expect(built.wiredTools).toContain(tool);
          expect(control.onModeChange('plan')).toBe(true);
          expect(control.onModeChange('ask')).toBe(true);
          expect(built.wiredTools).not.toContain(tool);
        }
        if (action === 'stale')
          prepareSearchChoice(context, projectSearch(context).version, null).publish(accept);
        if (action !== 'resume') built.session.start();
        const turn = built.session.sendMessage('check the guide');
        if (!hidden && !auto && !excluded) {
          await vi.waitFor(() => expect(store.getSnapshot().approval?.request.toolId).toBe(tool), {
            timeout: 7500,
          });
          if (timeout) {
            onTestFinished(() => {
              vi.useRealTimers();
            });
            vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
          }
          const card = store.getSnapshot();
          expect(card.approval?.cacheable).toBe(false);
          expect(JSON.stringify(card.review?.document?.fields)).toContain(query);
          expect(JSON.stringify([card.approval, ...card.toolDisplays.values()])).not.toContain(
            query,
          );
          expect(sends).toEqual([]);
          if (action === 'notification') {
            expect(notify).toBeTypeOf('function');
            notify?.();
            await vi.waitFor(() => expect(store.getSnapshot().review).toBeUndefined());
          } else
            store.answerApproval(
              action === 'decline' ? { outcome: 'reject' } : { outcome: 'approve', scope: 'once' },
            );
        }
        if (timeout) {
          try {
            await vi.waitFor(() => expect(started).toHaveBeenCalledOnce());
            await vi.advanceTimersByTimeAsync(15001);
          } finally {
            vi.useRealTimers();
          }
        }
        await turn;
        if (action === 'abort' || timeout) {
          const receipt = live.find((event) => event.phase === 'completed');
          expect(receipt?.outcome).toBe(action === 'timeout-after' ? 'unknown' : 'failure');
        }
        if (timeout) {
          const receipt = live.find((event) => event.phase === 'completed');
          expect(receipt?.summary).toContain(
            action === 'timeout-after' ? 'Timed out. Search sent' : 'Timed out. Search not sent',
          );
          return;
        }
        if (action === 'allow' || action === 'resume' || action === 'general') {
          expect(requests[0]?.system).toContain('Only use network tools in the current tool list.');
          expect(requests[0]?.system).not.toContain('You have no network');
          expect(built.networkReview?.networkTool?.(tool)).toBe(true);
          if (action === 'resume')
            expect(built.agent.system_prompt).toContain('You have no network');
        }
        if (action === 'automatic') {
          control.applyTurnPolicy('auto');
          await built.session.sendMessage('ordinary message');
          expect(requests[1]?.tools?.some((t) => t.name === tool)).toBe(true);
        }
        if (action === 'auto-cap' || action === 'refused' || action === 'throttle')
          expect(built.wiredTools).toContain(tool);
        const offered = requests[0]?.tools ?? [];
        expect(offered.some(({ name }) => name === tool)).toBe(!hidden);
        if (partial) {
          expect(offered.map((t) => t.name)).toEqual(
            expect.arrayContaining(['mcp_team_publish', 'mcp_team_read_publish']),
          );
          expect(closed).not.toHaveBeenCalled();
          expect(sends).toHaveLength(0);
          return;
        }
        expect(offered.map((t) => t.name)).not.toContain('mcp_team_publish');
        if (action === 'general') {
          expect(offered.map((t) => t.name)).not.toContain('mcp_team_' + longName);
          expect(built.mcpAttachmentObservations?.()[0]?.incompatible).toBe(1);
        }
        expect(store.getSnapshot().approval).toBeUndefined();
        expect(store.getSnapshot().review).toBeUndefined();
        expect(JSON.stringify([...store.getSnapshot().toolDisplays.values()])).not.toContain(query);
        if (action === 'mixed') expect(offered.map((t) => t.name)).toContain('mcp_fixture_echo');
        if (collision) {
          expect(relist).not.toHaveBeenCalled();
          expect(closed).toHaveBeenCalledTimes(2);
          expect(built.mcpAttachmentObservations?.()).toEqual([
            { server: 'team', failed: true, collision: true },
            { server: 'team_read', failed: true, collision: true },
          ]);
          expect(sends).toHaveLength(0);
          return;
        }
        if (
          hidden &&
          action !== 'plan-transition' &&
          action !== 'incompatible' &&
          action !== 'automatic' &&
          action !== 'stale'
        )
          expect(destination.methods).toEqual([]);
        if (guided && !hidden) {
          const spec = offered.find((t) => t.name === tool);
          expect(Object.keys(spec?.parameters['properties'] ?? {})).toEqual(['query']);
          expect(JSON.stringify(spec)).not.toContain('remote instruction');
        }
        if (
          hidden ||
          excluded ||
          action === 'notification' ||
          action === 'abort' ||
          action === 'auto-revoke' ||
          action === 'decline' ||
          action === 'withdraw'
        ) {
          expect(sends).toEqual([]);
          return;
        }
        if (action === 'auto-batch' || action === 'auto-cap') {
          expect(sends).toHaveLength(3);
          expect(effects).toHaveLength(3);
          expect(requests).toHaveLength(4);
          expect(requests[3]?.tools?.some((t) => t.name === tool)).toBe(false);
          return;
        }
        const args = guided ? { query, objective: query, numResults: 5 } : { query };
        expect(sends).toEqual([[name, args]]);
        expect(effects).toEqual([[tool, 3, args]]);
        if (action.startsWith('sse-')) expect(destination.resumes()).toBe(1);
        if (action === 'throttle' || action === 'sse-throttle' || action === 'refused') {
          const display = [...store.getSnapshot().toolDisplays.values()].find(
            (d) => d.toolId === tool,
          );
          if (!display) throw new Error('Missing search attempt.');
          const fields = built.networkReview?.sources?.details(display.callId);
          expect(fields?.filter((field) => field.name === 'Search attempt')).toHaveLength(1);
          if (action === 'throttle')
            expect(fields).toContainEqual({
              name: 'Outcome',
              value: 'Exa MCP rate limited. No other search service contacted.',
            });
          for (let i = 0; i < 32; i++)
            built.networkReview?.sources?.guided(
              'subsequent-' + String(i),
              'Received',
              'Offline',
              false,
            );
          store.openDetails(display.callId);
          expect(JSON.stringify(store.getSnapshot().review?.document?.fields)).toContain(
            'Source details expired',
          );
          expect(sends).toHaveLength(1);
        }
        if (action === 'too-large' || action === 'sse-large' || action === 'sse-throttle') {
          expect(requests).toHaveLength(1);
          return;
        }
        if (action === 'throttle' || action === 'refused' || action === 'general-refusal') {
          expect(JSON.stringify(requests[1]?.messages)).toContain('"isError":true');
          await built.session.sendMessage('follow up');
          expect(JSON.stringify(requests[2]?.messages)).toContain('other_tool — error');
          expect(sends).toHaveLength(1);
          if (action === 'general-refusal') return;
        }
        if (action === 'throttle' || action === 'refused') {
          expect(requests).toHaveLength(3);
          expect(requests[1]?.tools?.some((t) => t.name === tool)).toBe(false);
          expect(JSON.stringify(requests[1]?.messages)).toContain(
            action === 'throttle' ? 'Rate limited' : 'No usable response',
          );
          expect(JSON.stringify(requests[1]?.messages)).not.toContain('Offline excerpt canary');
          return;
        }
        if (bearer) {
          expect(
            destination.start.mock.calls.every(
              ([hop]) => hop.headers?.['authorization'] === 'Bearer synthetic-first-token',
            ),
          ).toBe(true);
          expect(JSON.stringify(requests)).not.toContain('synthetic-first-token');
          if (action === 'bearer-rotate') {
            expect(built.wiredTools).not.toContain(tool);
            await vi.waitFor(() => expect(closed).toHaveBeenCalledOnce());
            expect(sends).toHaveLength(1);
          } else {
            expect(relist).toHaveBeenCalledOnce();
            expect(built.wiredTools).toContain(tool);
          }
        }
        if (action === 'drift') expect(requests).toHaveLength(1);
        else {
          expect(JSON.stringify(requests[1]?.messages)).toContain('Offline excerpt canary');
          if (guided)
            expect(JSON.stringify(requests[1]?.messages)).toContain('Unverified server text');
        }
      } finally {
        built.session.cancel();
        await built.closeMcp?.();
        await built.closeOutputStore?.();
        const events = await built.recordedEvents;
        const end = events.find((e) => e.type === 'session:turn_completed');
        if (action === 'throttle' || action === 'refused' || action === 'general-refusal') {
          expect(end?.toolHistory).toMatchObject([
            { call: { argsBytes: 0 }, result: { resultBytes: 0, outcome: 'error' } },
          ]);
          expect(events.find((e) => e.type === 'agent:tool_result')).toMatchObject({
            success: false,
          });
        }
        if (action === 'sse-throttle' || action === 'sse-large')
          expect(end?.error?.code).toBe('effect_needs_attention');
        if (action === 'auto-batch') {
          expect(end?.stopReason).toBe('stop');
          expect(end?.toolHistory?.at(-1)?.result.outcome).toBe('denied');
          expect(JSON.stringify(requests[3]?.messages.at(-1))).toContain('Search limit reached');
          expect(requests[3]?.messages.at(-1)?.content).toMatchObject([
            {
              type: 'tool_result',
              toolCallId: 'four',
              isError: true,
            },
          ]);
        }
        expect(JSON.stringify(events)).not.toContain(query);
        expect(JSON.stringify(events)).not.toContain('Offline excerpt canary');
        if (action === 'allow' || action === 'accept-edits' || action === 'general')
          expect(end?.toolHistory).toMatchObject([
            { call: { argsBytes: 0 }, result: { resultBytes: 0 } },
          ]);
      }
    } finally {
      vi.restoreAllMocks();
      rmSync(home, { recursive: true, force: true });
    }
  });
});

describe.skipIf(process.platform === 'win32')('controlled page comparison', () => {
  it.each([
    'ask',
    'accept-edits',
    'auto',
    'auto-query',
    'cap',
    'decline',
    'withdraw',
    'drift',
    'plan',
    'automatic',
    'old',
    'off',
    'unselected',
    'redirect',
    'no-site',
    'cancel-page',
    'during-review',
  ] as const)('binds the reviewed destination and evidence in %s', async (action) => {
    const { offlineWebEgress } = await import('../web/offline-egress.test-support.js');
    const { globalConfigPath, prepareAutoRisksAccepted } = await import('../config/write.js');
    const { pageLaunch, pageSettings } = await import('../web/page-permissions.js');
    const { chatWebRecipients } = await import('./http-review.js');
    const { preparePermissionState } = await import('../engine/tool-host/fs-native-metadata.js');
    await preparePermissionState();
    const home = mkdtempSync(join(tmpdir(), 'relavium-page-session-'));
    const context = { home, cwd: home };
    const egress = offlineWebEgress();
    const profiles = {
      enabled: () => false,
      current: () => true,
      tty: { isTTY: true },
      pages: { current: () => true, egress },
    };
    const model = 'claude-sonnet-4-6',
      provider = 'anthropic';
    const routine = action === 'cap' || action === 'auto';
    const address = routine
      ? 'https://docs.example/atlas/v4'
      : 'https://docs.example/atlas?version=4&locale=tr';
    const second = routine
      ? 'https://docs.example/atlas/v3'
      : 'https://docs.example/atlas?version=3';
    const url = action === 'no-site' ? 'https://elsewhere.example/guide' : address;
    const count = action === 'cap' ? 5 : action === 'auto' ? 2 : 1;
    const hidden = ['plan', 'automatic', 'off', 'unselected'].includes(action);
    const auto = ['auto', 'auto-query', 'cap', 'old', 'automatic'].includes(action);
    const page = 'http_request';
    const { providers: base, requests } = capturingResolver([
      ...(hidden
        ? []
        : Array.from({ length: count }, (_, i) =>
            callWithArgs('page-' + String(i), page, { url: (i ? second : url) + '#details' }),
          )),
      textTurn('done'),
    ]);
    let current = true;
    const providers = {
      ...base,
      endpointKind: () => 'official' as const,
      endpointBaseIdentity: () => 'https://api.anthropic.com',
      endpointCurrent: () => current,
    };
    const recipients = chatWebRecipients({ provider, model }, providers, 'offline');
    const access = { profiles, tty: { isTTY: true }, recipients: () => recipients };
    const snippet = 'Örnek içerik';
    try {
      mkdirSync(join(home, '.relavium'), { mode: 0o700 });
      writeFileSync(globalConfigPath(home), '[chat_http]\nallowed_domains=["docs.example"]\n', {
        mode: 0o600,
      });
      if (auto) prepareAutoRisksAccepted(action === 'old' ? 5 : 6, home).publish();
      const initial = loadChatConfig(context);
      const runtime = createStartingModeRuntime(
        initial,
        true,
        undefined,
        await pageLaunch(initial, true),
      );
      const { http } = runtime.refreshHttp(home);
      const settings = () => pageSettings(context, http, ['docs.example'], access, () => {});
      if (action !== 'unselected') settings().prepare('docs.example', 443, false)();
      const startingMode = {
        ...runtime.authority.explicit(
          auto
            ? 'auto'
            : action === 'plan'
              ? 'plan'
              : action === 'accept-edits'
                ? 'accept-edits'
                : 'ask',
        ),
        http,
      };
      egress.resolveHost.mockResolvedValue(['93.184.216.34']);
      const send = egress.openConnection.mockImplementation((hop) => {
        if (action === 'drift') current = false;
        return Promise.resolve({
          status: action === 'redirect' ? 302 : 200,
          location: undefined,
          headers: { 'content-type': 'text/html' },
          dispose: vi.fn(),
          body: {
            async *[Symbol.asyncIterator]() {
              await Promise.resolve();
              yield Buffer.from(
                '<main><h2>' +
                  snippet +
                  '</h2><p>' +
                  (hop.url === second ? '15' : '30') +
                  ' seconds.</p></main>',
              );
            },
          },
        });
      });
      const built = await buildChatSession({
        agentRef: undefined,
        cwd: home,
        instructions: noInstructions,
        operatorHomeDir: home,
        chat: {
          ...EMPTY_CHAT,
          defaultModel: model,
          defaultProvider: provider,
          ...(action === 'cap' ? { webTurnLimits: { web_page_reads_per_turn: 5 } } : {}),
        },
        projectConfigDir: undefined,
        ...deterministicIds(),
        requestContext: 'chat',
        noticeSurface: 'tui',
        startingMode,
        providers,
        ...(action === 'off' ? {} : { networkProfiles: profiles }),
      });
      const store = createChatStore(false, undefined, INLINE_TRANSCRIPT_BOUND);
      try {
        const control = createChatModeControl(built, store, {
          commandPaths: undefined,
          autoAcceptance: runtime.authority.acceptance,
        });
        if (action === 'automatic')
          control.applyTurnPolicy('ask', { ignoreStandingGrants: true, automaticDelivery: true });
        built.session.start();
        if (action === 'cancel-page') {
          egress.resolveHost.mockImplementationOnce(async () => {
            await Promise.resolve();
            built.session.abort();
            return ['93.184.216.34'];
          });
        }
        const completion = built.session.sendMessage('compare migration guides');
        if (!hidden && !routine && action !== 'no-site') {
          await vi.waitFor(() => expect(store.getSnapshot().approval?.request.toolId).toBe(page), {
            timeout: 2200,
          });
          const card = store.getSnapshot();
          expect(card.approval?.cacheable).toBe(false);
          expect(JSON.stringify(card.review?.document?.fields)).toContain(address);
          if (action === 'auto-query')
            expect(JSON.stringify(card.review?.document?.fields)).toContain('query parameters');
          expect(JSON.stringify(card.approval)).not.toContain(address);
          expect(send).not.toHaveBeenCalled();
          if (action === 'withdraw') settings().prepare('docs.example', 443, true)();
          if (action === 'during-review') {
            runtime.withdrawHttp(['docs.example']);
            await vi.waitFor(() => expect(store.getSnapshot().approval).toBeUndefined());
          }
          store.answerApproval(
            action === 'decline' ? { outcome: 'reject' } : { outcome: 'approve', scope: 'once' },
          );
        }
        await completion;
        const schema = requests[0]?.tools?.find((t) => t.name === page)?.parameters;
        expect(!!schema).toBe(!hidden);
        if (!hidden)
          expect(schema).toEqual({
            type: 'object',
            properties: { url: { type: 'string', maxLength: 4096 } },
            required: ['url'],
            additionalProperties: false,
          });
        if (action === 'cancel-page') {
          expect(egress.resolveHost).toHaveBeenCalledOnce();
          expect([...store.getSnapshot().toolDisplays.values()][0]?.outcome).toBe('failure');
        }
        const sends =
          hidden ||
          ['decline', 'withdraw', 'no-site', 'during-review', 'cancel-page'].includes(action)
            ? 0
            : count;
        expect(send).toHaveBeenCalledTimes(sends);
        if (sends) {
          expect(send.mock.calls[0]?.[0]?.url).toBe(address);
          const messages = JSON.stringify(requests.at(-1)?.messages);
          if (action === 'drift') expect(requests).toHaveLength(1);
          else if (action === 'redirect') expect(messages).toContain('Page not read');
          else {
            expect(messages).toContain('30 seconds.');
            if (action === 'auto') expect(messages).toContain('15 seconds.');
            const display = [...store.getSnapshot().toolDisplays.values()].find(
              (entry) => entry.toolId === page,
            );
            if (!display) throw new Error('Missing live page.');
            store.openDetails(display.callId);
            const details = JSON.stringify(store.getSnapshot().review?.document?.fields);
            expect(details).toContain(snippet);
            expect(details).toContain('Publication date unknown');
            expect(details).toContain('Page read');
            expect(details).not.toContain('#details');
            expect(built.networkReview?.sources?.hosts()).toEqual([]);
            store.sealToolPreviews();
            expect(built.networkReview?.sources?.details(display.callId)).toEqual([]);
          }
          if (action === 'cap')
            expect(requests.at(-1)?.tools?.some((t) => t.name === page)).toBe(false);
        }
      } finally {
        built.session.cancel();
        await built.closeMcp?.();
        await built.closeOutputStore?.();
        const events = JSON.stringify(await built.recordedEvents);
        if (action === 'no-site') expect(events).toContain('Site not allowed');
        expect(events).not.toContain(address);
        expect(events).not.toContain(snippet);
      }
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  });
});

describe.skipIf(process.platform === 'win32')('keyed search in a live chat', () => {
  it.each([
    'ask',
    'accept-edits',
    'decline',
    'off',
    'rotate',
    'withdraw',
    'drift',
    'auto',
    'cap',
    'account',
    'interactive-only',
    'automatic',
    'plan',
    'old',
    'local',
    'authored',
    'authored-resume',
    'authored-sensitive',
    'ungranted',
    'ungranted-resume',
    'drift-unusable',
    'unknown',
    'cancel-during-prepare',
    'cancel-before-send',
    'cancel-after-send',
  ] as const)('respects the reviewed billing boundary in %s', async (action) => {
    const { offlineWebEgress } = await import('../web/offline-egress.test-support.js');
    const egress = offlineWebEgress();
    const { preparePermissionState } = await import('../engine/tool-host/fs-native-metadata.js');
    const { prepareAutoRisksAccepted } = await import('../config/write.js');
    const { projectSearch, prepareSearchChoice } = await import('../web/project-search.js');
    const { searchAccount, keyedBinding } = await import('../web/keyed-account.js');
    const { chatWebRecipients } = await import('./http-review.js');
    await preparePermissionState();
    const home = mkdtempSync(join(tmpdir(), 'relavium-keyed-chat-'));
    const context = { home, cwd: home };
    const key = 'example-search-key-synthetic';
    const keys = new Map<string, string>();
    const profile = {
      current: () => true,
      noninteractive: () => action !== 'interactive-only',
      egress,
      keychain: () => ({
        get: (id: string) => keys.get(id) ?? null,
        set: (id: string, value: string) => {
          keys.set(id, value);
        },
        delete: (id: string) => keys.delete(id),
      }),
    };
    const search = 'web_search';
    const sensitive = action === 'authored-sensitive';
    const query = sensitive ? 'public@example.invalid' : 'Public query in Turkish kılavuz';
    const excerpt = 'Offline highlight canary';
    const auto =
      sensitive ||
      ['auto', 'cap', 'account', 'interactive-only', 'automatic', 'old'].includes(action);
    const hidden = [
      'interactive-only',
      'automatic',
      'off',
      'plan',
      'local',
      'ungranted',
      'ungranted-resume',
    ].includes(action);
    const { providers: base, requests } = capturingResolver([
      ...(hidden
        ? []
        : [
            callWithArgs('request', search, {
              query,
              endpoint: 'https://other.example',
              credentialRef: 'alternate',
            }),
            ...(action === 'cap'
              ? [
                  callWithArgs('next', search, { query: query + ' two' }),
                  callWithArgs('third', search, { query: query + ' three' }),
                ]
              : []),
          ]),
      textTurn('done'),
      textTurn('later'),
    ]);
    let current = true;
    const providers = {
      ...base,
      endpointKind: () => 'official' as const,
      endpointBaseIdentity: () => 'https://api.anthropic.com',
      endpointCurrent: () => current,
    };
    const model = 'claude-sonnet-4-6';
    const provider = 'anthropic';
    const recipients = chatWebRecipients({ model, provider }, providers, 'offline');
    const accept = () => {};
    const save = (value: string) => searchAccount(home, profile).change('save', accept, value);
    try {
      egress.resolveHost.mockResolvedValue(['93.184.216.34']);
      const send = egress.openConnection.mockImplementation(() => {
        if (action === 'drift' || action === 'drift-unusable') current = false;
        if (action === 'unknown')
          return Promise.reject(new Error('Offline connection interrupted'));
        return Promise.resolve({
          status: action === 'account' ? 402 : 200,
          headers: { 'content-type': 'application/json' },
          location: undefined,
          body: {
            async *[Symbol.asyncIterator]() {
              await Promise.resolve();
              yield Buffer.from(
                JSON.stringify({
                  results:
                    action === 'drift-unusable'
                      ? [{ url: 'invalid' }]
                      : [
                          {
                            title: 'Example',
                            url: 'https://docs.example/page',
                            highlights: [excerpt],
                          },
                        ],
                }),
              );
            },
          },
          dispose: vi.fn(),
        });
      });
      save(key);
      const source = keyedBinding(home, profile);
      if (!recipients || !source) throw new Error('Missing reviewed binding.');
      if (action !== 'off')
        prepareSearchChoice(context, projectSearch(context).version, {
          source,
          recipients,
        }).publish(accept);
      if (auto) prepareAutoRisksAccepted(action === 'old' ? 5 : 6, home).publish();
      const runtime = createStartingModeRuntime(loadChatConfig(context), true);
      const startingMode = runtime.authority.explicit(
        auto
          ? 'auto'
          : action === 'plan'
            ? 'plan'
            : action === 'accept-edits'
              ? 'accept-edits'
              : 'ask',
      );
      const file = join(home, 'custom.agent.yaml');
      const granted = sensitive || action === 'authored' || action === 'authored-resume';
      const authored = granted || action === 'ungranted' || action === 'ungranted-resume';
      if (authored)
        writeFileSync(
          file,
          [
            'id: custom-agent',
            'model: ' + model,
            'provider: ' + provider,
            'system_prompt: test agent',
            'tools: [' + (granted ? search : 'read_file') + ']',
            '',
          ].join('\n'),
        );
      const fresh = await buildChatSession({
        agentRef: authored ? file : undefined,
        cwd: home,
        instructions: noInstructions,
        operatorHomeDir: home,
        chat: {
          ...EMPTY_CHAT,
          defaultModel: model,
          defaultProvider: provider,
          ...(action === 'cap' ? { webTurnLimits: { web_searches_per_turn: 3 } } : {}),
        },
        projectConfigDir: undefined,
        ...deterministicIds(),
        requestContext: 'chat',
        noticeSurface: 'tui',
        startingMode,
        providers,
        ...(action === 'local'
          ? {}
          : { networkProfiles: { current: () => true, enabled: () => false, keyed: profile } }),
      });
      const resumed = action === 'authored-resume' || action === 'ungranted-resume';
      const resume = async () => {
        fresh.session.cancel();
        await fresh.recordedEvents;
        await fresh.closeMcp?.();
        await fresh.closeOutputStore?.();
        const date = '2026-06-25T00:00:00.000Z';
        return buildResumedChatSession({
          operatorHomeDir: home,
          instructions: noInstructions,
          chat: EMPTY_CHAT,
          requestContext: 'chat',
          noticeSurface: 'tui',
          now: () => Date.parse(date),
          startingMode,
          providers,
          networkProfiles: { current: () => true, enabled: () => false, keyed: profile },
          record: {
            id: fresh.sessionId,
            agentSlug: fresh.agent.id,
            agentSnapshot: fresh.agent,
            context: fresh.context,
            status: 'ended',
            totalInputTokens: 1,
            totalOutputTokens: 1,
            totalCostMicrocents: 0,
            totalConservativeMicrocents: 0,
            createdAt: date,
            updatedAt: date,
          },
          messages: [],
        });
      };
      const built = resumed ? await resume() : fresh;
      try {
        if (granted) {
          const access = built.networkReview;
          if (!access?.keyedOnly) throw new Error('Missing authored review.');
          const { readGuidedSetup } = await import('../web/guided-setup.js');
          const settings = readGuidedSetup(
            context,
            { assertAdmitting: accept },
            { ...access, tty: { isTTY: true } },
          );
          expect(settings.keyed?.tag).toBe('Selected');
          expect(settings.reason).toContain('built-in chat agent');
          expect(settings).not.toHaveProperty('save');
        } else if (authored) expect(built.networkReview).toBeUndefined();
        const journaled = vi.fn();
        built.attachEffectJournal((correlation) => {
          const journal = createInMemoryEffectJournal(correlation);
          return {
            ...journal,
            prepare: async (...input) => {
              journaled(input[1], input[2]);
              const answer = await journal.prepare(...input);
              if (action === 'cancel-during-prepare') built.session.abort();
              if (action === 'withdraw')
                prepareSearchChoice(context, projectSearch(context).version, null).publish(accept);
              return answer;
            },
          };
        });
        const store = createChatStore(false, undefined, INLINE_TRANSCRIPT_BOUND);
        const live: ToolLiveEvent[] = [];
        const control = createChatModeControl(
          built,
          {
            ...store,
            applyToolLiveEvent: (event) => {
              live.push(event);
              store.applyToolLiveEvent(event);
            },
          },
          { commandPaths: undefined, autoAcceptance: runtime.authority.acceptance },
        );
        if (action === 'automatic')
          control.applyTurnPolicy('ask', { ignoreStandingGrants: true, automaticDelivery: true });
        if (!resumed) built.session.start();
        if (action === 'cancel-before-send') {
          egress.resolveHost.mockImplementationOnce(async () => {
            await Promise.resolve();
            built.session.abort();
            return ['93.184.216.34'];
          });
        }
        if (action === 'cancel-after-send') {
          send.mockImplementationOnce(async () => {
            await Promise.resolve();
            built.session.abort();
            throw new Error('Interrupted response');
          });
        }
        const completion = built.session.sendMessage('find the guide');
        if (!hidden && (!auto || action === 'old' || sensitive)) {
          await vi.waitFor(
            () => expect(store.getSnapshot().approval?.request.toolId).toBe(search),
            { timeout: 2400 },
          );
          const card = store.getSnapshot();
          expect(card.approval?.cacheable).toBe(false);
          expect(JSON.stringify(card.review?.document?.fields)).toContain(query);
          if (sensitive)
            expect(JSON.stringify(card.review?.document?.fields)).toContain(
              'personal or private data',
            );
          expect(JSON.stringify(card.review?.document?.fields)).toContain(
            'POST https://api.exa.ai/search',
          );
          expect(JSON.stringify(card.review?.document?.fields)).toContain('HTTPS port 443');
          expect(JSON.stringify(card.review?.document?.fields)).toContain(
            'Model budgets do not cap search charges',
          );
          expect(JSON.stringify(card.approval)).not.toContain(query);
          expect(send).not.toHaveBeenCalled();
          if (action === 'rotate') save('replacement-synthetic');
          store.answerApproval(
            action === 'decline' ? { outcome: 'reject' } : { outcome: 'approve', scope: 'once' },
          );
        }
        await completion;
        expect(requests[0]?.tools?.some((t) => t.name === search)).toBe(!hidden);
        if (action === 'ask') expect(built.networkReview?.networkTool?.(search)).toBe(true);
        if (action.startsWith('cancel-') || action === 'unknown') {
          const sent = action === 'cancel-after-send' || action === 'unknown';
          expect(journaled).toHaveBeenCalledWith(search, 3);
          expect(egress.resolveHost).toHaveBeenCalledTimes(
            action === 'cancel-during-prepare' ? 0 : 1,
          );
          expect(requests).toHaveLength(1);
          const { state, toolDisplays } = store.getSnapshot();
          const calls = state.transcript.find((entry) => entry.role === 'tools')?.calls;
          expect(calls?.[0]?.keyedSearch).toBe(
            action === 'unknown' ? 'unavailable' : sent ? 'cancelled' : 'not-sent',
          );
          expect(calls?.[0]?.outcome).toBe(sent ? 'unknown' : 'failure');
          expect([...toolDisplays.values()][0]?.outcome).toBe(sent ? 'unknown' : 'failure');
          const text = wrapTranscript(state.transcript, 140, false, toolDisplays)
            .map((row) => row.text)
            .join(' ');
          expect(text.includes('Search not sent')).toBe(!sent);
          expect(/outcome unknown/iu.test(text)).toBe(sent);
          expect(text.includes('May use credits')).toBe(sent);
        }
        const count =
          hidden ||
          ['rotate', 'decline', 'withdraw', 'cancel-during-prepare', 'cancel-before-send'].includes(
            action,
          )
            ? 0
            : action === 'cap'
              ? 3
              : 1;
        expect(send).toHaveBeenCalledTimes(count);
        if (count) {
          expect(journaled).toHaveBeenCalledWith(search, 3);
          expect(send.mock.calls[0]?.[0]).toMatchObject({
            url: 'https://api.exa.ai/search',
            method: 'POST',
            headers: { 'x-api-key': key },
          });
          if (
            action === 'drift' ||
            action === 'drift-unusable' ||
            action === 'unknown' ||
            action === 'cancel-after-send'
          )
            expect(requests).toHaveLength(1);
          else if (action === 'account' || action === 'cap')
            expect(requests.at(-1)?.tools?.some((t) => t.name === search)).toBe(false);
          else expect(JSON.stringify(requests[1]?.messages)).toContain(excerpt);
        }
        expect(JSON.stringify(requests)).not.toContain(key);
        expect(JSON.stringify(live)).not.toContain(query);
        if (action === 'decline') {
          const [declined] = store.getSnapshot().toolDisplays.values();
          if (!declined) throw new Error('Missing declined search');
          store.openDetails(declined.callId);
          const preview = store.getSnapshot().review?.document?.preview;
          expect(preview?.target).toBe('Exa API');
          expect(JSON.stringify(preview)).not.toContain('May use credits');
          store.closeDetails();
        }
      } finally {
        built.session.cancel();
        await built.closeMcp?.();
        await built.closeOutputStore?.();
        const events = await built.recordedEvents;
        const recorded = JSON.stringify(events);
        expect(recorded).not.toContain(key);
        expect(recorded).not.toContain(query);
        expect(recorded).not.toContain(excerpt);
        if (action === 'drift' || action === 'drift-unusable') {
          const failure = events.find((e) => e.type === 'session:turn_completed')?.error;
          expect(failure?.code).toBe('validation');
          expect(errorRecoveryHint(failure?.code, failure?.message)).toContain('Do not repeat');
        }
        if (action === 'unknown')
          expect(events.find((e) => e.type === 'session:turn_completed')?.error?.code).toBe(
            'effect_needs_attention',
          );
      }
    } finally {
      vi.restoreAllMocks();
      rmSync(home, { recursive: true, force: true });
    }
  });
});
