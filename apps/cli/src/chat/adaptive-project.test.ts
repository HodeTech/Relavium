import { z } from 'zod';
import {
  comparisonRoute,
  pairFile,
  pairSource,
  pairCases,
  pairReader,
} from './coordination-pairs.test-support.js';
import { assignmentPacket } from './adaptive-report.js';
import { AdaptiveEvidence } from './adaptive-evidence.js';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DelegationTree } from '../delegation/host.js';
import { runInlineWorkflow } from './inline-workflow.js';
import { scriptedResolver, stop, textTurn } from './test-support.js';
import { describe, expect, it, vi } from 'vitest';
import { ADAPTIVE_LIMITS, AdaptiveOperationSchema, type AdaptivePlan } from '@relavium/shared';
import { AgentRetention } from '../delegation/agent-retention.js';
import { WorkerChoices } from '../delegation/worker-choices.js';
import { LiveEvidence } from './live-evidence.js';
import { AdaptiveProject, type ProjectOptions } from './adaptive-project.js';
import { ProjectMemory } from './adaptive-memory.js';

const root = { model: 'parent', provider: 'openai' };
const inherit = { key: 'inherit' };
const plan: AdaptivePlan = {
  goal: 'Assess project',
  required: [{ id: 'quality', deliverable: 'Look for defects' }],
  scout: {
    instruction: 'Read this folder',
    reason: 'Discovery',
    choice: inherit,
    tools: ['list_directory'],
    inputs: [{ id: 'folder', kind: 'directory', path: 'docs' }],
  },
  reviewers: [inherit],
};
const start = { action: 'start' as const, operation: 'begin', plan };
it('only recommends batching for multiple inputs on a parallel route', () => {
  const packet = (parallel?: boolean, inputs = plan.scout.inputs) =>
    assignmentPacket(
      {
        assignment: {
          ...plan.scout,
          id: 'scout',
          role: 'scout',
          inputs,
          dependsOn: [],
          covers: [],
          optional: false,
        },
        revision: 1,
        attempt: 1,
      },
      plan,
      new Map(),
      [],
      undefined,
      false,
      parallel,
    );
  const inputs = [...plan.scout.inputs, { kind: 'directory' as const, id: 'src', path: 'src' }];
  expect(packet(undefined, inputs)).toContain('one tool call per response');
  expect(packet(false, inputs)).not.toContain('Batch independent reads');
  expect(packet(true)).not.toContain('Batch independent reads');
  expect(packet(true, inputs)).toContain('Batch independent reads');
});

