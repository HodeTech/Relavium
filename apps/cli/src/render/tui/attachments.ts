import { scrubbedCommandDisplay } from '@relavium/core';

import type { SubmittedNoteSource } from '../../notes/quote-sources.js';

import type { ChatKey } from './chat-input.js';
import { MAX_PENDING_ATTACHMENTS } from './attachment-limits.js';
import { boundInjection, injectionNonce, INJECT_MAX_CHARS } from './injection.js';
import {
  estimateTokens,
  formatMentionInjection,
  mentionNonce,
  type MentionReader,
  MENTION_TOKEN_WARN,
} from './mention.js';
import { commandLine, formatCommandInjection, type ShellCommand } from './shell.js';
import type { QueuedAttachment } from './type-ahead-queue.js';

/**
 * The `@`/`!` pending-attachment model (2.5.D, [ADR-0061](../../../../../docs/decisions/0061-cli-input-layer-file-injection-and-shell-escape.md)).
 * Instead of splicing a mentioned file's bytes / a command's output DIRECTLY into the compose editor (which floods
 * the buffer + transcript), each is queued as a compact **pending attachment** shown in a chip bar, and expanded
 * into the shared UNTRUSTED, nonce-fenced frame ({@link injection.ts}) only at SUBMIT — so the model still receives
 * the same unforgeable, bounded context, but the user sees a clean prompt + a `@path` reference / a read-only `!`
 * result. A FILE attachment is referenced inline by its `@path` marker (deleting the marker drops it, at that edit:
 * {@link attachmentsOfDraft}); a COMMAND attachment is carried context (its output was shown read-only when it ran).
 * Both are TTY-only.
 */
export type PendingAttachment =
  | {
      readonly kind: 'file';
      readonly path: string;
      readonly content: string;
      readonly sizeBytes: number;
      /** Offsets of the occurrences inserted by the picker in the current draft. */
      readonly markerStarts?: readonly number[];
      readonly canonicalTouch?: string;
      readonly needsRefresh?: true;
    }
  | {
      readonly kind: 'command';
      readonly cmd: ShellCommand;
      readonly exitCode: number;
      readonly stdout: string;
      readonly stderr: string;
    };

/** The `@path` marker inserted into the editor for a file mention — a whitespace-bounded token the submit scan finds. */
export function mentionMarker(path: string): string {
  return `@${path}`;
}

/** Whether `@path` appears as a whitespace-bounded token in `line` — so a DELETED marker drops its attachment, and a
 *  mid-word `@` (an email `x@path`) never matches. */
export function mentionPresent(line: string, path: string): boolean {
  const marker = mentionMarker(path);
  for (let i = line.indexOf(marker); i >= 0; i = line.indexOf(marker, i + 1)) {
    if (markerAt(line, marker, i)) return true;
  }
  return false;
}

/**
 * The pending attachments `draft` still references: a FILE attachment stays only while its `@path` marker is in the draft as a
 * whitespace-bounded token ({@link mentionPresent}); a COMMAND attachment has no marker by design (it is carried context, drawn in the
 * chat's chip bar, cleared by `Esc`) and stays. The ONE rule both surfaces (the Home's prompts and the chat it hosts, and the stand-alone
 * `ChatApp`) apply after EVERY change to the draft or to the list (MVP-11 unit 7, round 2 sitting #3): an attachment whose marker left the
 * draft (deleted, cleared, replaced by a command line or a recalled entry) is gone for good, so a marker typed, pasted or recalled later is
 * plain text and never brings back the content read at an earlier pick. The Home draws no chip bar, so without this a file the person could
 * no longer see rode the next message that happened to name it. `list` itself when nothing is dropped (callers compare by reference).
 */
export function attachmentsOfDraft(
  draft: string,
  list: readonly PendingAttachment[],
): readonly PendingAttachment[] {
  const kept = list.flatMap((item): PendingAttachment[] => {
    if (item.kind === 'command') return [item];
    if (item.markerStarts === undefined) return mentionPresent(draft, item.path) ? [item] : [];
    const marker = mentionMarker(item.path);
    const markerStarts = item.markerStarts.filter((start) => markerAt(draft, marker, start));
    if (markerStarts.length === 0) return [];
    return [markerStarts.length === item.markerStarts.length ? item : { ...item, markerStarts }];
  });
  return kept.length === list.length && kept.every((item, index) => item === list[index])
    ? list
    : kept;
}

function markerAt(draft: string, marker: string, start: number): boolean {
  return (
    draft.startsWith(marker, start) &&
    /\s/u.test(draft[start - 1] ?? ' ') &&
    /\s/u.test(draft[start + marker.length] ?? ' ')
  );
}

