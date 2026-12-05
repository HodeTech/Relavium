import {
  AuthoringError,
  REVIEWED_DRAFT_MAX_CHARS,
  validateReviewedDraft,
  assertReviewedRoute,
  GeneratedPolicyError,
  type AuthoringFacts,
  type AuthoredKind,
} from '@relavium/authoring';
import { WorkflowParseError, WorkflowValidationError } from '@relavium/core';
import { DbOpenError, isOwnedStorageFailure } from '@relavium/db';
import { scrubSecrets } from '@relavium/llm';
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
    (code === 'EACCES' || code === 'EPERM' || code === 'EIO' || code === 'ELOOP' || code === 'ENOTDIR') &&
    typeof errno === 'number' &&
    Number.isSafeInteger(errno) &&
    errno < 0 &&
    getSystemErrorName(errno) === code
  );
}

function withPrivateFacts<T>(
  options: PrivateDraftOptions,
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
  if (Buffer.byteLength(content, 'utf8') > MAX_BYTES || scrubSecrets(content) !== content)
    refuse('The draft is too large or contains a recognized credential shape.');
  const prepared = withPrivateFacts(
    options,
    (facts) => validateReviewedDraft(kind, content, facts, options.parentGrants()),
  );
  if (
    Buffer.byteLength(prepared.content, 'utf8') > MAX_BYTES ||
    scrubSecrets(prepared.content) !== prepared.content
  )
    refuse('The canonical draft is too large or contains a recognized credential shape.');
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
    refuse(ROUTE_REMEDY);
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
      tools: Object.freeze([...new Set(agents.flatMap((agent) => agent.tools ?? []))].sort()),
      routes: Object.freeze([...routes].sort()),
      notices: Object.freeze(advisoryLines(prepared.advisories)),
    }),
  };
}

/** Accept only the person's explicitly selected request and kind. The injected auxiliary port owns budget/accounting. */
export async function generatePrivateDraft(
  kind: AuthoredKind,
  userSelectedRequest: string,
  options: PrivateDraftOptions,
  signal: AbortSignal,
): Promise<PrivateDraft> {
  const selected = options.route?.();
  if (selected === undefined || options.generate === undefined)
    refuse('Select a configured model in /models before authoring.');
  const route = { ...selected };
  if (userSelectedRequest.trim() === '' || userSelectedRequest.length > MAX_REQUEST)
    refuse('Describe the artifact in 1–4,096 characters.');
  if (redactSourceExcerpt(userSelectedRequest) !== userSelectedRequest)
    refuse('Remove recognized credential values before authoring.');
  try {
    withPrivateFacts(
      options,
      (facts) => assertReviewedRoute(route.provider, route.model, false, facts),
    );
  } catch (error) {
    if (error instanceof GeneratedPolicyError)
      refuse(
        'Local authoring could not verify text support for the selected route. No authoring request was sent. Choose a verified official text model in /models.',
      );
    throw error;
  }
  const assertSelected = () => {
    if (!sameRoute(options.route?.(), route)) refuse(ROUTE_REMEDY);
  };
  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
    signal.throwIfAborted();
    options.assertAdmitting();
    assertSelected();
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
        correction:
          attempt === 0
            ? ''
            : 'Return valid YAML of the selected kind using only the supplied provider and model for every route, with inline definitions and tools: [] for every agent.',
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
        route,
      );
    } catch (error) {
      if (
        error instanceof LocalAuthoringMetadataError ||
        !(
          error instanceof AuthoringError ||
          error instanceof WorkflowParseError ||
          error instanceof WorkflowValidationError ||
          error instanceof CliError
        )
      )
        throw error;
    }
  }
  refuse(
    'No valid draft was produced in two attempts. Check the selected schema and tool grants; use /models to select another route.',
  );
}

export interface PrivateDraftReceipt extends PrivateDraft {
  readonly id: string;
}