function setup(
  options: Partial<ProjectOptions> = {},
  permission: 'task' | 'chat' | 'discover' = 'chat',
) {
  const live = new LiveEvidence(
    options.root ?? root,
    () => true,
    () => {},
  );
  const choices = new WorkerChoices({
    parent: options.root ?? root,
    current: () => true,
    parentCurrent: () => true,
    mode: () => 'ask',
    capped: () => false,
    catalog: {
      load: () => ({
        entries: [options.root?.model ?? 'parent', 'one', 'two'].map((modelId) => ({
          modelId,
          provider: options.root?.provider ?? 'openai',
          alias: modelId,
          displayName: modelId,
          available: true,
          priceKnown: false,
          pricingSource: 'none' as const,
          deprecated: false,
          toolsQualified: true,
        })),
        refreshedAt: undefined,
      }),
      captureConnection: () => () => true,
      captureWorkerAccount: () => Promise.resolve(() => true),
    },
    review: async (card) => {
      const selected = card.options.map((_, i) => i);
      if (permission !== 'discover') await card.prepare?.(selected);
      card.decision(selected, permission);
      return true;
    },
  });
  const turn = {};
  choices.beginTurn(turn);
  const key = async (purpose: 'workflow' | 'synthesis' | 'worker', query: string) => {
    const answer = await choices.browse(
      { purpose, query, review: true, tools: purpose !== 'synthesis' },
      1,
      turn,
    );
    if (!('models' in answer) || !answer.models[0]) throw new Error('No option');
    const choice = answer.models[0].choice;
    live.protect([{ source: 'model-discovery', id: choice, revision: 1 }]);
    return { key: choice };
  };
  const admit = vi.fn(() => true);
  const release = vi.fn();
  const retention = new AgentRetention();
  const abort = vi.fn();
  const execute = vi.fn<ProjectOptions['execute']>(async (_job, signal) => {
    if (!signal.aborted)
      await new Promise<void>((done) =>
        signal.addEventListener('abort', () => done(), { once: true }),
      );
    return { status: 'refused', reason: 'Cancelled' };
  });
  const project = new AdaptiveProject({
    live,
    root,
    choices,
    tools: ['list_directory', 'read_file'],
    execute,
    slots: { admit, release, retention },
    current: () => true,
    intent: 'run',
    brief: 'Run an adaptive workflow',
    review: () => Promise.resolve(true),
    update: () => {},
    interrupt: abort,
    ...options,
  });
  return { project, live, choices, key, abort, execute, admit, release, retention };
}
describe('activity and recipient ownership', () => {
  it.each([
    { role: 'review', brief: 'No review with two.' },
    { role: 'review', brief: 'Avoid reviews with two.' },
    { role: 'review', brief: 'Do not use reviews by two.' },
    { role: 'scout', brief: 'two ile projeyi incelemeyin.' },
    { role: 'scout', brief: 'two modeli olmasın.' },
    { role: 'synthesis', brief: 'two ajanıyla sentezlemeyin.' },
    { role: 'synthesis', brief: 'two ile sentez yapmayın.' },
  ])('checks negative role constraints before admission · $brief', async ({ brief, role }) => {
    const review = vi.fn<ProjectOptions['review']>(() => Promise.resolve(true));
    const { project, key, execute } = setup({ brief, intent: 'review', review });
    try {
      for (const model of ['two', 'one']) {
        const choice = await key(role === 'synthesis' ? 'synthesis' : 'workflow', model);
        const assignment =
          role === 'scout'
            ? { scout: { ...plan.scout, choice } }
            : role === 'review'
              ? { reviewers: [choice] }
              : { synthesis: choice };
        const result = await project.run(
          { ...start, operation: model, plan: { ...plan, ...assignment } },
          undefined,
        );
        if (model === 'two') {
          expect(result.status).toBe('refused');
          expect(review).not.toHaveBeenCalled();
          expect(execute).not.toHaveBeenCalled();
        } else {
          expect(result.status, result.reason).toBe('ok');
          expect(review).toHaveBeenCalledOnce();
          await vi.waitFor(() => expect(execute).toHaveBeenCalledOnce());
        }
      }
    } finally {
      await project.close();
    }
  });
  it.each([
    'Do not use two for synthesis.',
    'Sentez için two kullanma.',
    'Do not synthesize with two.',
    'Do not use the two model for synthesis.',
    "two'yu son model olarak kullanma.",
  ])('refuses a denied recipient before consent or dispatch (%s)', async (instruction) => {
    const review = vi.fn<ProjectOptions['review']>(() => Promise.resolve(true));
    const { project, execute, key } = setup({
      intent: 'review',
      review,
      brief: 'Run a project review. ' + instruction,
    });
    try {
      const synthesis = await key('synthesis', 'two');
      const reply = await project.run({ ...start, plan: { ...plan, synthesis } }, undefined);
      expect(reply.status, reply.reason).toBe('refused');
      expect(review).not.toHaveBeenCalled();
      expect(execute).not.toHaveBeenCalled();
    } finally {
      await project.close();
    }
  });
  it('offers a valid first discovery repair and waits for separate consent before retrying', async () => {
    const review = vi
      .fn<ProjectOptions['review']>()
      .mockResolvedValueOnce(true)
      .mockResolvedValue(false);
    const { project, execute } = setup({ review });
    execute.mockResolvedValueOnce({ status: 'failed', reason: 'Report unavailable' });
    try {
      await project.run(start, undefined);
      await vi.waitFor(() => expect(project.view.observation.jobs[0]?.state).toBe('failed'));
      const { run, revision } = project.view.observation;
      const result = await project.run(
        { action: 'observe', run, base: revision, after: 0, operation: 'inspect', waitMs: 0 },
        undefined,
      );
      const example = z
        .object({ example: z.object({ adaptive: AdaptiveOperationSchema }) })
        .parse(result.information);
      const repair = example.example.adaptive;
      expect(repair).toMatchObject({
        action: 'repair',
        id: 'scout',
        run,
        base: revision,
        attempt: 1,
      });
      expect(review).toHaveBeenCalledOnce();
      const declined = await project.run(repair, undefined);
      expect(review).toHaveBeenCalledTimes(2);
      expect(declined.status).toBe('refused');
      const observed = await project.run(
        { action: 'observe', run, base: revision, after: 0, operation: 'again', waitMs: 0 },
        undefined,
      );
      expect(observed.status).toBe('ok');
      expect(observed.information).not.toHaveProperty('example');
      const repeat = await project.run({ ...repair, operation: 'repeat' }, undefined);
      expect(repeat.status).toBe('refused');
      expect(repeat.reason).toContain('declined');
      expect(review).toHaveBeenCalledTimes(2);
      expect(execute).toHaveBeenCalledOnce();
    } finally {
      await project.close();
    }
  });
  it.each([0x7f, 0x9b])('refuses control %i in a reviewer question', async (code) => {
    const { project, execute } = setup();
    execute.mockResolvedValue({
      status: 'completed',
      workflowId: 'review',
      outputs: {
        result: { question: 'clarify', detail: 'Need' + String.fromCharCode(code) + 'direction' },
      },
      summary: [
        {
          nodeId: 'inspect',
          status: 'completed',
          evidence: {
            stage: 'generation',
            send: 'received',
            stopReason: 'stop',
            delivery: 'structured',
          },
        },
      ],
      costMicrocents: 1,
      tokens: { input: 1, output: 1 },
      durationMs: 1,
      note: 'done',
    });
    try {
      await project.run(start, undefined);
      await vi.waitFor(() => expect(project.view.observation.jobs[0]?.state).toBe('failed'));
      expect(project.view.observation.jobs[0]?.reason).toMatch(/Report unavailable/u);
      expect(project.view.questions).toEqual([]);
    } finally {
      await project.close();
    }
  });
  it.each(['match', 'wrong scout', 'wrong synthesis', 'qualifiers', 'Turkish', 'Turkish mismatch'])(
    'checks explicit role assignments before the scope review (%s)',
    async (mode) => {
      const review = vi.fn<ProjectOptions['review']>(() => Promise.resolve(true));
      const { project, execute, key } = setup({
        intent: 'review',
        review,
        brief: mode.startsWith('Turkish')
          ? 'One ile projeyi keşfet. Bulguları bir Two ajanıyla birleştir.'
          : mode === 'qualifiers'
            ? 'Run an adaptive project review with high effort.'
            : 'Run an adaptive project review with one for the scout and two for synthesis.',
      });
      try {
        const choice = await key('workflow', mode === 'wrong scout' ? 'two' : 'one');
        const synthesis = await key(
          'synthesis',
          mode === 'wrong synthesis' || mode === 'Turkish mismatch' ? 'one' : 'two',
        );
        const reply = await project.run(
          { ...start, plan: { ...plan, scout: { ...plan.scout, choice }, synthesis } },
          undefined,
        );
        if (mode === 'match' || mode === 'qualifiers' || mode === 'Turkish') {
          expect(reply.status, reply.reason).toBe('ok');
          expect(review).toHaveBeenCalledOnce();
          await vi.waitFor(() => expect(execute).toHaveBeenCalledOnce());
        } else {
          expect(reply.status).toBe('refused');
          expect(review).not.toHaveBeenCalled();
          expect(execute).not.toHaveBeenCalled();
        }
      } finally {
        await project.close();
      }
    },
  );

  it.each([
    { scope: 'two independent reviewers', model: 'parent' },
    { scope: 'two independent reviewers', model: 'two' },
    ...['at most two independent reviewers', 'exactly two reviewers', 'up to 2 agents'].flatMap(
      (scope) => [undefined, 'parent', 'two'].map((model) => ({ scope, model })),
    ),
    { scope: 'no file changes', model: 'parent' },
    { scope: 'no file changes', model: 'two' },
    { scope: 'no writes', model: undefined },
    { scope: 'no writes', model: 'parent' },
  ])('applies the reviewer requirement after $scope ($model)', async ({ scope, model }) => {
    const review = vi.fn<ProjectOptions['review']>(() => Promise.resolve(true));
    const { project, execute } = setup({
      intent: 'review',
      brief:
        'Run a read-only adaptive project review with ' +
        scope +
        '.' +
        (model
          ? scope === 'two independent reviewers'
            ? ' Use ' + model + ' for reviews.'
            : ' Reviews by ' + model + '.'
          : ''),
      review,
    });
    try {
      const reply = await project.run(start, undefined);
      if (!model || model === 'parent') {
        expect(reply.status, reply.reason).toBe('ok');
        expect(review).toHaveBeenCalledOnce();
        await vi.waitFor(() => expect(execute).toHaveBeenCalledOnce());
      } else {
        expect(reply.status).toBe('refused');
        expect(review).not.toHaveBeenCalled();
        expect(execute).not.toHaveBeenCalled();
      }
    } finally {
      await project.close();
    }
  });
  it.each([
    ['with no synthesis', 'excluded'],
    ['Use two for synthesis. No synthesis', 'excluded'],
    ['with no final model', 'excluded'],
    ['Skip the final synthesis', 'excluded'],
    ['without a separate synthesis', 'excluded'],
    ['No file changes. Reconcile the reports', 'required'],
    ['with no changes before synthesis', 'required'],
    ['Use two for synthesis', 'required'],
    ['with no file changes', 'optional'],
    ['with exactly two agents', 'optional'],
  ])('applies the requested final step at admission · %s', async (clause, policy) => {
    for (const include of [false, true]) {
      const review = vi.fn<ProjectOptions['review']>(() => Promise.resolve(true));
      const { project, execute, key } = setup({
        intent: 'review',
        brief: 'Run an adaptive project review. ' + clause + '.',
        review,
      });
      try {
        expect(project.finalRole).toBe(policy);
        const request = include
          ? { ...start, plan: { ...plan, synthesis: await key('synthesis', 'two') } }
          : start;
        const result = await project.run(request, undefined);
        if ((include && policy === 'excluded') || (!include && policy === 'required')) {
          expect(result.status).toBe('refused');
          expect(review).not.toHaveBeenCalled();
          expect(execute).not.toHaveBeenCalled();
        } else {
          expect(result.status, result.reason).toBe('ok');
          expect(review).toHaveBeenCalledOnce();
          await vi.waitFor(() => expect(execute).toHaveBeenCalledOnce());
        }
      } finally {
        await project.close();
      }
    }
  });
  it.each(['Combine the findings.', 'No synthesis.', 'Show the review plan.'])(
    'previews only matching final roles without dispatch · %s',
    async (clause) => {
      for (const include of [true, false]) {
        const { project, execute, key } = setup({
          intent: 'preview',
          brief: 'Preview an adaptive project review. ' + clause,
        });
        try {
          const reply = await project.run(
            {
              action: 'preview',
              operation: 'preview',
              plan: include ? { ...plan, synthesis: await key('synthesis', 'two') } : plan,
            },
            undefined,
          );
          const allowed = include ? clause !== 'No synthesis.' : clause !== 'Combine the findings.';
          expect(reply.status, reply.reason).toBe(allowed ? 'ok' : 'refused');
          if (allowed) expect(reply.information).toEqual({ preview: true, started: false });
          expect(project.started).toBe(false);
          expect(execute).not.toHaveBeenCalled();
        } finally {
          await project.close();
        }
      }
    },
  );
  it('checks a closed workflow grant independently of retained account identity', async () => {
    const source = setup({}, 'task');
    const selected = await source.key('workflow', 'one');
    const route = source.choices.admit(selected, 'workflow', true, {});
    if ('reason' in route) throw new Error(route.reason);
    const context = {
      route,
      history: [],
      sources: [],
      current: source.choices.retained([selected.key], route),
      assignment: {
        ...plan.scout,
        id: 'reviewer',
        role: 'review' as const,
        dependsOn: [],
        optional: false,
        covers: [],
      },
    };
    const memory = new ProjectMemory(source.retention);
    memory.add('original', { brief: 'Review', contexts: [context] });
    expect(memory.actions('original')?.select('reviewer', 'follow')).toBe(true);
    route.releaseReturn();
    expect(context.current()).toBe(true);
    expect(route.valid()).toBe(false);
    expect(memory.consume('Follow up: Recheck')).toEqual({ kind: 'expired' });
    expect(memory.actions('original')?.reviewers[0]?.available).toBe(false);
    const { project, execute } = setup({
      choices: source.choices,
      selected: {
        kind: 'follow',
        context,
        owned: () => true,
        finish: () => {},
        instruction: 'Review',
        independent: false,
      },
    });
    try {
      expect((await project.run({ action: 'follow', operation: 'begin' }, undefined)).status).toBe(
        'refused',
      );
      expect(execute).not.toHaveBeenCalled();
    } finally {
      memory.close();
      await project.close();
      await source.project.close();
    }
  });
  it.each([false, true])(
    'records invocation evidence before classifying a local failure (%s)',
    async (invoked) => {
      const { project, execute } = setup();
      execute.mockImplementationOnce((job) => {
        if (invoked) job.adaptive.attempts.invoked?.();
        return Promise.reject(new Error('private error'));
      });
      try {
        await project.run(start, undefined);
        await vi.waitFor(() =>
          expect(project.view.usage[0]).toMatchObject({
            requests: invoked ? 1 : 0,
            effort: invoked ? 'unknown' : 'unsent',
          }),
        );
        expect(project.view.observation.jobs[0]?.state).toBe(invoked ? 'unknown' : 'failed');
        expect(project.view.usage[0]?.reason?.includes('provider usage')).toBe(invoked);
        expect(JSON.stringify(project.view)).not.toContain('private error');
      } finally {
        await project.close();
      }
    },
  );
  it('cancels an active follow-up when a contributing scout permission is withdrawn', async () => {
    const source = setup();
    const choices = source.choices;
    const scout = await source.key('workflow', 'one');
    const alternative = await source.key('workflow', 'two');
    const route = choices.admit(inherit, 'workflow', true, {});
    if ('reason' in route) throw new Error(route.reason);
    const finish = vi.fn();
    const review = vi.fn<ProjectOptions['review']>(() => Promise.resolve(true));
    const { project, execute, abort, release, live } = setup({
      review,
      choices,
      selected: {
        kind: 'follow',
        independent: false,
        instruction: 'Review the directory again.',
        owned: () => true,
        finish,
        context: {
          route,
          history: [],
          sources: [],
          current: choices.retained([scout.key], route),
          assignment: {
            ...plan.scout,
            id: 'reviewer',
            role: 'review',
            dependsOn: [],
            optional: false,
            covers: [],
          },
        },
      },
    });
    try {
      live.protect([{ source: 'model-discovery', id: scout.key, revision: 1 }]);
      expect(alternative.key).not.toBe(scout.key);
      const follow = project.run({ action: 'follow', operation: 'follow' }, undefined);
      await vi.waitFor(() => expect(execute).toHaveBeenCalledOnce());
      expect(review.mock.calls[0]?.[0].lines.join(' ')).toContain('Comparison only');
      const withdraw = (model: string) =>
        choices.actions
          .inspect()
          .find((row) => row.title.includes(model))
          ?.withdraw();
      expect(withdraw('two')).toBe(true);
      expect(abort).not.toHaveBeenCalled();
      expect(withdraw('one')).toBe(true);
      expect(abort).toHaveBeenCalledOnce();
      expect(execute.mock.calls[0]?.[1].aborted).toBe(true);
      await follow;
    } finally {
      await project.close();
      await source.project.close();
    }
    expect(release).toHaveBeenCalledOnce();
    expect(finish).toHaveBeenCalledExactlyOnceWith(false);
  });
  it.each(['one', 'two'])('stops the root and pending call on withdrawal of %s', async (name) => {
    const { project, key, abort, choices, execute, release } = setup();
    try {
      const first = await key('workflow', 'one');
      const final = await key('synthesis', 'two');
      const reply = await project.run(
        { ...start, plan: { ...plan, scout: { ...plan.scout, choice: first }, synthesis: final } },
        undefined,
      );
      expect(reply.status, reply.reason).toBe('ok');
      await vi.waitFor(() => expect(execute).toHaveBeenCalledOnce());
      const entry = choices.actions.inspect().find((a) => a.title.includes(name));
      expect(entry?.withdraw()).toBe(true);
      expect(execute.mock.calls[0]?.[1].aborted).toBe(true);
      expect(abort).toHaveBeenCalledOnce();
    } finally {
      await project.close();
    }
    expect(release).toHaveBeenCalledOnce();
  });
  it.each(['task', 'chat'] as const)(
    'keeps %s synthesis comparisons separate from recipients',
    async (permission) => {
      const review = vi.fn<ProjectOptions['review']>(() => Promise.resolve(true));
      const { project, key, execute, choices, abort } = setup({ review }, permission);
      try {
        const synthesis = await key('synthesis', 'one');
        await key('synthesis', 'two');
        const reply = await project.run({ ...start, plan: { ...plan, synthesis } }, undefined);
        expect(reply.status, reply.reason).toBe('ok');
        const lines = review.mock.calls[0]?.[0].lines ?? [];
        expect(lines.filter((line) => line.startsWith('Comparison only'))).toEqual([
          expect.stringContaining('two'),
        ]);
        await vi.waitFor(() => expect(execute).toHaveBeenCalledOnce());
        const entries = choices.actions.inspect();
        if (permission === 'task') {
          expect(entries.find((entry) => entry.title.includes('one'))?.details).toContain(
            'Project workflow · revision 1',
          );
          expect(entries.find((entry) => entry.title.includes('two'))?.details).toContain(
            'Unclaimed',
          );
        }
        expect(entries.find((entry) => entry.title.includes('two'))?.withdraw()).toBe(true);
        expect(execute.mock.calls[0]?.[1].aborted).toBe(true);
        expect(abort).toHaveBeenCalledOnce();
      } finally {
        await project.close();
      }
    },
  );
  it('declining a comparison keeps even the inherited root unsent', async () => {
    const review = vi.fn<ProjectOptions['review']>(() => Promise.resolve(false));
    const { project, key, execute } = setup({ review });
    try {
      await key('synthesis', 'two');
      const input = { id: 'root', kind: 'directory' as const, path: '.' };
      const reply = await project.run(
        { ...start, plan: { ...plan, scout: { ...plan.scout, inputs: [input] } } },
        undefined,
      );
      expect(reply.status).toBe('refused');
      expect(review.mock.calls[0]?.[0].lines.join(' ')).toContain('Comparison only');
      expect(execute).not.toHaveBeenCalled();
    } finally {
      await project.close();
    }
  });
  it.each(['workflow', 'worker'] as const)(
    'keeps discovery-only %s details out of assignments',
    async (purpose) => {
      const { project, key, execute } = setup({}, 'discover');
      try {
        await key(purpose, 'one');
        expect((await project.run(start, undefined)).status).toBe('refused');
        expect(execute).not.toHaveBeenCalled();
      } finally {
        await project.close();
      }
    },
  );
  it('cannot silently narrow a project review to an empty subdirectory', async () => {
    const review = vi.fn(() => Promise.resolve(false));
    const { project, execute } = setup({ review });
    try {
      expect((await project.run(start, undefined)).status).toBe('refused');
      expect(review).toHaveBeenCalledOnce();
      expect(execute).not.toHaveBeenCalled();
    } finally {
      await project.close();
    }
  });
  it('does not spend another start mandate after a refusal', async () => {
    const { project, key, execute } = setup({ review: () => Promise.resolve(false) });
    try {
      const choice = await key('workflow', 'one');
      expect(
        (
          await project.run(
            { ...start, plan: { ...plan, scout: { ...plan.scout, choice } } },
            undefined,
          )
        ).status,
      ).toBe('refused');
      expect(project.open()).toBe(false);
      expect((await project.run({ ...start, operation: 'replace' }, undefined)).status).toBe(
        'refused',
      );
      expect(execute).not.toHaveBeenCalled();
    } finally {
      await project.close();
    }
  });
  it.each(['resume', 'direction', 'cancel'])(
    'parks an unchanged planner pause until %s',
    async (event) => {
      const { project, admit, execute } = setup();
      try {
        admit.mockReturnValue(false);
        const initial = await project.run(start, undefined);
        const state = initial.observation;
        if (!state) throw new Error(initial.reason);
        const target = { run: state.run, base: state.revision };
        const paused = await project.run(
          { ...target, action: 'pause', operation: 'pause' },
          undefined,
        );
        expect(paused.information).toMatchObject({ example: { adaptive: { action: 'resume' } } });
        await project.attempts.ready?.();
        expect(project.attempts.reserve({}, root.provider, root.model, undefined)).toBe(true);
        const observed = await project.run(
          {
            ...target,
            action: 'observe',
            operation: 'read',
            after: project.view.observation.sequence,
            waitMs: 0,
          },
          undefined,
        );
        expect(observed.observation?.status).toBe('paused');
        const next = vi.fn<(result: 'ready' | 'stopped') => void>();
        const ready = project.attempts.ready?.().then(
          () => next('ready'),
          () => next('stopped'),
        );
        // A parked planner synchronously installs its observation wait.
        await new Promise<void>((resolve) => setImmediate(resolve));
        expect(next).not.toHaveBeenCalled();
        expect(project.attempts.reserve({}, root.provider, root.model, undefined)).toBe(false);
        if (event === 'resume') expect(project.pause(false)).toBe(true);
        else if (event === 'direction')
          expect(project.guidance('scout')?.submit('Verify the file list')).toBe(true);
        else project.stop();
        await ready;
        expect(next).toHaveBeenCalledExactlyOnceWith(event === 'cancel' ? 'stopped' : 'ready');
        expect(execute).not.toHaveBeenCalled();
      } finally {
        await project.close();
      }
    },
  );
  it('waits for shared capacity, protects an operator pause and drains once', async () => {
    const { project, admit, execute, release } = setup();
    try {
      admit.mockReturnValue(false);
      const initial = await project.run(start, undefined);
      const state = initial.observation;
      if (!state) throw new Error(initial.reason);
      const target = { run: state.run, base: state.revision };
      const seen = vi.fn();
      const controller = new AbortController();
      const observe = vi.spyOn(controller.signal, 'addEventListener');
      const waiting = project
        .run(
          { ...target, action: 'observe', after: state.sequence, operation: 'wait', waitMs: 3000 },
          controller.signal,
        )
        .then(seen);
      // The first listener stops the operation. The second wakes the observation wait.
      await vi.waitFor(() => expect(observe).toHaveBeenCalledTimes(2));
      expect(seen).not.toHaveBeenCalled();
      expect(project.pause(true)).toBe(true);
      await waiting;
      expect(
        (await project.run({ ...target, action: 'resume', operation: 'override' }, undefined))
          .status,
      ).toBe('refused');
      expect(project.view.observation.status).toBe('paused');
      admit.mockReturnValue(true);
      expect(project.pause(false)).toBe(true);
      await vi.waitFor(() => expect(execute).toHaveBeenCalledOnce());
      const guard = execute.mock.calls[0]?.[0].adaptive.attempts;
      expect(project.pause(true)).toBe(true);
      expect(guard?.current()).toBe(false);
      const boundary = vi.fn();
      const next = guard?.ready?.().then(boundary);
      await Promise.resolve();
      expect(boundary).not.toHaveBeenCalled();
      project.pause(false);
      await next;
      expect(boundary).toHaveBeenCalledOnce();
      expect(guard?.current()).toBe(true);
    } finally {
      await project.close();
    }
    expect(release).toHaveBeenCalledOnce();
  });
  it.each(['manual release', 'completed follow-up'])(
    'does not revive a sibling after %s and eviction',
    (mode) => {
      const { choices, retention, project } = setup();
      const route = choices.admit(inherit, 'workflow', true, {});
      if ('reason' in route) throw new Error(route.reason);
      const memory = new ProjectMemory(retention);
      expect(memory.consume('Follow up: a regular chat')).toBeUndefined();
      memory.add('entry', {
        brief: 'Review',
        contexts: ['a', 'b'].map((id) => ({
          assignment: {
            ...plan.scout,
            id,
            role: 'review',
            optional: false,
            covers: [],
            dependsOn: [],
          },
          history: [],
          sources: [],
          route,
          current: () => true,
        })),
      });
      expect(memory.actions('entry')?.select('a', 'follow')).toBe(true);
      const active = memory.consume('Follow up: keep reviewing');
      if (active?.kind !== 'follow') throw new Error('No active review');
      expect(retention.usage.held).toBe(1);
      for (let i = 0; i < 8; i++)
        memory.add('other-' + String(i), { brief: 'Other', contexts: [] });
      expect(memory.hasRecord('entry')).toBe(true);
      expect(memory.hasRecord('other-0')).toBe(false);
      expect(memory.hasRecord('other-7')).toBe(true);
      expect(retention.usage.held).toBe(1);
      for (let i = 0; i < 16; i++) retention.park({}, 0, () => {});
      expect(active.owned()).toBe(true);
      expect(memory.actions('entry')?.select('a', 'follow')).toBe(false);
      active.finish();
      active.finish();
      expect(retention.usage.held).toBe(0);
      expect(active.owned()).toBe(false);
      expect(memory.actions('entry')?.select('a', 'follow')).toBe(true);
      if (mode === 'manual release')
        expect(
          memory
            .actions('entry')
            ?.reviewers.find((r) => r.id === 'a')
            ?.release?.(),
        ).toBe(true);
      else {
        const next = memory.consume('Follow up: long accepted assignment');
        if (next?.kind !== 'follow') throw new Error('Missing retry');
        next.finish(true);
        next.finish();
      }
      expect(memory.actions('entry')?.select('a', 'follow')).toBe(false);
      expect(retention.usage.held).toBe(0);
      expect(memory.actions('entry')?.select('b', 'follow')).toBe(false);
      for (let i = 0; i < 16; i++) retention.park({}, 0, () => {});
      expect(memory.actions('entry')?.reviewers).toEqual([]);
      expect(memory.consume('Follow up: check again')).toEqual(
        mode === 'manual release' ? { kind: 'expired' } : undefined,
      );
      memory.close();
      return project.close();
    },
  );
});

