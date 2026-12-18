import { describe, expect, it } from 'vitest';
import { SessionMessageSchema } from './session.js';
import { SessionToolCallPartSchema, SessionToolResultPartSchema } from './session-content.js';
import { SessionNonToolContentPartSchema } from './content.js';
import {
  projectSessionHistory,
  resumableMessageSequences,
  resumableTurnBoundarySequences,
} from './session-history.js';
import { z } from 'zod';
import { DELEGATION_DELIVERY_MAX_CHARS } from './delegation.js';
import { SessionEvidenceInputSchema } from './session-origin.js';

const scope = {
  audience: 'a'.repeat(32),
  reuse: 'live-parent',
  retention: 'local',
  export: 'omit',
};
const frame = {
  source: 'worker-result',
  assignment: '1'.repeat(32),
  revision: 1,
  scope,
  excerpt: 'an inert report',
  clipped: false,
};
const input = { type: 'session_evidence', version: 1, purpose: 'automatic', frames: [frame] };
const answer = { type: 'session_derivative', version: 1, purpose: 'answer', scope, body: 'answer' };
const instruction = {
  type: 'session_instruction',
  version: 1,
  instruction: '[Delegated worker result]',
};

function row(sequenceNumber: number, role: string, ...content: unknown[]) {
  return {
    id: 'row-' + String(sequenceNumber),
    sessionId: 'turn-source',
    sequenceNumber,
    role,
    content,
    timestamp: '2026-12-18T00:00:00.000Z',
  };
}

describe('origin in session content', () => {
  it('keeps even an empty answer structural while an old reader rejects each protected body', () => {
    const legacy = z.union([
      SessionNonToolContentPartSchema,
      SessionToolCallPartSchema,
      SessionToolResultPartSchema,
    ]);
    for (const part of [input, answer, instruction])
      expect(legacy.safeParse(part).success).toBe(false);
    const messages = [
      row(0, 'user', input),
      row(1, 'assistant', { ...answer, body: '' }),
      row(2, 'user', instruction),
      row(3, 'assistant', answer),
    ].map((m) => SessionMessageSchema.parse(m));
    expect(projectSessionHistory(messages).turns).toHaveLength(2);
    expect(resumableMessageSequences(messages)).toEqual([0, 2, 3]);
    expect(resumableTurnBoundarySequences(messages)).toEqual([1, 3]);
  });
  it('rejects mismatched roles, unbound summaries and a second ordinary text copy', () => {
    for (const message of [
      row(0, 'assistant', input),
      row(0, 'system', instruction),
      row(0, 'user', answer),
      row(0, 'system', { ...answer, purpose: 'summary' }),
      row(0, 'user', input, { type: 'text', text: 'fallback' }),
      row(1, 'assistant', answer, { type: 'text', text: 'fallback' }),
    ])
      expect(SessionMessageSchema.safeParse(message).success).toBe(false);
  });
  it('binds each reviewed excerpt to its assignment, audience, use, revision and retention', () => {
    const attach = { ...input, purpose: 'attachment', instruction: 'compare' };
    const other = { ...frame, assignment: '2'.repeat(32) };
    expect(
      SessionEvidenceInputSchema.safeParse({ ...attach, frames: [frame, other] }).success,
    ).toBe(true);
    for (const body of [
      { ...input, version: 2 },
      { ...input, instruction: 'unexpected' },
      { ...attach, instruction: ' ' },
      { ...attach, frames: [] },
      { ...attach, frames: [frame, frame] },
      ...[
        { ...other, revision: -1 },
        { ...other, scope: undefined },
        { ...other, liveHandle: 'unexpected' },
        { ...other, source: 'worker-question' },
        { ...other, scope: { ...scope, audience: 'b'.repeat(32) } },
        { ...other, scope: { ...scope, export: undefined } },
        { ...other, scope: { ...scope, retention: 'none' } },
        { ...other, excerpt: 'x'.repeat(DELEGATION_DELIVERY_MAX_CHARS) },
      ].map((candidate) => ({ ...attach, frames: [frame, candidate] })),
    ])
      expect(SessionEvidenceInputSchema.safeParse(body).success).toBe(false);
  });
});
