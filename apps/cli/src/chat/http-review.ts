import { createHash } from 'node:crypto';
import type { WebRecipients } from '../web/project-search.js';
import {
  ToolDeniedByUserError,
  type AgentDefinition,
  type PolicyTarget,
  type ToolPreview,
  type ToolApprovalContext,
  type ConfirmActionHook,
} from '@relavium/core';
import { supportsRequest } from '@relavium/llm';
import {
  DEFAULT_PRIMARY_MAX_ATTEMPTS,
  modelPlanEntries,
  extractChatHttpAuthority,
  isBuiltInLlmProviderId,
} from '@relavium/shared';
import { z } from 'zod';
import type { ProviderResolver } from '../engine/providers.js';
import { unsafeNetworkText as unsafe } from '../web/network-text.js';
import type { ChatHttpAccess } from './chat-http.js';

// Narrow the parsed HTTP call to data the person can inspect completely. A
// different workflow using the same tool keeps its independent transport policy.
const reviewable = z
  .object({
    url: z.string().min(1).max(4096),
    method: z.enum(['GET', 'POST', 'PUT', 'DELETE']).optional(),
    headers: z.record(z.string(), z.string().max(1024)).optional(),
    body: z.string().max(4096).optional(),
  })
  .strict();

const publicHeaders = new Set([
  'accept',
  'accept-language',
  'content-type',
  'if-modified-since',
  'if-none-match',
]);
function refuse(reason: string): never {
  throw new ToolDeniedByUserError('http_request', 'user_rejected', reason, {
    denialClass: 'mode',
    explanation: reason,
    fatal: true,
  });
}
const unsafeRequest =
  'Cannot show this HTTP request safely. Remove secrets, unsupported headers or hidden characters and shorten the request.';
const revoked =
  'HTTP permission or a model destination changed. Review permissions and /models before continuing.';

export function httpDisclosure(
  args: unknown,
  target: PolicyTarget,
  recipients: string,
  count = 1,
): ToolPreview {
  const parsed = reviewable.safeParse(args);
  if (!parsed.success) return refuse(unsafeRequest);
  const { url, method = 'GET', headers = {}, body } = parsed.data;
  const destination = extractChatHttpAuthority(url);
  if (
    destination === null ||
    url !== target.url ||
    Buffer.byteLength(url) > 4096 ||
    url.includes('#') ||
    unsafe(url)
  )
    return refuse(unsafeRequest);
  let wire: URL;
  let decoded: string;
  try {
    wire = new URL(url);
    decoded = decodeURIComponent(url);
  } catch {
    return refuse(unsafeRequest);
  }
  const host = wire.hostname.endsWith('.') ? wire.hostname.slice(0, -1) : wire.hostname;
  if (
    host !== destination.host ||
    Number(wire.port || 443) !== destination.port ||
    /[\p{Cf}\p{Default_Ignorable_Code_Point}]/u.test(decoded) ||
    unsafe(decoded) ||
    /[?&](?:token|key|password|secret|access_token|auth|api[_-]?key|signature|session)=/iu.test(
      decoded,
    )
  )
    return refuse(unsafeRequest);
  const names = new Set<string>();
  for (const [key, value] of Object.entries(headers)) {
    const name = key.toLowerCase();
    if (
      !publicHeaders.has(name) ||
      names.has(name) ||
      !value ||
      value.trim() !== value ||
      /[^ -~]/u.test(value) ||
      unsafe(value)
    )
      return refuse(unsafeRequest);
    names.add(name);
  }
  if (body !== undefined && (method === 'GET' || unsafe(body.replace(/[\r\n\t]/gu, ' '))))
    return refuse(unsafeRequest);
  const title =
    (count > 1 ? String(count) + ' models - ' : '') +
    method +
    ' ' +
    destination.host +
    ':' +
    String(destination.port) +
    (method === 'GET' ? ' - Read' : ' - May change remote data');
  const fields = [
    { name: 'URL', value: wire.origin + wire.pathname + wire.search },
    { name: 'Models', value: recipients },
    ...(names.size === 0 ? [] : [{ name: 'Headers', value: JSON.stringify(headers) }]),
    ...(body === undefined ? [] : [{ name: 'Body', value: JSON.stringify(body) }]),
    { name: 'Access', value: 'No saved credentials. Allow once.' },
  ];
  const disclosure = [title, ...fields.map(({ name, value }) => name + ' ' + value)].join(' ');
  if (disclosure.length > 4096 || Buffer.byteLength(disclosure) > 12 * 1024 || unsafe(disclosure))
    return refuse(unsafeRequest);
  return Object.freeze({
    kind: 'operation',
    target: title,
    fields: Object.freeze(fields.map((field) => Object.freeze(field))),
  });
}

/** Only identity-backed model destinations can receive a reviewed network result.
 * Revalidate all fallback positions even for a continuation with no tools. */
