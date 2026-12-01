/**
 * The one source of what each chat mode does ([ADR-0148](../../../../docs/decisions/0148-a-user-started-report-setting-or-flow-is-a-centred-popup.md)
 * §6): its words follow the policy (ADR-0118/0130/0138), the notification after a change fits the room a notification has, the two modes
 * that approve without a card are the ones announced, and both `auto` confirmations state the `auto` sentence from here rather than a
 * second, drifting copy.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import type { ToolApprovalRequest } from '@relavium/core';
import { CHAT_MODES, type ChatMode } from '@relavium/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { loadResolvedConfig } from '../config/load.js';
import { POPUP_NOTICE_MAX_COLUMNS } from '../popups/geometry.js';
import {
  NATIVE_PROMPT_CANCEL,
  type NativePromptFlow,
} from '../render/tui/native-prompt-channel.js';
import { displayWidth } from '../render/tui/viewport.js';
import type { GrantStanding } from '../permissions/command-grants.js';
import {
  ApprovalCache,
  buildTurnPolicy,
  MODE_DESCRIPTION,
  type ApprovalPrompt,
} from './chat-mode.js';
import {
  announcesEffect,
  MODE_AUTHORITY_RANK,
  MODE_EFFECT,
  MODE_NOT_RECORDED_NOTICE,
  modeAuthorityRank,
  modeChangedNotice,
  widensAuthority,
} from './mode-effects.js';
import { runModeSettings } from './mode-settings.js';
import { createStartingModeRuntime } from './starting-mode.js';

describe('the effects', () => {
  it('say what the policy does: plan cannot write, run a command or use the network; accept-edits edits files but still asks for commands, network and OS actions and refuses protected paths; auto still asks for a command nobody approved or remembered since the last file write', () => {
    expect(MODE_EFFECT.ask.full).toBe(
      'Writes, commands, network calls and OS actions ask first. Session approvals and a live verify grant still apply.',
    );
    expect(MODE_EFFECT.plan.full).toBe(
      'Read-only: nothing is changed; the agent cannot write, run commands or use the network.',
    );
    expect(MODE_EFFECT['accept-edits'].full).toBe(
      'Workspace edits run unasked. Moves, deletes and new folders ask unless undo covers them. Commands, network calls and OS actions ask unless a session approval or live verify grant applies. Protected file operations are refused.',
    );
    expect(MODE_EFFECT.auto.full).toBe(
      'File edits, network calls, granted OS actions and MCP tools run unasked. Moves, deletes and new folders ask unless undo covers them. A verify command asks once per kind until a file edit pauses it. Other commands ask unless you already approved that exact command or have a fresh Remember grant. Protected file operations are refused.',
    );
  });

  it('say nothing a mode does not do: no mechanism drafts a plan in `plan` (the propose, approve and switch flow is later work, ADR-0130), and `auto` is never ordinary or blanket', () => {
    for (const mode of CHAT_MODES) {
      expect(MODE_EFFECT[mode].full, mode).not.toMatch(/draft/iu);
      expect(MODE_EFFECT[mode].short, mode).not.toMatch(/draft/iu);
      expect(MODE_EFFECT[mode].full, mode).not.toMatch(/ordinary|everything|any command/iu);
    }
  });

  it('are the ONE source: the bare `/mode` list and the startup-default choice read the same sentence, not a copy of it', () => {
    for (const mode of CHAT_MODES)
      expect(MODE_DESCRIPTION[mode], mode).toBe(MODE_EFFECT[mode].full);
  });

  it('every mode has both forms, and every notification it makes fits beside a popup’s way back', () => {
    for (const mode of CHAT_MODES) {
      expect(MODE_EFFECT[mode].full.length).toBeGreaterThan(0);
      expect(MODE_EFFECT[mode].short.length).toBeGreaterThan(0);
      expect(displayWidth(modeChangedNotice(mode)), mode).toBeLessThanOrEqual(
        POPUP_NOTICE_MAX_COLUMNS,
      );
    }
    expect(displayWidth(MODE_NOT_RECORDED_NOTICE)).toBeLessThanOrEqual(POPUP_NOTICE_MAX_COLUMNS);
    expect(modeChangedNotice('auto')).toBe('auto mode · commands ask; granted actions run unasked');
    expect(modeChangedNotice('accept-edits')).toBe(
      'accept-edits mode · files are edited without asking',
    );
  });

  it('announces a change into exactly the two modes that approve without a card', () => {
    expect(CHAT_MODES.filter((mode) => announcesEffect(mode))).toEqual(['accept-edits', 'auto']);
  });
});

/**
 * What the real mode policy does with one action: a card (the prompt was asked), no card (approved unasked), or refused. The words of
 * `MODE_EFFECT` are checked against THIS, so a sentence cannot claim what `modeDecision` does not do (the review that wrote the plan-mode
 * "drafts a plan first" and "ordinary actions" lines found no test that read them against the policy).
 */
