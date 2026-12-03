/** ADR-0154's closed presentation vocabulary. Model-supplied text cannot choose a reason. */
export const APPROVAL_WHY = {
  protected_path: 'names a protected path: once only',
  instruction_file: 'changes a file that steers the agent',
  stop_privilege: 'needs admin rights or wider permissions',
  stop_remote: 'changes something outside this machine',
  stop_outside: 'changes things outside this project',
  stop_discard: 'throws away uncommitted work',
  c3_privilege: 'can change permissions or system settings · asks every time',
  c3_network: 'can reach the network · asks every time',
  c3_destructive: 'can delete or overwrite data · asks every time',
  c3_install: 'changes installed software · asks every time',
  c3_carrier: 'can hand execution to another program · asks every time',
  saved_result: 'a saved result is never waved through',
  undo_uncovered: 'undo cannot cover this · asks every time',
  file_op: 'a file operation by command: not undoable',
  reviewer_abstained: 'the reviewer was not sure',
  kind_paused_by_edit: 'a file edit paused your verify grant',
  mode_accept_edits: 'accept-edits applies file edits only',
  mode_ask: 'ask mode asks before every action',
} as const;

export type ApprovalWhy = keyof typeof APPROVAL_WHY;
