import { lstatSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseAgent, parseWorkflow, serializeWorkflow } from '@relavium/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { resolveWorkflowAgents } from './catalog.js';

vi.mock('node:fs', async (original) => {
  const native = await original<typeof import('node:fs')>();
  return { ...native, lstatSync: vi.fn(native.lstatSync) };
});
vi.mock('@relavium/core', async (original) => {
  const core = await original<typeof import('@relavium/core')>();
  return { ...core, parseAgent: vi.fn(core.parseAgent) };
});

const AGENT = `id: summary
model: fixture-model
provider: anthropic
system_prompt: Summarize the input.
`;
const WORKFLOW = `schema_version: '1.0'
workflow:
  id: summary-flow
  agents:
    - $ref: ../agents/summary.agent.yaml
    - $ref: ../agents/review.agent.yaml
  nodes:
    - { id: summary, type: agent, agent_ref: summary }
    - { id: review, type: agent, agent_ref: review }
  edges:
    - { from: summary, to: review }
`;

describe('resolveWorkflowAgents', () => {
  let root: string;
  let home: string;
  let workflows: string;
  let agents: string;
  let source: string;
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'relavium-reference-catalog-'));
    home = join(root, 'operator');
    workflows = join(root, 'project', '.relavium', 'workflows');
    agents = join(root, 'project', '.relavium', 'agents');
    mkdirSync(workflows, { recursive: true });
    mkdirSync(agents, { recursive: true });
    mkdirSync(home);
    source = join(workflows, 'summary.relavium.yaml');
    writeFileSync(source, WORKFLOW);
    writeFileSync(join(agents, 'summary.agent.yaml'), AGENT);
    writeFileSync(join(agents, 'review.agent.yaml'), AGENT.replace('id: summary', 'id: review'));
  });
  afterEach(() => rmSync(root, { recursive: true, force: true }));

  it('resolves multiple references in the same project with a stable digest', () => {
    const definition = parseWorkflow(WORKFLOW);
    const result = resolveWorkflowAgents(definition, source, home);
    expect(result.definition.workflow.agents).toEqual([
      expect.objectContaining({ id: 'summary' }),
      expect.objectContaining({ id: 'review' }),
    ]);
    expect(result.referenceDigest).toMatch(/^[a-f0-9]{64}$/u);
    expect(resolveWorkflowAgents(definition, source, home)).toEqual(result);
  });

  it('refuses inconsistent observations of the project identity throughout resolution', async () => {
    const native = await vi.importActual<typeof import('node:fs')>('node:fs');
    const core = await vi.importActual<typeof import('@relavium/core')>('@relavium/core');
    const project = realpathSync.native(join(root, 'project'));
    let changed = false;
    vi.mocked(parseAgent).mockImplementationOnce((...args) => {
      changed = true;
      return core.parseAgent(...args);
    });
    vi.mocked(lstatSync).mockImplementation((...args) => {
      const info = native.lstatSync(...args);
      if (args[0] === project && changed && info !== undefined && typeof info.ino === 'bigint')
        return Object.assign(info, { ino: info.ino + 1n });
      return info;
    });
    try {
      const definition = parseWorkflow(WORKFLOW);
      expect(() => resolveWorkflowAgents(definition, source, home)).toThrow(
        /could not be admitted/,
      );
    } finally {
      vi.mocked(parseAgent).mockReset();
      vi.mocked(lstatSync).mockReset();
    }
  });

  it('rejects undeclared session literals in references and preserves a valid literal workflow prompt', () => {
    const literalPrompt = 'Example notation: {{ctx.example}}';
    const yaml =
      AGENT.replace('Summarize the input.', JSON.stringify(literalPrompt)) +
      'session_context: {}\n';
    expect(() => parseAgent(yaml)).toThrow(/session_context literal is not declared/);
    writeFileSync(join(agents, 'summary.agent.yaml'), yaml);
    expect(() => resolveWorkflowAgents(parseWorkflow(WORKFLOW), source, home)).toThrow(
      /could not be admitted|session_context literal is not declared/,
    );
    writeFileSync(
      join(agents, 'summary.agent.yaml'),
      yaml.replace('session_context: {}', 'session_context: { example: sample }'),
    );
    const result = resolveWorkflowAgents(parseWorkflow(WORKFLOW), source, home);
    expect(result.definition.workflow.agents?.[0]).toMatchObject({ system_prompt: literalPrompt });
    expect(parseWorkflow(serializeWorkflow(result.definition)).workflow.agents?.[0]).toMatchObject({
      system_prompt: literalPrompt,
    });
  });

  it.runIf(process.platform === 'win32')(
    'accepts the same declaring file by case-only spelling',
    () => {
      const definition = parseWorkflow(WORKFLOW);
      expect(
        resolveWorkflowAgents(definition, join(workflows, 'SUMMARY.relavium.yaml'), home),
      ).toEqual(resolveWorkflowAgents(definition, source, home));
    },
  );
});
