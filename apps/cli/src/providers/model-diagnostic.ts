import { incident } from '../diagnostics/source.js';
import { createHash, randomUUID } from 'node:crypto';
import { createModelDiagnosticStore, createProviderStore, type Db } from '@relavium/db';
import {
  FallbackChain,
  type AttemptRecord,
  type BuiltInProviderId,
  type UsageEvidence,
} from '@relavium/llm';
import { UpstreamModelIdSchema } from '@relavium/shared/provider-definition';

import {
  KNOWN_PROVIDERS,
  providerEndpointOrigin,
  VALIDATE_KEY_TIMEOUT_MS,
  type ProviderKeySource,
  type ProviderResolver,
} from '../engine/providers.js';
import type { InvocationWorkOwner } from '../process/invocation-work-owner.js';
import { tokenComponents } from '../render/receipt-text.js';
import { containsCredentialText } from './definition-text-safety.js';

export interface DiagnosticHost {
  readonly db: Db;
  readonly requiresVerifiedPrice: () => boolean;
}

type DiagnosticStore = ReturnType<typeof createModelDiagnosticStore>;
export type DiagnosticRow = ReturnType<DiagnosticStore['recent']>[number];
type Work = Pick<InvocationWorkOwner, 'assertAdmitting' | 'signal' | 'work'>;
const PROTOCOL = {
  openai: 'Chat Completions',
  deepseek: 'Chat Completions',
  anthropic: 'Messages',
  gemini: 'generateContent',
} as const;

export function diagnosticUsage(usage: UsageEvidence | null): string {
  if (usage === null || usage.kind === 'missing') return 'usage unconfirmed';
  const counts = usage.kind === 'complete' ? usage.usage : usage.known;
  const text = tokenComponents(counts);
  const media =
    counts.mediaUnits?.map(
      (item) =>
        item.units.toLocaleString('en-US') +
        ' ' +
        item.unit +
        ' ' +
        item.modality +
        ' ' +
        item.direction,
    ) ?? [];
  return [text, ...media, usage.kind === 'partial' ? 'partial' : ''].filter(Boolean).join(' · ');
}

/** Stored scaled integers represent exact units. Avoid floating-point conversion for small charges. */
function charge(amount: number, scale: number, unit: string) {
  const digits = String(amount).padStart(scale + 1, '0');
  if (scale === 0) return digits + ' ' + unit;
  const fraction = digits.slice(-scale).replace(/0+$/u, '');
  return digits.slice(0, -scale) + (fraction === '' ? '' : '.' + fraction) + ' ' + unit;
}

export function diagnosticSummary(row: DiagnosticRow): string {
  if (row.status === 'refused' && row.usage === null) return 'Not sent';
  const state =
    row.status === 'complete' ? 'Completed' : row.status === 'refused' ? 'Refused' : 'May have run';
  const bill = row.attempt;
  const cost =
    bill === null
      ? 'charge unknown'
      : bill.realized === null
        ? 'unsettled'
        : 'Est. ' + charge(bill.realized, bill.scale, bill.unit);
  return `${state} · ${diagnosticUsage(row.usage)} · ${cost}`;
}

function hash(input: unknown) {
  return createHash('sha256').update(JSON.stringify(input)).digest('hex');
}

const witnessed = new WeakMap<object, (key: string) => boolean>();

/** Bind only public facts. No credential or credential-derived digest can enter a receipt or a command. */
export function nativeCheckTarget(
  host: DiagnosticHost,
  resolver: ProviderResolver,
  providerId: BuiltInProviderId,
  model?: string,
  knownSource?: ProviderKeySource['kind'],
) {
  const live = checkFacts(host, resolver, providerId, model, knownSource);
  if (live === undefined) return undefined;
  const facts = Object.freeze({
    ...live,
    unresolved: createModelDiagnosticStore(host.db).latestUnresolved({
      provider: providerId,
      model: live.model,
      routeKey: live.routeKey,
      bindingRevision: live.bindingRevision,
    }),
  });
  if (resolver.captureCredential !== undefined) {
    const matches = resolver.captureCredential(providerId, facts.source);
    if (matches === undefined) return undefined;
    witnessed.set(facts, matches);
  }
  return facts;
}

