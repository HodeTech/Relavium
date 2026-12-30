import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { ReviewRecord, unwrapUntrusted } from '@relavium/core';
import type { SessionActiveContextCommit, SessionActiveContextItem } from '@relavium/db';
import { afterEach, expect, it, vi } from 'vitest';

import { catalogMethod, recommendReviewMethod } from '../chat/review-method.js';
import { captureReviewContext, type ReviewGuidance } from '../chat/review-guidance.js';
import { createChatRequestContext } from '../chat/request-context-port.js';
import { recordingCase, verifyRecording } from '../diagnostics/recording.test-support.js';
import { resolveWorkRoot } from '../config/work-root.js';
import type { InstructionSource } from '../instructions/discover.js';

import { activeSource } from './active.js';
import { settleSkillsScan } from './inventory.js';
import { scanSkills } from './scan.js';
import { ChatSkills } from './session.js';
import { SkillTouches } from './touch.js';

const cleanup: string[] = [];
afterEach(() => {
  for (const path of cleanup.splice(0)) rmSync(path, { recursive: true, force: true });
});

function fixture() {
  const directory = realpathSync.native(mkdtempSync(join(tmpdir(), 'relavium-active-skills-')));
  cleanup.push(directory);
  const cwd = join(directory, 'project');
  const home = join(directory, 'operator');
  mkdirSync(join(cwd, '.git'), { recursive: true });
  mkdirSync(home, { mode: 0o700 });
  const skill = join(cwd, '.agents', 'skills', 'release');
  const rules = join(cwd, '.relavium', 'rules');
  mkdirSync(skill, { recursive: true });
  mkdirSync(rules, { recursive: true });
  writeFileSync(
    join(skill, 'SKILL.md'),
    '---\nname: release\ndescription: Plan a release.\n---\nPrivate checklist.',
  );
  writeFileSync(join(rules, 'release.md'), '---\npaths: []\n---\nPrivate rule.');
  let seed: readonly SessionActiveContextItem[] = [];
  const commitIdle = vi.fn((update: SessionActiveContextCommit) => {
    expect(update.expected).toEqual(seed);
    seed = update.next;
  });
  const store = { load: () => seed, commitIdle };
  const project = resolveWorkRoot(cwd, home);
  function inventory() {
    const scan = scanSkills(project, home);
    const approved = [...scan.skills, ...scan.rules].flatMap((entry) =>
      entry.status === 'checked' ? [entry.source] : [],
    );
    return settleSkillsScan(scan, new Set(approved));
  }
  const context = createChatRequestContext(cwd, () => 0, home, 'UTC');
  function open() {
    const actor = new ChatSkills(
      'test-session',
      { maxFileTokens: 4000, maxTokens: 8000 },
      500,
      context.frameSkill,
    );
    actor.bindStore(store);
    actor.setInventory(inventory());
    context.bindSkills(actor);
    return actor;
  }
  function capture(windowTokens: number) {
    return context.source({
      operation: 'turn',
      turnPolicy: undefined,
      firstAttempt: { windowTokens },
    });
  }
  return { open, inventory, capture, store, skill, rules, cwd, home };
}

it('keeps model opens in-turn until committed and never includes their bodies in the version rows', async () => {
  const { open, capture, store } = fixture();
  const actor = open();
  expect(capture(32_000).sections.map(unwrapUntrusted).join('')).toContain('Plan a release.');
  actor.prepareTurn();
  const tool = actor.beginTurn().useSkill;
  if (tool === undefined) throw new Error('Expected an available tool.');
  expect(await tool('release')).toContain('Private checklist.');
  expect(capture(32_000).sections.map(unwrapUntrusted).join('')).not.toContain(
    'Private checklist.',
  );
  const update = actor.pending(12);
  if (update === undefined) throw new Error('Expected a staged activation.');
  expect(JSON.stringify(update)).not.toContain('Private checklist.');
  actor.discardTurn();
  expect(actor.pending(12)).toBeUndefined();
  expect(store.load()).toEqual([]);
  actor.prepareTurn();
  expect(await tool('release')).toContain('Private checklist.');
  actor.commitIdle(12);
  expect(capture(32_000).sections.map(unwrapUntrusted).join('')).toContain('Private checklist.');
  expect(store.load()).toMatchObject([{ kind: 'skill', state: 'active', activatedSeq: 12 }]);
});

