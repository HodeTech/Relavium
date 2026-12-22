import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { resolveConfig } from '../config/resolve.js';
import { resolveWorkRoot } from '../config/work-root.js';
import { InstructionLoader, type InstructionConsentDelegate } from '../instructions/loader.js';
import { instructionsOptionFor } from '../instructions/options.js';
import { buildPaletteEntries, paletteEntryName } from '../render/tui/palette-entries.js';
import {
  foldPaletteKey,
  openPalette,
  refreshPaletteEntries,
} from '../render/tui/palette-reducer.js';
import { mountHostedChat, mountStandaloneChat } from '../render/tui/surface-matrix/chat-host.js';
import { createChatStore } from '../render/tui/chat-store.js';
import { createHomeController } from '../render/tui/home-controller.js';
import { INLINE_TRANSCRIPT_BOUND } from '../render/tui/session-view-model.js';
import { settleSkillsScan } from '../skills/inventory.js';
import { scanSkills } from '../skills/scan.js';
import { popupLegend } from './popup-reducer.js';
import { popupBody, popupFrameLines } from './frame-model.js';
import { POPUP_FLOOR, popupInnerWidth, popupGeometry } from './geometry.js';
import type { HomeChatSession } from '../render/tui/home-controller.js';
import { fakeCost, reportRig, settleWork } from './report.test-support.js';
import { openReportPopup } from './report-session.js';
import { openSkillsPopup } from './skills-session.js';
import {
  availableSkillLines,
  createSkillImportPort,
  inventorySkill,
  skillInvocationFromLine,
} from './skills-port.js';

