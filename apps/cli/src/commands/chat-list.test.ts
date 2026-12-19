import { displayWidth } from '../render/tui/viewport.js';
import { nameFixture } from '../chat/name-test-support.js';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  createClient,
  createSessionStore,
  createSessionUsageStore,
  runMigrations,
  type DbClient,
} from '@relavium/db';
import type { AgentSessionRecord } from '@relavium/shared';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { EXIT_CODES } from '../process/exit-codes.js';
import type { GlobalOptions } from '../process/options.js';
import type { OpenedSessionStore } from '../history/session-open.js';
import { captureIo, parseNdjson } from '../test-support.js';
import { chatListCommand, type ChatListCommandDeps } from './chat-list.js';

function globalOptions(cwd: string, json = false): GlobalOptions {
  return { json, color: false, cwd, configPath: undefined, verbosity: 'normal' };
}

const CTX = { workingDir: '/workspace', fsScopeTier: 'sandboxed' as const };

function makeSession(overrides: Partial<AgentSessionRecord> = {}): AgentSessionRecord {
  return {
    id: 'sess-1',
    agentSlug: 'chatter',
    context: CTX,
    status: 'active',
    totalInputTokens: 0,
    totalOutputTokens: 0,
    totalCostMicrocents: 0,
    totalConservativeMicrocents: 0,
    createdAt: '2026-06-17T08:00:00.000Z',
    updatedAt: '2026-06-17T08:00:00.000Z',
    ...overrides,
  };
}

function terminal() {
  const capture = captureIo({ TERM: 'xterm' });
  return { ...capture, io: { ...capture.io, stdinIsTty: true, stdoutIsTty: true } };
}

