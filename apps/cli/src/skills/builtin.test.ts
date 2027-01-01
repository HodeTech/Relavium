import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { detectAndParse, validateGeneratedArtifact } from '@relavium/authoring';
import { describe, expect, it } from 'vitest';

import { resolveWorkRoot } from '../config/work-root.js';
import { BUILTIN_SKILLS, builtinSkill } from './builtin.js';
import { settleSkillsScan } from './inventory.js';
import { scanSkills, type SkillsScan } from './scan.js';
import { ChatSkills } from './session.js';

const emptyScan = (): SkillsScan => ({
  skills: [],
  rules: [],
  skillsLimited: false,
  rulesLimited: false,
  invalidSkillNames: 0,
  paths: [],
});

function inventory() {
  return settleSkillsScan(emptyScan(), new Set());
}

function openSkills() {
  const store = { load: () => [], commitIdle: () => undefined };
  const skills = new ChatSkills(
    'builtin-test',
    { maxFileTokens: 4_000, maxTokens: 8_000 },
    2_000,
    (body) => body.text,
  );
  skills.bindStore(store);
  skills.setInventory(inventory());
  return skills;
}

describe('product-owned built-in skills', () => {
  it('ships valid, unique headers with a bounded description', () => {
    const names = new Set<string>();
    for (const skill of BUILTIN_SKILLS) {
      expect(skill.header.name).toBe(skill.name);
      expect(skill.header.description.length).toBeGreaterThan(0);
      expect(skill.header.description.length).toBeLessThanOrEqual(1_024);
      expect(names.has(skill.name)).toBe(false);
      names.add(skill.name);
      expect(skill.manifest).not.toContain('allowed-tools');
      expect(skill.manifest).not.toContain('@include ');
      for (const path of Object.keys(skill.helpers)) expect(path).not.toContain('..');
    }
  });

  it('merges into the inventory as available without a source or consent', () => {
    const settled = inventory();
    expect(settled.builtins.map((entry) => entry.name)).toContain('workflow-authoring');
    expect(settled.builtins.find((entry) => entry.name === 'workflow-authoring')).toMatchObject({
      scope: 'builtin',
      status: 'available',
    });
  });

  it('opens the body and a helper through the ordinary skill tools', async () => {
    const skills = openSkills();
    expect(skills.hasModelTools()).toBe(true);
    expect(skills.catalog(200_000).text).toContain('workflow-authoring');
    skills.prepareTurn();
    const turn = skills.beginTurn();
    if (turn.useSkill === undefined || turn.readSkillFile === undefined)
      throw new Error('Expected the skill tools');
    const body = await turn.useSkill('workflow-authoring', undefined);
    expect(body).toContain('# Workflow authoring');
    expect(body).toContain('Common rejection causes');
    expect(body).toContain('require_answer: true');
    const helper = await turn.readSkillFile('workflow-authoring', 'reference.md', undefined);
    expect(helper).toContain('# Workflow reference');
    expect(helper).toContain('require_answer');
    const missing = await turn.readSkillFile('workflow-authoring', '../SKILL.md', undefined);
    expect(missing).not.toContain('Workflow reference');
    const inherited = await turn.readSkillFile('workflow-authoring', '__proto__', undefined);
    expect(inherited).not.toContain('Workflow reference');
  });

  it('validates every example shipped in the skill and its helpers', () => {
    const blocks = BUILTIN_SKILLS.flatMap((skill) => [
      skill.manifest,
      ...Object.values(skill.helpers),
    ]).flatMap((text) =>
      [...text.matchAll(/~~~yaml\n([\s\S]*?)~~~/gu)].map((match) => match[1] ?? ''),
    );
    const examples = blocks.filter((yaml) => yaml.includes('schema_version'));
    expect(examples.length).toBeGreaterThanOrEqual(4);
    const inputs = blocks.find((yaml) => yaml.startsWith('inputs:'));
    const minimal = examples.find((yaml) => yaml.includes('id: short-summary'));
    if (!inputs || !minimal) throw new Error('Missing generated workflow input examples');
    const reference = minimal.replace(
      /^ {2}inputs:[\s\S]*?^ {2}agents:/mu,
      inputs
        .trimEnd()
        .split('\n')
        .map((line) => '  ' + line)
        .join('\n') + '\n  agents:',
    );
    expect(reference).toContain('type: code_diff');
    for (const yaml of [...examples, reference]) {
      const parsed = detectAndParse(yaml, 'builtin', 'example.relavium.yaml');
      expect(validateGeneratedArtifact(parsed)).toEqual([]);
      if (parsed.kind !== 'workflow') throw new Error('Expected a workflow example');
      for (const node of parsed.definition.workflow.nodes)
        if (node.type === 'agent') expect(node.require_answer).toBe(true);
    }
  });

  it('shadows a project skill with the same reserved name', () => {
    const directory = realpathSync.native(mkdtempSync(join(tmpdir(), 'relavium-builtin-')));
    try {
      const cwd = join(directory, 'project');
      const home = join(directory, 'operator');
      mkdirSync(join(cwd, '.git'), { recursive: true });
      mkdirSync(home, { mode: 0o700 });
      const skill = join(cwd, '.agents', 'skills', 'workflow-authoring');
      mkdirSync(skill, { recursive: true });
      writeFileSync(
        join(skill, 'SKILL.md'),
        '---\nname: workflow-authoring\ndescription: A project override.\n---\nProject text.',
      );
      const scan = scanSkills(resolveWorkRoot(cwd, home), home);
      const approved = scan.skills.flatMap((entry) =>
        entry.status === 'checked' ? [entry.source] : [],
      );
      const settled = settleSkillsScan(scan, new Set(approved));
      const project = settled.skills.find((entry) => entry.name === 'workflow-authoring');
      expect(project?.status).toBe('shadowed');
      expect(builtinSkill('workflow-authoring')).toBeDefined();
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });
});
