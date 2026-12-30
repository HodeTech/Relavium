import { PRIVATE_WORKFLOW_GUIDE } from './private-workflow-guide.js';
import { classified, propagateFailure } from '../diagnostics/source.js';
import {
  AuthoringError,
  REVIEWED_DRAFT_MAX_CHARS,
  validateReviewedDraft,
  assertReviewedRoute,
  GeneratedPolicyError,
  type AuthoringFacts,
  type AuthoredKind,
} from '@relavium/authoring';
import { byCodeUnit, isBuiltInLlmProviderId } from '@relavium/shared';
import { AgentParseError, WorkflowParseError, WorkflowValidationError } from '@relavium/core';
import { isDeepStrictEqual } from 'node:util';

import { CliError } from '../process/errors.js';
import { redactSourceExcerpt } from '../render/sanitize.js';
import { workflowSourceDigest } from '../run-core/source-digest.js';
import type { ArtifactDraft, DraftHostOptions, DraftRoute } from './draft.js';
import { advisoryLines, withAuthoringFacts } from './preflight.js';
import { LocalAuthoringMetadataError, withReadableAuthoringMetadata } from './local-metadata.js';
import {
  assertCatalogDraftBindings,
  catalogDraftBinding,
  type CatalogDraftBinding,
} from './catalog-draft-route.js';

export interface PrivateDraftOptions extends Pick<
  DraftHostOptions,
  'home' | 'route' | 'generate' | 'providers'
> {
  /** Trusted host facts, not a request/model argument. */
  readonly parentGrants: () => ReadonlySet<string>;
  readonly assertAdmitting: () => void;
  readonly privateOrigin?: ArtifactDraft['privateOrigin'];
  readonly beforeRequest?: (attempt: number) => void;
}
export interface PrivateDraft {
  readonly draft: ArtifactDraft;
  readonly digest: string;
}

const MAX_BYTES = 192_000;
const MAX_REQUEST = 4096;
const MAX_ATTEMPTS = 2;
const ROUTE_REMEDY =
  'Generated previews use the selected model route only. Select another route in /models and try again.';

const CATALOG_FAILURE_REMEDY = {
  connection_changed:
    'The selected connection changed. Review it in /providers and prepare the draft again.',
  credential: 'The provider declined the current key. Check or replace it in /providers.',
  quota:
    'The provider reported a credit or usage limit. Check Account usage in /providers or choose another model in /models.',
  model_unavailable:
    'The provider refused this model. Refresh account models in /providers or choose another model.',
  outcome_unknown:
    'The provider request outcome is unconfirmed. Check its request history if available before sending again.',
  response_too_large: 'The draft exceeded the review size limit. Ask for a shorter definition.',
  unknown:
    'The draft request did not complete. Check the connection in /providers or choose another model in /models.',
} as const;

class DraftCandidateError extends CliError {
  readonly issue: 'content' | 'route';
  constructor(issue: 'content' | 'route') {
    super(
      'invalid_invocation',
      issue === 'route'
        ? 'The generated draft used a different model route from the selected one.'
        : 'The draft was too large or contained recognized credential-shaped text.',
    );
    this.issue = issue;
  }
}