it('checks retained evidence once per Activity projection and again on later use', () => {
  const current = vi.fn(() => true);
  const memory = new ProjectMemory(new AgentRetention());
  memory.add('project', {
    brief: 'Inspect',
    fixed: { yaml: 'plan', current },
    contexts: [],
    results: ['a', 'b'].map((job) => ({
      job,
      revision: 1,
      attempt: 1,
      text: 'complete',
      sources: [],
      current,
    })),
  });
  const group = memory.actions('project');
  expect(group?.results).toHaveLength(2);
  expect(group?.fixed).toBe(true);
  expect(current).toHaveBeenCalledOnce();
  current.mockReturnValue(false);
  expect(group?.select('', 'save')).toBe(false);
  expect(memory.actions('project')).toMatchObject({
    results: [],
    fixed: false,
    fixedIssue: 'stale',
  });
  expect(current).toHaveBeenCalledTimes(3);
  memory.close();
});

it('interrupts root ownership even during an unanswered planning call', async () => {
  const { project, abort } = setup({ durationMs: 15 });
  try {
    await vi.waitFor(() => expect(abort).toHaveBeenCalledOnce());
    expect(project.view.observation.status).toBe('interrupted');
    expect(project.attempts.current()).toBe(false);
  } finally {
    await project.close();
  }
  expect(abort).toHaveBeenCalledOnce();
});
it('shows amounts without explicit coverage as unverified in live and settled Activity', async () => {
  const { createInlineWorkflowActivity } = await import('./inline-activity.js');
  const { createDelegationsActivityPort } = await import('../home/hosted-activity.js');
  const { reportRig, settleWork } = await import('../popups/report.test-support.js');
  const store = createInlineWorkflowActivity({ now: Date.now });
  const { project } = setup();
  const activity = createDelegationsActivityPort(
    {
      list: () => [],
      result: () => ({ status: 'refused', reason: 'Unavailable' }),
      stop: () => false,
    },
    store,
  );
  try {
    await project.run(start, undefined);
    const view = project.view;
    const projection = vi.spyOn(project, 'view', 'get').mockReturnValue({
      ...view,
      usage: [
        {
          id: 'scout',
          attempt: 1,
          effort: 'unknown',
          recipient: 'parent',
          requests: 1,
          cost: 47,
          tokens: { input: 1, output: 1 },
        },
      ],
    });
    try {
      store.start({
        id: 'p',
        workflowId: 'Project review',
        startedAt: Date.now(),
        stop: () => project.stop(),
      });
      for (const terminal of [false, true]) {
        store.project?.('p', project, terminal);
        expect(store.detail('p')).toMatchObject({ costComplete: false, usageComplete: false });
        const rig = reportRig({ turn: !terminal });
        rig.open({ activity }, { kind: 'activity' });
        rig.show();
        await settleWork();
        rig.clock.advance(2200);
        rig.press('', { return: true });
        rig.show();
        await settleWork();
        expect(rig.words().replace(/\s+/gu, ' ')).toContain('total unverified');
        for (let i = 0; i < 3; i++) rig.press('', { escape: true });
      }
    } finally {
      projection.mockRestore();
    }
  } finally {
    await project.close();
  }
});
it('distinguishes a live project pause from completion in the workflow list and preview', async () => {
  const { createInlineWorkflowActivity } = await import('./inline-activity.js');
  const { createDelegationsActivityPort } = await import('../home/hosted-activity.js');
  const { reportRig, settleWork } = await import('../popups/report.test-support.js');
  const store = createInlineWorkflowActivity({ now: Date.now });
  const { project, admit } = setup({ update: () => store.project?.('live', project, false) });
  const rig = reportRig({ turn: true });
  const selected = () => {
    const list = rig.content();
    if (list.kind !== 'list') throw new Error('Missing workflows');
    return { lead: list.lead, row: list.rows.find((item) => item.id === 'inline:live') };
  };
  try {
    admit.mockReturnValue(false);
    store.start({
      id: 'live',
      workflowId: 'Project review',
      startedAt: Date.now(),
      stop: () => project.stop(),
    });
    await project.run(start, undefined);
    expect(project.pause(true)).toBe(true);
    rig.open({ activity: createDelegationsActivityPort(undefined, store) }, { kind: 'activity' });
    rig.show();
    await settleWork();
    expect(selected().lead).toContain('1 paused');
    expect(selected().row?.tail).toMatchObject({ status: 'paused', words: 'paused' });
    expect(selected().row?.effect).toContain('paused ·');
    expect(selected().row?.effect).toContain('Cost pending');
    expect(selected().row?.controls?.some((control) => control.key === 's')).toBe(true);
    expect(project.pause(false)).toBe(true);
    await settleWork();
    expect(selected().row?.tail).toMatchObject({ status: 'running', words: 'running' });
    expect(selected().lead).toContain('1 running');
  } finally {
    await project.close();
  }
});

