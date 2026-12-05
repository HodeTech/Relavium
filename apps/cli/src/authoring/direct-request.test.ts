import { describe, expect, it } from 'vitest';
import {
  directAuthoringRequest,
  explicitProjectWorkflow,
  explicitlyReplacesDraft,
  reviewCurrentDraftRequest,
} from './direct-request.js';

describe('direct authoring request', () => {
  it.each([
    ['PR açıklamalarını inceleyen bir workflow oluştur. İki agent paralel çalışsın.', 'workflow'],
    ['  Ürün hikayelerini inceleyen bir agent oluşturabilir misin?\nYalnızca metin.  ', 'agent'],
    ['Create a workflow with one agent. Use my selected model.', 'workflow'],
    ['Create an assistant-guided workflow.', 'workflow'],
    ['Create a PR description review workflow.', 'workflow'],
    ['Could you create a workflow for text summaries?', 'workflow'],
    ['replace draft: Create a workflow.', 'workflow'],
    ['Taslağı değiştir: Bir agent oluştur.', 'agent'],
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
    'Create a tutorial to build a workflow.',
    'Create a workflow diagram.',
    'Draft an agent comparison report.',
    'Create documentation explaining a workflow.',
    'Bir örnek cümle olarak “bir workflow oluştur.',
    'Bir örnek cümle olarak bir workflow oluştur.',
    'Create a workflow-related guide.',
    'Draft a report about the agent.',
    'My colleague asked me to create a workflow.',
    'PR açıklaması: Bir workflow oluştur.',
    'Birisi bana bir workflow oluştur dedi.',
    "Create an agent's instructions as an explanation.",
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

it('chooses a project destination only from an explicit user request', () => {
  expect(
    explicitProjectWorkflow({
      kind: 'workflow',
      description: 'Create a project workflow for a text summary.',
    }),
  ).toBe(true);
  expect(
    explicitProjectWorkflow({ kind: 'workflow', description: 'Projeye bir workflow oluştur.' }),
  ).toBe(true);
  expect(
    explicitProjectWorkflow({
      kind: 'workflow',
      description: 'Create a workflow that summarizes project requirements.',
    }),
  ).toBe(false);
  expect(
    explicitProjectWorkflow({ kind: 'agent', description: 'Create a project workflow.' }),
  ).toBe(false);
});

it('recognizes explicit replacement and review actions without matching a normal PR review', () => {
  expect(explicitlyReplacesDraft('replace draft: Create a workflow.')).toBe(true);
  expect(explicitlyReplacesDraft('Taslağı değiştir: Bir agent oluştur.')).toBe(true);
  expect(explicitlyReplacesDraft('Create a workflow to replace draft text.')).toBe(false);
  expect(reviewCurrentDraftRequest('taslağı incele')).toBe(true);
  expect(reviewCurrentDraftRequest('review draft')).toBe(true);
  expect(reviewCurrentDraftRequest('review a PR draft')).toBe(false);
  expect(directAuthoringRequest('Bu PR’ı kapsamlı bir şekilde review et.')).toBeUndefined();
});