type Outcome = 'card' | 'no card' | 'refused';

const ACTION: Readonly<
  Record<'file edit' | 'network call' | 'OS action' | 'command', ToolApprovalRequest>
> = {
  'file edit': {
    toolId: 'write_file',
    action: 'fs_write',
    preview: { path: 'notes.md' },
    unredactedPreview: { path: 'notes.md' },
  },
  'network call': {
    toolId: 'http_request',
    action: 'egress',
    preview: { host: 'example.com' },
    unredactedPreview: { host: 'example.com' },
  },
  'OS action': { toolId: 'read_clipboard', action: 'os', preview: {} },
  // listed on the repository's allowlist (`commandAdmitted`), which never pre-approves anything in a chat
  command: {
    toolId: 'run_command',
    action: 'process',
    preview: { command: 'ls -la' },
    unredactedPreview: { command: 'ls -la' },
    argv: ['ls', '-la'],
    commandAdmitted: true,
  },
};

async function outcomeOf(
  mode: ChatMode,
  request: ToolApprovalRequest,
  setup: {
    readonly standing?: GrantStanding;
    readonly cache?: (cache: ApprovalCache) => void;
  } = {},
): Promise<Outcome> {
  const cache = new ApprovalCache();
  setup.cache?.(cache);
  const standing = setup.standing ?? 'none';
  const prompt = vi.fn<ApprovalPrompt>(() =>
    Promise.resolve({ outcome: 'approve', scope: 'once' }),
  );
  const policy = buildTurnPolicy(mode, {
    governed: new Set(['write_file', 'http_request', 'read_clipboard', 'run_command']),
    prompt,
    cache,
    commandPaths: undefined,
    instructionFloor: undefined,
    decisionLog: undefined,
    commandGrants: { matches: () => standing !== 'none', standing: () => standing },
  });
  if (policy.confirm === undefined) throw new Error('a policy always has a confirm hook');
  const decision = await policy.confirm(request);
  if (decision.outcome === 'reject') return 'refused';
  return prompt.mock.calls.length > 0 ? 'card' : 'no card';
}

describe('the sentences follow the policy: each class of action, through the real mode policy', () => {
  it.each<readonly [ChatMode, Readonly<Record<keyof typeof ACTION, Outcome>>]>([
    ['ask', { 'file edit': 'card', 'network call': 'card', 'OS action': 'card', command: 'card' }],
    [
      'plan',
      {
        'file edit': 'refused',
        'network call': 'refused',
        'OS action': 'refused',
        command: 'refused',
      },
    ],
    [
      'accept-edits',
      { 'file edit': 'no card', 'network call': 'card', 'OS action': 'card', command: 'card' },
    ],
    [
      'auto',
      {
        'file edit': 'no card',
        'network call': 'no card',
        'OS action': 'no card',
        command: 'card',
      },
    ],
  ])(
    '%s: what it does with a file edit, a network call, an OS action and a listed command',
    async (mode, expected) => {
      for (const name of Object.keys(ACTION) as (keyof typeof ACTION)[])
        expect(await outcomeOf(mode, ACTION[name]), `${mode}: ${name}`).toBe(expected[name]);
    },
  );

  it('so each sentence names exactly the classes that mode asks about or refuses', () => {
    // ask: all four classes of the table above ask.
    for (const word of ['Writes', 'command', 'network call', 'OS action'])
      expect(MODE_EFFECT.ask.full, word).toContain(word);
    // plan: refuses all four, and says what the agent cannot do rather than what it will do.
    for (const word of ['cannot write', 'run commands', 'use the network'])
      expect(MODE_EFFECT.plan.full, word).toContain(word);
    // accept-edits: the file edit is the one class without a card, and the other three still ask.
    expect(MODE_EFFECT['accept-edits'].full).toContain('Workspace edits run unasked');
    expect(MODE_EFFECT['accept-edits'].full).toContain(
      'Commands, network calls and OS actions ask',
    );
    // auto: a file edit, a network call and an OS action are unasked; the command is the one that still asks.
    expect(MODE_EFFECT.auto.full).toContain(
      'File edits, network calls, granted OS actions and MCP tools run unasked',
    );
    expect(MODE_EFFECT.auto.full).toContain('Other commands ask unless');
  });

  it('auto: a command asks unless the person approved it in this chat or remembered it since the last file write (the allowlist never counts)', async () => {
    const command = ACTION.command;
    // listed on the allowlist, never remembered or approved: a card
    expect(await outcomeOf('auto', command)).toBe('card');
    // a remembered grant no file write has outdated: no card
    expect(await outcomeOf('auto', command, { standing: 'fresh' })).toBe('no card');
    // a remembered grant a later file write outdated (ADR-0138): a card again
    expect(await outcomeOf('auto', command, { standing: 'stale' })).toBe('card');
    // a remembered grant, but this chat has applied a file write since: a card again
    expect(
      await outcomeOf('auto', command, { standing: 'fresh', cache: (cache) => cache.noteWrite() }),
    ).toBe('card');
    // approved for the session by the person (the exact argv): no card, write or not
    expect(
      await outcomeOf('auto', command, {
        cache: (cache) => {
          cache.noteWrite();
          cache.rememberAlwaysCommand(['ls', '-la']);
        },
      }),
    ).toBe('no card');
  });
});