function checkFacts(
  host: DiagnosticHost,
  resolver: ProviderResolver,
  providerId: BuiltInProviderId,
  model = KNOWN_PROVIDERS[providerId].starterModel,
  knownSource?: ProviderKeySource['kind'],
) {
  const origin = providerEndpointOrigin(resolver, providerId);
  const endpoint =
    resolver.endpointSha256?.(providerId) ??
    (resolver.endpointSha256 === undefined ? origin : undefined);
  if (
    origin === undefined ||
    endpoint === undefined ||
    resolver.endpointCurrent?.(providerId) === false ||
    !UpstreamModelIdSchema.safeParse(model).success ||
    containsCredentialText([model])
  )
    return undefined;
  const record = createProviderStore(host.db, { uuid: randomUUID, now: Date.now }).get(providerId);
  if (record?.isActive === false) return undefined;
  const bindingRevision = record?.nativeBindingRevision ?? 0;
  if (
    record?.apiKeyKeychainRef !== undefined &&
    (record.apiKeyKeychainRef !== providerId + ':default' || bindingRevision === 0)
  )
    return undefined;
  const availability = knownSource === undefined ? resolver.availability?.(providerId) : undefined;
  if (availability !== undefined && availability.status !== 'usable') return undefined;
  const source = knownSource ?? availability?.source.kind ?? 'injected';
  if (
    source === 'keychain' &&
    (record?.apiKeyKeychainRef !== providerId + ':default' || bindingRevision === 0)
  )
    return undefined;
  const protocol = PROTOCOL[providerId];
  const maxTokens =
    providerId === 'openai' && resolver.endpointKind?.(providerId) !== 'custom' ? 16 : 1;
  const routeKey = hash([
    'native-diagnostic-v1',
    providerId,
    record?.id,
    endpoint,
    protocol,
    source,
  ]);
  return Object.freeze({
    providerId,
    origin,
    protocol,
    source,
    model,
    maxTokens,
    routeKey,
    bindingRevision,
  });
}

export type NativeCheckTarget = NonNullable<ReturnType<typeof nativeCheckTarget>>;
export function checkScope(host: DiagnosticHost, targets: readonly NativeCheckTarget[]): string {
  const checkpoint = createModelDiagnosticStore(host.db).lastStartedId();
  return 'v2-' + hash(['verify', VALIDATE_KEY_TIMEOUT_MS, checkpoint, targets]);
}

/** The same preview racing itself must contend for the same unique row per target.
 * The first committed intent also expires the preview, including after a crash. */
function batchMemberId(scope: string, provider: BuiltInProviderId) {
  const digest = hash([scope, provider]);
  return [
    digest.slice(0, 8),
    digest.slice(8, 12),
    '4' + digest.slice(13, 16),
    '8' + digest.slice(17, 20),
    digest.slice(20, 32),
  ].join('-');
}

export const PRIOR_CHECK = 'A previous check may have run. Check usage before sending again.';

export function checkDescription(target: NativeCheckTarget): string {
  return `${target.providerId} · ${target.origin} · ${target.protocol} · ${target.model} · up to ${target.maxTokens} output token${target.maxTokens === 1 ? '' : 's'}${target.unresolved === null ? '' : '\n' + PRIOR_CHECK}`;
}

export const UNBOUNDED_CHECK =
  'Skipped · no enforceable price for this check under the spending cap.';
export const CHANGED_CHECK = 'Not sent · the connection changed. Review this provider again.';
const UNKNOWN =
  'The request may have run. Review Diagnostic usage in /providers before another test.';

function failure(record: AttemptRecord) {
  const status = record.error?.status;
  if (status === 401) return 'Authentication failed. Review the saved key.';
  if (status === 403 || status === 404)
    return 'Access denied for this model. Check account access or choose another model.';
  if (status === 402 || status === 429) return 'Check the account balance and request limits.';
  if (status === 400) return 'Request rejected. Check the model and API address.';
  return undefined;
}