it('requires the complete guidance review on the live activity surface', async () => {
  const { reportLinesFit } = await import('../popups/frame-model.js');
  const { createInlineWorkflowActivity } = await import('./inline-activity.js');
  const { createDelegationsActivityPort } = await import('../home/hosted-activity.js');
  const { reportRig, settleWork } = await import('../popups/report.test-support.js');
  const store = createInlineWorkflowActivity({ now: Date.now });
  const activity = createDelegationsActivityPort(
    {
      list: () => [],
      result: () => ({ status: 'refused', reason: 'Unavailable' }),
      stop: () => false,
    },
    store,
  );
  const { project, execute } = setup({ update: () => store.project?.('live', project, false) });
  const rig = reportRig({ turn: true });
  const paint = async () => {
    rig.show();
    await settleWork();
    rig.clock.advance(2200);
  };
  try {
    store.start({
      id: 'live',
      workflowId: 'Project review',
      startedAt: Date.now(),
      stop: () => project.stop(),
    });
    const initial = await project.run(start, undefined);
    await vi.waitFor(() => expect(execute).toHaveBeenCalledOnce());
    rig.open({ activity }, { kind: 'activity' });
    await paint();
    rig.press('', { return: true });
    await paint();
    expect(rig.words()).toContain('scout · running');
    expect(rig.words()).toContain('Deadline');
    expect(rig.words()).toContain('Recipient');
    execute.mock.calls[0]?.[0].adaptive.attempts.invoked?.();
    await paint();
    expect(rig.words()).toContain('1 request with planning');
    rig.press('', { escape: true });
    await paint();
    expect(rig.words()).toContain('Guide scout');
    rig.press('', { downArrow: true });
    rig.press('', { downArrow: true });
    await paint();
    rig.press('', { return: true });
    await paint();
    expect(rig.words()).toContain('Guide scout');
    const guidance = 'Please checkpoint ' + '確認'.repeat(55) + ' here';
    rig.host.paste(guidance);
    await paint();
    rig.press('', { return: true });
    await paint();
    expect(rig.words()).toContain('Please checkpoint');
    const content = rig.content();
    if (content.kind !== 'report') throw new Error('Missing review.');
    expect(reportLinesFit(content.lines, 66)).toBe(true);
    const visible = content.lines.join(' ').replace(/\s+/gu, ' ');
    expect(visible).toContain(
      'Planner at the next update. A new attempt on this task can also receive the text.',
    );
    expect(visible).toContain('This does not start another call or change sent content.');
    expect(visible).toContain('here');
    expect(rig.words()).toContain('parent');
    const state = initial.observation;
    if (!state) throw new Error('No start');
    const read = (operation: string) =>
      project.run(
        { action: 'observe', run: state.run, base: state.revision, after: 0, operation, waitMs: 0 },
        undefined,
      );
    expect(JSON.stringify(await read('before'))).not.toContain('Please checkpoint');
    const woken = vi.fn();
    const waiting = project.attempts.ready?.().then(woken);
    project.attempts.invoked?.();
    await new Promise<void>((resolve) => setImmediate(resolve));
    expect(woken).not.toHaveBeenCalled();
    rig.press('', { return: true });
    await paint();
    rig.press('y', { ctrl: true });
    await waiting;
    expect(woken).toHaveBeenCalledOnce();
    await paint();
    expect(JSON.stringify(await read('after'))).toContain(guidance);
    const inspect = await project.run(
      { action: 'lookup', page: 1, operation: 'lookup' },
      undefined,
    );
    expect(inspect.information).toMatchObject({
      contexts: [{ role: 'scout', state: 'running', eligible: false }],
    });
    expect(JSON.stringify(inspect)).not.toContain('Please checkpoint');
    expect(JSON.stringify(await read('seen'))).not.toContain('Please checkpoint');
    expect(execute.mock.calls[0]?.[0].inputs['packet']).not.toContain('Please checkpoint');
  } finally {
    await project.close();
  }
});
it('retains pinned reports at the record limit and admits a replacement only after release', () => {
  const retention = new AgentRetention();
  const memory = new ProjectMemory(retention);
  const record = {
    brief: 'Remember',
    contexts: [],
    results: [
      { job: 'worker', revision: 1, attempt: 1, text: 'Facts', sources: [], current: () => true },
    ],
  };
  const holds = Array.from({ length: 8 }, (_, i) => {
    const id = String(i);
    memory.add(id, record);
    const key = memory.actions(id)?.results[0]?.id;
    const unpin = key && memory.pin(key, 1);
    if (!key || !unpin) throw new Error('Expected pinned report');
    return { id, key, unpin };
  });
  memory.add('0', record);
  memory.add('later', record);
  expect(memory.hasRecord('later')).toBe(false);
  expect(retention.usage.held).toBe(8);
  for (const { key } of holds) expect(memory.result(key, 1)?.text).toBe('Facts');
  holds[2]?.unpin();
  memory.add('new', record);
  expect(memory.hasRecord('new')).toBe(true);
  for (const { id, unpin } of holds) {
    expect(memory.hasRecord(id)).toBe(id !== '2');
    unpin();
  }
  memory.close();
  expect(retention.usage).toMatchObject({ held: 0, idle: 0 });
});
it('keeps a pinned report through idle pressure and expires its unpinned row', async () => {
  const retention = new AgentRetention();
  const memory = new ProjectMemory(retention);
  memory.add('entry', {
    brief: 'old brief',
    fixed: { yaml: 'scope', current: () => true },
    contexts: [],
    results: [
      { job: 'review', revision: 1, attempt: 1, text: 'Report', sources: [], current: () => true },
    ],
  });
  const id = memory.actions('entry')?.results[0]?.id;
  if (!id) throw new Error('Missing result');
  const release = memory.pin(id, 1);
  expect(release).toBeDefined();
  for (let i = 0; i < 16; i++) retention.park({}, 0, () => {});
  expect(await memory.fresh(id, 1)).toBe(true);
  expect(memory.actions('entry')).toMatchObject({ brief: '', fixed: false, fixedIssue: 'expired' });
  expect(memory.actions('entry')?.select('', 'save')).toBe(false);
  release?.();
  expect(memory.result(id, 1)).toBeUndefined();
  expect(retention.usage.held).toBe(0);
});

function scheduling(
  large?: 'question' | 'report' | 'kind' | 'linked' | 'empty',
  concurrency = 2,
  route?: typeof comparisonRoute,
) {
  const home = realpathSync(mkdtempSync(join(tmpdir(), 'adaptive-scheduling-')));
  const workspaceDir = join(home, 'project');
  mkdirSync(join(workspaceDir, 'docs'), { recursive: true });
  if (large !== 'empty') writeFileSync(join(workspaceDir, 'docs', 'file'), 'note');
  const tree = new DelegationTree(concurrency);
  const retain = vi.fn<NonNullable<ProjectOptions['retain']>>();
  const review = vi.fn<ProjectOptions['review']>(() => Promise.resolve(true));
  const { project, choices } = setup({
    review,
    ...(route ? { root: route } : {}),
    slots: tree,
    retain,
    execute: (job, signal) => execute(job, signal),
  });
  const execute = vi.fn<ProjectOptions['execute']>(async (job) => {
    const packet = String(job.inputs['packet']);
    const scope = z.object({ jobId: z.string() }).parse(JSON.parse(packet)).jobId;
    const result =
      scope === 'target' && (large === 'question' || large === 'linked')
        ? { question: 'clarify', detail: 'Need direction' }
        : packet.includes('"jobId":"scout"')
          ? {
              examined: ['folder'],
              areas:
                large === 'empty'
                  ? []
                  : [
                      {
                        input: 'folder',
                        detail: large === 'kind' ? 'Review docs/file for accuracy.' : 'docs',
                      },
                    ],
              uncertainty: [],
            }
          : {
              scope,
              examined: ['folder'],
              conclusion: {
                kind: 'no-findings',
                basis:
                  (large === 'question' || large === 'report') && scope !== 'target'
                    ? 'Reviewed directory. '.repeat(1170)
                    : 'Checked the listing.',
              },
              uncertainty: [],
              omissions: [],
            };
    const file = large === 'linked' || (large === 'kind' && scope === 'reviewer');
    return runInlineWorkflow({
      ...job,
      providers: scriptedResolver(
        [
          [
            { type: 'tool_call_start', name: file ? 'read_file' : 'list_directory', id: 'list' },
            {
              type: 'tool_call_delta',
              id: 'list',
              argsJsonDelta: file ? '{"path":"docs/file"}' : '{"path":"docs"}',
            },
            { type: 'tool_call_end', id: 'list' },
            stop('tool_use'),
          ],
          textTurn(JSON.stringify(result)),
        ],
        route?.provider ?? 'openai',
      ),
      homeDir: home,
      workspaceDir,
      fsScopeTier: 'sandboxed',
      parentSpentMicrocents: () => 0,
      parentTools: ['list_directory', 'read_file'],
    });
  });
  const task = (id: string) => ({
    ...plan.scout,
    id,
    role: 'review' as const,
    dependsOn: ['scout'],
    covers: ['quality'],
  });
  const send = async (args: object) => {
    const { run, revision } = project.view.observation;
    const reply = await project.run(
      AdaptiveOperationSchema.parse({ run, base: revision, ...args }),
      undefined,
    );
    project.attempts.confirmed?.([reply]);
    return reply;
  };
  const revise = (operation: string, tasks: object[]) =>
    send({ action: 'revise', operation, reason: 'Review directory', tasks });
  const settled = async (id: string) => {
    await vi.waitFor(
      () =>
        expect(project.view.observation.jobs.find((job) => job.id === id)).toMatchObject({
          state: 'usable',
        }),
      { timeout: 4000 },
    );
  };
  const begin = async (observe = true) => {
    const opened = await project.run(start, undefined);
    expect(opened.status, opened.reason).toBe('ok');
    await settled('scout');
    if (observe) await send({ action: 'observe', operation: 'discover', after: 0, waitMs: 0 });
  };
  return {
    choices,
    review,
    retain,
    workspaceDir,
    tree,
    project,
    execute,
    send,
    task,
    revise,
    begin,
    settled,
    close: async () => {
      await project.close();
      rmSync(home, { recursive: true, force: true });
    },
  };
}

it.each([
  { capacity: 1, goals: 3, wave: 1 },
  { capacity: 3, goals: 1, wave: 1 },
  { capacity: 8, goals: 6, wave: 4 },
  { capacity: 0, goals: 2, wave: 2 },
])(
  'sizes an optional first wave by open outcomes and live capacity · $capacity/$goals',
  async ({ capacity, goals, wave }) => {
    const { project, execute, send, settled, tree, close } = scheduling(undefined, capacity);
    try {
      const required = Array.from({ length: goals }, (_, i) => ({
        id: 'goal' + i,
        deliverable: 'Check item ' + i,
      }));
      await project.run({ ...start, plan: { ...plan, required } }, undefined);
      await settled('scout');
      const observe = () => send({ action: 'observe', operation: 'check', after: 0, waitMs: 0 });
      expect((await observe()).information).toMatchObject({
        coordination: {
          firstWaveIfIndependent: wave,
          nextReviewBudget: { workerRequests: 27, oneReadRepairIncluded: true },
          reviewJobs: 0,
          usable: 0,
          confirmedEarlier: 0,
        },
      });
      expect(tree.active).toBe(0);
      expect(execute).toHaveBeenCalledTimes(1);
    } finally {
      await close();
    }
  },
);

it.each([
  { synthesis: true, wave: 1 },
  { synthesis: false, wave: 2 },
])(
  'leaves room for separate completions and repair after 26 operations · synthesis $synthesis',
  async ({ synthesis, wave }) => {
    const { project, execute, send, settled, tree, close } = scheduling(undefined, 4);
    try {
      const required = Array.from({ length: 4 }, (_, i) => ({
        id: 'goal' + i,
        deliverable: 'Check item ' + i,
      }));
      const planner = () => {
        expect(project.attempts.reserve({}, root.provider, root.model, undefined)).toBe(true);
        project.attempts.invoked?.();
      };
      planner();
      const opened = await project.run(
        {
          ...start,
          plan: { ...plan, required, ...(synthesis ? { synthesis: inherit } : {}) },
        },
        undefined,
      );
      expect(opened.status, opened.reason).toBe('ok');
      await settled('scout');
      for (let i = 0; i < 24; i++) {
        planner();
        const lookup = await project.run(
          { action: 'lookup', operation: 'look' + i, page: 1 },
          undefined,
        );
        expect(lookup.status).toBe('ok');
      }
      planner();
      const observed = await send({
        action: 'observe',
        operation: 'discover',
        after: 0,
        waitMs: 0,
      });
      expect(observed.observation?.requests).toBe(28);
      expect(observed.information).toMatchObject({
        coordination: {
          firstWaveIfIndependent: wave,
          nextReviewBudget: {
            workerRequests: 27,
            maxOneReadWave: wave,
            scoutEdgesRemaining: ADAPTIVE_LIMITS.fanOut,
            oneReadRepairIncluded: true,
          },
        },
      });
      expect(tree.active).toBe(0);
      expect(execute).toHaveBeenCalledOnce();
    } finally {
      await close();
    }
  },
);

