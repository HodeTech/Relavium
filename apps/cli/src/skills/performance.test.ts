import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import type { SessionActiveContextItem } from '@relavium/db';
import { unwrapUntrusted } from '@relavium/core';
import { compileGlob, matchGlob, SKILL_BOUNDS } from '@relavium/shared';
import { expect, it } from 'vitest';

import { createChatRequestContext } from '../chat/request-context-port.js';
import { resolveWorkRoot } from '../config/work-root.js';
import type { InstructionSource } from '../instructions/discover.js';

import { settleSkillsScan } from './inventory.js';
import { scanSkills } from './scan.js';
import { ChatSkills } from './session.js';
import { SkillTouches } from './touch.js';

const benchmark = process.env['RELAVIUM_SKILLS_PERF'] === '1';

function requireP95(label: string, samples: readonly number[], limit: number): void {
  const p95 = samples.toSorted((a, b) => a - b)[Math.ceil(samples.length * 0.95) - 1];
  if (p95 === undefined) throw new Error('Expected measured samples');
  process.stdout.write(`Skills ${label} p95 ${p95.toFixed(3)} ms (${samples.length} samples)\n`);
  expect(p95, label).toBeLessThanOrEqual(limit);
}

function writeSkills(project: string, count: number, lines: number): void {
  for (let number = 0; number < count; number++) {
    const name = 'fixture-' + String(number).padStart(3, '0');
    const dir = join(project, '.agents', 'skills', name);
    mkdirSync(dir, { recursive: true });
    writeFileSync(
      join(dir, 'SKILL.md'),
      `---\nname: ${name}\ndescription: Check the prepared release notes and compare the expected documents.\n---\n` +
        'Compare the examples to fresh source data.\n'.repeat(lines),
    );
  }
}

function writeRules(project: string, count: number): void {
  const directory = join(project, '.relavium', 'rules');
  mkdirSync(directory, { recursive: true });
  for (let number = 0; number < count; number++)
    writeFileSync(
      join(directory, `rule-${number}.md`),
      `---\npaths: ["src/groups/group-${number}/**/*.ts"]\n---\nDescribe each example separately.\n`,
    );
}

