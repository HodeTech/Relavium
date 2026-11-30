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
}
