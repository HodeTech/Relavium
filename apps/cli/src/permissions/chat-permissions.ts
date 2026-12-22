import { classified, incident } from '../diagnostics/source.js';
import { scrubbedCommandDisplay } from '@relavium/core';
import { scrubSecrets } from '@relavium/llm/scrub-secrets';
import type { ApprovalDecisionRecord } from '@relavium/shared';

import type { SessionCommandApproval } from '../chat/chat-mode.js';
import type { ReviewerFacts } from '../chat/reviewer-surfaces.js';
import type { SessionApprovalDecisions } from '../chat/approval-decision-log.js';
import { cardScopePhrase } from '../render/tui/tool-review-card.js';

/**
 * What the `/permissions` popup knows about the commands a person approved ([ADR-0137](../../../../docs/decisions/0137-permissions-is-a-sheet-and-esc-steps-back-out-of-the-full-view.md)
 * §2, over [ADR-0118](../../../../docs/decisions/0118-a-command-outside-the-allowlist-asks-instead-of-failing.md) §2): the commands approved for
 * this session, the verify kind and the tools approved for the rest of it, and taking one back. Nothing is kept across sessions
 * ([ADR-0174](../../../../docs/decisions/0174-auto-acts-on-its-own-once-the-person-has-accepted-its-risks.md) retired Remember): this module reads no file.
 * It builds the rows and the sentences; it draws nothing and writes nothing to a terminal, so it cannot print anything it did not build here.
 *
 * A session approval is in memory and was shown in full on the card that approved it, so its row shows the command through the same scrub
 * the card's title uses.
 */

/** What the popup needs of the session's approvals: list them and take one back by its exact argv (the key the cache uses). */
export interface SessionCommandApprovals {
  readonly approvalStamp?: (key: string | readonly string[] | undefined) => object | undefined;
  readonly commandApprovals: () => readonly SessionCommandApproval[];
  readonly forgetCommandApproval: (argv: readonly string[]) => SessionCommandApproval | undefined;
  readonly verifyKind?: () => 'live' | 'paused' | 'none';
  readonly verifyPausedAt?: number | undefined;
  readonly forgetVerify?: () => boolean;
  readonly alwaysTools?: () => readonly string[];
  readonly forgetAlways?: (toolId: string) => boolean;
}

/** What the repository's `[chat]` allowlist says, as the config resolves it: the exact entries and the opt-in glob patterns, either of them absent. */
export interface RepoAllowlistSource {
  readonly commands: readonly string[] | undefined;
  readonly globs: readonly string[] | undefined;
}

export interface PermissionsDeps {
  /** This chat's session approvals; `undefined` on a surface with no chat (the bare Home). */
  readonly session: SessionCommandApprovals | undefined;
  /**
   * The repository's `[chat]` allowlist, read now, for a surface that lists it (the Home's `/permissions` popup, ADR-0140 §3); `undefined`
   * on one that does not (a chat's own sheet). It may throw: the snapshot then says the allowlist could not be read.
   */
  readonly allowlist?: (() => RepoAllowlistSource) | undefined;
  readonly decisions?: Pick<SessionApprovalDecisions, 'recent' | 'dropped'>;
  /** This chat's reviewer, read when the popup opens and after a withdrawal; `undefined` result while it is `off` (ADR-0158 section 12). */
  readonly reviewer?: () => ReviewerFacts | undefined;
}

/** A command approved for this session as the sheet lists it: held by its exact argv, shown scrubbed. */
export interface SessionApprovalRow {
  readonly argv: readonly string[];
  /** The command as the card's title showed it, quoted and scrubbed. */
  readonly text: string;
}

export interface KindGrantRow {
  readonly kind: 'verify';
  readonly state: 'live' | 'paused';
  readonly pausedAt: number | undefined;
  readonly text: string;
}

export interface ToolGrantRow {
  readonly toolId: string;
  readonly text: string;
}

/** One selectable row of the popup: a session approval, the verify kind or an always-allowed tool. */
export type PermissionEntry =
  | { readonly kind: 'session'; readonly row: SessionApprovalRow }
  | { readonly kind: 'kind-grant'; readonly row: KindGrantRow }
  | { readonly kind: 'tool'; readonly row: ToolGrantRow };

/**
 * What a withdrawal says: a sentence and how to draw it. `done` is a withdrawal made (a `✓`, in the success colour), `failed` is one that could
 * not be made (a `✗`, in the danger colour), `note` is what the person needs to know and is neither: a row that was already gone. The glyph is
 * the popup's; the sentence carries none, so a screen reader reads the words once.
 */
export type WithdrawTone = 'done' | 'failed' | 'note';

