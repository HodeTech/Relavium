import {
  AdaptiveOperationSchema,
  REASONING_EFFORTS,
  type AdaptiveOperation,
  type AdaptiveObservation,
} from '@relavium/shared';
import { z } from 'zod';
import type { ToolDef as LlmToolDef } from '@relavium/llm';
import type { ToolDef, ToolDispatchContext } from './types.js';

export interface AdaptiveReply {
  readonly status: 'ok' | 'refused';
  readonly reason?: string;
  readonly observation?: AdaptiveObservation;
  readonly information?: unknown;
}

/** Bound by the host that owns the foreground turn. Capture once per
 * turn. Holding a tool result or guessing a run ID confers no rights. */
export interface AdaptiveWorkflowHost {
  readonly run: (
    op: AdaptiveOperation,
    signal: ToolDispatchContext['signal'],
  ) => Promise<AdaptiveReply>;
  readonly started?: boolean;
  readonly finalRole?: 'required' | 'excluded' | 'optional';
  readonly linked?: boolean;
  readonly open?: () => boolean;
  readonly previewOnly: boolean;
  readonly attempts: AdaptiveAttemptGuard;
}
export interface AdaptiveAttemptGuard {
  /** Completed, authorized exchanges on this job only. No tool or system messages. */
  readonly history?: readonly { readonly assignment: string; readonly response: string }[];
  /** A live root can invalidate tool rounds after its last observation.
   * Rebuild from the original user request before measuring the next round. */
  readonly resetPlanner?: () => Promise<boolean>;
  /** Pause at a safe request boundary before committing resources. */
  readonly ready?: () => Promise<void>;
  /** A pause may have begun and ended since the last source check. */
  readonly needsRecheck?: () => boolean;
  /** Exact tool observations in a planner request confirmed by the provider. */
  readonly confirmed?: (results: readonly unknown[]) => void;
  readonly invoked?: () => void;
  /** Called before money admission, including every fallback and retry. */
  readonly reserve: (
    logical: object,
    provider: string,
    model: string,
    effort: string | undefined,
  ) => boolean;
  /** Must be rechecked after asynchronous work at actual dispatch. */
  readonly current: () => boolean;
}
const text = { type: 'string' };
const id = { type: 'string', pattern: '^[a-z][a-z0-9_-]{0,39}$' };
const list = (items: object, maxItems = 16, minItems = 0) => ({
  type: 'array',
  items,
  maxItems,
  minItems,
});
const shape = (properties: Record<string, unknown>, required = Object.keys(properties)) => ({
  type: 'object',
  properties,
  required,
  additionalProperties: false,
});
export const modelInquiryParameters = (project: boolean) => ({
  type: 'object',
  description:
    'Only with view models. List connected, permitted choices locally before delegation.',
  properties: {
    purpose: {
      type: 'string',
      enum: project ? ['workflow', 'synthesis'] : ['worker', 'workflow', 'authoring', 'synthesis'],
      description: 'Role of this choice. No cross-role reuse.',
    },
    tools: {
      type: 'boolean',
      description: 'Whether the job needs tools. The actual grant is checked separately.',
    },
    effort: {
      type: 'string',
      enum: [...REASONING_EFFORTS],
      description: 'A required effort tier.',
    },
    inputTokens: {
      type: 'integer',
      minimum: 1,
      description: 'Estimate of input for preliminary filtering.',
    },
    query: {
      type: 'string',
      minLength: 1,
      maxLength: 160,
      description: 'Filter by public model label.',
    },
    review: {
      type: 'boolean',
      description: 'Ask the person to review additional models and permitted uses.',
    },
  },
  required: ['purpose', 'tools'],
  additionalProperties: false,
});
const discovery = {
  description:
    'List eligible project models first. Use view models, purpose workflow with tools true or synthesis with tools false. Request review for additional choices. Respect required recipients.',
  llmVisibleParams: shape(
    {
      view: { type: 'string', enum: ['models'] },
      inquiry: modelInquiryParameters(true),
      page: { type: 'integer', minimum: 1 },
    },
    ['view', 'inquiry'],
  ),
};
const integer = { type: 'integer', minimum: 1 };
const choice = shape(
  {
    key: { type: 'string', description: 'inherit or a current reviewed reference for this role' },
    effort: { type: 'string', enum: REASONING_EFFORTS },
  },
  ['key'],
);
const assignment = {
  instruction: text,
  reason: text,
  choice,
  inputs: list(
    shape({
      id,
      kind: { type: 'string', enum: ['file', 'directory'] },
      path: { type: 'string', description: 'Project-relative. Use . for the workspace.' },
    }),
    16,
    1,
  ),
  tools: list(
    { type: 'string', enum: ['list_directory', 'read_file', 'find_files', 'search_files'] },
    4,
    1,
  ),
};
const task = shape(
  {
    ...assignment,
    id,
    role: { type: 'string', enum: ['review', 'verify'] },
    dependsOn: list(id),
    covers: {
      ...list(id),
      description: 'Copy exact IDs from information.requiredIds. File paths belong in inputs.',
    },
    optional: { type: 'boolean' },
    continueFrom: shape({ id, attempt: integer }),
  },
  [...Object.keys(assignment), 'id', 'role', 'dependsOn', 'covers'],
);
const plan = (role: AdaptiveWorkflowHost['finalRole']) =>
  shape(
    {
      goal: text,
      required: {
        ...list(shape({ id, deliverable: text }), 14, 1),
        description:
          'Review outcomes beyond discovery. Give each deliverable a short lowercase ID for task covers.',
      },
      scout: shape(assignment),
      reviewers: list(choice, 8, 1),
      ...(role === 'excluded' ? {} : { synthesis: choice }),
    },
    ['goal', 'required', 'scout', 'reviewers', ...(role === 'required' ? ['synthesis'] : [])],
  );
