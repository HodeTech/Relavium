import { incident } from '../diagnostics/source.js';
import {
  decideNoteCapture,
  verifyNoteQuote,
  type NoteProposal,
  type NoteProposalStatus,
  type NotesExposure,
  type NotesSessionPort,
  type NotesToolTurn,
  type ToolDelegateName,
} from '@relavium/core';
import { NOTE_BOUNDS, type ChatMode, type NoteScope } from '@relavium/shared';

import type { ResolvedNotesConfig } from '../config/resolve.js';

import { scrubConsentText } from '../render/tui/run-card-model.js';

import { hasNoteSecret, manualNote, proposalContent } from './gate.js';
import { NOTE_HOLD_TEXT, notesPrivacy, notesTeaching } from './notices.js';
import {
  eligibleNotes,
  modelNoteText,
  projectNotes,
  NotesTextMemo,
  recallNotes,
  type NotesSection,
} from './projection.js';
import { NoteQuoteSources, type SubmittedNoteSource } from './quote-sources.js';
import { NotesStore, type NotesSnapshot, type NotesChange } from './store.js';

export class ChatNotes implements NotesSessionPort {
  readonly store: NotesStore;
  readonly #quotes = new NoteQuoteSources();
  #pendingQuotes:
    | { readonly sources: readonly SubmittedNoteSource[]; readonly sent: () => boolean }
    | undefined;
  readonly #text = new NotesTextMemo();
  readonly #config: ResolvedNotesConfig;
  readonly #now: () => number;
  #snapshot: NotesSnapshot = { kind: 'unavailable' };
  #exposure: NotesExposure;
  #proposals = 0;
  #taughtInProcess = false;
  #mode: ChatMode = 'ask';
  #notice: ((text: string) => void) | undefined;
  #loaded = false;
  #boundProject: string | undefined;
  #rememberDisclosed = false;
  #lastDisclosedUnreviewed = 0;
  #projection:
    | { readonly day: string; readonly snapshot: NotesSnapshot; readonly section: NotesSection }
    | undefined;

  constructor(
    home: string,
    cwd: string,
    config: ResolvedNotesConfig,
    readonlyModel: boolean,
    fromDisk: boolean,
    now: () => number = Date.now,
  ) {
    this.store = new NotesStore(home, cwd, config, now);
    this.#config = readonlyModel ? { ...config, indexTokens: 0 } : config;
    this.#exposure = fromDisk ? 'unknown' : 'clean';
    this.#now = now;
  }

  get modelContextEnabled(): boolean {
    return this.#config.indexTokens > 0;
  }

