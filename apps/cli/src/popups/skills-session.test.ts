import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { resolveConfig } from '../config/resolve.js';
import { resolveWorkRoot } from '../config/work-root.js';
import { InstructionLoader, type InstructionConsentDelegate } from '../instructions/loader.js';
import { instructionsOptionFor } from '../instructions/options.js';
import { buildPaletteEntries, paletteEntryName } from '../render/tui/palette-entries.js';
import { foldPaletteKey, openPalette } from '../render/tui/palette-reducer.js';
import { createChatStore } from '../render/tui/chat-store.js';
import { createHomeController } from '../render/tui/home-controller.js';
import { INLINE_TRANSCRIPT_BOUND } from '../render/tui/session-view-model.js';
import { settleSkillsScan } from '../skills/inventory.js';
import { scanSkills } from '../skills/scan.js';
import { reportRig, settleWork } from './report.test-support.js';
import { openSkillsPopup } from './skills-session.js';
import { skillInvocationFromLine } from './skills-port.js';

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
    mkdirSync(home);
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

  it('inserts effective skill names and reserves built-ins across interactive surfaces', () => {
    manifest('Review the prepared checklist.');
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
    expect(skillInvocationFromLine('/settings context', current)).toBeUndefined();
    expect(skillInvocationFromLine('/skills settings check deployment', current)?.name).toBe(
      'settings',
    );
  });

  it('waits for a new Home chat catalog before dispatching a skill typed with a request', async () => {
    manifest('Review the prepared checklist.');
    const loaded = inventory();
    let catalog: typeof loaded | undefined;
    let ready = () => {};
    const waiting = new Promise<void>((resolve) => {
      ready = resolve;
    });
    const processLine = vi.fn(() => Promise.resolve());
    const home = createHomeController({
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
      startChat: () =>
        Promise.resolve({
          sessionId: 'skills-from-home',
          store: createChatStore(false, undefined, INLINE_TRANSCRIPT_BOUND),
          reports: {
            surface: 'home-chat',
            skills: {
              peek: () => catalog,
              read: async () => {
                await waiting;
                return catalog;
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
    for (const char of '/release review staging') home.handleKey(char, {});
    home.handleKey('', { return: true });
    await vi.waitFor(() => expect(home.getSnapshot().session?.sessionId).toBe('skills-from-home'));
    expect(processLine).not.toHaveBeenCalled();
    catalog = loaded;
    ready();
    await vi.waitFor(() => expect(processLine).toHaveBeenCalledOnce());
    expect(processLine.mock.calls.at(0)?.at(0)).toBe('/release review staging');
    await home.teardownActive();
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