it('withholds the revision example when planner reservations consume the revision', async () => {
  const { project, begin, send, execute, close } = scheduling();
  try {
    await begin();
    const requests = project.view.observation.requests;
    const reserve = () => project.attempts.reserve({}, root.provider, root.model, undefined);
    for (let i = requests; i < 29; i++) expect(reserve()).toBe(true);
    expect(reserve()).toBe(false);
    const seen = await send({ action: 'observe', operation: 'held', after: 0, waitMs: 0 });
    expect(seen.observation?.requests).toBe(requests);
    expect(seen.information).toMatchObject({
      coordination: { nextReviewBudget: { limitedBy: 'requests' } },
    });
    expect(seen.information).not.toHaveProperty('coordination.firstWaveIfIndependent');
    expect(seen.information).not.toHaveProperty('example');
    expect(execute).toHaveBeenCalledOnce();
  } finally {
    await close();
  }
});

it.each([
  { tiers: ['high', 'low'], expected: ['high', 'low'] },
  { tiers: ['medium', 'high', 'medium'], expected: ['medium', 'high'] },
  { tiers: ['high'], expected: undefined },
  { tiers: ['high', 'low', undefined], expected: undefined },
  { tiers: ['high', 'high'], expected: undefined },
] as const)(
  'lists distinct review tiers without inferring equivalent quality or selecting effort · $tiers',
  async ({ tiers, expected }) => {
    const { project, settled, send, execute, close } = scheduling(undefined, 2, comparisonRoute);
    try {
      const reviewers = tiers.map((effort) => (effort ? { ...inherit, effort } : inherit));
      const opened = await project.run({ ...start, plan: { ...plan, reviewers } }, undefined);
      expect(opened.status, opened.reason).toBe('ok');
      await settled('scout');
      const seen = await send({ action: 'observe', operation: 'check', after: 0, waitMs: 0 });
      if (expected)
        expect(seen.information).toHaveProperty('coordination.reviewEffortIfDelegated', {
          tiers: expected,
        });
      else expect(seen.information).not.toHaveProperty('coordination.reviewEffortIfDelegated');
      expect(execute).toHaveBeenCalledOnce();
      expect(project.view.assignments[0]?.choice).toEqual(inherit);
    } finally {
      await close();
    }
  },
);

it('never advertises or starts an unsupported effort pair', async () => {
  const { project, execute } = setup();
  try {
    const reviewers: AdaptivePlan['reviewers'] = [
      { ...inherit, effort: 'low' },
      { ...inherit, effort: 'high' },
    ];
    const opened = await project.run({ ...start, plan: { ...plan, reviewers } }, undefined);
    expect(opened.status).toBe('refused');
    expect(opened.reason).toContain('effort');
    expect(opened.information).toBeUndefined();
    expect(execute).not.toHaveBeenCalled();
  } finally {
    await project.close();
  }
});

it('distinguishes a temporarily full tree from verified empty discovery', async () => {
  const { tree, begin, send, close } = scheduling(undefined, 1);
  try {
    await begin();
    expect(tree.admit()).toBe(true);
    const observe = (operation: string) =>
      send({ action: 'observe', operation, after: 0, waitMs: 0 });
    const busy = await observe('busy');
    expect(busy.information).toMatchObject({
      coordination: {
        firstWaveIfIndependent: 0,
        nextReviewBudget: { scoutEdgesRemaining: ADAPTIVE_LIMITS.fanOut },
      },
    });
    expect(busy.information).not.toHaveProperty('coordination.verifiedEmpty');
    tree.release();
    expect((await observe('free')).information).toMatchObject({
      coordination: { firstWaveIfIndependent: 1 },
    });
  } finally {
    await close();
  }
});

it('distinguishes exhausted scout dependencies from busy slots across waves', async () => {
  const { project, task, settled, revise, send, close } = scheduling(undefined, 4);
  try {
    const required = Array.from({ length: ADAPTIVE_LIMITS.fanOut + 1 }, (_, i) => ({
      id: 'check' + i,
      deliverable: 'Independent check ' + i,
    }));
    const opened = await project.run({ ...start, plan: { ...plan, required } }, undefined);
    expect(opened.status).toBe('ok');
    await settled('scout');
    const observe = (operation: string) =>
      send({ action: 'observe', operation, after: 0, waitMs: 0 });
    await observe('discovery');
    const jobs = required.slice(0, -1).map(({ id }) => ({ ...task(id), covers: [id] }));
    for (let offset = 0; offset < jobs.length; offset += 4) {
      const wave = jobs.slice(offset, offset + 4);
      expect((await revise('wave' + offset, wave)).status).toBe('ok');
      await Promise.all(wave.map(({ id }) => settled(id)));
      const seen = await observe('seen' + offset);
      expect(seen.information).not.toHaveProperty('coordination.firstWaveIfIndependent');
      expect(seen.information).toMatchObject({
        coordination: {
          nextReviewBudget: {
            maxOneReadWave: 4,
            scoutEdgesRemaining: jobs.length - offset - wave.length,
          },
        },
      });
    }
  } finally {
    await close();
  }
});

it('reports distinct review jobs and earlier delivery confirmations without counting a replay twice', async () => {
  const { begin, task, settled, revise, send, close } = scheduling();
  try {
    await begin();
    await revise('initial', [task('a'), { ...task('b'), role: 'verify' }]);
    await Promise.all([settled('a'), settled('b')]);
    const observation = await send({ action: 'observe', operation: 'first', after: 0, waitMs: 0 });
    expect(observation.information).toMatchObject({
      coordination: {
        reviewJobs: 2,
        usable: 2,
        usableScoutOnly: 2,
        confirmedEarlier: 0,
        continuations: 0,
      },
    });
    const replay = await send({ action: 'observe', operation: 'first', after: 0, waitMs: 0 });
    expect(replay.information).toMatchObject({
      coordination: { reviewJobs: 2, usable: 2, usableScoutOnly: 2, confirmedEarlier: 2 },
      reports: [],
    });
    const joined = await send({ action: 'join', operation: 'finish', omissions: [] });
    expect(joined.observation?.status).toBe('complete');
    expect(joined.information).toMatchObject({
      coordination: { reviewJobs: 2, usable: 2, confirmedEarlier: 2 },
    });
  } finally {
    await close();
  }
});

it('shows capacity after grouped coverage without requiring an extra review', async () => {
  const { project, task, settled, revise, send, execute, close } = scheduling();
  try {
    const required = [...plan.required, { id: 'accuracy', deliverable: 'Check accuracy' }];
    const opened = await project.run({ ...start, plan: { ...plan, required } }, undefined);
    expect(opened.status).toBe('ok');
    await settled('scout');
    await send({ action: 'observe', operation: 'discovery', after: 0, waitMs: 0 });
    await revise('initial', [{ ...task('grouped'), covers: ['quality', 'accuracy'] }]);
    await settled('grouped');
    const seen = await send({ action: 'observe', operation: 'first', after: 0, waitMs: 0 });
    expect(seen.observation?.gaps).toEqual([]);
    expect(seen.information).toMatchObject({
      example: { adaptive: { action: 'join', omissions: [] } },
      coordination: {
        reviewJobs: 1,
        usableScoutOnly: 1,
        nextReviewBudget: { scoutEdgesRemaining: ADAPTIVE_LIMITS.fanOut - 1 },
      },
    });
    expect(seen.information).not.toHaveProperty('coordination.firstWaveIfIndependent');
    const joined = await send({ action: 'join', operation: 'finish', omissions: [] });
    expect(joined.observation?.status).toBe('complete');
    expect(joined.information).not.toHaveProperty('coordination.nextReviewBudget');
    expect(execute).toHaveBeenCalledTimes(2);
  } finally {
    await close();
  }
});

it('keeps coverage separate from reviews whose only dependency is discovery', async () => {
  const { begin, task, settled, revise, send, close } = scheduling();
  try {
    await begin();
    await revise('initial', [task('a'), { ...task('b'), role: 'verify', dependsOn: ['a'] }]);
    await settled('b');
    const seen = await send({ action: 'observe', operation: 'first', after: 0, waitMs: 0 });
    expect(seen.observation?.gaps).toEqual([]);
    expect(seen.information).toMatchObject({
      coordination: { reviewJobs: 2, usable: 2, usableScoutOnly: 1, continuations: 0 },
    });
  } finally {
    await close();
  }
});

it.each(['unchanged', 'changed', 'unconfirmed'])(
  'guides a verified empty discovery through the usual join checks (%s)',
  async (scenario) => {
    const { project, execute, workspaceDir, begin, close } = scheduling('empty');
    try {
      await begin(false);
      const { run, revision } = project.view.observation;
      const observed = await project.run(
        { action: 'observe', run, base: revision, after: 0, operation: 'inspect', waitMs: 0 },
        undefined,
      );
      const example = z
        .object({ example: z.object({ adaptive: AdaptiveOperationSchema }) })
        .parse(observed.information);
      expect(observed.information).toMatchObject({
        coordination: { reviewJobs: 0, firstWaveIfIndependent: 0, verifiedEmpty: true },
      });
      expect(observed.information).not.toHaveProperty('coordination.nextReviewBudget');
      const joinEmpty = example.example.adaptive;
      expect(joinEmpty).toMatchObject({ action: 'join', run, base: revision, omissions: [] });
      expect(project.view.observation.status).toBe('active');
      if (scenario !== 'unconfirmed') project.attempts.confirmed?.([observed]);
      if (scenario === 'changed') writeFileSync(join(workspaceDir, 'docs', 'new'), 'new');
      const reply = await project.run(joinEmpty, undefined);
      expect(reply.status).toBe(scenario === 'unchanged' ? 'ok' : 'refused');
      expect(project.view.observation.status === 'complete').toBe(scenario === 'unchanged');
      expect(execute).toHaveBeenCalledOnce();
    } finally {
      await close();
    }
  },
);

it.each([
  { status: 'refused', failureClass: 'budget' },
  { status: 'failed', failureClass: 'budget' },
  { status: 'failed', failureClass: 'accounting' },
  { status: 'failed', failureClass: 'policy' },
] as const)('blocks queued work and repairs after a $status $failureClass stop', async (stop) => {
  const { project, execute, tree, begin, task, revise, send, close } = scheduling(undefined, 1);
  try {
    await begin();
    execute.mockResolvedValueOnce({ ...stop, reason: 'Untrusted private cause' });
    await revise('jobs', [task('first'), task('queued')]);
    await vi.waitFor(() => expect(project.view.observation.status).toBe('failed'));
    const reason = project.view.observation.jobs[1]?.reason;
    expect(reason).toContain(stop.failureClass);
    expect(project.open()).toBe(false);
    expect(project.view.observation.jobs).toMatchObject([
      { id: 'scout', state: 'usable' },
      { id: 'first', state: 'failed', reason },
      { id: 'queued', state: 'cancelled', reason, attempt: 0 },
    ]);
    expect(project.view.usage.at(-1)).toMatchObject({ id: 'first', requests: 0, reason });
    expect(JSON.stringify(project.view)).not.toContain('Untrusted private cause');
    const repair = await send({
      action: 'repair',
      operation: 'repair',
      id: 'first',
      attempt: 1,
      reason: 'Try again',
      instruction: 'Read the folder again',
    });
    expect(repair).toMatchObject({ status: 'refused', reason });
    expect(await revise('more', [task('next')])).toMatchObject({ status: 'refused', reason });
    expect(execute).toHaveBeenCalledTimes(2);
    expect(tree.active).toBe(0);
  } finally {
    await close();
  }
});

