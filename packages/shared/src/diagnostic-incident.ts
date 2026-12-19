import { z } from 'zod';
import { utf8ByteLength } from './bytes.js';

/**
 * ADR-0234. The only fact a producer can submit is an entry in this
 * vocabulary, optionally with closed evidence. The site fixes all
 * wording, including the layer and severity. A log cannot supply copy.
 */
export const DIAGNOSTIC_SITES = {
  configuration_invalid: [
    'error',
    'CLI',
    'Read configuration',
    'Configuration unavailable or invalid.',
  ],
  configuration_unsaved: ['error', 'CLI', 'Save configuration', 'The settings change failed.'],
  configuration_uncertain: [
    'warn',
    'CLI',
    'Publish configuration',
    'Settings were written but disk sync is unconfirmed.',
  ],
  auto_consent_unreadable: [
    'warn',
    'CLI',
    'Check Auto consent',
    'Auto permission could not be verified.',
  ],
  approvals_unreadable: [
    'warn',
    'CLI',
    'Read approvals',
    'The approval history could not be loaded.',
  ],
  budget_unverified: [
    'error',
    'Budget',
    'Check limit',
    'The chat limit could not be verified. No message was sent.',
  ],
  budget_usage_unverified: [
    'error',
    'Budget',
    'Check usage',
    'The saved usage could not be verified. No message was sent.',
  ],
  invocation_refused: ['error', 'CLI', 'Start command', 'The command could not start.'],
  scan_incomplete: [
    'warn',
    'Authoring',
    'Check snapshot',
    'The authored content check was incomplete. Review it before running or sharing.',
  ],
  snapshot_review: [
    'warn',
    'Authoring',
    'Check snapshot',
    'Review literals in the authored content before running or sharing.',
  ],
  authoring_advisory: [
    'warn',
    'Authoring',
    'Review definition',
    'Review the advisory before using this definition.',
  ],
  validation_failed: ['error', 'Authoring', 'Validate', 'Validation failed.'],
  command_failed: ['error', 'CLI', 'Run command', 'The command did not complete.'],
  renderer_failed: ['error', 'Terminal', 'Display', 'The terminal could not display the result.'],
  output_failed: [
    'error',
    'Terminal',
    'Write output',
    'Output delivery failed. Check existing work before repeating it.',
  ],
  background_failed: ['error', 'Runtime', 'Background task', 'Background work failed.'],
  runtime_warning: ['warn', 'Runtime', 'Process warning', 'Node reported a warning.'],
  cleanup_failed: ['warn', 'Runtime', 'Cleanup', 'Cleanup could not be confirmed.'],
  process_fatal: ['fatal', 'Runtime', 'Terminate', 'A process failure required termination.'],
  tool_invalid: ['error', 'Tools', 'Validate input', 'Tool arguments could not be accepted.'],
  tool_failed: ['error', 'Tools', 'Invoke', 'The tool returned an error.'],
  tool_unavailable: ['error', 'Tools', 'Resolve', 'A requested capability was unavailable.'],
  access_failed: [
    'error',
    'Tools',
    'Check access',
    'The operation could not access a required resource.',
  ],
  write_uncertain: [
    'error',
    'Files',
    'Publish',
    'Check the destination before repeating the write.',
  ],
  sandbox_failed: ['error', 'Commands', 'Start', 'Command execution could not be established.'],
  mcp_failed: ['error', 'MCP', 'Connect', 'The MCP connection failed.'],
  mcp_consent_unreadable: [
    'warn',
    'MCP',
    'Read approvals',
    'Local program approvals could not be read.',
  ],
  mcp_consent_unconfirmed: [
    'error',
    'MCP',
    'Save approval change',
    'The change to local program approval could not be confirmed.',
  ],
  instruction_approvals_unreadable: [
    'warn',
    'Instructions',
    'Read approvals',
    'Saved instruction approvals could not be read.',
  ],
  instruction_approvals_full: [
    'warn',
    'Instructions',
    'Save approval',
    'The instruction approval log is full.',
  ],
  instruction_approval_unconfirmed: [
    'warn',
    'Instructions',
    'Save approval change',
    'An instruction approval change could not be confirmed.',
  ],
  mcp_partial: ['warn', 'MCP', 'Discover', 'Only part of the tool inventory was available.'],
  network_failed: ['error', 'Web', 'Request', 'The requested resource could not be read.'],
  credential_failed: ['error', 'Keychain', 'Access', 'The credential could not be verified.'],
  approval_missing: ['error', 'Tools', 'Approve', 'No approval handler was available.'],
  approval_failed: ['error', 'Tools', 'Approve', 'The approval handler failed.'],
  command_attention: [
    'error',
    'Commands',
    'Settle',
    'Check workspace changes and cleanup before repeating.',
  ],
  command_timeout: [
    'error',
    'Commands',
    'Execute',
    'The command timed out. Check for effects before retrying.',
  ],
  effect_conflict: ['error', 'Tools', 'Reserve', 'An existing attempt already owns this effect.'],
  effect_unrecorded: [
    'error',
    'Tools',
    'Settle',
    'The effect completed but its record could not be saved. Do not repeat it.',
  ],
  effect_uncertain: [
    'error',
    'Tools',
    'Settle',
    'Verify the effect before repeating the operation.',
  ],
  provider_preparation: ['error', 'Provider', 'Prepare', 'The request could not be prepared.'],
  provider_overloaded: ['error', 'Provider', 'Attempt', 'The provider was overloaded.'],
  provider_timeout: ['error', 'Provider', 'Attempt', 'The provider request timed out.'],
  provider_transport: ['error', 'Provider', 'Attempt', 'The connection failed.'],
  provider_protocol: [
    'error',
    'Provider',
    'Attempt',
    'The response did not follow the expected protocol.',
  ],
  provider_context: ['error', 'Provider', 'Attempt', 'The context limit was exceeded.'],
  provider_request: ['error', 'Provider', 'Attempt', 'The provider could not accept the request.'],
  provider_filter: ['error', 'Provider', 'Attempt', 'The provider filtered the request or reply.'],
  provider_failed: ['error', 'Provider', 'Attempt', 'A provider attempt failed.'],
  provider_recovered: [
    'warn',
    'Provider',
    'Attempt',
    'A later attempt in this operation succeeded. Earlier delivery may still need verification.',
  ],
  provider_refused: ['error', 'Provider', 'Authenticate', 'The provider refused access.'],
  provider_limited: ['error', 'Provider', 'Attempt', 'The provider limited the request.'],
  delivery_unknown: [
    'error',
    'Provider',
    'Deliver',
    'Check the provider before repeating the operation.',
  ],
  receipt_late: ['warn', 'Accounting', 'Reconcile', 'Evidence arrived after the initial result.'],
  usage_unknown: ['warn', 'Accounting', 'Account', 'Usage could not be established.'],
  catalog_stale: [
    'warn',
    'Catalog',
    'Refresh',
    'The refresh failed. Local catalog data remains in use.',
  ],
  discovery_failed: [
    'error',
    'Provider',
    'List models',
    'The account inventory could not be confirmed.',
  ],
  reviewer_failed: ['error', 'Review', 'Evaluate', 'A review could not complete.'],
  worker_failed: ['error', 'Delegation', 'Child task', 'A child task failed.'],
  child_report_clipped: [
    'warn',
    'Delegation',
    'Report',
    'The delivered child report was shortened.',
  ],
  child_response_interrupted: [
    'warn',
    'Delegation',
    'Report',
    'The parent response was interrupted.',
  ],
  child_frame_missing: [
    'warn',
    'Delegation',
    'Report',
    'The parent could not retain the report frame.',
  ],
  child_report_unknown: [
    'error',
    'Delegation',
    'Report',
    'Delivery of the child report is unconfirmed.',
  ],
  child_report_failed: ['error', 'Delegation', 'Report', 'A child result could not be delivered.'],
  node_retry: ['warn', 'Workflow', 'Retry', 'A node failed and a retry was scheduled.'],
  node_failed: ['error', 'Workflow', 'Node', 'A workflow node failed.'],
  run_failed: ['error', 'Workflow', 'Finish', 'The workflow failed.'],
  receipt_uncertain: [
    'error',
    'Accounting',
    'Save usage',
    'Usage may be missing. Check the account before retrying.',
  ],
  run_fenced: [
    'error',
    'Workflow',
    'Ownership',
    'Another command owns this run. Check its status before continuing.',
  ],
  terminal_uncertain: [
    'error',
    'Workflow',
    'Save result',
    'The final result may be missing from history.',
  ],
  catalog_unavailable: [
    'error',
    'Catalog',
    'Use catalog',
    'A verified catalog was unavailable for this operation.',
  ],
  media_status_unavailable: [
    'warn',
    'Media',
    'Check files',
    'The detached run could not confirm media status.',
  ],
  cleanup_pending: ['warn', 'Runtime', 'Wait for cleanup', 'Cleanup is still pending.'],
  run_timeout: ['error', 'Workflow', 'Run', 'The workflow reached its deadline.'],
  effort_withheld: [
    'warn',
    'Model',
    'Apply effort',
    'The requested reasoning effort could not be applied. Check the selected model and output limit.',
  ],
  budget_unpriced: [
    'warn',
    'Budget',
    'Monitor',
    'The cost cap could not apply because pricing was unavailable.',
  ],
  budget_warning: ['warn', 'Budget', 'Monitor', 'A budget warning threshold was reached.'],
  budget_exhausted: ['error', 'Budget', 'Continue', 'The budget stopped this operation.'],
  turn_failed: ['error', 'Chat', 'Turn', 'The chat turn failed.'],
  compaction_failed: ['warn', 'Chat', 'Compact', 'The context could not be compacted.'],
  checkpoint_deferred: [
    'warn',
    'Storage',
    'Checkpoint',
    'A database checkpoint is waiting for readers.',
  ],
  mcp_returned_error: [
    'error',
    'MCP',
    'Invoke',
    'The server reported an unsuccessful tool result.',
  ],
  storage_failed: [
    'error',
    'Storage',
    'Access',
    'The local store could not complete an operation.',
  ],
  history_refresh_failed: [
    'warn',
    'History',
    'Refresh',
    'A change was saved but the updated history could not be verified.',
  ],
  history_partial: ['warn', 'History', 'Read', 'Part of the history could not be read.'],
  persistence_failed: ['error', 'History', 'Save', 'The result may be missing from saved history.'],
  media_cleanup_failed: ['warn', 'Media', 'Cleanup', 'The media cleanup did not complete.'],
  recovery_failed: ['error', 'Recovery', 'Resume', 'Saved work could not be recovered.'],
  unknown_failure: ['error', 'Runtime', 'Handle failure', 'The reason could not be classified.'],
} as const satisfies Record<string, readonly ['warn' | 'error' | 'fatal', string, string, string]>;
export type DiagnosticSite = keyof typeof DIAGNOSTIC_SITES;
const count = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER);
const evidence = {
  site: z.custom<DiagnosticSite>(
    (value) => typeof value === 'string' && Object.hasOwn(DIAGNOSTIC_SITES, value),
  ),
  stream: count.positive().optional(),
  sequence: count.optional(),
  event: z
    .enum([
      'agent:tool_result',
      'node:failed',
      'node:retrying',
      'run:dispatch_blocked',
      'run:failed',
      'run:timeout',
      'budget:warning',
      'cost:attempt_settled',
      'cost:usage_disposition',
      'session:turn_completed',
      'session:compaction_failed',
      'session:compaction_budget_refused',
    ])
    .optional(),
  operation: count.positive().optional(),
  occurrence: count.positive().optional(),
  attempt: count.positive().optional(),
  stage: z
    .enum(['admission', 'generation', 'tools', 'correction', 'validation', 'settlement', 'cleanup'])
    .optional(),
  delivery: z.enum(['not_sent', 'sent', 'refused', 'received', 'partial', 'unknown']).optional(),
  recovery: z.enum(['retrying', 'continued', 'stopped', 'unknown']).optional(),
};
const fact = z.object(evidence).strict();
export type DiagnosticFact = z.infer<typeof fact>;
const record = z
  .object({
    version: z.literal(1),
    utc: z
      .string()
      .regex(/^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}Z$/u)
      .refine((value) => {
        const time = Date.parse(value);
        return (
          Number.isFinite(time) && new Date(time).toISOString() === value.slice(0, -1) + '.000Z'
        );
      }),
    order: count.positive(),
    product: z.string().regex(/^(?:[0-9]{1,4}\.){2}[0-9]{1,4}(?:-dev)?$/u),
    platform: z.enum(['darwin', 'linux', 'win32', 'other']),
    node: count.min(1).max(255),
    ...evidence,
  })
  .strict();
