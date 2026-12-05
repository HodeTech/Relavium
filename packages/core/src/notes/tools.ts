import { type NoteScope } from '@relavium/shared';

export const PROPOSE_NOTE = 'propose_note';
export const RECALL_NOTE = 'recall_note';

export const NOTE_PROPOSAL_RESULTS = Object.freeze({
  saved: 'Note saved.',
  inbox: 'Note queued for the user to review.',
  no_match: 'Not saved: the note must quote words the user supplied in recent eligible input.',
  shape: 'Not saved: the summary, body or quote is too short, too long or not plain text.',
  secret: 'Not saved: the text looks like a secret.',
  duplicate: 'Not saved: a similar note already exists or was dismissed.',
  limit: 'Not saved: note limit reached.',
  store: 'Not saved: notes are not available.',
  recovering: 'The note save is awaiting recovery.',
});

export const NOTE_RECALL_SHAPE =
  'Provide one note ID or a query of 3 to 200 characters with at most eight terms.';
export const NOTE_RECALL_UNAVAILABLE = 'Notes are not available.';
export const NOTE_RECALL_EMPTY = 'No matching notes.';

export function noteProposalSummary(result: unknown): string {
  if (result === NOTE_PROPOSAL_RESULTS.saved) return 'Notes proposal, saved';
  if (result === NOTE_PROPOSAL_RESULTS.inbox) return 'Notes proposal, queued for review';
  if (result === NOTE_PROPOSAL_RESULTS.recovering) return 'Notes proposal, awaiting recovery';
  return 'Notes proposal, not saved';
}

export function noteRecallSummary(result: unknown): string {
  if (result === NOTE_RECALL_EMPTY) return 'Notes lookup, no matches';
  if (result === NOTE_RECALL_SHAPE || result === NOTE_RECALL_UNAVAILABLE)
    return 'Notes lookup, unavailable';
  return 'Notes lookup, matches found';
}

export type NoteProposalStatus = keyof typeof NOTE_PROPOSAL_RESULTS;

export interface NoteProposal {
  readonly scope: NoteScope;
  readonly summary: string;
  readonly body?: string | undefined;
  readonly quote: string;
}

export interface NoteRecall {
  readonly id?: string | undefined;
  readonly query?: string | undefined;
}

export interface NoteProposalTool {
  /** Count this call before argument admission, including a call whose arguments will be refused. */
  admit(): boolean;
  propose(input: NoteProposal): NoteProposalStatus;
}

/** Per-turn delegates are present only for an eligible interactive session. */
export interface NotesToolTurn {
  readonly noteProposal?: NoteProposalTool;
  readonly noteRecall?: (input: NoteRecall) => string;
  readonly noteExposure?: () => void;
  readonly noteAnswer?: (text: string) => void;
}

export interface NotesSessionPort {
  beginTurn(): NotesToolTurn;
}

export function isNotesTool(name: string): boolean {
  return name === PROPOSE_NOTE || name === RECALL_NOTE;
}