type DraftPosition = { readonly text: string; readonly cursor: number };

/** Carry selected occurrences through verified editor splices. A replacement cannot inherit a selection. */
export function attachmentsAfterEdit(
  before: DraftPosition,
  after: DraftPosition,
  current: readonly PendingAttachment[],
): readonly PendingAttachment[] {
  if (current.length === 0 || before.text === after.text) return current;
  const shift = after.text.length - before.text.length;
  const from = shift > 0 ? before.cursor : after.cursor;
  const oldEnd = from + Math.max(0, -shift);
  const newEnd = from + Math.max(0, shift);
  const splice =
    shift !== 0 &&
    (shift > 0 ? after.cursor === newEnd : before.cursor >= from && before.cursor <= oldEnd) &&
    before.text.slice(0, from) === after.text.slice(0, from) &&
    before.text.slice(oldEnd) === after.text.slice(newEnd);
  const rebased = current.flatMap((item): PendingAttachment[] => {
    if (item.kind !== 'file' || item.markerStarts === undefined) return [item];
    if (!splice) return [];
    const length = mentionMarker(item.path).length;
    const markerStarts = item.markerStarts.flatMap((start) =>
      from < start + length && oldEnd > start ? [] : [oldEnd <= start ? start + shift : start],
    );
    if (markerStarts.length === 0) return [];
    return [
      markerStarts.length === item.markerStarts.length &&
      markerStarts.every((start, index) => start === item.markerStarts?.[index])
        ? item
        : { ...item, markerStarts },
    ];
  });
  const kept = attachmentsOfDraft(after.text, rebased);
  return kept.length === current.length && kept.every((item, index) => item === current[index])
    ? current
    : kept;
}

/**
 * How long an `Enter` that would send is held off after an `Enter` chose a file in the `@` picker: the approval card's lockout (2 s), for the
 * same reason. A key held through the choice auto-repeats only after the terminal's initial delay (250 to 1800 ms), so a quiet-gap rule
 * cannot tell its first repeat from a deliberate press; a window from the choice, restarted by each `Enter` inside it, can.
 */
export const PICK_ENTER_LOCKOUT_MS = 2000;

/**
 * The guard against a held `Enter` that chose a file in the `@` picker and then sent the message (MVP-11 unit 7, round 2 sitting #3: on the
 * Home a held `Enter` on the picker started a chat with the file, and in a chat it sent the message, with no deliberate send). After
 * {@link PickEnterLock.chosen}, an `Enter` that would send inside {@link PICK_ENTER_LOCKOUT_MS} is a repeat of the one that chose: it is
 * ignored and restarts the window, so a key held at any rate never sends. Any other key or a paste ({@link PickEnterLock.typed}) is the person
 * typing: the next `Enter` is theirs. Pure but for the clock the caller passes, so the Home's controller and `ChatApp` share it.
 */
export interface PickEnterLock {
  /** Track the owner before reducing a key. Even a disabled row or a key
   * that leaves the picker open can precede an unmarked repeat on return. */
  readonly observe: (
    key: Pick<ChatKey, 'return' | 'eventType'>,
    owner: 'overlay' | 'input',
    now: () => number,
  ) => void;
  /** An `Enter` chose a file in the picker at `at`. */
  readonly chosen: (at: number) => void;
  /** A key other than `Enter`, or a paste: the window ends. */
  readonly typed: () => void;
  /** Whether an `Enter` that would send at `at` is held off; `true` restarts the window. */
  readonly holds: (at: number) => boolean;
}

export function createPickEnterLock(): PickEnterLock {
  let since: number | undefined;
  return {
    observe: (key, owner, now) => {
      if (owner === 'overlay') {
        if (key.return) since = now();
      } else if (!key.return || key.eventType === 'press') since = undefined;
    },
    chosen: (at) => {
      since = at;
    },
    typed: () => {
      since = undefined;
    },
    holds: (at) => {
      if (since === undefined || at - since >= PICK_ENTER_LOCKOUT_MS) {
        since = undefined;
        return false;
      }
      since = at;
      return true;
    },
  };
}

/** A compact chip label for the attachment bar (`@src/foo.ts` / `!npm test (exit 0)`). */
export function attachmentChip(a: PendingAttachment): string {
  return a.kind === 'file' ? mentionMarker(a.path) : `!${commandLine(a.cmd)} (exit ${a.exitCode})`;
}

/** The chip as the transcript stores it: a file's marker, or a command's scrubbed line (`attachmentChip` is the live, local bar). */
function storedChip(a: PendingAttachment): string {
  return a.kind === 'file'
    ? mentionMarker(a.path)
    : `!${scrubbedCommandDisplay([a.cmd.command, ...a.cmd.args])} (exit ${a.exitCode})`;
}

