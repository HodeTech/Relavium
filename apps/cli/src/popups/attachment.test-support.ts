import { vi } from 'vitest';
import {
  WorkerProjection,
  type WorkerAttachmentPreview,
  type WorkerAttachmentPort,
} from '../delegation/worker-activity.js';
import { createDelegationsActivityPort } from '../home/hosted-activity.js';
export function attachmentFixture(excerpt = 'Reviewed text') {
  const row = {
    id: 'review',
    agentId: 'review',
    name: 'Review',
    source: 'ephemeral' as const,
    depth: 1,
    status: 'completed' as const,
    startedAt: 1,
    endedAt: 2,
    elapsedMs: 1,
    task: 'Review notes',
    costMicrocents: 0,
    tokens: { input: 1, output: 1 },
    pendingMessages: 0,
    resultAvailable: true,
    revision: 3,
    provider: 'Local',
    model: 'Reviewer',
    turns: 1,
    turnModels: ['Reviewer'],
    calls: 0,
    successes: 0,
    errors: 0,
    usageComplete: true,
  };
  const projection = new WorkerProjection();
  const stop = vi.fn(() => false);
  const result = () => ({ status: 'ok' as const, worker: row, result: excerpt });
  projection.register(row, undefined, { result, transcript: () => [], stop, canStop: () => false });
  const review: WorkerAttachmentPreview = Object.freeze({
    id: row.id,
    revision: 3,
    excerpt,
    clipped: true,
    delivery: 'Sent to parent',
    destination: 'Local / Chat',
    mayHaveSeen: true,
    mode: 'plan',
  });
  const preview = vi.fn<WorkerAttachmentPort['preview']>(() => review);
  const attach = vi.fn<WorkerAttachmentPort['attach']>(() => ({ ok: true }));
  const operator = { ...projection.operator, attachment: { preview, attach } };
  const activity = createDelegationsActivityPort({ operator, list: () => [], result, stop });
  return { row, review, preview, attach, stop, activity, projection, operator };
}