/** Registration is synchronous. Preserve the exact return value (including a pending
 * promise) and distinguish an owner refusal from a throw inside the admitted work. */
function registerDiagnosticWork<T>(
  register: (start: () => T) => T,
  start: () => T,
  onRefusal: (cause: unknown) => void,
): T {
  let producerFault: { cause: unknown } | undefined;
  try {
    return register(() => {
      try {
        return start();
      } catch (cause) {
        producerFault = { cause };
        throw cause;
      }
    });
  } catch (cause) {
    if (producerFault === undefined || !Object.is(producerFault.cause, cause)) onRefusal(cause);
    throw cause;
  }
}

/** One synthetic operation. The chain owns the physical send and retains its late producer.
 * A late receipt can close a pending row but cannot resume the command or start another call. */
export async function runNativeCheck(
  host: DiagnosticHost,
  resolver: ProviderResolver,
  target: NativeCheckTarget,
  operation: { readonly verify: string } | 'test' | 'doctor',
  work?: Work,
  timeoutMs = VALIDATE_KEY_TIMEOUT_MS,
) {
  const { providerId, model, routeKey, bindingRevision, maxTokens } = target;
  let observed = false;
  const fail = (detail: string, keyUnavailable = false) => ({
    ok: false as const,
    detail,
    keyUnavailable,
    observed,
  });
  work?.assertAdmitting();
  if (host.requiresVerifiedPrice()) return fail(UNBOUNDED_CHECK);
  const provider = resolver.resolveProvider(providerId, model);
  if (provider === undefined || provider.id !== providerId)
    return fail('No adapter for this provider.');
  const current = () => {
    const live = checkFacts(host, resolver, providerId, model, target.source);
    return (
      live?.routeKey === routeKey &&
      live.bindingRevision === bindingRevision &&
      live.maxTokens === maxTokens &&
      live.origin === target.origin
    );
  };
  if (!current()) return fail(CHANGED_CHECK);
  const store = createModelDiagnosticStore(host.db);
  const id =
    typeof operation === 'string' ? randomUUID() : batchMemberId(operation.verify, providerId);
  let receipt: ReturnType<typeof store.begin> | undefined;
  let detail = UNKNOWN;
  let settled = false;
  let timedOut = false;
  let ownershipFault: { cause: unknown } | undefined;
  const onRefusal = (cause: unknown) => {
    ownershipFault ??= { cause };
  };
  let missingKey = false;
  let refused = false;
  const record = (attempt: AttemptRecord) => {
    const reason =
      attempt.deliveryUncertain === true || attempt.error?.code === 'outcome_unknown'
        ? undefined
        : failure(attempt);
    if (
      attempt.outcome === 'failed' &&
      !attempt.receiptFinal &&
      (attempt.error?.kind !== 'cancelled' || attempt.deliveryUncertain)
    ) {
      observed = true;
      const incidentSite = () => {
        if (attempt.deliveryUncertain) return 'delivery_unknown';
        if (!attempt.providerInvoked) return 'provider_preparation';
        if (attempt.error?.kind === 'timeout') return 'provider_timeout';
        if (attempt.error?.kind === 'auth') return 'provider_refused';
        if (attempt.error?.kind === 'rate_limit') return 'provider_limited';
        return 'provider_failed';
      };
      const deliveryState = () => {
        if (attempt.deliveryUncertain) return 'unknown';
        if (attempt.contentReceived) return 'partial';
        if (!attempt.providerInvoked) return 'not_sent';
        if (reason !== undefined) return 'refused';
        return 'unknown';
      };
      incident(incidentSite(), {
        delivery: deliveryState(),
        attempt: attempt.attemptNumber,
      });
    }
    if (attempt.error?.kind === 'timeout') timedOut = true;
    if (receipt === undefined || attempt.receiptPending) return;
    if (attempt.receiptFinal && attempt.providerInvoked)
      incident('receipt_late', { stage: 'settlement' });
    const complete = attempt.outcome === 'succeeded';
    const saved = (() => {
      try {
        return store.finish(
          receipt,
          Date.now(),
          !attempt.providerInvoked
            ? { kind: 'unsent' }
            : {
                kind: complete ? 'complete' : reason !== undefined ? 'refused' : 'unknown',
                usage: attempt.usage,
              },
        );
      } catch (error) {
        observed = true;
        incident('persistence_failed');
        throw error;
      }
    })();
    if (complete && saved.usage?.kind !== 'complete')
      incident('usage_unknown', { stage: 'settlement' });
    settled = true;
    detail = !attempt.providerInvoked
      ? CHANGED_CHECK
      : complete
        ? `key works (${model}) · ${diagnosticUsage(saved.usage)} · charge unknown`
        : (reason ?? UNKNOWN);
  };
  const chain = new FallbackChain([{ provider, model, maxAttempts: 1 }], {
    keyFor: () => {
      try {
        const key = resolver.keyFor(providerId, (source) => {
          if (source !== target.source || (source === 'keychain' && bindingRevision === 0))
            throw new Error('Unpublished binding');
        });
        if (key.length === 0) throw new Error('No key');
        const matches = witnessed.get(target);
        if (resolver.captureCredential !== undefined && matches?.(key) !== true) {
          refused = true;
          throw new Error('Connection changed');
        }
        return key;
      } catch {
        missingKey = !refused;
        throw new Error('Credential unavailable');
      }
    },
    sleep: () => Promise.reject(new Error('Diagnostics cannot retry')),
    attemptTimeoutMs: timeoutMs,
    newAbortController: () => new AbortController(),
    setTimer: (ms, fire) => {
      const timer = setTimeout(fire, ms);
      return () => clearTimeout(timer);
    },
    ...(work === undefined
      ? {}
      : {
          retainWork: <T>(factory: () => Promise<T>) =>
            registerDiagnosticWork((start) => work.work.retainWork(start), factory, onRefusal),
        }),
    beginUsageInvocation: () =>
      Promise.resolve({ producerId: id, ordinal: 1, dispatchId: id, round: 0, chainAttempt: 1 }),
    admitRequest: (request) => {
      try {
        work?.assertAdmitting();
      } catch (cause) {
        onRefusal(cause);
        throw cause;
      }
      if (
        work?.signal.aborted ||
        request.signal?.aborted ||
        request.model !== model ||
        !current() ||
        host.requiresVerifiedPrice()
      ) {
        refused = true;
        return false;
      }
      receipt ??= store.begin(
        {
          id,
          operation: typeof operation === 'string' ? operation : 'verify',
          provider: providerId,
          model,
          routeKey,
          bindingRevision,
          startedAt: Date.now(),
          billing: 'provider-managed',
        },
        target,
      );
      return true;
    },
    onAttempt: record,
  });
  try {
    const result = await chain.generate({
      model,
      messages: [{ role: 'user', content: [{ type: 'text', text: 'ping' }] }],
      maxTokens,
      exactOneShot: true,
      ...(work === undefined ? {} : { signal: work.signal }),
    });
    if (!settled) return fail(UNKNOWN);
    // This check tests the key. Keep its original receipt and exit
    // while observing an authenticated reply that ended in error.
    if (result.stopReason === 'error')
      incident('provider_failed', { delivery: 'received', stage: 'generation' });
    if (result.stopReason === 'content_filter') {
      observed = true;
      incident('provider_filter', { delivery: 'received', stage: 'generation' });
      return fail('The provider declined this test. Review Diagnostic usage.');
    }
    return { ok: true as const, detail };
  } catch {
    if (ownershipFault !== undefined) throw ownershipFault.cause;
    if (missingKey) return fail('The key could not be read. Review your provider setup.', true);
    if (refused) return fail(CHANGED_CHECK);
    if (receipt === undefined) return fail('Not sent · check the model and local accounting.');
    if (work?.signal.aborted) return fail('Check stopped. ' + UNKNOWN);
    if (timedOut) return fail('Check timeout. ' + UNKNOWN);
    return fail(settled ? detail : 'Check timeout or missing receipt. ' + UNKNOWN);
  }
}
