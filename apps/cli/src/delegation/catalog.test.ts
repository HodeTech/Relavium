import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { serializeAgent, type AgentDefinition } from '@relavium/core';
import * as preflight from '../authoring/preflight.js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  buildEphemeralAgent,
  clampCatalogAgent,
  listDelegableAgents,
  normalizeDelegatedTask,
  renderDelegatedTask,
  resolveCatalogAgent,
  saveDelegatedDefinition,
} from './catalog.js';

let root: string;
let home: string;

beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'relavium-delegation-catalog-')));
  home = realpathSync(mkdtempSync(join(tmpdir(), 'relavium-delegation-home-')));
  mkdirSync(join(root, '.relavium', 'agents'), { recursive: true });
});

afterEach(() => {
  vi.restoreAllMocks();
  rmSync(root, { recursive: true, force: true });
  rmSync(home, { recursive: true, force: true });
});

const CATALOG_AGENT: AgentDefinition = {
  id: 'reviewer',
  name: 'Reviewer',
  description: 'Read-only change reviewer',
  provider: 'anthropic',
  model: 'claude-test',
  system_prompt: 'Review the change.',
  tools: ['read_file', 'write_file', 'run_command'],
};

const PARENT: AgentDefinition = {
  id: 'relavium-chat',
  provider: 'anthropic',
  model: 'claude-test',
  system_prompt: 'parent',
  tools: ['read_file', 'git_inspect', 'write_file'],
};

function writeCatalogAgent(agent: AgentDefinition): void {
  writeFileSync(join(root, '.relavium', 'agents', `${agent.id}.agent.yaml`), serializeAgent(agent));
}

const opts = () => ({ cwd: root, projectConfigDir: join(root, '.relavium'), homeDir: home });

describe('the project catalog as a delegation source', () => {
  it('rejects an ambiguous in-file id regardless of discovery order', () => {
    writeFileSync(
      join(root, '.relavium', 'agents', 'alpha.agent.yaml'),
      serializeAgent(CATALOG_AGENT),
    );
    writeFileSync(
      join(root, '.relavium', 'agents', 'reviewer.agent.yaml'),
      serializeAgent({ ...CATALOG_AGENT, id: 'bravo' }),
    );
    // A valid entry uses the authored id. A filename does not grant another alias.
    expect(resolveCatalogAgent('reviewer', opts())?.id).toBe('reviewer');
    expect(resolveCatalogAgent('alpha', opts())).toBeUndefined();
    writeFileSync(
      join(root, '.relavium', 'agents', 'duplicate.agent.yaml'),
      serializeAgent(CATALOG_AGENT),
    );
    expect(() => resolveCatalogAgent('reviewer', opts())).toThrow(/ambiguous/i);
    expect(listDelegableAgents(opts()).map((item) => item.id)).toEqual(['bravo']);
    expect(resolveCatalogAgent('bravo', opts())?.id).toBe('bravo');
  });
  it('lists valid agents, resolves by id and clamps a grant to the read-only floor', () => {
    writeCatalogAgent(CATALOG_AGENT);
    expect(listDelegableAgents(opts())).toEqual([
      {
        id: 'reviewer',
        name: 'Reviewer',
        description: 'Read-only change reviewer',
        tools: ['read_file', 'write_file', 'run_command'],
      },
    ]);
    const found = resolveCatalogAgent('reviewer', opts());
    expect(found?.id).toBe('reviewer');
    expect(resolveCatalogAgent('missing', opts())).toBeUndefined();
    const clamped = clampCatalogAgent(CATALOG_AGENT, ['read_file', 'git_inspect']);
    expect(clamped.agent.tools).toEqual(['read_file']);
    expect(clamped.omittedTools).toEqual(['write_file', 'run_command']);
  });

  it('never infers read or delegation access from an omitted authored grant', () => {
    const agent = { ...CATALOG_AGENT };
    delete agent.tools;
    writeCatalogAgent(agent);
    const parsed = resolveCatalogAgent(agent.id, opts());
    if (!parsed) throw new Error('Missing authored agent');
    const parent = ['read_file', 'delegate_task', 'ask_user'];
    for (const definition of [parsed, { ...parsed, tools: [] }]) {
      expect(clampCatalogAgent(definition, parent, parent).agent.tools).toEqual([]);
    }
  });

  it('lists nothing without a project and ignores an invalid file', () => {
    expect(listDelegableAgents({ ...opts(), projectConfigDir: undefined })).toEqual([]);
    writeFileSync(join(root, '.relavium', 'agents', 'broken.agent.yaml'), 'id: [');
    expect(listDelegableAgents(opts())).toEqual([]);
  });
});

