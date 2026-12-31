import { z } from 'zod';
import { REASONING_EFFORTS } from './constants.js';
import { ownAnswerIssue } from './ask-answer.js';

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

/** Interpret references consistently on every host; a drive-relative path is not workspace-relative. */
export function isWorkspaceRelativeDelegationFile(file: string): boolean {
  const normalized = file.replaceAll('\\', '/');
  return (
    normalized.length > 0 &&
    !normalized.startsWith('/') &&
    !normalized.startsWith('~') &&
    !/^[A-Za-z]:/u.test(normalized) &&
    !normalized.includes('\0') &&
    !normalized.split('/').includes('..')
  );
}

const delegationFileReference = z
  .string()
  .min(1)
  .max(DELEGATION_FILE_REF_MAX_CHARS)
  .refine(isWorkspaceRelativeDelegationFile, 'Expected a workspace-relative file reference');

/** At most this many file references travel with one task. */
export const DELEGATION_MAX_FILE_REFS = 32;

/** A worker result is bounded before it is delivered to the parent model. */
export const DELEGATION_RESULT_MAX_CHARS = 32_000;

/**
 * How much of a worker result the host pastes into the parent's delivery turn. Smaller than the recorded result so
 * the frame, the task and the surrounding instructions still fit a request; the whole recorded text stays in
 * `/activity`.
 */
export const DELEGATION_DELIVERY_MAX_CHARS = 24_000;

/** A queued follow-up to a live worker is bounded like a chat message. */
export const DELEGATION_FOLLOW_UP_MAX_CHARS = 8_000;

/** How many follow-ups one worker may hold before the host refuses another. */
export const DELEGATION_MAX_PENDING = 8;

/** The default wall-clock bound on one worker. A child that ignores its abort is failed, never left "slow" forever. */
export const DELEGATION_WORKER_TIMEOUT_MS = 15 * 60_000;

/** An ephemeral specialist's operator-facing name. */
export const DELEGATION_NAME_MAX_CHARS = 64;

/** The role travels as labelled user data, separate from the specialist's system instructions. */
export const DELEGATION_ROLE_MAX_CHARS = 4_000;

/**
 * How many workers may run at once across one delegation tree. The maintained default is 20; `0` is
 * unlimited, and a repository layer may only lower the operator's value. The status tool's own input
 * bound stays at {@link DELEGATION_STATUS_MAX_IDS}, independent of the live ceiling.
 */
export const DELEGATION_DEFAULT_MAX_ACTIVE = 20;

/** The largest number of worker ids one `delegation_status` call may name. */
export const DELEGATION_STATUS_MAX_IDS = 256;

/** The default delegation depth: three worker levels below the root chat (root → w1 → w2 → w3). */
export const DELEGATION_DEFAULT_MAX_DEPTH = 3;

/** The fixed maximum delegation depth of the engine contract: three worker levels (root → w1 → w2 → w3). */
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
    files: z.array(delegationFileReference).max(DELEGATION_MAX_FILE_REFS).optional(),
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
/** A worker waiting on a question is still `running`; the snapshot's `question` says what it waits for. */
export type DelegationStatus = z.infer<typeof DelegationStatusSchema>;

/** Bounded launch policy. A grant describes eligibility before building the worker session. */
const workerTool = z.string().regex(/^[a-z][a-z0-9_]{0,63}$/u);
export const DelegationGrantSchema = z
  .object({
    selection: z.enum(['inherited', 'requested', 'catalog']),
    depth: z.number().int().min(1).max(DELEGATION_MAX_DEPTH),
    remainingDepth: z
      .number()
      .int()
      .min(0)
      .max(DELEGATION_MAX_DEPTH - 1),
    relay: z.boolean(),
    granted: z.array(workerTool).max(16),
    omitted: z
      .array(
        z
          .object({
            tool: workerTool,
            reason: z.enum(['depth', 'no_relay', 'not_granted', 'excluded', 'not_requested']),
          })
          .strict(),
      )
      .max(64),
    unknown: z.number().int().nonnegative(),
  })
  .strict()
  .superRefine(({ depth, remainingDepth, granted, omitted }, ctx) => {
    if (depth + remainingDepth > DELEGATION_MAX_DEPTH)
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['remainingDepth'],
        message: 'Grant exceeds the worker depth limit.',
      });
    const names = [...granted, ...omitted.map(({ tool }) => tool)];
    if (new Set(names).size !== names.length)
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['granted'],
        message: 'Each tool must appear exactly once across the grant and omissions.',
      });
  });