it('drains running siblings without treating an uncertain delivery as cancelled', async () => {
  const { project, execute, begin, tree, task, revise, close } = scheduling();
  try {
    await begin();
    let stopFirst: (() => void) | undefined;
    const siblingStarted = new Promise<void>((resolve) => {
      stopFirst = resolve;
    });
    execute.mockImplementation(async (job, signal) => {
      if (String(job.inputs['packet']).includes('"jobId":"first"')) {
        await siblingStarted;
        return { status: 'failed', failureClass: 'accounting', reason: 'Ledger failure' };
      }
      job.adaptive.attempts.invoked?.();
      stopFirst?.();
      await new Promise<void>((resolve) =>
        signal.addEventListener('abort', () => resolve(), { once: true }),
      );
      return { status: 'failed', cancelled: true, reason: 'Stopped' };
    });
    await revise('jobs', [task('first'), task('running'), task('queued')]);
    await vi.waitFor(() => expect(project.view.observation.status).toBe('failed'));
    expect(project.view.observation.jobs.slice(1)).toMatchObject([
      { state: 'failed' },
      { state: 'unknown' },
      { state: 'cancelled', attempt: 0 },
    ]);
    expect(project.view.observation.jobs[1]?.reason).toContain('accounting');
    expect(project.view.observation.jobs[2]?.reason).toContain('uncertain');
    expect(execute).toHaveBeenCalledTimes(3);
    expect(tree.active).toBe(0);
  } finally {
    await close();
  }
});

it('keeps private failure text from acquiring budget authority', async () => {
  const { project, execute, begin, task, revise, settled, close } = scheduling(undefined, 1);
  try {
    await begin();
    execute.mockResolvedValueOnce({ status: 'failed', reason: 'budget_exceeded' });
    await revise('jobs', [task('first'), task('next')]);
    await settled('next');
    expect(project.view.observation.status).toBe('active');
    expect(project.view.observation.jobs[1]?.state).toBe('failed');
  } finally {
    await close();
  }
});

it('continues the same reviewer after a file change without refreshing the earlier report', async () => {
  const source = scheduling('kind');
  try {
    await source.begin();
    await source.revise('review', [
      {
        ...source.task('reviewer'),
        inputs: [{ id: 'folder', kind: 'file', path: 'docs/file' }],
        tools: ['read_file'],
      },
    ]);
    await source.settled('reviewer');
    await source.send({ action: 'observe', operation: 'seen', after: 0, waitMs: 0 });
    const joinResult = await source.send({ action: 'join', operation: 'join', omissions: [] });
    expect(joinResult.observation?.status).toBe('complete');
    await source.project.close();
    const context = source.retain.mock.calls[0]?.[0].contexts[0];
    if (!context) throw new Error('No retained context');
    writeFileSync(join(source.workspaceDir, 'docs', 'file'), 'fixed');
    const { project } = setup({
      choices: source.choices,
      review: source.review,
      execute: source.execute,
      selected: {
        kind: 'follow',
        context,
        owned: () => true,
        finish: () => {},
        instruction: 'Check the fix.',
        independent: false,
      },
    });
    try {
      const reply = await project.run({ action: 'follow', operation: 'follow' }, undefined);
      expect(reply.status, reply.reason).toBe('ok');
      expect(project.view.observation.jobs[0]?.state).toBe('usable');
      expect(source.review.mock.calls.at(-1)?.[0].lines.join(' ')).toContain('Inputs changed');
      const assignment = source.execute.mock.calls.at(-1)?.[0];
      expect(assignment?.adaptive.attempts.history).toEqual(context.history);
      expect(assignment?.inputs['packet']).toContain('historical only');
      expect(await Promise.all(context.sources.map((item) => item.current(undefined)))).toContain(
        false,
      );
    } finally {
      await project.close();
    }
  } finally {
    await source.close();
  }
});
it.each(['reset', 'answer'])(
  'ends a linked question with changed evidence before another request (%s)',
  async (mode) => {
    const source = scheduling('linked');
    const route = source.choices.admit(inherit, 'workflow', true, {});
    if ('reason' in route) throw new Error(route.reason);
    const finish = vi.fn();
    const { project, abort, admit } = setup({
      choices: source.choices,
      execute: source.execute,
      selected: {
        kind: 'follow',
        independent: false,
        instruction: 'Check a file under docs.',
        owned: () => true,
        finish,
        context: {
          history: [],
          sources: [],
          current: () => true,
          route,
          assignment: {
            ...source.task('target'),
            tools: ['list_directory', 'read_file'],
            optional: false,
            dependsOn: [],
          },
        },
      },
    });
    try {
      admit.mockReturnValue(false);
      const reply = await project.run({ action: 'follow', operation: 'again' }, undefined);
      expect(reply.information).toMatchObject({ observe: { adaptive: { action: 'observe' } } });
      expect(reply.information).not.toHaveProperty('coordination');
      admit.mockReturnValue(true);
      expect(reply.status, reply.reason).toBe('ok');
      await vi.waitFor(() => expect(project.view.observation.jobs[0]?.state).toBe('question'));
      expect(project.view.questions).toHaveLength(1);
      writeFileSync(join(source.workspaceDir, 'docs', 'file'), 'changed contents');
      if (mode === 'reset')
        await expect(project.attempts.resetPlanner?.()).rejects.toThrow('evidence unavailable');
      else {
        const { run, revision } = project.view.observation;
        const answer = await project.run(
          {
            action: 'answer',
            operation: 'reply',
            id: 'target',
            base: revision,
            run,
            attempt: 1,
            question: 'clarify',
            answer: 'Please check now.',
          },
          undefined,
        );
        expect(answer.status).toBe('refused');
      }
      expect(project.view.observation).toMatchObject({
        status: 'failed',
        jobs: [{ state: 'stale' }],
      });
      expect(project.view.observation.jobs[0]?.reason).toContain('Follow-up input changed');
      expect(project.view.questions).toHaveLength(0);
      expect(project.open()).toBe(false);
      expect(project.attempts.reserve({}, root.provider, root.model, undefined)).toBe(false);
      expect(source.execute).toHaveBeenCalledOnce();
      expect(abort).toHaveBeenCalledOnce();
    } finally {
      await project.close();
      await source.close();
    }
    expect(finish).toHaveBeenCalledExactlyOnceWith(false);
  },
);
it('corrects a known input kind before a dispatch without repeating discovery', async () => {
  const { project, task, revise, begin, send, execute, settled, close } = scheduling('kind');
  try {
    await begin(false);
    expect((await revise('early', [task('reviewer')])).reason).toContain('Call observe');
    expect(execute).toHaveBeenCalledOnce();
    await send({ action: 'observe', operation: 'discover', after: 0, waitMs: 0 });
    const assignment = (kind: 'file' | 'directory') => ({
      ...task('reviewer'),
      inputs: [{ id: 'folder', path: 'docs/file', kind }],
      tools: kind === 'file' ? ['read_file'] : ['list_directory'],
    });
    const wrong = await revise('wrong', [assignment('directory')]);
    expect(wrong.reason).toContain('input kind');
    expect(wrong.reason).not.toContain('docs/file');
    const mixed = await revise('mixed', [
      assignment('directory'),
      { ...assignment('file'), id: 'other' },
    ]);
    expect(mixed.reason).toContain('input kind');
    expect(project.view.observation.revision).toBe(1);
    expect(execute).toHaveBeenCalledOnce();
    expect((await revise('correct', [assignment('file')])).status).toBe('ok');
    await settled('reviewer');
    await send({ action: 'observe', operation: 'read', after: 0, waitMs: 0 });
    expect(
      (await send({ action: 'join', operation: 'finish', omissions: [] })).observation?.status,
    ).toBe('complete');
    expect(execute).toHaveBeenCalledTimes(2);
  } finally {
    await close();
  }
});
it('keeps queued guidance through a conflicting edit and a fast reviewer return', async () => {
  const { project, tree, begin, execute, settled, task, revise, send, close } = scheduling();
  try {
    await begin();
    expect(tree.admit() && tree.admit()).toBe(true);
    expect((await revise('initial', [task('a')])).status).toBe('ok');
    expect(project.guidance('a')?.submit('Check the listing')).toBe(true);
    expect(
      (await revise('change', [{ ...task('a'), instruction: 'Replace instruction' }])).reason,
    ).toContain('operator guidance');
    tree.release();
    await settled('a');
    expect(execute.mock.calls[1]?.[0].inputs['packet']).toContain('Check the listing');
    const observe = (operation: string) =>
      send({ action: 'observe', operation, after: 0, waitMs: 0 });
    expect((await observe('first')).information).toMatchObject({
      guidance: [['a', 'Check the listing']],
    });
    expect((await observe('second')).information).toMatchObject({ guidance: [] });
  } finally {
    await close();
  }
});
it('dispatches a queued job on a freed shared slot while its sibling is running', async () => {
  const { tree, begin, execute, task, revise, close } = scheduling();
  try {
    await begin();
    expect(tree.admit()).toBe(true);
    execute.mockImplementation(async (_job, signal) => {
      if (!signal.aborted)
        await new Promise<void>((resolve) =>
          signal.addEventListener('abort', () => resolve(), { once: true }),
        );
      return { status: 'refused', reason: 'Stopped' };
    });
    expect((await revise('initial', [task('a'), task('b')])).status).toBe('ok');
    await vi.waitFor(() => expect(execute).toHaveBeenCalledTimes(2));
    expect(tree.active).toBe(2);
    tree.release();
    await vi.waitFor(() => expect(execute).toHaveBeenCalledTimes(3), { timeout: 3000 });
    expect(tree.active).toBe(2);
  } finally {
    await close();
  }
  expect(tree.active).toBe(0);
});
it('keeps the exact reviewer available in lookup and Activity when its continuation never started', async () => {
  const { tree, project, begin, task, settled, revise, send, close, retain } = scheduling();
  try {
    await begin();
    await revise('initial', [task('a')]);
    await settled('a');
    expect(tree.admit() && tree.admit()).toBe(true);
    expect(
      (
        await revise('next', [
          { ...task('b'), dependsOn: ['a'], continueFrom: { id: 'a', attempt: 1 }, optional: true },
        ])
      ).status,
    ).toBe('ok');
    expect(project.cancel('b')).toBe(true);
    const lookup = await project.run(
      { action: 'lookup', operation: 'inspect', page: 1 },
      undefined,
    );
    expect(lookup.information).toMatchObject({
      contexts: [
        { id: 'scout' },
        { id: 'a', attempt: 1, eligible: true, availability: 'retained' },
        { id: 'b', state: 'cancelled', attempt: 0 },
      ],
    });
    const reply = await send({ action: 'join', operation: 'finish', omissions: [] });
    expect(reply.observation?.status).toBe('complete');
  } finally {
    await close();
  }
  expect(retain.mock.calls[0]?.[0].fixedIssue).toBe('session');
  expect(retain.mock.calls[0]?.[0].contexts[0]?.history[0]?.response).toContain(
    'Checked the listing',
  );
  expect(retain.mock.calls[0]?.[0].contexts).toMatchObject([
    {
      assignment: { id: 'a' },
    },
  ]);
});

