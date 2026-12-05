import { z } from 'zod';

/**
 * The standardized agent/workflow I/O contract for **delegated work** (Phase 2.6.N).
 *
 * A person or the main model asks one agent to do a bounded job. The contract is deliberately small and
 * data-shaped: a task, optional provenance-labelled context and literal file references in; a bounded result,
 * an explicit disposition, optional artifact references and an optional error out. The engine's `invoke_agent`
 * delegate, the CLI's delegation host and the `subworkflow` node (2.6.P) all target this one shape, so an
 * agent never has to be addressed with ad-hoc prompt engineering.
 *
 * The schema is the canonical home for the contract. Prose in `docs/reference/contracts/delegation-io.md`
 * cites it rather than restating field rules.
 */

/** A task is model/user text, not an instruction that can widen authority. */
export const DELEGATION_TASK_MAX_CHARS = 16_000;

/** Context is provenance-labelled data the worker may read; it can never change the worker's grant. */
export const DELEGATION_CONTEXT_MAX_CHARS = 8_000;

/** A literal file reference, relative to the worker's workspace. Never an absolute host path. */
export const DELEGATION_FILE_REF_MAX_CHARS = 4_096;

/** At most this many file references travel with one task. */
export const DELEGATION_MAX_FILE_REFS = 32;

/** A worker result is bounded before it is delivered to the parent model. */
export const DELEGATION_RESULT_MAX_CHARS = 32_000;

/** A queued follow-up to a live worker is bounded like a chat message. */
export const DELEGATION_FOLLOW_UP_MAX_CHARS = 8_000;

/** An ephemeral specialist's operator-facing name. */
export const DELEGATION_NAME_MAX_CHARS = 64;

/** The role text becomes the specialist's system-prompt body, so it is bounded tightly. */
export const DELEGATION_ROLE_MAX_CHARS = 4_000;

/** How many workers may run at once beside one parent turn (the 2.6.N configurable ceiling, default 5). */
export const DELEGATION_MAX_ACTIVE = 5;

/** The fixed maximum delegation depth of the engine contract (parent → child → grandchild). */
export const DELEGATION_MAX_DEPTH = 3;

/** The standardized input to one delegated agent or workflow. */
export const DelegatedTaskInputSchema = z
  .object({
    /** The literal job. It is framed as user-role data, never as an instruction that can widen a grant. */
    task: z.string().min(1).max(DELEGATION_TASK_MAX_CHARS),
    /**
     * Optional context the parent already holds (a diff summary, a requirement list, a review brief). It is
     * labelled with its provenance and treated as data by the worker.
     */
    context: z.string().max(DELEGATION_CONTEXT_MAX_CHARS).optional(),
    /**
     * Optional literal, workspace-relative paths the worker may need. The worker still reads each file through
     * its own fs jail; a reference grants no authority.
     */
    files: z
      .array(z.string().min(1).max(DELEGATION_FILE_REF_MAX_CHARS))
      .max(DELEGATION_MAX_FILE_REFS)
      .optional(),
  })
  .strict();
export type DelegatedTaskInput = z.infer<typeof DelegatedTaskInputSchema>;

/** Where a delegated definition came from. */
export const DelegationSourceSchema = z.enum(['catalog', 'ephemeral']);
export type DelegationSource = z.infer<typeof DelegationSourceSchema>;

/**
 * A worker's state. `completed` carries a result; `failed` carries an error; `stopped` means the operator or
 * parent cancelled it. `starting`/`running` are live; `idle` is a worker whose last turn settled but which is
 * kept for a follow-up (only reachable through `send`).
 */
export const DelegationStatusSchema = z.enum([
  'starting',
  'running',
  'idle',
  'completed',
  'failed',
  'stopped',
]);
export type DelegationStatus = z.infer<typeof DelegationStatusSchema>;

/** A launch receipt: enough identity to inspect, wait for, steer or cancel the work by id. */
export const DelegationReceiptSchema = z
  .object({
    id: z.string().min(1),
    name: z.string().min(1).max(DELEGATION_NAME_MAX_CHARS),
    agentId: z.string().min(1),
    source: DelegationSourceSchema,
    status: z.enum(['starting', 'running']),
    /** A bounded display copy; the full task never leaves the host in a receipt. */
    task: z.string().max(280),
    startedAt: z.number().int().nonnegative(),
  })
  .strict();
export type DelegationReceipt = z.infer<typeof DelegationReceiptSchema>;

/** One catalog agent the main model may address through `invoke_agent`. */
export const DelegatedAgentSummarySchema = z
  .object({
    id: z.string().min(1).max(64),
    name: z.string().min(1).max(200).optional(),
    description: z.string().max(500).optional(),
    tools: z.array(z.string().min(1).max(64)).max(64),
  })
  .strict();
export type DelegatedAgentSummary = z.infer<typeof DelegatedAgentSummarySchema>;

/** A host refusal of a delegation request. It is a normal tool result, not a tool failure. */
export const DelegationRefusalSchema = z
  .object({
    status: z.literal('refused'),
    reason: z.string().min(1).max(500),
  })
  .strict();
export type DelegationRefusal = z.infer<typeof DelegationRefusalSchema>;

/** The model's bounded result for one delegation call. */
export const DelegationLaunchSchema = z.discriminatedUnion('status', [
  z
    .object({
      status: z.literal('accepted'),
      worker: DelegationReceiptSchema,
      note: z.string().max(280),
    })
    .strict(),
  DelegationRefusalSchema,
]);
export type DelegationLaunch = z.infer<typeof DelegationLaunchSchema>;