export interface WithdrawAnswer {
  readonly tone: WithdrawTone;
  readonly text: string;
}

const done = (text: string): WithdrawAnswer => ({ tone: 'done', text });
const note = (text: string): WithdrawAnswer => ({ tone: 'note', text });

/** What a host hands the popup: the data read now, and a withdrawal carried out (the lists are read again after it). */
export interface PermissionsPort {
  /** A chat lists the session's approvals; the bare Home has no chat and lists the repository's allowlist only. */
  readonly surface: 'chat' | 'project';
  readonly load: () => PermissionsSnapshot;
  /** Withdraw the row and return the one-line answer; it never throws, and says what happened when it could not. */
  readonly withdraw: (entry: PermissionEntry) => WithdrawAnswer;
}

/**
 * The repository's `[chat]` allowlist as the `/permissions` popup lists it, read-only and bounded: at most {@link MAX_ALLOWLIST_ENTRIES} entries
 * of each list are kept, each masked by the shared scrubber and THEN cut to {@link MAX_ROW_TEXT} characters (a secret that straddled the
 * cut would otherwise be left as a fragment no pattern matches), and `omitted` counts what was not kept. It pre-approves nothing in a
 * chat ([ADR-0118](../../../../docs/decisions/0118-a-command-outside-the-allowlist-asks-instead-of-failing.md) §1, amended 2026-11-21): the
 * file is the repository's, not the person's, so a listed command only says so on its card.
 */
export type RepoAllowlist =
  | {
      readonly ok: true;
      readonly commands: readonly string[];
      readonly globs: readonly string[];
      readonly omitted: number;
    }
  /** The config cannot answer: the section says so, in a fixed sentence, instead of rows. */
  | { readonly ok: false; readonly text: string };

export interface PermissionsSnapshot {
  /** `undefined` where there is no chat: the popup then has no session section. */
  readonly session: readonly SessionApprovalRow[] | undefined;
  /** The repository's allowlist, for the surface that lists it; `undefined` where the surface does not (a chat's sheet). */
  readonly allowlist?: RepoAllowlist | undefined;
  readonly kindGrant?: KindGrantRow;
  readonly toolGrants?: readonly ToolGrantRow[];
  /** The reviewer's state, while it is `shadow` or `on`: absent while it is `off`, so the popup says nothing of it. */
  readonly reviewer?: ReviewerFacts;
  readonly decisions?: {
    readonly unavailable?: true;
    readonly rows: readonly ApprovalDecisionRecord[];
    readonly total: number;
    readonly dropped: number;
  };
}

/** The fixed sentence for a config that cannot be read; it carries no path and no entry. */
export const ALLOWLIST_UNREADABLE = 'The repository’s [chat] allowlist could not be read.';
/** The most entries of each allowlist kept in a snapshot; a config can hold any number and the tab draws a handful. */
export const MAX_ALLOWLIST_ENTRIES = 50;
/** The one sentence a plain, `--json` or one-shot chat prints for `/permissions`: it has no popup and no one to ask. */
export const NOT_AVAILABLE = 'Permissions are not available in this chat.';

/** The most characters of a command a row keeps. A command can be a megabyte long; the sheet draws every row on every key, so the cut is made once, here. */
export const MAX_ROW_TEXT = 400;

function bounded(text: string): string {
  const characters = [...text];
  return characters.length <= MAX_ROW_TEXT
    ? text
    : `${characters.slice(0, MAX_ROW_TEXT - 1).join('')}…`;
}

/**
 * An allowlist entry as the snapshot keeps it: its secret shapes masked while the text is WHOLE, then cut. The file is the repository's and
 * can hold a pasted token anywhere, including across the cut, where a cut text would hold a fragment the scrubber cannot recognise.
 */
function scrubbedBounded(text: string): string {
  return bounded(scrubSecrets(text));
}

