import { recordingCase, verifyRecording } from '../diagnostics/recording.test-support.js';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  workflowReviewDocument,
  projectReviewPage,
  REVIEW_START,
} from '../render/tui/tool-review-projection.js';
import {
  BUILTIN_TOOLS,
  createInMemoryEffectJournal,
  createToolRegistry,
  ToolDeniedByUserError,
  ToolDispatchError,
  unwrapUntrusted,
  type ToolApprovalDecision,
} from '@relavium/core';
import * as drafts from './draft.js';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  createWorkflowAuthorDelegate,
  createWorkflowRunQueue,
  isEffectAttention,
} from './workflow-tool.js';

class UncertainWrite extends ToolDispatchError {
  readonly code = 'execution_failed' as const;
  readonly runErrorCode = 'effect_needs_attention' as const;
  readonly retryable = false;
  constructor() {
    super('filesystem write or cleanup could not be confirmed', undefined, undefined, false);
  }
}

const VALID = `schema_version: '1.0'
workflow:
  id: review-pr
  agents:
    - id: reviewer
      provider: anthropic
      model: claude-sonnet-4-6
      system_prompt: Review the supplied description.
      tools: [read_file]
  nodes:
    - { id: start, type: input }
    - { id: review, type: agent, agent_ref: reviewer }
    - { id: result, type: output }
  edges:
    - { from: start, to: review }
    - { from: review, to: result }
`;

const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function project(): { readonly cwd: string; readonly home: string } {
  const base = mkdtempSync(join(tmpdir(), 'relavium-workflow-tool-'));
  roots.push(base);
  const cwd = join(base, 'project');
  const home = join(base, 'operator');
  mkdirSync(cwd);
  mkdirSync(home);
  return { cwd, home };
}

