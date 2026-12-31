import { expect } from 'vitest';
import {
  detectAndParse,
  previewWorkflow,
  procedureDraft,
  reviewProcedure,
  suppliedExamples,
} from '@relavium/authoring';
import { parseWorkflow } from '@relavium/core';
import type { RunEvent } from '@relavium/shared';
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
    expect(steps.toSorted()).toEqual(plan.graph.steps.map((step) => step.id).toSorted());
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
