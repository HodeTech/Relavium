import type { ChatMode, ToolActionClass } from './constants.js';

/** The content-free record of a governed chat tool decision (ADR-0154). */
export const COMMAND_CLASSES = ['C0', 'C1', 'F', 'C2', 'C3'] as const;
export const APPROVAL_DECISION_SCOPES = [
  'once',
  'session',
  'kind',
  'remember',
  'tool_always',
  'auto_pass',
  'reviewer_pass',
] as const;
export const APPROVAL_DECISION_ANSWERS = ['approve', 'reject'] as const;
export const APPROVAL_DENIAL_CLASSES = ['user', 'mode', 'unavailable'] as const;
export const APPROVAL_REVIEWER_OUTCOMES = [
  'approve',
  'abstain',
  'timeout',
  'error',
  'shadow_approve',
  'shadow_abstain',
] as const;

export type CommandClass = (typeof COMMAND_CLASSES)[number];
export type ApprovalDecisionScope = (typeof APPROVAL_DECISION_SCOPES)[number];
export type ApprovalDecisionAnswer = (typeof APPROVAL_DECISION_ANSWERS)[number];
export type ApprovalDenialClass = (typeof APPROVAL_DENIAL_CLASSES)[number];
export type ApprovalReviewerOutcome = (typeof APPROVAL_REVIEWER_OUTCOMES)[number];

export interface ApprovalDecisionRecord {
  readonly turnIndex: number;
  readonly createdAt: number;
  readonly actionClass: ToolActionClass;
  readonly toolLabel: string;
  readonly mode: ChatMode;
  readonly commandClass: CommandClass | null;
  readonly scope: ApprovalDecisionScope;
  readonly answer: ApprovalDecisionAnswer;
  readonly denialClass: ApprovalDenialClass | null;
  readonly latencyMs: number | null;
  /**
   * What the optional reviewer did about this decision (ADR-0158 section 7), a closed value, never its words. Absent or `null` is "the reviewer took no
   * part". `approve` is the one value that ends a card, and it is written together with `scope = 'reviewer_pass'` and nothing else; the shadow values
   * are written beside the card the person answered.
   */
  readonly reviewer?: ApprovalReviewerOutcome | null;
}