/** Expand ONE attachment into its framed, UNTRUSTED, nonce-fenced block (a fresh nonce per expansion). */
function expandOne(a: PendingAttachment): string {
  return a.kind === 'file'
    ? formatMentionInjection(a.path, a.content, mentionNonce())
    : formatCommandInjection(a.cmd, a.exitCode, a.stdout, a.stderr, injectionNonce());
}

/** The outbound build for a submit — what the model receives + what the transcript shows + which attachments were used. */
export interface Outbound {
  /** The message SENT to the model: the prose + each consumed attachment's framed block. */
  readonly message: string;
  /** The COMPACT string shown in the transcript: the prose (file `@markers` are already visible in it) plus a
   *  `[📎 …]` note for carried COMMAND outputs, which have no marker in the line. */
  readonly display: string;
  /** The attachments actually included — the caller clears exactly these (a file whose marker left the draft was already dropped at that edit). */
  readonly consumed: readonly PendingAttachment[];
}

/** Evaluate the editor text before expanding files or command chips.
 * Count display markers only when the same attachment will be consumed. */
export function hasInstruction(line: string, consumed: readonly PendingAttachment[]): boolean {
  return instructionText(line, consumed).length > 0;
}

export function instructionText(line: string, consumed: readonly PendingAttachment[]): string {
  // Keep offsets in the original draft. Typed lookalikes, including
  // email addresses, must not join two words into a routing phrase.
  const ranges: { start: number; end: number }[] = [];
  for (const item of consumed) {
    if (item.kind !== 'file') continue;
    const marker = mentionMarker(item.path);
    const pick = (start: number) => {
      if (markerAt(line, marker, start)) ranges.push({ start, end: start + marker.length });
    };
    if (item.markerStarts) item.markerStarts.forEach(pick);
    else {
      // Legacy drafts have no selection offsets.
      for (let i = line.indexOf(marker); i >= 0; i = line.indexOf(marker, i + 1)) pick(i);
    }
  }
  if (ranges.length === 0) return line.trim();
  const prose: string[] = [];
  let at = 0;
  for (const { start, end } of ranges.sort((a, b) => a.start - b.start || b.end - a.end)) {
    if (start >= at) prose.push(line.slice(at, start));
    at = Math.max(at, end);
  }
  prose.push(line.slice(at));
  return prose.join(' ').trim();
}

export function withSubmittedFileTouches(
  source: SubmittedNoteSource | undefined,
  consumed: readonly PendingAttachment[],
  original?: string,
): SubmittedNoteSource | undefined {
  const fileTouches = [
    ...new Set(
      consumed.flatMap((item) =>
        item.kind === 'file' && item.canonicalTouch !== undefined ? [item.canonicalTouch] : [],
      ),
    ),
  ];
  if (original !== undefined && consumed.length > 0) {
    const intentText = instructionText(original, consumed);
    return {
      ...(source ?? { text: '', reviewerEligible: false, noteEligible: false }),
      intentText,
      ...(!intentText ? { attachmentOnly: true } : {}),
      ...(fileTouches.length ? { fileTouches } : {}),
    };
  }
  return fileTouches.length === 0 ? source : { ...source, text: source?.text ?? '', fileTouches };
}

/**
 * Build the outbound message + compact display for a submitted `line`. A FILE attachment is included only if its
 * `@path` marker is still present in `line`; a COMMAND attachment is always included (carried context). The framed
 * blocks are appended AFTER the prose (each begins with its own `\n\n` separator).
 */
export function buildOutbound(
  line: string,
  attachments: readonly PendingAttachment[],
  draft = line,
): Outbound {
  const consumed = attachmentsOfDraft(draft, attachments);
  const message = line + consumed.map(expandOne).join('');
  const commands = consumed.filter((a) => a.kind === 'command');
  // The display is what the transcript keeps and what the session stores as `user_display_text`: a command's note is its SCRUBBED line,
  // like the frame's `cmd`, so a credential typed after `!` is not written to history.db by the note (the live attachment bar is local).
  const display =
    commands.length > 0 ? `${line} [📎 ${commands.map(storedChip).join(', ')}]` : line;
  return { message, display, consumed };
}

/** Restore chips without retaining or reading any file contents until an actual send. */
export function restoreQueuedAttachments(
  attachments: readonly QueuedAttachment[],
): readonly PendingAttachment[] {
  return attachments.map((item) =>
    item.kind === 'command' ? item : { ...item, content: '', sizeBytes: 0, needsRefresh: true },
  );
}

