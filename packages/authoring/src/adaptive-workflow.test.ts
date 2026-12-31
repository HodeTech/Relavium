import { describe, it, expect } from 'vitest';
import {
  fixedProjectWorkflow,
  adaptiveJobDocument,
  type AdaptiveOccurrence,
  detectAndParse,
  serializeAuthored,
  validateGeneratedArtifact,
} from './index.js';

export const job: AdaptiveOccurrence = {
  provider: 'anthropic',
  model: 'claude-sonnet-4-6',
  effort: 'low',
  assignment: {
    id: 'review',
    role: 'review',
    instruction: 'private briefing',
    reason: 'private motivation',
    tools: ['read_file'],
    inputs: [{ id: 'item', path: 'private.txt', kind: 'file' }],
    dependsOn: ['scout'],
    covers: ['quality'],
    optional: false,
    choice: { key: 'inherit' },
  },
};
describe('one read-only project assignment', () => {
  it('round-trips only the capability, never the brief, live choice or report', () => {
    const yaml = adaptiveJobDocument(job);
    expect(yaml).not.toMatch(/private|inherit|one call at a time/u);
    expect(yaml).not.toContain('Batch independent reads');
    expect(yaml).toContain('Reserve a request for the report.');
    const parsed = detectAndParse(yaml, 'proposal', 'project.relavium.yaml');
    expect(() => validateGeneratedArtifact(parsed)).not.toThrow();
    expect(serializeAuthored(parsed)).toBe(yaml);
    expect(parsed.definition).toMatchObject({
      workflow: {
        agents: [{ model: job.model, reasoning_effort: 'low', tools: ['read_file'] }],
        inputs: [{ name: 'packet', type: 'string' }],
      },
    });
  });
  it('never supplies project tools to synthesis', () => {
    expect(() =>
      adaptiveJobDocument({ ...job, assignment: { ...job.assignment, role: 'synthesis' } }),
    ).toThrow();
  });
});

describe('fixed project snapshot', () => {
  it('preserves portable roles, dependencies and efforts with no live text', () => {
    const inputs = [{ id: 'workspace', path: '.', kind: 'directory' as const }];
    const scout = {
      ...job,
      assignment: {
        ...job.assignment,
        id: 'scout',
        role: 'scout' as const,
        inputs,
        tools: ['list_directory' as const],
        dependsOn: [],
      },
    };
    const review = {
      ...job,
      assignment: { ...job.assignment, inputs, tools: ['list_directory' as const] },
    };
    const synthesis: AdaptiveOccurrence = {
      ...job,
      assignment: {
        ...job.assignment,
        id: 'join',
        role: 'synthesis',
        inputs: [],
        tools: [],
        dependsOn: ['review'],
      },
    };
    for (const assignment of [
      { ...review.assignment, choice: { key: 'choice-' + 'a'.repeat(32) } },
      { ...review.assignment, choice: { key: 'inherit', effort: 'high' as const } },
      { ...review.assignment, optional: true },
      { ...review.assignment, dependsOn: ['missing'] },
      { ...review.assignment, dependsOn: ['scout', 'scout'] },
      { ...review.assignment, tools: [] },
      { ...review.assignment, tools: ['read_file' as const] },
      { ...review.assignment, tools: ['list_directory' as const, 'list_directory' as const] },
    ]) {
      expect(() => fixedProjectWorkflow('example', [scout, { ...review, assignment }])).toThrow(
        /requires live workflow controls/u,
      );
    }
    expect(() =>
      fixedProjectWorkflow('example', [
        scout,
        review,
        {
          ...synthesis,
          assignment: { ...synthesis.assignment, inputs: job.assignment.inputs },
        },
      ]),
    ).toThrow(/requires live workflow controls/u);
    const verify: AdaptiveOccurrence = {
      ...review,
      assignment: {
        ...review.assignment,
        id: 'second',
        role: 'verify',
        tools: ['list_directory', 'read_file'],
      },
    };
    const complete: AdaptiveOccurrence = {
      ...synthesis,
      assignment: { ...synthesis.assignment, dependsOn: ['second', 'review'] },
    };
    for (const items of [
      [scout, review, verify, synthesis],
      [scout, { ...synthesis, assignment: { ...synthesis.assignment, dependsOn: ['scout'] } }],
      [
        scout,
        review,
        synthesis,
        { ...synthesis, assignment: { ...synthesis.assignment, id: 'again' } },
      ],
    ])
      expect(() => fixedProjectWorkflow('example', items)).toThrow(
        /requires live workflow controls/u,
      );
    const joined = fixedProjectWorkflow('example', [scout, review, verify, complete]);
    expect(joined).toContain('read_file');
    expect(joined.indexOf('run.outputs["task-3"].report')).toBeGreaterThan(-1);
    expect(joined.indexOf('run.outputs["task-2"].report')).toBeGreaterThan(
      joined.indexOf('run.outputs["task-3"].report'),
    );
    const yaml = fixedProjectWorkflow('example', [scout, review]);
    expect(yaml).toContain('timeout_ms: 900000');
    expect(yaml).toContain('run.outputs["task-1"].report');
    expect(yaml).not.toMatch(/private|inherit|workspace|adaptive-/u);
    expect(detectAndParse(yaml, 'test', 'fixed.relavium.yaml').kind).toBe('workflow');
    expect(() =>
      fixedProjectWorkflow('example', [scout, review], {
        catalog: () => undefined,
        routeStatus: () => 'ambiguous',
        unwired: [],
      }),
    ).toThrow('Resolve the selected model and limits before saving.');
    expect(() => fixedProjectWorkflow('example', [scout, job])).toThrow();
    expect(() =>
      fixedProjectWorkflow('example', [
        scout,
        {
          ...review,
          assignment: { ...review.assignment, continueFrom: { id: 'scout', attempt: 1 } },
        },
      ]),
    ).toThrow();
  });
});

it.each(['read_file', 'list_directory', 'find_files', 'search_files'] as const)(
  'generates inspection guidance only for %s',
  (tool) => {
    const kind = tool === 'read_file' ? 'file' : 'directory';
    const yaml = adaptiveJobDocument({
      ...job,
      assignment: {
        ...job.assignment,
        tools: [tool],
        inputs: [{ id: 'item', kind, path: kind === 'file' ? 'README.md' : '.' }],
      },
    });
    const parsed = detectAndParse(yaml, 'proposal', 'project.relavium.yaml');
    if (parsed.kind !== 'workflow') throw new Error('Expected workflow');
    const agent = parsed.definition.workflow.agents?.[0];
    if (!agent || '$ref' in agent) throw new Error('Expected an inline assignment');
    expect(agent.tools).toEqual([tool]);
    for (const name of ['read_file', 'list_directory', 'find_files', 'search_files']) {
      expect(agent.system_prompt?.includes(name)).toBe(tool === name);
    }
  },
);
