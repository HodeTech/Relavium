/**
 * What each chat mode DOES, in one place ([ADR-0148](../../../../docs/decisions/0148-a-user-started-report-setting-or-flow-is-a-centred-popup.md) §6 and
 * §3): the sentence the `/mode` popup states under the highlighted mode and the startup-default confirmation names, and the few words the
 * notification after a change into the mode carries, so a key (`Shift+Tab`), a typed argument (`/mode auto`) and the popup all say the
 * same thing and none of them skips the risk text.
 *
 * The wording follows what the policy actually does ([ADR-0130](../../../../docs/decisions/0130-chat-modes-ask-prompts-plan-reads-accept-edits-accepts.md),
 * [ADR-0118](../../../../docs/decisions/0118-a-command-outside-the-allowlist-asks-instead-of-failing.md),
 * [ADR-0138](../../../../docs/decisions/0138-a-file-write-is-remembered-for-the-project-and-outdates-older-grants.md)): in `plan` the agent cannot
 * write, run a command or use the network (nothing here makes it draft a plan); in `accept-edits` a file edit is applied without a card while a
 * command, the network and an ambient OS action (the clipboard, a notification) still ask, and a protected path is refused; in `auto` a file edit,
 * a network call and any other granted action are approved without a card, but a command still asks unless the operator approved it in this chat or
 * remembered it since the last file write (never because the repository's allowlist names it), and the scope and protected-path rules hold in
 * every mode. The one canonical table of this is [chat-session.md](../../../../docs/reference/cli/chat-session.md#chat-modes--per-tool-approval-25e-adr-0057);
 * the bare `/mode` list and the startup-default choice read the sentences below (`MODE_DESCRIPTION` is not a second copy), and the model's own
 * prompt (`default-agent.ts`) says the same of the modes it can meet. `mode-effects.test.ts` pins each claim to what the policy does.
 *
 * A data module (ADR-0145 §10): no `ink`, no `react`, no Node built-in; the CLI's data-module fence covers it.
 */
import type { ChatMode } from '@relavium/shared';

import { unavailableDetail, type ConfinementState } from '../engine/tool-host/confinement/state.js';

/** One mode's effect, said twice. */
export interface ModeEffect {
  /** The whole effect as one sentence: what the popup states under the highlighted mode and what a confirmation of the mode names. */
  readonly full: string;
  /** The effect in a few words, after the mode's name in the notification that follows a change into it (`auto mode · …`). */
  readonly short: string;
}

const UNDO_APPROVAL_EFFECT = 'Moves, deletes and new folders ask unless undo covers them.';

export function modeEffectForUndo(
  mode: ChatMode,
  available: boolean,
  confinement?: ConfinementState,
): string {
  const effect = autoModeEffect(mode, confinement).full;
  if (available) return effect;
  return effect.replace(UNDO_APPROVAL_EFFECT, 'Undo unavailable. Moves, deletes and folders ask.');
}

/** The effect of every mode (the one source; ADR-0148 §6). */
export const MODE_EFFECT: Readonly<Record<ChatMode, ModeEffect>> = {
  ask: {
    full: 'Writes, commands, network calls and OS actions ask first. Session approvals and a live verify grant still apply.',
    short: 'every action asks first',
  },
  plan: {
    full: 'Read-only: nothing is changed; the agent cannot write, run commands or use the network.',
    short: 'read-only, nothing is changed',
  },
  'accept-edits': {
    full: `Edits apply without asking. ${UNDO_APPROVAL_EFFECT} Commands, network and OS ask unless approved here or by live verify. Protected paths refused.`,
    short: 'files are edited without asking',
  },
  auto: {
    full: 'Edits, network, granted OS and MCP run unasked. Moves, deletes and new folders ask unless undo covers them. Verify asks per kind until a file edit. Other commands ask unless approved here or remembered since the last write. Protected paths are refused.',
    short: 'commands ask; granted actions run unasked',
  },
};

/**
 * How much each mode lets happen without a card, lowest first: `plan` changes nothing, `ask` asks before every governed action,
 * `accept-edits` applies file edits unasked, `auto` approves every granted action unasked. Not the `Shift+Tab` cycle order (which starts
 * at `ask`); this is the order a mode change WIDENS or NARROWS authority in.
 */
export const MODE_AUTHORITY_RANK: Readonly<Record<ChatMode, number>> = {
  plan: 0,
  ask: 1,
  'accept-edits': 2,
  auto: 3,
};

export function autoModeEffect(mode: ChatMode, confinement?: ConfinementState): ModeEffect {
  if (mode !== 'auto' || confinement === undefined || confinement.kind === 'off')
    return MODE_EFFECT[mode];
  if (confinement.kind === 'unavailable')
    return {
      ...MODE_EFFECT.auto,
      full: `${MODE_EFFECT.auto.full} Commands are not confined here: ${unavailableDetail(confinement)}.`,
    };
  return {
    full: `Edits and granted tools can run unasked. ${UNDO_APPROVAL_EFFECT} Unapproved commands can run confined with no network and workspace-only writes. Current approvals keep their effect. Protected file operations are refused.`,
    short: 'commands confined; actions run unasked',
  };
}

export function autoModeRisks(confinement?: ConfinementState): readonly string[] {
  return [
    'Risk: granted tools can run without asking on queued turns too',
    confinement === undefined || confinement.kind === 'active'
      ? 'Risk: approved commands may run changed code outside confinement'
      : 'Risk: approved commands can run with your permissions',
  ];
}

/** The authority rank of `mode` (see {@link MODE_AUTHORITY_RANK}): higher lets more happen without a card. */
export function modeAuthorityRank(mode: ChatMode): number {
  return MODE_AUTHORITY_RANK[mode];
}

/**
 * Whether a change from `from` to `to` WIDENS authority (the new mode ranks higher). The lead's amended D-4 (ADR-0148 §6): a widening is
 * applied only once its record row landed, and refused otherwise; a narrowing always applies, its record best effort, because refusing it
 * would keep the session in the wider mode.
 */
export function widensAuthority(from: ChatMode, to: ChatMode): boolean {
  return modeAuthorityRank(to) > modeAuthorityRank(from);
}

/**
 * The modes whose every change INTO them is announced with its effect, whatever started it (ADR-0148 §6): the two that approve something
 * without a card. A change into `ask` or `plan` narrows, and the status line, which shows the mode, is its confirmation.
 */
const ANNOUNCED_MODES: ReadonlySet<ChatMode> = new Set<ChatMode>(['accept-edits', 'auto']);

/** Whether a change into `mode` is announced with its effect (`accept-edits` and `auto`). */
export function announcesEffect(mode: ChatMode): boolean {
  return ANNOUNCED_MODES.has(mode);
}

/** The notification after a change into `mode` (or a typed `/mode <name>` that found it already in force): its name and its short effect. */
export function modeChangedNotice(mode: ChatMode, confinement?: ConfinementState): string {
  return `${mode} mode · ${autoModeEffect(mode, confinement).short}`;
}

/**
 * The one line a WIDENING mode change that could not be recorded says instead of changing (ADR-0148 §6: a widening is applied only once
 * its content-free record is in the session; a lost record of authority is refused rather than dropped). A narrowing never says it: it
 * applies whether or not its row landed ({@link widensAuthority}). Within the 54 columns a notification has beside a popup's way back
 * (`POPUP_NOTICE_MAX_COLUMNS`).
 */
export const MODE_NOT_RECORDED_NOTICE = 'Mode not changed: the change could not be recorded.';