export type DelegationGrant = z.infer<typeof DelegationGrantSchema>;

/** A launch receipt: enough identity to inspect, wait for, steer or cancel the work by id. */
export const DelegationReceiptSchema = z
  .object({
    id: z.string().min(1),
    name: z.string().min(1).max(DELEGATION_NAME_MAX_CHARS),
    agentId: z.string().min(1),
    source: DelegationSourceSchema,
    grant: DelegationGrantSchema.optional(),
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

/** A structured refusal. A chat launch or control action records failure without throwing. */
export const DelegationRefusalSchema = z
  .object({
    status: z.literal('refused'),
    reason: z.string().min(1).max(500),
  })
  .strict();
export type DelegationRefusal = z.infer<typeof DelegationRefusalSchema>;

/**
 * One bounded entry of a worker's operator-only chat flow: the assistant text it produced, a tool call/result, a
 * relayed question and answer, or a host notice. Never model-facing (a `delegation_status` read does not carry it),
 * and never durable — it lives for the process and is bounded by the host.
 */
export const DelegationTranscriptEntrySchema = z
  .object({
    role: z.enum(['assistant', 'tool', 'tool_result', 'question', 'answer', 'notice', 'error']),
    text: z.string().max(4_000),
    toolId: z.string().min(1).max(64).optional(),
    ok: z.boolean().optional(),
  })
  .strict();
export type DelegationTranscriptEntry = z.infer<typeof DelegationTranscriptEntrySchema>;

export const DELEGATION_NOTE_MAX_CHARS = 280;

/** The model's bounded result for one delegation call. */
export const DelegationLaunchSchema = z.discriminatedUnion('status', [
  z
    .object({
      status: z.literal('accepted'),
      worker: DelegationReceiptSchema,
      note: z.string().max(DELEGATION_NOTE_MAX_CHARS),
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
    artifacts: z.array(delegationFileReference).max(DELEGATION_MAX_FILE_REFS).optional(),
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
  /** Host setting for an authorized live worker. Does not attest provider execution. */
  hostLaunchEffort: z.enum(REASONING_EFFORTS).optional(),
  endedAt: z.number().int().nonnegative().optional(),
  elapsedMs: z.number().int().nonnegative(),
  costMicrocents: z.number().int().nonnegative(),
  /** False for pending, incomplete or unpriced calls. Older activity did not retain this evidence. */
  costComplete: z.boolean().optional(),
  tokens: z
    .object({ input: z.number().int().nonnegative(), output: z.number().int().nonnegative() })
    .strict(),
  pendingMessages: z.number().int().nonnegative(),
  resultAvailable: z.boolean(),
  /** Present after the build when the child reports its actual wiring. */
  wiredTools: z.array(workerTool).max(16).optional(),
  /** The launch grant of this worker, never the full grant of the parent. */
  tools: z.array(z.string().min(1)).max(64).optional(),
  /** A fixed, secret-free sentence for a failed or stopped worker. */
  error: z.string().max(1_000).optional(),
  /** A question the worker asked and is waiting on, bounded for the activity row. The host relays the answer. */
  question: z.string().max(500).optional(),
  questionRevision: z.number().int().positive().safe().optional(),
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
    action: z.enum(['send', 'stop', 'answer', 'report']),
    assignmentRevision: z.number().int().positive().safe().optional(),
    reportRevision: z.number().int().positive().safe().optional(),
    deliverable: z.enum(['replacement', 'additional']).optional(),
    questionRevision: z.number().int().positive().safe().optional(),
    id: z.string().min(1),
    /**
     * Required for `send` and `answer`: `send` queues a labelled follow-up, `answer` resolves the worker's
     * pending question with the person's words. Rejected for `stop`. Never approval for a governed action.
     */
    message: z.string().min(1).max(DELEGATION_FOLLOW_UP_MAX_CHARS).optional(),
  })
  .strict()
  .superRefine((value, ctx) => {
    if (
      value.action === 'report'
        ? value.reportRevision === undefined || value.message !== undefined
        : value.reportRevision !== undefined
    )
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['reportRevision'],
        message: 'Only report takes a required report revision and no message.',
      });
    if (value.action !== 'send' && value.deliverable !== undefined)
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['deliverable'],
        message: 'Only send specifies replacement or additional work.',
      });
    if (value.action === 'send' && value.message === undefined)
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['message'],
        message: 'message is required for send',
      });
    if ((value.action === 'answer') !== (value.questionRevision !== undefined))
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['questionRevision'],
        message: 'Provide the pending question revision only when answering.',
      });
    if (value.action === 'answer' && value.message !== undefined && ownAnswerIssue(value.message))
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['message'],
        message: 'An answer requires one non-empty line of at most 500 code points.',
      });
    if (value.action === 'answer' && value.message === undefined)
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['message'],
        message: 'message is required for answer',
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
export const ModelInquirySchema = z
  .object({
    purpose: z.enum(['worker', 'workflow', 'authoring', 'synthesis']),
    tools: z.boolean(),
    inputTokens: z.number().int().positive().safe().optional(),
    effort: z.enum(REASONING_EFFORTS).optional(),
    query: z.string().trim().min(1).max(160).optional(),
    review: z.boolean().optional(),
  })
  .strict();
