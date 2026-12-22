import type { CommandStop } from './command-classifier.js';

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
  reviewer_abstained: 'reviewer was not sure',
  kind_paused_by_edit: 'a file edit paused your verify grant',
  mode_accept_edits: 'accept-edits applies file edits only',
  protected_local: 'Protected requires approval for direct access',
  mode_ask: 'ask mode asks before every action',
  plan_web: 'plan asks before each Web request',
  auto_web: 'auto flagged this Web request for review',
} as const;

export type ApprovalWhy = keyof typeof APPROVAL_WHY;

/** The reason a hard stop gives, one per stop: the words a card carries when the stop is why it asked. */
export const STOP_WHY: Readonly<Record<CommandStop, ApprovalWhy>> = {
  privilege: 'stop_privilege',
  remote: 'stop_remote',
  outside: 'stop_outside',
  discard: 'stop_discard',
};

/**
 * The words of a card's `Asked because` row. A reviewer's abstention keeps the stop's own words in front (`changes something outside this
 * machine · reviewer was not sure`): the person still sees why the command is a stop, and that a second model looked and did not decide
 * ([ADR-0158](../../../../docs/decisions/0158-a-second-model-may-approve-what-auto-would-ask-and-can-never-refuse-or-grant.md) section 10).
 */
export function approvalReasonWords(why: ApprovalWhy, stop: CommandStop | undefined): string {
  if (why !== 'reviewer_abstained' || stop === undefined) return APPROVAL_WHY[why];
  return `${APPROVAL_WHY[STOP_WHY[stop]]} · ${APPROVAL_WHY.reviewer_abstained}`;
}

/**
 * What the model reads of an action a run with no person refused (ADR-0174 §3.5): one fixed phrase per stop, a protected path and an instruction file.
 * Nothing of the target reaches it. A reason that is not listed is not a stop, and its refusal keeps the one fixed text.
 */
export const UNATTENDED_STOP_WORDS = {
  protected_path: 'names a secret file',
  instruction_file: APPROVAL_WHY.instruction_file,
  stop_privilege: APPROVAL_WHY.stop_privilege,
  stop_remote: APPROVAL_WHY.stop_remote,
  stop_outside: APPROVAL_WHY.stop_outside,
  stop_discard: APPROVAL_WHY.stop_discard,
} as const satisfies Partial<Record<ApprovalWhy, string>>;

/** The stop's words for `why`, or `undefined` when `why` is not a stop. */
export function unattendedStopWords(why: ApprovalWhy): string | undefined {
  return Object.hasOwn(UNATTENDED_STOP_WORDS, why)
    ? UNATTENDED_STOP_WORDS[why as keyof typeof UNATTENDED_STOP_WORDS]
    : undefined;
}
