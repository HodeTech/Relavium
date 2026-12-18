import {
  connectValidated,
  nodeEgressDeps,
  readBounded,
  withEgressTimeout,
  SafeEgressError,
  type EgressWorkOptions,
} from '@relavium/db';
import type { AbortSignalLike } from '@relavium/shared';
import { nativeHttpDiagnosticsEnabled } from '../engine/native-http-diagnostics.js';
import { withMcpOperatorClaim } from '../config/write.js';
import { mcpResponseCredentialCheck } from '../mcp/protected-response.js';
import {
  egressCredentialResolver,
  SearchAccountError,
  type KeyedProfile,
} from './keyed-account.js';
import { EXA_SEARCH_ENDPOINT, type KeyedSearchBinding } from './project-search.js';
import { keyedEvidence } from './search-evidence.js';
import { prepareKeyedQuery } from './search-request.js';

type Query = NonNullable<ReturnType<typeof prepareKeyedQuery>>;
type Evidence = Extract<
  ReturnType<typeof keyedEvidence>,
  { state: 'results' | 'empty' }
>['evidence'];
export const searchOutcomes = [
  'results',
  'empty',
  'unusable',
  'invalid',
  'key',
  'budget',
  'access',
  'throttle',
  'service',
  'locked',
  'lost',
  'changed',
  'timeout',
  'cancelled',
  'unavailable',
  'oversize',
] as const;
export type SearchOutcome = (typeof searchOutcomes)[number];
export interface SearchReply {
  readonly sent: boolean;
  readonly state: SearchOutcome;
  readonly evidence?: Evidence;
}

export function searchSummary(reply: SearchReply): string {
  const reason: Record<SearchOutcome, string> = {
    results: 'Exa search results.',
    empty: 'Exa returned no matches.',
    unusable: 'No usable results within the limit.',
    invalid: 'No usable response.',
    key: 'Check the search key.',
    budget: 'Search credits unavailable.',
    access: 'Account access denied.',
    throttle: 'Exa API rate limited. No other search service contacted.',
    service: 'Search service unavailable.',
    locked: 'Unlock the keychain.',
    lost: 'Key changed. Review the search account.',
    changed: 'Search access changed. Review /permissions.',
    timeout: 'Timed out.',
    cancelled: 'Cancelled.',
    unavailable: 'Could not complete search.',
    oversize: 'Response too large.',
  };
  const uncertain =
    reply.state === 'timeout' || reply.state === 'unavailable' || reply.state === 'cancelled';
  return (
    reason[reply.state] +
    (reply.sent
      ? uncertain
        ? ' Outcome unknown. Query may have been sent. Check credits before retrying.'
        : ' Search sent · May use credits.'
      : ' Search not sent.')
  );
}

interface SearchAdmission {
  readonly home: string;
  readonly binding: KeyedSearchBinding;
  readonly profile: KeyedProfile;
  readonly query: Query;
  readonly signal?: AbortSignalLike | undefined;
  readonly work?: EgressWorkOptions | undefined;
  readonly current: () => void;
  /** One synchronous handoff, after all waits and permission checks. */
  readonly admit: () => void;
  readonly identify: (ordinal: number) => string;
}

function refusal(status: number): SearchOutcome {
  switch (status) {
    case 401:
      return 'key';
    case 402:
      return 'budget';
    case 403:
      return 'access';
    case 429:
      return 'throttle';
    default:
      return 'service';
  }
}

/** A single reviewed POST. DNS happens before the exclusive claim. The
 * credential is attached only to the pinned native request. */