describe('chatListCommand (2.O)', () => {
  let client: DbClient;
  let opened: OpenedSessionStore;
  let cwd: string;

  beforeEach(() => {
    client = createClient(':memory:');
    runMigrations(client.db);
    opened = { store: createSessionStore(client.db), db: client.db, close: () => {} };
    // A test-local cwd, so loadResolvedConfig() can never walk up into the real repo's `.relavium/` config.
    cwd = mkdtempSync(join(tmpdir(), 'relavium-chatlist-cwd-'));
  });
  afterEach(() => {
    client.sqlite.close();
    rmSync(cwd, { recursive: true, force: true });
  });

  function deps(io: ReturnType<typeof captureIo>['io'], json = false): ChatListCommandDeps {
    return { io, global: globalOptions(cwd, json), openSessionStore: () => opened };
  }

  it('reports an empty history clearly (exit 0)', () => {
    const { io, out } = captureIo();
    expect(chatListCommand(deps(io))).toBe(EXIT_CODES.success);
    expect(out()).toBe('No agent sessions yet.\n');
  });

  it('hides an unverified legacy title', () => {
    // A persisted title with an OSC/CSI escape + a newline must not break the one-row layout or inject a
    // terminal control sequence. No verified origin exists for this legacy title.
    opened.store.createSession(makeSession({ id: 'sess-x', title: '\x1b]0;pwn\x07evil\nrow2' }));
    const { io, out } = captureIo();
    expect(chatListCommand(deps(io))).toBe(EXIT_CODES.success);
    const text = out();
    expect(text).not.toContain('\x1b'); // the escape introducer is gone
    expect(text).not.toContain('\x07'); // and its BEL terminator
    expect(text).not.toMatch(/evil|row2|pwn/u);
    expect(text.trimEnd().split('\n')).toHaveLength(2); // heading + ONE session row (no smuggled extra line)
  });

  it('sanitizes even a malformed title supplied by the store', () => {
    const { io, out } = captureIo();
    const d = deps(io);
    const corrupted = makeSession({ id: 'crafted', title: 'Safe\x1b[2J\nextra\x07' });
    const overrides = { ...opened, store: { ...opened.store, listSessions: () => [corrupted] } };
    expect(chatListCommand({ ...d, openSessionStore: () => overrides })).toBe(EXIT_CODES.success);
    expect(out()).toContain('crafted');
    expect(out()).not.toContain('\x1b');
    expect(out()).not.toContain('\x07');
    expect(out().trimEnd().split('\n')).toHaveLength(2);
  });
  it('marks a clipped label only on the human line and preserves a typed ellipsis', () => {
    const title = 'x'.repeat(38) + '…';
    opened.store.createSession(makeSession({ id: 'clip' }));
    nameFixture(opened.db, 'clip', CTX.workingDir, title);
    client.sqlite
      .prepare(
        "UPDATE session_names SET seed='fixed',source='local',clipped=1 WHERE session_id='clip'",
      )
      .run();
    for (const capture of [captureIo(), terminal()]) {
      expect(chatListCommand(deps(capture.io))).toBe(EXIT_CODES.success);
      expect(capture.out()).toContain('"' + title + '…"');
    }
    for (const width of [40, 80]) {
      const live = terminal();
      expect(
        chatListCommand(deps({ ...live.io, env: { TERM: 'xterm', COLUMNS: String(width) } })),
      ).toBe(0);
      expect(
        live
          .out()
          .trimEnd()
          .split('\n')
          .every((line) => displayWidth(line) <= width),
      ).toBe(true);
      expect(live.out()).toContain('usage unverified');
    }
    const machine = captureIo();
    expect(chatListCommand(deps(machine.io, true))).toBe(EXIT_CODES.success);
    const row = parseNdjson<{ title: string }>(machine.out())[0];
    expect(row?.title).toBe(title);
    expect(row).not.toHaveProperty('titleClipped');
  });

  it('emits a pure-empty stdout for an empty history under --json and closes the store', () => {
    let closed = false;
    opened = { ...opened, close: () => (closed = true) };
    const { io, out } = captureIo();
    expect(chatListCommand(deps(io, true))).toBe(EXIT_CODES.success);
    // The machine contract (ADR-0049): zero sessions ⇒ zero NDJSON lines, never the human "No agent sessions" line.
    expect(out()).toBe('');
    // The store closes on the JSON+empty path too (the intersection of the two output axes).
    expect(closed).toBe(true);
  });

  it('lists sessions most-recently-updated first with id, agent, status, and title; closes the store', () => {
    let closed = false;
    opened = { ...opened, close: () => (closed = true) };
    opened.store.createSession(
      makeSession({ id: 'sess-old', updatedAt: '2026-06-17T08:00:00.000Z', title: 'First' }),
    );
    nameFixture(opened.db, 'sess-old', CTX.workingDir, 'First');
    opened.store.createSession(
      makeSession({ id: 'sess-new', updatedAt: '2026-06-17T10:00:00.000Z', agentSlug: 'coder' }),
    );

    const plain =
      'Agent sessions (2):\n' +
      '  sess-new  coder  [active]  2026-06-17T10:00:00.000Z  "Untitled"\n' +
      '  sess-old  chatter  [active]  2026-06-17T08:00:00.000Z  "First"\n';
    for (const signals of [
      { stdoutIsTty: false },
      { stdinIsTty: false },
      { env: { TERM: 'dumb' } },
      { env: { TERM: 'xterm', CI: 'true' } },
    ]) {
      const redirected = terminal();
      expect(chatListCommand(deps({ ...redirected.io, ...signals }))).toBe(EXIT_CODES.success);
      expect(redirected.out()).toBe(plain);
    }
    closed = false;
    const { io, out } = terminal();
    expect(chatListCommand(deps(io))).toBe(EXIT_CODES.success);
    const text = out();
    expect(text).toContain('Agent sessions (2):');
    expect(text).toMatch(/Session +Agent +Status +Last activity/u);
    expect(text).toMatch(
      /sess-new +coder +active +2026-06-17 10:00 UTC\n {4}"Untitled" {2}Usage unavailable · usage unverified/u,
    );
    expect(text).toMatch(
      /sess-old +chatter +active +2026-06-17 08:00 UTC\n {4}"First" {2}Usage unavailable · usage unverified/u,
    );
    // A null/undefined title must never leak as a literal into the human line (the absent branch).
    expect(text).not.toMatch(/"(null|undefined)"/);
    // Most-recent-first ordering: sess-new appears before sess-old.
    expect(text.indexOf('sess-new')).toBeLessThan(text.indexOf('sess-old'));
    // The store is closed on the POPULATED path too (not only the empty path) — no leaked SQLite handle.
    expect(closed).toBe(true);
  });

  it('emits one NDJSON record per session under --json (stdout pure, null-for-absent fields)', () => {
    // No modelId set: model_id FK-references model_catalog, which this in-memory store doesn't seed; the
    // null-for-absent mapping is what `toJson` exercises (the passthrough is a trivial `?? null`).
    opened.store.createSession(makeSession({ id: 'sess-1', title: 'Titled', status: 'ended' }));
    nameFixture(opened.db, 'sess-1', CTX.workingDir, 'Titled');
    opened.store.createSession(
      makeSession({ id: 'sess-2', updatedAt: '2026-06-17T09:00:00.000Z' }),
    );

    const { io, out } = captureIo();
    expect(chatListCommand(deps(io, true))).toBe(EXIT_CODES.success);
    // Stdout is pure NDJSON: exactly one line per session, no human heading mixed in.
    expect(out().trimEnd().split('\n')).toHaveLength(2);
    expect(out()).not.toContain('Agent sessions');
    const tty = terminal();
    expect(chatListCommand(deps(tty.io, true))).toBe(EXIT_CODES.success);
    expect(tty.out()).toBe(out());
    const records = parseNdjson<{ sessionId: string }>(out());
    // Most-recent-first ordering pinned on the MACHINE path independently of the human test.
    expect(records.map((r) => r.sessionId)).toEqual(['sess-2', 'sess-1']);
    expect(records).toEqual([
      {
        sessionId: 'sess-2',
        agentSlug: 'chatter',
        title: null,
        status: 'active',
        modelId: null,
        createdAt: '2026-06-17T08:00:00.000Z',
        updatedAt: '2026-06-17T09:00:00.000Z',
        totalCostMicrocents: 0,
        usageCoverage: { unverified: true, pendingInvocations: 0, unknownCalls: 0 },
        unpricedCalls: 0,
      },
      {
        sessionId: 'sess-1',
        agentSlug: 'chatter',
        title: 'Titled',
        status: 'ended',
        modelId: null,
        createdAt: '2026-06-17T08:00:00.000Z',
        updatedAt: '2026-06-17T08:00:00.000Z',
        totalCostMicrocents: 0,
        usageCoverage: { unverified: true, pendingInvocations: 0, unknownCalls: 0 },
        unpricedCalls: 0,
      },
    ]);
  });

  it('emits every session across bounded pages without loading full records or per-owner breakdowns', () => {
    const usage = createSessionUsageStore(client.db);
    for (let i = 0; i < 600; i++)
      usage.createFreshSession({
        id: `page-${String(i).padStart(4, '0')}`,
        agentSlug: 'paged',
        context: CTX,
        createdAt: '2026-10-11T00:00:00.000Z',
      });
    // A pre-content refusal involved a real provider request. Its coverage
    // returns to complete without a usage row, like an untouched session.
    const refused = usage.beginInvocation({
      sessionId: 'page-0001',
      model: 'test',
      producerId: 'test',
      dispatchId: 'turn',
      round: 0,
      chainAttempt: 1,
    });
    expect(
      usage.disposition(refused, { kind: 'official_refusal', reason: 'pre_content_refusal' }),
    ).toBe(true);
    let closed = false;
    opened = {
      ...opened,
      close: () => {
        closed = true;
      },
      store: {
        ...opened.store,
        listSessions: () => {
          throw new Error('must not materialize full sessions');
        },
        loadSessionCostBreakdown: () => {
          throw new Error('must not make N+1 reads');
        },
      },
    };
    const { io, out, err } = captureIo();
    expect(chatListCommand(deps(io, true))).toBe(EXIT_CODES.success);
    const records = parseNdjson<{ sessionId: string; usageCoverage: unknown }>(out());
    expect(records.map((row) => row.sessionId)).toEqual(
      Array.from({ length: 600 }, (_, i) => `page-${String(599 - i).padStart(4, '0')}`),
    );
    expect(
      records.every(
        (row) =>
          JSON.stringify(row.usageCoverage) ===
          JSON.stringify({ unverified: false, pendingInvocations: 0, unknownCalls: 0 }),
      ),
    ).toBe(true);
    expect(err()).toBe('');
    expect(closed).toBe(true);
    closed = false;
    const tty = terminal();
    expect(chatListCommand(deps(tty.io))).toBe(EXIT_CODES.success);
    const rows = tty.out().trimEnd().split('\n');
    expect(rows[0]).toBe('Agent sessions (600):');
    expect(rows[1]).toMatch(/Session +Agent +Status +Last activity/u);
    expect(rows.slice(2).map((line) => line.trim().replace(/\s+/gu, ' '))).toEqual(
      records.flatMap(({ sessionId }) => [
        sessionId + ' paged active 2026-10-11 00:00 UTC',
        '"Untitled" No recorded usage',
      ]),
    );
    expect(closed).toBe(true);
  });

  it('closes the opened store even on the empty path', () => {
    let closed = false;
    opened = { ...opened, close: () => (closed = true) };
    const { io } = captureIo();
    chatListCommand(deps(io));
    expect(closed).toBe(true);
  });

  it('counts cache meters once and keeps unpriced, legacy and unsafe totals qualified', () => {
    const usage = createSessionUsageStore(client.db);
    const sessionId = 'cached';
    usage.createFreshSession({
      id: sessionId,
      agentSlug: 'current',
      context: CTX,
      createdAt: '2026-10-11T00:00:00.000Z',
    });
    const model = 'private-model';
    const usageReceipt = usage.beginInvocation({
      sessionId,
      model,
      producerId: 'test',
      dispatchId: 'turn',
      round: 0,
      chainAttempt: 1,
    });
    expect(
      opened.store.recordSessionCost({
        id: 'real',
        sessionId,
        model,
        inputTokens: 100,
        outputTokens: 40,
        cacheReadTokens: 20,
        cacheWriteTokens: 5,
        costMicrocents: 0,
        priced: false,
        ts: 1,
        usageReceipt,
      }),
    ).toBe(true);
    const read = () => {
      const tty = terminal();
      expect(chatListCommand(deps(tty.io))).toBe(EXIT_CODES.success);
      expect(tty.out()).not.toContain(model);
      return tty.out();
    };
    expect(read()).toContain('165 tokens · price unknown');
    expect(read()).not.toContain('$');
    client.sqlite.exec(`INSERT INTO session_costs
      (id, session_id, model, input_tokens, call_count, is_legacy, created_at, updated_at)
      VALUES ('old', 'cached', 'private-model', 900, 1, 1, 1, 1)`);
    expect(read()).toContain('165 known tokens · incomplete');
    client.sqlite.exec(
      `UPDATE session_costs SET cache_read_tokens=9007199254740991 WHERE id='real'`,
    );
    expect(read()).toContain('Token total out of range');
  });

  it.each([0, 100_000_000])(
    'reads current pending, unknown and unpriced snapshots at %i known microcents',
    (amount) => {
      const usage = createSessionUsageStore(client.db);
      for (const kind of ['pending', 'unknown'] as const) {
        const id = `current-${kind}`;
        usage.createFreshSession({
          id,
          agentSlug: 'current',
          context: CTX,
          createdAt: '2026-10-11T00:00:00.000Z',
        });
        const invoke = (model: string) =>
          usage.beginInvocation({
            sessionId: id,
            model,
            producerId: id,
            dispatchId: 'turn',
            round: 0,
            chainAttempt: 1,
          });
        const known = invoke('known');
        expect(
          opened.store.recordSessionCost({
            id: `${id}-known`,
            sessionId: id,
            model: 'known',
            inputTokens: 1,
            outputTokens: 0,
            costMicrocents: amount,
            priced: true,
            ts: 1,
            usageReceipt: known,
          }),
        ).toBe(true);
        const unpriced = invoke('unpriced');
        expect(
          opened.store.recordSessionCost({
            id: `${id}-unpriced`,
            sessionId: id,
            model: 'unpriced',
            inputTokens: 1,
            outputTokens: 0,
            costMicrocents: 0,
            priced: false,
            ts: 2,
            usageReceipt: unpriced,
          }),
        ).toBe(true);
        const uncertain = invoke('uncertain');
        if (kind === 'unknown') {
          expect(
            usage.disposition(uncertain, {
              kind: 'incomplete',
              evidence: { kind: 'missing', reason: 'not_reported' },
            }),
          ).toBe(true);
          usage.retire(uncertain);
        }
      }
      const json = captureIo();
      expect(chatListCommand(deps(json.io, true))).toBe(EXIT_CODES.success);
      const records = parseNdjson<{
        sessionId: string;
        totalCostMicrocents: number;
        usageCoverage: unknown;
        unpricedCalls: number;
      }>(json.out());
      expect(records).toHaveLength(2);
      for (const kind of ['pending', 'unknown'] as const) {
        expect(records.find((record) => record.sessionId === `current-${kind}`)).toMatchObject({
          totalCostMicrocents: amount,
          unpricedCalls: 1,
          usageCoverage: {
            unverified: false,
            pendingInvocations: kind === 'pending' ? 1 : 0,
            unknownCalls: kind === 'unknown' ? 1 : 0,
          },
        });
      }
      expect(json.err()).toBe('');
      const plain = captureIo();
      expect(chatListCommand(deps(plain.io))).toBe(EXIT_CODES.success);
      expect(plain.out()).toContain('current-pending');
      expect(plain.out()).toContain('current-unknown');
      expect(plain.out()).not.toMatch(
        /\$|free|usage pending|usage unknown|price unknown|microcents/,
      );
      const human = terminal();
      expect(chatListCommand(deps(human.io))).toBe(EXIT_CODES.success);
      expect(human.out()).toContain('current-pending');
      expect(human.out()).toContain('current-unknown');
      expect(human.out()).toContain('2 known tokens · incomplete · 1 usage pending');
      expect(human.out()).toContain('2 known tokens · incomplete · usage unknown for 1 call');
      expect(human.out()).toContain('recorded · 1 of 2 calls fully priced · price unknown for 1');
      expect(human.out()).not.toMatch(/free|microcents/);
    },
  );
});
