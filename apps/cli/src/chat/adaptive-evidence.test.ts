import { mkdtempSync, mkdirSync, rmSync, writeFileSync, symlinkSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { adaptiveJobDocument } from '@relavium/authoring';
import type { AdaptiveAssignment } from '@relavium/core';
import type { LlmRequest, StreamChunk } from '@relavium/llm';
import { observedReview } from './review-source.js';
import { AdaptiveEvidence } from './adaptive-evidence.js';
import { runInlineWorkflow } from './inline-workflow.js';
import { scriptedResolver, stop, textTurn } from './test-support.js';

const homes: string[] = [];
afterEach(() => {
  for (const dir of homes.splice(0)) rmSync(dir, { recursive: true, force: true });
});
const task: AdaptiveAssignment = {
  id: 'check',
  role: 'review',
  choice: { key: 'inherit' },
  instruction: 'Inspect the selected file.',
  reason: 'Assess quality.',
  inputs: [{ id: 'item', kind: 'file', path: 'docs/item' }],
  tools: ['read_file'],
  dependsOn: ['scout'],
  covers: ['quality'],
  optional: false,
};
const read = (path: string, name = 'read_file', extra: object = {}): StreamChunk[] => [
  { type: 'tool_call_start', name, id: 'read' },
  { type: 'tool_call_delta', id: 'read', argsJsonDelta: JSON.stringify({ path, ...extra }) },
  { type: 'tool_call_end', id: 'read' },
  stop('tool_use'),
];
function project() {
  const home = realpathSync(mkdtempSync(join(tmpdir(), 'adaptive-')));
  homes.push(home);
  const dir = join(home, 'project');
  mkdirSync(join(dir, 'docs'), { recursive: true });
  writeFileSync(join(dir, 'docs', 'item'), 'permitted');
  writeFileSync(join(dir, 'other'), 'outside-content');
  symlinkSync('../other', join(dir, 'docs', 'link'));
  return { home, dir };
}
async function run(assignment: AdaptiveAssignment, script: StreamChunk[], allowed = true) {
  const { home, dir } = project();
  if (assignment.tools.includes('search_files')) rmSync(join(dir, 'docs', 'link'));
  const evidence = new AdaptiveEvidence(assignment);
  const attempts = { reserve: vi.fn(() => true), current: () => allowed };
  const sent: LlmRequest[] = [];
  const result = await runInlineWorkflow({
    inputs: { packet: 'assignment-42' },
    yaml: adaptiveJobDocument({ assignment, provider: 'anthropic', model: 'claude-sonnet-4-6' }),
    providers: scriptedResolver([script, textTurn('{"result":"checked"}')], 'anthropic', (req) =>
      sent.push(req),
    ),
    homeDir: home,
    workspaceDir: dir,
    fsScopeTier: 'sandboxed',
    parentSpentMicrocents: () => 0,
    parentTools: assignment.tools,
    adaptive: { attempts, projectRead: evidence.projectRead, restrict: evidence.restrict },
  });
  return { result, dir, evidence, attempts, sent };
}
describe('live read witnesses on the inline engine', () => {
  it('binds the report to the admitted reads and rechecks untracked data', async () => {
    const { result, dir, evidence, attempts, sent } = await run(task, read('docs/item'));
    expect(result, JSON.stringify(result)).toMatchObject({
      status: 'completed',
      outputs: { result: { result: 'checked' } },
    });
    expect(attempts.reserve).toHaveBeenCalledTimes(2);
    expect(JSON.stringify(sent[0])).toContain('assignment-42');
    expect(JSON.stringify(sent[1])).toContain('permitted');
    expect(evidence.examined).toEqual(['item']);
    expect(await evidence.current(undefined)).toBe(true);
    writeFileSync(join(dir, 'other'), 'unrelated');
    expect(await evidence.current(undefined)).toBe(true);
    writeFileSync(join(dir, 'docs', 'item'), 'different');
    expect(await evidence.current(undefined)).toBe(false);
    const baseline = await evidence.baseline(undefined);
    expect(await evidence.current(undefined)).toBe(false);
    expect(await baseline.current(undefined)).toBe(true);
    expect(baseline.examined).toEqual([]);
    writeFileSync(join(dir, 'docs', 'item'), 'changed again');
    expect(await baseline.current(undefined)).toBe(false);
  });
  it('charges search options and every retained assignment through a clarification', async () => {
    const assignment: AdaptiveAssignment = {
      ...task,
      inputs: [{ id: 'files', kind: 'directory', path: 'docs' }],
      tools: ['search_files'],
    };
    const args = { pattern: 'é'.repeat(470), glob: 'item' };
    const { evidence } = await run(assignment, read('docs', 'search_files', args));
    expect(evidence.examined).toEqual(['files']);
    const next = new AdaptiveEvidence(task, evidence);
    expect(next.retainedBytes).toBeGreaterThanOrEqual(
      Buffer.byteLength(JSON.stringify([args, evidence.assignment, next.assignment])),
    );
  });
  it('retains only the evidence scope for repeatable reads', () => {
    const evidence = new AdaptiveEvidence({ ...task, choice: { key: 'choice-' + 'a'.repeat(32) } });
    const fields = { inputs: task.inputs, tools: task.tools };
    expect(evidence.assignment).toEqual(fields);
    expect(evidence.retainedBytes).toBe(Buffer.byteLength(JSON.stringify(fields)));
  });
  it('uses the real listing when deciding whether discovery is current', async () => {
    const { dir, evidence, sent } = await run(
      {
        ...task,
        inputs: [{ id: 'sources', kind: 'directory', path: 'docs' }],
        tools: ['list_directory'],
      },
      read('docs', 'list_directory'),
    );
    expect(sent).toHaveLength(2);
    expect(evidence.examined).toEqual(['sources']);
    expect(evidence.empty).toBe(false);
    const listed = vi.fn();
    expect(await evidence.current(undefined, listed)).toBe(true);
    expect(listed.mock.calls).toEqual([['docs/item', 'file']]);
    listed.mockClear();
    writeFileSync(join(dir, 'docs', 'added'), 'new file');
    expect(await evidence.current(undefined, listed)).toBe(false);
    expect(listed).not.toHaveBeenCalled();
  });
  it.each(['docs/link', 'other', 'docs/../other', 'docs//item'])(
    'holds reads outside a reviewed scope %s',
    async (path) => {
      const { evidence, sent } = await run(
        { ...task, inputs: [{ id: 'sources', kind: 'directory', path: 'docs' }] },
        read(path),
      );
      expect(evidence.examined).toEqual([]);
      expect(JSON.stringify(sent)).not.toContain('outside-content');
    },
  );
  it('checks the sender after preparation and before entering the adapter', async () => {
    const { sent, result } = await run(task, read('docs/item'), false);
    expect(sent).toHaveLength(0);
    expect(result.status).toBe('failed');
  });
});

it.each(['edit', 'replace', 'permission', 'membership', 'cancel'])(
  '2.7.B holds live results on %s',
  async (change) => {
    const listing = change === 'membership';
    const { evidence, dir, result, sent } = listing
      ? await run(
          {
            ...task,
            inputs: [{ id: 'item', kind: 'directory', path: 'docs' }],
            tools: ['list_directory'],
          },
          read('docs', 'list_directory'),
        )
      : await run(task, read('docs/item'));
    expect(result.status).toBe('completed');
    expect(JSON.stringify(sent[1])).toContain(listing ? 'item' : 'permitted');
    let authorized = true;
    let tick = 1;
    const owner = {
      current: () => authorized,
      finished: () => result.status === 'completed',
      startedAt: 0,
      now: () => ++tick,
    };
    expect(
      observedReview('worktree', evidence, { ...owner, finished: () => false }),
    ).toBeUndefined();
    expect(observedReview('snapshot', evidence, owner)).toBeUndefined();
    expect(observedReview('git', evidence, owner)).toBeUndefined();
    const view = observedReview('worktree', evidence, owner);
    if (!view) throw new Error('Missing observation');
    const control = new AbortController();
    expect(await view.recheck(control.signal)).toEqual({
      source: 'worktree',
      startedAt: 0,
      observedThrough: 3,
      members: ['item'],
    });
    if (change === 'permission') authorized = false;
    if (change === 'edit') writeFileSync(join(dir, 'docs', 'item'), 'new bytes');
    if (change === 'membership') writeFileSync(join(dir, 'docs', 'added'), 'extra');
    if (change === 'replace') {
      rmSync(join(dir, 'docs', 'item'));
      symlinkSync('../other', join(dir, 'docs', 'item'));
    }
    if (change === 'cancel') control.abort();
    expect(await view.recheck(control.signal)).toBeUndefined();
    authorized = true;
    expect(await view.recheck(new AbortController().signal)).toBeUndefined();
    view.close();
  },
);

it.each([{ glob: '*.md' }, { recursive: true }])(
  'keeps a narrowed or recursive scan separate from the immediate directory %o',
  async (options) => {
    const { evidence, result } = await run(
      {
        ...task,
        inputs: [{ id: 'files', kind: 'directory', path: 'docs' }],
        tools: ['list_directory'],
      },
      read('docs', 'list_directory', options),
    );
    expect(result.status).toBe('completed');
    expect(evidence.examined).toEqual(['files']);
    expect(
      observedReview('worktree', evidence, {
        current: () => true,
        finished: () => true,
        startedAt: 0,
        now: () => 10,
      }),
    ).toBeUndefined();
  },
);

it('keeps the originally examined path and method through host edits', async () => {
  const selected = { id: 'item', kind: 'file' as const, path: 'docs/item' };
  const assignment = { ...task, inputs: [selected], tools: [...task.tools] };
  const { evidence } = await run(assignment, read('docs/item'));
  selected.path = 'docs/different';
  assignment.tools.pop();
  expect(evidence.assignment.inputs).toEqual(task.inputs);
  expect(evidence.assignment.tools).toEqual(task.tools);
  expect(Object.isFrozen(evidence.assignment.inputs[0])).toBe(true);
  expect(await evidence.current(undefined)).toBe(true);
});
