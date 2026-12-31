import {
  mkdtempSync,
  mkdirSync,
  rmSync,
  writeFileSync,
  realpathSync,
  linkSync,
  renameSync,
  symlinkSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { freshCompositionIssue } from '@relavium/core';
import { RelaviumError } from '@relavium/shared';
import { afterEach, expect, it, vi } from 'vitest';
import { readCompositionTree, type CompositionRequest } from './composition-files.js';

const cleanup: string[] = [];
afterEach(() => {
  for (const dir of cleanup.splice(0)) rmSync(dir, { recursive: true, force: true });
});
function project() {
  const dir = realpathSync.native(mkdtempSync(join(tmpdir(), 'composition-test-')));
  cleanup.push(dir);
  const cwd = join(dir, 'project'),
    homeDir = join(dir, 'home'),
    catalog = join(cwd, '.relavium', 'workflows'),
    agents = join(cwd, '.relavium', 'agents');
  for (const path of [catalog, agents, homeDir]) mkdirSync(path, { recursive: true });
  const source = join(cwd, 'main.relavium.yaml'),
    child = join(catalog, 'child.relavium.yaml'),
    agent = join(agents, 'leaf.agent.yaml');
  const workflow = {
    id: 'child',
    agents: [{ $ref: '../agents/leaf.agent.yaml' }],
    nodes: [
      { id: 'ask', type: 'agent', agent_ref: 'leaf' },
      { id: 'report', type: 'output' },
    ],
    edges: [{ from: 'ask', to: 'report' }],
  };
  const childDoc = JSON.stringify({ schema_version: '1.0', workflow });
  const agentDoc = JSON.stringify({
    id: 'leaf',
    provider: 'openai',
    model: 'text-1',
    system_prompt: 'Answer',
    fallback_chain: [{ provider: 'openai', model: 'text-2', max_attempts: 1 }],
  });
  writeFileSync(child, childDoc);
  writeFileSync(agent, agentDoc);
  const route = vi.fn<CompositionRequest['route']>(
    (_source, _node, candidate) => 'approved-' + candidate.model,
  );
  const request = (workflow_id: unknown = { catalog: 'child' }): CompositionRequest => {
    const text = JSON.stringify({
      schema_version: '1.1',
      workflow: {
        id: 'main',
        nodes: [
          {
            id: 'invoke',
            type: 'subworkflow',
            workflow_id,
            input_mapping: [],
            output_mapping: [{ output: 'report', as: 'answer' }],
          },
        ],
        edges: [],
      },
    });
    writeFileSync(source, text);
    return { cwd, homeDir, source, text, interactive: true, producer: 'run', route };
  };
  return { dir, cwd, homeDir, child, agent, childDoc, agentDoc, request, route, catalog };
}

it.each([
  ['cycle', 'references itself'],
  ['output', 'declared child output'],
  ['type', 'matching declared types'],
  ['binding', 'workflow templates'],
  ['filter', 'Use json'],
] as const)('identifies a nested %s fault without disclosing a source', async (kind, message) => {
  const p = project();
  const original = p.request({
    file: kind === 'cycle' ? 'main.relavium.yaml' : '.relavium/workflows/child.relavium.yaml',
  });
  let text = original.text;
  if (kind === 'output') text = text.replace('"output":"report"', '"output":"absent"');
  if (kind === 'type') {
    text = text
      .replace('"nodes":', '"inputs":[{"name":"value","type":"string"}],"nodes":')
      .replace(
        '"input_mapping":[]',
        '"input_mapping":[{"input":"count","from":{"input":"value"}}]',
      );
    writeFileSync(
      p.child,
      p.childDoc.replace('"nodes":', '"inputs":[{"name":"count","type":"number"}],"nodes":'),
    );
  }
  if (kind === 'filter')
    writeFileSync(
      p.child,
      p.childDoc.replace(
        '"agent_ref":"leaf"',
        '"agent_ref":"leaf","prompt_template":"{{inputs.title | bogus}}"',
      ),
    );
  if (kind === 'binding')
    writeFileSync(
      p.child,
      p.childDoc.replace(
        '"agent_ref":"leaf"',
        '"agent_ref":"leaf","prompt_template":"{{run.outputs.private}}"',
      ),
    );
  writeFileSync(original.source, text);
  const attempt = readCompositionTree({ ...original, text });
  await expect(attempt).rejects.toThrow(message);
  await expect(attempt).rejects.not.toThrow(/private|main\.relavium|leaf\.agent/u);
  if (kind === 'binding') {
    const retained = await readCompositionTree({ ...original, text, identifyRetained: true });
    expect(freshCompositionIssue(retained.plan)).toBeInstanceOf(RelaviumError);
  }
  writeFileSync(p.child, p.childDoc);
  expect((await readCompositionTree(p.request())).current()).toBe(true);
});

it.each(['catalog', 'file'])('pins every source and fallback through %s', async (kind) => {
  const p = project();
  const request = p.request(
    kind === 'catalog' ? { catalog: 'child' } : { file: '.relavium/workflows/child.relavium.yaml' },
  );
  const result = await readCompositionTree(request);
  expect(result.current()).toBe(true);
  expect(result.plan.calls[0]?.child.routes.map((r) => r.approval)).toEqual([
    'approved-text-1',
    'approved-text-2',
  ]);
  expect(result.snapshotJson).toContain('leaf.agent.yaml');
  writeFileSync(p.agent, p.agentDoc + ' ');
  expect(result.current()).toBe(false);
  const changed = await readCompositionTree(request);
  expect(changed.planDigest).not.toBe(result.planDigest);
  writeFileSync(p.child, p.childDoc + ' ');
  expect(changed.current()).toBe(false);
});
it('rechecks every file and ancestor when many entries share the catalog', async () => {
  const p = project();
  const request = p.request();
  for (let n = 1; n < 500; n++) {
    const name = 'extra-' + String(n);
    writeFileSync(
      join(p.catalog, name + '.relavium.yaml'),
      p.childDoc.replace('"id":"child"', '"id":"' + name + '"'),
    );
  }
  const initial = await readCompositionTree(request);
  expect(initial.current()).toBe(true);
  const last = join(p.catalog, 'extra-499.relavium.yaml');
  writeFileSync(last, p.childDoc);
  expect(initial.current()).toBe(false);
  writeFileSync(last, p.childDoc.replace('"id":"child"', '"id":"extra-499"'));
  const restored = await readCompositionTree(request);
  expect(restored.current()).toBe(true);
  const prior = join(p.cwd, '.relavium', 'previous');
  renameSync(p.catalog, prior);
  mkdirSync(p.catalog);
  renameSync(join(prior, 'child.relavium.yaml'), p.child);
  expect(restored.current()).toBe(false);
}, 15000);
it('refuses ambiguity and a stale catalog', async () => {
  const p = project();
  const request = p.request();
  const initial = await readCompositionTree(request);
  writeFileSync(join(p.catalog, 'another.relavium.yaml'), p.childDoc);
  expect(initial.current()).toBe(false);
  await expect(readCompositionTree(request)).rejects.toThrow();
});
it.each(['interactive', 'root', 'fallback', 'outside', 'hardlink', 'symlink'] as const)(
  'refuses invalid provenance or scope %s',
  async (test) => {
    const p = project();
    const request = p.request();
    if (test === 'root') writeFileSync(request.source, request.text + ' ');
    if (test === 'fallback')
      p.route.mockImplementation((_s, _n, r) => (r.model === 'text-2' ? undefined : 'ok'));
    if (test === 'outside') writeFileSync(join(p.dir, 'outside.relavium.yaml'), p.childDoc);
    if (test === 'hardlink') linkSync(p.agent, join(p.dir, 'alias'));
    if (test === 'symlink') {
      rmSync(p.agent);
      const replacement = join(p.dir, 'alias');
      writeFileSync(replacement, p.agentDoc);
      symlinkSync(replacement, p.agent);
    }
    const candidate =
      test === 'outside' ? p.request({ file: '../outside.relavium.yaml' }) : request;
    await expect(
      readCompositionTree({ ...candidate, interactive: test !== 'interactive' }),
    ).rejects.toThrow();
    if (test !== 'fallback') expect(p.route).not.toHaveBeenCalled();
  },
);
