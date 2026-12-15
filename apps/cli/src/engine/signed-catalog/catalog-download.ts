import {
  connectValidated,
  nodeEgressDeps,
  readBounded,
  SafeEgressError,
  withEgressTimeout,
  type EgressDeps,
  type EgressWorkOptions,
} from '@relavium/db';

import { MAX_ENVELOPE_BYTES, sha256, type JsonRecord } from './catalog-bundle.js';
import {
  installCatalogParts,
  readCatalogExecutionAuthority,
  type CatalogInstallContext,
} from './catalog-install.js';
import {
  MAX_KEY_SETS,
  readCatalogEnvelope,
  readLatestCatalogKeySet,
  type Watermark,
} from './catalog-verifier.js';
import { wireCheck } from './wire-json.js';

const CHECK_MS = 25_000;
const HOP_MS = 8_000;
const VALIDATOR_MAX_AGE_MS = 24 * 60 * 60 * 1000;

export class CatalogRateLimitError extends SafeEgressError {
  readonly retryAt: number | undefined;

  constructor(retryAt: number | undefined) {
    super('bad_status', 'The catalog service is rate limiting updates.');
    this.name = 'CatalogRateLimitError';
    this.retryAt = retryAt;
  }
}

function retryAfter(value: string | undefined, now: number): number | undefined {
  if (value === undefined || value.length > 64) return undefined;
  const date = /^\d{1,8}$/u.test(value) ? now + Number(value) * 1000 : Date.parse(value);
  return Number.isSafeInteger(date) && date >= now
    ? Math.min(date, now + 7 * VALIDATOR_MAX_AGE_MS)
    : undefined;
}

type CatalogHttpResult =
  | { readonly status: 'unchanged' }
  | { readonly status: 'ok'; readonly bytes: Uint8Array; readonly etag: string | null };

function safeEtag(value: string | undefined | null): string | null {
  return value != null && value.length <= 256 && /^(?:W\/)?"[\x21\x23-\x7E]*"$/u.test(value)
    ? value
    : null;
}

