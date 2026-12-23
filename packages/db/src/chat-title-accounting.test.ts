import { migrateThrough } from '../test-support/migrate-through.js';
import { mkdtempSync, rmSync, renameSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import {
  NON_METERED_ROUTE_EVIDENCE,
  RouteSpendBasisSchema,
} from '@relavium/shared/route-spend-basis';
import { createChatNameStore } from './chat-name-store.js';
import {
  reserveTitleSpend,
  previewTitleSpend,
  createRouteSpendStore,
  spendOwnerSha256,
  spendUsageSha256,
} from './route-spend-store.js';
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { createClient, runMigrations, type DbClient } from './client.js';
import { createSessionStore } from './session-store.js';
import { SessionUsageError } from './session-usage-revision.js';
import { createSessionUsageStore } from './session-usage-store.js';
import {
  createTitleAuthority,
  titleDatabase,
  openTitleDatabase,
  checkTitleHandoff,
  checkTitlePublication,
  type TitleClaim,
} from './chat-title-accounting.js';

const operator = 'a'.repeat(64);
const process = 'f00bb1ca-c0cf-450c-b07f-7a4462a74feb';
const connection = 'b'.repeat(64);

const next = 'f0d87bd7-bf7c-4919-8412-afb20f3d6b03';
const model = 'devstral:24b';
const grant = {
  process,
  connection,
  deployment: { provider: 'local-chat', model, route: 'default', routeKey: 'c'.repeat(64) },
};
const activation = { operator, grant } as const;
const initial = '2026-12-15T00:00:00.000Z';
const settled = '2026-12-16T00:00:00.000Z';
const sessionId = 'title-session';
const seed = {
  id: sessionId,
  agentSlug: 'chat',
  context: { workingDir: '/work', fsScopeTier: 'sandboxed' as const },
  createdAt: initial,
};
const base = {
  operator,
  connection,
  process,
  purpose: 'automatic',
  attemptId: 'd863bfcd-bb8f-4882-80bb-0c6187695bf1',
  workingDir: '/work',
  expectedRevision: 0,
  limits: { tokens: 30, usd: 20 },
  startedAt: initial,
};
const draft = {
  sessionId,
  model,
  producerId: 'title-owner',
  dispatchId: 'title-call',
  round: 0,
  chainAttempt: 1,
};
const now = Date.parse(initial);
const basis = RouteSpendBasisSchema.parse({
  version: 1,
  ...grant.deployment,
  approvalRevision: 1,
  accountScopeSha256: connection,
  authority: { kind: 'operator', revisionSha256: operator },
  price: {
    provider: grant.deployment.provider,
    route: 'default',
    model,
    unit: 'USD',
    scale: 8,
    effectiveFrom: initial,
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
let client: DbClient;
beforeEach(() => {
  client = createClient();
  runMigrations(client.db);
  client.sqlite.pragma('busy_timeout = 0');
});
afterEach(() => client.sqlite.close());
function fixture() {
  const usage = createSessionUsageStore(client.db);
  const sessions = createSessionStore(client.db);
  const authority = createTitleAuthority(client.db);
  const { generation } = authority.replace(null, activation);
  const claim: TitleClaim = { ...base, purpose: 'automatic', generation };
  usage.createFreshSession(seed, undefined, generation);
  const begin = (title: TitleClaim = claim) => {
    const receipt = usage.beginInvocation({ ...draft, chatTitle: title });
    reserveTitleSpend(client.db, {
      basis,
      invocationId: title.attemptId,
      dispatchIntent: true,
      ownerScopeSha256: spendOwnerSha256({ kind: 'session', id: sessionId }),
      usageSha256: spendUsageSha256(receipt.invocation),
      now,
    });
    return receipt;
  };
  const read = () =>
    sessions.loadSessionCostBreakdown(sessionId, { includeSaved: true, includeTitles: true });
  const handoff = (receipt: ReturnType<typeof begin>, title: TitleClaim = claim) =>
    client.db.transaction((tx) => checkTitleHandoff(tx, receipt, title));
  const post = (receipt: ReturnType<typeof begin>, id = 'charge', cost = 7) =>
    sessions.recordSessionCost({
      id,
      sessionId,
      model,
      ts: Date.parse(settled),
      usageReceipt: receipt,
      inputTokens: 24,
      outputTokens: 6,
      costMicrocents: cost,
      cacheReadTokens: 9,
      priced: true,
    });
  return { generation, claim, authority, usage, sessions, begin, read, handoff, post };
}
describe('ADR-0244 root receipt and title subsets', () => {
  it('does not spend an automatic attempt on a predecessor title even with budgets off', () => {
    const h = fixture();
    const claim = { ...h.claim, limits: { tokens: 0, usd: 0 } };
    client.sqlite.exec("UPDATE agent_sessions SET title='Legacy'");
    for (const seed of ['pending', 'legacy']) {
      client.sqlite.prepare('UPDATE session_names SET seed=?').run(seed);
      expect(() => h.begin(claim)).toThrow(SessionUsageError);
      expect(h.read().coverage.pendingInvocations).toBe(0);
    }
  });
  it('rejects out-of-range charge timestamps as typed failures without consuming the receipt', () => {
    const h = fixture();
    const receipt = h.begin();
    const before = h.read();
    expect(() =>
      h.sessions.recordSessionCost({
        id: 'charge',
        sessionId,
        model,
        ts: Number.MAX_SAFE_INTEGER,
        usageReceipt: receipt,
        inputTokens: 24,
        outputTokens: 6,
        costMicrocents: 7,
        priced: true,
      }),
    ).toThrow(SessionUsageError);
    expect(h.read()).toEqual(before);
    expect(h.post(receipt)).toBe(true);
  });
  it.each(['before preparation', 'at handoff'])('refuses inconsistent saved usage %s', (phase) => {
    const h = fixture();
    const receipt = phase === 'at handoff' ? h.begin() : undefined;
    const saved = h.sessions.loadSession(sessionId);
    if (!saved) throw new Error('Missing owner');
    h.sessions.updateSession({ ...saved, totalInputTokens: 12, totalOutputTokens: 3 });
    expect(h.read().coverage.unverified).toBe(false);
    expect(h.read().rows).toHaveLength(0);
    if (receipt) expect(() => h.handoff(receipt)).toThrow();
    else expect(() => h.begin()).toThrow();
  });
  it('binds the immutable claim and enforces live limits independently', () => {
    const h = fixture();
    for (const change of [
      { limits: { tokens: -1, usd: 20 } },
      { startedAt: 'invalid' },
      { attemptId: '' },
      { startedAt: '2026-12-15T00:00:00.' + '0'.repeat(64) + 'Z' },
      { operator: 'abc' },
      { purpose: 'unexpected' },
    ]) {
      expect(() => h.begin(Object.assign({}, h.claim, change))).toThrow();
    }
    expect(h.read().coverage.pendingInvocations).toBe(0);
    const receipt = h.begin();
    for (const change of [
      { workingDir: '/elsewhere' },
      { process: next },
      { connection: operator },
      { startedAt: settled },
      { generation: next },
      { attemptId: next },
      { expectedRevision: 1 },
    ]) {
      expect(() => h.handoff(receipt, { ...h.claim, ...change })).toThrow();
    }
    h.handoff(receipt, { ...h.claim, limits: { tokens: 1, usd: 1 } });
    h.post(receipt);
    expect(() => h.post(receipt, 'other', 99)).toThrow();
    const suggestion = { ...h.claim, purpose: 'suggestion' as const, attemptId: next };
    expect(() => h.begin({ ...suggestion, limits: { tokens: 31, usd: 7 } })).toThrow();
    expect(() => h.begin({ ...suggestion, limits: { tokens: 30, usd: 8 } })).toThrow();
    const second = h.begin({ ...suggestion, limits: { tokens: 31, usd: 8 } });
    expect(() => h.handoff(second, suggestion)).toThrow();
    h.handoff(second, { ...suggestion, limits: { tokens: 31, usd: 8 } });
    expect(h.post(second, 'other', 0)).toBe(true);
    expect(h.read().titles?.suggestion).toMatchObject({ input: 24, output: 6, calls: 1 });
    expect(h.read().saved).toEqual({ input: 0, output: 0 });
  });
  it.each(['normal', 'rename', 'stop', 'lost'] as const)(
    'publishes only a still-current, fully acknowledged model name (%s)',
    (mode) => {
      const h = fixture();
      const names = createChatNameStore(client.db);
      const owner = { id: sessionId, workingDir: '/work', verify: () => true };
      names.fixFallback(owner);
      const receipt = h.begin();
      h.handoff(receipt);
      const name = { value: 'Fix #441', comparison: 'Fix #441' };
      let checks = 0;
      const publish = () =>
        names.publishTitle({
          ...owner,
          verify: () => mode !== 'lost' || ++checks === 1,
          claim: h.claim,
          identity: receipt,
          name,
          excerpt: 'Fix issue #441',
        });
      expect(() => publish()).toThrow();
      const store = createRouteSpendStore(client.db);
      const row = store.attempt(h.claim.attemptId);
      if (!row) throw new Error('Missing route');
      const outcome = {
        kind: 'measured',
        usage: { kind: 'complete', usage: { inputTokens: 24, outputTokens: 6 } },
        from: now,
        to: now + 1,
      } as const;
      const projected = previewTitleSpend(row, outcome, now + 1);
      expect(projected).toEqual({ status: 'settled', realized: 0 });
      expect(store.attempt(row.invocationId)?.status).toBe('pending_dispatch');
      expect(store.settle(row.invocationId, now + 1, outcome)).toMatchObject(projected);
      expect(() => publish()).toThrow();
      expect(h.post(receipt, 'title', 0)).toBe(true);
      if (mode === 'rename')
        names.rename({
          ...owner,
          name: { value: 'Edited', comparison: 'Edited' },
          expectedRevision: 0,
        });
      if (mode === 'stop') h.authority.replace(h.generation, { ...activation, grant: null });
      checks = 0;
      if (mode === 'normal') {
        const value = '![[]](icon.png)';
        expect(() =>
          names.publishTitle({
            ...owner,
            claim: h.claim,
            identity: receipt,
            name: { value, comparison: value },
            excerpt: 'Fix issue #441',
          }),
        ).toThrow();
        expect(publish()).toBe(true);
      }
      expect(() => publish()).toThrow();
      expect(names.read(sessionId, '/work')?.source).toBe(
        mode === 'normal' ? 'model' : mode === 'rename' ? 'user' : 'none',
      );
      expect(h.sessions.loadSession(sessionId)?.updatedAt).toBe(initial);
    },
  );
  it('claims once, verifies only the live invocation and charges once without moving activity', () => {
    const h = fixture();
    const { claim } = h;
    const receipt = h.begin();
    expect(() => h.begin()).toThrow();
    h.handoff(receipt);
    expect(() =>
      h.handoff({ ...receipt, invocation: { ...receipt.invocation, dispatchId: 'other' } }),
    ).toThrow();
    expect(h.read().titles?.automatic.pending).toBe(1);
    expect(h.post(receipt)).toBe(true);
    expect(h.post(receipt)).toBe(false);
    expect(h.read()).toMatchObject({
      totalCostMicrocents: 7,
      saved: { input: 0, output: 0 },
      titles: {
        automatic: {
          input: 24,
          output: 6,
          costMicrocents: 7,
          calls: 1,
          pending: 0,
          unknown: 0,
        },
        suggestion: { calls: 0 },
      },
    });
    expect(h.sessions.loadSession(sessionId)?.updatedAt).toBe(initial);
    expect(() => h.begin({ ...claim, limits: { tokens: 200, usd: 20 } })).toThrow();
    expect(() => h.begin({ ...claim, purpose: 'suggestion', attemptId: next })).toThrow();
    expect(h.read().coverage.pendingInvocations).toBe(0);
  });
  it('withdraws across a pending attempt and still settles a late receipt', () => {
    const h = fixture();
    const { generation } = h;
    const receipt = h.begin();
    h.authority.replace(generation, { ...activation, grant: null });
    expect(() => h.handoff(receipt)).toThrow();
    expect(() => h.authority.replace(generation, activation)).toThrow();
    expect(h.post(receipt)).toBe(true);
    expect(h.read().titles?.automatic.costMicrocents).toBe(7);
  });
  it('keeps Off separate from a fresh one-off review and rejects it after another reset', () => {
    const h = fixture();
    const { claim, generation } = h;
    const off = h.authority.replace(generation, { ...activation, grant: null });
    expect(() => h.begin()).toThrow();
    const one = { ...claim, purpose: 'suggestion' as const, generation: off.generation };
    const receipt = h.begin(one);
    h.handoff(receipt, one);
    h.authority.replace(off.generation, { ...activation, grant: null });
    expect(() => h.handoff(receipt, one)).toThrow();
    h.usage.disposition(receipt, { kind: 'not_invoked', reason: 'preflight_refused' });
    expect(h.read()).toMatchObject({
      totalCostMicrocents: 0,
      titles: { suggestion: { calls: 0, pending: 0, unknown: 0 } },
    });
  });
  it('checks the latest suggestion independently of prior incomplete usage on an uncapped chat', () => {
    const h = fixture();
    const first = { ...h.claim, purpose: 'suggestion' as const, limits: { tokens: 0, usd: 0 } };
    const previous = h.begin(first);
    h.handoff(previous, first);
    h.usage.disposition(previous, {
      kind: 'incomplete',
      evidence: { kind: 'missing', reason: 'interrupted' },
    });
    h.usage.retire(previous);
    const current = { ...first, attemptId: next };
    expect(() => h.begin({ ...current, limits: { tokens: 100, usd: 0 } })).toThrow();
    const receipt = h.begin(current);
    h.handoff(receipt, current);
    const route = createRouteSpendStore(client.db);
    route.settle(next, now + 1, {
      kind: 'measured',
      usage: { kind: 'complete', usage: { inputTokens: 24, outputTokens: 6 } },
      from: now,
      to: now + 1,
    });
    const verify = () => client.db.transaction((tx) => checkTitlePublication(tx, receipt, current));
    expect(verify).toThrow();
    expect(h.post(receipt, next, 0)).toBe(true);
    expect(verify).not.toThrow();
    expect(() =>
      client.db.transaction((tx) => checkTitlePublication(tx, previous, first)),
    ).toThrow();
    expect(h.read().titles?.suggestion).toMatchObject({ calls: 1, unknown: 1, pending: 0 });
  });

  it('blocks a second hold at handoff and preserves coverage on an incomplete receipt', () => {
    const h = fixture();
    const receipt = h.begin();
    const other = h.usage.beginInvocation({ ...draft, producerId: 'ordinary' });
    expect(() => h.handoff(receipt)).toThrow();
    h.usage.disposition(other, { kind: 'not_invoked', reason: 'preflight_refused' });
    h.handoff(receipt);
    h.usage.disposition(receipt, {
      kind: 'incomplete',
      evidence: { kind: 'missing', reason: 'interrupted' },
    });
    expect(h.read().titles?.automatic).toMatchObject({ unknown: 1, pending: 0 });
    expect(h.post(receipt)).toBe(true);
    expect(h.read().titles?.automatic).toMatchObject({ unknown: 0, pending: 0, calls: 1 });
  });
});

it('keeps the original file and zero lock wait through a second writer and restart', () => {
  const dir = mkdtempSync(join(tmpdir(), 'relavium-title-'));
  const path = join(dir, 'history.db');
  try {
    client.sqlite.close();
    client = createClient(path);
    runMigrations(client.db);
    const pin = titleDatabase(client.db);
    const other = openTitleDatabase(pin);
    try {
      expect(other.sqlite.pragma('busy_timeout', { simple: true })).toBe(0);
      expect(other.sqlite.pragma('secure_delete', { simple: true })).toBe(1);
      const authority = createTitleAuthority(other.db);
      client.sqlite.exec('BEGIN IMMEDIATE');
      try {
        expect(() => authority.replace(null, activation)).toThrow();
        expect(authority.read(operator)).toBeNull();
      } finally {
        client.sqlite.exec('ROLLBACK');
      }
      authority.replace(null, activation);
    } finally {
      other.sqlite.close();
    }
    client.sqlite.close();
    client = openTitleDatabase(pin);
    expect(createTitleAuthority(client.db).read(operator)?.grant).toEqual(grant);
    client.sqlite.close();
    renameSync(path, join(dir, 'old.db'));
    expect(() => openTitleDatabase(pin)).toThrow();
    client = createClient(path);
    runMigrations(client.db);
    expect(() => openTitleDatabase(pin)).toThrow();
    expect(createTitleAuthority(client.db).read(operator)).toBeNull();
  } finally {
    if (client.sqlite.open) client.sqlite.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

it('rolls back all of 0063 and never infers historical title coverage on replay', () => {
  client.sqlite.close();
  client = createClient();
  migrateThrough(client.db, '0062_saved_chat_names_and_removals');
  client.sqlite.pragma('busy_timeout = 0');
  // A predecessor could seed a tracked chat and its name, but not a title generation.
  client.sqlite
    .prepare(
      `INSERT INTO agent_sessions
    (id,agent_slug,working_dir,context_json,usage_unverified,created_at,updated_at)
    VALUES (?,?,?,?,0,?,?)`,
    )
    .run(
      sessionId,
      seed.agentSlug,
      seed.context.workingDir,
      JSON.stringify(seed.context),
      now,
      now,
    );
  client.sqlite
    .prepare("INSERT INTO session_names (session_id,seed) VALUES (?,'pending')")
    .run(sessionId);
  const usage = createSessionUsageStore(client.db);
  client.sqlite.exec(`
   CREATE TRIGGER session_title_usage_delete AFTER DELETE ON agent_sessions BEGIN SELECT 1; END;
  `);
  expect(() => runMigrations(client.db)).toThrow();
  expect(client.sqlite.inTransaction).toBe(false);
  expect(
    client.sqlite
      .prepare(
        "SELECT name FROM sqlite_master WHERE name IN ('session_title_usage','title_activations')",
      )
      .all(),
  ).toEqual([]);
  expect(
    client.sqlite
      .prepare("SELECT name FROM pragma_table_info('session_names') WHERE name='title_generation'")
      .all(),
  ).toEqual([]);
  client.sqlite.exec('DROP TRIGGER session_title_usage_delete');
  runMigrations(client.db);
  runMigrations(client.db);
  expect(
    createSessionStore(client.db).loadSessionCostBreakdown(sessionId, { includeTitles: true })
      .titles?.fromCreation,
  ).toBe(false);
  const one: TitleClaim = { ...base, purpose: 'suggestion', generation: null };
  expect(() => usage.beginInvocation({ ...draft, chatTitle: one })).toThrow();
  const receipt = usage.beginInvocation({
    ...draft,
    chatTitle: { ...one, limits: { tokens: 0, usd: 0 } },
  });
  usage.disposition(receipt, { kind: 'not_invoked', reason: 'preflight_refused' });
  expect(client.sqlite.pragma('foreign_key_check')).toEqual([]);
});

it('does not expose a corrupt activation through a parser error', () => {
  const { authority } = fixture();
  // Simulate a damaged pre-0065 row. Current writes reject malformed JSON.
  client.sqlite.exec(
    "DROP TRIGGER title_activations_shape_update; UPDATE title_activations SET activation='PRIVATE_OPERATOR_TEXT'",
  );
  try {
    authority.read(operator);
    expect.unreachable('Corrupt activation must be refused');
  } catch (error) {
    expect(error).toBeInstanceOf(SessionUsageError);
    expect(error).toMatchObject({
      code: 'receipt_invalid',
      message: 'session usage coverage operation refused',
    });
  }
});

it.each(['activation', 'claim'] as const)(
  'refuses an ignored %s write without a partial commit',
  (target) => {
    const h = fixture();
    if (target === 'activation') {
      client.sqlite.exec(
        'CREATE TEMP TRIGGER skip_activation BEFORE UPDATE ON title_activations BEGIN SELECT RAISE(IGNORE); END',
      );
      expect(() => h.authority.replace(h.generation, { ...activation, grant: null })).toThrow(
        SessionUsageError,
      );
      expect(h.authority.read(operator)?.grant).toEqual(grant);
    } else {
      client.sqlite.exec(
        'CREATE TEMP TRIGGER skip_claim BEFORE INSERT ON session_title_usage BEGIN SELECT RAISE(IGNORE); END',
      );
      const before = h.read();
      expect(() => h.begin()).toThrow(SessionUsageError);
      expect(h.read()).toEqual(before);
    }
  },
);