// Closed, value-free diagnostic vocabulary. Model-authored unknown keys, graph
// IDs, field paths, values and parser messages never become retry instructions.
const AGENT_FIELDS = new Set([
  'id',
  'name',
  'description',
  'provider',
  'model',
  'system_prompt',
  'tools',
  'session_context',
  'temperature',
  'max_tokens',
  'reasoning_effort',
  'input_schema',
  'output_schema',
  'memory',
  'limits',
  'retry',
  'fallback_chain',
  'mcp_servers',
]);
function candidateGuidance(kind: AuthoredKind, error: unknown): string {
  if (error instanceof DraftCandidateError)
    return error.issue === 'route'
      ? 'The draft used a different model or provider. Use the exact selected route, without alternate routes.'
      : 'The draft was too large or contained credential-shaped text. Use a shorter definition without credentials.';
  if (error instanceof GeneratedPolicyError) {
    if (error.field === 'model')
      return 'A generated model route was not verified for this draft. Use the exact selected text model.';
    if (error.field === 'tools' || error.field.endsWith('.tools'))
      return 'The draft omitted an explicit empty tool list or requested tools. Declare tools: [] on every agent.';
    return 'The draft did not satisfy the tool-free text policy. Use explicit tools: [], no external references, MCP, or effectful settings.';
  }
  const cause = error instanceof AuthoringError ? error.cause : error;
  if (cause instanceof AgentParseError) return agentCandidateGuidance(cause);
  if (cause instanceof WorkflowParseError) {
    if (kind === 'agent')
      return 'The agent definition failed local model or schema validation. Use the selected text model and omit unrequested optional fields.';
    return cause.code === 'invalid_yaml'
      ? 'The workflow YAML syntax was invalid. Return a single valid YAML document.'
      : 'The workflow definition or graph was invalid. Use declared inline agents, nodes and edges and ordinary data inputs. Use only lowercase ASCII letters, digits and single hyphens in workflow, agent and node IDs. Copy the example IDs and references exactly where possible. Keep the requested input names and language for prompts.';
  }
  return `The ${kind} definition failed local validation. Use the requested schema and explicit empty tool grants.`;
}

function knownAgentFields(cause: AgentParseError): string[] {
  return [
    ...new Set(
      cause.fields
        .map((field) => field.split('.')[0])
        .filter((field): field is string => field !== undefined && AGENT_FIELDS.has(field)),
    ),
  ].slice(0, 6);
}

function agentCandidateGuidance(cause: AgentParseError): string {
  if (cause.code === 'agent_syntax')
    return 'The agent YAML syntax was invalid. Return a single valid YAML mapping.';
  const fields = knownAgentFields(cause);
  return fields.length === 0
    ? 'The agent definition used unsupported fields or an incorrect top-level structure. Use the example mapping.'
    : `The agent definition failed validation for: ${fields.join(', ')}. ` +
        (fields.includes('id')
          ? 'Use an id like short-summary with lowercase ASCII letters, digits and single hyphens. Keep the requested language for system_prompt.'
          : 'Use the example mapping and correct these fields.');
}

// Workflow fields may embed user-defined IDs. Select only fixed messages.
function workflowPasteIssue(cause: WorkflowParseError): string {
  if (cause.code === 'invalid_yaml') return 'Check YAML syntax. Enter one workflow document.';
  if (cause.code === 'secret_interpolation') return 'Remove secret references from templates.';
  if (cause.code === 'invalid_graph')
    return 'Check workflow nodes, references and edge directions.';
  return workflowFieldIssue(
    cause instanceof WorkflowValidationError ? (cause.issues[0]?.field ?? '') : '',
  );
}
function workflowFieldIssue(field: string) {
  if (field === 'schema_version') return 'Use schema_version "1.0" and a workflow mapping.';
  if (field === 'description') return 'Use text for the workflow description.';
  if (field === 'inputs' || field.startsWith('input ') || field.startsWith('inputs['))
    return 'Check each input name, type and validation rules.';
  if (field === 'agents' || field.startsWith('agent ') || field.startsWith('agents['))
    return 'Check inline agent definitions and model names.';
  if (field === 'nodes' || field.startsWith('node ') || field.startsWith('nodes['))
    return 'Check workflow nodes, their types and required fields.';
  if (field === 'edges' || field.startsWith('edge ') || field.startsWith('edges['))
    return 'Check workflow edges and their source and target IDs.';
  return 'Check the workflow ID and field types. Remove unsupported keys.';
}

