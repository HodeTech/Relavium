/**
 * The one source of what each chat mode does ([ADR-0148](../../../../docs/decisions/0148-a-user-started-report-setting-or-flow-is-a-centred-popup.md)
 * §6): its words follow the policy (ADR-0118/0130/0138), the notification after a change fits the room a notification has, the two modes
 * that approve without a card are the ones announced, and both `auto` confirmations state the `auto` sentence from here rather than a
 * second, drifting copy.
 */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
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
import {
  ApprovalCache,
  buildTurnPolicy,
  MODE_DESCRIPTION,
  type ApprovalPrompt,
} from './chat-mode.js';
import {
  announcesEffect,
  AUTO_RISK_ROWS,
  MODE_AUTHORITY_RANK,
  MODE_EFFECT,
  MODE_NOT_RECORDED_NOTICE,
  modeAuthorityRank,
  modeChangedNotice,
  widensAuthority,
} from './mode-effects.js';
import { runModeSettings } from './mode-settings.js';
import { createStartingModeRuntime } from './starting-mode.js';
import { TEST_COMMAND_PROJECT } from './command-project.test-support.js';

describe('the effects', () => {
  it('keeps the Auto effect and risk rows in the chat reference in sync with /mode', () => {
    const reference = readFileSync(
      new URL('../../../../docs/reference/cli/chat-session.md', import.meta.url),
      'utf8',
    );
    const section = reference.split('**Current Auto text.**')[1]?.split('\n##')[0] ?? '';
    const rows = section.split(/\r?\n/u);
    expect(
      rows
        .filter((row) => row.startsWith('| The effect under the list,'))
        .map((row) => row.split('|')[2]?.trim()),
    ).toEqual(['`' + MODE_EFFECT.auto.full + '`']);
    expect(
      rows
        .filter((row) => row.includes('| `Risk:') && row.endsWith('| always |'))
        .map((row) => row.split('|')[2]?.trim()),
    ).toEqual(AUTO_RISK_ROWS.map((text) => '`' + text + '`'));
  });

  it('say what the policy does: plan asks before built-in Web reads and refuses commands and writes; accept-edits edits files but still asks for commands, network and OS actions and refuses protected paths; auto acts on its own and asks only at a hard stop', () => {
    expect(MODE_EFFECT.ask.full).toBe(
      'Writes, commands, network calls and OS actions ask first. Session approvals and a live verify grant still apply.',
    );
    expect(MODE_EFFECT.plan.full).toBe(
      'Read-only. No writes or commands. Built-in Web research asks before each request.',
    );
    expect(MODE_EFFECT['accept-edits'].full).toBe(
      'Edits apply without asking. Moves, deletes and new folders ask unless undo covers them. Commands, network and OS ask unless approved here or by live verify. Protected paths refused.',
    );
    expect(MODE_EFFECT.auto.full).toBe(
      'Edits, commands, routine Web and approved MCP run unasked. Authored HTTP is off. It asks only before admin rights, sensitive Web calls, secret or instruction files, publishing, force-pushes, changes outside the project or discarding uncommitted work.',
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
    expect(modeChangedNotice('auto')).toBe('auto mode · acts on its own; asks only at hard stops');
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
  // listed on the repository's allowlist (`commandAdmitted`), which never pre-approves anything in a chat (in `auto` nothing is asked either)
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
  setup: { readonly cache?: (cache: ApprovalCache) => void } = {},
): Promise<Outcome> {
  const cache = new ApprovalCache();
  setup.cache?.(cache);
  const prompt = vi.fn<ApprovalPrompt>(() =>
    Promise.resolve({ outcome: 'approve', scope: 'once' }),
  );
  const policy = buildTurnPolicy(mode, {
    governed: new Set(['write_file', 'http_request', 'read_clipboard', 'run_command']),
    prompt,
    cache,
    autoAccepted: () => true,
    commandPaths: undefined,
    reviewer: undefined,
    commandProject: TEST_COMMAND_PROJECT,
    instructionFloor: undefined,
    decisionLog: undefined,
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
        'network call': 'refused',
        'OS action': 'no card',
        command: 'no card',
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
    for (const word of ['No writes or commands', 'Web research asks'])
      expect(MODE_EFFECT.plan.full, word).toContain(word);
    // accept-edits: the file edit is the one class without a card, and the other three still ask.
    expect(MODE_EFFECT['accept-edits'].full).toContain('Edits apply without asking');
    expect(MODE_EFFECT['accept-edits'].full).toContain('Commands, network and OS ask');
    // auto: a file edit, a command, and an OS action are unasked. Authored HTTP is unavailable.
    expect(MODE_EFFECT.auto.full).toContain('Authored HTTP is off');
    expect(MODE_EFFECT.auto.full).toContain('It asks only before');
  });

  it('auto: a command runs unasked whatever the allowlist or the session holds, and a hard stop is the one card', async () => {
    const command = ACTION.command;
    // listed on the allowlist, never approved: no card (nothing is asked in auto)
    expect(await outcomeOf('auto', command)).toBe('no card');
    // the session's approvals are not consulted: another argv approved changes nothing
    expect(
      await outcomeOf('auto', command, {
        cache: (cache) => cache.rememberAlwaysCommand(['ls', '-l']),
      }),
    ).toBe('no card');
    // a hard stop (administrator rights) asks, and approving it runs once
    expect(
      await outcomeOf('auto', {
        ...command,
        preview: { command: 'sudo ls' },
        unredactedPreview: { command: 'sudo ls' },
        argv: ['sudo', 'ls'],
      }),
    ).toBe('card');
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
  async function confirmationOf(): Promise<string | undefined> {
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
    await runModeSettings({
      runtime: createStartingModeRuntime(loadResolvedConfig({ cwd, home }), true),
      cwd,
      interactive: true,
      flow,
      notice: vi.fn(),
      assertAdmitting: () => undefined,
      publish: vi.fn(() => ({ durability: 'confirmed' as const })),
    });
    return confirm.mock.calls[0]?.[0];
  }

  it('the startup default auto states the effect first (the session’s auto is no longer asked here: it needs the acceptance, in /mode)', async () => {
    expect(await confirmationOf()).toBe(
      `${MODE_EFFECT.auto.full} Save auto as the global startup default?`,
    );
  });
});
