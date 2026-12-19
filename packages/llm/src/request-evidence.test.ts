import { describe, expect, it, vi } from 'vitest';
import { requestEvidenceFields } from './adapters/request-evidence.js';
import { LlmRequestEvidenceSchema, ownRequestEvidenceFields } from './request-evidence.js';

describe('bounded optional terminal diagnostics', () => {
  it.each([
    { effort: 'upstream description', outputTokens: 12 },
    { effort: 'high', outputTokens: 0 },
    { effort: 'high', outputTokens: 1.5 },
    { effort: 'high', outputTokens: Number.MAX_SAFE_INTEGER + 1 },
    { effort: 'high', outputTokens: '4096' },
  ])('discards unsupported controls %#', (requestEvidence) => {
    expect(LlmRequestEvidenceSchema.safeParse(requestEvidence).success).toBe(false);
    expect(ownRequestEvidenceFields({ requestEvidence })).toEqual({});
  });

  it('copies only the closed controls, without evaluating custom diagnostics', () => {
    const read = vi.fn(() => 'high');
    const requestEvidence = { effort: 'off', outputTokens: 'omitted' };
    const extra = Object.defineProperty({ ...requestEvidence }, 'private', { get: read });
    expect(ownRequestEvidenceFields({ requestEvidence: extra })).toEqual({ requestEvidence });
    expect(
      ownRequestEvidenceFields(Object.defineProperty({}, 'requestEvidence', { get: read })),
    ).toEqual({});
    expect(
      ownRequestEvidenceFields({
        requestEvidence: Object.defineProperty(extra, 'effort', { get: read }),
      }),
    ).toEqual({});
    expect(read).not.toHaveBeenCalled();
    const revoked = Proxy.revocable(requestEvidence, {});
    revoked.revoke();
    expect(ownRequestEvidenceFields({ requestEvidence: revoked.proxy })).toEqual({});
  });
});

it('does not infer effort through a native override', () => {
  const req = { model: 'example', messages: [], reasoningEffort: 'high' as const };
  for (const key of [
    'thinking',
    'thinkingConfig',
    'reasoning',
    'reasoning_effort',
    'output_config',
  ])
    expect(requestEvidenceFields({ ...req, providerOptions: { [key]: {} } }, 123)).toEqual({});
  expect(requestEvidenceFields(req, 123, false)).toEqual({
    requestEvidence: { effort: 'omitted', outputTokens: 123 },
  });
});
