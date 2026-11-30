import {
  NOTE_BOUNDS,
  type ChatMode,
  type NoteHeldReason,
  type NoteScope,
  type NoteSource,
} from '@relavium/shared';

export type NotesExposure = 'clean' | 'unknown' | 'exposed';
export type NotesCapture = 'off' | 'inbox' | 'mode';
export type NoteCaptureResult =
  | { readonly kind: 'off' | 'saved' | 'limit' }
  | { readonly kind: 'inbox'; readonly reason?: NoteHeldReason };

export function decideNoteCapture(input: {
  readonly capture: NotesCapture;
  readonly mode: ChatMode;
  readonly scope: NoteScope;
  readonly source: NoteSource;
  readonly exposure: NotesExposure;
  readonly inbox: number;
  readonly unreviewed: number;
  readonly contentReason?: Exclude<NoteHeldReason, 'answer' | 'exposure' | 'scope' | 'unreviewed'>;
}): NoteCaptureResult {
  if (input.capture === 'off') return { kind: 'off' };
  const reason: NoteHeldReason | undefined =
    input.source === 'answer'
      ? 'answer'
      : input.exposure !== 'clean'
        ? 'exposure'
        : input.scope === 'global'
          ? 'scope'
          : (input.contentReason ??
            (input.unreviewed >= NOTE_BOUNDS.unreviewed ? 'unreviewed' : undefined));
  if (input.capture === 'mode' && input.mode === 'auto') {
    if (reason === undefined) return { kind: 'saved' };
    return input.inbox >= NOTE_BOUNDS.inbox ? { kind: 'limit' } : { kind: 'inbox', reason };
  }
  return input.inbox >= NOTE_BOUNDS.inbox ? { kind: 'limit' } : { kind: 'inbox' };
}
