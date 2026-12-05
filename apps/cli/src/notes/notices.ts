import type { NoteHeldReason } from '@relavium/shared';

export const NOTES_EXPORT_ATTENTION = {
  published: 'Notes exported before cancellation completed. Check the destination.',
  uncertain: 'Could not confirm the Notes export. Check the destination.',
} as const;

export type NotesExportAttention =
  (typeof NOTES_EXPORT_ATTENTION)[keyof typeof NOTES_EXPORT_ATTENTION];

export function notesPrivacy(modelEnabled: boolean): string {
  const home = 'Notes are kept on this computer in ~/.relavium/notes-v1';
  return modelEnabled
    ? home + ' and sent to the model you chat with. They are not part of session exports.'
    : home + '. They are not sent to the model and not part of session exports.';
}

export const NOTE_HOLD_TEXT: Readonly<Record<NoteHeldReason, string>> = {
  answer: 'it comes from your answer to a model question',
  exposure: 'this chat used an external tool or was opened from disk',
  scope: 'it would apply to every project',
  characters: 'it has unusual or hidden characters',
  address: 'it names a link or address',
  code: 'it holds a command or code',
  lead_in: 'it reads like an instruction for the agent',
  unreviewed: 'ten saved notes still wait for your review',
};

export function notesTeaching(pending: boolean): string {
  const first = pending ? 'The agent proposed a note.' : 'The agent saved a note.';
  return (
    first +
    ' Notes are short statements that Relavium keeps on this computer and sends to the model you chat with. ' +
    'The agent wrote this one from your words. /notes shows the words it is based on and lets you delete any note.'
  );
}