function generatedPolicyIssue(error: GeneratedPolicyError): string {
  if (error.field === 'model') return 'Choose a configured, verified text model.';
  if (error.field === 'workflow.tools') return 'Remove the workflow tool policy.';
  if (error.field === 'tools' || error.field.endsWith('.tools'))
    return 'Use tools: [] on each agent and omit node tool grants.';
  if (error.field.startsWith('workflow.inputs['))
    return 'Use ordinary inputs without secrets, paths or patterns.';
  if (error.field.endsWith('_schema')) return 'Use a smaller schema without regex constraints.';
  if (error.field.endsWith('.save_to')) return 'Remove save_to from output nodes.';
  if (error.field === 'workflow.trigger') return 'Use a manual workflow trigger.';
  if (error.field.endsWith('.output_modalities')) return 'Use text output only.';
  if (
    error.field === 'agent_ref' ||
    error.field.startsWith('workflow.agents[') ||
    error.field.endsWith('.mcp_servers')
  )
    return 'Declare inline agents without external references or MCP.';
  return 'Use input and node references without context or filters.';
}
// Only known, local input errors belong in the editable field. Never render parser
// messages, user-defined field paths, or generation/retry advice for a paste.
export function pastedDraftIssue(kind: AuthoredKind, error: unknown): string | undefined {
  if (error instanceof LocalAuthoringMetadataError) return error.message;
  if (error instanceof DraftCandidateError) return 'Use a shorter definition without credentials.';
  if (!(error instanceof AuthoringError || error instanceof WorkflowParseError)) return undefined;
  classified('validation_failed', error, { stage: 'validation' });
  if (error instanceof GeneratedPolicyError) return generatedPolicyIssue(error);
  const cause = error instanceof AuthoringError ? error.cause : error;
  if (cause instanceof AgentParseError) {
    if (cause.code === 'agent_syntax') return 'Check YAML syntax. Enter one agent mapping.';
    const fields = knownAgentFields(cause);
    if (fields.length) return `Check agent fields ${fields.join(', ')}.`;
  }
  if (kind === 'workflow' && cause instanceof WorkflowParseError) return workflowPasteIssue(cause);
  return kind === 'agent'
    ? 'Check the agent ID, provider, model, system_prompt and tools.'
    : 'Check schema_version "1.0" and the workflow ID, nodes and edges.';
}

function sameRoute(candidate: DraftRoute | undefined, expected: DraftRoute): boolean {
  return candidate?.provider === expected.provider && candidate.model === expected.model;
}

export function incompleteDraft(stop: string, message: string): CliError {
  const error = new CliError('invalid_invocation', message);
  // The provider observer owns these normalized stops, before a
  // candidate exists. Only an unusable response needs a validation row.
  return stop === 'content_filter' || stop === 'error'
    ? propagateFailure(error)
    : classified('validation_failed', error, { stage: 'validation' });
}

function refuse(message: string): never {
  throw new CliError('invalid_invocation', message);
}

function withPrivateFacts<T>(
  options: Pick<PrivateDraftOptions, 'home' | 'providers'>,
  action: (facts: AuthoringFacts) => T,
): T {
  return withReadableAuthoringMetadata(() =>
    withAuthoringFacts(options.home, action, options.providers),
  );
}

