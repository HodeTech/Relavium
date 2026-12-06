import {
  AuthoringError,
  REVIEWED_DRAFT_MAX_CHARS,
  validateReviewedDraft,
  assertReviewedRoute,
  GeneratedPolicyError,
  type AuthoringFacts,
  type AuthoredKind,
} from '@relavium/authoring';
import { byCodeUnit } from '@relavium/shared';
import { AgentParseError, WorkflowParseError } from '@relavium/core';
import { DbOpenError, isOwnedStorageFailure } from '@relavium/db';
import Database from 'better-sqlite3';
import { DrizzleError, DrizzleQueryError } from 'drizzle-orm';
import { getSystemErrorName } from 'node:util';

import { CliError } from '../process/errors.js';
import { redactSourceExcerpt } from '../render/sanitize.js';
import { workflowSourceDigest } from '../run-core/source-digest.js';
import type { ArtifactDraft, DraftHostOptions, DraftRoute } from './draft.js';
import { advisoryLines, withAuthoringFacts } from './preflight.js';

export interface PrivateDraftOptions extends Pick<
  DraftHostOptions,
  'home' | 'route' | 'generate' | 'providers'
> {
  /** Trusted host facts, not a request/model argument. */
  readonly parentGrants: () => ReadonlySet<string>;
  readonly assertAdmitting: () => void;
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
      : 'The workflow definition or graph was invalid. Use declared inline agents, nodes and edges and ordinary data inputs.';
  }
  return `The ${kind} definition failed local validation. Use the requested schema and explicit empty tool grants.`;
}

function agentCandidateGuidance(cause: AgentParseError): string {
  if (cause.code === 'agent_syntax')
    return 'The agent YAML syntax was invalid. Return a single valid YAML mapping.';
  const fields = [
    ...new Set(
      cause.fields
        .map((field) => field.split('.')[0])
        .filter((field): field is string => field !== undefined && AGENT_FIELDS.has(field)),
    ),
  ].slice(0, 6);
  return fields.length === 0
    ? 'The agent definition used unsupported fields or an incorrect top-level structure. Use the example mapping.'
    : `The agent definition failed validation for: ${fields.join(', ')}. Use the example mapping and correct these fields.`;
}

function sameRoute(candidate: DraftRoute | undefined, expected: DraftRoute): boolean {
  return candidate?.provider === expected.provider && candidate.model === expected.model;
}

function refuse(message: string): never {
  throw new CliError('invalid_invocation', message);
}

class LocalAuthoringMetadataError extends CliError {
  constructor(cause: unknown) {
    super(
      'invalid_invocation',
      'Local authoring could not read model metadata. Check local catalog access and retry.',
      { cause },
    );
  }
}

/** This is a local read refusal, not a new source of storage-failure provenance. */
function isLocalMetadataReadFailure(error: unknown): boolean {
  if (
    isOwnedStorageFailure(error) ||
    (error instanceof DbOpenError && error.code === 'open_failed')
  )
    return true;
  const cause =
    error instanceof DrizzleError || error instanceof DrizzleQueryError ? error.cause : error;
  if (cause instanceof Database.SqliteError)
    return /^SQLITE_(?:BUSY|LOCKED|IOERR|CANTOPEN|CORRUPT|NOTADB|PERM|READONLY)(?:_|$)/u.test(
      cause.code,
    );
  if (!(cause instanceof Error)) return false;
  const code: unknown = Object.getOwnPropertyDescriptor(cause, 'code')?.value;
  const errno: unknown = Object.getOwnPropertyDescriptor(cause, 'errno')?.value;
  return (
    Object.getOwnPropertyDescriptor(cause, 'syscall')?.value === 'lstat' &&
    (code === 'EACCES' ||
      code === 'EPERM' ||
      code === 'EIO' ||
      code === 'ELOOP' ||
      code === 'ENOTDIR') &&
    typeof errno === 'number' &&
    Number.isSafeInteger(errno) &&
    errno < 0 &&
    getSystemErrorName(errno) === code
  );
}

