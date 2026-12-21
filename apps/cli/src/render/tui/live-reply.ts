import { readingEntry, type PaintedReply } from './chat-projection.js';

import type { ChatStoreSnapshot } from './chat-store.js';
import {
  reduceScroll,
  type ScrollGeometry,
  type ScrollMotion,
  type ScrollState,
} from './scroll.js';
import type { SessionViewState, TranscriptEntry } from './session-view-model.js';

const frames = new WeakMap<SessionViewState, PaintedReply>();
export function pinReplyFrame(state: SessionViewState, frame: PaintedReply): void {
  frames.set(state, frame);
}

/** View-only snapshot of a running segment. Never feed it to the session, tools or acknowledgements. */
export interface ReadingReply {
  readonly segment: SessionViewState['liveToolCalls'];
  readonly started: number | undefined;
  readonly turn: number;
  readonly length: number;
  readonly previewOnly: boolean;
  readonly entry: TranscriptEntry;
}

const replies = new WeakMap<SessionViewState, ReadingReply>();
const projections = new WeakMap<
  ReadingReply,
  { source: readonly TranscriptEntry[]; entries: readonly TranscriptEntry[] }
>();

function current(reply: ReadingReply | undefined, state: SessionViewState): reply is ReadingReply {
  return (
    reply !== undefined &&
    state.status === 'running' &&
    state.liveToolCalls === reply.segment &&
    state.turnCount === reply.turn &&
    state.turnStartedAtMs === reply.started &&
    state.turnText.length >= reply.length
  );
}

/** Only on deliberate navigation. Frame unfinished controls exactly as on the incremental live path. */
export function readReply(
  snapshot: ChatStoreSnapshot | undefined,
  prior?: ReadingReply,
  navigation = false,
): ReadingReply | undefined {
  if (!snapshot || snapshot.displaySuspended) return undefined;
  const { state } = snapshot;
  if (
    state.status !== 'running' ||
    !state.turnText ||
    state.turnTextTruncated ||
    state.compacting ||
    state.approvalSinceMs !== undefined
  )
    return undefined;
  if (current(prior, state) && !(navigation && prior.previewOnly)) return prior;
  // Selection uses exactly the visible preview. The first paging gesture
  // instead includes all the earlier rows available in the live segment.
  const frame = frames.get(state);
  const painted = navigation && frame?.previewOnly ? undefined : frame;
  const previewOnly = painted?.previewOnly === true;
  const existing = replies.get(state);
  if (existing?.previewOnly === previewOnly) return existing;
  const { text, blocks } = snapshot.readStream(snapshot.color);
  const reply: ReadingReply = {
    segment: state.liveToolCalls,
    turn: state.turnCount,
    started: state.turnStartedAtMs,
    length: state.turnText.length,
    previewOnly,
    entry: readingEntry(text, blocks, painted),
  };
  replies.set(state, reply);
  return reply;
}

/** A drag or note click can pause follow as well. Preserve scroll identity for disclosure anchors. */
export function withReading(
  next: ScrollState,
  previous: ScrollState,
  snapshot: ChatStoreSnapshot | undefined,
): ScrollState {
  const reading = next.following
    ? undefined
    : readReply(snapshot, next.reading ?? previous.reading);
  if (next.reading === reading) return next;
  return reading ? { ...next, reading } : { offset: next.offset, following: next.following };
}

/** One immutable layout across incoming tokens, including mouse hit testing and copy. */
export function readingTranscript(
  base: readonly TranscriptEntry[],
  state: SessionViewState,
  reply?: ReadingReply,
): readonly TranscriptEntry[] {
  if (!current(reply, state)) return base;
  const cached = projections.get(reply);
  if (cached?.source === base) return cached.entries;
  const entries = [...base, reply.entry];
  projections.set(reply, { source: base, entries });
  return entries;
}

/** Keep the parked screen stable until a downward gesture reaches its end. Then include any intervening rows
 * before deciding whether this gesture really reached the latest text. */
export function moveTranscript(
  scroll: ScrollState,
  motion: ScrollMotion,
  count: number,
  snapshot: ChatStoreSnapshot | undefined,
  geometry: (reading?: ReadingReply) => ScrollGeometry,
): ScrollState {
  if (motion === 'bottom') return { following: true, offset: 0 };
  if (scroll.following && (motion === 'line-down' || motion === 'page-down')) return scroll;
  let reading = readReply(snapshot, scroll.reading, true);
  let geom = geometry(reading);
  let next = scroll;
  for (let i = 0; i < count; i++) {
    let step = reduceScroll(next, motion, geom);
    if (
      step.following &&
      !next.following &&
      reading &&
      snapshot &&
      snapshot.state.turnText.length > reading.length
    ) {
      reading = readReply(snapshot, undefined, true);
      geom = geometry(reading);
      step = reduceScroll(next, motion, geom);
    }
    next = step;
  }
  // A tall terminal may fit the entire answer even though the live source window clipped its head.
  // Keep this explicit read visible until the next downward gesture.
  if (
    next.following &&
    reading &&
    snapshot?.state.liveTokensTruncated &&
    (motion === 'top' || motion === 'page-up' || motion === 'line-up')
  )
    return { offset: 0, following: false, reading };
  return next.following || !reading ? next : { ...next, reading };
}