/** Selected-kind validation; no destination lookup, writes, providers, tools or MCP connection. */
export function preparePrivateDraft(
  kind: AuthoredKind,
  content: string,
  options: PrivateDraftOptions,
  expectedRoute?: DraftRoute,
  catalog?: {
    readonly selected?: CatalogDraftBinding;
    readonly projectWorkflow: boolean;
  },
): PrivateDraft {
  options.assertAdmitting();
  if (Buffer.byteLength(content, 'utf8') > MAX_BYTES || redactSourceExcerpt(content) !== content)
    throw new DraftCandidateError('content');
  const bindings = new Map<string, CatalogDraftBinding>();
  const bindingKey = (provider: string, model: string) => JSON.stringify([provider, model]);
  if (catalog?.selected !== undefined) {
    const { provider, model } = catalog.selected.deployment;
    bindings.set(bindingKey(provider, model), catalog.selected);
  }
  const prepared = withPrivateFacts(options, (facts) => {
    if (catalog === undefined)
      return validateReviewedDraft(kind, content, facts, options.parentGrants());
    const qualifiedReference = (provider: string, model: string) => {
      const key = bindingKey(provider, model);
      if (bindings.has(key)) return true;
      if (!catalog.projectWorkflow) return false;
      const deployment = options.providers?.inspectModelDeployment?.(provider, model);
      if (deployment === undefined) return false;
      bindings.set(key, catalogDraftBinding({ provider, model, deployment }, options));
      return true;
    };
    // This scoped reader is used only for the output of an isolated generation.
    // The generic authoring facts used by paste, library and kept drafts are unchanged.
    const catalogFacts: AuthoringFacts = {
      ...facts,
      customEndpoint: (provider) =>
        isBuiltInLlmProviderId(provider) && facts.customEndpoint?.(provider) === true,
      verifiedTextChatRoute: (provider, model) =>
        facts.verifiedTextChatRoute?.(provider, model) === true ||
        qualifiedReference(provider, model),
      routeStatus: (provider, model) =>
        qualifiedReference(provider, model) ? undefined : facts.routeStatus?.(provider, model),
    };
    return validateReviewedDraft(kind, content, catalogFacts, new Set<string>());
  });
  if (
    Buffer.byteLength(prepared.content, 'utf8') > MAX_BYTES ||
    redactSourceExcerpt(prepared.content) !== prepared.content
  )
    throw new DraftCandidateError('content');
  const parsed = prepared.parsed;
  const agents =
    parsed.kind === 'agent'
      ? [parsed.definition]
      : (parsed.definition.workflow.agents ?? []).flatMap((agent) =>
          '$ref' in agent ? [] : [agent],
        );
  const candidates: DraftRoute[] = agents.flatMap((agent) => [
    { provider: agent.provider, model: agent.model },
    ...(agent.fallback_chain ?? []),
  ]);
  if (parsed.kind === 'workflow')
    for (const node of parsed.definition.workflow.nodes) {
      if (node.type !== 'agent' || node.model === undefined) continue;
      const agent = agents.find((candidate) => candidate.id === node.agent_ref);
      if (agent !== undefined) candidates.push({ provider: agent.provider, model: node.model });
    }
  if (
    expectedRoute !== undefined &&
    candidates.some((candidate) => !sameRoute(candidate, expectedRoute))
  )
    throw new DraftCandidateError('route');
  const referencedBindings = new Set(
    candidates.map(({ provider, model }) => bindingKey(provider, model)),
  );
  const routes = new Set(
    candidates.map((candidate) => `${candidate.provider} / ${candidate.model}`),
  );
  return {
    digest: workflowSourceDigest(prepared.content),
    draft: Object.freeze({
      kind,
      slug: parsed.slug,
      content: prepared.content,
      ...(options.privateOrigin ? { privateOrigin: options.privateOrigin } : {}),
      generated: true,
      reviewOnly: true,
      tools: Object.freeze(
        [...new Set(agents.flatMap((agent) => agent.tools ?? []))].sort(byCodeUnit),
      ),
      routes: Object.freeze([...routes].sort(byCodeUnit)),
      notices: Object.freeze(advisoryLines(prepared.advisories)),
      ...(bindings.size === 0
        ? {}
        : {
            catalogBindings: Object.freeze(
              [...bindings].map(([key, binding]) =>
                Object.freeze(
                  referencedBindings.has(key) ? { ...binding, reference: true as const } : binding,
                ),
              ),
            ),
          }),
    }),
  };
}

/** The one admission every describe-to-generate path uses: bounded literal text, no credential shapes, a verified text route. */
export function assertGenerationRequest(
  userSelectedRequest: string,
  route: DraftRoute,
  options: Pick<PrivateDraftOptions, 'home' | 'providers'>,
): CatalogDraftBinding | undefined {
  if (userSelectedRequest.trim() === '' || userSelectedRequest.length > MAX_REQUEST)
    refuse('Describe the artifact in 1–4,096 characters.');
  if (redactSourceExcerpt(userSelectedRequest) !== userSelectedRequest)
    refuse('Remove recognized credential values before authoring.');
  if (route.deployment !== undefined) return catalogDraftBinding(route, options);
  if (!isBuiltInLlmProviderId(route.provider))
    refuse(
      'Select a configured, qualified text connection in /models before drafting. No authoring request was sent.',
    );
  try {
    withPrivateFacts(options, (facts) =>
      assertReviewedRoute(route.provider, route.model, false, facts),
    );
  } catch (error) {
    if (error instanceof GeneratedPolicyError)
      refuse(
        'Local authoring could not verify text support for the selected route. No authoring request was sent. Choose a verified official text model in /models.',
      );
    throw error;
  }
  return undefined;
}

