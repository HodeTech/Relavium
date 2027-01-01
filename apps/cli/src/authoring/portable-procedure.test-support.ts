import { copyFileSync, mkdirSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { rehearseProcedure } from './procedure-rehearsal.js';
import { expect } from 'vitest';
import {
  detectAndParse,
  previewWorkflow,
  procedureDraft,
  reviewProcedure,
  suppliedExamples,
} from '@relavium/authoring';
import {
  createExpressionSandbox,
  createInMemoryHost,
  createStandardNodeExecutor,
  parseWorkflow,
  WorkflowEngine,
} from '@relavium/core';
import { readingCases } from './reading-pairs.test-support.js';
import { compareCodeUnits, type RunEvent } from '@relavium/shared';
import { draftFromParsed, draftDestination, saveDraft } from './draft.js';
import { openProcedure, planCaseSave } from './procedure-store.js';

// Release journey 6. The operator narrowed the question to supplied
// counts. Neither prior release inputs nor any dynamic choices travel.
export async function publishPortableComparison(
  options: { cwd: string; home: string },
  id: string,
) {
  const cases = suppliedExamples('compare', id);
  const source = procedureDraft(cases, id);
  const preview = reviewProcedure(source, cases);
  const draft = draftFromParsed(
    detectAndParse(source, 'procedure', 'review.relavium.yaml'),
    false,
    options,
  );
  expect(draft).toMatchObject({
    content: source,
    slug: id,
    generated: false,
    routes: [],
    tools: [],
  });
  const signal = new AbortController().signal;
  const saved = await saveDraft(draft, draftDestination(draft, options), options, signal);
  expect(openProcedure(options, id, false).source).toBe(source);
  await planCaseSave(options, id, source, cases).publish(signal);
  const file = openProcedure(options, id, true);
  expect(file.current()).toBe(true);
  expect(file.cases).toBe(cases);
  expect(file.source).toBe(source);
  expect(file.path).toBe(saved.identity.artifact.path);
  const definition = parseWorkflow(file.source);
  const compare = (inputs: Readonly<Record<string, string>>) => {
    const keys = new Set(Object.keys(inputs));
    const before = previewWorkflow(preview.definition, keys);
    const parsed = previewWorkflow(definition, keys);
    expect(parsed).toEqual(before);
    expect(parsed).toMatchObject({
      workflow: id,
      context: 0,
      hasModels: false,
      calls: [],
      waits: [],
      extra: 0,
    });
    return parsed;
  };
  const missing = { ar: '13', bl: '18', br: '12', cl: '4', cr: '7' };
  const baseline = { ...missing, al: '13' };
  const changed = { ...missing, al: '11' };
  expect(
    compare(missing)
      .inputs.filter((input) => input.source === 'missing')
      .map((input) => input.name),
  ).toEqual(['al']);
  const validate = (events: readonly RunEvent[], variant: boolean) => {
    const plan = compare(variant ? changed : baseline);
    expect(plan.inputs.every((input) => input.source === 'supplied')).toBe(true);
    const steps = events.flatMap((e) => (e.type === 'node:started' ? [e.nodeId] : []));
    expect(steps.toSorted(compareCodeUnits)).toEqual(
      plan.graph.steps.map((step) => step.id).toSorted(compareCodeUnits),
    );
    expect(events.at(-1)).toMatchObject({
      type: 'run:completed',
      outputs: {
        answer: {
          unit: 'count',
          direction: [variant ? -1 : 0, 1, -1],
          sources: [
            { label: 'al', value: variant ? 11 : 13 },
            { label: 'ar', value: 13 },
            { label: 'bl', value: 18 },
            { label: 'br', value: 12 },
            { label: 'cl', value: 4 },
            { label: 'cr', value: 7 },
          ],
        },
      },
    });
  };
  return {
    saved,
    workflow: file.path,
    expectedSourceDigest: saved.digest,
    expectedArtifactIdentity: saved.identity,
    missing,
    baseline,
    changed,
    validate,
  };
}

export async function reopenPortableComparison(
  root: string,
  slug: string,
  file: string,
  sibling: string,
) {
  const signal = new AbortController().signal;
  const cases = suppliedExamples('compare', slug);
  const source = procedureDraft(cases, slug);
  const fresh = { cwd: join(root, 'clean'), home: join(root, 'empty') };
  const dir = join(fresh.cwd, '.relavium', 'workflows');
  mkdirSync(dir, { recursive: true });
  mkdirSync(fresh.home);
  const first = join(dir, slug + '.relavium.yaml');
  const second = join(dir, slug + '.relavium.cases.json');
  copyFileSync(file, first);
  copyFileSync(sibling, second);
  const pair = openProcedure(fresh, slug, true);
  expect(pair.current()).toBe(true);
  if (!pair.cases) throw new Error('Missing comparison');
  for (let trial = 0; trial < 5; trial++) {
    for (const [index, { values, direction }] of readingCases.entries()) {
      const destination = join(root, 'repeat-' + trial + '-' + index);
      const options = { cwd: join(destination, 'project'), home: join(destination, 'home') };
      const outside = join(options.cwd, '.relavium', 'workflows');
      mkdirSync(outside, { recursive: true });
      mkdirSync(options.home);
      copyFileSync(file, join(outside, slug + '.relavium.yaml'));
      copyFileSync(sibling, join(outside, slug + '.relavium.cases.json'));
      const reopened = openProcedure(options, slug, true);
      expect(reopened.source).toBe(source);
      expect(reopened.cases).toBe(cases);
      const engine = new WorkflowEngine({
        host: createInMemoryHost(),
        executor: createStandardNodeExecutor({ sandbox: await createExpressionSandbox() }),
      });
      const handle = engine.start({ workflow: parseWorkflow(reopened.source), inputs: values });
      const events: RunEvent[] = [];
      for await (const event of handle.events) events.push(event);
      expect(await handle.depart()).toMatchObject({ kind: 'closed' });
      expect(events.some((event) => event.type.startsWith('agent:'))).toBe(false);
      const end = events.at(-1);
      if (end?.type !== 'run:completed') throw new Error('Fresh workflow failed');
      expect(end.totalCostMicrocents).toBe(0);
      expect(end.outputs['answer']).toEqual({
        unit: 'count',
        direction,
        sources: Object.entries(values).map(([label, value]) => ({ label, value })),
      });
      expect(reopened.current()).toBe(true);
      expect(readdirSync(options.home)).toEqual([]);
    }
  }
  const original = await rehearseProcedure(pair.source, pair.cases, signal);
  expect(original.complete).toBe(true);
  expect(original.results).toHaveLength(14);
  expect(
    original.results.filter((r) => r.id.startsWith('omit-') && r.steps.length === 0),
  ).toHaveLength(6);
  const { definition } = reviewProcedure(pair.source, pair.cases);
  const graph = definition.workflow;
  const reordered = {
    ...graph,
    inputs: [...(graph.inputs ?? [])].reverse(),
    nodes: [...graph.nodes].reverse(),
    edges: [...graph.edges].reverse(),
  };
  const emit = (workflow: unknown) => JSON.stringify({ ...definition, workflow });
  const change = (id: string, from: string, to: string) =>
    emit({
      ...graph,
      nodes: graph.nodes.map((node) => {
        if (node.id !== id || node.type !== 'transform') return node;
        expect(node.transform).toContain(from);
        return { ...node, transform: node.transform.replace(from, to) };
      }),
    });
  await expect(
    rehearseProcedure(change('bl', 'inputs.bl', 'inputs.br'), pair.cases, signal),
  ).rejects.toThrow(/Independent origin unproved at bl/u);
  const faulty = await rehearseProcedure(
    change('check', ' > ', ' < '),
    pair.cases,
    signal,
    undefined,
    original,
  );
  expect(faulty.complete).toBe(false);
  expect(faulty.results.find((r) => r.id === 'change-al')).toMatchObject({ state: 'failed' });
  const reverse = await rehearseProcedure(emit(reordered), pair.cases, signal);
  expect(reverse.complete).toBe(true);
  expect(reverse.candidate).not.toBe(original.candidate);
  for (const [index, result] of reverse.results.entries()) {
    expect(result.id).toBe(original.results[index]?.id);
    if (!result.id.startsWith('omit-')) expect(result.outputs?.has('answer')).toBe(true);
    expect(result.outputs?.get('answer')).toEqual(original.results[index]?.outputs?.get('answer'));
  }
  const missing = withoutSubstitute(definition);
  await expect(rehearseProcedure(missing, pair.cases, signal)).rejects.toThrow(
    /Remove external context/u,
  );
  const lost = pair.source.replace('merge_strategy: concat', 'merge_strategy: first');
  expect(lost).not.toBe(pair.source);
  await expect(rehearseProcedure(lost, pair.cases, signal)).rejects.toThrow(/join/u);
  const changed = pair.cases.replace('"expected":[0,1,0]', '"expected":[0,0,0]');
  expect(changed).not.toBe(pair.cases);
  await expect(
    rehearseProcedure(pair.source, changed, signal, undefined, original),
  ).rejects.toThrow();
  expect(pair.current()).toBe(true);
  expect(readFileSync(first, 'utf8')).toBe(source);
  expect(readFileSync(second, 'utf8')).toBe(cases);
  expect(readdirSync(fresh.home)).toEqual([]);
  expect(readdirSync(dir)).toHaveLength(2);
}

export function withoutSubstitute(definition: ReturnType<typeof reviewProcedure>['definition']) {
  const graph = definition.workflow;
  return JSON.stringify({
    ...definition,
    workflow: {
      ...graph,
      agents: [
        {
          id: 'external',
          provider: 'anthropic',
          model: 'claude-sonnet-4-6',
          system_prompt: 'Live reviewer',
        },
      ],
      nodes: graph.nodes.map((node) =>
        node.id === 'bl'
          ? {
              id: 'bl',
              type: 'agent',
              agent_ref: 'external',
              prompt_template: 'Review {{inputs.bl}}',
            }
          : node,
      ),
    },
  });
}
