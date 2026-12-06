import { AuthoringError } from '@relavium/authoring';

import { sanitizeUntrusted } from '../render/sanitize.js';
import { WorkflowGraphError, WorkflowParseError, WorkflowValidationError } from '@relavium/core';

const MAX_ISSUES = 8;
const MAX_CHARS = 2_000;

interface FieldIssue {
  readonly field: string;
  readonly message: string;
}

/**
 * One model-facing sentence for a parsed/validated workflow document: every field-named issue the parser and
 * graph validator found, capped, instead of the first issue plus a count. A `WorkflowValidationError`/`GraphError`
 * carries the full list; `AuthoringError` wraps the parse fault in its `cause`, so the richer list survives the
 * authoring package's summary. Returns `undefined` for a cause that is not a workflow parse/validation error.
 *
 * The issue fields and messages are value-free by construction (the parser and DAG builder never echo authored
 * values or absolute paths); this only joins them, so it cannot widen what a refusal discloses.
 */
export function safeWorkflowIssueText(cause: unknown): string | undefined {
  const text = workflowIssueText(cause);
  return text === undefined
    ? undefined
    : sanitizeUntrusted(text).slice(0, MAX_CHARS) || 'The workflow could not be validated.';
}

export function workflowIssueText(cause: unknown): string | undefined {
  if (cause instanceof WorkflowValidationError || cause instanceof WorkflowGraphError)
    return format(cause.issues);
  if (cause instanceof WorkflowParseError) return cause.message;
  if (cause instanceof AuthoringError) return workflowIssueText(cause.cause) ?? cause.message;
  return undefined;
}

function format(issues: readonly FieldIssue[]): string {
  if (issues.length === 0) return 'workflow validation failed';
  const shown = issues
    .slice(0, MAX_ISSUES)
    .map((issue) => `${issue.field}: ${issue.message}`)
    .join('; ');
  const rest = issues.length - MAX_ISSUES;
  const text = rest > 0 ? `${shown}; and ${String(rest)} more` : shown;
  return text.length <= MAX_CHARS ? text : `${text.slice(0, MAX_CHARS - 1)}…`;
}