/** The standardized output of one delegated agent turn or workflow run. */
export const DelegatedTaskOutputSchema = z
  .object({
    status: z.enum(['completed', 'failed', 'stopped']),
    /** Bounded, provenance-labelled result text. */
    result: z.string().max(DELEGATION_RESULT_MAX_CHARS).optional(),
    /** Workspace-relative artifact references the parent may inspect; never a private host path. */
    artifacts: z
      .array(z.string().min(1).max(DELEGATION_FILE_REF_MAX_CHARS))
      .max(DELEGATION_MAX_FILE_REFS)
      .optional(),
    error: z
      .object({
        code: z.string().min(1).max(64),
        message: z.string().min(1).max(1_000),
      })
      .strict()
      .optional(),
  })
  .strict();
export type DelegatedTaskOutput = z.infer<typeof DelegatedTaskOutputSchema>;

/** A live or settled worker, as `/activity` and `delegation_status` read it. */
export const DelegationSnapshotSchema = DelegationReceiptSchema.extend({
  status: DelegationStatusSchema,
  endedAt: z.number().int().nonnegative().optional(),
  elapsedMs: z.number().int().nonnegative(),
  costMicrocents: z.number().int().nonnegative(),
  tokens: z
    .object({ input: z.number().int().nonnegative(), output: z.number().int().nonnegative() })
    .strict(),
  pendingMessages: z.number().int().nonnegative(),
  resultAvailable: z.boolean(),
  /** The name of every tool this worker may use, for the activity detail; never the full grant of the parent. */
  tools: z.array(z.string().min(1)).max(64).optional(),
  /** A fixed, secret-free sentence for a failed or stopped worker. */
  error: z.string().max(1_000).optional(),
}).strict();
export type DelegationSnapshot = z.infer<typeof DelegationSnapshotSchema>;

/** `delegation_status`, `delegation_control` and the host's result read. */
export const DelegationResultSchema = z.union([
  z
    .object({
      status: z.literal('ok'),
      worker: DelegationSnapshotSchema,
      result: z.string().max(DELEGATION_RESULT_MAX_CHARS).optional(),
      truncated: z.boolean().optional(),
    })
    .strict(),
  DelegationRefusalSchema,
]);
export type DelegationResult = z.infer<typeof DelegationResultSchema>;

/** Where an ephemeral specialist may be saved. The project catalog is a reviewed write; the library is personal. */
export const DelegationSaveDestinationSchema = z.enum(['project', 'library']);
export type DelegationSaveDestination = z.infer<typeof DelegationSaveDestinationSchema>;

/** The reviewed result of `save_agent`. */
export const DelegationSaveResultSchema = z.union([
  z
    .object({
      status: z.literal('saved'),
      destination: DelegationSaveDestinationSchema,
      /** A project-relative or library-relative label; never an absolute host path. */
      path: z.string().min(1).max(1_000),
    })
    .strict(),
  DelegationRefusalSchema,
]);
export type DelegationSaveResult = z.infer<typeof DelegationSaveResultSchema>;

/** The control actions the main model may take on a worker. */
export const DelegationControlSchema = z
  .object({
    action: z.enum(['send', 'stop']),
    id: z.string().min(1),
    /** Required for `send`; rejected for `stop`. Delivered as a labelled follow-up, never as approval. */
    message: z.string().min(1).max(DELEGATION_FOLLOW_UP_MAX_CHARS).optional(),
  })
  .strict()
  .superRefine((value, ctx) => {
    if (value.action === 'send' && value.message === undefined)
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['message'],
        message: 'message is required for send',
      });
    if (value.action === 'stop' && value.message !== undefined)
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['message'],
        message: 'message is not used by stop',
      });
  });
export type DelegationControl = z.infer<typeof DelegationControlSchema>;

/** What the model proposes for a one-off specialist. Every field is data; none can widen the parent's authority. */
export const EphemeralAgentSpecSchema = z
  .object({
    /** A short operator-facing name; the saved agent's id is derived from it. */
    name: z.string().min(1).max(DELEGATION_NAME_MAX_CHARS),
    /** The role or focus the specialist should take. It becomes a bounded system-prompt body. */
    role: z.string().min(1).max(DELEGATION_ROLE_MAX_CHARS).optional(),
    /** The literal job, following {@link DelegatedTaskInputSchema}. */
    task: z.string().min(1).max(DELEGATION_TASK_MAX_CHARS),
    context: z.string().max(DELEGATION_CONTEXT_MAX_CHARS).optional(),
    files: z
      .array(z.string().min(1).max(DELEGATION_FILE_REF_MAX_CHARS))
      .max(DELEGATION_MAX_FILE_REFS)
      .optional(),
    /** Requested tool ids; the host clamps them to the parent's grant and the read-only delegation floor. */
    tools: z.array(z.string().min(1).max(64)).max(32).optional(),
  })
  .strict();
export type EphemeralAgentSpec = z.infer<typeof EphemeralAgentSpecSchema>;

/** The closed set of tools a delegated worker may use before a dedicated consent design exists (2.6.N). */
export const DELEGABLE_READ_TOOLS = Object.freeze([
  'read_file',
  'list_directory',
  'find_files',
  'search_files',
  'git_inspect',
  'git_status',
] as const);

/** Whether `id` is in the read-only delegation floor. */
export function isDelegableReadTool(id: string): boolean {
  return (DELEGABLE_READ_TOOLS as readonly string[]).includes(id);
}
