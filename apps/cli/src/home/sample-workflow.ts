import { observeStream } from '../diagnostics/stream.js';
import {
  createDispatchingNodeExecutor,
  createExpressionSandbox,
  createInMemoryHost,
  createInputNodeExecutor,
  createOutputNodeExecutor,
  createTransformNodeExecutor,
  parseWorkflow,
  WorkflowEngine,
} from '@relavium/core';
import { z } from 'zod';

// Application data, deliberately independent of cwd, Home and the project catalog.
// The website smoke test compares this exact literal to the published example.
export const HELLO_WORKFLOW_YAML = `schema_version: '1.0'
workflow:
  id: hello-pipeline
  name: Hello pipeline
  inputs:
    - { name: who, type: string, required: true }
    - { name: times, type: number, required: true, validation: { min: -999999, max: 999999 } }
  nodes:
    - { id: start, type: input }
    - {
        id: greet,
        type: transform,
        transform: "({ greeting: 'Hello, ' + (inputs.who.trim() || 'world') + '!', count: inputs.times * 2 })",
      }
    - { id: out, type: output }
  edges:
    - { from: start, to: greet }
    - { from: greet, to: out }
`;

const output = z.object({ out: z.object({ greeting: z.string(), count: z.number().finite() }) });
const inputs = z
  .object({ who: z.string().trim().min(1).max(24), times: z.number().min(-999999).max(999999) })
  .strict();
export type SampleInputs = z.infer<typeof inputs>;

export type SampleRun =
  | { kind: 'completed'; greeting: string; count: number; steps: readonly string[] }
  | { kind: 'cancelled' | 'failed' | 'invalid' | 'timeout' };

export async function runSample(
  values: SampleInputs,
  signal: AbortSignal,
  source: string = HELLO_WORKFLOW_YAML,
): Promise<SampleRun> {
  if (signal.aborted) return { kind: 'cancelled' };
  const data = inputs.safeParse(values);
  // Never admit a second workflow, even another parseable transform.
  if (!data.success || source !== HELLO_WORKFLOW_YAML) return { kind: 'invalid' };
  let handle: ReturnType<WorkflowEngine['start']>;
  try {
    const parsed = parseWorkflow(source);
    const spec = parsed.workflow;
    if (
      spec.nodes.map((n) => n.type).join() !== 'input,transform,output' ||
      spec.agents ||
      spec.context ||
      spec.tools ||
      spec.trigger
    )
      return { kind: 'invalid' };
    const sandbox = await createExpressionSandbox();
    if (signal.aborted) return { kind: 'cancelled' };
    const engine = new WorkflowEngine({
      host: createInMemoryHost(),
      executor: createDispatchingNodeExecutor({
        input: createInputNodeExecutor(),
        transform: createTransformNodeExecutor({ sandbox }),
        output: createOutputNodeExecutor(),
      }),
    });
    handle = engine.start({
      workflow: { ...parsed, workflow: { ...spec, timeout_ms: 10000 } },
      inputs: data.data,
    });
  } catch {
    return { kind: 'failed' };
  }
  const stop = () => handle.cancel();
  signal.addEventListener('abort', stop, { once: true });
  const steps: string[] = [];
  let result: SampleRun = { kind: 'failed' };
  try {
    if (signal.aborted) stop();
    const observe = observeStream(handle);
    const projectEvent = (event: import('@relavium/shared').RunEvent) => {
      if (event.runId === handle.runId) observe?.(event);
      if (event.type === 'node:completed') steps.push(event.nodeId);
      if (event.type === 'run:timeout') result = { kind: 'timeout' };
      if (event.type === 'run:completed') {
        const parsed = output.safeParse(event.outputs);
        if (parsed.success && steps.join() === 'start,greet,out')
          result = { kind: 'completed', ...parsed.data.out, steps };
      }
    };
    for await (const event of handle.events) projectEvent(event);
  } catch {
    stop();
    result = { kind: 'failed' };
  } finally {
    signal.removeEventListener('abort', stop);
    await joinSample(handle);
  }
  return signal.aborted ? { kind: 'cancelled' } : result;
}

// A cleanup failure belongs to the host. Never offer a second launch over it.
async function joinSample(handle: ReturnType<WorkflowEngine['start']>): Promise<void> {
  const departure = await handle.depart();
  if (departure.kind !== 'closed') throw new Error('Sample cleanup did not finish.');
}