  firstRememberDisclosure(): string | undefined {
    if (this.#rememberDisclosed) return undefined;
    this.#rememberDisclosed = true;
    return notesPrivacy(this.modelContextEnabled);
  }

  get staleDays(): number {
    return this.#config.staleDays;
  }

  reload(): NotesSnapshot {
    const read = this.store.read();
    if (read.kind === 'ready') this.#boundProject = read.projectKey;
    this.#loaded = true;
    this.#snapshot = read;
    this.projection();
    return read;
  }

  /** A local write refreshes the saved notes, without changing a live session's project. */
  refreshAfterWrite(): NotesSnapshot {
    if (!this.#loaded) return this.reload();
    const read = this.store.read(false);
    return (this.#snapshot =
      read.kind === 'ready' && read.projectKey !== this.#boundProject
        ? { ...read, projectKey: this.#boundProject, project: this.#snapshot.project }
        : read);
  }

  ready(): void {
    if (!this.#loaded) this.reload();
  }

  unfinishedOnReload(): string | undefined {
    const unreviewed = (this.#snapshot.project?.notes ?? []).filter(
      ({ record }) =>
        record.origin === 'model' && record.status === 'active' && record.touched === undefined,
    ).length;
    const stopped = this.#snapshot.kind === 'recovering';
    const previous = this.#lastDisclosedUnreviewed;
    this.#lastDisclosedUnreviewed = unreviewed;
    if (stopped) return 'A Notes change is awaiting recovery · /notes';
    return unreviewed > previous
      ? `Automatically saved notes to review: ${unreviewed} · /notes`
      : undefined;
  }

  snapshot(): NotesSnapshot {
    return this.#snapshot;
  }

  setMode(mode: ChatMode): void {
    this.#mode = mode;
  }

  setNotice(notice: (text: string) => void): void {
    this.#notice = notice;
  }

  recordSubmitted(source: SubmittedNoteSource): void {
    if (this.#config.capture !== 'off' && this.#config.indexTokens > 0)
      this.#quotes.add('typed', source);
  }

  /** A queued quote becomes evidence when the current user request has been dispatched. */
  stageSubmitted(sources: readonly SubmittedNoteSource[], sent: () => boolean): () => void {
    const pending = { sources, sent };
    this.#pendingQuotes = pending;
    return () => {
      if (this.#pendingQuotes !== pending) return;
      this.#recordSentQuotes();
      this.#pendingQuotes = undefined;
    };
  }

  #recordSentQuotes(): void {
    const pending = this.#pendingQuotes;
    if (pending === undefined || !pending.sent()) return;
    this.#pendingQuotes = undefined;
    for (const source of pending.sources) this.recordSubmitted(source);
  }

  modelDelegates(): ToolDelegateName[] {
    if (this.#config.indexTokens === 0) return [];
    return this.#config.capture === 'off' ? ['noteRecall'] : ['noteRecall', 'noteProposal'];
  }

  projection(): NotesSection {
    const now = this.#now();
    const day = new Date(now).toDateString();
    if (this.#projection?.day === day && this.#projection.snapshot === this.#snapshot)
      return this.#projection.section;
    const section = projectNotes(
      this.#snapshot,
      this.#config.staleDays,
      now,
      this.#config.indexTokens,
      this.#text,
    );
    this.#projection = { day, snapshot: this.#snapshot, section };
    return section;
  }

  beginTurn(): NotesToolTurn {
    if (this.#config.indexTokens === 0) return {};
    let calls = 0;
    const enabled = this.#snapshot.kind === 'ready';
    return {
      noteExposure: () => {
        this.#exposure = 'exposed';
      },
      ...(this.#config.capture === 'off'
        ? {}
        : {
            noteAnswer: (text: string) => this.#quotes.add('answer', { text }),
          }),
      ...(enabled
        ? {
            noteRecall: (input) =>
              recallNotes(input, () => {
                const fresh = this.store.read(false);
                return fresh.kind === 'ready'
                  ? eligibleNotes(
                      fresh.projectKey === this.#boundProject
                        ? fresh
                        : { ...fresh, project: undefined },
                      this.#config.staleDays,
                      this.#now(),
                    )
                  : undefined;
              }),
            ...(this.#config.capture === 'off'
              ? {}
              : {
                  noteProposal: {
                    admit: () => {
                      calls += 1;
                      this.#proposals = Math.min(this.#proposals + 1, NOTE_BOUNDS.perLiveChat + 1);
                      return (
                        calls <= NOTE_BOUNDS.perTurn && this.#proposals <= NOTE_BOUNDS.perLiveChat
                      );
                    },
                    propose: (input) => this.#propose(input),
                  },
                }),
          }
        : {}),
    };
  }

  #propose(input: NoteProposal): NoteProposalStatus {
    if (hasNoteSecret(input.quote)) return 'secret';
    this.#recordSentQuotes();
    const verified = verifyNoteQuote(input.quote, this.#quotes.recent());
    if (verified.kind !== 'verified') return verified.kind;
    const content = proposalContent(input.summary, input.body, verified.evidence.text);
    if (content.kind !== 'ready') return content.kind;
    if (input.scope === 'project' && this.#boundProject === undefined) return 'store';
    const changed = this.store.save(
      input.scope,
      ({ inbox, unreviewed }) => {
        const result = decideNoteCapture({
          capture: this.#config.capture,
          mode: this.#mode,
          scope: input.scope,
          source: verified.evidence.source,
          exposure: this.#exposure,
          inbox,
          unreviewed,
          ...(content.reason === undefined ? {} : { contentReason: content.reason }),
        });
        if (result.kind !== 'saved' && result.kind !== 'inbox') return undefined;
        return {
          scope: input.scope,
          status: result.kind === 'saved' ? 'active' : 'inbox',
          origin: 'model',
          source: verified.evidence.source,
          quote: verified.evidence.text,
          summary: content.summary,
          ...(content.body === undefined ? {} : { body: content.body }),
          ...(result.kind === 'inbox' && result.reason !== undefined
            ? { held: result.reason }
            : {}),
        };
      },
      input.scope === 'project' ? this.#boundProject : undefined,
    );
    observeNotesChange(changed);
    if (changed.kind !== 'saved') {
      if (changed.kind === 'recovering') this.refreshAfterWrite();
      if (changed.kind === 'duplicate' || changed.kind === 'limit' || changed.kind === 'recovering')
        return changed.kind;
      return 'store';
    }
    this.refreshAfterWrite();
    const pending = changed.note.record.status === 'inbox';
    if (!pending) this.unfinishedOnReload();
    try {
      const { held, summary } = changed.note.record;
      const reason =
        held === undefined
          ? this.#mode === 'plan'
            ? 'Plan mode holds proposals in your inbox'
            : undefined
          : NOTE_HOLD_TEXT[held];
      this.#notice?.(
        pending
          ? reason === undefined
            ? 'Note proposed · /notes to review'
            : `Note held for you: ${reason} · /notes to review`
          : `Note saved · ${scrubConsentText(modelNoteText(summary))} · /notes`,
      );
      if (changed.taught === true && !this.#taughtInProcess) {
        this.#taughtInProcess = true;
        this.#notice?.(notesTeaching(pending));
      }
    } catch {
      // Local rendering does not determine publication.
    }
    return pending ? 'inbox' : 'saved';
  }

  remember(scope: NoteScope, raw: string): string {
    const content = manualNote(raw);
    if (content.kind === 'shape')
      return 'Not saved · use one note of up to 600 characters and 2,048 bytes';
    if (content.kind === 'secret') return 'Not saved · the text looks like a secret';
    if (content.kind !== 'ready') return 'Not saved · notes are not available';
    this.ready();
    if (scope === 'project' && this.#boundProject === undefined) {
      if (this.#snapshot.kind === 'ready')
        return 'Not saved · there is no project here · use /remember --global';
      observeNotesChange({ kind: this.#snapshot.kind });
      return 'Not saved · notes are not available';
    }
    const result = this.store.save(
      scope,
      () => ({
        scope,
        origin: 'user',
        status: 'active',
        summary: content.summary,
        ...(content.body === undefined ? {} : { body: content.body }),
      }),
      scope === 'project' ? this.#boundProject : undefined,
    );
    observeNotesChange(result);
    if (result.kind === 'saved' || result.kind === 'recovering') this.refreshAfterWrite();
    switch (result.kind) {
      case 'saved':
        return 'Note saved · /notes';
      case 'duplicate':
        return 'Not saved · this note already exists';
      case 'changed':
        return 'Not saved · the project changed · reload /context and try again';
      case 'wrong_scope':
        return 'Not saved · there is no project here · use /remember --global';
      case 'limit':
        return 'Not saved · note limit reached for this scope';
      case 'recovering':
        return 'The note save is awaiting recovery · /notes';
      default:
        return 'Not saved · notes are not available';
    }
  }
}

/** Classify only the storage result, regardless of who proposed the note. */
export function observeNotesChange(result: Pick<NotesChange, 'kind'>) {
  if (result.kind === 'unavailable') incident('persistence_failed');
  if (result.kind === 'recovering') incident('write_uncertain');
}
