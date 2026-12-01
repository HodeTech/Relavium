/** ADR-0154's closed presentation vocabulary. Model-supplied text cannot choose a reason. */
export const APPROVAL_WHY = {
  protected_path: 'names a protected path: once only',
  instruction_file: 'changes a file that steers the agent',
  c3_privilege: 'can change permissions or system settings · asks every time',
  c3_network: 'can reach the network · asks every time',
  c3_destructive: 'can delete or overwrite data · asks every time',
  c3_install: 'changes installed software · asks every time',
  c3_carrier: 'can hand execution to another program · asks every time',
  saved_result: 'a saved result is never waved through',
  undo_uncovered: 'undo cannot cover this · asks every time',
  file_op: 'a file operation by command: not undoable',
  escalation: 'needs more than the confinement allows',
  reviewer_abstained: 'the reviewer was not sure',
  kind_paused_by_edit: 'a file edit paused your verify grant',
  auto_remembered_stale: 'remembered, but files changed since',
  auto_remembered_pending: 'remembered, but a file change may be pending',
  auto_remembered_unavailable: 'remembered, but file-change status is unavailable',
  auto_repo_allowlist: 'the repository lists it; in auto only your own approval counts',
  auto_first_verify: 'first verify command this session',
  auto_unverified_toolchain: 'this toolchain is unavailable inside OS confinement',
  auto_no_confinement: 'OS confinement is unavailable here, so auto asks',
  auto_command_unknown: 'auto asks about commands it was not told to trust',
  mode_accept_edits: 'accept-edits applies file edits only',
  mode_ask: 'ask mode asks before every action',
} as const;

export type ApprovalWhy = keyof typeof APPROVAL_WHY;