export async function sendKeyedSearch(options: SearchAdmission): Promise<SearchReply> {
  const { home, binding, profile, query, signal } = options;
  const deadline = performance.now() + 15000;
  let sent = false;
  let stopped: SearchOutcome | undefined;
  let reflected: ReturnType<typeof mcpResponseCredentialCheck> | undefined;
  const result = (state: SearchOutcome): SearchReply => ({ state, sent });
  // OS keychain and journal access can block the event loop. An armed
  // timer alone cannot prevent a late, potentially billable native send.
  const timely = () => {
    if (performance.now() >= deadline) {
      stopped = 'timeout';
      throw new Error('Search timed out.');
    }
  };
  const check = () => {
    if (signal?.aborted) throw new SearchAccountError('changed');
    options.current();
    if (!binding.current()) throw new SearchAccountError('changed');
  };
  try {
    const egress = profile.egress;
    if (!egress || (egress === nodeEgressDeps && nativeHttpDiagnosticsEnabled()))
      return result('unavailable');
    const admitted = prepareKeyedQuery({ query: query.query, maxResults: query.numResults });
    const body = JSON.stringify(query);
    if (!admitted || JSON.stringify(admitted) !== body) return result('invalid');
    check();
    timely();
    const reply = await withEgressTimeout(
      signal,
      Math.max(1, Math.ceil(deadline - performance.now())),
      async (inner, work) => {
        inner.addEventListener(
          'abort',
          () => {
            if (!signal?.aborted) stopped = 'timeout';
          },
          { once: true },
        );
        const response = await connectValidated(
          EXA_SEARCH_ENDPOINT,
          {
            method: 'POST',
            headers: { 'content-type': 'application/json', accept: 'application/json' },
            body,
          },
          {
            resolveHost: (host) => egress.resolveHost(host),
            openConnection: (hop, abort, lifetime) =>
              withMcpOperatorClaim(home, (verify) => {
                const ready = () => {
                  abort.throwIfAborted();
                  try {
                    verify();
                    if (
                      sent ||
                      hop.scheme !== 'https' ||
                      hop.url !== EXA_SEARCH_ENDPOINT ||
                      hop.method !== 'POST' ||
                      hop.body !== body
                    )
                      throw new SearchAccountError('changed');
                    check();
                  } catch (error) {
                    stopped = 'changed';
                    throw error;
                  }
                  timely();
                };
                ready();
                let key: string;
                try {
                  key = egressCredentialResolver(home, profile, binding.version, verify);
                } catch (error) {
                  stopped =
                    error instanceof SearchAccountError &&
                    (error.reason === 'locked' || error.reason === 'lost')
                      ? error.reason
                      : 'changed';
                  throw error;
                }
                reflected = mcpResponseCredentialCheck(key);
                ready();
                abort.throwIfAborted();
                options.admit();
                timely();
                abort.throwIfAborted();
                sent = true;
                return egress.openConnection(
                  { ...hop, headers: { ...hop.headers, 'x-api-key': key } },
                  abort,
                  lifetime,
                );
              }),
          },
          inner,
          work,
        );
        let disposed = false;
        const dispose = () => {
          if (!disposed) {
            disposed = true;
            response.dispose();
          }
        };
        try {
          inner.throwIfAborted();
          if (response.status !== 200) return result(refusal(response.status));
          const types = response.contentTypeValues ?? [response.headers?.['content-type'] ?? ''];
          if (
            types.length !== 1 ||
            !/^application\/json(?:\s*;\s*charset\s*=\s*"?utf-8"?)?$/iu.test(types[0] ?? '')
          )
            return result('invalid');
          const raw = await readBounded(response.body, 1024 * 1024, dispose);
          inner.throwIfAborted();
          try {
            const text = new TextDecoder('utf-8', { fatal: true }).decode(raw);
            if (!reflected || reflected(text)) return result('invalid');
            const value: unknown = JSON.parse(text);
            if (reflected(value)) return result('invalid');
            const projected = keyedEvidence(value, admitted.numResults, options.identify);
            if (projected.state === 'invalid' || projected.state === 'unusable')
              return result(projected.state);
            if (reflected(projected.evidence)) return result('invalid');
            return { ...result(projected.state), evidence: projected.evidence };
          } catch {
            return result('invalid');
          }
        } finally {
          dispose();
        }
      },
      options.work,
    );
    if (signal?.aborted) return result('cancelled');
    timely();
    return reply;
  } catch (error) {
    // Only the native opener can prove that this single POST did not connect.
    if (error instanceof SafeEgressError && error.failedBeforeConnect) sent = false;
    if (signal?.aborted) return result('cancelled');
    if (performance.now() >= deadline) return result('timeout');
    if (stopped) return result(stopped);
    if (error instanceof SafeEgressError) {
      if (error.code === 'too_large') return result('oversize');
    }
    return result(error instanceof SearchAccountError ? 'changed' : 'unavailable');
  }
}