it.each(['stale', 'confirmed', 'arrived', 'retained', 'skipped', 'cancel', 'stop'])(
  'preserves reviewer context until explicit release (%s)',
  async (mode) => {
    const { createInlineWorkflowActivity } = await import('./inline-activity.js');
    const { createDelegationsActivityPort } = await import('../home/hosted-activity.js');
    const { reportRig, settleWork } = await import('../popups/report.test-support.js');
    const { choices, retention, project } = setup();
    const route = choices.admit(inherit, 'workflow', true, {});
    if ('reason' in route) throw new Error(route.reason);
    const memory = new ProjectMemory(retention);
    const record = {
      brief: 'Review',
      contexts: [
        {
          assignment: {
            ...plan.scout,
            id: 'existing',
            role: 'review' as const,
            optional: false,
            covers: [],
            dependsOn: [],
          },
          history: [],
          sources: [],
          route,
          current: () => true,
        },
      ],
      results: [],
    };
    if (mode !== 'arrived') memory.add('recorded', record);
    const store = createInlineWorkflowActivity({ now: Date.now });
    store.bindProjects?.(memory);
    store.start({ id: 'recorded', workflowId: 'review', startedAt: 0, stop: () => {} });
    const finish = () =>
      store.finish('recorded', {
        status: 'completed',
        workflowId: 'review',
        summary: [],
        outputs: {},
        costMicrocents: 42,
        tokens: { input: 1, output: 1 },
        durationMs: 1,
        note: 'done',
      });
    if (mode !== 'arrived') finish();
    const activity = createDelegationsActivityPort(
      { list: () => [], result: () => ({ status: 'refused', reason: 'None' }), stop: () => false },
      store,
    );
    const rig = reportRig();
    const paint = async () => {
      rig.show();
      await settleWork();
      rig.clock.advance(2200);
    };
    const enter = async () => {
      rig.press('', { return: true });
      await paint();
    };
    const remaining = () => memory.actions('recorded')?.reviewers.length;
    try {
      if (mode === 'retained') {
        for (let i = 1; i <= 8; i++) {
          const id = 'unrelated' + String(i);
          store.start({ id, workflowId: 'other', startedAt: i, stop: () => {} });
          store.finish(id, {
            status: 'completed',
            workflowId: 'other',
            summary: [],
            outputs: {},
            costMicrocents: 0,
            tokens: { input: 1, output: 1 },
            durationMs: 1,
            note: 'done',
          });
        }
        expect(store.list()).toHaveLength(9);
        expect(store.omitted?.()).toBe(0);
        expect(store.actions?.('recorded')?.select('existing', 'follow')).toBe(true);
        const selected = memory.consume('Follow up: Check again.');
        if (selected?.kind !== 'follow') throw new Error('No selection');
        selected.finish(false);
        expect(store.actions?.('recorded')?.reviewers[0]?.release?.()).toBe(true);
        expect(remaining()).toBe(0);
        memory.close();
        expect(store.detail('recorded')).toBeUndefined();
        expect(store.omitted?.()).toBe(1);
        return;
      }
      if (mode === 'skipped' || mode === 'cancel' || mode === 'stop') {
        for (let i = 0; i < 7; i++)
          memory.add('other-' + String(i), { brief: 'Other', contexts: [] });
        expect(store.actions?.('recorded')?.select('existing', 'independent')).toBe(true);
        const selected = memory.consume('New reviewer: Check again.');
        if (selected?.kind !== 'follow') throw new Error('No selection');
        const { project: linked, abort } = setup({
          selected,
          retain: (next) => memory.add('linked', next),
          execute: () =>
            Promise.resolve({
              status: 'completed',
              workflowId: 'review',
              outputs: { result: { question: 'clarify', detail: 'Need direction' } },
              summary: [
                {
                  nodeId: 'inspect',
                  status: 'completed',
                  evidence: {
                    stage: 'generation',
                    send: 'received',
                    stopReason: 'stop',
                    delivery: 'structured',
                  },
                },
              ],
              costMicrocents: 1,
              tokens: { input: 1, output: 1 },
              durationMs: 1,
              note: 'done',
            }),
        });
        try {
          const stale = await linked.run(
            { action: 'observe', run: 'prior', base: 0, after: 0, operation: 'stale', waitMs: 0 },
            undefined,
          );
          expect(stale.status).toBe('refused');
          const reply = await linked.run({ action: 'follow', operation: 'first' }, undefined);
          expect(reply.observation?.jobs[0]?.state, reply.reason).toBe('question');
          if (mode !== 'skipped') {
            if (mode === 'cancel') {
              expect(linked.pause(true)).toBe(true);
              expect(linked.cancel('existing')).toBe(true);
            } else
              await linked.run(
                {
                  action: 'stop',
                  operation: 'end',
                  id: 'existing',
                  base: 1,
                  run: linked.view.observation.run,
                },
                undefined,
              );
            expect(abort).toHaveBeenCalledOnce();
            expect(linked.open()).toBe(false);
            expect(linked.attempts.reserve({}, root.provider, root.model, undefined)).toBe(false);
          } else {
            const skipped = await linked.run(
              {
                action: 'skip',
                operation: 'pass',
                base: 1,
                run: linked.view.observation.run,
                id: 'existing',
                attempt: 1,
                question: 'clarify',
              },
              undefined,
            );
            expect(skipped.observation?.status, skipped.reason).toBe('failed');
            expect(linked.open()).toBe(false);
            expect(linked.attempts.reserve({}, root.provider, root.model, undefined)).toBe(true);
            expect(linked.attempts.reserve({}, root.provider, root.model, undefined)).toBe(false);
          }
        } finally {
          await linked.close();
        }
        expect(linked.view.observation.status).toBe(mode === 'skipped' ? 'failed' : 'cancelled');
        expect(remaining()).toBe(1);
        expect(retention.usage.held).toBe(0);
        expect(memory.hasRecord('linked')).toBe(false);
        expect(memory.hasRecord('other-0')).toBe(true);
        expect(memory.actions('recorded')?.reviewers[0]?.available).toBe(true);
        return;
      }
      rig.open({ activity }, { kind: 'activity' });
      await paint();
      await enter();
      if (mode === 'arrived') {
        memory.add('recorded', record);
        finish();
        await paint();
      }
      rig.press('', { escape: true });
      await paint();
      const menu = rig.content();
      if (menu.kind !== 'list') throw new Error(rig.words());
      const pos = menu.rows.findIndex((item) => item.label.includes('Release context'));
      expect(pos).toBeGreaterThan(0);
      for (let i = 0; i < pos; i++) rig.press('', { downArrow: true });
      await paint();
      await enter();
      expect(rig.content()).toMatchObject({
        kind: 'form',
        guarded: true,
        radio: { initial: 'cancel' },
      });
      expect(rig.words()).toContain('recorded');
      expect(rig.words()).toContain('costs remain');
      expect(remaining()).toBe(1);
      rig.press('', { escape: true });
      await paint();
      expect(remaining()).toBe(1);
      await enter();
      await enter();
      expect(remaining()).toBe(1);
      await enter();
      if (mode === 'stale') {
        expect(memory.actions('recorded')?.reviewers[0]?.release?.()).toBe(true);
        memory.add('recorded', {
          ...record,
          contexts: record.contexts.map((item) => ({ ...item })),
        });
      }
      rig.press('', { downArrow: true });
      await paint();
      await enter();
      expect(remaining()).toBe(mode === 'stale' ? 1 : 0);
      expect(store.detail('recorded')?.costMicrocents).toBe(42);
    } finally {
      rig.host.dispose();
      memory.close();
      await project.close();
    }
  },
);

it.each([42, 100])(
  'preserves distinct read paths on the shared consent card at %i columns',
  async (cols) => {
    const { openInstructionCard, projectInstructionCard } =
      await import('../render/tui/instruction-consent-card.js');
    const review = vi.fn<ProjectOptions['review']>(() => Promise.resolve(false));
    const { project, execute } = setup({ review });
    try {
      const inputs = ['docs/a', 'docs/ａ', 'docs/✓', 'docs/a, b'].map((path, i) => ({
        id: 'entry' + String(i),
        path,
        kind: 'directory' as const,
      }));
      await project.run(
        { ...start, plan: { ...plan, scout: { ...plan.scout, inputs } } },
        undefined,
      );
      const projectReview = review.mock.calls[0]?.[0];
      if (!projectReview) throw new Error('Missing review');
      const state = openInstructionCard({ questions: [], ledgerUnreadable: false, projectReview });
      const paint = (page: number) =>
        projectInstructionCard({ ...state, page }, { cols, rows: 18 }, false);
      const rows = Array.from({ length: paint(0).lastPage + 1 }, (_, i) => paint(i).rows).flat();
      const paths = rows.filter((row) => row.startsWith('Read directory'));
      expect(paths).toHaveLength(4);
      const visible = rows.join('\n');
      for (const path of ['docs/a', 'docs/\\u{ff41}', 'docs/\\u{2713}', 'docs/a\\u{2c}\\u{20}b'])
        expect(visible).toContain(path);
      expect(execute).not.toHaveBeenCalled();
    } finally {
      await project.close();
    }
  },
);
it('preserves a refused join after confirmation and accepts a fresh operation', async () => {
  const { begin, task, settled, revise, send, close } = scheduling();
  try {
    await begin();
    await revise('initial', [task('a')]);
    await settled('a');
    const op = { action: 'join', operation: 'premature', omissions: [] };
    expect((await send(op)).reason).toContain('Call observe');
    await send({ action: 'observe', operation: 'observe', after: 0 });
    expect((await send(op)).reason).toContain('Call observe');
    expect((await send({ ...op, operation: 'confirmed' })).observation?.status).toBe('complete');
  } finally {
    await close();
  }
});

it('attributes effective effort, unknown delivery and cost by assignment when siblings finish in reverse order', async () => {
  const { createInlineWorkflowActivity } = await import('./inline-activity.js');
  const store = createInlineWorkflowActivity({ now: Date.now });
  const { project, begin, execute, task, revise, close } = scheduling();
  let release: (() => void) | undefined;
  const first = new Promise<void>((resolve) => {
    release = resolve;
  });
  try {
    store.start({
      id: 'live',
      workflowId: 'Project review',
      startedAt: Date.now(),
      stop: () => project.stop(),
    });
    await begin();
    execute.mockImplementation(async (job) => {
      job.adaptive.attempts.invoked?.();
      if (String(job.inputs['packet']).includes('"jobId":"alpha"')) {
        await first;
        return {
          status: 'failed',
          reason: 'Validation failed',
          costMicrocents: 37,
          summary: [
            {
              nodeId: 'inspect',
              status: 'failed',
              evidence: {
                stage: 'validation',
                send: 'received',
                requestEvidence: { effort: 'omitted', outputTokens: 256 },
              },
            },
          ],
        };
      }
      return { status: 'failed', reason: 'Unknown delivery' };
    });
    expect((await revise('initial', [task('alpha'), task('beta')])).status).toBe('ok');
    const jobs = () => project.view.observation.jobs;
    await vi.waitFor(() => expect(jobs()[2]?.state).toBe('unknown'));
    release?.();
    await vi.waitFor(() => expect(jobs()[1]?.state).toBe('failed'));
    store.project?.('live', project, true);
    expect(store.projectUsage?.('live')?.slice(-2)).toMatchObject([
      { id: 'beta', outcome: 'review-3 · unknown', effort: 'unknown', requests: 1 },
      { id: 'alpha', outcome: 'review-2 · failed', effort: 'omitted', requests: 1, cost: 37 },
    ]);
    expect(JSON.stringify(store.detail('live'))).not.toMatch(/alpha|beta/);
  } finally {
    release?.();
    await close();
  }
});

