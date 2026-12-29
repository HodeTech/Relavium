import { verify } from 'node:crypto';
import { RelaviumError } from '@relavium/shared/relavium-error';
import { z } from 'zod';
import { stableVersionPattern } from './version-pattern.js';

// npm's public registry key. Rotation requires a reviewed release, never trust
// a key supplied alongside an untrusted manifest.
const KEY_ID = 'SHA256:DhQ8wR5APBvFHLF/+Tc+AYvPOdTpcIDqOhxsBHRwC7U';
const PUBLIC_KEY =
  'MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAEY6Ya7W++7aUPzvMTrezH6Ycx3c+HOKYCcNGybJZSCJq/fd7Qa8uuAKtdIkUQtQiEKERhAmE5lMMJhP8OkDOa2g==';
const REGISTRY = 'https://registry.npmjs.org/relavium/';
const MAX_BYTES = 256 * 1024;

export const releaseVersion = z.string().regex(stableVersionPattern);
const manifest = z.object({
  name: z.literal('relavium'),
  version: releaseVersion,
  deprecated: z.string().optional(),
  dist: z.object({
    integrity: z.string().regex(/^sha512-[A-Za-z0-9+/]{86}==$/u),
    tarball: z.string(),
    signatures: z
      .array(z.object({ keyid: z.string(), sig: z.string().max(256) }))
      .min(1)
      .max(8),
  }),
});

export type Release = { readonly version: string; readonly integrity: string };
export const nativeFailure = z.enum([
  'conflict',
  'backup',
  'older',
  'launcher',
  'migration',
  'withdrawn',
  'busy',
  'cancelled',
  'changed',
  'trust',
  'connectivity',
  'space',
  'expired',
  'clock',
  'permissions',
]);

export class UpdateError extends RelaviumError {
  constructor(
    readonly reason:
      | z.infer<typeof nativeFailure>
      | 'review'
      | 'version'
      | 'not-found'
      | 'pending'
      | 'restart'
      | 'preference-changed'
      | 'invalid-preferences'
      | 'signature'
      | 'network'
      | 'installer'
      | 'cancel-unconfirmed'
      | 'preferences'
      | 'ownership',
    options?: ErrorOptions,
  ) {
    super(reason, options);
  }
}

export function compareReleases(candidate: string, installed: string) {
  if (!releaseVersion.safeParse(candidate).success || !releaseVersion.safeParse(installed).success)
    throw new UpdateError('version');
  const before = installed.split('.');
  const diff = candidate.split('.').map((part, i) => Number(part) - Number(before[i]));
  const level = diff.findIndex((value) => value !== 0);
  if (level < 0) return 'current';
  if (Number(diff[level]) < 0) return 'older';
  return level === 2 ? 'patch' : 'new-line';
}

export function verifiedRelease(value: unknown, target: string): Release {
  const parsed = manifest.safeParse(value);
  if (!parsed.success) throw new UpdateError('signature');
  const { version, dist, deprecated } = parsed.data;
  if (
    deprecated ||
    (target !== 'latest' && target !== version) ||
    dist.tarball !== REGISTRY + '-/relavium-' + version + '.tgz'
  )
    throw new UpdateError('signature');
  const payload = Buffer.from('relavium@' + version + ':' + dist.integrity);
  if (
    !dist.signatures.some(
      ({ keyid, sig }) =>
        keyid === KEY_ID &&
        verify(
          'sha256',
          payload,
          { key: Buffer.from(PUBLIC_KEY, 'base64'), format: 'der', type: 'spki' },
          Buffer.from(sig, 'base64'),
        ),
    )
  )
    throw new UpdateError('signature');
  return { version, integrity: dist.integrity };
}

async function registryManifest(response: Response, deadline: AbortSignal): Promise<unknown> {
  if (
    !response.ok ||
    !response.body ||
    Number(response.headers.get('content-length')) > MAX_BYTES
  ) {
    await response.body?.cancel();
    throw new UpdateError(response.status === 404 ? 'not-found' : 'network');
  }
  const chunks: Uint8Array[] = [];
  let bytes = 0;
  const reader: ReadableStreamDefaultReader<Uint8Array> = response.body.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    bytes += value.byteLength;
    if (bytes > MAX_BYTES) {
      await reader.cancel();
      throw new UpdateError('signature');
    }
    chunks.push(value);
  }
  deadline.throwIfAborted();
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

export async function checkRelease(
  target = 'latest',
  signal?: AbortSignal,
  request: typeof fetch = fetch,
): Promise<Release> {
  if (target !== 'latest' && !releaseVersion.safeParse(target).success)
    throw new UpdateError('version');
  if (process.env['NODE_TLS_REJECT_UNAUTHORIZED'] === '0') throw new UpdateError('network');
  const timeout = AbortSignal.timeout(8000);
  const deadline = signal ? AbortSignal.any([timeout, signal]) : timeout;
  try {
    deadline.throwIfAborted();
    const response = await request(REGISTRY + target, {
      signal: deadline,
      redirect: 'error',
      credentials: 'omit',
      headers: { accept: 'application/json' },
    });
    return verifiedRelease(await registryManifest(response, deadline), target);
  } catch (error) {
    if (signal?.aborted) throw new UpdateError('cancelled');
    if (error instanceof UpdateError) throw error;
    throw new UpdateError(error instanceof SyntaxError ? 'signature' : 'network');
  }
}
