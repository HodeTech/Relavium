import { AuthoringError, detectAndParse, type ParsedAuthored } from '@relavium/authoring';
import {
  ToolDispatchError,
  type AuthorWorkflowRequest,
  type AuthorWorkflowResult,
  type RunWorkflowRequest,
  type RunWorkflowResult,
} from '@relavium/core';

import { CliError } from '../process/errors.js';
import { safeWorkflowIssueText } from './issue-text.js';
import {
  draftDestination,
  draftFromParsed,
  saveDraft,
  type DraftHostOptions,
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

function refused(reason: string): AuthorWorkflowResult {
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

export function createWorkflowAuthorDelegate(
  options: DraftHostOptions,
): (
  request: AuthorWorkflowRequest,
  signal?: WorkflowAuthoringSignal,
) => Promise<AuthorWorkflowResult> {
  return async (request, signal) => {
    if (options.canSave?.() === false)
      return refused('Switch out of Plan mode to save a workflow.');
    let parsed: ParsedAuthored;
    try {
      parsed = detectAndParse(request.yaml, '<author_workflow>', `${request.slug}.relavium.yaml`);
    } catch (cause) {
      return refused(reasonOf(cause));
    }
    if (parsed.kind !== 'workflow')
      return refused('author_workflow needs a workflow document, not an agent definition.');
    let draft: ReturnType<typeof draftFromParsed>;
    try {
      draft = draftFromParsed(parsed, true, options);
    } catch (cause) {
      return refused(reasonOf(cause));
    }
    if (draft.slug !== request.slug)
      return refused(
        `The workflow declares id '${draft.slug}', not '${request.slug}'. Use that slug or change the workflow id.`,
      );
    let saved: SavedDraft;
    try {
      const destination = draftDestination(draft, options);
      saved = await saveDraft(draft, destination, options, abortFor(signal));
    } catch (cause) {
      // A native publication or cleanup failure is not a safe refusal: the file may exist. Preserve the
      // registry's `effect_needs_attention` classification so the turn stops and the operator is told to
      // inspect the destination before repeating the write.
      if (isEffectAttention(cause)) throw cause;
      return refused(reasonOf(cause));
    }
    return {
      status: 'saved',
      slug: saved.slug,
      path: saved.display,
      display: saved.display,
      note: `Saved ${saved.display}. Request a run with run_workflow when it should run.`,
    };
  };
}

/**
 * A queue for model-requested runs. The tool only enqueues; the chat host drains it at the next safe boundary
 * (after the turn) and opens the ordinary launch view, where the operator confirms the run and supplies any
 * declared inputs or secrets. The model cannot start a run by itself.
 */
export interface WorkflowRunRequest {
  readonly workflow: string;
}

type SavedWorkflowRunRequest = Extract<RunWorkflowRequest, { readonly workflow: string }>;

export interface WorkflowRunQueue {
  readonly request: (request: SavedWorkflowRunRequest) => Promise<RunWorkflowResult>;
  readonly drain: () => readonly WorkflowRunRequest[];
  readonly clear: () => void;
}

export function createWorkflowRunQueue(): WorkflowRunQueue {
  const queued: WorkflowRunRequest[] = [];
  return {
    request: (request) => {
      // Two requests for the same workflow in one turn are one launch.
      const existing = queued.findIndex((entry) => entry.workflow === request.workflow);
      if (existing >= 0) queued.splice(existing, 1);
      if (queued.length >= 4)
        return Promise.resolve({
          status: 'refused',
          reason:
            'Too many workflow runs are already queued for this turn. Let the operator confirm or decline those first.',
        });
      queued.push({ workflow: request.workflow });
      return Promise.resolve({
        status: 'queued',
        workflow: request.workflow,
        note: 'Queued for the launch view. The run starts only after the operator confirms it there.',
      });
    },
    drain: () => queued.splice(0, queued.length),
    clear: () => {
      queued.length = 0;
    },
  };
}
