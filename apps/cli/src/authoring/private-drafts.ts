import {
  AuthoringError,
  REVIEWED_DRAFT_MAX_CHARS,
  validateReviewedDraft,
  type AuthoredKind,
} from '@relavium/authoring';
import { WorkflowParseError, WorkflowValidationError } from '@relavium/core';
import { scrubSecrets } from '@relavium/llm';

import { CliError } from '../process/errors.js';
import { workflowSourceDigest } from '../run-core/source-digest.js';
import type { ArtifactDraft, DraftHostOptions } from './draft.js';
import { withAuthoringFacts } from './preflight.js';

export interface PrivateDraftOptions extends Pick<DraftHostOptions, 'home' | 'route' | 'generate'> {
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

function refuse(message: string): never {
  throw new CliError('invalid_invocation', message);
}

/** Selected-kind validation; no destination lookup, writes, providers, tools or MCP connection. */
export function preparePrivateDraft(
  kind: AuthoredKind,
  content: string,
  options: PrivateDraftOptions,
): PrivateDraft {
  options.assertAdmitting();
  if (Buffer.byteLength(content, 'utf8') > MAX_BYTES || scrubSecrets(content) !== content)
    refuse('The draft is too large or contains a recognized credential shape.');
  const prepared = withAuthoringFacts(options.home, (facts) =>
    validateReviewedDraft(kind, content, facts, options.parentGrants()),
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
  const routes = new Set(
    agents.flatMap((agent) => [
      `${agent.provider} / ${agent.model}`,
      ...(agent.fallback_chain ?? []).map((route) => `${route.provider} / ${route.model}`),
    ]),
  );
  if (parsed.kind === 'workflow')
    for (const node of parsed.definition.workflow.nodes) {
      if (node.type !== 'agent' || node.model === undefined) continue;
      const agent = agents.find((candidate) => candidate.id === node.agent_ref);
      if (agent !== undefined) routes.add(`${agent.provider} / ${node.model}`);
    }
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
      notices: Object.freeze([]),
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
  const route = options.route?.();
  if (route === undefined || options.generate === undefined)
    refuse('Select a configured model before authoring.');
  if (userSelectedRequest.trim() === '' || userSelectedRequest.length > MAX_REQUEST)
    refuse('Describe the artifact in 1–4,096 characters.');
  if (scrubSecrets(userSelectedRequest) !== userSelectedRequest)
    refuse('Remove recognized credential values before authoring.');
  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
    signal.throwIfAborted();
    options.assertAdmitting();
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
        correction:
          attempt === 0
            ? ''
            : 'Return valid YAML of the selected kind with inline definitions and explicit permitted tool lists.',
      }),
    });
    signal.throwIfAborted();
    options.assertAdmitting();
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
        options,
      );
    } catch (error) {
      if (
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
    'No valid draft was produced in two attempts. Check the selected schema, route and tool grants.',
  );
}

export interface PrivateDraftReceipt extends PrivateDraft {
  readonly id: string;
}