export type ModelInquiry = z.infer<typeof ModelInquirySchema>;
export const WorkerChoiceSchema = z
  .object({
    key: z.string().regex(/^(?:inherit|choice-[0-9a-f]{32})$/u),
    effort: z.enum(REASONING_EFFORTS).optional(),
  })
  .strict();
export type WorkerChoice = z.infer<typeof WorkerChoiceSchema>;

export const EphemeralAgentSpecSchema = z
  .object({
    /** ADR-0300. One authorized read in a fresh, non-continuable assignment. */
    single_read: z.boolean().optional(),
    choice: WorkerChoiceSchema.optional(),
    /** A short operator-facing name; the saved agent's id is derived from it. */
    name: z.string().min(1).max(DELEGATION_NAME_MAX_CHARS),
    /** The specialist’s focus, labelled as user-role data in the brief. */
    role: z.string().min(1).max(DELEGATION_ROLE_MAX_CHARS).optional(),
    /** The literal job, following {@link DelegatedTaskInputSchema}. */
    task: z.string().min(1).max(DELEGATION_TASK_MAX_CHARS),
    context: z.string().max(DELEGATION_CONTEXT_MAX_CHARS).optional(),
    files: z.array(delegationFileReference).max(DELEGATION_MAX_FILE_REFS).optional(),
    /** Requested tool ids; the host clamps them to the parent's grant and the read-only delegation floor. */
    tools: z.array(z.string().min(1).max(64)).max(32).optional(),
  })
  .strict()
  .refine(
    (spec) =>
      !spec.single_read || (spec.tools?.length === 1 && isDelegableReadTool(spec.tools[0] ?? '')),
    {
      message: 'single_read requires exactly one read-only tool',
    },
  );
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

/**
 * The delegation tools a child may receive when depth remains. `save_agent` is deliberately absent: it is a
 * reviewed filesystem write, and a child has no approval path of its own.
 */
export const DELEGATION_CHILD_TOOLS = Object.freeze([
  'list_agents',
  'invoke_agent',
  'delegate_task',
  'delegation_status',
  'delegation_control',
] as const);

/** Whether `id` is in the read-only delegation floor. */
export function isDelegableReadTool(id: string): boolean {
  return (DELEGABLE_READ_TOOLS as readonly string[]).includes(id);
}

/** Whether `id` is one of the delegation tools a child may be granted when it may still delegate. */
export function isDelegationChildTool(id: string): boolean {
  return (DELEGATION_CHILD_TOOLS as readonly string[]).includes(id);
}
