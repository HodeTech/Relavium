import {
  NON_METERED_ROUTE_EVIDENCE,
  RouteSpendBasisSchema,
} from '@relavium/shared/route-spend-basis';
import { openTitleDatabase, spendOwnerSha256, spendUsageSha256 } from '@relavium/db';
import { openTitleAccount, type TitleAccountingEvent } from './title-accounting.js';
import { createServer } from 'node:http';
import { AgentSession, noRequestContext } from '@relavium/core';
import { titleBudget } from '../config/resolve.js';
import { authoredChatName, project } from './session-title.js';
import { AgentSchema, CHAT_TITLE_DEADLINE_MS, SessionContextSchema } from '@relavium/shared';
import { ProviderDefinitionV1Schema } from '@relavium/shared/provider-definition';
import { createProviderDraftStore } from '@relavium/db/provider-drafts';
import { prepareProviderRouteReview } from '../providers/route-preview.js';
import { chatTitleRecipient } from '../providers/route-spending.js';
import { preparePermissionState } from '../engine/tool-host/fs-native-metadata.js';
import { createProviderResolver } from '../engine/providers.js';
import { randomUUID } from 'node:crypto';
import {
  existsSync,
  linkSync,
  symlinkSync,
  writeFileSync,
  chmodSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  createChatNameStore,
  createClient,
  createTitleAuthority,
  createSessionStore,
  createSessionUsageStore,
  runMigrations,
  titleDatabase,
} from '@relavium/db';
import { describe, afterEach, beforeEach, expect, it, vi } from 'vitest';
import * as diagnostics from '../engine/native-http-diagnostics.js';
import { claimSessionWriter, sessionWriterHeld } from '../history/session-writer.js';
import { registerTitleEntry } from '../process/title-entry.js';
import { freshTitleGeneration, titleOperator } from './title-operator.js';
import { liveTitles } from './title-live.js';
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
// The production owner requires a POSIX uid and private file modes (ADR-0244).
describe.skipIf(process.platform === 'win32')('private CLI title accounting', () => {
  let h: ReturnType<typeof setup>;
  beforeEach(() => {
    h = setup();
  });
  afterEach(async () => {
    vi.restoreAllMocks();
    await h.close();
  });
  function operatorFixture() {
    const file = join(h.root, 'config.toml');
    const target = {
      address: 'http://127.0.0.1:8080/v1',
      connection: h.open.claim.connection,
      connectionId: randomUUID(),
      deployment: { provider: 'local-fixture', route: 'default', routeKey: 'e'.repeat(64), model },
    };
    const recipient = () => target;
    const db = h.client.db;
    const operator = titleOperator(db, file, recipient);
    return { db, file, target, operator, recipient };
  }
  it.each(['link', 'symlink'])('rejects a config %s for operator activation', (kind) => {
    const { operator, file } = operatorFixture();
    const source = join(h.root, 'other.toml');
    writeFileSync(source, '', { mode: 0o600 });
    if (kind === 'link') linkSync(source, file);
    else symlinkSync(source, file);
    expect(() => operator.read()).toThrow('Automatic chat titles unavailable');
  });
  it('withdraws through an alias of the same operator file, leaving distinct names isolated', () => {
    const { db, file, operator, recipient } = operatorFixture();
    writeFileSync(file, '[preferences]\n', { mode: 0o600 });
    const path = join(h.root, 'CONFIG.TOML');
    const alias = titleOperator(db, path, recipient);
    const same = existsSync(path);
    if (!same) writeFileSync(path, '', { mode: 0o600 });
    const generation = operator.change(operator.read(), true).generation;
    expect(alias.read().enabled).toBe(same);
    alias.change(alias.read(), false);
    expect(operator.matches(generation)).toBe(!same);
    expect(operator.read().enabled).toBe(!same);
  });
  it.each(['closing', 'rejected'])(
    'releases an unused suggestion when the owner is %s',
    async (state) => {
      const { db, operator } = operatorFixture();
      const warn = vi.fn();
      const dispatch = vi.fn(() => Promise.reject(new Error('Unexpected title dispatch')));
      const titles = liveTitles({
        db,
        operator,
        generation: undefined,
        idle: () => true,
        limits: () => h.open.claim.limits,
        refresh: () => {},
        warn,
        built: {
          sessionId: h.sessionId,
          context: { workingDir: '/work' },
          workOwner: {
            signal: new AbortController().signal,
            enter() {
              if (state === 'closing') throw new Error('No new work');
              return Promise.reject(new Error('Job rejected'));
            },
          },
          titleBilling: { failure: () => {}, publish: () => {} },
          session: { runAuxiliaryRequest: dispatch },
        },
      });
      titles.begin([{ text: 'Fix CI' }])?.(true);
      const review = () => titles.review(0, () => true);
      const plan = review();
      if (plan.kind !== 'ready') throw new Error(plan.reason);
      expect(await plan.run(new AbortController().signal)).toBeUndefined();
      expect(warn).toHaveBeenCalledTimes(state === 'closing' ? 0 : 1);
      expect(dispatch).not.toHaveBeenCalled();
      expect(review().kind).toBe('ready');
    },
  );
  it('releases the editor on cancellation but retains the request until its own job finishes', async () => {
    const { db, operator } = operatorFixture();
    const owner = new AbortController();
    const jobs: Promise<unknown>[] = [];
    let began = () => {},
      release = () => {};
    const started = new Promise<void>((resolve) => {
      began = resolve;
    });
    const lock = new Promise<void>((resolve) => {
      release = resolve;
    });
    const titles = liveTitles({
      db,
      operator,
      generation: undefined,
      idle: () => true,
      limits: () => h.open.claim.limits,
      refresh: () => {},
      built: {
        sessionId: h.sessionId,
        context: { workingDir: '/work' },
        workOwner: {
          signal: owner.signal,
          enter(operation) {
            const job = operation();
            jobs.push(job);
            return job;
          },
        },
        titleBilling: { failure: () => {}, publish: () => {} },
        session: {
          runAuxiliaryRequest: async () => {
            began();
            await lock;
            return { kind: 'cancelled' };
          },
        },
      },
    });
    titles.begin([{ text: 'Fix CI' }])?.(true);
    const review = () => titles.review(0, () => true);
    const plan = review();
    if (plan.kind !== 'ready') throw new Error(plan.reason);
    const back = new AbortController();
    const ui = plan.run(back.signal);
    try {
      await started;
      titles.input();
      expect(
        await Promise.race([
          ui,
          new Promise<string>((resolve) => setImmediate(() => resolve('pending'))),
        ]),
      ).toBe('pending');
      back.abort();
      const outcome = await Promise.race([
        ui,
        new Promise<string>((resolve) => setTimeout(() => resolve('still waiting'), 75)),
      ]);
      expect(outcome).toBeUndefined();
      expect(jobs).toHaveLength(1);
      expect(review()).toMatchObject({
        kind: 'unavailable',
        reason: 'A previous request is settling.',
      });
    } finally {
      release();
      await ui;
      await Promise.all(jobs);
    }
    expect(review().kind).toBe('ready');
  });
  it('binds a fresh grant across adapters and stops it without the earlier recipient', () => {
    const { db, file, target, operator, recipient } = operatorFixture();
    const generation = () => freshTitleGeneration(db, file, recipient);
    const before = operator.read();
    expect(generation()).toBeUndefined();
    target.connectionId = randomUUID();
    expect(() => operator.change(before, true)).toThrow();
    const first = operator.change(operator.read(), true);
    target.connectionId = randomUUID();
    expect(generation()).toBe(first.generation);
    expect(
      freshTitleGeneration(db, file, () => ({ ...target, connection: 'a'.repeat(64) })),
    ).toBeUndefined();
    const second = titleOperator(db, file, () => undefined);
    const off = second.read();
    expect(off).toMatchObject({ active: true, enabled: false });
    second.change(off, false);
    expect(generation()).toBeUndefined();
    expect(operator.matches(first.generation)).toBe(false);
    const next = operator.change(operator.read(), true);
    expect(next.generation).not.toBe(first.generation);
    expect(() => second.change(off, false)).toThrow();
    chmodSync(h.root, 0o755);
    expect(generation()).toBeUndefined();
    expect(() => operator.read()).toThrow();
  });
  it('consumes a busy first opportunity and binds an explicit review to the editor and activation', async () => {
    const { db, operator } = operatorFixture();
    const grant = operator.change(operator.read(), true);
    const owner = new AbortController();
    let idle = false;
    let calls = 0;
    const jobs: Promise<unknown>[] = [];
    const titles = liveTitles({
      db,
      operator,
      generation: grant.generation,
      idle: () => idle,
      limits: () => h.open.claim.limits,
      refresh: () => {},
      built: {
        sessionId: h.sessionId,
        context: { workingDir: '/work' },
        workOwner: {
          signal: owner.signal,
          enter(operation) {
            const p = operation();
            jobs.push(p);
            return p;
          },
        },
        titleBilling: { failure: () => {}, publish: () => {} },
        session: {
          runAuxiliaryRequest: () => {
            calls++;
            return Promise.reject(new Error('Unexpected request'));
          },
        },
      },
    });
    const turn = (text: string, ok = true) => titles.begin([{ text }])?.(ok);
    turn('Selam');
    turn('Review access password=synthetic-fixture');
    expect(jobs).toHaveLength(0);
    turn('Failed save', false);
    turn('Fix CI');
    expect(jobs).toHaveLength(1);
    await Promise.all(jobs);
    idle = true;
    turn('Review keyboard navigation');
    turn('Inspect the invoice');
    turn('Fix VAT #421');
    turn('Review access token=synthetic-fixture');
    expect(jobs).toHaveLength(1);
    let open = true;
    const preview = () => titles.review(0, () => open);
    const review = preview();
    if (review.kind !== 'ready') throw new Error(review.reason);
    expect(review.excerpt).toBe('Review keyboard navigation\nInspect the invoice\nFix VAT #421');
    open = false;
    expect(review.current()).toBe(false);
    await review.run(owner.signal);
    open = true;
    await review.run(owner.signal);
    expect(calls).toBe(0);
    const again = preview();
    if (again.kind !== 'ready') throw new Error(again.reason);
    operator.change(operator.read(), false);
    expect(again.current()).toBe(false);
    await again.run(owner.signal);
    expect(calls).toBe(0);
    owner.abort();
    expect(preview()).toMatchObject({
      kind: 'unavailable',
      reason: 'No eligible messages in this live chat.',
    });
    expect(h.totals().coverage.pendingInvocations).toBe(0);
  });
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
      expect((await h.channel.send(prep)).kind).toBe('skip');
      expect(h.client.sqlite.inTransaction).toBe(true);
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

  it.each(['released', 'after deadline', 'lost', 'tokens', 'usd', 'unsent'] as const)(
    'checks both sides of a locked handoff and preserves keyboard response (%s)',
    async (mode) => {
      const events: TitleAccountingEvent[] = [];
      let failures = 0;
      const { sessionId, claim } = h.open;
      let readLimit: () => { tokens: number; usd: number } = () => claim.limits;
      const owner = await openTitleAccount({
        db: h.client.db,
        claim,
        sessionId,
        model,
        current: () => readLimit(),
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
        if (mode === 'unsent') {
          expect(owner.money.claimUsage(invocation, 'released')).toBe(true);
          owner.money.usageDisposition({
            invocation,
            nodeId: 'chat',
            model,
            disposition: { kind: 'not_invoked', reason: 'cancelled' },
          });
          const joined = owner.money.join();
          vi.useFakeTimers();
          try {
            await vi.advanceTimersByTimeAsync(3300);
          } finally {
            vi.useRealTimers();
          }
          expect(failures).toBe(0);
          expect(owner.finish({ kind: 'unsent' }, now + 3300).status).toBe('released');
          await joined;
          const closing = owner.close();
          expect(owner.close()).toBe(closing);
          await closing;
          expect(h.totals().coverage.pendingInvocations).toBe(0);
          expect(failures).toBe(0);
          return;
        }
        if (mode === 'tokens' || mode === 'usd') {
          let reads = 0;
          readLimit = () => (++reads === 1 ? claim.limits : { ...claim.limits, [mode]: 1 });
          expect(() =>
            writer.db.transaction((tx) => owner.beforeDispatch(tx, writer.db), {
              behavior: 'immediate',
            }),
          ).toThrow();
          expect(reads).toBe(2);
          await owner.close();
          expect(h.totals().coverage.pendingInvocations).toBe(0);
          expect(failures).toBe(0);
          return;
        }
        writer.db.transaction((tx) => owner.beforeDispatch(tx, writer.db), {
          behavior: 'immediate',
        });
        h.client.sqlite.exec('BEGIN IMMEDIATE');
        try {
          const quantities = { inputTokens: 24, outputTokens: 4 };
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
          expect(h.client.sqlite.inTransaction).toBe(true);
          expect(events.map((e) => e.type)).toEqual(['cost:usage_pending']);
          expect(h.totals().titles?.suggestion.pending).toBe(1);
          if (mode === 'after deadline') {
            // Crossing the publication deadline does not release a received bill.
            // A real child owns this SQLite retry, outside the parent timer domain.
            const deadline = performance.now() + CHAT_TITLE_DEADLINE_MS;
            await vi.waitFor(() => expect(performance.now()).toBeGreaterThan(deadline), {
              timeout: CHAT_TITLE_DEADLINE_MS + 1500,
            });
            expect(h.totals().titles?.suggestion.pending).toBe(1);
          }
          if (mode === 'lost') {
            await expect(owner.money.join()).rejects.toThrow();
            expect(failures).toBe(1);
          }
        } finally {
          h.client.sqlite.exec('ROLLBACK');
        }
        if (mode !== 'lost') {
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
    17000,
  );

  it.each([
    'approved',
    'automatic',
    'unreadable name',
    'manual',
    'lower output',
    'uneditable separator',
    'capped',
    'warn only',
    'binding cost',
    'warn and tokens',
    'stopped',
    'unavailable',
    'broken',
    'native debug',
    'late debug',
  ] as const)(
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
                {
                  index: 0,
                  finish_reason: 'stop',
                  message: {
                    role: 'assistant',
                    content: mode === 'uneditable separator' ? 'Fix\u00a0VAT refund #441' : task,
                  },
                },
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
              limits: {
                context_tokens: 4096,
                max_output_tokens: mode === 'lower output' ? 64 : 256,
              },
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
        if (mode === 'native debug') {
          vi.spyOn(diagnostics, 'nativeHttpDiagnosticsEnabled').mockReturnValue(true);
          expect(chatTitleRecipient(adapter)).toBeUndefined();
          expect(requests).toHaveLength(0);
          return;
        }
        const recipient = chatTitleRecipient(adapter);
        if (!recipient) throw new Error('Missing title recipient');
        const automatic = mode === 'automatic' || mode === 'manual' || mode === 'unreadable name';
        const sessionId = automatic ? randomUUID() : h.sessionId;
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
            setTimer: (ms, fire) => {
              const timer = setTimeout(fire, ms);
              return () => clearTimeout(timer);
            },
            retainWork: (factory) => factory(),
            emit: () => {},
            scopedRootChatDeployment: {
              ...recipient.deployment,
              connectionId: recipient.connectionId,
            },
          },
        });
        session.start();
        if (automatic) {
          const { db } = h.client;
          const operator = titleOperator(db, join(h.root, 'config.toml'), () => recipient);
          const { generation } = operator.change(operator.read(), true);
          const createdAt = h.open.claim.startedAt;
          const context = { workingDir: '/work', fsScopeTier: 'sandboxed' } as const;
          createSessionUsageStore(db).createFreshSession(
            { id: sessionId, agentSlug: 'chat', context, createdAt },
            undefined,
            generation,
          );
          const release = claimSessionWriter(h.root, sessionId);
          try {
            const store = createSessionStore(db);
            const initial = store.loadSession(sessionId);
            const text = 'Please help me fix VAT refund #441 in the checkout';
            const sources = [{ text }];
            const localName = authoredChatName(sources);
            if (!initial || !localName) throw new Error('Missing initial chat');
            store.writeTurn({
              session: initial,
              localName,
              messages: (['user', 'assistant'] as const).map((role, sequenceNumber) => ({
                message: {
                  role,
                  id: randomUUID(),
                  sessionId,
                  sequenceNumber,
                  timestamp: createdAt,
                  content: [{ type: 'text', text: sequenceNumber === 0 ? text : 'reply' }],
                },
              })),
            });
            const jobs: Promise<unknown>[] = [];
            const refresh = vi.fn(),
              warn = vi.fn();
            const titles = liveTitles({
              db,
              operator,
              generation,
              idle: () => true,
              limits: () => h.open.claim.limits,
              refresh,
              warn,
              built: {
                sessionId,
                context,
                session,
                titleBilling: { failure: warn, publish: () => {} },
                workOwner: {
                  signal: new AbortController().signal,
                  enter(operation) {
                    const job = operation();
                    jobs.push(job);
                    return job;
                  },
                },
              },
            });
            if (mode === 'unreadable name') {
              h.client.sqlite.exec('ALTER TABLE session_names RENAME TO unavailable_names');
              titles.begin(sources)?.(true);
              expect(warn).toHaveBeenCalledOnce();
              expect(refresh).not.toHaveBeenCalled();
              expect(requests).toHaveLength(0);
              expect(jobs).toHaveLength(0);
              return;
            }
            titles.begin(sources)?.(true);
            expect(jobs).toHaveLength(1);
            if (mode === 'manual') titles.manualSave();
            await Promise.all(jobs);
            const published = mode === 'automatic';
            expect(warn).not.toHaveBeenCalled();
            expect(requests).toHaveLength(published ? 1 : 0);
            expect(refresh).toHaveBeenCalledTimes(published ? 1 : 0);
            expect(createChatNameStore(db).read(sessionId, context.workingDir)).toMatchObject(
              published ? { source: 'model', title: task } : { source: 'local' },
            );
            expect(
              store.loadSessionCostBreakdown(sessionId, { includeTitles: true }).titles?.automatic
                .calls ?? 0,
            ).toBe(published ? 1 : 0);
          } finally {
            release();
          }
          return;
        }
        // A real title comes after at least one acknowledged foreground turn.
        const prior = createSessionUsageStore(h.client.db).beginInvocation({
          sessionId,
          model,
          producerId: randomUUID(),
          dispatchId: randomUUID(),
          round: 0,
          chainAttempt: 1,
        });
        const incomplete =
          mode === 'warn only' || mode === 'binding cost' || mode === 'warn and tokens';
        if (incomplete) {
          expect(
            createSessionUsageStore(h.client.db).disposition(prior, {
              kind: 'incomplete',
              evidence: { kind: 'missing', reason: 'not_reported' },
            }),
          ).toBe(true);
        } else
          expect(
            createSessionStore(h.client.db).recordSessionCost({
              id: randomUUID(),
              sessionId,
              model,
              ts: Date.now(),
              usageReceipt: prior,
              inputTokens: 12,
              outputTokens: 3,
              costMicrocents: 0,
              priced: true,
            }),
          ).toBe(true);
        const events: TitleAccountingEvent[] = [];
        let failed = false;
        if (mode === 'capped') {
          const store = createSessionStore(h.client.db);
          const saved = store.loadSession(sessionId);
          if (!saved) throw new Error('Missing chat');
          store.updateSession({ ...saved, totalInputTokens: 12, totalOutputTokens: 3 });
        }
        const claim = {
          ...h.open.claim,
          connection: recipient.connection,
          limits: titleBudget({
            maxTotalTokens: mode === 'capped' ? 15 : mode === 'warn and tokens' ? 1000 : 0,
            maxCostMicrocents: incomplete ? 100_000_000 : 0,
            onExceed: mode === 'binding cost' ? 'fail' : 'warn',
          }),
        };
        const owner = await openTitleAccount({
          sessionId,
          model,
          claim,
          db: h.client.db,
          current: () => (mode === 'unavailable' && events.length ? undefined : claim.limits),
          publish: (event) => {
            events.push(event);
            if (mode === 'late debug' && event.type === 'cost:usage_pending')
              vi.spyOn(diagnostics, 'nativeHttpDiagnosticsEnabled').mockReturnValue(true);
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
          const request = session.runAuxiliaryRequest({
            prompt: 'chat-title',
            user: task,
            model,
            temperature: 0,
            maxOutputTokens: 128,
            signal: new AbortController().signal,
            title: {
              attemptId: claim.attemptId,
              purpose: claim.purpose,
              project,
              current: () => true,
              money: owner.money,
            },
          });
          if (mode === 'capped' || mode === 'binding cost' || mode === 'warn and tokens') {
            await request.catch(() => undefined);
            await owner.close();
            expect(owner.status).toBe('limit');
            expect(owner.skipped).toBe(true);
            expect(failed).toBe(false);
            expect(requests).toHaveLength(0);
            expect(events).toHaveLength(0);
            return;
          }
          const result = await request;
          await owner.close();
          expect(failed).toBe(false);
          expect(events[0]).toMatchObject({
            type: 'cost:usage_pending',
            invocation: { ordinal: 2 },
          });
          if (mode === 'stopped' || mode === 'unavailable' || mode === 'late debug') {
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
            expect(owner.status).toBe('handed-off');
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
            max_tokens: mode === 'lower output' ? 64 : 128,
            messages: [{ role: 'system' }, { role: 'user', content: task }],
          });
          if (mode === 'uneditable separator') {
            expect(result).toMatchObject({ kind: 'failed' });
            expect(h.totals().titles?.suggestion).toMatchObject({ pending: 0, unknown: 0 });
          } else expect(result).toMatchObject({ kind: 'completed', text: task });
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
