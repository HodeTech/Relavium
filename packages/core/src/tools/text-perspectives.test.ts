import { describe, expect, it, vi } from 'vitest';
import type { AuxiliaryRequestInput, AuxiliaryRequestResult } from '../engine/agent-session.js';
import { createAbortController } from '../engine/execution-host.js';
import { createTextPerspectivesDelegate, TextPerspectivesArgs } from './text-perspectives.js';

const TEXT = 'Plan a community garden. Budget is small; volunteers can meet weekly.';
const result = (text: string): AuxiliaryRequestResult => ({
  kind: 'completed',
  stopReason: 'stop',
  content: [{ type: 'text', text }],
  text,
  usage: { input: 10, output: 2 },
});
const request = { perspectives: ['summary', 'questions', 'tradeoffs'] as const };
function args() {
  return TextPerspectivesArgs.parse(request);
}
function fixture(
  generate = vi.fn<(input: AuxiliaryRequestInput) => Promise<AuxiliaryRequestResult>>(),
  text = TEXT,
) {
  const onProgress = vi.fn();
  const controller = createAbortController();
  const delegate = createTextPerspectivesDelegate({
    text,
    model: 'fixture-model',
    generate,
    onProgress,
  });
  return { delegate, generate, onProgress, controller };
}

describe('bounded independent text perspectives', () => {
  it('uses closed distinct perspectives and rejects unrelated arguments', () => {
    expect(TextPerspectivesArgs.safeParse(request).success).toBe(true);
    for (const bad of [
      { perspectives: ['summary'] },
      { perspectives: ['summary', 'summary'] },
      { perspectives: ['summary', 'unknown'] },
      { perspectives: ['summary', 'questions'], input: 'other data' },
      { perspectives: ['summary', 'questions', 'clarity', 'tradeoffs'] },
    ])
      expect(TextPerspectivesArgs.safeParse(bad).success).toBe(false);
  });
  it('runs separate fixed requests on the same exact text, never sharing earlier responses', async () => {
    const f = fixture();
    f.generate
      .mockResolvedValueOnce(result('First assessment'))
      .mockResolvedValueOnce(result('Second assessment'))
      .mockResolvedValueOnce(result('Third assessment'));
    expect(await f.delegate?.(args(), f.controller.signal)).toEqual({
      status: 'completed',
      results: [
        { perspective: 'summary', status: 'completed', text: 'First assessment' },
        { perspective: 'questions', status: 'completed', text: 'Second assessment' },
        { perspective: 'tradeoffs', status: 'completed', text: 'Third assessment' },
      ],
    });
    expect(
      f.generate.mock.calls.map(([call]) => [
        call.prompt,
        call.model,
        call.user,
        call.maxOutputTokens,
      ]),
    ).toEqual(
      request.perspectives.map((perspective) => [
        'text-perspective',
        'fixture-model',
        JSON.stringify({ perspective, text: TEXT }),
        700,
      ]),
    );
    expect(f.onProgress.mock.calls).toHaveLength(8);
    expect(JSON.stringify(f.onProgress.mock.calls)).not.toContain(TEXT);
    expect(await f.delegate?.(args(), f.controller.signal)).toEqual({ status: 'already_used' });
    expect(f.generate).toHaveBeenCalledTimes(3);
  });
  it('keeps completed results and stops at budget refusal', async () => {
    const f = fixture();
    f.generate.mockResolvedValueOnce(result('First')).mockResolvedValueOnce({ kind: 'budget' });
    expect(await f.delegate?.(args(), f.controller.signal)).toEqual({
      status: 'partial',
      results: [
        { perspective: 'summary', status: 'completed', text: 'First' },
        { perspective: 'questions', status: 'unavailable' },
        { perspective: 'tradeoffs', status: 'not_started' },
      ],
    });
    expect(f.generate).toHaveBeenCalledTimes(2);
  });
  it('stops after cancellation, does not regard partial text as complete, and cannot be repeated', async () => {
    const f = fixture();
    f.generate.mockImplementationOnce(() => {
      f.controller.abort();
      return Promise.resolve(result('Late response'));
    });
    expect(await f.delegate?.(args(), f.controller.signal)).toEqual({
      status: 'cancelled',
      results: [
        { perspective: 'summary', status: 'cancelled' },
        { perspective: 'questions', status: 'not_started' },
        { perspective: 'tradeoffs', status: 'not_started' },
      ],
    });
    expect(f.generate).toHaveBeenCalledTimes(1);
  });
  it('refuses empty, oversized and recognized credential-shaped text before any work', () => {
    for (const input of [
      '',
      'a'.repeat(16_001),
      'https://example.invalid/?client_secret=synthetic-example',
    ]) {
      const f = fixture(undefined, input);
      expect(f.delegate).toBeUndefined();
      expect(f.generate).not.toHaveBeenCalled();
    }
  });
  it('propagates unexpected host and accounting failures without another call', async () => {
    const f = fixture();
    const error = new Error('accounting failed');
    f.generate.mockRejectedValueOnce(error);
    await expect(f.delegate?.(args(), f.controller.signal)).rejects.toBe(error);
    expect(f.generate).toHaveBeenCalledTimes(1);
  });
});
