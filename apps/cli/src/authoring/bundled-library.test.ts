import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';

import { detectAndParse, serializeAuthored } from '@relavium/authoring';
import { buildRunPlan, type AgentDefinition } from '@relavium/core';
import {
  createClient,
  createModelCatalogStore,
  createProviderStore,
  runMigrations,
} from '@relavium/db';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createProviderResolver, KNOWN_PROVIDERS } from '../engine/providers.js';
import type { DraftHostOptions, DraftRoute } from './draft.js';
import { workflowSourceDigest } from '../run-core/source-digest.js';
import {
  bundledTemplates,
  canPreparePersonalAgentOnSelectedModel,
  prepareBundledTemplate,
  preparePersonalAgentOnSelectedModel,
} from './bundled-library.js';

describe('offline bundled text templates', () => {
  let home: string;
  let options: DraftHostOptions;
  let route: DraftRoute;
  const generate = vi.fn<NonNullable<DraftHostOptions['generate']>>();
  const resolveProvider = vi.fn(() => {
    throw new Error('Bundled review must not access providers.');
  });
  const keyFor = vi.fn(() => {
    throw new Error('Bundled review must not access credentials.');
  });
  const launch = vi.fn<NonNullable<DraftHostOptions['launch']>>();
  beforeEach(() => {
    home = mkdtempSync(join(tmpdir(), 'relavium-bundled-library-'));
    route = { provider: 'anthropic', model: 'claude-haiku-5-5' };
    options = {
      cwd: join(home, 'absent-workspace'),
      home,
      route: () => route,
      providers: { ...createProviderResolver({}), resolveProvider, keyFor },
      generate,
      launch,
      canSave: () => false, // Plan may inspect/prepare, not publish or launch.
    };
    vi.clearAllMocks();
  });
  afterEach(() => rmSync(home, { recursive: true, force: true }));

  it('lists stable, source-qualified data without reading routes or making a store', () => {
    const list = bundledTemplates();
    expect(bundledTemplates()).toBe(list);
    expect(list.map(({ id }) => id)).toEqual([
      'pr-description-reviewer',
      'technical-documentation-reviewer',
      'architecture-tradeoffs',
      'project-planner',
      'data-analyst',
      'parallel-document-review',
      'parallel-plan-review',
    ]);
    expect(list.filter(({ kind }) => kind === 'agent')).toHaveLength(5);
    expect(list.filter(({ kind }) => kind === 'workflow')).toHaveLength(2);
    expect(new Set(list.map(({ id }) => id)).size).toBe(list.length);
    expect(Object.isFrozen(list)).toBe(true);
    for (const entry of list) {
      expect(entry).toMatchObject({ source: 'bundled', version: 1 });
      expect(entry.title).not.toBe('');
      expect(entry.description).not.toBe('');
      expect(Object.isFrozen(entry)).toBe(true);
    }
    expect(readdirSync(home)).toEqual([]);
    expect(generate).not.toHaveBeenCalled();
    expect(resolveProvider).not.toHaveBeenCalled();
    expect(keyFor).not.toHaveBeenCalled();
    expect(launch).not.toHaveBeenCalled();
  });

  it.each([
    { provider: 'anthropic', model: 'claude-haiku-5-5' },
    { provider: 'openai', model: 'gpt-5.4' },
  ] as const)(
    'strictly prepares every template on $provider / $model without new grants',
    (selected) => {
      route = selected;
      for (const template of bundledTemplates()) {
        const draft = prepareBundledTemplate(template.id, options);
        expect(draft).toMatchObject({
          kind: template.kind,
          slug: template.id,
          reviewOnly: true,
          generated: true,
          tools: [],
          routes: [`${route.provider} / ${route.model}`],
        });
        expect(Object.isFrozen(draft)).toBe(true);
        const parsed = detectAndParse(
          draft.content,
          'bundled template',
          draft.kind === 'agent' ? '.agent.yaml' : '.relavium.yaml',
        );
        expect(serializeAuthored(parsed)).toBe(draft.content);
        if (parsed.kind === 'agent') {
          expect(parsed.definition).toMatchObject({ ...selected, tools: [] });
          expect(parsed.definition.fallback_chain).toBeUndefined();
          expect(parsed.definition.mcp_servers).toBeUndefined();
        } else {
          const definition = parsed.definition;
          const agents = new Map<string, AgentDefinition>();
          for (const agent of definition.workflow.agents ?? []) {
            if ('$ref' in agent) throw new Error('a bundled template may only use inline agents');
            expect(agent).toMatchObject({ ...selected, tools: [] });
            expect(agent.fallback_chain).toBeUndefined();
            expect(agent.mcp_servers).toBeUndefined();
            agents.set(agent.id, agent);
          }
          expect(agents.size).toBe(3);
          expect(() => buildRunPlan(definition, { agents })).not.toThrow();
          expect(definition.workflow.nodes.map(({ type }) => type)).toEqual([
            'input',
            'parallel',
            'agent',
            'agent',
            'merge',
            'agent',
            'output',
          ]);
          expect(definition.workflow.inputs).toEqual([
            { name: 'text', type: 'string', required: true },
          ]);
          expect(definition.workflow.context).toBeUndefined();
          expect(definition.workflow.tools).toBeUndefined();
          for (const node of definition.workflow.nodes) {
            if (node.type === 'agent') expect(node.tools).toBeUndefined();
            if (node.type === 'output') expect(node.save_to).toBeUndefined();
          }
        }
      }
      expect(readdirSync(home)).toEqual([]);
      expect(generate).not.toHaveBeenCalled();
      expect(resolveProvider).not.toHaveBeenCalled();
      expect(keyFor).not.toHaveBeenCalled();
      expect(launch).not.toHaveBeenCalled();
    },
  );

  it('refuses unknown templates, routes and unverified or custom adapter facts', () => {
    expect(() => prepareBundledTemplate('missing-template', options)).toThrow(/bundled library/);
    const id = bundledTemplates()[0]?.id;
    if (id === undefined) throw new Error('missing template');
    const providers = options.providers;
    if (providers === undefined) throw new Error('missing fixture resolver');
    for (const changed of [
      { ...options, route: undefined },
      { ...options, route: () => ({ provider: 'anthropic' as const, model: 'unknown' }) },
      { ...options, providers: { ...providers, endpointKind: () => 'custom' as const } },
      { ...options, providers: { resolveProvider, keyFor } },
    ]) {
      expect(() => prepareBundledTemplate(id, changed)).toThrow(/verified official text model/);
    }
    expect(generate).not.toHaveBeenCalled();
    expect(keyFor).not.toHaveBeenCalled();
    expect(resolveProvider).not.toHaveBeenCalled();
    expect(launch).not.toHaveBeenCalled();
    expect(readdirSync(home)).toEqual([]);
  });

  it('uses actual local catalog validation and refuses a contradictory generative surface', () => {
    const client = createClient(join(home, '.relavium', 'history.db'));
    try {
      runMigrations(client.db);
      const deps = { uuid: randomUUID, now: Date.now };
      const providerId = createProviderStore(client.db, deps).upsert({
        name: 'anthropic',
        displayName: 'Anthropic',
        baseUrl: KNOWN_PROVIDERS.anthropic.baseUrl,
      }).id;
      createModelCatalogStore(client.db, deps).upsert({
        providerId,
        modelId: route.model,
        displayName: route.model,
        capabilities: {},
        mediaSurface: 'generative',
      });
      expect(() => prepareBundledTemplate('data-analyst', options)).toThrow(/not valid/);
      expect(generate).not.toHaveBeenCalled();
      expect(keyFor).not.toHaveBeenCalled();
      expect(resolveProvider).not.toHaveBeenCalled();
      expect(launch).not.toHaveBeenCalled();
      expect(
        client.sqlite
          .prepare('SELECT capabilities FROM model_catalog WHERE model_id = ?')
          .get(route.model),
      ).toEqual({ capabilities: '{}' });
    } finally {
      client.sqlite.close();
    }
  });
  function recordFor(value: unknown) {
    const parsed = detectAndParse(JSON.stringify(value), 'personal fixture', '.agent.yaml');
    const content = serializeAuthored(parsed);
    return Object.freeze({
      kind: 'agent' as const,
      slug: parsed.slug,
      content,
      digest: workflowSourceDigest(content),
    });
  }

  const personalAgent = {
    id: 'personal-summary',
    name: 'Personal summary',
    description: 'Summarize supplied notes.',
    provider: 'openai',
    model: 'gpt-5.4',
    system_prompt: 'Provide a concise summary of the supplied text.',
    tools: [],
  };

  it('explicitly copies a minimal personal agent with the selected model, keeping all other data and the original untouched', () => {
    const record = recordFor(personalAgent);
    const before = { ...record };
    expect(canPreparePersonalAgentOnSelectedModel(record, options)).toBe(true);
    const draft = preparePersonalAgentOnSelectedModel(record, {
      ...options,
      route: () => ({ ...route, temperature: 0 }),
    });
    expect(draft).toMatchObject({
      kind: 'agent',
      slug: personalAgent.id,
      reviewOnly: true,
      generated: true,
      tools: [],
      routes: [`${route.provider} / ${route.model}`],
    });
    const parsed = detectAndParse(draft.content, 'variant', '.agent.yaml');
    expect(parsed.kind).toBe('agent');
    expect(parsed.definition).toEqual({ ...personalAgent, ...route });
    expect(serializeAuthored(parsed)).toBe(draft.content);
    expect(record).toEqual(before);
    expect(workflowSourceDigest(record.content)).toBe(record.digest);
    expect(draft.content).not.toBe(record.content);
    expect(readdirSync(home)).toEqual([]);
    expect(generate).not.toHaveBeenCalled();
    expect(keyFor).not.toHaveBeenCalled();
    expect(resolveProvider).not.toHaveBeenCalled();
    expect(launch).not.toHaveBeenCalled();
  });

  it('refuses invalid digest, noncanonical bytes, omitted or nonempty tools, and optional runtime settings', () => {
    const record = recordFor(personalAgent);
    for (const changed of [
      { ...record, kind: 'workflow' as const },
      { ...record, digest: '0'.repeat(64) },
      { ...record, slug: 'mismatched-slug' },
      {
        ...record,
        content: record.content + '\n',
        digest: workflowSourceDigest(record.content + '\n'),
      },
      recordFor({ ...personalAgent, tools: undefined }),
      recordFor({ ...personalAgent, tools: ['read_file'] }),
      recordFor({ ...personalAgent, temperature: 0 }),
      recordFor({ ...personalAgent, max_tokens: 64 }),
      recordFor({ ...personalAgent, fallback_chain: [] }),
      recordFor({ ...personalAgent, mcp_servers: [] }),
    ]) {
      expect(canPreparePersonalAgentOnSelectedModel(changed, options)).toBe(false);
      expect(() => preparePersonalAgentOnSelectedModel(changed, options)).toThrow(
        /canonical, minimal tool-free/,
      );
    }
    expect(readdirSync(home)).toEqual([]);
    expect(generate).not.toHaveBeenCalled();
    expect(keyFor).not.toHaveBeenCalled();
    expect(resolveProvider).not.toHaveBeenCalled();
    expect(launch).not.toHaveBeenCalled();
  });

  it('does not copy a personal agent onto a missing, custom or unverified replacement route', () => {
    const record = recordFor(personalAgent);
    const providers = options.providers;
    if (providers === undefined) throw new Error('missing fixture resolver');
    for (const changed of [
      { ...options, route: undefined },
      { ...options, route: () => ({ provider: 'anthropic' as const, model: 'unknown' }) },
      { ...options, providers: { ...providers, endpointKind: () => 'custom' as const } },
    ]) {
      expect(canPreparePersonalAgentOnSelectedModel(record, changed)).toBe(false);
      expect(() => preparePersonalAgentOnSelectedModel(record, changed)).toThrow(
        /verified official text model/,
      );
    }
    expect(generate).not.toHaveBeenCalled();
    expect(keyFor).not.toHaveBeenCalled();
    expect(resolveProvider).not.toHaveBeenCalled();
    expect(launch).not.toHaveBeenCalled();
  });
  it('does not hide an unexpected host fault behind an unavailable variant choice', () => {
    const fault = new Error('fixture host fault');
    const changed = {
      ...options,
      assertAdmitting: () => {
        throw fault;
      },
    };
    expect(() => canPreparePersonalAgentOnSelectedModel(recordFor(personalAgent), changed)).toThrow(
      fault,
    );
  });
});