/** Accept only the person's explicitly selected request and kind. The injected auxiliary port owns budget/accounting. */
export async function generatePrivateDraft(
  kind: AuthoredKind,
  userSelectedRequest: string,
  options: PrivateDraftOptions,
  signal: AbortSignal,
  projectWorkflow = false,
): Promise<PrivateDraft> {
  const selected = options.route?.();
  if (selected === undefined || options.generate === undefined)
    refuse('Select a configured model in /models before authoring.');
  const route = { ...selected };
  signal.throwIfAborted();
  options.assertAdmitting();
  const assertSelected = () => {
    const current = options.route?.();
    if (!sameRoute(current, route) || !isDeepStrictEqual(current?.deployment, route.deployment))
      refuse(ROUTE_REMEDY);
  };
  const admitted = assertGenerationRequest(userSelectedRequest, route, options);
  const assertCurrent = () => {
    assertSelected();
    if (admitted !== undefined) assertCatalogDraftBindings([admitted], options);
  };
  let correction = '';
  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
    signal.throwIfAborted();
    options.assertAdmitting();
    assertCurrent();
    if (admitted === undefined && attempt !== 0)
      assertGenerationRequest(userSelectedRequest, route, options);
    options.beforeRequest?.(attempt);
    const result = await options.generate({
      prompt: 'authoring',
      model: route.model,
      maxOutputTokens: Math.min(4096, admitted?.maxOutputTokens ?? 4096),
      signal,
      ...(admitted === undefined ? {} : { catalogDraft: { assertCurrent } }),
      user: JSON.stringify({
        kind,
        request: userSelectedRequest,
        provider: route.provider,
        model: route.model,
        allowedTools: [],
        ...(kind === 'workflow' && !projectWorkflow
          ? { workflowGuide: PRIVATE_WORKFLOW_GUIDE }
          : {}),
        ...(projectWorkflow && kind === 'workflow'
          ? { routePolicy: 'Use only explicitly requested verified project routes.' }
          : {}),
        ...(kind === 'agent'
          ? {
              identifier:
                'Use a short English id such as text-writer. Only lowercase ASCII letters, digits and single hyphens. Use the requested language for system_prompt.',
              schemaExample: {
                id: 'short-summary',
                provider: route.provider,
                model: route.model,
                system_prompt: 'Write a concise summary of the supplied text.',
                tools: [],
              },
            }
          : {}),
        correction,
      }),
    });
    signal.throwIfAborted();
    options.assertAdmitting();
    assertCurrent();
    if (result.kind === 'failed' && result.reason !== undefined) {
      const remedy = CATALOG_FAILURE_REMEDY[result.reason];
      refuse(result.chargeUnconfirmed === true ? `${remedy} The charge is unconfirmed.` : remedy);
    }
    if (result.kind !== 'completed')
      refuse(
        result.kind === 'budget'
          ? 'The authoring request exceeds your chat budget.'
          : 'The authoring request did not complete.',
      );
    if (result.stopReason !== 'stop' || result.text.length > REVIEWED_DRAFT_MAX_CHARS)
      throw incompleteDraft(result.stopReason, 'The draft was incomplete or too large.');
    try {
      const prepared = preparePrivateDraft(
        kind,
        result.text
          .trim()
          .replace(/^\x60{3}(?:yaml|yml)?\s*\n/u, '')
          .replace(/\n\x60{3}$/u, ''),
        { ...options, privateOrigin: 'generated', parentGrants: () => new Set<string>() },
        projectWorkflow && kind === 'workflow' ? undefined : route,
        admitted === undefined && !projectWorkflow
          ? undefined
          : { ...(admitted === undefined ? {} : { selected: admitted }), projectWorkflow },
      );
      if (projectWorkflow)
        assertCatalogDraftBindings(prepared.draft.catalogBindings, options, true);
      return prepared;
    } catch (error) {
      if (
        error instanceof LocalAuthoringMetadataError ||
        !(
          error instanceof AuthoringError ||
          error instanceof WorkflowParseError ||
          error instanceof DraftCandidateError
        )
      )
        throw error;
      classified('validation_failed', error, { stage: 'validation' });
      correction = candidateGuidance(kind, error);
    }
  }
  throw propagateFailure(
    new CliError(
      'invalid_invocation',
      `The model could not produce a valid ${kind} draft in two attempts. ${correction} No draft was created. Edit your description and retry.`,
    ),
  );
}

export interface PrivateDraftReceipt extends PrivateDraft {
  readonly id: string;
}
