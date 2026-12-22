import { relative } from 'node:path';
import { AuthoringError, detectAndParse, type ParsedAuthored } from '@relavium/authoring';
import {
  ToolDispatchError,
  type ToolDispatchContext,
  type ToolPreview,
  type AuthorWorkflowRequest,
  type AuthorWorkflowResult,
  type RunWorkflowRequest,
  type RunWorkflowResult,
} from '@relavium/core';

import { nativeWriteAttentionFailure } from '../engine/tool-host/fs-native-write.js';
import { prepareProjectInit, ProjectInitError, type PreparedProjectInit } from './project-init.js';
import { CliError } from '../process/errors.js';
import { safeWorkflowIssueText } from './issue-text.js';
import {
  workflowReviewDestination,
  draftFromParsed,
  saveDraft,
  type DraftHostOptions,
  type ArtifactDraft,
  type DraftDestination,
  type SavedDraft,
} from './draft.js';

/**
 * The model-facing workflow authoring delegate (2.6.O safe precursor). The model supplies YAML; this path is
 * the ONLY way it becomes a project artifact: parsed strictly, validated as a generated workflow (read-only
 * tools, no secrets, no MCP, manual trigger, text only), and published through the same reviewed, no-overwrite
 * destination a reviewed draft uses. A malformed or policy-violating definition is a typed refusal that returns
 * its field-named reason to the model; nothing is written.
 */
export type WorkflowAuthoringSignal = import('@relavium/shared').AbortSignalLike | undefined;

function reasonOf(cause: unknown): string {
  const issues = safeWorkflowIssueText(cause);
  if (issues !== undefined) return issues;
  if (cause instanceof AuthoringError || cause instanceof CliError) return cause.message;
  if (cause instanceof Error && cause.name === 'AbortError') return 'The write was stopped.';
  return 'The workflow could not be saved.';
}

class WorkflowReviewExpired extends Error {}
function refused(reason: string): Extract<AuthorWorkflowResult, { status: 'refused' }> {
  return { status: 'refused', reason };
}

/** A host-classified write whose publication or cleanup is uncertain; never flattened into a refusal. */
export function isEffectAttention(cause: unknown): cause is ToolDispatchError {
  return cause instanceof ToolDispatchError && cause.runErrorCode === 'effect_needs_attention';
}

/** Bridge the engine's structural signal to the DOM controller `saveDraft` takes. */
function abortFor(signal: WorkflowAuthoringSignal): AbortSignal {
  const controller = new AbortController();
  if (signal?.aborted === true) controller.abort();
  else signal?.addEventListener('abort', () => controller.abort());
  return controller.signal;
}

type PrepareWorkflow = NonNullable<NonNullable<ToolDispatchContext['authorWorkflow']>['prepare']>;

function workflowReview(
  parsed: Extract<ParsedAuthored, { kind: 'workflow' }>,
  draft: ArtifactDraft,
  destination: DraftDestination,
  folders: readonly string[],
): ToolPreview {
  const { nodes, inputs } = parsed.definition.workflow;
  const list = (items: readonly string[]): string => {
    const count = Math.min(8, items.length);
    const prefix = items.slice(0, count).join(', ');
    if (items.length === 0) return 'none';
    return prefix.length > 2000
      ? `${items.length} listed in YAML`
      : count === items.length
        ? prefix
        : `${prefix} and ${items.length - count} more in YAML`;
  };
  // Keep the policy path project-relative on every platform. Show the
  // actual cwd-relative destination as well for a nested or linked catalog.
  const target = `.relavium/workflows/${draft.slug}.relavium.yaml`;
  const fields = [
    {
      name: 'Save',
      value:
        (destination.display === target ? '' : 'From this folder: ' + destination.display + '. ') +
        'Create one file if the name is available. No overwrite or run. Inspect with /workflows.' +
        (folders.length ? ' Create folders ' + folders.join(', ') + '.' : ''),
    },
    { name: 'Steps', value: list(nodes.map((n) => `${n.id} (${n.type})`)) },
    { name: 'Inputs', value: list((inputs ?? []).map((i) => `${i.name} (${i.type})`)) },
    { name: 'Tools', value: list(draft.tools) },
    { name: 'Models', value: list(draft.routes) },
    {
      name: 'Assumptions',
      value:
        'Manual launch requires separate confirmation. Check inputs and model access. Project data may reach the selected models.',
    },
    ...(draft.notices.length ? [{ name: 'Warnings', value: list(draft.notices) }] : []),
    { name: 'YAML', value: draft.content },
  ];
  return Object.freeze({
    kind: 'operation',
    target,
    fields: Object.freeze(fields.map((field) => Object.freeze(field))),
  });
}