/** The popup's data, read now. Synchronous: the cache is in this process. A config that cannot be read is said in a sentence, never thrown. */
export function readPermissions(deps: PermissionsDeps): PermissionsSnapshot {
  // The session list is not wrapped: a cache that threw would be a defect, and the host's guard says so (the popup does not open) instead of
  // drawing an empty list that claims nothing is approved while approvals still run unasked.
  const session = deps.session?.commandApprovals().map(
    (approval): SessionApprovalRow => ({
      argv: approval.argv,
      // The command as the card's title showed it. Nothing is stripped from it here: the popup shows a control, a bidi override or a
      // tab as a visible token, which a strip would have hidden.
      text: bounded(scrubbedCommandDisplay(approval.argv)),
    }),
  );
  const verify = deps.session?.verifyKind?.();
  const tools = deps.session?.alwaysTools?.();
  const reviewer = deps.reviewer?.();
  const decisions = (() => {
    const unavailable = { unavailable: true as const, rows: [], total: 0, dropped: 0 };
    try {
      const recent = deps.decisions?.recent();
      if (recent?.unavailable) {
        incident('approvals_unreadable');
        return unavailable;
      }
      return recent ? { ...recent, dropped: deps.decisions?.dropped ?? 0 } : undefined;
    } catch (cause) {
      classified('approvals_unreadable', cause);
      // Decision history and in-memory authority have independent lifetimes.
      return unavailable;
    }
  })();
  return {
    session,
    ...(reviewer === undefined ? {} : { reviewer }),
    ...(deps.allowlist === undefined ? {} : { allowlist: readAllowlist(deps.allowlist) }),
    ...(verify === undefined || verify === 'none'
      ? {}
      : {
          kindGrant: {
            kind: 'verify',
            text: 'verify · tests, lint, type checks, builds',
            state: verify,
            pausedAt: deps.session?.verifyPausedAt,
          },
        }),
    ...(tools === undefined
      ? {}
      : {
          toolGrants: tools.map((toolId) => ({
            toolId,
            text: `${toolId} · ${cardScopePhrase(toolId)}`,
          })),
        }),
    ...(decisions ? { decisions } : {}),
  };
}

/** The allowlist, read now and bounded. Never throws: a config that cannot be read is said in a sentence, not drawn as an empty list. */
function readAllowlist(read: () => RepoAllowlistSource): RepoAllowlist {
  try {
    const source = read();
    const commands = source.commands ?? [];
    const globs = source.globs ?? [];
    return {
      ok: true,
      commands: commands.slice(0, MAX_ALLOWLIST_ENTRIES).map(scrubbedBounded),
      globs: globs.slice(0, MAX_ALLOWLIST_ENTRIES).map(scrubbedBounded),
      omitted:
        Math.max(0, commands.length - MAX_ALLOWLIST_ENTRIES) +
        Math.max(0, globs.length - MAX_ALLOWLIST_ENTRIES),
    };
  } catch (cause) {
    classified('configuration_invalid', cause);
    return { ok: false, text: ALLOWLIST_UNREADABLE };
  }
}

/** Take a session approval back, by its exact argv: the command asks again unless the verify kind covers it. */
export function withdrawSessionApproval(
  row: SessionApprovalRow,
  deps: PermissionsDeps,
): WithdrawAnswer {
  return deps.session?.forgetCommandApproval(row.argv) === undefined
    ? note('That row was already withdrawn.')
    : done('Session approval withdrawn.');
}

/** The port a host opens the popup with, over the cache it already holds. */
export function createPermissionsPort(
  deps: PermissionsDeps,
  surface: 'chat' | 'project',
): PermissionsPort {
  let dropNoticeShown = false;
  const stamps = new WeakMap<object, object>();
  const remember = (row: object, key?: string | readonly string[]) => {
    const stamp = deps.session?.approvalStamp?.(key);
    if (stamp) stamps.set(row, stamp);
  };
  return {
    surface,
    load: () => {
      const snapshot = readPermissions(deps);
      for (const row of snapshot.session ?? []) remember(row, row.argv);
      if (snapshot.kindGrant) remember(snapshot.kindGrant);
      for (const row of snapshot.toolGrants ?? []) remember(row, row.toolId);
      if (snapshot.decisions === undefined || snapshot.decisions.dropped === 0) return snapshot;
      if (!dropNoticeShown) {
        dropNoticeShown = true;
        return snapshot;
      }
      return { ...snapshot, decisions: { ...snapshot.decisions, dropped: 0 } };
    },
    withdraw: (entry) => {
      const approvedCommand = () => {
        if (entry.kind === 'session') return entry.row.argv;
        if (entry.kind === 'tool') return entry.row.toolId;
        return undefined;
      };
      const current = deps.session?.approvalStamp?.(approvedCommand());
      if (current && stamps.get(entry.row) !== current)
        return { tone: 'failed', text: 'Approval changed. Review it again.' };
      switch (entry.kind) {
        case 'session':
          return withdrawSessionApproval(entry.row, deps);
        case 'kind-grant':
          return deps.session?.forgetVerify?.() === true
            ? done('Verify grant withdrawn. Future calls use any exact approval first.')
            : note('That row was already withdrawn.');
        case 'tool':
          return deps.session?.forgetAlways?.(entry.row.toolId) === true
            ? done('Tool approval withdrawn. This chat’s mode decides the next call.')
            : note('That row was already withdrawn.');
      }
    },
  };
}
