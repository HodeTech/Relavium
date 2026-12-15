import {
  connectValidated,
  readBounded,
  SafeEgressError,
  withEgressTimeout,
  type EgressDeps,
  type EgressWorkOptions,
  type HopResponse,
} from '@relavium/db';
import type { AbortSignalLike } from '@relavium/shared';
import { withMcpOperatorClaim } from '../config/write.js';
import { extractPage, pageRequest, type PageEvidence, type PageType } from './page-evidence.js';

export interface PageProfile {
  readonly egress: EgressDeps;
  readonly current: () => boolean;
}
const reasons = {
  redirect: 'Redirect refused. Review a direct URL.',
  unavailable: 'Site unavailable.',
  limited: 'Rate limited (429). No retry sent.',
  denied: 'Access refused. No sign-in attempted.',
  media: 'Unsupported format. Use static HTML, text, Markdown or JSON.',
  encoding: 'Requires uncompressed UTF-8.',
  download: 'Download refused.',
  empty: 'No usable text returned.',
  size: 'Response exceeds 1 MiB.',
  timeout: 'Timed out.',
  cancelled: 'Cancelled.',
  changed: 'Access changed. Review /permissions.',
  failed: 'Request could not complete.',
} as const;
type Reason = keyof typeof reasons;
export interface PageReply {
  readonly sent: boolean;
  readonly summary: string;
  readonly evidence?: PageEvidence;
  /** A normalized hint for live inspection only. Never schedule a retry. */
  readonly retryAt?: string;
}

function retryHint(value: string | undefined) {
  if (!value || value.length > 29) return {};
  const now = Date.now();
  const delta = /^\d{1,5}$/u.test(value);
  const when = new Date(delta ? now + Number(value) * 1000 : Date.parse(value));
  const wait = when.getTime() - now;
  if (!(wait > 0 && wait <= 86400000) || (!delta && when.toUTCString() !== value)) return {};
  return { retryAt: when.toISOString() };
}

function classify(response: HopResponse): { type: PageType } | { reason: Reason } {
  const { status, headers } = response;
  if (status >= 300 && status < 400) return { reason: 'redirect' };
  if (status === 401 || status === 403) return { reason: 'denied' };
  if (status === 429) return { reason: 'limited' };
  if (status !== 200) return { reason: 'unavailable' };
  if (headers?.['content-disposition'] && !/^inline$/iu.test(headers['content-disposition']))
    return { reason: 'download' };
  if ((headers?.['content-encoding'] ?? 'identity').toLowerCase() !== 'identity')
    return { reason: 'encoding' };
  const values = response.contentTypeValues ?? [headers?.['content-type'] ?? ''];
  const [type, ...params] = (values[0] ?? '')
    .toLowerCase()
    .split(';')
    .map((value) => value.trim());
  if (
    values.length !== 1 ||
    (type !== 'text/html' &&
      type !== 'text/plain' &&
      type !== 'text/markdown' &&
      type !== 'application/json')
  )
    return { reason: 'media' };
  if (
    params.length &&
    (params.length !== 1 || !/^charset\s*=\s*(?:utf-8|"utf-8")$/u.test(params[0] ?? ''))
  )
    return { reason: 'encoding' };
  if (Number(headers?.['content-length']) > 1024 * 1024) return { reason: 'size' };
  return { type };
}

interface PageRead {
  readonly home: string;
  readonly profile: PageProfile;
  readonly url: string;
  readonly id: string;
  readonly current: () => void;
  readonly admit: () => void;
  readonly signal: AbortSignalLike | undefined;
  readonly work: EgressWorkOptions | undefined;
}

/** The only transport is the explicitly supplied host. No credentials,
 * redirects, compression or retry. Hold the claim just through native entry. */
export async function readPage(options: PageRead): Promise<PageReply> {
  const { url, home, profile, id, signal } = options;
  const deadline = performance.now() + 15000;
  let sent = false;
  let stopped: Reason | undefined;
  const failure = (reason: Reason): PageReply => ({
    sent,
    summary: (sent ? 'Page requested · Not read. ' : 'Page not requested. ') + reasons[reason],
  });
  const current = () => {
    try {
      if (!profile.current()) throw new Error('Unavailable.');
      options.current();
    } catch (error) {
      stopped = 'changed';
      throw error;
    }
    if (performance.now() >= deadline) throw new Error('Timed out.');
  };
  try {
    if (pageRequest({ url })?.url !== url) return failure('changed');
    current();
    const reply = await withEgressTimeout(
      signal,
      Math.max(1, Math.ceil(deadline - performance.now())),
      async (inner, work) => {
        inner.addEventListener(
          'abort',
          () => {
            stopped = signal?.aborted ? 'cancelled' : 'timeout';
          },
          { once: true },
        );
        const response = await connectValidated(
          url,
          { method: 'GET', headers: { 'accept-encoding': 'identity' } },
          {
            resolveHost: (host) => profile.egress.resolveHost(host),
            openConnection: (hop, abort, lifetime) =>
              withMcpOperatorClaim(home, (verify) => {
                if (
                  sent ||
                  hop.scheme !== 'https' ||
                  hop.url !== url ||
                  hop.method !== 'GET' ||
                  hop.body !== undefined
                )
                  throw new Error('Page changed.');
                current();
                verify();
                abort.throwIfAborted();
                if (performance.now() >= deadline) throw new Error('Timed out.');
                options.admit();
                sent = true;
                return profile.egress.openConnection(hop, abort, lifetime);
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
          const content = classify(response);
          if ('reason' in content)
            return content.reason === 'limited'
              ? { ...failure(content.reason), ...retryHint(response.headers?.['retry-after']) }
              : failure(content.reason);
          const bytes = await readBounded(response.body, 1024 * 1024, dispose);
          dispose();
          const evidence = await extractPage(bytes, content.type, url, id, inner);
          inner.throwIfAborted();
          if (!evidence) return failure('empty');
          return {
            sent,
            summary: evidence.excerpt ? 'Page read · Excerpt only.' : 'Page read · Extracted text.',
            evidence,
          };
        } finally {
          dispose();
        }
      },
      options.work,
    );
    if (signal?.aborted) return failure('cancelled');
    return performance.now() >= deadline ? failure('timeout') : reply;
  } catch (error) {
    if (error instanceof SafeEgressError && error.failedBeforeConnect) sent = false;
    return failure(
      signal?.aborted
        ? 'cancelled'
        : (stopped ??
            (performance.now() >= deadline
              ? 'timeout'
              : error instanceof SafeEgressError && error.code === 'too_large'
                ? 'size'
                : 'failed')),
    );
  }
}