describe('the authority order (the amended D-4)', () => {
  it('is plan < ask < accept-edits < auto, a strict order over every mode (not the Shift+Tab cycle)', () => {
    expect([...CHAT_MODES].sort((a, b) => modeAuthorityRank(a) - modeAuthorityRank(b))).toEqual([
      'plan',
      'ask',
      'accept-edits',
      'auto',
    ]);
    expect(new Set(Object.values(MODE_AUTHORITY_RANK)).size).toBe(CHAT_MODES.length);
  });

  it('a change widens exactly when the new mode ranks higher; no change and every narrowing do not', () => {
    const widening = CHAT_MODES.flatMap((from) =>
      CHAT_MODES.filter((to) => widensAuthority(from, to)).map((to) => `${from}→${to}`),
    );
    expect(widening.sort()).toEqual(
      [
        'plan→ask',
        'plan→accept-edits',
        'plan→auto',
        'ask→accept-edits',
        'ask→auto',
        'accept-edits→auto',
      ].sort(),
    );
    for (const mode of CHAT_MODES) expect(widensAuthority(mode, mode)).toBe(false);
  });
});

describe('the auto confirmations state the auto sentence from the one source', () => {
  const roots: string[] = [];
  afterEach(() => {
    for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
  });

  /** The mode settings flow over a real starting-mode runtime, answering `auto` and then declining the confirmation (nothing is written). */
  async function confirmationOf(live: boolean): Promise<string | undefined> {
    const root = mkdtempSync(join(tmpdir(), 'relavium-mode-effects-'));
    roots.push(root);
    const home = join(root, 'home');
    const cwd = join(root, 'workspace');
    mkdirSync(join(home, '.relavium'), { recursive: true });
    mkdirSync(cwd);
    writeFileSync(join(home, '.relavium', 'config.toml'), '[preferences]\ndefault_mode = "ask"\n');
    const answers: (string | symbol)[] = ['auto'];
    const confirm = vi.fn<NativePromptFlow['confirm']>(() => Promise.resolve(false));
    const flow = {
      begin: vi.fn(() => new AbortController().signal),
      end: vi.fn(() => Promise.resolve()),
      cancel: () => undefined,
      note: vi.fn(),
      busy: vi.fn(),
      select: vi.fn<NativePromptFlow['select']>(() =>
        Promise.resolve(answers.shift() ?? NATIVE_PROMPT_CANCEL),
      ),
      confirm,
      pick: () => Promise.resolve(NATIVE_PROMPT_CANCEL),
      text: () => Promise.resolve(NATIVE_PROMPT_CANCEL),
      password: () => Promise.resolve(NATIVE_PROMPT_CANCEL),
    } satisfies NativePromptFlow;
    const onCurrentMode = vi.fn<(mode: ChatMode) => void>();
    await runModeSettings({
      runtime: createStartingModeRuntime(loadResolvedConfig({ cwd, home }), true),
      cwd,
      interactive: true,
      flow,
      ...(live ? { currentMode: (): ChatMode => 'ask', onCurrentMode } : {}),
      notice: vi.fn(),
      assertAdmitting: () => undefined,
      publish: vi.fn(() => ({ durability: 'confirmed' as const })),
    });
    expect(onCurrentMode).not.toHaveBeenCalled(); // declined: nothing changed
    return confirm.mock.calls[0]?.[0];
  }

  it.each([
    ['the session’s auto', true, `${MODE_EFFECT.auto.full} Use auto for this session?`],
    [
      'the startup default auto',
      false,
      `${MODE_EFFECT.auto.full} Save auto as the global startup default?`,
    ],
  ] as const)('%s', async (_name, live, expected) => {
    expect(await confirmationOf(live)).toBe(expected);
  });
});
