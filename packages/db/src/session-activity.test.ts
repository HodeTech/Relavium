import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { createClient, runMigrations, type DbClient } from './client.js';
import {
  listSessionActivity,
  recordSessionActivity,
  SESSION_ACTIVITY_LIMIT,
} from './session-activity.js';
import { agentSessions } from './schema.js';

let client: DbClient;

beforeEach(() => {
  client = createClient();
  runMigrations(client.db);
  client.db
    .insert(agentSessions)
    .values({
      id: 'session-1',
      agentSlug: 'chatter',
      contextJson: '{}',
      createdAt: 0,
      updatedAt: 0,
    })
    .run();
});

afterEach(() => client.sqlite.close());

function record(refId: string, at: number, status = 'completed'): void {
  recordSessionActivity(client.db, {
    sessionId: 'session-1',
    kind: 'worker',
    refId,
    status,
    payloadJson: JSON.stringify({ refId }),
    createdAt: at,
    updatedAt: at,
  });
}

describe('the bounded session activity journal', () => {
  it('upserts one row per item and keeps the newest bounded set', () => {
    for (let index = 0; index < SESSION_ACTIVITY_LIMIT + 4; index += 1)
      record(`work-${String(index)}`, index);
    const rows = listSessionActivity(client.db, 'session-1');
    expect(rows).toHaveLength(SESSION_ACTIVITY_LIMIT);
    expect(rows[0]?.refId).toBe(`work-${String(SESSION_ACTIVITY_LIMIT + 3)}`);
    expect(rows.at(-1)?.refId).toBe('work-4');
  });

  it('updates the same item without changing its creation order', () => {
    record('work-1', 10, 'running');
    record('work-1', 20, 'completed');
    const rows = listSessionActivity(client.db, 'session-1');
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      refId: 'work-1',
      status: 'completed',
      createdAt: 10,
      updatedAt: 20,
    });
  });
});