describe('the model-facing workflow author', () => {
  it('pins the exact normalized file before publication, without starting a run', async () => {
    const { cwd, home } = project();
    const author = createWorkflowAuthorDelegate({
      cwd,
      home,
      launch: () => {
        throw new Error('unexpected run');
      },
    });
    const request = { slug: 'review-pr', yaml: '# source comment\n' + VALID };
    const prepared = author.prepare(request);
    if (prepared.status !== 'ready') throw new Error(prepared.reason);
    expect(existsSync(join(cwd, '.relavium'))).toBe(false);
    expect(prepared.review.fields.map((f) => f.name)).toEqual(
      expect.arrayContaining(['Inputs', 'Steps', 'Tools', 'Models', 'Assumptions', 'YAML']),
    );
    expect(prepared.review.fields.find((f) => f.name === 'Tools')?.value).toEqual('read_file');
    const doc = workflowReviewDocument(prepared.review);
    expect(doc.valid).toBe(true);
    const withYaml = (value: string) =>
      workflowReviewDocument({
        ...prepared.review,
        fields: [...prepared.review.fields.slice(0, -1), { name: 'YAML', value }],
      });
    expect(withYaml('a'.repeat(48_000)).valid).toBe(true);
    expect(withYaml('a'.repeat(48_001)).valid).toBe(false);
    expect(withYaml('Bearer sk-proj-abcdefghijklmnopqrstuvw').valid).toBe(false);
    expect(projectReviewPage(doc, REVIEW_START, 78, 80).rows.join('\n')).toContain(
      'YAML 1 schema_version',
    );
    const multiline = workflowReviewDocument({
      ...prepared.review,
      fields: prepared.review.fields.map((field) =>
        field.name === 'Assumptions' ? { ...field, value: 'one\ntwo' } : field,
      ),
    });
    expect(multiline.lines.find((line) => line.label.startsWith('YAML '))?.label).toBe('YAML 1');
    const content = prepared.review.fields.at(-1)?.value;
    expect(content).not.toContain('source comment');
    request.yaml = 'a different document';
    const saved = await prepared.publish();
    if (saved.status !== 'saved') throw new Error(saved.reason);
    expect(saved.note).toContain('/workflows');
    expect(saved.note).toContain('does not authorize a run');
    expect(readFileSync(join(cwd, saved.display), 'utf8')).toEqual(content);
    await expect(prepared.publish()).resolves.toMatchObject({ status: 'refused' });
  });

  it('keeps the project policy target and shows the actual destination from a nested folder', () => {
    const { cwd, home } = project();
    const nested = join(cwd, 'subdir');
    mkdirSync(nested);
    mkdirSync(join(cwd, '.relavium', 'workflows'), { recursive: true });
    const prepared = createWorkflowAuthorDelegate({ cwd: nested, home }).prepare({
      slug: 'review-pr',
      yaml: VALID,
    });
    if (prepared.status !== 'ready') throw new Error(prepared.reason);
    expect(prepared.review.target).toBe('.relavium/workflows/review-pr.relavium.yaml');
    expect(prepared.review.fields[0]?.value).toContain(
      join('..', '.relavium', 'workflows', 'review-pr.relavium.yaml'),
    );
    expect(workflowReviewDocument(prepared.review).valid).toBe(true);
  });
  it('checks a selected snapshot again as publication crosses an asynchronous boundary', async () => {
    const { cwd, home } = project();
    const chosen = createWorkflowAuthorDelegate({ cwd, home }).prepare({
      slug: 'review-pr',
      yaml: VALID,
    });
    if (chosen.status !== 'ready') throw new Error(chosen.reason);
    let live = true;
    const writing = chosen.publish(undefined, () => live);
    live = false;
    const result = await writing;
    expect(result.status === 'refused' && result.reason).toContain('approval expired');
    expect(existsSync(join(cwd, '.relavium', 'workflows', 'review-pr.relavium.yaml'))).toBe(false);
  });
  it.each(['directory', 'marker', 'plan', 'abort'])(
    'refuses stale publication after %s',
    async (change) => {
      const { cwd, home } = project();
      let canSave = true;
      const author = createWorkflowAuthorDelegate({ cwd, home, canSave: () => canSave });
      const prepared = author.prepare({ slug: 'review-pr', yaml: VALID });
      if (prepared.status !== 'ready') throw new Error(prepared.reason);
      const controller = new AbortController();
      if (change === 'directory')
        mkdirSync(join(cwd, '.relavium', 'workflows'), { recursive: true });
      if (change === 'marker') mkdirSync(join(cwd, '.relavium'));
      if (change === 'plan') canSave = false;
      if (change === 'abort') controller.abort();
      await expect(prepared.publish(controller.signal)).resolves.toMatchObject({
        status: 'refused',
      });
      expect(existsSync(join(cwd, '.relavium', 'workflows', 'review-pr.relavium.yaml'))).toBe(
        false,
      );
    },
  );

  it('stops on uncertain publication and never reuses the confirmation', async () => {
    const prepared = createWorkflowAuthorDelegate(project()).prepare({
      slug: 'review-pr',
      yaml: VALID,
    });
    if (prepared.status !== 'ready') throw new Error(prepared.reason);
    const error = new UncertainWrite();
    const writer = vi.spyOn(drafts, 'saveDraft').mockRejectedValueOnce(error);
    try {
      await expect(prepared.publish()).rejects.toBe(error);
      await expect(prepared.publish()).resolves.toMatchObject({ status: 'refused' });
      expect(writer).toHaveBeenCalledOnce();
    } finally {
      writer.mockRestore();
    }
  });

  it('keeps an uncertain native write classified as needing attention', () => {
    expect(isEffectAttention(new UncertainWrite())).toBe(true);
    expect(isEffectAttention(new Error('ordinary refusal'))).toBe(false);
  });

  recordingCase(
    'keeps draft reviews quiet and records each notice once on publication',
    async () => {
      const author = createWorkflowAuthorDelegate(project());
      const request = {
        slug: 'review-pr',
        yaml: VALID.replace(
          'Review the supplied description.',
          'PRIVATE_PROMPT' + 'x'.repeat(16385),
        ).replace('      tools:', '      max_tokens: 1000000\n      tools:'),
      };
      await verifyRecording([], () => {
        expect(author.prepare(request).status).toBe('ready');
      });
      const prepared = author.prepare(request);
      if (prepared.status !== 'ready') throw new Error(prepared.reason);
      await verifyRecording(['scan_incomplete', 'authoring_advisory'], async () => {
        expect((await prepared.publish()).status).toBe('saved');
      });
    },
  );

  it('validates the YAML as a generated workflow and publishes it once', async () => {
    const { cwd, home } = project();
    const author = createWorkflowAuthorDelegate({ cwd, home });
    const request = { slug: 'review-pr', yaml: VALID };
    await expect(author(request)).resolves.toMatchObject({
      status: 'refused',
      reason: 'Interactive review is required before saving.',
    });
    const prepared = author.prepare(request);
    if (prepared.status !== 'ready') throw new Error(prepared.reason);
    expect(prepared.review.fields[0]?.value).toContain('agents');
    const result = await prepared.publish();
    expect(result.status, result.status === 'refused' ? result.reason : '').toBe('saved');
    if (result.status !== 'saved') return;
    expect(result.slug).toBe('review-pr');
    expect(result.display).toBe('.relavium/workflows/review-pr.relavium.yaml');
    const file = join(cwd, '.relavium', 'workflows', 'review-pr.relavium.yaml');
    expect(existsSync(file)).toBe(true);
    expect(readFileSync(file, 'utf8')).toContain('id: review-pr');
    // A second write never overwrites the reviewed file.
    const again = await author({ slug: 'review-pr', yaml: VALID });
    expect(again).toEqual({
      status: 'refused',
      reason: 'Interactive review is required before saving.',
    });
    const second = author.prepare(request);
    if (second.status !== 'ready') throw new Error(second.reason);
    await expect(second.publish()).resolves.toMatchObject({ status: 'refused' });
    expect(readFileSync(file, 'utf8')).toEqual(prepared.review.fields.at(-1)?.value);
  });

  it.each(['free', 'workflow', 'agent', 'invalid'] as const)(
    'keeps %s catalog membership out of the model response before review',
    async (kind) => {
      const { cwd, home } = project();
      const dir = join(cwd, '.relavium', 'workflows');
      mkdirSync(dir, { recursive: true });
      const agents = join(cwd, '.relavium', 'agents');
      mkdirSync(agents);
      const target = join(dir, 'review-pr.relavium.yaml');
      const occupied =
        kind === 'agent'
          ? join(agents, 'other.agent.yaml')
          : kind === 'workflow'
            ? join(dir, 'other.yaml')
            : target;
      const original =
        kind === 'agent'
          ? 'id: review-pr\nprovider: anthropic\nmodel: claude-sonnet-4-6\nsystem_prompt: Existing agent.\n'
          : kind === 'workflow'
            ? VALID
            : 'invalid';
      if (kind !== 'free') writeFileSync(occupied, original);
      const registry = createToolRegistry({ tools: BUILTIN_TOOLS, host: {} });
      const authorWorkflow = createWorkflowAuthorDelegate({ cwd, home });
      const confirm = vi.fn(
        (): Promise<ToolApprovalDecision> => Promise.resolve({ outcome: 'reject' }),
      );
      const dispatch = () =>
        registry.dispatch(
          {
            type: 'tool_call',
            id: 'call',
            name: 'author_workflow',
            args: { slug: 'review-pr', yaml: VALID },
          },
          {
            nodeId: 'chat',
            grantedToolIds: new Set(['author_workflow']),
            config: {},
            toolPolicy: {},
            fsScope: 'sandboxed',
            gateApproved: false,
            effectSlot: 0,
            effects: createInMemoryEffectJournal({
              kind: 'run',
              runId: 'run',
              nodeId: 'chat',
              attempt: 1,
            }),
            approval: { confirm },
            authorWorkflow,
          },
        );
      await expect(dispatch()).rejects.toBeInstanceOf(ToolDeniedByUserError);
      expect(confirm).toHaveBeenCalledOnce();
      if (kind !== 'free') {
        confirm.mockResolvedValueOnce({ outcome: 'approve' });
        const result = await dispatch();
        expect(unwrapUntrusted(result.toolResult)).toMatchObject({
          isError: true,
          result: {
            status: 'refused',
            reason: 'The workflow could not be saved. Review the destination in /workflows.',
          },
        });
        expect(readFileSync(occupied, 'utf8')).toBe(original);
      }
      if (kind !== 'invalid') expect(existsSync(target)).toBe(false);
    },
  );

  it('refuses a malformed document, an agent, a wider tool grant and a mismatched slug', () => {
    const { cwd, home } = project();
    const author = createWorkflowAuthorDelegate({ cwd, home });
    for (const [slug, yaml] of [
      ['review', 'not: a workflow'],
      ['review', 'id: agent\nprovider: anthropic\nmodel: claude-sonnet-4-6\nsystem_prompt: x\n'],
      ['review', VALID.replace('tools: [read_file]', 'tools: [write_file]')],
      ['other', VALID],
    ] as const) {
      const result = author.prepare({ slug, yaml });
      expect(result.status, `${slug}: ${yaml.slice(0, 30)}`).toBe('refused');
    }
    expect(existsSync(join(cwd, '.relavium'))).toBe(false);
  });

  it('keeps the field-named graph reason for a node grant that widens the agent', async () => {
    const { cwd, home } = project();
    const author = createWorkflowAuthorDelegate({ cwd, home });
    const widened = VALID.replace(
      '    - { id: review, type: agent, agent_ref: reviewer }',
      '    - { id: review, type: agent, agent_ref: reviewer, tools: [list_directory] }',
    );
    const result = await author({ slug: 'review-pr', yaml: widened });
    expect(result.status).toBe('refused');
    if (result.status !== 'refused') return;
    expect(result.reason).toContain('tools');
    expect(result.reason).toContain('narrow');
    expect(result.reason).not.toBe('The workflow could not be saved.');
    expect(existsSync(join(cwd, '.relavium'))).toBe(false);
  });

  it('a Plan-mode save refusal writes nothing', async () => {
    const { cwd, home } = project();
    const author = createWorkflowAuthorDelegate({ cwd, home, canSave: () => false });
    const result = await author({ slug: 'review-pr', yaml: VALID });
    expect(result).toEqual({
      status: 'refused',
      reason: 'Switch out of Plan mode to save a workflow.',
    });
    expect(existsSync(join(cwd, '.relavium'))).toBe(false);
  });
});

