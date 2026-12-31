import { execFileSync } from 'node:child_process';
import {
  readFileSync,
  mkdtempSync,
  mkdirSync,
  rmSync,
  writeFileSync,
  symlinkSync,
  realpathSync,
} from 'node:fs';
import { devNull, tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { adaptiveJobDocument } from '@relavium/authoring';
import type { AdaptiveAssignment } from '@relavium/core';
import type { LlmRequest, StreamChunk } from '@relavium/llm';
import { ReviewReads } from './review-reads.js';
import { captureSuppliedReview, observedReview } from './review-source.js';
import { assessAssignment } from './adaptive-report.js';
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
async function run(
  assignment: AdaptiveAssignment,
  script: StreamChunk[],
  allowed = true,
  fixture = project(),
  trace?: (path: string, signal?: { readonly aborted: boolean }) => void | Promise<void>,
  ...further: StreamChunk[][]
) {
  const { home, dir } = fixture;
  if (assignment.tools.includes('search_files')) rmSync(join(dir, 'docs', 'link'));
  const evidence = new AdaptiveEvidence(assignment);
  const attempts = { reserve: vi.fn(() => true), current: () => allowed };
  const sent: LlmRequest[] = [];
  const discovery: unknown[] = [];
  const record = <T>(value: T) => {
    discovery.push(value);
    return value;
  };
  const result = await runInlineWorkflow({
    inputs: { packet: 'assignment-42' },
    yaml: adaptiveJobDocument({ assignment, provider: 'anthropic', model: 'claude-sonnet-4-6' }),
    providers: scriptedResolver(
      [script, ...further, textTurn('{"result":"checked"}')],
      'anthropic',
      (req) => sent.push(req),
    ),
    homeDir: home,
    workspaceDir: dir,
    fsScopeTier: 'sandboxed',
    parentSpentMicrocents: () => 0,
    parentTools: assignment.tools,
    adaptive: {
      attempts,
      projectRead: evidence.projectRead,
      restrict: (fs) =>
        trace
          ? evidence.restrict({
              ...fs,
              readFile: (path, opts, signal) => {
                const pending = fs.readFile(path, opts, signal);
                const delay = trace(path, signal);
                return delay ? Promise.all([pending, delay]).then(([result]) => result) : pending;
              },
            })
          : evidence.restrict({
              ...fs,
              listDirectory: (...args) => fs.listDirectory(...args).then(record),
              ...(fs.searchFiles
                ? {
                    searchFiles: async (...args) => {
                      const found = await fs.searchFiles?.(...args);
                      if (!found) throw Error('Missing search result');
                      return record(found);
                    },
                  }
                : {}),
            }),
    },
  });
  return { result, dir, evidence, attempts, sent, discovery };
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
  it.each(['clipped', 'partial', 'empty', 'complete'] as const)(
    '2.7.C checks the actual discovery receipt before crediting a scout · %s',
    async (variant) => {
      const fixture = project();
      const dir = join(fixture.dir, 'docs');
      const search = variant === 'clipped' || variant === 'complete';
      if (search)
        writeFileSync(join(dir, 'item'), 'present ' + 'a'.repeat(variant === 'clipped' ? 2048 : 8));
      else {
        rmSync(join(dir, 'link'));
        if (variant === 'empty') rmSync(join(dir, 'item'));
        else for (let i = 0; i < 200; i++) writeFileSync(join(dir, 'entry-' + i), '');
      }
      const tool = search ? 'search_files' : 'list_directory';
      const assignment: AdaptiveAssignment = {
        ...task,
        role: 'scout',
        id: 'scout',
        dependsOn: [],
        tools: [tool],
        inputs: [{ id: 'files', kind: 'directory', path: 'docs' }],
      };
      const answer = JSON.stringify({
        examined: ['files'],
        areas: variant === 'empty' ? [] : [{ input: 'files', detail: 'Review docs/item' }],
        uncertainty: [],
      });
      const { sent, evidence, result, discovery } = await run(
        assignment,
        read('docs', tool, search ? { pattern: 'present' } : {}),
        true,
        fixture,
        undefined,
        textTurn(answer),
      );
      const outcome = assessAssignment(
        { assignment, attempt: 1, revision: 1 },
        evidence,
        result,
        [],
        true,
      );
      if (variant === 'clipped' || variant === 'partial') {
        expect(discovery).toHaveLength(1);
        expect(discovery[0]).toMatchObject(
          search
            ? { stats: { incomplete: false }, matches: [{ omittedBytes: 8 }] }
            : {
                entryLimit: 200,
                truncated: true,
              },
        );
        if (!search) expect(discovery[0]).toHaveProperty('entries.length', 200);
        expect(result.status).toBe('failed');
        expect(sent).toHaveLength(1);
        expect(evidence.examined).toEqual([]);
        expect(evidence.empty).toBe(false);
        expect(outcome.report).toBeUndefined();
        expect(outcome.result.state).toBe('failed');
        // Even a valid report from a complete attempt cannot replace this
        // attempt's missing receipt. The failed tool stopped its own turn.
        const other = project();
        writeFileSync(join(other.dir, 'docs', 'item'), 'present');
        const valid = await run(
          assignment,
          read('docs', tool, search ? { pattern: 'present' } : {}),
          true,
          other,
          undefined,
          textTurn(answer),
        );
        const attempt = { assignment, attempt: 1, revision: 1 };
        expect(assessAssignment(attempt, valid.evidence, valid.result, [], true).result.state).toBe(
          'usable',
        );
        expect(assessAssignment(attempt, evidence, valid.result, [], true).result).toMatchObject({
          state: 'failed',
          reason:
            'Incomplete inspection. Check file and directory targets and read the assigned inputs.',
        });
        expect(
          observedReview('worktree', evidence, {
            current: () => true,
            finished: () => true,
            startedAt: 0,
            now: () => 1,
          }),
        ).toBeUndefined();
      } else {
        expect(evidence.examined).toEqual(['files']);
        expect(outcome.result.state).toBe('usable');
        expect(outcome.report?.empty).toBe(variant === 'empty');
      }
    },
  );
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

it.each(['permission', 'completion', 'clock', 'close', 'origin', 'abort'] as const)(
  'retires an observation after a failed final %s check',
  async (loss) => {
    const { evidence } = await run(task, read('docs/item'));
    let now = 1;
    let active = false;
    let final = false;
    const controller = new AbortController();
    let close = () => {};
    const owner = {
      startedAt: 0,
      current: () => {
        if (final && loss === 'permission') throw Error('Unavailable reader');
        return true;
      },
      finished: () => {
        if (final && loss === 'completion') throw Error('Unknown completion');
        if (final && loss === 'close') close();
        if (final && loss === 'abort') controller.abort();
        return true;
      },
      now: () => {
        final = active;
        if (active && loss === 'clock') throw Error('No clock');
        return now++;
      },
    };
    const view = observedReview('worktree', evidence, owner);
    if (!view) throw Error('Missing observation');
    close = view.close;
    const { signal } = controller;
    expect(await view.recheck(signal)).toBeDefined();
    active = true;
    if (loss === 'origin') owner.startedAt++;
    expect(await view.recheck(signal)).toBeUndefined();
    active = false;
    final = false;
    owner.startedAt = 0;
    expect(await view.recheck(new AbortController().signal)).toBeUndefined();
    expect(observedReview('worktree', evidence, owner)).toBeUndefined();
  },
);

it('distinguishes a supplied collection from observations across a moving worktree', async () => {
  const fixture = project();
  const { home, dir } = fixture;
  const git = (...args: string[]) =>
    execFileSync(
      'git',
      ['-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', ...args],
      {
        cwd: dir,
        encoding: 'utf8',
        env: {
          PATH: process.env['PATH'],
          SystemRoot: process.env['SystemRoot'],
          HOME: home,
          GIT_CONFIG_NOSYSTEM: '1',
          GIT_CONFIG_GLOBAL: devNull,
        },
      },
    ).trim();
  git('init', '-q', '--initial-branch=development', '--template=');
  const file = (id: string) => join(dir, 'docs', id);
  writeFileSync(file('last'), 'last observation');
  writeFileSync(file('removed'), 'original third');
  git('add', 'docs/item', 'docs/last', 'docs/removed');
  git('commit', '-qm', 'initial');
  const first = git('rev-parse', 'HEAD');
  const originals = ['item', 'last', 'removed'].map((id) => ({
    id,
    path: 'docs/' + id,
    version: first,
    text: readFileSync(file(id), 'utf8'),
  }));
  const pages = [
    { offset: 0, total: 3, final: false, items: originals.slice(0, 2) },
    { offset: 2, total: 3, final: true, items: originals.slice(2) },
  ];
  let readable = false;
  const reader = {};
  const worker = { reader: {}, current: () => true };
  const owner = {
    project: dir,
    selector: 'supplied docs',
    excluded: [],
    current: () => true,
    canRead: (path: string) => readable || path !== 'docs/removed',
  };
  expect(captureSuppliedReview(owner, reader, pages)).toBeUndefined();
  readable = true;
  const frozen = captureSuppliedReview(owner, reader, pages);
  if (!frozen) throw Error('Missing supplied collection');
  const reads = new ReviewReads(frozen);
  const handles = originals.map(({ id }) => {
    const handle = reads.observe(id, worker);
    if (!handle) throw Error('Missing receipt');
    return handle;
  });
  writeFileSync(file('item'), 'committed replacement');
  git('commit', '-qam', 'move');
  expect(git('rev-parse', 'refs/heads/development')).not.toBe(first);
  writeFileSync(file('item'), 'uncommitted value');
  const listing = await run(
    {
      ...task,
      inputs: [{ kind: 'directory', path: 'docs', id: 'docs' }],
      tools: ['list_directory'],
    },
    read('docs', 'list_directory'),
    true,
    fixture,
  );
  expect(await listing.evidence.current(undefined)).toBe(true);
  const order: string[] = [];
  let checking = false;
  const { result, evidence, sent } = await run(
    { ...task, inputs: [...task.inputs, { kind: 'file', path: 'docs/last', id: 'last' }] },
    read('docs/item'),
    true,
    fixture,
    (path) => {
      if (!checking) return;
      order.push(path);
      if (path === 'docs/last') {
        writeFileSync(file('item'), 'changed during recheck');
        writeFileSync(file('added'), 'additional');
        rmSync(file('removed'));
      }
    },
    read('docs/last'),
  );
  expect(result.status).toBe('completed');
  expect(evidence.examined).toEqual(['item', 'last']);
  expect(sent).toHaveLength(3);
  const delivered = JSON.stringify(sent.at(-1)?.messages);
  expect(delivered).toContain('uncommitted value');
  expect(delivered).toContain('last observation');
  expect(delivered).not.toContain('committed replacement');
  const clock = {
    current: () => true,
    finished: () => result.status === 'completed',
    startedAt: 0,
    now: () => 5,
  };
  expect(observedReview('git', evidence, clock)).toBeUndefined();
  expect(observedReview('snapshot', evidence, clock)).toBeUndefined();
  const live = observedReview('worktree', evidence, clock);
  if (!live) throw Error('Missing live observation');
  const { signal } = new AbortController();
  checking = true;
  expect(await live.recheck(signal)).toEqual({
    source: 'worktree',
    startedAt: 0,
    observedThrough: 5,
    members: ['item', 'last'],
  });
  checking = false;
  expect(order).toEqual(['docs/item', 'docs/last']);
  expect(await listing.evidence.current(signal)).toBe(false);
  expect(await live.recheck(signal)).toBeUndefined();
  writeFileSync(file('item'), 'uncommitted value');
  expect(await live.recheck(signal)).toBeUndefined();
  expect(frozen.inventory.members).toEqual(['item', 'last', 'removed']);
  expect(frozen.inventory.current()).toBe(true);
  expect(handles.map((handle) => reads.view(handle, worker.reader))).toEqual(originals);
  readable = false;
  expect(frozen.inventory.current()).toBe(false);
  readable = true;
  for (const handle of handles) expect(reads.view(handle, worker.reader)).toBeUndefined();
  reads.close();
});

it.each(['close', 'withdraw'] as const)(
  'stops further reads on %s while the first read is pending',
  async (action) => {
    const fixture = project();
    writeFileSync(join(fixture.dir, 'docs', 'last'), 'final content');
    const reads: string[] = [];
    let inside = false;
    let first: { readonly aborted: boolean } | undefined;
    const { evidence } = await run(
      { ...task, inputs: [...task.inputs, { id: 'last', kind: 'file', path: 'docs/last' }] },
      read('docs/item'),
      true,
      fixture,
      (path, signal) => {
        if (inside) {
          reads.push(path);
          first ??= signal;
        }
      },
      read('docs/last'),
    );
    let allowed = true;
    const owner = { startedAt: 0, now: () => 1, finished: () => true, current: () => allowed };
    const view = observedReview('worktree', evidence, owner);
    if (!view) throw Error('Missing live view');
    inside = true;
    const { signal } = new AbortController();
    const pending = view.recheck(signal);
    expect(reads).toEqual(['docs/item']);
    if (action === 'close') view.close();
    else allowed = false;
    expect(await pending).toBeUndefined();
    expect(await evidence.current(undefined)).toBe(false);
    await expect(evidence.baseline(undefined)).rejects.toThrow('complete read');
    const linked = new AdaptiveEvidence(task, evidence);
    expect(await linked.current(undefined)).toBe(false);
    await expect(linked.baseline(undefined)).rejects.toThrow('complete read');
    expect(reads).toEqual(['docs/item']);
    if (action === 'close') expect(first?.aborted).toBe(true);
    expect(signal.aborted).toBe(false);
    allowed = true;
    expect(await view.recheck(signal)).toBeUndefined();
    expect(observedReview('worktree', evidence, owner)).toBeUndefined();
    const fresh = await run(task, read('docs/item'), true, fixture);
    expect(await observedReview('worktree', fresh.evidence, owner)?.recheck(signal)).toBeDefined();
  },
);

it('retires all readers immediately on cancellation without retaining a prior caller', async () => {
  let release = () => {};
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  let delay = false;
  let count = 0;
  const { evidence } = await run(task, read('docs/item'), true, project(), () => {
    if (delay && ++count === 1) return held;
    return;
  });
  const owner = { startedAt: 0, now: () => 1, current: () => true, finished: () => true };
  const view = observedReview('worktree', evidence, owner);
  if (!view) throw Error('Missing live view');
  const done = new AbortController();
  expect(await view.recheck(done.signal)).toBeDefined();
  done.abort();
  delay = true;
  const caller = new AbortController();
  const first = view.recheck(caller.signal);
  try {
    expect(count).toBe(1);
    caller.abort();
    expect(await view.recheck(new AbortController().signal)).toBeUndefined();
    expect(count).toBe(1);
  } finally {
    release();
    await first;
  }
  expect(await first).toBeUndefined();
});
