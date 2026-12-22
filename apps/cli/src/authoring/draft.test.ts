import { recordingCase, verifyRecording } from '../diagnostics/recording.test-support.js';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, existsSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AUTHORING_EXAMPLE, parseWorkflow } from '@relavium/core';
import { detectAndParse, serializeAuthored } from '@relavium/authoring';
import { createProviderResolver } from '../engine/providers.js';
import {
  draftDestination,
  sameDraftDestination,
  renameDraft,
  makeAgentStarterDraft,
  makeModelStarterDraft,
  generateDraft,
  makeStarterDraft,
  saveDraft,
  type DraftHostOptions,
  type DraftDestination,
} from './draft.js';

describe('reviewed authoring drafts', () => {
  let root: string;
  let options: DraftHostOptions;
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'relavium-draft-'));
    const cwd = join(root, 'project');
    const home = join(root, 'operator');
    mkdirSync(cwd);
    mkdirSync(home);
    options = { cwd, home };
  });
  afterEach(() => rmSync(root, { recursive: true, force: true }));

  it('builds a deterministic starter without creating any project files', () => {
    const draft = makeStarterDraft(options);
    expect(parseWorkflow(draft.content).workflow.nodes.map((node) => node.type)).toEqual([
      'input',
      'transform',
      'output',
    ]);
    expect(existsSync(join(options.cwd, '.relavium'))).toBe(false);
    expect(draftDestination(draft, options).display).toContain('first-workflow.relavium.yaml');
  });

  it('compares the reviewed destination identity, not just its display or path', () => {
    const reviewed: DraftDestination = {
      path: '/project/workflows/starter.yaml',
      projectDirectory: '/project',
      display: 'workflows/starter.yaml',
      rootIdentity: { path: '/project', dev: '1', ino: '2' },
      workspaceIdentity: { path: '/project/workspace', dev: '1', ino: '3' },
      parentIdentity: { path: '/project/workflows', dev: '1', ino: '4' },
    };
    expect(sameDraftDestination({ ...reviewed }, reviewed)).toBe(true);
    expect(sameDraftDestination({ ...reviewed, parentIdentity: undefined }, reviewed)).toBe(false);
    for (const key of ['rootIdentity', 'workspaceIdentity', 'parentIdentity'] as const) {
      const identity = reviewed[key];
      if (identity === undefined) throw new Error('Missing fixture identity.');
      expect(
        sameDraftDestination({ ...reviewed, [key]: { ...identity, ino: '5' } }, reviewed),
      ).toBe(false);
    }
  });
  it('offers configured-model examples and recovers a name collision by renaming', () => {
    const configured = {
      ...options,
      route: () => {
        const selected = {
          provider: 'openai' as const,
          model: 'fixture-model',
          route: 'default',
          routeKey: 'private-key',
        };
        return { ...selected, deployment: selected };
      },
    };
    for (const starter of [makeModelStarterDraft, makeAgentStarterDraft]) {
      expect(starter(configured).content).not.toMatch(/deployment|routeKey|private-key/u);
    }
    expect(makeModelStarterDraft(configured).routes).toEqual(['openai / fixture-model']);
    expect(makeAgentStarterDraft(configured)).toMatchObject({
      kind: 'agent',
      routes: ['openai / fixture-model'],
    });
    const first = makeStarterDraft(options);
    const catalog = join(options.cwd, '.relavium', 'workflows');
    mkdirSync(catalog, { recursive: true });
    writeFileSync(join(catalog, 'existing.relavium.yaml'), first.content);
    expect(() => draftDestination(first, options)).toThrow();
    const renamed = renameDraft(first, 'Another workflow', options);
    expect(parseWorkflow(renamed.content).workflow.id).toBe('another-workflow');
    expect(draftDestination(renamed, options).display).toContain('another-workflow');
  });

  it('uses only an auxiliary request, corrects once and retains exact canonical YAML', async () => {
    const generate = vi
      .fn<NonNullable<DraftHostOptions['generate']>>()
      .mockResolvedValueOnce({
        kind: 'completed',
        stopReason: 'stop',
        text: 'not a workflow',
        content: [],
        usage: { input: 1, output: 1 },
      })
      .mockResolvedValueOnce({
        kind: 'completed',
        stopReason: 'stop',
        text: AUTHORING_EXAMPLE,
        content: [],
        usage: { input: 1, output: 1 },
      });
    const result = await generateDraft(
      'Summarize text',
      {
        ...options,
        route: () => ({ provider: 'anthropic', model: 'claude-sonnet-4-6' }),
        providers: createProviderResolver({}),
        generate,
      },
      new AbortController().signal,
    );
    expect(result.generated).toBe(true);
    expect(result.content).toBe(
      serializeAuthored(detectAndParse(AUTHORING_EXAMPLE, 'example', '.relavium.yaml')),
    );
    expect(generate).toHaveBeenCalledTimes(2);
    expect(generate.mock.calls[0]?.[0]).toMatchObject({
      prompt: 'authoring',
      model: 'claude-sonnet-4-6',
      maxOutputTokens: 4096,
    });
    expect(generate.mock.calls[1]?.[0].user).not.toContain('not a workflow');
    expect(existsSync(join(options.cwd, '.relavium'))).toBe(false);
  });
  recordingCase('records each rejected generated definition once across correction', async () => {
    await verifyRecording(['validation_failed', 'validation_failed'], async () => {
      await expect(
        generateDraft(
          'Summarize text',
          {
            ...options,
            route: () => ({ provider: 'anthropic', model: 'claude-sonnet-4-6' }),
            providers: createProviderResolver({}),
            generate: () =>
              Promise.resolve({
                kind: 'completed',
                stopReason: 'stop',
                text: 'PRIVATE_NOT_A_WORKFLOW',
                content: [],
                usage: { input: 1, output: 1 },
              }),
          },
          new AbortController().signal,
        ),
      ).rejects.toThrow('two attempts');
    });
  });
  it('refuses a credential-shaped description before any provider call', async () => {
    const generate = vi.fn<NonNullable<DraftHostOptions['generate']>>();
    await expect(
      generateDraft(
        `Create a workflow that uses sk-ant-api03-${'a'.repeat(40)}`,
        {
          ...options,
          route: () => ({ provider: 'anthropic', model: 'claude-sonnet-4-6' }),
          providers: createProviderResolver({}),
          generate,
        },
        new AbortController().signal,
      ),
    ).rejects.toThrow(/credential/iu);
    expect(generate).not.toHaveBeenCalled();
  });

  it('provisions missing catalog directories inside an already initialized project', async () => {
    const marker = join(options.cwd, '.relavium');
    mkdirSync(marker);
    const draft = makeStarterDraft(options);
    const destination = draftDestination(draft, options);
    expect(destination.parentIdentity).toBeUndefined();
    const saved = await saveDraft(draft, destination, options, new AbortController().signal);
    expect(readFileSync(saved.path, 'utf8')).toBe(draft.content);
    expect(existsSync(join(marker, 'agents'))).toBe(true);
  });

  it('requires save authority and writes only the reviewed file without overwriting', async () => {
    const draft = makeStarterDraft(options);
    const dest = draftDestination(draft, options);
    await expect(
      saveDraft(draft, dest, { ...options, canSave: () => false }, new AbortController().signal),
    ).rejects.toThrow(/Plan mode/);
    expect(existsSync(dest.path)).toBe(false);
    const saved = await saveDraft(draft, dest, options, new AbortController().signal);
    expect(readFileSync(saved.path, 'utf8')).toBe(draft.content);
    await expect(saveDraft(draft, dest, options, new AbortController().signal)).rejects.toThrow();
  });
});