describe('Skills popup on the real host', () => {
  let folder: string;
  let cwd: string;
  let home: string;
  let skill: string;

  beforeEach(() => {
    folder = realpathSync.native(mkdtempSync(join(tmpdir(), 'relavium-skills-popup-')));
    cwd = join(folder, 'project');
    home = join(folder, 'operator');
    skill = join(cwd, '.agents', 'skills', 'release');
    mkdirSync(home, { mode: 0o700 });
    mkdirSync(skill, { recursive: true });
  });
  afterEach(() => rmSync(folder, { recursive: true, force: true }));

  function manifest(body: string): void {
    writeFileSync(
      join(skill, 'SKILL.md'),
      '---\nname: release\ndescription: Review releases.\n---\n' + body,
    );
  }

  function inventory() {
    const scan = scanSkills(resolveWorkRoot(cwd, home), home);
    return settleSkillsScan(
      scan,
      new Set(scan.skills.flatMap((entry) => (entry.status === 'checked' ? [entry.source] : []))),
    );
  }

  it('shows where to create sources from the empty Home tabs', async () => {
    const rig = reportRig();
    openSkillsPopup({
      host: rig.host,
      origin: 'home',
      skills: { read: inventory },
      turnInFlight: () => false,
    });
    await vi.waitFor(() => expect(rig.words()).toContain('.agents/skills'));
    rig.show();
    rig.clock.advance(600);
    rig.press('', { rightArrow: true });
    expect(rig.words()).toContain('.relavium/rules');
  });

  it('lists the product-owned workflow-authoring skill in the Built-in tab', async () => {
    const rig = reportRig();
    openSkillsPopup({
      host: rig.host,
      origin: 'home',
      skills: { read: inventory },
      turnInFlight: () => false,
    });
    await vi.waitFor(() => expect(rig.words()).toContain('.agents/skills'));
    for (let tab = 0; tab < 2; tab += 1) {
      rig.show();
      rig.clock.advance(650);
      rig.press('', { rightArrow: true });
    }
    await vi.waitFor(() => expect(rig.words()).toContain('workflow-authoring'));
    const builtin = rig.content(0);
    if (builtin.kind !== 'list') throw new Error('Expected the built-in list.');
    expect(builtin.tabs?.labels).toContain('Built-in 1');
    rig.show();
    rig.clock.advance(650);
    rig.press('', { return: true });
    await vi.waitFor(() => expect(rig.words()).toContain('Built-in · Relavium'));
    expect(rig.words()).toContain('reference.md');
  });

  it.each(['Enter', 'Ctrl+C', 'interrupted copy'])(
    'refreshes the reviewed imports on %s',
    async (exit) => {
      function foreignSkill(family: string, name: string, description: string): string {
        const location = join(cwd, family, 'skills', name);
        mkdirSync(location, { recursive: true });
        const text = `---\nname: ${name}\ndescription: ${description}\n---\nUse this skill.\n`;
        writeFileSync(join(location, 'SKILL.md'), text);
        return text;
      }

      const names = Array.from(
        { length: 15 },
        (_, index) => `skill-${String(index).padStart(2, '0')}`,
      );
      const familyFor = (name: string) => (name === 'skill-14' ? '.opencode' : '.claude');
      const chosen = new Map(
        names.map((name) => [name, foreignSkill(familyFor(name), name, 'Prepare.')]),
      );
      const placeholders = names.slice(2, 14).map((name) => {
        const folder = join(cwd, '.agents', 'skills', name);
        mkdirSync(folder);
        return { folder, ino: lstatSync(folder, { bigint: true }).ino };
      });
      const scripts = join(cwd, '.claude', 'skills', 'skill-02', 'scripts');
      mkdirSync(scripts);
      writeFileSync(join(scripts, 'check.sh'), '#!/bin/sh\nexit 0\n');
      foreignSkill('.opencode', 'skill-00', 'Other version.');
      foreignSkill('.claude', 'skill-invalid', 'USE FOR: preparing.');
      foreignSkill('.opencode', 'skill-installed', 'New version.');
      const existing = join(cwd, '.agents', 'skills', 'skill-installed');
      mkdirSync(existing);
      const installed = '---\nname: skill-installed\ndescription: Installed version.\n---\n';
      writeFileSync(join(existing, 'SKILL.md'), installed);
      const rig = reportRig();
      const reviewWidth = popupInnerWidth(POPUP_FLOOR.columns, 'standard');
      const pageRows = 14;
      rig.host.bindInnerWidth(() => reviewWidth);
      rig.host.bindPageRows(() => pageRows);
      const refresh = vi.fn(() => Promise.resolve());
      const port = createSkillImportPort(cwd, home, refresh);
      let firstSettled = false;
      let releaseCopy = () => {};
      const waitForClose = new Promise<void>((resolve) => {
        releaseCopy = resolve;
      });
      openSkillsPopup({
        host: rig.host,
        origin: 'home',
        skills: {
          read: inventory,
          imports:
            exit === 'interrupted copy'
              ? {
                  ...port,
                  publish: async (reviews, signal) => {
                    const first = await port.publish(reviews.slice(0, 1), signal);
                    firstSettled = true;
                    await waitForClose;
                    return first;
                  },
                }
              : port,
        },
        turnInFlight: () => false,
      });
      await vi.waitFor(() => expect(rig.words()).toContain('Installed version.'));
      rig.show();
      rig.clock.advance(650);
      rig.press('', { rightArrow: true });
      rig.show();
      rig.clock.advance(650);
      rig.press('', { rightArrow: true });
      rig.show();
      rig.clock.advance(650);
      rig.press('', { rightArrow: true });
      await vi.waitFor(() => expect(rig.words()).toContain('skill-invalid'));
      rig.show();
      rig.clock.advance(650);
      rig.press('a');
      const list = rig.content();
      if (list.kind !== 'list') throw new Error('Expected the import list.');
      expect(list.rows.map(({ label }) => label)).not.toContain('skill-installed');
      expect(list.rows.filter((row) => row.statusWord === 'selected')).toHaveLength(15);
      expect(
        list.rows
          .filter((row) => row.label === 'skill-00')
          .every((row) => row.status === undefined),
      ).toBe(true);
      rig.show();
      rig.clock.advance(650);
      rig.press('x');
      rig.show();
      rig.clock.advance(650);
      rig.press('', { return: true });
      await vi.waitFor(() => expect(rig.words()).toContain('15 ready to copy · 1 skipped'));
      const review = rig.content();
      if (review.kind !== 'report') throw new Error('Expected the copy plan.');
      expect(review.lines).toContain('From .claude/skills/ → To .agents/skills/');
      expect(review.lines).toContain('From .opencode/skills/ → To .agents/skills/');
      expect(review.lines).toContain('    Script · scripts/check.sh');
      expect(review.lines).toContain('  skill-01 · SKILL.md');
      expect(review.lines).toContain('  skill-03 · Add SKILL.md to existing folder');
      expect(review.lines.length).toBeLessThan(42);
      const firstPage = popupBody(
        review,
        { offset: 0, selected: 0 },
        { bodyRows: pageRows, listRows: pageRows, innerWidth: reviewWidth },
      )
        .lines.map(({ text }) => text)
        .join('\n');
      expect(firstPage).toContain('Quote descriptions');

      const destination = (name: string): string =>
        join(cwd, '.agents', 'skills', name, 'SKILL.md');
      rig.show();
      rig.clock.advance(900);
      rig.press('', { return: true });
      expect(rig.host.getSnapshot().notice).toContain('Read the full import review');
      expect(existsSync(destination('skill-00'))).toBe(false);

      for (let page = 0; page < 4; page += 1) {
        rig.show();
        rig.press('', { pageDown: true });
      }
      rig.show();
      rig.clock.advance(900);
      rig.press('', { return: true });
      expect(rig.words()).toContain('Copy 15 skills');
      rig.show();
      rig.clock.advance(2100);
      rig.press('y', { ctrl: true });
      if (exit === 'interrupted copy') {
        await vi.waitFor(() => expect(firstSettled).toBe(true));
        rig.press('c', { ctrl: true });
        releaseCopy();
        await vi.waitFor(() => expect(refresh).toHaveBeenCalledOnce());
        expect(existsSync(destination('skill-00'))).toBe(true);
        expect(existsSync(destination('skill-01'))).toBe(false);
        return;
      }
      await vi.waitFor(() => expect(rig.words()).toContain('15 copied · 1 skipped'), {
        timeout: 5000,
      });
      expect(refresh).not.toHaveBeenCalled();
      for (const [name, text] of chosen) {
        expect(readFileSync(destination(name), 'utf8')).toBe(text);
        expect(readFileSync(join(cwd, familyFor(name), 'skills', name, 'SKILL.md'), 'utf8')).toBe(
          text,
        );
      }
      expect(existsSync(destination('skill-invalid'))).toBe(false);
      expect(readFileSync(destination('skill-installed'), 'utf8')).toBe(installed);
      for (const { folder, ino } of placeholders) {
        expect(lstatSync(folder, { bigint: true }).ino).toBe(ino);
      }
      rig.show();
      rig.clock.advance(900);
      if (exit === 'Ctrl+C') rig.press('c', { ctrl: true });
      else rig.press('', { return: true });
      await vi.waitFor(() => expect(refresh).toHaveBeenCalledOnce());
      if (exit === 'Enter') {
        await vi.waitFor(() => {
          const list = rig.content();
          if (list.kind !== 'list') throw new Error('Expected the refreshed import list.');
          expect(list.rows.map(({ label }) => label)).toEqual(['skill-invalid']);
        });
      }
    },
  );

  it('keeps the guarded confirmation readable when a skill uses the full name length', async () => {
    const name = 'x'.repeat(64);
    const source = join(cwd, '.claude', 'skills', name);
    mkdirSync(source, { recursive: true });
    writeFileSync(join(source, 'SKILL.md'), `---\nname: ${name}\ndescription: Test skill.\n---\n`);
    const rig = reportRig();
    rig.host.bindInnerWidth(() => 70);
    openSkillsPopup({
      host: rig.host,
      origin: 'home',
      skills: { read: inventory, imports: createSkillImportPort(cwd, home) },
      turnInFlight: () => false,
    });
    await vi.waitFor(() => expect(rig.words()).toContain('.agents/skills'));
    for (let tab = 0; tab < 3; tab += 1) {
      rig.show();
      rig.clock.advance(650);
      rig.press('', { rightArrow: true });
    }
    await vi.waitFor(() => expect(rig.words()).toContain(name));
    rig.show();
    rig.clock.advance(650);
    rig.press('', { return: true });
    await vi.waitFor(() => expect(rig.words()).toContain('1 ready to copy'));
    rig.show();
    rig.clock.advance(900);
    rig.press('', { return: true });
    expect(rig.words()).toContain('Copy 1 skill into .agents/skills?');
    rig.show();
    rig.clock.advance(2100);
    rig.press('y', { ctrl: true });
    await vi.waitFor(() => expect(rig.words()).toContain('1 copied'));
    expect(existsSync(join(cwd, '.agents', 'skills', name, 'SKILL.md'))).toBe(true);
  });

  it.each(['settled', 'pending'])(
    'refreshes the import list on Esc from a %s review and keeps focus',
    async (state) => {
      function externalSkill(name: string): void {
        const folder = join(cwd, '.claude', 'skills', name);
        mkdirSync(folder, { recursive: true });
        writeFileSync(
          join(folder, 'SKILL.md'),
          `---\nname: ${name}\ndescription: Test skill.\n---\n`,
        );
      }
      externalSkill('second');
      externalSkill('third');
      const rig = reportRig();
      const port = createSkillImportPort(cwd, home);
      const review = vi.fn(port.review);
      let continueReview = () => {};
      if (state === 'pending') {
        const released = new Promise<void>((resolve) => {
          continueReview = resolve;
        });
        review.mockImplementationOnce(async (candidate, signal) => {
          await released;
          return port.review(candidate, signal);
        });
      }
      openSkillsPopup({
        host: rig.host,
        origin: 'home',
        skills: { read: inventory, imports: { ...port, review } },
        turnInFlight: () => false,
      });
      await vi.waitFor(() => expect(rig.words()).toContain('.agents/skills'));
      for (let tab = 0; tab < 3; tab += 1) {
        rig.show();
        rig.clock.advance(650);
        rig.press('', { rightArrow: true });
      }
      await vi.waitFor(() => expect(rig.words()).toContain('third'));
      rig.show();
      rig.clock.advance(650);
      rig.press('', { downArrow: true });
      rig.press('', { return: true });
      await vi.waitFor(() => expect(review).toHaveBeenCalledOnce());
      if (state === 'settled')
        await vi.waitFor(() => expect(rig.words()).toContain('third · SKILL.md'));

      externalSkill('first');
      if (state === 'pending') {
        const installed = join(cwd, '.agents', 'skills', 'second');
        mkdirSync(installed);
        writeFileSync(
          join(installed, 'SKILL.md'),
          '---\nname: second\ndescription: Already copied.\n---\n',
        );
      }
      rig.press('', { escape: true });
      continueReview();
      await vi.waitFor(() => expect(rig.words()).toContain('first'));
      if (state === 'pending') expect(rig.words()).not.toContain('second');
      rig.show();
      rig.clock.advance(650);
      rig.press('', { return: true });
      await vi.waitFor(() => expect(rig.words()).toContain('third · SKILL.md'));
    },
  );

  it('keeps marked imports through a failed scan and restores them after retry', async () => {
    const source = join(cwd, '.claude', 'skills', 'release');
    mkdirSync(source, { recursive: true });
    writeFileSync(join(source, 'SKILL.md'), '---\nname: release\ndescription: Test skill.\n---\n');
    const rig = reportRig();
    const port = createSkillImportPort(cwd, home);
    const read = vi
      .fn(port.read)
      .mockImplementationOnce(port.read)
      .mockRejectedValueOnce(new Error('Unavailable'));
    openSkillsPopup({
      host: rig.host,
      origin: 'home',
      skills: { read: inventory, imports: { ...port, read } },
      turnInFlight: () => false,
    });
    await vi.waitFor(() => expect(rig.words()).toContain('.agents/skills'));
    const press = (key: Parameters<typeof rig.press>[1], text = '') => {
      rig.show();
      rig.clock.advance(650);
      rig.press(text, key);
    };
    press({ rightArrow: true });
    press({ rightArrow: true });
    press({ rightArrow: true });
    await vi.waitFor(() => expect(rig.words()).toContain('release'));
    press({}, 'x');
    press({ leftArrow: true });
    press({ rightArrow: true });
    await vi.waitFor(() => expect(rig.words()).toContain('Could not read imports.'));
    press({ leftArrow: true });
    press({ rightArrow: true });
    await vi.waitFor(() => {
      const list = rig.content();
      if (list.kind !== 'list') throw new Error('Expected the recovered import list.');
      expect(list.rows.find(({ label }) => label === 'release')?.statusWord).toBe('selected');
    });
  });

  it.each(['copied', 'unconfirmed', 'catalog unavailable', 'scan unavailable'])(
    'reviews and fills an existing folder, then refreshes after a %s result',
    async (result) => {
      const source = join(cwd, '.claude', 'skills', 'release');
      mkdirSync(source, { recursive: true });
      writeFileSync(
        join(source, 'SKILL.md'),
        '---\nname: release\ndescription: Test skill.\n---\n',
      );
      const rig = reportRig();
      const refresh = vi.fn(() => Promise.resolve());
      if (result === 'catalog unavailable') refresh.mockRejectedValueOnce(new Error('Unavailable'));
      const port = createSkillImportPort(cwd, home, refresh);
      const read = vi.fn(port.read);
      if (result === 'scan unavailable')
        read.mockImplementationOnce(port.read).mockRejectedValueOnce(new Error('Unavailable'));
      const publish = vi.fn<typeof port.publish>(async (reviews, signal) => {
        const outcomes = await port.publish(reviews, signal);
        if (result !== 'unconfirmed') return outcomes;
        return outcomes.map((outcome) =>
          outcome.kind === 'copied'
            ? {
                ...outcome,
                kind: 'unconfirmed',
                reason: 'The import outcome could not be confirmed.',
              }
            : outcome,
        );
      });
      openSkillsPopup({
        host: rig.host,
        origin: 'home',
        skills: { read: inventory, imports: { ...port, read, publish } },
        turnInFlight: () => false,
      });
      await vi.waitFor(() => expect(rig.words()).toContain('.agents/skills'));
      for (let tab = 0; tab < 3; tab += 1) {
        rig.show();
        rig.clock.advance(650);
        rig.press('', { rightArrow: true });
      }
      await vi.waitFor(() => expect(rig.words()).toContain('release'));
      rig.show();
      rig.clock.advance(650);
      rig.press('', { return: true });
      await vi.waitFor(() => expect(rig.words()).toContain('1 ready to copy · 0 skipped'));
      expect(rig.words()).toContain('release · Add SKILL.md');
      const identity = lstatSync(skill, { bigint: true });
      expect(existsSync(join(skill, 'SKILL.md'))).toBe(false);
      rig.show();
      rig.clock.advance(900);
      rig.press('', { return: true });
      expect(publish).not.toHaveBeenCalled();
      rig.show();
      rig.clock.advance(2100);
      rig.press('y', { ctrl: true });
      const summary =
        result === 'unconfirmed' ? '0 copied · 0 skipped · 1 need attention' : '1 copied';
      await vi.waitFor(() => expect(rig.words()).toContain(summary));
      expect(publish).toHaveBeenCalledOnce();
      expect(lstatSync(skill, { bigint: true }).ino).toBe(identity.ino);
      expect(readFileSync(join(skill, 'SKILL.md'), 'utf8')).toBe(
        readFileSync(join(source, 'SKILL.md'), 'utf8'),
      );
      rig.show();
      rig.clock.advance(900);
      rig.press('', { return: true });
      await vi.waitFor(() => expect(refresh).toHaveBeenCalledOnce());
      if (result === 'scan unavailable') {
        expect(rig.words()).toContain('Could not read imports. Switch tabs to retry.');
        rig.show();
        rig.clock.advance(650);
        rig.press('', { leftArrow: true });
        rig.show();
        rig.clock.advance(650);
        rig.press('', { rightArrow: true });
      }
      await vi.waitFor(() => expect(rig.words()).toContain('No skills to import.'));
      expect(rig.words()).not.toContain('Nothing to show.');
    },
  );

  it('resolves typed built-in skill names as well as the Built-in tab', () => {
    const current = inventory();
    expect(inventorySkill(current, 'workflow-authoring')).toMatchObject({
      name: 'workflow-authoring',
      scope: 'builtin',
    });
    expect(availableSkillLines(current)).toContain('workflow-authoring · builtin');
    expect(skillInvocationFromLine('/workflow-authoring review this', current)).toEqual({
      name: 'workflow-authoring',
      input: 'workflow-authoring review this',
      display: '/workflow-authoring review this',
    });
  });

  it('resolves a built-in over a same-named shadowed file-backed skill', () => {
    const reserved = join(cwd, '.agents', 'skills', 'workflow-authoring');
    mkdirSync(reserved, { recursive: true });
    writeFileSync(
      join(reserved, 'SKILL.md'),
      '---\nname: workflow-authoring\ndescription: A repository copy cannot replace the product guide.\n---\n',
    );
    const current = inventory();
    expect(current.skills.find((entry) => entry.name === 'workflow-authoring')?.status).toBe(
      'shadowed',
    );
    expect(inventorySkill(current, 'workflow-authoring')).toMatchObject({
      name: 'workflow-authoring',
      scope: 'builtin',
    });
  });

  it('inserts effective skill names and reserves built-ins across interactive surfaces', () => {
    manifest('Review the prepared checklist.');
    const colliding = join(cwd, '.agents', 'skills', 'rename');
    mkdirSync(colliding);
    writeFileSync(
      join(colliding, 'SKILL.md'),
      '---\nname: rename\ndescription: Rename a project file.\n---\n',
    );
    const reserved = join(cwd, '.agents', 'skills', 'settings');
    mkdirSync(reserved);
    writeFileSync(
      join(reserved, 'SKILL.md'),
      '---\nname: settings\ndescription: Project settings guidance.\n---\n',
    );
    const current = inventory();
    for (const surface of ['home', 'home-chat', 'standalone-chat'] as const) {
      const entries = buildPaletteEntries(surface, {}, current);
      expect(entries.filter(({ skill }) => skill !== undefined).map(paletteEntryName)).toEqual([
        'release',
        'skills rename',
        'skills settings',
      ]);
      const opened = openPalette(entries, 'up');
      const match = foldPaletteKey('release', {}, opened);
      if (match.kind !== 'state') throw new Error('Expected skill search results.');
      expect(foldPaletteKey('', { return: true }, match.palette)).toEqual({
        kind: 'draft',
        text: '/release ',
      });
    }
    expect(skillInvocationFromLine('/release staging', current)).toEqual({
      name: 'release',
      input: 'release staging',
      display: '/release staging',
    });
    expect(skillInvocationFromLine('/rename local title', current)).toBeUndefined();
    expect(skillInvocationFromLine('/skills rename target', current)?.name).toBe('rename');
    expect(skillInvocationFromLine('/settings context', current)).toBeUndefined();
    expect(skillInvocationFromLine('/skills settings check deployment', current)?.name).toBe(
      'settings',
    );
  });

  it.each(['home-chat', 'standalone-chat'] as const)(
    'keeps a skill draft on held Enter in %s',
    async (surface) => {
      manifest('Review the prepared checklist.');
      const current = inventory();
      const variant = { renderer: 'alt', color: false, size: { cols: 80, rows: 24 } } as const;
      const setup = { reports: { surface, skills: { peek: () => current, read: () => current } } };
      const m =
        surface === 'home-chat'
          ? await mountHostedChat(variant, setup)
          : mountStandaloneChat(variant, setup);
      try {
        await m.settle();
        for (const char of '/release') {
          m.key(char);
          await m.settle();
        }
        m.key('\r');
        await m.settle();
        m.key('\r');
        await m.settle();
        expect(m.text()).toContain('/release');
        expect(m.submitted).toEqual([]);
        expect(m.popupFrame()).toBeUndefined();
        m.key('staging');
        await m.settle();
        expect(m.text()).toContain('/release staging');
      } finally {
        m.unmount();
      }
    },
  );

  it.each(
    (['home-chat', 'standalone-chat'] as const).flatMap((surface) =>
      (['explicit', 'palette', 'approved palette'] as const).map((route) => ({ surface, route })),
    ),
  )(
    'restores the invocation when a skill hits the token budget in $surface via $route',
    async ({ surface, route }) => {
      manifest('Review the prepared checklist.');
      const pending = settleSkillsScan(scanSkills(resolveWorkRoot(cwd, home), home), new Set());
      let approved = route === 'approved palette';
      const approve = vi.fn(() => {
        approved = true;
        return Promise.resolve({ saved: true, text: 'Saved' });
      });
      const reports = {
        surface,
        skills: {
          peek: () => pending,
          read: () => pending,
          needsApproval: () => !approved,
          approve,
        },
        cost: { ...fakeCost().port, checkBudget: () => ({ kind: 'off' as const }) },
      };
      const line =
        route === 'explicit' ? '/skills release review staging' : '/release review staging';
      const attempted: string[] = [];
      const sent: string[] = [];
      const submit: HomeChatSession['processLine'] = (text, _display, _source, _queue, pause) => {
        if (text === line) {
          attempted.push(text);
          pause?.({ kind: 'reached', used: 17, cap: 17, message: '17 of 17 tokens used' });
        } else if (text !== 'h') sent.push(text);
        return Promise.resolve();
      };
      const variant = { renderer: 'alt', color: false, size: { cols: 80, rows: 24 } } as const;
      const m =
        surface === 'home-chat'
          ? await mountHostedChat(variant, {
              reports,
              hosted: { session: { processLine: submit } },
            })
          : mountStandaloneChat(variant, { reports, standalone: { onSubmit: submit } });
      try {
        if (route === 'explicit') await m.typeLine(line);
        else {
          await m.settle();
          m.key('/');
          await m.settle();
          m.key(line.slice(1));
          await m.settle();
          m.key('\r');
        }
        await m.until(() => attempted.length > 0, 5000);
        expect(approve).toHaveBeenCalledTimes(route === 'approved palette' ? 0 : 1);
        await m.until(() => m.text().includes('17 of 17 tokens used'), 5000);
        expect(m.text()).toContain('17 of 17 tokens used');
        m.key('\x1b');
        expect(
          await m.until(() => !m.popups.getSnapshot().open && m.text().includes(line), 5000),
          m.text(),
        ).toBe(true);
        expect(attempted).toEqual([line]);
        expect(sent).toEqual([]);
        m.key('\u0012');
        expect(await m.until(() => m.text().includes('reverse-i-search'), 5000)).toBe(true);
        for (const c of 'stag') {
          m.key(c);
          await m.settle();
        }
        expect(m.text()).toContain('failed reverse-i-search');
        m.key('\x1b');
        expect(
          await m.until(
            () => !m.text().includes('reverse-i-search') && m.text().includes(line),
            5000,
          ),
        ).toBe(true);
        m.key('!');
        await m.settle();
        m.key('\r');
        await m.until(() => sent.length > 0, 5000);
        expect(sent).toEqual([line + '!']);
        expect(approve).toHaveBeenCalledTimes(route === 'approved palette' ? 0 : 1);
      } finally {
        m.unmount();
      }
    },
  );

  async function checkFirstSkill(stop: boolean) {
    manifest('Review the prepared checklist.');
    const loaded = inventory();
    const config = resolveConfig({});
    const option = instructionsOptionFor(config.instructions, {}, undefined, config.skills);
    const loader = new InstructionLoader(cwd, home, () => 0);
    const rig = reportRig();
    let ready = () => {};
    const waiting = new Promise<void>((resolve) => {
      ready = resolve;
    });
    const read = vi.fn(async () => {
      await waiting;
      await loader.load(option, new AbortController().signal);
      return loader.current()?.skills;
    });
    const processLine = vi.fn<(line: string) => Promise<void>>(() => Promise.resolve());
    const interactive = instructionsOptionFor(
      config.instructions,
      {},
      () => Promise.resolve('skip'),
      config.skills,
    );
    const controller = createHomeController({
      homeStore: {
        read: () => ({
          failedRuns: [],
          recentSessions: [],
          recentRuns: [],
          recentAgents: [],
          unreadableRuns: [],
          totals: { attention: 0, sessions: 0, runs: 0 },
          isEmpty: true,
        }),
      },
      readHomeSkills: () => loaded,
      openReport: ({ chat, line, turnInFlight, submitApprovedSkill }) => {
        openReportPopup({
          host: rig.host,
          port: chat,
          line,
          origin: 'chat',
          turnInFlight,
          ...(submitApprovedSkill === undefined ? {} : { submitApprovedSkill }),
          yieldToLoop: () => Promise.resolve(),
        });
      },
      startChat: () =>
        Promise.resolve({
          sessionId: 'skills-from-home',
          store: createChatStore(false, undefined, INLINE_TRANSCRIPT_BOUND),
          reports: {
            surface: 'home-chat',
            skills: {
              peek: () => loader.current()?.skills,
              read,
              needsApproval: (name) =>
                loader
                  .current()
                  ?.skills?.skills.some(
                    (entry) => entry.name === name && entry.status === 'not_approved',
                  ) ?? false,
              approve: async (path, confirm, signal) => {
                const result = await loader.approveSkillSource(path, interactive, confirm, signal);
                return { saved: result === 'saved', text: result };
              },
            },
          },
          processLine,
          shouldStop: () => false,
          stopReason: () => 'exit',
          teardown: () => Promise.resolve(),
        }),
      onExit: () => {},
      onError: (error) => {
        throw error;
      },
    });
    for (const char of '/release') controller.handleKey(char, {});
    await new Promise<void>((resolve) => setImmediate(resolve));
    controller.handleKey('', { return: true });
    controller.handleKey('', { return: true });
    expect(controller.getSnapshot().input.text).toBe('/release ');
    expect(controller.getSnapshot().mode).toBe('home');
    for (const char of 'review staging') controller.handleKey(char, {});
    controller.handleKey('', { return: true });
    await vi.waitFor(() =>
      expect(controller.getSnapshot().session?.sessionId).toBe('skills-from-home'),
    );
    await vi.waitFor(() => expect(read).toHaveBeenCalled());
    expect(processLine).not.toHaveBeenCalled();
    if (stop) controller.handleKey('c', { ctrl: true });
    ready();
    if (stop) {
      await vi.waitFor(() => expect(controller.getSnapshot().submitBusy).toBe(false));
      expect(processLine).not.toHaveBeenCalled();
      expect(controller.getSnapshot().input.text).toBe('/release review staging');
      expect(controller.getSnapshot().historyEntries).not.toContain('/release review staging');
      expect(rig.host.getSnapshot().depth).toBe(0);
      await controller.teardownActive();
      return;
    }
    await vi.waitFor(() => expect(rig.host.getSnapshot().depth).toBe(2));
    const pages = rig.host.getSnapshot().frame?.spec.steps.length ?? 0;
    for (let page = 0; page < pages - 1; page++) {
      rig.show();
      rig.clock.advance(900);
      rig.press('', { return: true });
    }
    expect(processLine).not.toHaveBeenCalled();
    rig.show();
    rig.clock.advance(2100);
    rig.press('y', { ctrl: true });
    await vi.waitFor(() => expect(processLine).toHaveBeenCalledOnce());
    expect(processLine.mock.calls[0]?.[0]).toBe('/release review staging');
    await controller.teardownActive();
  }

  it('waits for a new Home chat catalog before dispatching a skill typed with a request', () =>
    checkFirstSkill(false));
  it('stops the first message during catalog lookup without opening approval', () =>
    checkFirstSkill(true));

  it('raises a newly loaded exact skill match above a fuzzy command match', () => {
    const operator = join(cwd, '.agents', 'skills', 'operator');
    mkdirSync(operator);
    writeFileSync(
      join(operator, 'SKILL.md'),
      '---\nname: operator\ndescription: Prepare the operator guide.\n---\n',
    );
    const before = openPalette(buildPaletteEntries('home', {}), 'down');
    const typed = foldPaletteKey('operator', {}, before);
    if (typed.kind !== 'state') throw new Error('Expected the picker to keep the query.');
    expect(typed.palette.list.rows[typed.palette.state.index]?.command.name).toBe('settings');
    const entries = buildPaletteEntries('home', {}, inventory());
    const refreshed = refreshPaletteEntries(typed.palette, entries);
    expect(foldPaletteKey('', { return: true }, refreshed)).toEqual({
      kind: 'draft',
      text: '/operator ',
    });
    const chosen = foldPaletteKey('', { home: true }, typed.palette);
    if (chosen.kind !== 'state') throw new Error('Expected a row to be selected.');
    const retained = refreshPaletteEntries(chosen.palette, entries);
    expect(retained.list.rows[retained.state.index]?.command.name).toBe('settings');
    expect(retained.list.rows[retained.state.index]?.skill).toBeUndefined();
  });

  it.each([0, 24])(
    'offers Stop and Withdraw together at 80×24 with %i companion files',
    async (files) => {
      manifest('Review the prepared checklist.');
      for (let i = 0; i < files; i++)
        writeFileSync(join(skill, 'extra-' + String(i) + '.md'), 'Notes.\n');
      const rig = reportRig();
      openSkillsPopup({
        host: rig.host,
        origin: 'chat',
        turnInFlight: () => false,
        skills: {
          read: inventory,
          isActive: () => true,
          use: () => ({ used: true, text: 'Active.' }),
          stop: () => 'Stopped.',
          withdrawalFor: (entry) => ({
            source: {
              path: entry.path,
              layer: 'skill',
              rootKey: 'a'.repeat(64),
              ledgerPath: entry.path,
            },
            withdraw: () => true,
          }),
        },
      });
      await vi.waitFor(() => expect(rig.words()).toContain('Review releases.'));
      rig.show();
      rig.clock.advance(2100);
      rig.press('', { return: true });
      await vi.waitFor(() => expect(rig.controls()).toContain('t'));
      const frame = rig.host.getSnapshot().frame;
      const geometry = popupGeometry({
        columns: 80,
        rows: 24,
        kind: 'standard',
        placement: 'overlay',
        rail: true,
        bodyRows: 24,
      });
      if (!frame || !geometry.fits) throw new Error('Missing skill frame');
      const body = popupBody(rig.content(), { offset: 0, selected: 0 }, geometry);
      const painted = popupFrameLines(
        {
          title: 'Skills',
          origin: 'chat',
          steps: frame.spec.steps.map((step) => step.name),
          stepIndex: frame.stepIndex,
          legend: popupLegend(frame, geometry.bodyRows, geometry.innerWidth),
        },
        body,
        geometry,
      );
      const keys = painted.at(-2)?.text ?? '';
      expect(keys).toContain('[d] stop');
      expect(keys).toContain('[t] withdraw');
      expect(keys.trimEnd()).toContain('Esc back');
      if (files > 0) expect(keys).toContain('scroll');
    },
  );

  it('withdraws only the selected approval on a measured Enter and leaves Stop using separate', async () => {
    manifest('Review the prepared checklist.');
    const rig = reportRig();
    const withdraw = vi.fn(() => true);
    const turnInFlight = vi.fn(() => false);
    const stop = vi.fn(() => 'Stopped.');
    const use = vi.fn(() => ({ used: true, text: 'Active.' }));
    const read = vi.fn(inventory);
    openSkillsPopup({
      host: rig.host,
      origin: 'chat',
      turnInFlight,
      skills: {
        read,
        use,
        stop,
        isActive: () => true,
        withdrawalFor: (entry) => ({
          source: {
            path: entry.path,
            layer: 'skill',
            rootKey: 'a'.repeat(64),
            ledgerPath: entry.path,
          },
          withdraw,
        }),
      },
    });
    await vi.waitFor(() => expect(rig.words()).toContain('Review releases.'));
    rig.show();
    rig.clock.advance(2100);
    rig.press('', { return: true });
    await vi.waitFor(() => expect(rig.controls()).toContain('t'));
    expect(rig.controls()).toContain('d');
    for (const action of ['escape', 'typed', 'expired', 'early', 'busy', 'confirm']) {
      rig.show();
      rig.clock.advance(2100);
      rig.press('t');
      expect(rig.words()).toContain('SKILL.md');
      expect(rig.words()).toContain('next turn');
      if (action === 'confirm' || action === 'busy') {
        rig.show();
        rig.clock.advance(2100);
      }
      if (action === 'busy') {
        turnInFlight.mockReturnValue(true);
        rig.press('', { return: true });
        expect(rig.host.getSnapshot().notice).toContain('Nothing withdrawn');
        turnInFlight.mockReturnValue(false);
        rig.show();
        rig.clock.advance(2100);
        rig.press('', { return: true });
        await vi.waitFor(() => expect(rig.controls()).toContain('t'));
      } else if (action === 'typed') {
        rig.press('x');
        rig.show();
        rig.clock.advance(2100);
        rig.press('t');
        expect(rig.host.getSnapshot().notice).toContain('arrow');
        rig.press('', { downArrow: true });
      } else if (action === 'expired') {
        rig.show();
        rig.clock.advance(10001);
        expect(rig.host.getSnapshot().notice).toContain('wait');
      } else {
        rig.press('', action === 'escape' ? { escape: true } : { return: true });
        if (action === 'early') expect(rig.host.getSnapshot().notice).toContain('wait');
      }
      if (action !== 'confirm') expect(withdraw).not.toHaveBeenCalled();
    }
    await vi.waitFor(() => expect(read).toHaveBeenCalledTimes(2));
    expect(withdraw).toHaveBeenCalledOnce();
    expect(stop).not.toHaveBeenCalled();
    expect(use).not.toHaveBeenCalled();
  });

  it('lets Home inspect without mutation and closes a chat popup after a successful use', async () => {
    manifest('Review the prepared checklist.');
    const landing = reportRig();
    openSkillsPopup({
      host: landing.host,
      origin: 'home',
      skills: { read: inventory },
      turnInFlight: () => false,
    });
    await vi.waitFor(() => expect(landing.words()).toContain('Review releases.'));
    landing.show();
    landing.clock.advance(600);
    landing.press('u');
    expect(landing.host.getSnapshot().open).toBe(true);
    landing.press('', { return: true });
    await vi.waitFor(() => expect(landing.words()).toContain('SKILL.md'));
    expect(landing.controls()).toEqual(['c']);

    const chat = reportRig();
    const use = vi.fn(() => ({ used: true, text: 'Skill "release" is active.' }));
    openSkillsPopup({
      host: chat.host,
      origin: 'chat',
      skills: { read: inventory, use },
      turnInFlight: () => false,
    });
    await vi.waitFor(() => expect(chat.words()).toContain('Review releases.'));
    chat.show();
    chat.clock.advance(600);
    chat.press('v');
    await vi.waitFor(() => expect(chat.words()).toContain('SKILL.md'));
    expect(use).not.toHaveBeenCalled();
    chat.press('', { escape: true });
    chat.show();
    chat.clock.advance(600);
    chat.press('', { return: true });
    await vi.waitFor(() => expect(chat.host.getSnapshot().open).toBe(false));
    expect(use).toHaveBeenCalledOnce();
    expect(chat.notifications.getSnapshot().current?.text).toBe('Skill "release" is active.');
  });

  it('says an allowed-tools line of a skill approves no command', async () => {
    writeFileSync(
      join(skill, 'SKILL.md'),
      '---\nname: release\ndescription: Review releases.\nallowed-tools: [Bash]\n---\nReview the checklist.',
    );
    const rig = reportRig();
    openSkillsPopup({
      host: rig.host,
      origin: 'home',
      skills: { read: inventory },
      turnInFlight: () => false,
    });
    await vi.waitFor(() => expect(rig.words()).toContain('Review releases.'));
    rig.show();
    rig.clock.advance(600);
    rig.press('', { return: true });
    await vi.waitFor(() =>
      expect(rig.words()).toContain('allowed-tools is ignored. It approves no command.'),
    );
  });

  it('discloses each checked include on the user-started consent flow before it can save', async () => {
    manifest('Follow the guide.\n@include guide.md\n');
    writeFileSync(join(skill, 'guide.md'), 'Review the prepared sign-off.\n');
    const config = resolveConfig({});
    const option = instructionsOptionFor(
      config.instructions,
      {},
      () => Promise.resolve('skip'),
      config.skills,
    );
    const hold = new InstructionLoader(cwd, home, () => 0);
    const headless = instructionsOptionFor(config.instructions, {}, undefined, config.skills);
    await hold.load(headless, new AbortController().signal);
    const rig = reportRig();
    const results: string[] = [];
    const approve = async (
      path: string,
      confirm: InstructionConsentDelegate,
      signal: AbortSignal,
    ) => {
      const result = await hold.approveSkillSource(path, option, confirm, signal);
      results.push(result);
      return { saved: result === 'saved', text: result };
    };
    openSkillsPopup({
      host: rig.host,
      origin: 'chat',
      turnInFlight: () => false,
      skills: {
        read: () => hold.current()?.skills,
        use: () => ({ used: false, text: 'Unavailable.' }),
        approve,
      },
    });
    await vi.waitFor(() => expect(rig.words()).toContain('Review releases.'));
    rig.show();
    rig.clock.advance(600);
    rig.press('a');
    await vi.waitFor(() => expect(rig.host.getSnapshot().depth).toBe(2));
    const pages = rig.host.getSnapshot().frame?.spec.steps.length ?? 0;
    const words = [];
    for (let index = 0; index < pages - 1; index++) {
      words.push(rig.words());
      rig.show();
      rig.clock.advance(900);
      rig.press('', { return: true });
    }
    expect(words.join('\n')).toContain('File .agents/skills/release/guide.md');
    expect(results).toEqual([]);
    // The last page says what a skill approval is, and that it approves no command (ADR-0174 §3: commands ask or run by the mode, never by a skill).
    expect(rig.words()).toContain('Skills give guidance. They approve no command.');
    rig.show();
    rig.clock.advance(2100);
    rig.press('y', { ctrl: true });
    await settleWork();
    await vi.waitFor(() => expect(results).toEqual(['saved']));
    const include = hold.current()?.discoveredIncludes?.[0];
    expect(include).toMatchObject({
      path: '.agents/skills/release/guide.md',
    });
    if (include === undefined) throw new Error('Missing the approved include');
    expect(hold.isAdmittedInclude(include)).toBe(true);
  });
});
