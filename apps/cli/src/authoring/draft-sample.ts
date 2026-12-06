import { AuthoringError, detectAndParse } from '@relavium/authoring';
import { WorkflowParseError, type AgentDefinition } from '@relavium/core';
import { verifiedOfficialTextRoute } from '../engine/verified-text-route.js';
import { CliError } from '../process/errors.js';
import { redactSourceExcerpt } from '../render/sanitize.js';
import type { ArtifactDraft, DraftHostOptions } from './draft.js';
import { preparePrivateDraft } from './private-drafts.js';

const MAX_SAMPLE_CHARS = 4096;
const MAX_RESULT_CHARS = 48_000;
const MAX_RESULT_BYTES = 192_000;
const SAMPLE_AGENT_FIELDS = new Set([
  'id',
  'name',
  'description',
  'provider',
  'model',
  'system_prompt',
  'tools',
]);

function refuse(message: string): never {
  throw new CliError('invalid_invocation', message);
}

/** Sample evaluation is not temporary agent execution. Only this minimal
 * definition profile has semantics expressible by the isolated auxiliary call. */
function admittedAgent(draft: ArtifactDraft, options: DraftHostOptions): AgentDefinition {
  if (options.canSave?.() !== true)
    refuse('Sample evaluation is unavailable in Plan mode or outside live chat.');
  options.assertAdmitting?.();
  const route = options.route?.();
  const providers = options.providers;
  if (
    draft.kind !== 'agent' ||
    draft.reviewOnly !== true ||
    !draft.generated ||
    route === undefined ||
    providers === undefined ||
    options.generate === undefined ||
    draft.tools.length !== 0 ||
    draft.routes.length !== 1 ||
    draft.routes[0] !== `${route.provider} / ${route.model}` ||
    draft.content.length > MAX_RESULT_CHARS ||
    Buffer.byteLength(draft.content, 'utf8') > MAX_RESULT_BYTES ||
    redactSourceExcerpt(draft.content) !== draft.content
  )
    refuse('Only a reviewed private text agent on the selected route can evaluate a sample.');
  let agent: AgentDefinition;
  try {
    // Re-validate canonical bytes, local catalog capability and the empty
    // authority ceiling rather than trusting the display summary.
    const checked = preparePrivateDraft(
      'agent',
      draft.content,
      {
        ...options,
        parentGrants: () => new Set<string>(),
        assertAdmitting: () => options.assertAdmitting?.(),
      },
      route,
    );
    if (checked.draft.content !== draft.content || checked.draft.slug !== draft.slug)
      refuse('The draft changed. Review it again before evaluating a sample.');
    const parsed = detectAndParse(checked.draft.content, 'reviewed draft', '.agent.yaml');
    if (parsed.kind !== 'agent') refuse('Only a private agent can evaluate a sample.');
    agent = parsed.definition;
  } catch (error) {
    if (error instanceof AuthoringError || error instanceof WorkflowParseError)
      refuse('The draft is no longer valid for tool-free sample evaluation.');
    throw error;
  }
  if (
    Object.keys(agent).some((field) => !SAMPLE_AGENT_FIELDS.has(field)) ||
    agent.tools === undefined ||
    agent.tools.length !== 0 ||
    agent.provider !== route.provider ||
    agent.model !== route.model ||
    verifiedOfficialTextRoute(providers, route.provider, route.model) === undefined
  )
    refuse(
      'Sample evaluation requires a simple tool-free agent using the selected official text model.',
    );
  return agent;
}

/** Keyless eligibility for a person-owned review action; no provider egress. */
export function canTestDraft(draft: ArtifactDraft, options: DraftHostOptions): boolean {
  try {
    admittedAgent(draft, options);
    return true;
  } catch (error) {
    if (error instanceof CliError) return false;
    throw error;
  }
}

type SampleResult =
  | {
      readonly kind: 'completed';
      readonly text: string;
      readonly usage: { readonly input: number; readonly output: number };
    }
  | { readonly kind: 'cancelled' };

/** Called only after the live review's independent operator confirmation.
 * The host retains the work owner and receipt; this does not launch or retain
 * anything, and the only model request is the parent's accounted auxiliary. */
export async function testDraftOnText(
  draft: ArtifactDraft,
  sample: string,
  options: DraftHostOptions,
  signal: AbortSignal,
): Promise<SampleResult> {
  if (signal.aborted) return { kind: 'cancelled' };
  if (sample.trim() === '' || sample.length > MAX_SAMPLE_CHARS)
    refuse('Enter supplied sample text in 1–4,096 characters.');
  if (redactSourceExcerpt(sample) !== sample)
    refuse('Remove recognized credential values from the sample.');
  const agent = admittedAgent(draft, options);
  const generate = options.generate;
  if (generate === undefined) refuse('Sample evaluation is unavailable in this chat.');
  if (signal.aborted) return { kind: 'cancelled' };
  const result = await generate({
    prompt: 'draft-sample',
    model: agent.model,
    maxOutputTokens: 4096,
    signal,
    user: JSON.stringify({ agentPrompt: agent.system_prompt, sample }),
  });
  // Ledger and other unexpected faults deliberately cross the await above;
  // cancellation may withhold a late result, but cannot hide payment faults.
  if (signal.aborted || result.kind === 'cancelled') return { kind: 'cancelled' };
  const current = admittedAgent(draft, options);
  if (
    current.provider !== agent.provider ||
    current.model !== agent.model ||
    current.system_prompt !== agent.system_prompt
  )
    refuse('The reviewed agent or route changed during sample evaluation.');
  if (result.kind !== 'completed') {
    if (result.kind === 'budget') refuse('Sample evaluation exceeds your chat budget.');
    if (result.kind === 'busy') refuse('Another auxiliary request is already in progress.');
    refuse('Sample evaluation did not complete.');
  }
  if (
    result.stopReason !== 'stop' ||
    result.content.some((part) => part.type !== 'text' && part.type !== 'reasoning') ||
    result.text.trim() === '' ||
    result.text.length > MAX_RESULT_CHARS ||
    Buffer.byteLength(result.text, 'utf8') > MAX_RESULT_BYTES
  )
    refuse('The sample evaluation did not produce a complete bounded text result.');
  const text = redactSourceExcerpt(result.text);
  if (text.length > MAX_RESULT_CHARS || Buffer.byteLength(text, 'utf8') > MAX_RESULT_BYTES)
    refuse('The sample evaluation result exceeds the display limit.');
  return { kind: 'completed', text, usage: result.usage };
}
