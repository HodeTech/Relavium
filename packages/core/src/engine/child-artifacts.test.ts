import { expect, it } from 'vitest';
import {
  ChildArtifactSchema,
  inspectArtifacts,
  type ArtifactEntry,
  type ChildArtifact,
  type ArtifactReader,
  type ArtifactAccess,
} from './child-artifacts.js';

function item(position: number, prior?: number): ChildArtifact {
  return {
    format: 1,
    purpose: 'local-inspection',
    position,
    revision: 1,
    assignment: 1,
    generation: 1,
    attempt: position,
    author: 'a'.repeat(64),
    recipient: 'b'.repeat(64),
    outcome: 'supported',
    observations: [
      {
        id: 'value',
        member: 'file',
        source: 'c'.repeat(64),
        unit: 'ms',
        version: 'v1',
        value: position,
      },
    ],
    depends: prior ? [{ position: prior, revision: 1 }] : [],
  };
}
function project(records: ChildArtifact[], options: Partial<ArtifactAccess> = {}, latest = true) {
  const key = { parentSessionId: 's', operation: 'o' };
  const items = records.map(
    (record): ArtifactEntry => ({
      state: 'captured',
      position: record.position,
      record,
      childRunId: 'c' + String(record.position),
    }),
  );
  const reader: ArtifactReader = {
    ...key,
    list: () => ({ items, expiresAt: 100, current: () => latest }),
    withdraw: () => {},
    cleanup: () => {},
  };
  return inspectArtifacts(reader, {
    ...key,
    current: () => true,
    now: () => 99,
    mayInspect: () => true,
    ...options,
  })?.items.map((slot) => slot.state);
}
it('propagates denied, damaged and superseded premises without hiding independent observations', () => {
  const rows = [item(1, 3), item(2, 1), item(3), item(4)];
  expect(project(rows)).toEqual(Array<string>(4).fill('captured'));
  expect(project(rows, { mayInspect: (record) => record.position !== 3 })).toEqual([
    'withheld',
    'withheld',
    'withheld',
    'captured',
  ]);
  expect(project([item(1, 3), item(2, 1), { ...item(3), revision: 2 }, item(4)])).toEqual([
    'withheld',
    'withheld',
    'captured',
    'captured',
  ]);
  expect(project([item(1, 3), item(2, 1), { ...item(3), recipient: '' }, item(4)])).toEqual([
    'withheld',
    'withheld',
    'lost',
    'captured',
  ]);
  expect(project([item(1, 2), item(2, 1), item(3, 4), item(4)])).toEqual([
    'withheld',
    'withheld',
    'captured',
    'captured',
  ]);
  expect(project(Array.from({ length: 33 }, (_, i) => item(i + 1, i)))).toEqual([
    ...Array<string>(32).fill('captured'),
    'withheld',
  ]);
});
it('refuses other owners, a late revocation, unsupported material and an incomplete supported record', () => {
  const rows = [item(1)];
  for (const grant of [
    { operation: 'other' },
    { parentSessionId: 'x' },
    { now: () => 100 },
    { current: () => false },
    {
      mayInspect: () => {
        throw new Error('unavailable');
      },
    },
  ])
    expect(project(rows, grant)).toBeUndefined();
  expect(project(rows, {}, false)).toBeUndefined();
  let allowed = true;
  expect(
    project(rows, {
      current: () => allowed,
      mayInspect: () => {
        allowed = false;
        return true;
      },
    }),
  ).toBeUndefined();
  for (const extra of [
    { purpose: 'attach' },
    { grant: true },
    { content: 'transcript' },
    { format: 2 },
    { observations: [] },
    { revision: 0 },
  ]) {
    expect(ChildArtifactSchema.safeParse({ ...item(1), ...extra }).success).toBe(false);
  }
});