it('projects an approved rule @include when the optional skill argument is absent', () => {
  const { inventory, rules } = fixture();
  writeFileSync(join(rules, 'include.md'), '---\npaths: []\n---\nRule.\n@include guide.md\n');
  writeFileSync(join(rules, 'guide.md'), 'Guide text.\n');
  const scanned = inventory();
  const rule = scanned.rules.find((entry) => 'file' in entry && entry.path.endsWith('include.md'));
  if (rule === undefined || rule.status !== 'available')
    throw new Error('Expected an approved rule');
  const calls: { body: string; skill: unknown }[] = [];
  const actor = new ChatSkills(
    'include-session',
    { maxFileTokens: 4_000, maxTokens: 8_000 },
    500,
    (body) => body.text,
  );
  actor.bindStore({ load: () => [], commitIdle: () => undefined });
  actor.setInventory(scanned, undefined, (_source, body, skill) => {
    calls.push({ body, skill });
    return undefined;
  });
  actor.prepareTurn();
  expect(actor.stageRule(rule, true)).toBe('active');
  expect(calls).toHaveLength(1);
  expect(calls[0]?.body).toContain('@include guide.md');
  expect(calls[0]?.skill).toBeUndefined();
});

it('keeps a fitting required skill when the optional omission frames do not fit', () => {
  const { open, capture, cwd } = fixture();
  for (let index = 0; index < 30; index++) {
    const name = `optional-${index}`;
    const dir = join(cwd, '.agents', 'skills', name);
    mkdirSync(dir);
    writeFileSync(
      join(dir, 'SKILL.md'),
      `---\nname: ${name}\ndescription: Check an optional example.\n---\nOrdinary optional guidance.\n`,
    );
  }
  const actor = open();
  actor.prepareTurn();
  for (let index = 0; index < 30; index++)
    expect(actor.stageSkill(`optional-${index}`, true)).toBe('active');
  actor.commitIdle(0);
  actor.prepareTurn();
  expect(actor.requireSkill('release')).toBe('active');
  const request = capture(2_000);
  expect(request.requiredContext).toBe(true);
  expect(request.tokens).toBeLessThanOrEqual(500);
  const text = request.sections.map(unwrapUntrusted).join('');
  expect(text).toContain('Private checklist.');
  expect(text).not.toContain('Ordinary optional guidance.');
});

it('requires explicit skill text to fit and publishes no staged body after a refusal', () => {
  const { open, capture } = fixture();
  const actor = open();
  actor.prepareTurn();
  expect(actor.requireSkill('release')).toBe('active');
  const required = capture(32_000);
  expect(required.requiredContext).toBe(true);
  expect(required.sections.map(unwrapUntrusted).join('')).toContain('Private checklist.');
  expect(capture(100).requiredContext).toBeUndefined();
  actor.discardTurn();
  expect(capture(32_000).requiredContext).toBeUndefined();
  expect(capture(32_000).sections.map(unwrapUntrusted).join('')).not.toContain(
    'Private checklist.',
  );
});

it('drops changed active bodies on reload and preserves a stopped rule across resume', () => {
  const { open, inventory, store, skill, rules } = fixture();
  const actor = open();
  const rule = inventory().rules[0];
  if (rule?.status !== 'available') throw new Error('Expected an approved rule.');
  actor.prepareTurn();
  expect(actor.stageRule(rule, true)).toBe('active');
  expect(actor.stageSkill('release', true)).toBe('active');
  actor.commitIdle(0);
  expect(actor.stopIdle(activeSource(rule))).toBe(true);
  writeFileSync(
    join(skill, 'SKILL.md'),
    '---\nname: release\ndescription: New version.\n---\nNew body.',
  );
  writeFileSync(join(rules, 'release.md'), '---\npaths: []\n---\nChanged stopped rule.');
  const resumed = open();
  expect(resumed.claimChanged()).toEqual(['release']);
  expect(resumed.projection()).toEqual([]);
  expect(resumed.isSuppressed(activeSource(rule))).toBe(true);
  expect(store.load()).toMatchObject([{ kind: 'rule', state: 'suppressed' }]);
});