/** Reread selected files through the current host's admitted reader. */
export async function refreshAttachments(
  attachments: readonly PendingAttachment[],
  reader: MentionReader | undefined,
  current: () => boolean,
): Promise<readonly PendingAttachment[] | undefined> {
  const prepared: PendingAttachment[] = [];
  for (const item of attachments) {
    if (!current()) return undefined;
    if (item.kind === 'command' || item.needsRefresh !== true) {
      prepared.push(item);
      continue;
    }
    if (reader === undefined || item.canonicalTouch === undefined) return undefined;
    try {
      const result = await reader.read(item.path);
      if (result.canonicalTouch !== item.canonicalTouch) return undefined;
      prepared.push({
        ...result,
        kind: 'file',
        path: item.path,
        ...(item.markerStarts === undefined ? {} : { markerStarts: item.markerStarts }),
      });
    } catch {
      return undefined;
    }
  }
  return current() ? prepared : undefined;
}

/** The soft size warning for an accepted FILE attachment, computed from the ACTUALLY-INJECTED (bounded) length — NOT
 *  the raw file size — so the count is honest, and it says so when the file was truncated to fit. `undefined` ⇒ no
 *  warning needed. */
export function fileAttachmentWarning(
  path: string,
  content: string,
  sizeBytes: number,
): string | undefined {
  const truncated = content.length > INJECT_MAX_CHARS;
  const injectedTokens = estimateTokens(Math.min(sizeBytes, INJECT_MAX_CHARS));
  if (truncated) {
    return `@${path}: truncated to fit — only ~${injectedTokens} tokens (head+tail) reach the model`;
  }
  if (injectedTokens > MENTION_TOKEN_WARN) {
    return `@${path} is large (~${injectedTokens} tokens) — it may crowd the context`;
  }
  return undefined;
}

/** A compact read-only preview of a `!`-command's output for the transcript (the FULL output rides the next message
 *  as an attachment). Bounds to `maxLines` with a "… (N more lines) …" marker; the store strips control chars on
 *  display, so this stays a safe preview. */
export function commandResultPreview(
  cmd: ShellCommand,
  exitCode: number,
  stdout: string,
  stderr: string,
  maxLines = 20,
): string {
  const header = `! ${commandLine(cmd)} (exit ${exitCode})`;
  // Merge the streams: stderr (if any) rides under a `[stderr]` marker; an empty stream is dropped, so a stderr-only
  // result has no leading blank line and a stdout-only result has no trailing marker.
  const stderrBlock = stderr.length > 0 ? `[stderr] ${stderr}` : '';
  const merged = [stdout, stderrBlock].filter((part) => part.length > 0).join('\n');
  // Byte-bound first (a single huge line — a base64 blob, minified output — would otherwise sail past the LINE cap
  // straight into the `<Static>` notice), then trim + line-bound: the same double-bound discipline as `injection.ts`.
  const combined = boundInjection(merged.trimEnd()).trimEnd();
  if (combined.length === 0) return `${header}\n(no output)`;
  const lines = combined.split('\n');
  const shown =
    lines.length > maxLines
      ? [
          ...lines.slice(0, maxLines),
          `… (${lines.length - maxLines} more lines — full output attached to your next message) …`,
        ]
      : lines;
  return [header, ...shown].join('\n');
}

export { MAX_PENDING_ATTACHMENTS } from './attachment-limits.js';

/**
 * Append `a` to `list`, deduping a FILE by path (a repeat `@path` is a no-op) and evicting the OLDEST to keep the
 * list within {@link MAX_PENDING_ATTACHMENTS}. Pure so both surfaces (the standalone `ChatApp` + the Home) share
 * one implementation + one test. `dropped` is how many were evicted (0 = under the cap or a dedup no-op) so the
 * caller can surface an honest "limit reached" note rather than silently losing the oldest attachment.
 */
export function appendAttachment(
  list: readonly PendingAttachment[],
  a: PendingAttachment,
): { readonly list: readonly PendingAttachment[]; readonly dropped: number } {
  if (a.kind === 'file') {
    const at = list.findIndex((item) => item.kind === 'file' && item.path === a.path);
    const previous = list[at];
    if (previous?.kind === 'file') {
      if (a.markerStarts === undefined) return { list, dropped: 0 };
      const markerStarts =
        previous.canonicalTouch === a.canonicalTouch
          ? [...(previous.markerStarts ?? []), ...a.markerStarts].slice(-64)
          : a.markerStarts;
      return { list: list.with(at, { ...a, markerStarts }), dropped: 0 };
    }
  }
  const grown = [...list, a];
  const dropped = Math.max(0, grown.length - MAX_PENDING_ATTACHMENTS);
  return { list: dropped > 0 ? grown.slice(dropped) : grown, dropped };
}
