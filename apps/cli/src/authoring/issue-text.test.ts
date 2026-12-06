import { WorkflowGraphError, WorkflowValidationError } from '@relavium/core';
import { describe, expect, it } from 'vitest';

import { safeWorkflowIssueText, workflowIssueText } from './issue-text.js';

describe('the workflow refusal text', () => {
  it('returns every field-named validation issue, capped', () => {
    const issues = Array.from({ length: 10 }, (_, index) => ({
      field: `node \`n${String(index)}\``,
      message: 'bad',
    }));
    const text = workflowIssueText(new WorkflowValidationError(issues));
    expect(text).toContain('node `n0`: bad');
    expect(text).toContain('node `n7`: bad');
    expect(text).toContain('and 2 more');
    expect(text).not.toContain('node `n8`');
  });

  it('sanitizes a credential-shaped message while preserving the field name', () => {
    const text = safeWorkflowIssueText(
      new WorkflowValidationError([
        {
          field: 'node `review`.system_prompt_append',
          message: 'contains sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123456789ABCDEF',
        },
      ]),
    );
    expect(text).toContain('node `review`.system_prompt_append');
    expect(text).not.toContain('sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123456789ABCDEF');
  });

  it('keeps a graph refusal field-named and does not invent a generic sentence', () => {
    const text = workflowIssueText(
      new WorkflowGraphError([
        {
          field: 'node `review`.tools',
          message: 'this node names a tool its agent was not granted',
          kind: 'tool_grant_widened',
        },
      ]),
    );
    expect(text).toBe('node `review`.tools: this node names a tool its agent was not granted');
  });
});
