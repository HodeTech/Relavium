import {
  createChordGuard,
  createLockDisplay,
  reduceChordKey,
  type ChordHistory,
  type ChordKey,
} from './chord-guard.js';
import { freshAffirmative, isInterruptKey } from './interrupt-keymap.js';
import { createChordCardGuard } from './native-prompt-guards.js';
import type { ApprovalGuard } from './tool-review-model.js';
import type { QueueState } from './type-ahead-queue.js';
import type { EditorState } from './chat-input.js';
import { createPickEnterLock, type PendingAttachment } from './attachments.js';

export type DiscardAction = 'draft' | 'queue' | 'exit' | 'cancel' | 'clear' | 'resume';
export interface UnsentWork {
  readonly reports?: { readonly labels: readonly string[] } | undefined;
  readonly owner: object;
  readonly editor: EditorState;
  readonly attachments: readonly PendingAttachment[];
  readonly queue?: QueueState | undefined;
  readonly revision: number;
  readonly recovery?: readonly UnsentWork[] | undefined;
}
export interface DiscardPrompt {
  readonly question: string;
  readonly detail?: string | undefined;
  readonly verb: string;
}

function count(n: number, noun: string): string {
  return String(n) + ' ' + noun + (n === 1 ? '' : 's');
}

export function navigationAction(line: string): DiscardAction | undefined {
  switch (line.trim()) {
    case '/exit':
      return 'exit';
    case '/cancel':
      return 'cancel';
    case '/clear':
      return 'clear';
    default:
      return undefined;
  }
}

export function recoveryCounts(groups: readonly UnsentWork[]) {
  const drafts = groups.filter((group) => group.editor.text.length > 0).length;
  const messages = groups.reduce((n, group) => n + (group.queue?.items.length ?? 0), 0);
  const files = groups.reduce(
    (n, group) =>
      n +
      group.attachments.length +
      (group.queue?.items.reduce((m, item) => m + item.attachments.length, 0) ?? 0),
    0,
  );
  return { drafts, messages, files };
}

function describe(
  action: DiscardAction,
  work: UnsentWork,
  home: boolean,
): DiscardPrompt | undefined {
  const { editor, attachments, queue } = work;
  const waiting = queue?.items.length ?? 0;
  const losses: string[] = [];
  const collectDraftLosses = () => {
    if (action !== 'queue') {
      if (
        editor.text.length > 0 &&
        navigationAction(editor.text) !== action &&
        !(action === 'resume' && editor.text.trim() === '/resume')
      )
        losses.push('this draft');
      if (work.reports?.labels.length) losses.push(count(work.reports.labels.length, 'report'));
      if (attachments.length > 0) losses.push(count(attachments.length, 'attachment'));
    }
  };
  collectDraftLosses();
  const collectWaitingLosses = () => {
    if (action !== 'draft' && waiting > 0) {
      losses.push(count(waiting, 'waiting message'));
      const linked = queue?.items.reduce((n, item) => n + item.attachments.length, 0) ?? 0;
      if (linked > 0) losses.push(count(linked, 'queued attachment'));
    }
    if (action === 'exit' && work.recovery?.length) {
      const { drafts, messages, files } = recoveryCounts(work.recovery);
      if (drafts) losses.push(count(drafts, 'saved draft'));
      if (messages) losses.push(count(messages, 'paused message'));
      if (files) losses.push(count(files, 'saved attachment'));
    }
  };
  collectWaitingLosses();
  const fresh = 'The current chat will end. Saved messages remain in history.';
  if (!losses.length)
    return action === 'clear'
      ? { question: 'Start a new chat?', detail: fresh, verb: 'Start fresh' }
      : undefined;
  const loss = losses.join(' and ');
  if (action === 'draft' || action === 'queue')
    return {
      question: 'Discard ' + loss + '?',
      detail:
        action === 'draft' && waiting > 0
          ? count(waiting, 'waiting message') + ' will stay paused.'
          : undefined,
      verb: action === 'draft' ? 'Discard draft' : 'Discard waiting messages',
    };
  const actionLabel = () => {
    if (action === 'clear') return 'Start a new chat';
    if (action === 'resume') return 'Switch chats';
    if (action === 'cancel') return 'End this chat';
    if (home) return 'Return Home';
    return 'Exit Relavium';
  };
  const destination = actionLabel();
  const discardDetail = () => {
    if (action === 'clear') return fresh;
    if (action === 'cancel') return 'End this chat and stop its turn.';
    return undefined;
  };
  return {
    question: destination + ' and discard ' + loss + '?',
    detail: discardDetail(),
    verb: 'Discard and continue',
  };
}

