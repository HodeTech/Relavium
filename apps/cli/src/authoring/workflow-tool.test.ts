import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { ToolDispatchError } from '@relavium/core';
import { afterEach, describe, expect, it } from 'vitest';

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
  it('keeps an uncertain native write classified as needing attention', () => {
    expect(isEffectAttention(new UncertainWrite())).toBe(true);
    expect(isEffectAttention(new Error('ordinary refusal'))).toBe(false);
  });

  it('validates the YAML as a generated workflow and publishes it once', async () => {
    const { cwd, home } = project();
    const author = createWorkflowAuthorDelegate({ cwd, home });
    const result = await author({ slug: 'review-pr', yaml: VALID });
    expect(result.status, result.status === 'refused' ? result.reason : '').toBe('saved');
    if (result.status !== 'saved') return;
    expect(result.slug).toBe('review-pr');
    expect(result.display).toBe('.relavium/workflows/review-pr.relavium.yaml');
    const file = join(cwd, '.relavium', 'workflows', 'review-pr.relavium.yaml');
    expect(existsSync(file)).toBe(true);
    expect(readFileSync(file, 'utf8')).toContain('id: review-pr');
    // A second write never overwrites the reviewed file.
    const again = await author({ slug: 'review-pr', yaml: VALID });
    expect(again.status).toBe('refused');
    if (again.status === 'refused') expect(again.reason).toContain('already exists');
  });

  it('refuses a malformed document, an agent, a wider tool grant and a mismatched slug', async () => {
    const { cwd, home } = project();
    const author = createWorkflowAuthorDelegate({ cwd, home });
    for (const [slug, yaml] of [
      ['review', 'not: a workflow'],
      ['review', 'id: agent\nprovider: anthropic\nmodel: claude-sonnet-4-6\nsystem_prompt: x\n'],
      ['review', VALID.replace('tools: [read_file]', 'tools: [write_file]')],
      ['other', VALID],
    ] as const) {
      const result = await author({ slug, yaml });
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
  it('coalesces a repeated request and drains what the host should launch', () => {
    const queue = createWorkflowRunQueue();
    void queue.request({ workflow: 'review-pr' });
    void queue.request({ workflow: 'deploy' });
    void queue.request({ workflow: 'review-pr' });
    expect(queue.drain()).toEqual([{ workflow: 'deploy' }, { workflow: 'review-pr' }]);
    expect(queue.drain()).toEqual([]);
  });

  it('bounds one turn to four distinct launches and coalesces repeats within it', async () => {
    const queue = createWorkflowRunQueue();
    for (const workflow of ['a', 'b', 'c', 'd']) void queue.request({ workflow });
    const overflow = queue.request({ workflow: 'e' });
    await expect(overflow).resolves.toMatchObject({ status: 'refused' });
    expect(queue.drain()).toHaveLength(4);
  });

  it('clear drops requests a stopped or cancelled chat must not launch', () => {
    const queue = createWorkflowRunQueue();
    void queue.request({ workflow: 'review-pr' });
    queue.clear();
    expect(queue.drain()).toEqual([]);
  });
});