it.skipIf(!benchmark)(
  'keeps bounded scan, touch, restore and region capture within local targets',
  async () => {
    const temporary = mkdtempSync(join(realpathSync.native(tmpdir()), 'relavium-skills-perf-'));
    try {
      const home = join(temporary, 'home');
      const project = join(temporary, 'work');
      const target = join(project, 'src', 'component');
      for (const dir of [home, target]) mkdirSync(dir, { recursive: true });
      writeSkills(project, 50, 8);
      writeRules(project, 16);
      const root = resolveWorkRoot(project, home);
      const init = scanSkills(root, home);
      expect(init.skills).toHaveLength(50);
      expect(init.rules).toHaveLength(16);
      const allowed = [...init.skills, ...init.rules].flatMap(({ status, ...entry }) =>
        status === 'checked' && 'source' in entry ? [entry.source] : [],
      );
      const inventory = settleSkillsScan(init, new Set(allowed));
      let rows: readonly SessionActiveContextItem[] = [];
      const context = createChatRequestContext(project, () => 0, home, 'UTC');
      const store = {
        load: () => rows,
        commitIdle: (commit: { readonly next: readonly SessionActiveContextItem[] }) => {
          rows = commit.next;
        },
      };
      const open = () => {
        const actor = new ChatSkills(
          'fixture',
          { maxTokens: 8_000, maxFileTokens: 4_000 },
          0,
          context.frameSkill,
        );
        actor.bindStore(store);
        actor.setInventory(inventory);
        return actor;
      };
      const actor = open();
      actor.prepareTurn();
      for (let number = 0; number < 32; number++)
        expect(actor.stageSkill('fixture-' + String(number).padStart(3, '0'), true)).toBe('active');
      actor.commitIdle(0);
      expect(rows).toHaveLength(32);
      context.bindSkills(actor);
      const input = {
        operation: 'turn' as const,
        turnPolicy: undefined,
        firstAttempt: { windowTokens: 200_000 },
      };
      const withActive = context.source(input);
      const emptyActor = new ChatSkills(
        'new-fixture',
        { maxTokens: 8_000, maxFileTokens: 4_000 },
        0,
        context.frameSkill,
      );
      emptyActor.setInventory(inventory);
      context.bindSkills(emptyActor);
      const beforeActivation = context.source(input);
      expect(beforeActivation.stableCount).toBeGreaterThan(0);
      expect(beforeActivation.stableCount).toBe(withActive.stableCount);
      expect(beforeActivation.sections.slice(0, beforeActivation.stableCount)).toEqual(
        withActive.sections.slice(0, withActive.stableCount),
      );
      expect(beforeActivation.sections.map(unwrapUntrusted).join('')).not.toContain(
        'origin="skill"',
      );
      expect(withActive.sections.map(unwrapUntrusted).join('')).toContain('origin="skill"');
      context.bindSkills(actor);
      context.source(input);
      const touches = new SkillTouches(root, home, []);
      const signal = new AbortController().signal;
      const admit = (sources: readonly InstructionSource[]) => Promise.resolve(new Set(sources));
      const path = join(target, 'table.ts');
      await touches.touch(actor, path, false, signal, admit);
      const scans: number[] = [];
      const restores: number[] = [];
      const checks: number[] = [];
      const captures: number[] = [];
      for (let count = 0; count < 50; count++) {
        let time = performance.now();
        scanSkills(root, home);
        scans.push(performance.now() - time);
        time = performance.now();
        open();
        restores.push(performance.now() - time);
        time = performance.now();
        await touches.touch(actor, path, false, signal, admit);
        checks.push(performance.now() - time);
        time = performance.now();
        context.source(input);
        captures.push(performance.now() - time);
      }
      requireP95('50 manifest and 16 rule scan', scans, 30);
      requireP95('restore with 32 active files', restores, 10);
      requireP95('touch with 16 rules and cached directories', checks, 0.2);
      requireP95('memoized region capture', captures, 1);
    } finally {
      rmSync(temporary, { recursive: true, force: true });
    }
  },
  20_000,
);

it.skipIf(!benchmark)(
  'times first scans of independently prepared trees and the lower-level matcher',
  () => {
    const temporary = mkdtempSync(
      join(realpathSync.native(tmpdir()), 'relavium-skills-scan-perf-'),
    );
    try {
      const home = join(temporary, 'home');
      mkdirSync(home);
      const cases = [
        { name: 'first scan, 50 typical manifests', skills: 50, lines: 70, rules: 0, limit: 30 },
        {
          name: 'first scan, 200 bounded manifests',
          skills: SKILL_BOUNDS.manifests,
          lines: 1870,
          rules: 0,
          limit: 150,
        },
        { name: 'first scan, 50 flat rule files', skills: 0, lines: 0, rules: 50, limit: 10 },
      ];
      for (const { name, skills, lines, rules, limit } of cases) {
        const samples: number[] = [];
        for (let index = 0; index < 20; index++) {
          const project = join(temporary, `work-${index}`);
          writeSkills(project, skills, lines);
          if (rules !== 0) writeRules(project, rules);
          const root = resolveWorkRoot(project, home);
          const started = performance.now();
          const result = scanSkills(root, home);
          samples.push(performance.now() - started);
          expect(result.skills).toHaveLength(skills);
          expect(result.skills.every(({ status }) => status === 'checked')).toBe(true);
          expect(result.rules).toHaveLength(rules);
          rmSync(project, { recursive: true, force: true });
        }
        requireP95(name, samples, limit);
      }
      const glob = compileGlob('src/**/table.{ts,tsx}');
      if (!glob.ok) throw new Error('Expected a compiled glob');
      const samples: number[] = [];
      for (let sample = 0; sample < 50; sample++) {
        const before = performance.now();
        for (let index = 0; index < 100; index++) matchGlob(glob, `src/group-${index}/table.ts`);
        samples.push((performance.now() - before) / 100);
      }
      requireP95('typical glob match', samples, 0.02);
    } finally {
      rmSync(temporary, { recursive: true, force: true });
    }
  },
  30_000,
);