export type DiagnosticRecord = z.infer<typeof record>;
export const MAX_DIAGNOSTIC_LINE_BYTES = 1024;

/** Check a flat, private DTO only. This is never an exception classifier.
 * Copy ordinary scalar data properties before any schema or encoder runs.
 * Unknown keys (including hidden or symbol keys) reject the whole row. */
function scalarCopy(input: unknown, shape: object) {
  if (!input || typeof input !== 'object' || Object.getPrototypeOf(input) !== Object.prototype)
    return;
  const fields = Reflect.ownKeys(input);
  if (fields.length > Object.keys(shape).length) return;
  const result: Record<string, string | number> = {};
  for (const key of fields) {
    if (typeof key !== 'string' || !Object.hasOwn(shape, key)) return;
    const field = Object.getOwnPropertyDescriptor(input, key);
    if (!field?.enumerable || !Object.hasOwn(field, 'value')) return;
    const value: unknown = field.value;
    if (typeof value === 'string' ? value.length > 64 : typeof value !== 'number') return;
    if (typeof value === 'string' || typeof value === 'number') result[key] = value;
  }
  return result;
}
function ordered(fields: DiagnosticFact) {
  return (
    (fields.operation !== undefined) === (fields.occurrence !== undefined) &&
    (fields.operation === undefined || fields.attempt !== undefined) &&
    (fields.site !== 'provider_recovered' ||
      (fields.operation !== undefined && fields.recovery === 'continued')) &&
    (fields.stream !== undefined) === (fields.sequence !== undefined) &&
    (fields.event !== undefined) === (fields.stream !== undefined)
  );
}
export function diagnosticFact(value: unknown): DiagnosticFact | undefined {
  try {
    const parsed = fact.safeParse(scalarCopy(value, evidence));
    return parsed.success && ordered(parsed.data) ? parsed.data : undefined;
  } catch {
    return;
  }
}
function validated(value: unknown) {
  const parsed = record.safeParse(scalarCopy(value, record.shape));
  if (!parsed.success || !ordered(parsed.data)) return;
  const text = JSON.stringify(parsed.data);
  if (utf8ByteLength(text) + 1 > MAX_DIAGNOSTIC_LINE_BYTES) return;
  return { text, fields: parsed.data };
}
export function diagnosticLine(value: unknown): string | undefined {
  try {
    return validated(value)?.text;
  } catch {
    return;
  }
}
/** Canonical JSON without its LF. A duplicate key, trailing token, alternate
 * escaping or a truncated line never becomes report text. */
export function readDiagnosticLine(text: string): DiagnosticRecord | undefined {
  if (
    typeof text !== 'string' ||
    text.length >= MAX_DIAGNOSTIC_LINE_BYTES ||
    utf8ByteLength(text) >= MAX_DIAGNOSTIC_LINE_BYTES
  )
    return;
  try {
    const parsed = validated(JSON.parse(text));
    return parsed?.text === text ? parsed.fields : undefined;
  } catch {
    return;
  }
}