function validateBase(value: string): string {
  wireCheck(value.length <= 2048 && !/[\s\\?#\p{Cc}\p{Cf}]/u.test(value), 'Invalid catalog origin');
  const target = URL.parse(value);
  wireCheck(
    target !== null &&
      target.protocol === 'https:' &&
      target.username === '' &&
      target.password === '' &&
      !/%|\/\//u.test(target.pathname),
    'Invalid catalog origin',
  );
  return target.href.replace(/\/$/u, '');
}

/** All paths here are owned by the client and only use already verified identifiers. */
export async function updateSignedCatalog(
  ctx: CatalogInstallContext,
  source: {
    readonly base: string;
    readonly transport?: EgressDeps;
    readonly work?: EgressWorkOptions;
  },
): Promise<Watermark> {
  const base = validateBase(source.base);
  const originSha256 = sha256(Buffer.from(base, 'utf8'));
  const etagScope = originSha256 + ' ';
  const startedAt = ctx.now();
  const channel = ctx.policy.channel;
  const deferUntil = ctx.store.retryAt(channel, originSha256);
  if (deferUntil !== undefined && deferUntil > startedAt)
    throw new CatalogRateLimitError(deferUntil);
  const signal = AbortSignal.any([ctx.signal, AbortSignal.timeout(CHECK_MS)]);
  const deps = source.transport ?? nodeEgressDeps;
  const request = (
    path: string,
    maximum: number,
    etag: string | null = null,
  ): Promise<CatalogHttpResult> =>
    withEgressTimeout(
      signal,
      HOP_MS,
      async (hopSignal, work) => {
        const response = await connectValidated(
          base + path,
          {
            method: 'GET',
            headers: {
              'accept-encoding': 'identity',
              'user-agent': 'relavium-catalog/1',
              accept: 'application/json, application/gzip, application/octet-stream',
              ...(etag === null ? {} : { 'if-none-match': etag }),
            },
          },
          deps,
          hopSignal,
          work,
        );
        if (response.status !== 200) {
          response.dispose();
          if (response.status === 429) {
            const observed = ctx.now();
            const advertised = retryAfter(response.headers?.['retry-after'], observed);
            const until = Math.max(observed + 1000, advertised ?? observed + 60_000);
            ctx.store.deferOrigin(channel, originSha256, observed, until);
            throw new CatalogRateLimitError(until);
          }
          wireCheck(response.status === 304 && etag !== null, 'Catalog HTTP response was refused');
          return { status: 'unchanged' };
        }
        const encoding = response.headers?.['content-encoding'];
        if (encoding !== undefined && encoding.toLowerCase() !== 'identity') {
          response.dispose();
          wireCheck(false, 'Catalog transfer encoding was refused');
        }
        const bytes = await readBounded(response.body, maximum, response.dispose);
        return { status: 'ok', bytes, etag: safeEtag(response.headers?.['etag']) };
      },
      source.work,
    );
  const directory = '/v1/' + channel;
  const previous = ctx.store.snapshot(channel);
  const latestKeys = await request(directory + '/keys/latest.json', MAX_ENVELOPE_BYTES);
  wireCheck(latestKeys.status === 'ok', 'Catalog key metadata was unavailable');
  const latestEnvelope = readCatalogEnvelope(latestKeys.bytes, signal);
  const latest = readLatestCatalogKeySet(latestEnvelope, { ...ctx.policy, now: ctx.now() });
  const knownVersion = previous.head?.keySetVersion ?? 0;
  wireCheck(latest.version <= MAX_KEY_SETS, 'A newer client trust checkpoint is required');
  wireCheck(latest.version >= knownVersion, 'Catalog key metadata rolled back');
  const chain: JsonRecord[] = previous.keys
    .filter(({ version }) => version < latest.version)
    .map(({ envelope }) => readCatalogEnvelope(Buffer.from(envelope, 'utf8'), signal));
  for (let version = chain.length + 1; version < latest.version; version += 2) {
    const fetchKey = async (number: number) => {
      const result = await request(
        directory + '/keys/' + String(number) + '.json',
        MAX_ENVELOPE_BYTES,
      );
      wireCheck(result.status === 'ok', 'Catalog key metadata was unavailable');
      return readCatalogEnvelope(result.bytes, signal);
    };
    const batch = [fetchKey(version)];
    if (version + 1 < latest.version) batch.push(fetchKey(version + 1));
    chain.push(...(await Promise.all(batch)));
  }
  chain.push(latestEnvelope);
  const previousCheck = previous.head?.lastFullCheckAt;
  const storedEtag = previous.head?.etag;
  const etag =
    !ctx.policy.setupOnly &&
    previousCheck != null &&
    previousCheck <= startedAt &&
    startedAt - previousCheck < VALIDATOR_MAX_AGE_MS &&
    previous.active?.sha256 === previous.latest?.sha256 &&
    previous.head?.keySetSha256 === latest.digest &&
    previous.head.latestVerifiedAgainstVersion === latest.version &&
    storedEtag?.startsWith(etagScope) === true &&
    previous.active !== undefined &&
    readCatalogExecutionAuthority({ ...ctx, signal })?.active?.manifest.manifestSha256 ===
      previous.active.sha256
      ? safeEtag(storedEtag.slice(etagScope.length))
      : null;
  return installCatalogParts(
    { ...ctx, signal },
    {
      keySets: chain,
      manifest: async () => {
        const result = await request(directory + '/manifest.json', MAX_ENVELOPE_BYTES, etag);
        return result.status === 'unchanged'
          ? undefined
          : {
              envelope: readCatalogEnvelope(result.bytes, signal),
              validator: {
                etag: ctx.policy.setupOnly || result.etag === null ? null : etagScope + result.etag,
                checkedAt: startedAt,
              },
            };
      },
      download: async ({ bundle }) => {
        const extension = bundle.compression === 'gzip' ? '.json.gz' : '.json';
        const result = await request('/v1/objects/' + bundle.sha256 + extension, bundle.bytes);
        wireCheck(result.status === 'ok', 'Catalog object was unavailable');
        return result.bytes;
      },
    },
  );
}