describe('the model-facing workflow run queue', () => {
  const path = { path: 'project', dev: '0', ino: '1' };
  const selection = {
    digest: 'reviewed',
    expectedSourceDigest: 'draft',
    expectedArtifactIdentity: { workspace: path, artifact: path, project: path },
    reviewedReferences: null,
    requireSandboxed: false,
  };
  const select = () => Promise.resolve(selection);
  it('coalesces a repeated request and drains what the host should launch', async () => {
    const queue = createWorkflowRunQueue(select);
    await queue.request({ workflow: 'review-pr' });
    await queue.request({ workflow: 'deploy' });
    await queue.request({ workflow: 'review-pr' });
    expect(queue.drain()).toEqual([
      { workflow: 'deploy', review: selection },
      { workflow: 'review-pr', review: selection },
    ]);
    expect(queue.drain()).toEqual([]);
  });

  it('bounds one turn to four distinct launches and coalesces repeats within it', async () => {
    const queue = createWorkflowRunQueue(select);
    for (const workflow of ['a', 'b', 'c', 'd']) await queue.request({ workflow });
    const overflow = queue.request({ workflow: 'e' });
    await expect(overflow).resolves.toMatchObject({ status: 'refused' });
    expect(queue.drain()).toHaveLength(4);
  });

  it('clear drops requests a stopped or cancelled chat must not launch', async () => {
    const queue = createWorkflowRunQueue(select);
    await queue.request({ workflow: 'review-pr' });
    queue.clear();
    expect(queue.drain()).toEqual([]);
  });
});
