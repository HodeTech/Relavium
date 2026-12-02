import { MAX_PENDING_ATTACHMENTS } from './attachment-limits.js';
import type { PendingAttachment } from './attachments.js';

export const QUEUE_MAX_MESSAGES = 8;
const MAX_MESSAGE_BYTES = 64 * 1024;
const MAX_QUEUE_BYTES = 256 * 1024;

type FileReference = {
  readonly kind: 'file';
  readonly path: string;
  readonly canonicalTouch: string;
  readonly markerStarts?: readonly number[];
};
export type QueuedAttachment = FileReference | Extract<PendingAttachment, { kind: 'command' }>;

export interface QueuedDraft {
  readonly text: string;
  readonly attachments: readonly QueuedAttachment[];
  readonly noteEligible: boolean;
}

export interface QueuedMessage extends QueuedDraft {
  readonly bytes: number;
}
export interface QueueControls {
  readonly kind: 'prefix' | 'remove';
  readonly head: QueuedMessage;
}
interface Release {
  readonly messages: readonly QueuedMessage[];
}
export interface QueueState {
  readonly items: readonly QueuedMessage[];
  readonly paused: boolean;
  readonly eligible: boolean;
  readonly continueAfterStop?: true;
  readonly release?: Release;
}

export const EMPTY_QUEUE: QueueState = Object.freeze({
  items: Object.freeze([]),
  paused: false,
  eligible: false,
});

export function isQueueReleasing(state: QueueState): boolean {
  return state.eligible || state.release !== undefined;
}

export type QueueRefusal =
  | 'not-plain'
  | 'full'
  | 'too-long'
  | 'total-limit'
  | 'attachment-limit'
  | 'file-reference';

export const QUEUE_NOTICE: Readonly<Record<QueueRefusal, string>> = {
  'not-plain': 'Commands and ! lines run when the chat is idle',
  full: 'Queue is full (8) · take one back first',
  'too-long': 'That message is too long to queue · 64 KiB at most',
  'total-limit': 'The queue is at its size limit · take one back first',
  'attachment-limit': `Waiting messages can carry up to ${MAX_PENDING_ATTACHMENTS} attachments · take one back first`,
  'file-reference': 'Could not verify a file attachment · select it again before queuing',
};

const utf8 = new TextEncoder();

function textBytes(value: string): number {
  // A UTF-16 code unit requires at least one UTF-8 byte. Avoid allocating for oversized input.
  return value.length > MAX_MESSAGE_BYTES ? value.length : utf8.encode(value).byteLength;
}

function attachmentBytes(item: QueuedAttachment): number {
  if (item.kind === 'file') return textBytes(item.path) + textBytes(item.canonicalTouch);
  return (
    textBytes(item.cmd.command) +
    item.cmd.args.reduce((bytes, arg) => bytes + textBytes(arg), 0) +
    textBytes(item.stdout) +
    textBytes(item.stderr)
  );
}

export function enqueueDraft(
  state: QueueState,
  text: string,
  attachments: readonly PendingAttachment[],
  noteEligible: boolean,
): QueueState | QueueRefusal {
  const line = text.trim();
  if (line.length === 0) return state;
  if (line.startsWith('/') || line.startsWith('!')) return 'not-plain';
  if (state.items.length >= QUEUE_MAX_MESSAGES) return 'full';
  const attachmentCount = state.items.reduce(
    (count, item) => count + item.attachments.length,
    attachments.length,
  );
  if (attachmentCount > MAX_PENDING_ATTACHMENTS) return 'attachment-limit';
  const refs: QueuedAttachment[] = [];
  for (const attachment of attachments) {
    if (attachment.kind === 'command') {
      refs.push(attachment);
      continue;
    }
    if (attachment.canonicalTouch === undefined) return 'file-reference';
    refs.push({
      kind: 'file',
      path: attachment.path,
      canonicalTouch: attachment.canonicalTouch,
      ...(attachment.markerStarts === undefined ? {} : { markerStarts: attachment.markerStarts }),
    });
  }
  const bytes = refs.reduce((total, item) => total + attachmentBytes(item), textBytes(text));
  if (bytes > MAX_MESSAGE_BYTES) return 'too-long';
  if (state.items.reduce((total, item) => total + item.bytes, bytes) > MAX_QUEUE_BYTES)
    return 'total-limit';
  return { ...state, items: [...state.items, { text, attachments: refs, noteEligible, bytes }] };
}

export function pauseQueue(state: QueueState): QueueState {
  if (state.items.length === 0) return EMPTY_QUEUE;
  if (state.paused && !state.eligible && !state.continueAfterStop && state.release === undefined)
    return state;
  return { items: state.items, eligible: false, paused: true };
}

export function stopAndContinueQueue(state: QueueState): QueueState {
  if (state.continueAfterStop || state.items.length === 0 || state.release !== undefined)
    return state;
  return { ...state, eligible: false, continueAfterStop: true };
}

export function startQueueWork(state: QueueState): QueueState {
  if (state.continueAfterStop) return pauseQueue(state);
  return state.eligible ? { ...state, eligible: false } : state;
}

export function settleQueueTurn(state: QueueState, clean: boolean, stopped = false): QueueState {
  if (state.continueAfterStop && (clean || stopped))
    return state.items.length === 0
      ? EMPTY_QUEUE
      : { items: state.items, paused: false, eligible: true };
  if (!clean) return pauseQueue(state);
  return state.paused || state.items.length === 0 ? state : { ...state, eligible: true };
}

export function claimQueued(state: QueueState, manual: boolean): QueueState {
  if (
    state.items.length === 0 ||
    state.release !== undefined ||
    (!manual && (state.paused || !state.eligible))
  )
    return state;
  return { ...state, eligible: false, release: { messages: state.items } };
}

export function completeQueued(state: QueueState, release: Release, accepted: boolean): QueueState {
  if (state.release !== release) return state;
  if (!accepted) return pauseQueue(state);
  const items = state.items.slice(release.messages.length);
  return items.length === 0 ? EMPTY_QUEUE : { items, eligible: false, paused: false };
}

export function hasUnclaimedQueuedDraft(state: QueueState): boolean {
  return state.items.length > (state.release?.messages.length ?? 0);
}

export function takeBackQueued(
  state: QueueState,
): { readonly state: QueueState; readonly message: QueuedMessage } | undefined {
  const message = state.items.at(-1);
  if (message === undefined || !hasUnclaimedQueuedDraft(state)) return undefined;
  const items = state.items.slice(0, -1);
  return { state: items.length === 0 ? EMPTY_QUEUE : { ...state, items }, message };
}

export function removeQueuedHead(state: QueueState, expected: QueuedMessage): QueueState {
  if (state.release !== undefined || state.items[0] !== expected) return state;
  const items = state.items.slice(1);
  return items.length === 0 ? EMPTY_QUEUE : { ...state, items };
}

/** A shell or compaction alone owns no turn-completion evidence. */
export function settleQueueHostWork(state: QueueState): QueueState {
  // An in-flight release owns its own failure settlement and notice.
  return state.items.length > 0 && !state.eligible && state.release === undefined
    ? pauseQueue(state)
    : state;
}