export function createWorkflowAuthorDelegate(
  options: DraftHostOptions,
  saved?: (draft: SavedDraft) => void,
) {
  const prepare: PrepareWorkflow = (request) => {
    if (options.canSave?.() === false)
      return refused('Switch out of Plan mode to save a workflow.');
    try {
      const parsed = detectAndParse(
        request.yaml,
        '<author_workflow>',
        `${request.slug}.relavium.yaml`,
      );
      if (parsed.kind !== 'workflow')
        return refused('author_workflow needs a workflow document, not an agent definition.');
      const draft = draftFromParsed(parsed, true, options);
      if (draft.slug !== request.slug)
        return refused('The workflow id must equal the requested slug.');
      const destination = workflowReviewDestination(draft, options);
      const init = destination.parentIdentity
        ? undefined
        : prepareProjectInit(options.cwd, options.home, { repairCatalogs: true });
      const folders = init?.directories.map((path) => relative(options.cwd, path)) ?? [];
      const review = workflowReview(parsed, draft, destination, folders);
      let used = false;
      return {
        status: 'ready',
        review,
        publish: async (signal, current) => {
          if (used || review.fields.at(-1)?.value !== draft.content)
            return refused('Review the workflow again before saving.');
          used = true;
          const active = current
            ? {
                ...options,
                assertAdmitting: () => {
                  options.assertAdmitting?.();
                  if (!current()) throw new WorkflowReviewExpired();
                },
              }
            : options;
          return publishWorkflow(draft, destination, active, signal, init, saved);
        },
      };
    } catch (cause) {
      return refused(reasonOf(cause));
    }
  };
  const author = (
    request: AuthorWorkflowRequest,
    signal?: WorkflowAuthoringSignal,
  ): Promise<AuthorWorkflowResult> => {
    // Preserve validation feedback for direct callers without granting publication.
    if (signal?.aborted) return Promise.resolve(refused('The write was stopped.'));
    const prepared = prepare(request);
    return Promise.resolve(
      prepared.status === 'refused'
        ? prepared
        : refused('Interactive review is required before saving.'),
    );
  };
  return Object.assign(author, { prepare });
}

async function publishWorkflow(
  draft: ArtifactDraft,
  destination: DraftDestination,
  options: DraftHostOptions,
  signal: WorkflowAuthoringSignal,
  init?: PreparedProjectInit,
  onSaved?: (draft: SavedDraft) => void,
): Promise<AuthorWorkflowResult> {
  let saved: SavedDraft;
  try {
    saved = await saveDraft(draft, destination, options, abortFor(signal), init);
  } catch (cause) {
    // A native publication or cleanup failure is not a safe refusal: the file may exist. Preserve the
    // registry's `effect_needs_attention` classification so the turn stops and the operator is told to
    // inspect the destination before repeating the write.
    if (isEffectAttention(cause)) throw cause;
    if (cause instanceof WorkflowReviewExpired)
      return refused('Workflow approval expired. Review the workflow again before saving.');
    if (cause instanceof ProjectInitError && cause.reason === 'cleanup_incomplete')
      throw nativeWriteAttentionFailure(cause);
    // A catalog collision (including a different artifact kind) is
    // operator information. Do not return the shell's overwrite guidance.
    return refused('The workflow could not be saved. Review the destination in /workflows.');
  }
  onSaved?.(saved);
  return {
    status: 'saved',
    slug: saved.slug,
    path: saved.display,
    display: saved.display,
    note: `Saved ${saved.display}. Inspect with /workflows. Saving does not authorize a run.`,
  };
}

/**
 * A queue for model-requested runs. The tool only enqueues; the chat host drains it at the next safe boundary
 * (after the turn) and opens the ordinary launch view, where the operator confirms the run and supplies any
 * declared inputs or secrets. The model cannot start a run by itself.
 */
export interface WorkflowRunRequest {
  readonly workflow: string;
  readonly review: import('../workflows/catalog.js').WorkflowSelection & {
    readonly requireSandboxed: boolean;
  };
}

type SavedWorkflowRunRequest = Extract<RunWorkflowRequest, { readonly workflow: string }>;

export interface WorkflowRunQueue {
  readonly request: (
    request: SavedWorkflowRunRequest,
    signal?: WorkflowAuthoringSignal,
  ) => Promise<RunWorkflowResult>;
  readonly drain: () => readonly WorkflowRunRequest[];
  readonly clear: () => void;
}

export function createWorkflowRunQueue(
  select: (workflow: string) => Promise<WorkflowRunRequest['review'] | undefined>,
): WorkflowRunQueue {
  let generation = 0;
  const queued: WorkflowRunRequest[] = [];
  return {
    request: async (request, signal) => {
      const ticket = generation;
      const active = () => generation === ticket && !signal?.aborted;
      const review = active() ? await select(request.workflow) : undefined;
      if (!active()) return { status: 'refused', reason: 'The workflow request was cancelled.' };
      if (!review)
        return {
          status: 'refused',
          reason: 'This workflow cannot be queued. Ask the operator to review /workflows.',
        };
      // Two requests for the same workflow in one turn are one launch.
      const existing = queued.findIndex((entry) => entry.workflow === request.workflow);
      if (existing >= 0) queued.splice(existing, 1);
      if (queued.length >= 4)
        return Promise.resolve({
          status: 'refused',
          reason:
            'Too many workflow runs are already queued for this turn. Let the operator confirm or decline those first.',
        });
      queued.push({ workflow: request.workflow, review });
      return Promise.resolve({
        status: 'queued',
        workflow: request.workflow,
        note: 'Queued for review. The operator must provide inputs and confirm the launch.',
      });
    },
    drain: () => queued.splice(0, queued.length),
    clear: () => {
      generation++;
      queued.length = 0;
    },
  };
}