describe('the ephemeral specialist definition', () => {
  it('builds a validated read-only agent and keeps the role out of the system prompt', () => {
    const built = buildEphemeralAgent({
      spec: {
        name: 'Data-loss reviewer',
        role: 'Focus on migration safety',
        task: 'Review the change',
        tools: ['read_file', 'run_command'],
      },
      parent: PARENT,
      parentTools: ['read_file', 'git_inspect'],
      fallbackSlug: 'worker-fallback',
    });
    expect(built.agent.id).toBe('data-loss-reviewer');
    expect(built.agent.tools).toEqual(['read_file']);
    expect(built.omittedTools).toEqual(['run_command']);
    expect(built.agent.system_prompt).not.toContain('Focus on migration safety');
    expect(built.agent.system_prompt).toContain('supplied text is sufficient');
    expect(built.agent.system_prompt).toContain('Distinguish the observed behavior');
    expect(
      renderDelegatedTask({ task: 'Review the change' }, 'Focus on migration safety'),
    ).toContain('Focus on migration safety');
    expect(built.agent.limits?.max_turns).toBe(8);
  });

  it('refuses a secret-shaped role or task', () => {
    expect(() =>
      buildEphemeralAgent({
        spec: {
          name: 'leak',
          task: 'use sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123456789ABCDEF',
        },
        parent: PARENT,
        parentTools: ['read_file'],
        fallbackSlug: 'worker',
      }),
    ).toThrow(/credential-shaped/u);
  });

  it('normalizes a task string or object and refuses a malformed one', () => {
    expect(normalizeDelegatedTask('review it')).toEqual({ task: 'review it' });
    expect(normalizeDelegatedTask({ task: 'review it', files: ['a.ts'] })).toEqual({
      task: 'review it',
      files: ['a.ts'],
    });
    expect(() => normalizeDelegatedTask({ nope: true })).toThrow(/task string/u);
    expect(() => normalizeDelegatedTask('')).toThrow(/task string/u);
  });
});

describe('the reviewed save', () => {
  it('writes a project definition once and refuses a second overwrite', () => {
    const saved = saveDelegatedDefinition(CATALOG_AGENT, {
      destination: 'project',
      ...opts(),
      assertAdmitting: () => undefined,
    });
    expect(saved).toEqual({
      status: 'saved',
      path: '.relavium/agents/reviewer.agent.yaml',
    });
    expect(
      readFileSync(join(root, '.relavium', 'agents', 'reviewer.agent.yaml'), 'utf8'),
    ).toContain('system_prompt: Review the change.');
    const again = saveDelegatedDefinition(CATALOG_AGENT, {
      destination: 'project',
      ...opts(),
      assertAdmitting: () => undefined,
    });
    expect(again).toHaveProperty('reason');
    expect(again).not.toHaveProperty('status');
  });

  it('keeps a tool-free specialist in the personal library through the reviewed generated path', () => {
    vi.spyOn(preflight, 'withAuthoringFacts').mockImplementation((_home, action) =>
      action({
        unwired: [],
        maxOutputTokens: () => 1024,
        verifiedTextChatRoute: () => true,
        catalog: (model, provider) =>
          provider === 'anthropic' && model === 'claude-sonnet-4-6'
            ? {
                tools: true,
                streaming: true,
                parallelToolCalls: true,
                vision: false,
                promptCache: false,
                reasoning: false,
                media: {
                  input: { image: false, audio: false, video: false, document: false },
                  outputCombinations: [],
                },
              }
            : undefined,
      }),
    );
    const toolFree: AgentDefinition = {
      id: 'summary-writer',
      provider: 'anthropic',
      model: 'claude-sonnet-4-6',
      system_prompt: 'Write a concise summary.',
      tools: [],
    };
    const saved = saveDelegatedDefinition(toolFree, {
      destination: 'library',
      ...opts(),
      ownerSessionId: 'session-1',
      mode: () => 'ask',
      route: () => ({ provider: 'anthropic', model: 'claude-sonnet-4-6' }),
      providers: {
        resolveProvider: () => undefined,
        keyFor: () => {
          throw new Error('no key');
        },
      },
      assertAdmitting: () => undefined,
    });
    expect(saved).toEqual({ status: 'saved', path: 'personal library' });
  });

  it('refuses the personal library for a tool-using or unowned definition', () => {
    const withTools = saveDelegatedDefinition(CATALOG_AGENT, {
      destination: 'library',
      ...opts(),
      assertAdmitting: () => undefined,
    });
    expect(withTools).toEqual({
      reason:
        'A specialist with tools can be saved to the project only; the personal library stores tool-free definitions.',
    });
    const toolFree: AgentDefinition = { ...CATALOG_AGENT, tools: [] };
    const unowned = saveDelegatedDefinition(toolFree, {
      destination: 'library',
      ...opts(),
      assertAdmitting: () => undefined,
    });
    expect(unowned).toEqual({
      reason: 'The personal library needs an owning chat and a verified route.',
    });
  });
});
