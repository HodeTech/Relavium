import { canonicalJson, type AbortSignalLike, type ErrorCode } from '@relavium/shared';
import type { CompositionPlan } from '../composition.js';
import { resolveAndValidateWorkflowInputs } from '../input-admission.js';
import type { NodeExecutor } from '../node-executor.js';
import { measureNodeOutput } from '../size-bounds.js';
import { cancelled, failed } from './scope.js';

export interface ChildInvocation {
  readonly rejoinOnly: boolean;
  readonly parentLane: import('../composition-lane.js').CompositionLane;
  readonly fence: import('@relavium/shared').RunFence;
  readonly parentRunId: string;
  readonly nodeId: string;
  readonly attempt: number;
  readonly plan: CompositionPlan;
  readonly inputs: Readonly<Record<string, unknown>>;
  readonly signal: AbortSignalLike;
}
export type ChildOutcome =
  | { readonly status: 'waiting'; readonly runId: string }
  | { readonly status: 'completed'; readonly outputs: ReadonlyMap<string, unknown> }
  | { readonly status: 'failed'; readonly code: ErrorCode }
  | { readonly status: 'cancelled' };
export interface CompositionHost {
  readonly plan: CompositionPlan;
  /** Persist the association once. Join the same attempt after recovery.
   * Only a bound terminal child can resolve a pending invocation. */
  readonly join: (request: ChildInvocation) => Promise<ChildOutcome>;
}

const refused = () =>
  failed('validation', 'Review the child workflow and its input and output mappings.', false);

export function createSubworkflowExecutor(host?: CompositionHost): NodeExecutor {
  return {
    async execute(ctx) {
      if (ctx.signal.aborted) return cancelled();
      const { config, id, ancestors } = ctx.vertex;
      const owner = ctx.scopedSpendOwner;
      if (
        !host ||
        owner?.kind !== 'run' ||
        !owner.id ||
        owner.runNodeId !== id ||
        config.kind !== 'subworkflow'
      )
        return refused();
      const child = host.plan.calls.find((item) => item.nodeId === id)?.child;
      const binding = host.plan.definition.workflow.nodes.find((item) => item.id === id);
      if (
        !child ||
        binding?.type !== 'subworkflow' ||
        canonicalJson(config.node) !== canonicalJson(binding)
      )
        return refused();
      const raw: Record<string, unknown> = { __proto__: null };
      for (const { input, from } of binding.input_mapping) {
        if ('input' in from) {
          if (ctx.secretInputNames.has(from.input) || !Object.hasOwn(ctx.inputs, from.input))
            return refused();
          raw[input] = ctx.inputs[from.input];
        } else {
          if (!ancestors.includes(from.node) || !ctx.runOutputs.has(from.node)) return refused();
          raw[input] = ctx.runOutputs.get(from.node);
        }
        if (raw[input] === undefined) return refused();
      }
      const bound = resolveAndValidateWorkflowInputs(child.definition, raw);
      if (
        !ctx.parentLane ||
        !ctx.parentFence ||
        !bound.ok ||
        measureNodeOutput(id, bound.inputs).breach
      )
        return refused();
      if (ctx.signal.aborted) return cancelled();
      let result: ChildOutcome;
      try {
        result = await host.join({
          parentLane: ctx.parentLane,
          fence: ctx.parentFence,
          rejoinOnly: ctx.rejoinChild === true,
          parentRunId: owner.id,
          nodeId: id,
          attempt: ctx.attemptNumber,
          plan: child,
          inputs: Object.freeze(bound.inputs),
          signal: ctx.signal,
        });
      } catch {
        return ctx.signal.aborted
          ? cancelled()
          : failed(
              'effect_needs_attention',
              'Child outcome unavailable. Check the linked run before continuing.',
              false,
            );
      }
      if (ctx.signal.aborted || result.status === 'cancelled') return cancelled();
      if (result.status === 'waiting') return { kind: 'waiting_child', runId: result.runId };
      if (result.status === 'failed')
        return failed(result.code, 'The linked child run failed.', false);
      const output: Record<string, unknown> = { __proto__: null };
      for (const item of binding.output_mapping) {
        const value = result.outputs.get(item.output);
        if (value === undefined) return refused();
        output[item.as] = value;
      }
      if (measureNodeOutput(id, output).breach) return refused();
      try {
        const copy: unknown = JSON.parse(canonicalJson(output));
        return { kind: 'completed', output: copy };
      } catch {
        return refused();
      }
    },
  };
}