export function chatWebRecipients(
  agent: Pick<AgentDefinition, 'model' | 'provider' | 'fallback_chain'>,
  providers: ProviderResolver,
  owner: string,
): WebRecipients | undefined {
  const identities: unknown[] = [];
  const entries = modelPlanEntries(agent, DEFAULT_PRIMARY_MAX_ATTEMPTS);
  const labels: string[] = [];
  const checks: Array<() => boolean> = [];
  for (const entry of entries) {
    const { provider, model, index: i } = entry;
    if (!isBuiltInLlmProviderId(provider) || providers.endpointKind?.(provider) !== 'official')
      return undefined;
    const binding = () => {
      const adapter =
        providers.resolveModelEntry === undefined
          ? providers.resolveProvider(provider, model)
          : providers.resolveModelEntry({ owner, entries, entry });
      if (
        adapter?.id !== provider ||
        adapter.customEndpoint === true ||
        !adapter.supports.streaming ||
        !supportsRequest(
          adapter.supports,
          {
            model,
            messages: [],
            tools: [{ name: 'http_request', parameters: { type: 'object' } }],
          },
          { provider, officialProtocol: adapter.officialProtocol, catalogAuthoritative: true },
        )
      )
        return undefined;
      return adapter;
    };
    const adapter = binding();
    if (!adapter) return undefined;
    const attempt = adapter.attemptBinding;
    const endpoint = providers.endpointBaseIdentity?.(provider);
    if (!endpoint || providers.endpointCurrent === undefined) return undefined;
    labels.push(
      (i === 0 ? 'primary ' : 'fallback ' + String(i) + ' ') +
        provider +
        '/' +
        JSON.stringify(model) +
        ' at ' +
        endpoint,
    );
    const protocol = adapter.officialProtocol;
    identities.push([i, provider, model, endpoint, protocol, attempt]);
    checks.push(() => {
      if (
        providers.endpointKind?.(provider) !== 'official' ||
        providers.endpointCurrent?.(provider) !== true ||
        providers.endpointBaseIdentity?.(provider) !== endpoint
      )
        return false;
      const candidate = binding();
      return (
        candidate !== undefined &&
        candidate.attemptBinding === attempt &&
        candidate.officialProtocol === protocol
      );
    });
  }
  const current = () => {
    try {
      return checks.every((check) => check());
    } catch {
      return false;
    }
  };
  return Object.freeze({
    current,
    labels: Object.freeze(labels),
    proof: createHash('sha256')
      .update(JSON.stringify(['web-recipients-v1', identities]))
      .digest('hex'),
  });
}

export function authoredHttp(
  access: ChatHttpAccess | undefined,
  agent: Pick<AgentDefinition, 'model' | 'provider' | 'fallback_chain' | 'tools'>,
  providers: ProviderResolver,
  owner: string,
  qualified: () => boolean,
) {
  if (!qualified() || access === undefined || !agent.tools?.includes('http_request'))
    return undefined;
  const plan = chatWebRecipients(agent, providers, owner);
  if (!plan) return undefined;
  const { labels } = plan;
  const current = () => qualified() && plan.current();
  const recipients = labels.join(', ');
  const assertAllowed = (target: PolicyTarget) => {
    if (target.url === undefined || !access.permits(target.url) || !current()) refuse(revoked);
  };
  return Object.freeze({
    ceiling: access.domains(),
    available: () => access.domains().length > 0 && current(),
    recipientsCurrent: current,
    pending: (approval: ToolApprovalContext | undefined) => {
      const invalidate = new AbortController();
      const stop = () => invalidate.abort();
      let unsubscribe: (() => void) | undefined;
      const original = approval?.confirm;
      const confirm: ConfirmActionHook = async (request, signal, live) => {
        if (!original || !live?.privateReview) return refuse(unsafeRequest);
        if (signal?.aborted) stop();
        signal?.addEventListener('abort', stop);
        try {
          const decision = await original(request, invalidate.signal, live);
          // A simultaneous policy change must never replace a person's explicit refusal.
          if (
            (decision.outcome === 'reject' && (decision.denialClass ?? 'user') === 'user') ||
            !invalidate.signal.aborted ||
            signal?.aborted
          )
            return decision;
        } catch (error) {
          if (!invalidate.signal.aborted || signal?.aborted) throw error;
        } finally {
          signal?.removeEventListener('abort', stop);
        }
        // A revoked policy ends the turn. A normal refusal by the person
        // above remains a decision the model can act on.
        return refuse(revoked);
      };
      const close = () => {
        unsubscribe?.();
        unsubscribe = undefined;
      };
      return {
        context: {
          ...(original === undefined ? {} : { approval: { ...approval, confirm } }),
          reviewNetwork: (args: unknown, target: PolicyTarget) => {
            assertAllowed(target);
            const preview = httpDisclosure(args, target, recipients, labels.length);
            const url = target.url;
            unsubscribe = access.observe(() => {
              if (url === undefined || !access.permits(url) || !current()) stop();
            });
            return preview;
          },
        },
        admit: (target: PolicyTarget) => {
          if (invalidate.signal.aborted || !unsubscribe) refuse(revoked);
          assertAllowed(target);
          close();
        },
        close,
      };
    },
  });
}
