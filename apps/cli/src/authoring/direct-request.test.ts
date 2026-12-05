import { describe, expect, it } from 'vitest';
import { directAuthoringRequest } from './direct-request.js';

describe('direct authoring request', () => {
  it.each([
    ['PR açıklamalarını inceleyen bir workflow oluştur. İki agent paralel çalışsın.', 'workflow'],
    ['  Ürün hikayelerini inceleyen bir agent oluşturabilir misin?\nYalnızca metin.  ', 'agent'],
    ['Create a workflow with one agent. Use my selected model.', 'workflow'],
    ['Create an assistant-guided workflow.', 'workflow'],
    ['Create a PR description review workflow.', 'workflow'],
    ['Generate an agent to summarize a product description.', 'agent'],
    ['Bir iş akışı hazırla.', 'workflow'],
  ] as const)('recognizes a creation request without rewriting it: %s', (description, kind) => {
    expect(directAuthoringRequest(description)).toEqual({ kind, description });
  });
  it.each([
    'Workflow nasıl oluşturulur?',
    'Explain how to create a workflow.',
    'Do not create an agent.',
    'Don’t create a workflow.',
    'Create a summary of this workflow.',
    'Draft a report about the agent.',
    'Bir agent oluşturma, yalnızca açıklama yap.',
    'Run my existing workflow.',
    'Here is a report. Create a workflow.',
    '> Create a workflow.',
    '/author',
    'Create a workflow. ' + 'a'.repeat(4096),
  ])('leaves an ambiguous or unsupported request to chat: %s', (description) => {
    expect(directAuthoringRequest(description)).toBeUndefined();
  });
});