it.each(['skip', 'cancel', 'stop'])(
  'retains delivered siblings on a declined partial join after %s, but not a global stop',
  async (action) => {
    const { begin, task, project, settled, send, revise, review, retain, close } =
      scheduling('question');
    try {
      await begin();
      await revise('tasks', [task('a'), task('target')]);
      await settled('a');
      await vi.waitFor(() => expect(project.view.observation.jobs.at(-1)?.state).toBe('question'));
      await send({ action: 'observe', operation: 'read', after: 0, waitMs: 0 });
      if (action === 'stop') project.stop();
      else {
        if (action === 'cancel') expect(project.cancel('target')).toBe(true);
        else
          expect(
            (
              await send({
                action: 'skip',
                operation: 'leave',
                id: 'target',
                attempt: 1,
                question: 'clarify',
              })
            ).status,
          ).toBe('ok');
        review.mockResolvedValueOnce(false);
        const calls = review.mock.calls.length;
        const reply = await send({
          action: 'join',
          operation: 'finish',
          omissions: ['job:target'],
        });
        expect(reply.status).toBe('refused');
        expect(review.mock.calls).toHaveLength(calls + 1);
      }
    } finally {
      await close();
    }
    if (action === 'stop') {
      expect(project.view.observation.status).toBe('cancelled');
      expect(retain).not.toHaveBeenCalled();
    } else {
      expect(project.view.observation.status).toBe('failed');
      const record = retain.mock.calls[0]?.[0];
      expect(record?.contexts.map((item) => item.assignment.id)).toEqual(['a']);
      expect(record?.results?.map((item) => item.job)).toContain('a');
      expect(record?.results?.map((item) => item.job)).not.toContain('target');
      expect(record?.fixed).toBeUndefined();
    }
  },
);
it.each(['question', 'report'] as const)(
  'does not spend another revision on an unavailable %s exchange',
  async (kind) => {
    const { project, review, begin, execute, settled, task, revise, send, close } =
      scheduling(kind);
    try {
      await begin();
      const sources = ['one', 'two', 'three'];
      expect((await revise('initial', sources.map(task))).status).toBe('ok');
      await Promise.all(sources.map(settled));
      const observe = (operation: string) =>
        send({ action: 'observe', operation, after: 0, waitMs: 0 });
      for (const op of ['pagea', 'pageb', 'pagec']) await observe(op);
      const target = { ...task('target'), dependsOn: sources };
      expect((await revise('last', [target])).status).toBe('ok');
      await vi.waitFor(
        () =>
          expect(project.view.observation.jobs.at(-1)?.state).toBe(
            kind === 'question' ? 'question' : 'usable',
          ),
        { timeout: 4000 },
      );
      expect(
        Buffer.byteLength(String(execute.mock.calls.at(-1)?.[0].inputs['packet'])),
      ).toBeGreaterThan(65536);
      await observe('read');
      const before = project.view.observation;
      const cards = review.mock.calls.length;
      const operation = () =>
        kind === 'question'
          ? send({
              action: 'answer',
              operation: 'next',
              id: 'target',
              attempt: 1,
              question: 'clarify',
              answer: 'Continue',
            })
          : revise('next', [
              {
                ...task('extra'),
                dependsOn: ['target'],
                continueFrom: { id: 'target', attempt: 1 },
              },
            ]);
      expect((await operation()).reason).toContain('Earlier conversation unavailable');
      expect((await operation()).reason).toContain('Earlier conversation unavailable');
      expect(project.view.observation.revision).toBe(before.revision);
      expect(review.mock.calls).toHaveLength(cards);
      expect(execute).toHaveBeenCalledTimes(5);
      if (kind === 'report') {
        expect(
          (await send({ action: 'join', operation: 'finish', omissions: [] })).observation?.status,
        ).toBe('complete');
      } else {
        expect(
          (
            await send({
              action: 'skip',
              operation: 'leave',
              id: 'target',
              attempt: 1,
              question: 'clarify',
            })
          ).status,
        ).toBe('ok');
      }
    } finally {
      await close();
    }
  },
  12000,
);

it.each(['planner', 'reviewer'] as const)(
  'detects an intervening pause and changed evidence during %s transport setup',
  async (role) => {
    const { project, begin, execute, revise, task, close } = scheduling();
    const check = vi.spyOn(AdaptiveEvidence.prototype, 'current');
    const rejected = vi.fn();
    const inspect = async (guard: typeof project.attempts) => {
      await guard.ready?.();
      expect(guard.needsRecheck?.()).toBe(false);
      expect(project.pause(true)).toBe(true);
      expect(project.pause(false)).toBe(true);
      expect(guard.needsRecheck?.()).toBe(true);
      check.mockResolvedValue(false);
      await expect(guard.ready?.()).rejects.toThrow();
      rejected();
    };
    try {
      await begin();
      if (role === 'planner') await inspect(project.attempts);
      else {
        execute.mockImplementationOnce(async (job) => {
          await inspect(job.adaptive.attempts);
          throw new Error('No dispatch after evidence changed.');
        });
        await revise('first', [task('a')]);
      }
      await vi.waitFor(() => expect(rejected).toHaveBeenCalledOnce());
    } finally {
      check.mockRestore();
      await close();
    }
  },
);

it.each(['planner', 'reviewer'] as const)(
  'rechecks %s evidence after pausing during a read',
  async (owner) => {
    const { project, begin, task, revise, execute, settled, close } = scheduling();
    let release: (() => void) | undefined;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    const started = vi.fn();
    const boundary = vi.fn();
    const read = vi.spyOn(AdaptiveEvidence.prototype, 'current');
    try {
      await begin();
      const park = () =>
        read.mockImplementationOnce(async () => {
          started();
          await held;
          return true;
        });
      let ready: Promise<unknown> | undefined;
      if (owner === 'planner') {
        park();
        ready = project.attempts.ready?.().then(boundary);
      } else {
        const run = execute.getMockImplementation();
        if (!run) throw new Error('Missing executor');
        execute.mockImplementationOnce(async (job, signal) => {
          park();
          await job.adaptive.attempts.ready?.();
          boundary();
          return run(job, signal);
        });
        await revise('first', [task('a')]);
      }
      await vi.waitFor(() => expect(started).toHaveBeenCalledOnce());
      expect(project.pause(true)).toBe(true);
      const calls = read.mock.calls.length;
      release?.();
      await new Promise<void>((resolve) => setImmediate(resolve));
      expect(boundary).not.toHaveBeenCalled();
      expect(project.pause(false)).toBe(true);
      await ready;
      if (owner === 'reviewer') await settled('a');
      expect(boundary).toHaveBeenCalledOnce();
      expect(read.mock.calls.length).toBeGreaterThan(calls);
      expect(execute).toHaveBeenCalledTimes(owner === 'planner' ? 1 : 2);
    } finally {
      release?.();
      read.mockRestore();
      await close();
    }
  },
);

it.each(['unchanged', 'changed', 'held', 'edited-while-held', 'cancel-while-held'])(
  'binds a queued synthesis to the joined source versions (%s)',
  async (versions) => {
    const { tree, project, execute, settled, task, revise, send, close, workspaceDir, review } =
      scheduling();
    try {
      await project.run({ ...start, plan: { ...plan, synthesis: inherit } }, undefined);
      await settled('scout');
      await send({ action: 'observe', operation: 'discover', after: 0, waitMs: 0 });
      await revise('initial', [task('a')]);
      await settled('a');
      await send({ action: 'observe', operation: 'read', after: 0, waitMs: 0 });
      expect(tree.admit() && tree.admit()).toBe(true);
      execute.mockImplementationOnce(async (job) => {
        await job.adaptive.attempts.ready?.();
        job.adaptive.attempts.invoked?.();
        if (versions === 'changed') writeFileSync(join(workspaceDir, 'docs', 'added'), 'changed');
        if (versions.endsWith('held')) project.pause(true);
        return {
          status: 'completed',
          workflowId: 'finish',
          outputs: {
            result: {
              observations: [{ source: 'a', detail: 'Received' }],
              hypotheses: [],
              disagreements: [],
              uncertainty: [],
              omissions: [],
            },
          },
          summary: [
            {
              nodeId: 'inspect',
              status: 'completed',
              evidence: {
                stage: 'generation',
                send: 'received',
                stopReason: 'stop',
                delivery: 'structured',
              },
            },
          ],
          tokens: { input: 4, output: 6 },
          costMicrocents: 3,
          durationMs: 10,
          note: 'done',
        };
      });
      expect(
        (await send({ action: 'join', operation: 'finish', omissions: [] })).observation?.jobs.at(
          -1,
        )?.state,
      ).toBe('queued');
      tree.release();
      tree.release();
      if (versions.endsWith('held')) {
        await settled('synthesis');
        expect(project.view.observation.status).toBe('paused');
        if (versions === 'edited-while-held')
          writeFileSync(join(workspaceDir, 'docs', 'added'), 'changed');
        expect(project.pause(false)).toBe(true);
        expect(project.view.observation.status).toBe('paused');
        expect(project.checkingResume).toBe(true);
        expect(project.pause(false)).toBe(false);
        expect(project.attempts.reserve({}, root.provider, root.model, undefined)).toBe(false);
        if (versions === 'cancel-while-held') project.stop();
        await vi.waitFor(() => expect(project.checkingResume).toBe(false));
        if (versions === 'cancel-while-held') {
          expect(project.view.observation.status).toBe('cancelled');
          return;
        }
        if (versions === 'held') expect(project.view.observation.status).toBe('complete');
        else {
          expect(project.view.observation.status).toBe('active');
          expect(project.view.observation.gaps.length).toBeGreaterThan(0);
        }
      }
      if (versions === 'changed' || versions === 'edited-while-held') {
        await vi.waitFor(() => expect(project.view.observation.jobs.at(-1)?.state).toBe('stale'));
        await vi.waitFor(() =>
          expect(project.view.usage.some((entry) => entry.id === 'synthesis')).toBe(true),
        );
        expect(await project.attempts.resetPlanner?.()).toBe(true);
        const revision = project.view.observation.revision;
        review.mockClear();
        const reply = await send({
          action: 'repair',
          operation: 'repair',
          id: 'synthesis',
          attempt: 1,
          reason: 'Try again',
          instruction: 'Compare current evidence',
        });
        expect(reply.reason).toContain('source changed');
        expect(review).not.toHaveBeenCalled();
        expect(project.view.observation.revision).toBe(revision);
        expect(execute).toHaveBeenCalledTimes(3);
        return;
      }
      await settled('synthesis');
      const read = (operation: string) =>
        send({ action: 'observe', operation, after: 0, waitMs: 0 });
      expect((await read('finish')).reason).toBe('Operation ID already used.');
      expect((await read('last')).information).toMatchObject({ reports: [{ id: 'synthesis' }] });
      expect(project.open()).toBe(false);
    } finally {
      await close();
    }
  },
);

it.each(pairCases)('2.7.A adaptive review checks the supplied pairs ($scenario)', async (row) => {
  const source = scheduling('kind', 1, comparisonRoute);
  try {
    writeFileSync(join(source.workspaceDir, pairFile), pairSource);
    await source.begin();
    const reader = pairReader(
      JSON.stringify({
        scope: 'reviewer',
        examined: ['folder'],
        conclusion: { kind: 'findings', items: [{ evidenceId: 'folder', detail: row.response }] },
        uncertainty: [],
        omissions: [],
      }),
    );
    source.execute.mockImplementationOnce((job) =>
      runInlineWorkflow({
        ...job,
        providers: reader.providers,
        homeDir: join(source.workspaceDir, '..'),
        workspaceDir: source.workspaceDir,
        fsScopeTier: 'sandboxed',
        parentSpentMicrocents: () => 0,
        parentTools: ['read_file'],
      }),
    );
    expect(
      await source.revise('review', [
        {
          ...source.task('reviewer'),
          instruction: 'Read docs/file and compare the pairs in seconds.',
          inputs: [{ id: 'folder', kind: 'file', path: pairFile }],
          tools: ['read_file'],
        },
      ]),
    ).toMatchObject({ status: 'ok' });
    await source.settled('reviewer');
    const seen = await source.send({
      action: 'observe',
      operation: 'checked',
      after: 0,
      waitMs: 0,
    });
    const reports = z
      .object({ reports: z.array(z.object({ id: z.string(), report: z.string() })) })
      .parse(seen.information).reports;
    const report = reports.find((item) => item.id === 'reviewer');
    if (!report) throw new Error('No reviewer report');
    const answer = z
      .object({
        conclusion: z.object({ items: z.array(z.object({ detail: z.string() })).length(1) }),
      })
      .parse(JSON.parse(report.report));
    reader.check(answer.conclusion.items[0]?.detail, row);
    const closed = await source.send({ action: 'join', operation: 'finish', omissions: [] });
    expect(closed.observation?.status).toBe('complete');
    expect(source.execute).toHaveBeenCalledTimes(2);
  } finally {
    await source.close();
  }
});
