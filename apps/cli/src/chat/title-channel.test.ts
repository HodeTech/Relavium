import {
  NON_METERED_ROUTE_EVIDENCE,
  RouteSpendBasisSchema,
} from '@relavium/shared/route-spend-basis';
import { openTitleDatabase, spendOwnerSha256, spendUsageSha256 } from '@relavium/db';
import { openTitleAccount, type TitleAccountingEvent } from './title-accounting.js';
import { createServer } from 'node:http';
import { AgentSession, noRequestContext } from '@relavium/core';
import { AgentSchema, SessionContextSchema } from '@relavium/shared';
import { ProviderDefinitionV1Schema } from '@relavium/shared/provider-definition';
import { createProviderDraftStore } from '@relavium/db/provider-drafts';
import { prepareProviderRouteReview } from '../providers/route-preview.js';
import { chatTitleRecipient } from '../providers/route-spending.js';
import { preparePermissionState } from '../engine/tool-host/fs-native-metadata.js';
import { createProviderResolver } from '../engine/providers.js';
import { randomUUID } from 'node:crypto';
import { chmodSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  createClient,
  createTitleAuthority,
  createSessionStore,
  createSessionUsageStore,
  runMigrations,
  titleDatabase,
} from '@relavium/db';
import { describe, afterEach, beforeEach, expect, it } from 'vitest';
import { claimSessionWriter, sessionWriterHeld } from '../history/session-writer.js';
import { registerTitleEntry } from '../process/title-entry.js';
import { TitleChannel } from './title-channel.js';