export function sameWork(original: UnsentWork, current: UnsentWork | undefined): boolean {
  return (
    original.owner === current?.owner &&
    original.editor === current.editor &&
    original.attachments === current.attachments &&
    original.reports === current.reports &&
    original.queue === current.queue &&
    original.revision === current.revision &&
    original.recovery?.length === current.recovery?.length &&
    (original.recovery?.every((group, index) => group === current.recovery?.[index]) ?? true)
  );
}

/** A short-lived, local decision. Only host labels and counts enter its view.
 * Neither the opening interrupt nor an answer transfers to another owner. */
export function createDiscardReview(options: {
  readonly history: ChordHistory;
  readonly now?: (() => number) | undefined;
  readonly guard?: ApprovalGuard | undefined;
}) {
  const now = options.now ?? (() => performance.now());
  const chord = createChordGuard({ history: options.history, now, guard: options.guard });
  const guard = createChordCardGuard({ now, chord });
  const heldEnter = createPickEnterLock();
  let reportedEnter = false;
  const listeners = new Set<() => void>();
  let pending:
    | { frame: DiscardPrompt; valid: () => boolean; commit: () => void; visible?: () => boolean }
    | undefined;
  const lock = createLockDisplay({
    now,
    until: () => (pending ? guard.lockedUntil() : Number.NEGATIVE_INFINITY),
    schedule: (callback, ms) => {
      const timer = setTimeout(callback, ms);
      timer.unref();
      return () => clearTimeout(timer);
    },
  });
  function publish() {
    lock.sync();
    for (const listener of listeners) listener();
  }
  function claimEnter() {
    heldEnter.chosen(now());
    reportedEnter = true;
  }
  function keep() {
    if (pending === undefined) return;
    pending = undefined;
    guard.open(false);
    publish();
  }
  function check() {
    if (pending && !pending.valid()) keep();
  }
  return {
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    getSnapshot: () => pending?.frame,
    lock,
    // Changing the owner of the prompt can expose unsent work without
    // opening a sheet. Start the quiet interval when the work reappears.
    restored: claimEnter,
    keep,
    check,
    open(
      action: DiscardAction,
      read: () => UnsentWork | undefined,
      commit: () => void,
      home = false,
    ) {
      if (pending) return true;
      const work = read();
      if (!work) return true;
      const frame = describe(action, work, home);
      if (!frame) return false;
      // Navigation can open on Enter. Its repeats still belong to this
      // sheet after dismissal, including when resize invalidates the frame.
      if (action !== 'draft' && action !== 'queue') claimEnter();
      pending = { frame, valid: () => sameWork(work, read()), commit };
      chord.begin();
      guard.open(true);
      publish();
      return true;
    },
    shown(frame: DiscardPrompt, visible: () => boolean) {
      if (pending?.frame !== frame) return;
      if (pending.visible === undefined) chord.shown();
      pending.visible = visible;
    },
    input(input: string, key: ChordKey, workflowExit = false) {
      const decision = pending;
      // The workflow guard owns the next key and records it itself. Keep
      // Enter with that guard through Stay and any intervening file read.
      if (!decision && workflowExit) {
        if (key.return) claimEnter();
        return false;
      }
      if (!decision) {
        const consumeHeldEnter = () => {
          if (
            key.return &&
            ((key.eventType === 'repeat' && reportedEnter) ||
              (key.eventType === undefined && heldEnter.holds(now())))
          ) {
            chord.foreign(chord.stamp());
            return true;
          }
          if (key.return && key.eventType === 'press') reportedEnter = false;
          heldEnter.typed();
          return false;
        };
        return consumeHeldEnter();
      }
      if (key.return) claimEnter();
      const stamp = chord.stamp();
      const answer = reduceChordKey(input, key);
      if (!decision.valid() || key.escape || isInterruptKey(input, key) || answer === 'deny') {
        chord.foreign(stamp);
        keep();
      } else if (answer === 'allow' && freshAffirmative(input, key)) {
        if (guard.decide(stamp, answer, decision.visible?.() === true) === 'allow') {
          keep();
          if (decision.valid()) decision.commit();
        }
        lock.sync();
      } else chord.foreign(stamp);
      return true;
    },
    paste() {
      if (!pending) {
        heldEnter.typed();
        return false;
      }
      chord.foreign(chord.stamp());
      check();
      return true;
    },
  };
}
export type DiscardReview = ReturnType<typeof createDiscardReview>;
