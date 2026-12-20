import { readFileSync } from 'node:fs';
import { parseWorkflow } from '@relavium/core';
import { describe, expect, it } from 'vitest';
import { HELLO_WORKFLOW_YAML, runSample } from './sample-workflow.js';

describe('the built-in greeting', () => {
  it('ships the actual keyless tutorial', () => {
    expect(HELLO_WORKFLOW_YAML).toBe(
      readFileSync(new URL('../../../../site/hello.relavium.yaml', import.meta.url), 'utf8'),
    );
  });
  it('requires both values when downloaded and run outside the Home form', () => {
    expect(parseWorkflow(HELLO_WORKFLOW_YAML).workflow.inputs).toMatchObject([
      { name: 'who', required: true },
      { name: 'times', required: true, validation: { min: -999999, max: 999999 } },
    ]);
  });
  it.each([
    ['Ada', 0, 0],
    ['Ada', 3, 6],
    ['İpek', 3, 6],
    ['Ada', -0.25, -0.5],
    ["' + inputs.times + '", 4, 8],
  ] as const)('uses %s and %d only as data', async (who, times, count) => {
    expect(await runSample({ who, times }, new AbortController().signal)).toEqual({
      kind: 'completed',
      steps: ['start', 'greet', 'out'],
      greeting: `Hello, ${who}!`,
      count,
    });
  });
  it('fails closed for damaged data, a substitute or invalid inputs', async () => {
    const signal = new AbortController().signal;
    for (const source of ['', HELLO_WORKFLOW_YAML.replace('2 })', '5 })')])
      expect(await runSample({ who: 'Ada', times: 3 }, signal, source)).toEqual({
        kind: 'invalid',
      });
    expect(await runSample({ who: 'Ada', times: Infinity }, signal)).toEqual({ kind: 'invalid' });
  });
  it('checks cancellation before starting and while awaiting the sandbox', async () => {
    const ctrl = new AbortController();
    const started = runSample({ who: 'Ada', times: 3 }, ctrl.signal);
    ctrl.abort();
    expect(await started).toEqual({ kind: 'cancelled' });
    expect(await runSample({ who: 'Ada', times: 3 }, ctrl.signal)).toEqual({ kind: 'cancelled' });
  });
});
