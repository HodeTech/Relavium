import { describe, expect, it } from 'vitest';
import { WorkerAssignments } from './worker-assignment.js';

describe('bounded Activity assignment copies', () => {
  it('evicts settled copies before an older active one and fits the session budget', () => {
    const assignments = new WorkerAssignments();
    const task = '文'.repeat(16_000);
    for (let index = 0; index < 22; index++) {
      assignments.add(String(index), { task });
      if (index === 2) assignments.settle(String(index));
    }
    expect(assignments.get('2')).toBeUndefined();
    expect(assignments.get('0')?.task).toBe(task);
    assignments.add('22', { task });
    expect(assignments.get('0')).toBeUndefined();
    expect(assignments.get('1')?.task).toBe(task);
    const bytes = Array.from({ length: 23 }, (_, index) =>
      Buffer.byteLength(JSON.stringify(assignments.get(String(index))) ?? ''),
    );
    expect(bytes.reduce((sum, size) => sum + size, 0)).toBeLessThanOrEqual(1024 * 1024);
  });
  it('masks before cutting and preserves queued message identities under pressure', () => {
    const assignments = new WorkerAssignments();
    const task = '文'.repeat(16_000);
    assignments.add('one', { task, context: '\u001b[31mcontext', files: ['abc.ts'] }, 'review');
    const copy = assignments.get('one');
    expect(copy?.context).toBe('context');
    expect(Object.isFrozen(copy?.files)).toBe(true);
    assignments.dispatch('one');
    for (let count = 1; count <= 8; count++) assignments.queue('one', '名'.repeat(8_000));
    assignments.dispatch('one');
    assignments.settle('one');
    const value = assignments.get('one');
    expect(value?.followUps.map((note) => note.order)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    expect(value?.followUps[0]?.status).toBe('sent');
    expect(value?.followUps.slice(1).every((note) => note.status === 'discarded')).toBe(true);
    expect(Buffer.byteLength(JSON.stringify(value))).toBeLessThanOrEqual(64 * 1024);
    expect(value?.task).toBe(task);
    expect(value?.truncated).toBe(true);
    expect(copy?.followUps).toHaveLength(0);
    assignments.add('two', { task: 'a\n?token=something-sensitive' });
    expect(assignments.get('two')?.task).not.toContain('something-sensitive');
  });
});