const fields = {
  action: {
    type: 'string',
    enum: AdaptiveOperationSchema.options.map((item) => item.shape.action.value),
  },
  operation: { ...id, description: 'A new ID on each call, e.g. wait1, wait2, split.' },
  run: { ...text, description: 'Copy the active run ID exactly.' },
  base: { ...integer, description: 'Required except lookup. Copy the current revision.' },
  page: { type: 'integer', minimum: 1, maximum: 4 },
  tasks: list(task, 14, 1),
  reason: text,
  id,
  attempt: integer,
  question: id,
  answer: text,
  instruction: text,
  omissions: list(text, 30),
  after: { type: 'integer', minimum: 0 },
  waitMs: { type: 'integer', minimum: 0, maximum: 300000 },
};

const schema = z.object({ adaptive: AdaptiveOperationSchema }).strict();

export const linkedWorkflowAction = (action: string) =>
  ['follow', 'observe', 'stop', 'answer', 'skip', 'pause', 'resume'].includes(action);

const openingActions = Object.freeze(['start', 'preview']);
const activeActions = Object.freeze(
  fields.action.enum.filter((action) => action !== 'follow' && !openingActions.includes(action)),
);

function variant(
  preview: boolean,
  linked = false,
  role?: AdaptiveWorkflowHost['finalRole'],
): ToolDef {
  const properties = preview
    ? { action: { type: 'string', enum: ['preview'] }, operation: id, plan: plan(role) }
    : {
        ...(linked
          ? {
              operation: { ...id, description: 'Use a fresh ID for this follow-up action.' },
              run: fields.run,
              base: { ...integer, description: 'Copy the current revision after follow.' },
              after: fields.after,
              waitMs: fields.waitMs,
              id: fields.id,
              attempt: fields.attempt,
              question: fields.question,
              answer: fields.answer,
            }
          : fields),
        action: {
          type: 'string',
          enum: linked ? fields.action.enum.filter(linkedWorkflowAction) : activeActions,
        },
      };

  const workflowDescription = () => {
    if (linked)
      return 'The user selected an exact workflow reviewer for one follow-up. Call run_workflow once with adaptive {action: "follow", operation: "begin"}. The host supplies the instruction and original scope. Only continuation includes earlier conversation. An independent reviewer starts fresh. Use observe with run, base, after and a fresh operation ID. No other jobs or join.';
    if (preview)
      return 'Preview only when requested. For quotations, pasted transcripts and examples answer directly. Never claim execution.';
    return [
      'The project is running. No plan field. Use a unique operation ID for every call, including observe. Include run and base from observation.run and observation.revision except on lookup. Lookup accepts ONLY action, operation and page (1 to 4). Use it only to recover task IDs without reading reports. For a failed scout, check the reason before proposing repair. Stop if repair is declined.',
      'While jobs run, copy information.observe as the next run_workflow arguments. A text reply interrupts unfinished jobs. Observe with after=sequence and waitMs. If moreReports, observe again. Revise with reason and tasks only in addition to action, operation, run and base. Each task must depend on scout or an earlier job, cover required IDs and name distinct inputs. A continuation adds continueFrom and depends on that job. A new reviewer or effort needs approval.',
      'Answer or skip with id, attempt, question and, for answer, answer text. Repair a confirmed failure or stale task with id, attempt, reason and instruction. Pause, resume or stop (optional id). Join with omissions=[] or reviewed gap IDs. Report optionalOmissions separately. Costs are in microcents. Incomplete amounts are not totals. Wait for completion. Never silently rerun work.',
    ].join(' ');
  };
  return {
    id: 'run_workflow',
    source: 'builtin',
    requiresDelegate: 'runWorkflow',
    policy: { fsScoped: false, spawnsProcess: false, requiresGateApproval: false },
    description: workflowDescription(),
    llmVisibleParams: shape({
      adaptive: shape(
        properties,
        preview ? ['action', 'operation', 'plan'] : ['action', 'operation'],
      ),
    }),
    parseArgs: (raw) => schema.parse(raw),
    displaySummary: () => (preview ? 'Workflow preview' : 'Workflow decision'),
    dispatch: (args, _host, ctx) => {
      const { adaptive } = schema.parse(args);
      const live = ctx.adaptive;
      const actionUnavailable = (started: boolean) => {
        if (linked) return !linkedWorkflowAction(adaptive.action);
        if (preview) return adaptive.action !== 'preview';
        return !(started ? activeActions : openingActions).includes(adaptive.action);
      };
      if (
        !live ||
        !!live.linked !== linked ||
        live.previewOnly !== preview ||
        actionUnavailable(!!live.started)
      )
        return Promise.resolve({ status: 'refused', reason: 'Use the current workflow scope.' });
      return live.run(adaptive, ctx.signal);
    },
  };
}
const preview = {
  optional: variant(true),
  required: variant(true, false, 'required'),
  excluded: variant(true, false, 'excluded'),
};
const active = variant(false);
const linked = variant(false, true);
const opening = (role: AdaptiveWorkflowHost['finalRole']) => ({
  ...active,
  description:
    'Start or preview with a complete plan. Pass one adaptive object, not encoded text. List the project before defining reviews. Required coverage and reviewer choices cannot be empty.',
  llmVisibleParams: shape({
    adaptive: shape({
      action: { type: 'string', enum: openingActions },
      operation: id,
      plan: plan(role),
    }),
  }),
});

// Keep the same tool identity and validator throughout. Only change the
// model-visible fields after actual host admission and before quoting.
export function activeWorkflowTools(tools: readonly LlmToolDef[]): LlmToolDef[] {
  return tools.map((tool) =>
    tool.name === 'run_workflow'
      ? {
          ...tool,
          description: active.description,
          parameters: active.llmVisibleParams,
        }
      : tool,
  );
}

export function workflowVariant(def: ToolDef, live: AdaptiveWorkflowHost | undefined): ToolDef {
  if (!live || def.source !== 'builtin') return def;
  if (def.id === 'delegation_status') return { ...def, ...discovery };
  if (def.id !== 'run_workflow') return def;
  if (live.previewOnly) return preview[live.finalRole ?? 'optional'];
  if (live.linked) return linked;
  return live.started ? active : opening(live.finalRole);
}