it('primes nested context from a checked sibling path and keeps attachment timing distinct', async () => {
  const { open, capture, cwd, home } = fixture();
  const child = join(cwd, 'components', 'account');
  const elsewhere = join(cwd, 'apps', 'shell');
  const dependency = join(child, 'node_modules', 'third-party');
  for (const path of [child, elsewhere, dependency]) mkdirSync(path, { recursive: true });
  writeFileSync(join(child, 'AGENTS.md'), 'Private account guidance.');
  writeFileSync(join(dependency, 'AGENTS.md'), 'Unrelated vendored guidance.');
  const actor = open();
  const touches = new SkillTouches(resolveWorkRoot(elsewhere, home), home, []);
  const signal = new AbortController().signal;
  const admit = vi.fn((sources: readonly InstructionSource[]) => Promise.resolve(new Set(sources)));
  actor.prepareTurn();
  await touches.touch(actor, join(child, 'description.ts'), false, signal, admit);
  expect(admit.mock.calls[0]?.[0]).toMatchObject([{ path: 'components/account/AGENTS.md' }]);
  expect(capture(32_000).sections.map(unwrapUntrusted).join('')).not.toContain('Private account');
  actor.discardTurn();
  actor.prepareTurn();
  await touches.touch(actor, join(child, 'description.ts'), true, signal, admit);
  expect(capture(32_000).sections.map(unwrapUntrusted).join('')).toContain('Private account');
  await touches.touch(actor, join(dependency, 'index.ts'), false, signal, admit);
  expect(admit.mock.calls.at(-1)?.[0]).toEqual([]);
  actor.discardTurn();
});

recordingCase('records an idle drop that cannot persist during context hydration', async () => {
  const { open, store, skill } = fixture();
  const actor = open();
  actor.prepareTurn();
  await actor.beginTurn().useSkill?.('release');
  actor.commitIdle(1);
  rmSync(skill, { recursive: true });
  const error = new Error('PRIVATE_PATH');
  store.commitIdle.mockImplementationOnce(() => {
    throw error;
  });
  await verifyRecording(['persistence_failed'], () => {
    expect(open).toThrow(error);
  });
});

it.each(['root', 'review-worker'] as const)(
  'recommends a reviewed active method for %s only with its current catalog entry',
  (audience) => {
    const { open, skill, inventory } = fixture();
    const actor = open();
    actor.prepareTurn();
    expect(actor.requireSkill('release')).toBe('active');
    const body = actor.required();
    if (!body) throw new Error('Missing method');
    const reader = {};
    const record = new ReviewRecord({
      reader,
      objective: 'Check the candidate',
      current: () => true,
      remaining: () => 4,
      supported: () => true,
      resolve: () => false,
    });
    const host: ReviewGuidance = {
      reader,
      audience,
      active: actor,
      method: (item) =>
        item === body
          ? catalogMethod(actor, { body, audience, readOnly: true, requiredTools: [] })
          : undefined,
      record,
      targets: ['candidate'],
      enabled: () => true,
      memory: () => true,
      instructions: () => true,
      skills: () => true,
      authorized: (item, other) => item === body && reader === other,
      current: () => true,
      tools: [],
      windowTokens: 32000,
      reservedTokens: 2048,
    };
    const candidate = { body, audience, readOnly: true, requiredTools: [] };
    const select = (terms: string[]) => recommendReviewMethod(host, terms);
    const chosen = select(['release']);
    if (chosen.state !== 'suggested') throw new Error(chosen.state);
    expect(select(['duration']).state).toBe('no-match');
    for (const denied of [
      { ...candidate, readOnly: false },
      { ...candidate, requiredTools: ['read_file'] },
    ]) {
      const unavailable = { ...host, method: () => catalogMethod(actor, denied) };
      expect(recommendReviewMethod(unavailable, ['release']).state).toBe('no-match');
      expect(
        captureReviewContext(unavailable, [
          { body, mandatory: true, targets: host.targets, requiredTools: [] },
        ]).state,
      ).toBe('held');
    }
    const plain = captureReviewContext(host, []);
    const suggested = captureReviewContext(host, [chosen.selection]);
    const explicit = captureReviewContext(host, [
      { body, targets: host.targets, mandatory: false, requiredTools: [] },
    ]);
    if (plain.state !== 'ready' || suggested.state !== 'ready' || explicit.state !== 'ready')
      throw new Error('Missing context');
    expect(suggested.sources).toEqual(explicit.sources);
    expect(plain.sources).toEqual([]);
    expect(suggested.sources[0]?.tokens).toBeGreaterThan(0);
    actor.discardTurn();
    expect(suggested.project(reader)).toBeUndefined();
    writeFileSync(
      join(skill, 'SKILL.md'),
      '---\nname: release\ndescription: Plan a release.\n---\nChanged method.',
    );
    actor.setInventory(inventory());
    expect(select(['release']).state).toBe('no-match');
    record.close();
  },
);