const entry = fileURLToPath(new URL('./fixtures/title-accountant.mjs', import.meta.url));
registerTitleEntry(entry);
const model = 'devstral:24b';
function setup() {
  const temp = mkdtempSync(join(tmpdir(), 'relavium-title-channel-'));
  const root = join(temp, '.relavium');
  mkdirSync(root, { mode: 0o700 });
  const file = join(root, 'history.db');
  const client = createClient(file);
  chmodSync(file, 0o600);
  runMigrations(client.db);
  const sessionId = randomUUID(),
    attemptId = randomUUID();
  const claim = {
    attemptId,
    operator: 'a'.repeat(64),
    connection: 'b'.repeat(64),
    process: randomUUID(),
    generation: null,
    purpose: 'suggestion',
    expectedRevision: 0,
    startedAt: new Date().toISOString(),
    limits: { tokens: 0, usd: 0 },
    workingDir: '/work',
  } as const;
  createSessionUsageStore(client.db).createFreshSession({
    id: sessionId,
    agentSlug: 'chat',
    context: { workingDir: '/work', fsScopeTier: 'sandboxed' },
    createdAt: claim.startedAt,
  });
  const release = claimSessionWriter(root, sessionId);
  const open = { kind: 'open', ...titleDatabase(client.db), sessionId, model, claim } as const;
  let child: TitleChannel | undefined;
  const getChannel = () => (child ??= new TitleChannel(attemptId));
  const ready = async () => {
    const response = await getChannel().send(open);
    if (response.kind !== 'ready') throw new Error('No title writer acquired');
    return { kind: 'prepare', challenge: response.challenge } as const;
  };
  const totals = () =>
    createSessionStore(client.db).loadSessionCostBreakdown(sessionId, { includeTitles: true });
  const close = async () => {
    await child?.join().catch(() => {});
    release();
    client.sqlite.close();
    rmSync(temp, { recursive: true, force: true });
  };
  return {
    client,
    temp,
    get channel() {
      return getChannel();
    },
    root,
    sessionId,
    release,
    open,
    ready,
    totals,
    close,
  };
}
describe.skipIf(process.platform === 'win32')('private CLI title accounting', () => {
  let h: ReturnType<typeof setup>;
  beforeEach(() => {
    h = setup();
  });
  afterEach(async () => h.close());
  it('takes the takeover fence before the live challenge and retires only the proven unsent receipt', async () => {
    const prep = await h.ready();
    expect(h.totals().coverage.pendingInvocations).toBe(0);
    const reply = await h.channel.send(prep);
    expect(reply).toMatchObject({
      kind: 'pending',
      invocation: { dispatchId: h.open.claim.attemptId, ordinal: 1 },
    });
    expect(h.totals().coverage.pendingInvocations).toBe(1);
    expect(h.totals().titles?.suggestion.pending).toBe(1);
    h.release();
    expect(sessionWriterHeld(h.root, h.sessionId)).toBe(true);
    expect(() => claimSessionWriter(h.root, h.sessionId)).toThrow();
    expect(await h.channel.send({ kind: 'close', unsent: true })).toMatchObject({ kind: 'ack' });
    await h.channel.join();
    expect(sessionWriterHeld(h.root, h.sessionId)).toBe(false);
    expect(h.totals().coverage.pendingInvocations).toBe(0);
    expect(h.totals().titles?.suggestion.pending).toBe(0);
  });
  it('never treats loss of a prepared owner as non-delivery', async () => {
    const reply = await h.channel.send(await h.ready());
    expect(reply.kind).toBe('pending');
    await expect(h.channel.join()).rejects.toThrow();
    h.release();
    expect(sessionWriterHeld(h.root, h.sessionId)).toBe(false);
    expect(h.totals().coverage.pendingInvocations).toBe(1);
    expect(h.totals().titles?.suggestion.pending).toBe(1);
  });
  it('skips a held database at preparation without retry or pending evidence', async () => {
    const prep = await h.ready();
    h.client.sqlite.exec('BEGIN IMMEDIATE');
    try {
      const start = performance.now();
      expect((await h.channel.send(prep)).kind).toBe('skip');
      expect(performance.now() - start).toBeLessThan(240);
    } finally {
      h.client.sqlite.exec('ROLLBACK');
    }
    await h.channel.join();
    expect(h.totals().coverage.pendingInvocations).toBe(0);
  });
  it('rejects changed file identity before the first write', async () => {
    const attempt = await h.channel.send({ ...h.open, identity: '0'.repeat(64) });
    expect(attempt.kind).toBe('skip');
    await h.channel.join();
    expect(h.totals().coverage.pendingInvocations).toBe(0);
  });
  it('does not authorize new work after owner loss before handshake', async () => {
    h.release();
    expect((await h.channel.send(h.open)).kind).toBe('skip');
    await h.channel.join();
    expect(h.totals().coverage.pendingInvocations).toBe(0);
  });

  it.each(['released', 'lost'] as const)(
    'keeps the keyboard responsive through a real settlement lock (%s)',
    async (mode) => {
      const events: TitleAccountingEvent[] = [];
      let failures = 0;
      const { sessionId, claim } = h.open;
      const owner = await openTitleAccount({
        db: h.client.db,
        claim,
        sessionId,
        model,
        current: () => claim.limits,
        publish: (event) => events.push(event),
        failure: () => {
          failures++;
        },
      });
      if (!owner) throw new Error('Missing owner');
      const writer = openTitleDatabase(h.open);
      try {
        const draft = { nodeId: 'chat', model, round: 0, chainAttempt: 1 };
        const invocation = await owner.money.beginUsageInvocation(draft);
        const now = Date.now();
        const basis = RouteSpendBasisSchema.parse({
          version: 1,
          provider: 'local-chat',
          route: 'default',
          model,
          routeKey: 'c'.repeat(64),
          approvalRevision: 1,
          accountScopeSha256: 'd'.repeat(64),
          authority: { kind: 'operator', revisionSha256: claim.operator },
          price: {
            provider: 'local-chat',
            route: 'default',
            model,
            unit: 'USD',
            scale: 8,
            effectiveFrom: '2026-12-01T00:00:00Z',
            rates: ['input_tokens', 'output_tokens'].map((meter) => ({
              meter,
              amount: '0',
              per: 1_000_000,
              quantityUnit: 'tokens',
            })),
            evidenceRef: NON_METERED_ROUTE_EVIDENCE,
            contextTiers: [],
          },
          metering: {
            cachedInputPossible: false,
            useInputPriceForCacheRead: true,
            cacheWritePossible: false,
            separateReasoningPossible: false,
            mediaOutput: [],
          },
          limits: { inputTokens: 100, outputTokens: 100, requests: 1, media: {} },
          window: { from: now, to: now + 30000 },
        });
        owner.reserve(
          writer.db,
          {
            basis,
            invocationId: claim.attemptId,
            dispatchIntent: true,
            ownerScopeSha256: spendOwnerSha256({ kind: 'session', id: sessionId }),
            usageSha256: spendUsageSha256(invocation),
            now,
          },
          invocation,
        );
        writer.db.transaction((tx) => owner.beforeDispatch(tx, writer.db), {
          behavior: 'immediate',
        });
        h.client.sqlite.exec('BEGIN IMMEDIATE');
        try {
          const quantities = { inputTokens: 24, outputTokens: 4 };
          const start = performance.now();
          const projection = owner.finish(
            {
              kind: 'measured',
              from: now,
              to: now + 1,
              usage: { kind: 'complete', usage: quantities },
            },
            now + 1,
          );
          expect(projection.status).toBe('settled');
          expect(owner.money.claimUsage(invocation, 'complete')).toBe(true);
          owner.money.record({
            invocation,
            nodeId: 'chat',
            model,
            attemptNumber: 1,
            ...quantities,
            costMicrocents: 0,
            priced: true,
          });
          await new Promise<void>((resolve) => setTimeout(resolve, 25));
          expect(performance.now() - start).toBeLessThan(220);
          expect(events.map((e) => e.type)).toEqual(['cost:usage_pending']);
          expect(h.totals().titles?.suggestion.pending).toBe(1);
          if (mode === 'lost') {
            await expect(owner.money.join()).rejects.toThrow();
            expect(failures).toBe(1);
          }
        } finally {
          h.client.sqlite.exec('ROLLBACK');
        }
        if (mode === 'released') {
          await owner.money.join();
          await owner.close();
          expect(owner.verified()?.invocation).toEqual(invocation);
          expect(failures).toBe(0);
          expect(events.map((e) => [e.type, e.titlePurpose])).toEqual([
            ['cost:usage_pending', 'suggestion'],
            ['cost:updated', 'suggestion'],
          ]);
          expect(h.totals().titles?.suggestion).toMatchObject({
            calls: 1,
            input: 24,
            output: 4,
            pending: 0,
          });
        } else {
          await expect(owner.close()).rejects.toThrow();
          expect(h.totals().titles?.suggestion.pending).toBe(1);
          expect(owner.verified()).toBeUndefined();
        }
      } finally {
        writer.sqlite.close();
        await owner.close().catch(() => {});
      }
    },
  );

  it.each(['approved', 'stopped', 'unavailable', 'broken'] as const)(
    'uses the reviewed loopback recipient only with current permission (%s)',
    async (mode) => {
      const requests: string[] = [];
      const task = 'Fix VAT refund #441';
      const server = createServer((req, res) => {
        let body = '';
        req.setEncoding('utf8');
        req.on('data', (chunk: string) => {
          body += chunk;
        });
        req.on('end', () => {
          requests.push(body);
          res.writeHead(200, { 'content-type': 'application/json' });
          res.end(
            JSON.stringify({
              id: 'fixture',
              model,
              choices: [
                { index: 0, finish_reason: 'stop', message: { role: 'assistant', content: task } },
              ],
              usage:
                mode === 'broken'
                  ? undefined
                  : {
                      prompt_tokens: 24,
                      prompt_tokens_details: { cached_tokens: 0 },
                      completion_tokens: 4,
                      total_tokens: 28,
                    },
            }),
          );
        });
      });
      await new Promise<void>((resolve) => {
        server.listen(0, '127.0.0.1', resolve);
      });
      try {
        const address = server.address();
        if (!address || typeof address === 'string') throw new Error('No loopback listener');
        await preparePermissionState();
        const home = h.temp;
        const provider = 'local-fixture';
        const route = 'default';
        const definition = ProviderDefinitionV1Schema.parse({
          schema_version: 1,
          id: provider,
          name: 'Local',
          protocol: 'openai-chat',
          base_url: 'http://127.0.0.1:' + address.port + '/v1',
          auth: { mode: 'none' },
          models: [
            {
              id: model,
              route,
              kind: 'chat',
              local_execution: true,
              capabilities: { streaming: true },
              limits: { context_tokens: 4096, max_output_tokens: 256 },
            },
          ],
        });
        const drafts = createProviderDraftStore(h.client.db);
        const staged = drafts.stage(definition);
        const review = prepareProviderRouteReview(definition, route);
        if (!review || staged.kind !== 'created') throw new Error('No route review');
        const { routeKey } = review;
        expect(
          await drafts.approveRoute({
            provider,
            route,
            routeKey,
            definitionSha256: staged.draft.definitionSha256,
            draftRevision: staged.draft.revision,
            expectedApprovalRevision: null,
            authority: { kind: 'interactive', credentialSource: 'none' },
          }),
        ).toMatchObject({ kind: 'approved' });
        const resolver = createProviderResolver({}, undefined, {
          credentialSurface: 'standalone-chat',
          reviewedRoutes: { home, cwd: home },
        });
        const adapter = resolver.resolveProvider(provider, model, {
          provider,
          model,
          route,
          routeKey,
        });
        if (!adapter) throw new Error('No approved adapter');
        const recipient = chatTitleRecipient(adapter);
        if (!recipient) throw new Error('Missing title recipient');
        const { sessionId } = h;
        const events: TitleAccountingEvent[] = [];
        let failed = false;
        const claim = { ...h.open.claim, connection: recipient.connection };
        const owner = await openTitleAccount({
          sessionId,
          model,
          claim,
          db: h.client.db,
          current: () => (mode === 'unavailable' && events.length ? undefined : claim.limits),
          publish: (event) => {
            events.push(event);
            if (mode === 'stopped' && event.type === 'cost:usage_pending') {
              const fresh = openTitleDatabase(h.open);
              try {
                createTitleAuthority(fresh.db).replace(null, {
                  operator: claim.operator,
                  grant: null,
                });
              } finally {
                fresh.sqlite.close();
              }
            }
          },
          failure: () => {
            failed = true;
          },
        });
        if (!owner) throw new Error('No accounting owner');
        try {
          const session = new AgentSession({
            sessionId,
            agentRef: 'chat',
            agent: AgentSchema.parse({ id: 'chat', provider, model, system_prompt: 'Concise.' }),
            context: SessionContextSchema.parse({ workingDir: '/work', fsScopeTier: 'sandboxed' }),
            deps: {
              resolveProvider: () => adapter,
              registry: {
                has: () => false,
                list: () => [],
                dispatch: () => Promise.reject(new Error('no tools')),
              },
              tools: [],
              requestContext: noRequestContext,
              reserveEffectTurnKey: () => 1,
              keyFor: () => {
                throw new Error('no credentials');
              },
              sleep: () => Promise.resolve(),
              newAbortController: () => new AbortController(),
              emit: () => {},
              scopedRootChatDeployment: {
                ...recipient.deployment,
                connectionId: recipient.connectionId,
              },
            },
          });
          session.start();
          const result = await session.runAuxiliaryRequest({
            prompt: 'chat-title',
            user: task,
            model,
            temperature: 0,
            maxOutputTokens: 128,
            signal: new AbortController().signal,
            title: {
              attemptId: claim.attemptId,
              purpose: claim.purpose,
              project: (s) => s,
              current: () => true,
              money: owner.money,
            },
          });
          await owner.close();
          expect(failed).toBe(false);
          if (mode === 'stopped' || mode === 'unavailable') {
            expect(requests).toHaveLength(0);
            expect(events.map((e) => e.type)).toEqual([
              'cost:usage_pending',
              'cost:usage_disposition',
            ]);
            expect(owner.verified()).toBeUndefined();
            expect(h.totals().coverage.pendingInvocations).toBe(0);
            return;
          }
          if (mode === 'broken') {
            expect(requests).toHaveLength(1);
            expect(events.map((e) => e.type)).toEqual([
              'cost:usage_pending',
              'cost:usage_disposition',
            ]);
            expect(owner.verified()).toBeUndefined();
            expect(h.totals().titles?.suggestion.unknown).toBe(1);
            return;
          }
          expect(events.map((e) => e.type)).toEqual(['cost:usage_pending', 'cost:updated']);
          expect(requests).toHaveLength(1);
          expect(JSON.parse(requests[0] ?? '')).toMatchObject({
            model,
            temperature: 0,
            stream: false,
            messages: [{ role: 'system' }, { role: 'user', content: task }],
          });
          expect(result).toMatchObject({ kind: 'completed', text: task });
          expect(owner.verified()?.sessionId).toBe(sessionId);
        } finally {
          await owner.close();
        }
      } finally {
        server.closeAllConnections();
        server.close();
      }
    },
  );
});
