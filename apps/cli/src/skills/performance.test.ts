import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import type { SessionActiveContextItem } from '@relavium/db';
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

it.skipIf(!benchmark)(
  'keeps bounded scan, touch, restore and region capture within local targets',
  async () => {
    const temporary = mkdtempSync(join(realpathSync.native(tmpdir()), 'relavium-skills-perf-'));
    try {
      const home = join(temporary, 'home');
      const project = join(temporary, 'work');
      const target = join(project, 'src', 'component');
      const rulesDir = join(project, '.relavium', 'rules');
      for (const dir of [home, target, rulesDir]) mkdirSync(dir, { recursive: true });
      for (let number = 0; number < 50; number++) {
        const name = 'fixture-' + String(number).padStart(2, '0');
        const dir = join(project, '.agents', 'skills', name);
        mkdirSync(dir, { recursive: true });
        writeFileSync(
          join(dir, 'SKILL.md'),
          `---\nname: ${name}\ndescription: Check the prepared release notes and compare the expected documents.\n---\n` +
            'Compare the examples to fresh source data.\n'.repeat(8),
        );
      }
      for (let number = 0; number < 16; number++)
        writeFileSync(
          join(rulesDir, `rule-${number}.md`),
          `---\npaths: ["src/groups/group-${number}/**/*.ts"]\n---\nDescribe each example separately.\n`,
        );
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
        expect(actor.stageSkill('fixture-' + String(number).padStart(2, '0'), true)).toBe('active');
      actor.commitIdle(0);
      expect(rows).toHaveLength(32);
      context.bindSkills(actor);
      const input = {
        operation: 'turn' as const,
        turnPolicy: undefined,
        firstAttempt: { windowTokens: 200_000 },
      };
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
      requireP95('restore with 32 active files', restores, 50);
      requireP95('touch with 16 rules and cached directories', checks, 0.2);
      requireP95('memoized region capture', captures, 1);
    } finally {
      rmSync(temporary, { recursive: true, force: true });
    }
  },
);
