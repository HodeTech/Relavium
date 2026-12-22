/**
 * What each chat mode DOES, in one place ([ADR-0148](../../../../docs/decisions/0148-a-user-started-report-setting-or-flow-is-a-centred-popup.md) §6 and
 * §3): the sentence the `/mode` popup states under the highlighted mode and the startup-default confirmation names, and the few words the
 * notification after a change into the mode carries, so a key (`Shift+Tab`), a typed argument (`/mode auto`) and the popup all say the
 * same thing and none of them skips the risk text.
 *
 * The wording follows what the policy actually does ([ADR-0130](../../../../docs/decisions/0130-chat-modes-ask-prompts-plan-reads-accept-edits-accepts.md),
 * [ADR-0118](../../../../docs/decisions/0118-a-command-outside-the-allowlist-asks-instead-of-failing.md)): in `plan` the agent cannot
 * write or run a command (nothing here makes it draft a plan); in `accept-edits` a file edit is applied without a card while a
 * command, the network and an ambient OS action (the clipboard, a notification) still ask, and a protected path is refused; in `auto` (once the
 * person has accepted its risks, [ADR-0174](../../../../docs/decisions/0174-auto-acts-on-its-own-once-the-person-has-accepted-its-risks.md)) the agent
 * acts on its own: a file edit, a command, a granted MCP call and other enabled actions run without a card, and it asks only at a hard stop
 * (administrator rights, a secret file, an instruction file, remote publishing, a change outside the project, discarding uncommitted work); the
 * scope and protected-path rules hold in every mode. The one canonical table of this is [chat-session.md](../../../../docs/reference/cli/chat-session.md#chat-modes--per-tool-approval-25e-adr-0057);
 * the bare `/mode` list and the startup-default choice read the sentences below (`MODE_DESCRIPTION` is not a second copy), and the model's own
 * prompt (`default-agent.ts`) says the same of the modes it can meet. `mode-effects.test.ts` pins each claim to what the policy does.
 *
 * A data module (ADR-0145 §10): no `ink`, no `react`, no Node built-in; the CLI's data-module fence covers it.
 */
import type { ChatMode } from '@relavium/shared';

/** One mode's effect, said twice. */
export interface ModeEffect {
  /** The whole effect as one sentence: what the popup states under the highlighted mode and what a confirmation of the mode names. */
  readonly full: string;
  /** The effect in a few words, after the mode's name in the notification that follows a change into it (`auto mode · …`). */
  readonly short: string;
}

const UNDO_APPROVAL_EFFECT = 'Moves, deletes and new folders ask unless undo covers them.';

/**
 * `mode`'s whole effect as the popup states it: where undo is unavailable the clause about what undo covers says so. `auto` has no such clause
 * (it acts on its own whether or not undo covers a change; a change undo does not cover says `not undoable` on its transcript row), so its
 * sentence is the same either way.
 */
type Isolation = import('../engine/tool-host/confinement/isolation.js').CommandIsolation;
export function effectiveMode(mode: ChatMode, isolation?: Isolation): ModeEffect {
  if (!isolation || isolation === 'standard' || mode === 'plan') return MODE_EFFECT[mode];
  const local = isolation === 'protected';
  const command = local ? 'Direct commands need local approval.' : 'Unsupported commands stop.';
  if (mode === 'auto')
    return {
      short: local ? 'local commands require approval' : 'only isolated commands can run',
      full:
        'Auto can edit files, run eligible isolated commands and use routine Web without asking. ' +
        command +
        ' Authored HTTP is off. Sensitive actions still require review.',
    };
  const edit =
    mode === 'ask' ? 'Writes ask first.' : 'Edits apply without asking. ' + UNDO_APPROVAL_EFFECT;
  return {
    ...MODE_EFFECT[mode],
    full:
      edit +
      ' Commands, network and OS actions need approval. ' +
      command +
      ' Verify grants do not apply.',
  };
}
export function modeEffectForUndo(
  mode: ChatMode,
  available: boolean,
  isolation?: Isolation,
): string {
  const effect = effectiveMode(mode, isolation).full;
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
    full: 'Read-only. No writes or commands. Built-in Web research asks before each request.',
    short: 'read-only, nothing is changed',
  },
  'accept-edits': {
    full: `Edits apply without asking. ${UNDO_APPROVAL_EFFECT} Commands, network and OS ask unless approved here or by live verify. Protected paths refused.`,
    short: 'files are edited without asking',
  },
  auto: {
    full: 'Edits, commands, routine Web and approved MCP run unasked. Authored HTTP is off. It asks only before admin rights, sensitive Web calls, secret or instruction files, publishing, force-pushes, changes outside the project or discarding uncommitted work.',
    short: 'acts on its own; asks only at hard stops',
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

/**
 * The `Risk:` rows the `/mode` list states under the highlighted `auto` until the person has accepted its risks, and the startup-default
 * confirmation states beside the effect. The words are the product's own and closed; each starts `Risk:` so it reads the same without colour. The
 * long form the person reads before first using `auto` is `AUTO_RISKS_TEXT` (`auto-risks-text.ts`).
 */
export const AUTO_RISK_ROWS: readonly string[] = Object.freeze([
  'Risk: commands run unasked, with your permissions',
  'Risk: text the agent reads can steer what it runs',
  'Risk: Web, MCP and OS actions can run unasked even on queued turns',
  'Risk: undo does not cover what commands change',
]);

/** What the `/mode` list says under `auto` in place of {@link AUTO_RISK_ROWS} once the person has accepted the risks. */
export const AUTO_RISKS_ACCEPTED_ROW = 'Risks accepted · /settings';

/** The rows under the highlighted `auto`: the four risks until they are accepted, then one line saying where they can be withdrawn. */
export function autoModeRisks(accepted: boolean): readonly string[] {
  return accepted ? [AUTO_RISKS_ACCEPTED_ROW] : AUTO_RISK_ROWS;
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
export function modeChangedNotice(mode: ChatMode, isolation?: Isolation): string {
  return `${mode} mode · ${effectiveMode(mode, isolation).short}`;
}

/**
 * The one line a WIDENING mode change that could not be recorded says instead of changing (ADR-0148 §6: a widening is applied only once
 * its content-free record is in the session; a lost record of authority is refused rather than dropped). A narrowing never says it: it
 * applies whether or not its row landed ({@link widensAuthority}). Within the 54 columns a notification has beside a popup's way back
 * (`POPUP_NOTICE_MAX_COLUMNS`).
 */
export const MODE_NOT_RECORDED_NOTICE = 'Mode not changed: the change could not be recorded.';
