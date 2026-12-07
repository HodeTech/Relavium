import {
  symlinkSync,
  linkSync,
  existsSync,
  mkdtempSync,
  mkdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { randomUUID } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { parseWorkflow } from '@relavium/core';
import {
  createClient,
  createModelCatalogStore,
  createProviderStore,
  runMigrations,
} from '@relavium/db';
import { createProviderResolver } from '../engine/providers.js';
import { CHAT_TEXT_CAPABILITY_FLAGS } from '../test-support.js';

import { prepareAuthoredWorkflow, withAuthoringFacts } from './preflight.js';

describe('authored workflow pre-flight', () => {
  let root: string;
  let home: string;
  let source: string;
  let agent: string;
  const content =
    'id: summary\nmodel: fixture-model\nprovider: anthropic\nsystem_prompt: Summarize the input.\n';
  const workflow = () =>
    parseWorkflow(`schema_version: '1.0'
workflow:
  id: summary-flow
  agents:
    - $ref: ../agents/summary.agent.yaml
  nodes:
    - { id: summary, type: agent, agent_ref: summary }
  edges: []
`);
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'relavium-authoring-'));
    home = join(root, 'operator');
    const project = join(root, 'project', '.relavium');
    mkdirSync(home);
    mkdirSync(join(project, 'workflows'), { recursive: true });
    mkdirSync(join(project, 'agents'), { recursive: true });
    source = join(project, 'workflows', 'summary.relavium.yaml');
    agent = join(project, 'agents', 'summary.agent.yaml');
    writeFileSync(agent, content);
    writeFileSync(source, 'fixture');
  });
  afterEach(() => rmSync(root, { recursive: true, force: true }));

  it('resolves the agent and binds its content to the confirmation', () => {
    const first = prepareAuthoredWorkflow(workflow(), source, home);
    expect(first.definition.workflow.agents).toEqual([expect.objectContaining({ id: 'summary' })]);
    expect(first.referenceDigest).toMatch(/^[a-f0-9]{64}$/u);
    expect(prepareAuthoredWorkflow(workflow(), source, home).referenceDigest).toBe(
      first.referenceDigest,
    );
    writeFileSync(agent, content.replace('Summarize', 'Describe'));
    const next = prepareAuthoredWorkflow(workflow(), source, home);
    expect(next.referenceDigest).not.toBe(first.referenceDigest);
    expect(next.definition.workflow.agents).not.toEqual(first.definition.workflow.agents);
  });

  it('checks the resolved tool grant through the same run pre-flight', () => {
    writeFileSync(agent, content + 'tools: [notify]\n');
    expect(() => prepareAuthoredWorkflow(workflow(), source, home)).toThrow(/notify/);
  });

  it('keeps an external provider and exact model in authoring without borrowing official facts', () => {
    const customProvider = 'example-relay';
    writeFileSync(
      agent,
      content.replace('fixture-model', 'vendor/Exact-Model').replace('anthropic', customProvider),
    );
    const authored = prepareAuthoredWorkflow(workflow(), source, home);
    expect(authored.definition.workflow.agents).toEqual([
      expect.objectContaining({ provider: customProvider, model: 'vendor/Exact-Model' }),
    ]);

    const get = vi.fn(() => null);
    const providers = createProviderResolver({}, { get, set: vi.fn(), delete: vi.fn(() => false) });
    withAuthoringFacts(
      home,
      (facts) => {
        expect(facts.maxOutputTokens?.('openai', 'gpt-5.5')).toBeGreaterThan(0);
        expect(facts.maxOutputTokens?.(customProvider, 'gpt-5.5')).toBeUndefined();
        expect(facts.verifiedTextChatRoute?.(customProvider, 'gpt-5.5')).toBe(false);
      },
      providers,
    );
    expect(get).not.toHaveBeenCalled();
  });

  it('keeps the offline catalog read side effect free', () => {
    expect(withAuthoringFacts(home, (facts) => facts.catalog('unknown'))).toBeUndefined();
    expect(existsSync(join(home, '.relavium'))).toBe(false);
  });

  it('reads installed catalog capabilities and custom routes without opening writable history', () => {
    const path = join(home, '.relavium', 'history.db');
    const client = createClient(path);
    try {
      runMigrations(client.db);
      const deps = { uuid: randomUUID, now: Date.now };
      const providerId = createProviderStore(client.db, deps).upsert({
        name: 'openai',
        displayName: 'OpenAI',
        baseUrl: 'https://api.openai.com./v1/',
      }).id;
      createModelCatalogStore(client.db, deps).upsert({
        providerId,
        modelId: 'fixture-model',
        displayName: 'Fixture',
        capabilities: CHAT_TEXT_CAPABILITY_FLAGS,
      });
      expect(withAuthoringFacts(home, (facts) => facts.customEndpoint?.('openai'))).toBe(false);
      expect(
        withAuthoringFacts(home, (facts) => facts.catalog('fixture-model', 'anthropic')),
      ).toBeUndefined();
      expect(
        withAuthoringFacts(home, (facts) => facts.catalog('fixture-model'))?.media
          .outputCombinations,
      ).toEqual([['text']]);
    } finally {
      client.sqlite.close();
    }
  });

  it('defers an empty legacy catalog without migrating it', () => {
    const client = createClient(join(home, '.relavium', 'history.db'));
    try {
      expect(withAuthoringFacts(home, (facts) => facts.catalog('fixture-model'))).toBeUndefined();
      expect(
        client.sqlite.prepare("select name from sqlite_master where type = 'table'").all(),
      ).toEqual([]);
    } finally {
      client.sqlite.close();
    }
  });

  it('requires a reference-bearing workflow to name its declaring file', () => {
    const alias = join(home, 'workflow.relavium.yaml');
    symlinkSync(source, alias);
    expect(() => prepareAuthoredWorkflow(workflow(), alias, home)).toThrow(/own file/);
  });

  it('refuses multiply linked referenced artifacts', () => {
    linkSync(agent, join(root, 'another.agent.yaml'));
    expect(() => prepareAuthoredWorkflow(workflow(), source, home)).toThrow(
      /could not be admitted/,
    );
  });

  it('rejects an unavailable referenced file before preparation', () => {
    rmSync(agent);
    expect(() => prepareAuthoredWorkflow(workflow(), source, home)).toThrow(/referenced agent/);
  });
});