function withPrivateFacts<T>(
  options: Pick<PrivateDraftOptions, 'home' | 'providers'>,
  action: (facts: AuthoringFacts) => T,
): T {
  try {
    return withAuthoringFacts(options.home, action, options.providers);
  } catch (error) {
    if (isLocalMetadataReadFailure(error)) throw new LocalAuthoringMetadataError(error);
    throw error;
  }
}

/** Selected-kind validation; no destination lookup, writes, providers, tools or MCP connection. */
export function preparePrivateDraft(
  kind: AuthoredKind,
  content: string,
  options: PrivateDraftOptions,
  expectedRoute?: DraftRoute,
): PrivateDraft {
  options.assertAdmitting();
  if (Buffer.byteLength(content, 'utf8') > MAX_BYTES || redactSourceExcerpt(content) !== content)
    throw new DraftCandidateError('content');
  const prepared = withPrivateFacts(options, (facts) =>
    validateReviewedDraft(kind, content, facts, options.parentGrants()),
  );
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
  const routes = new Set(
    candidates.map((candidate) => `${candidate.provider} / ${candidate.model}`),
  );
  return {
    digest: workflowSourceDigest(prepared.content),
    draft: Object.freeze({
      kind,
      slug: parsed.slug,
      content: prepared.content,
      generated: true,
      reviewOnly: true,
      tools: Object.freeze(
        [...new Set(agents.flatMap((agent) => agent.tools ?? []))].sort(byCodeUnit),
      ),
      routes: Object.freeze([...routes].sort(byCodeUnit)),
      notices: Object.freeze(advisoryLines(prepared.advisories)),
    }),
  };
}

/** The one admission every describe-to-generate path uses: bounded literal text, no credential shapes, a verified text route. */
export function assertGenerationRequest(
  userSelectedRequest: string,
  route: DraftRoute,
  options: Pick<PrivateDraftOptions, 'home' | 'providers'>,
): void {
  if (userSelectedRequest.trim() === '' || userSelectedRequest.length > MAX_REQUEST)
    refuse('Describe the artifact in 1–4,096 characters.');
  if (redactSourceExcerpt(userSelectedRequest) !== userSelectedRequest)
    refuse('Remove recognized credential values before authoring.');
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
  const assertSelected = () => {
    if (!sameRoute(options.route?.(), route)) refuse(ROUTE_REMEDY);
  };
  let correction = '';
  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
    signal.throwIfAborted();
    options.assertAdmitting();
    assertSelected();
    assertGenerationRequest(userSelectedRequest, route, options);
    const result = await options.generate({
      prompt: 'authoring',
      model: route.model,
      maxOutputTokens: 4096,
      signal,
      user: JSON.stringify({
        kind,
        request: userSelectedRequest,
        provider: route.provider,
        model: route.model,
        allowedTools: [],
        ...(projectWorkflow && kind === 'workflow'
          ? { routePolicy: 'Use only explicitly requested verified project routes.' }
          : {}),
        ...(kind === 'agent'
          ? {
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
    assertSelected();
    if (result.kind !== 'completed')
      refuse(
        result.kind === 'budget'
          ? 'The authoring request exceeds your chat budget.'
          : 'The authoring request did not complete.',
      );
    if (result.stopReason !== 'stop' || result.text.length > REVIEWED_DRAFT_MAX_CHARS)
      refuse('The draft was incomplete or too large.');
    try {
      return preparePrivateDraft(
        kind,
        result.text
          .trim()
          .replace(/^\x60{3}(?:yaml|yml)?\s*\n/u, '')
          .replace(/\n\x60{3}$/u, ''),
        { ...options, parentGrants: () => new Set<string>() },
        projectWorkflow && kind === 'workflow' ? undefined : route,
      );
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
      correction = candidateGuidance(kind, error);
    }
  }
  throw new CliError(
    'invalid_invocation',
    `The model could not produce a valid ${kind} draft in two attempts. ${correction} No draft was created. Edit your description and retry.`,
  );
}

export interface PrivateDraftReceipt extends PrivateDraft {
  readonly id: string;
}
