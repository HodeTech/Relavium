import { mkdtempSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import type { AgentSessionRecord, SessionMessage } from '@relavium/shared';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { globalConfigDir } from '../config/paths.js';
import { randomUUID } from 'node:crypto';
import { createChatHistoryStore } from '@relavium/db';
import {
  claimSessionWriter,
  claimTitleWriter,
  reserveHistoryWriter,
  sessionWriterHeld,
} from './session-writer.js';
import { openSessionStore, sessionWriterFor } from './session-open.js';

/**
 * 2.M end-to-end: {@link openSessionStore} opens the durable session store over a real `history.db` under a
 * TEMP home (never the user's `~/.relavium/`), persists a session + a transcript message, and a FRESH
 * connection reads them back — the substrate `relavium chat-resume` (2.N) consumes. Also asserts the ADR-0050
 * unencrypted-at-rest posture is the same `0600`/`0700`-guarded file as run history (one db, no `sessions.db`).
 */

const ISO = '2026-06-25T12:00:00.000Z';

function makeSession(id: string): AgentSessionRecord {
  return {
    id,
    agentSlug: 'relavium-chat',
    context: { workingDir: '/workspace', fsScopeTier: 'sandboxed' },
    status: 'active',
    totalInputTokens: 0,
    totalOutputTokens: 0,
    totalCostMicrocents: 0,
    totalConservativeMicrocents: 0,
    createdAt: ISO,
    updatedAt: ISO,
  };
}

function makeMessage(
  sessionId: string,
  seq: number,
  role: 'user' | 'assistant',
  text: string,
): SessionMessage {
  return {
    id: `${sessionId}-m${seq}`,
    sessionId,
    sequenceNumber: seq,
    role,
    content: [{ type: 'text', text }],
    timestamp: ISO,
  };
}

describe('openSessionStore (2.M)', () => {
  let home: string;
  beforeEach(() => {
    home = mkdtempSync(join(tmpdir(), 'relavium-session-open-'));
  });
  afterEach(() => {
    rmSync(home, { recursive: true, force: true });
  });

  it('keeps even a legacy claimant out after final validation and releases claims on rollback', async () => {
    const host = openSessionStore(home);
    const peer = openSessionStore(home);
    const root = globalConfigDir(home);
    const ids = ['a', 'b'];
    let refuse = true;
    try {
      for (const id of ids) host.store.createSession({ ...makeSession(id), status: 'ended' });
      const history = createChatHistoryStore(host.db, '/workspace', {
        now: Date.now,
        uuid() {
          for (const id of ids) {
            expect(peer.store.loadSession(id)).toBeDefined();
            expect(() => claimSessionWriter(root, id)).toThrow('another Relavium host');
            expect(() => claimTitleWriter(root, id)).toThrow('another Relavium host');
          }
          if (refuse) throw new Error('rollback');
          return randomUUID();
        },
        heldSessions: () => new Set(),
        writerHeld: (id) => sessionWriterHeld(root, id),
        reserveWriter: (id) => reserveHistoryWriter(root, id),
      });
      const first = await history.prepare('move', 'all');
      expect(() => first.publish()).toThrow('rollback');
      for (const id of ids) expect(sessionWriterHeld(root, id)).toBe(false);
      refuse = false;
      const next = await history.prepare('move', 'all');
      expect(next.publish()).toEqual({ count: 2, connectionVerified: true });
      for (const id of ids) {
        expect(sessionWriterHeld(root, id)).toBe(false);
        expect(peer.store.loadSession(id)).toBeUndefined();
      }
    } finally {
      peer.close();
      host.close();
    }
  });

  it('persists a session + transcript that a fresh connection reads back over the shared history.db', () => {
    const first = openSessionStore(home);
    try {
      first.store.createSession(makeSession('sess-e2e'));
      first.store.appendMessage(makeMessage('sess-e2e', 0, 'user', 'hello'));
      first.store.appendMessage(makeMessage('sess-e2e', 1, 'assistant', 'hi there'));
    } finally {
      first.close();
    }

    // A SEPARATE connection (the resume path's "new process") sees the durable rows.
    const second = openSessionStore(home);
    try {
      const full = second.store.loadFull('sess-e2e');
      expect(full?.session.agentSlug).toBe('relavium-chat');
      expect(full?.messages.map((m) => m.sequenceNumber)).toEqual([0, 1]);
      expect(full?.messages[1]?.role).toBe('assistant');
      // The durable content text survives the write → close → reopen round-trip.
      expect(full?.messages[0]?.content[0]).toEqual({ type: 'text', text: 'hello' });
      expect(full?.messages[1]?.content[0]).toEqual({ type: 'text', text: 'hi there' });
    } finally {
      second.close();
    }
  });

  it.each([
    [
      'working directory',
      "working_dir = '/elsewhere', context_json = json_set(context_json, '$.workingDir', '/elsewhere')",
    ],
    ['scope', "context_json = json_set(context_json, '$.fsScopeTier', 'sandboxed')"],
    ['chat origin', "context_json = json_set(context_json, '$.builtInChat', json('true'))"],
    ['agent', "agent_slug = 'other'"],
    ['status', "status = 'ended'"],
    ['update time', "updated_at = '2026-12-19T19:43:12.000Z'"],
  ] as const)('rejects a changed %s on writer adoption', (_, assignment) => {
    const opened = openSessionStore(home);
    const id = 'sess-authority';
    try {
      opened.store.createSession({
        ...makeSession(id),
        context: { workingDir: '/workspace', fsScopeTier: 'project' },
      });
      const observed = opened.store.loadFull(id);
      if (!observed) throw new Error('missing fixture');
      const writer = sessionWriterFor(opened, id, {
        spend: { cumulativeCostMicrocents: 0, conservativeCostMicrocents: 0 },
        nextSequence: 0,
        observed,
      });
      opened.db.$client
        .prepare('UPDATE agent_sessions SET ' + assignment + ' WHERE id = ?')
        .run(id);
      const release = writer.claimSessionWriter?.();
      try {
        expect(() => writer.verifyAdoption?.()).toThrow(
          'The conversation changed while it was opening',
        );
      } finally {
        release?.();
      }
    } finally {
      opened.close();
    }
  });

  it('refuses changed evidence under the writer claim even when spend and sequence are unchanged', () => {
    const opened = openSessionStore(home);
    const id = 'sess-adoption';
    try {
      opened.store.createSession(makeSession(id));
      opened.store.appendMessage(makeMessage(id, 0, 'user', 'hello'));
      opened.store.appendMessage(makeMessage(id, 1, 'assistant', 'response'));
      const loaded = opened.store.loadFull(id);
      if (!loaded) throw new Error('missing fixture');
      const writer = sessionWriterFor(opened, id, {
        spend: { cumulativeCostMicrocents: 0, conservativeCostMicrocents: 0 },
        nextSequence: 2,
        observed: loaded,
      });
      const release = writer.claimSessionWriter?.();
      try {
        expect(writer.verifyAdoption).toBeDefined();
        expect(() => writer.verifyAdoption?.()).not.toThrow();
      } finally {
        release?.();
      }
      const protectedReply: SessionMessage['content'] = [
        {
          type: 'session_derivative',
          version: 1,
          purpose: 'answer',
          body: 'response',
          scope: {
            audience: 'a'.repeat(32),
            export: 'refuse',
            retention: 'local',
            reuse: 'live-parent',
          },
        },
      ];
      opened.db.$client
        .prepare(
          'UPDATE session_messages SET content_parts = ? WHERE session_id = ? AND sequence_number = 1',
        )
        .run(JSON.stringify(protectedReply), id);
      expect(opened.store.loadMessages(id)[1]?.content).toEqual(protectedReply);
      const reclaim = writer.claimSessionWriter?.();
      try {
        expect(() => writer.verifyAdoption?.()).toThrow(
          'The conversation changed while it was opening',
        );
      } finally {
        reclaim?.();
      }
    } finally {
      opened.close();
    }
  });

  it('writes the one history.db under the temp home with ADR-0050 0600/0700 permissions', () => {
    const opened = openSessionStore(home);
    try {
      opened.store.createSession(makeSession('sess-perms'));
      const dbPath = join(globalConfigDir(home), 'history.db');
      // ADR-0050: unencrypted at rest, guarded by OS file permissions — the file is 0600, its dir 0700.
      // POSIX-only: Windows does not carry these mode bits (mirrors history/open.e2e.test.ts).
      if (process.platform !== 'win32') {
        expect(statSync(dbPath).mode & 0o777).toBe(0o600);
        expect(statSync(globalConfigDir(home)).mode & 0o777).toBe(0o700);
      }
    } finally {
      opened.close();
    }
  });
});
