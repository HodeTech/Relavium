import { isSlashCommandLine } from '../../commands/slash-line.js';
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
  readonly reviewerEligible?: false;
}

export interface QueuedMessage extends QueuedDraft {
  readonly bytes: number;
}
export type QueueControls =
  | { readonly kind: 'prefix'; readonly head: QueuedMessage | undefined; readonly rename?: true }
  | { readonly kind: 'remove'; readonly head: QueuedMessage };
interface Release {
  readonly messages: readonly QueuedMessage[];
}
export interface QueueState {
  readonly items: readonly QueuedMessage[];
  readonly paused: boolean;
  readonly eligible: boolean;
  readonly continueAfterStop?: true;
  readonly release?: Release;
  /** The current user turn is opening. Keep its drafts until the provider request starts. */
  readonly opening?: Release;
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
  | 'opening-turn'
  | 'file-reference';

export const QUEUE_NOTICE: Readonly<Record<QueueRefusal, string>> = {
  'not-plain': 'Commands and ! need idle chat · Down on empty input when Activity shows',
  full: 'Queue is full (8) · take one back first',
  'too-long': 'That message is too long to queue · 64 KiB at most',
  'total-limit': 'The queue is at its size limit · take one back first',
  'attachment-limit': `Waiting messages can carry up to ${MAX_PENDING_ATTACHMENTS} attachments · take one back first`,
  'opening-turn': 'Waiting for the current turn to send · draft kept',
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
  reviewerEligible?: false,
): QueueState | QueueRefusal {
  const line = text.trim();
  if (line.length === 0) return state;
  if (isSlashCommandLine(line) || line.startsWith('!')) return 'not-plain';
  const retained =
    state.opening === undefined ? state.items : [...state.opening.messages, ...state.items];
  const whileOpening = state.opening !== undefined && state.items.length === 0;
  if (retained.length >= QUEUE_MAX_MESSAGES) return whileOpening ? 'opening-turn' : 'full';
  const attachmentCount = retained.reduce(
    (count, item) => count + item.attachments.length,
    attachments.length,
  );
  if (attachmentCount > MAX_PENDING_ATTACHMENTS)
    return whileOpening ? 'opening-turn' : 'attachment-limit';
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
  if (retained.reduce((total, item) => total + item.bytes, bytes) > MAX_QUEUE_BYTES)
    return whileOpening ? 'opening-turn' : 'total-limit';
  const item = {
    text,
    attachments: refs,
    noteEligible,
    bytes,
    ...(reviewerEligible === false ? { reviewerEligible } : {}),
  };
  return { ...state, items: [...state.items, item] };
}

export function pauseQueue(state: QueueState): QueueState {
  if (state.items.length === 0 && state.opening === undefined) return EMPTY_QUEUE;
  const paused = state.items.length > 0;
  if (
    state.paused === paused &&
    !state.eligible &&
    !state.continueAfterStop &&
    state.release === undefined
  )
    return state;
  return {
    items: state.items,
    eligible: false,
    paused,
    ...(state.opening === undefined ? {} : { opening: state.opening }),
  };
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
  if (state.continueAfterStop && (clean || stopped)) {
    const pending = { ...state };
    delete pending.continueAfterStop;
    return { ...pending, paused: false, eligible: pending.items.length > 0 };
  }
  if (!clean) return pauseQueue(state);
  return state.paused || state.items.length === 0 ? state : { ...state, eligible: true };
}

export function claimQueued(state: QueueState, manual: boolean): QueueState {
  if (
    state.items.length === 0 ||
    state.release !== undefined ||
    state.opening !== undefined ||
    (!manual && (state.paused || !state.eligible))
  )
    return state;
  return { ...state, eligible: false, release: { messages: state.items } };
}

export function beginQueuedTurn(state: QueueState, release: Release): QueueState {
  if (state.release !== release) return state;
  return {
    items: state.items.slice(release.messages.length),
    eligible: false,
    paused: false,
    opening: release,
  };
}

export function finishQueuedTurn(state: QueueState, release: Release, sent: boolean): QueueState {
  if (state.release === release && !sent) return pauseQueue(state);
  if (state.opening !== release) return state;
  const pending = { ...state };
  delete pending.opening;
  if (!sent) return pauseQueue({ ...pending, items: [...release.messages, ...pending.items] });
  return pending.items.length === 0 ? EMPTY_QUEUE : pending;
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
  return {
    state: items.length === 0 ? pauseQueue({ ...state, items }) : { ...state, items },
    message,
  };
}

export function removeQueuedHead(state: QueueState, expected: QueuedMessage): QueueState {
  if (state.release !== undefined || state.items[0] !== expected) return state;
  const items = state.items.slice(1);
  return items.length === 0 ? pauseQueue({ ...state, items }) : { ...state, items };
}

/** A shell or compaction alone owns no turn-completion evidence. */
export function settleQueueHostWork(state: QueueState): QueueState {
  // An in-flight release owns its own failure settlement and notice.
  return state.items.length > 0 && !state.eligible && state.release === undefined
    ? pauseQueue(state)
    : state;
}
