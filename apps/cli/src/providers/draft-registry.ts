import { createHash } from 'node:crypto';
import { lstatSync, statfsSync, type BigIntStats } from 'node:fs';
import { join } from 'node:path';
import type {
  ProviderDraft,
  ProviderDraftVersion,
  ProviderLifecycle,
  ProviderRouteApproval,
} from '@relavium/db/provider-drafts';
import { ProviderDigestSchema } from '@relavium/shared/provider-definition';

export function hasSupportedKeyStorage(directory: string): boolean {
  if (process.platform === 'darwin') return true; // The registry ACL guard requires local APFS.
  if (process.platform !== 'linux') return false;
  try {
    const { type } = statfsSync(directory, { bigint: true });
    // Local Linux profiles also qualified by the native write adapter.
    return type === 0xef53n || type === 0x58465342n || type === 0x794c7630n;
  } catch {
    return false;
  }
}

export function parseDraftVersion(input: unknown): ProviderDraftVersion | undefined {
  if (typeof input !== 'string' || input.length > 81) return undefined;
  const [revisionText, digest, extra] = input.split(':');
  if (
    revisionText === undefined ||
    !/^[1-9][0-9]{0,15}$/u.test(revisionText) ||
    extra !== undefined
  )
    return undefined;
  const revision = Number(revisionText);
  const checked = ProviderDigestSchema.safeParse(digest);
  return Number.isSafeInteger(revision) && checked.success
    ? { revision, definitionSha256: checked.data }
    : undefined;
}

export function formatDraftVersion(draft: ProviderDraftVersion): string {
  return `${draft.revision}:${draft.definitionSha256}`;
}

export const HISTORY_SIDECARS = ['-wal', '-shm', '-journal'];

export type DraftRegistryState =
  | { readonly kind: 'unavailable' }
  | { readonly kind: 'missing'; readonly parent?: BigIntStats }
  | { readonly kind: 'regular'; readonly parent: BigIntStats; readonly file: BigIntStats };

export function draftRegistryState(directory: string): DraftRegistryState {
  try {
    const parent = lstatSync(directory, { bigint: true, throwIfNoEntry: false });
    if (parent === undefined) return { kind: 'missing' };
    if (!parent.isDirectory() || parent.ino === 0n) return { kind: 'unavailable' };
    const path = join(directory, 'history.db');
    for (const suffix of [
      ...HISTORY_SIDECARS,
      '.migrate.lock',
      '.migrate.lock-wal',
      '.migrate.lock-shm',
      '.migrate.lock-journal',
    ]) {
      const sidecar = lstatSync(path + suffix, { bigint: true, throwIfNoEntry: false });
      if (sidecar !== undefined && !isRegistryFile(sidecar)) return { kind: 'unavailable' };
    }
    const file = lstatSync(path, { bigint: true, throwIfNoEntry: false });
    if (file === undefined) return { kind: 'missing', parent };
    return isRegistryFile(file) ? { kind: 'regular', parent, file } : { kind: 'unavailable' };
  } catch {
    return { kind: 'unavailable' };
  }
}

export function isRegistryFile(file: BigIntStats): boolean {
  return file.isFile() && file.nlink === 1n && file.ino !== 0n;
}

/** Use physical identity so path aliases share an authority and file copies do not. */
export function providerKeyRegistryScope({
  parent,
  file,
}: Extract<DraftRegistryState, { kind: 'regular' }>): string | undefined {
  if (parent.birthtimeNs <= 0n || file.birthtimeNs <= 0n) return undefined;
  return createHash('sha256')
    .update(
      JSON.stringify([
        'provider-key-registry-v1',
        parent.dev.toString(),
        parent.ino.toString(),
        parent.birthtimeNs.toString(),
        file.dev.toString(),
        file.ino.toString(),
        file.birthtimeNs.toString(),
      ]),
    )
    .digest('hex');
}

export function sameRegistry(before: DraftRegistryState, after: DraftRegistryState): boolean {
  return (
    before.kind === 'regular' &&
    after.kind === 'regular' &&
    sameFileIdentity(before.parent, after.parent) &&
    sameFileIdentity(before.file, after.file)
  );
}

export function sameFileIdentity(before: BigIntStats, after: BigIntStats): boolean {
  return before.dev === after.dev && before.ino === after.ino;
}

type DraftRegistryInspection =
  | {
      readonly kind: 'found';
      readonly draft: ProviderDraft;
      readonly lifecycle: ProviderLifecycle;
      readonly providerUuid?: string;
      readonly approval: ProviderRouteApproval | undefined;
      readonly catalogBlock?: 'origin_conflict' | 'review_origin' | 'withdrawn' | 'review_required';
      readonly keyBindingRevision?: number;
      readonly registry: Extract<DraftRegistryState, { kind: 'regular' }>;
    }
  | {
      readonly kind: 'draft_not_found' | 'registry_unavailable' | 'invalid_saved_draft' | 'stopped';
    };

export async function inspectProviderDraft(
  directory: string,
  provider: string,
  route: string | undefined,
  isStopping: () => boolean,
  registryState = () => draftRegistryState(directory),
): Promise<DraftRegistryInspection> {
  const registry = registryState();
  if (registry.kind === 'missing') return { kind: 'draft_not_found' };
  if (registry.kind === 'unavailable') return { kind: 'registry_unavailable' };
  const [
    { openReadOnlyClient, isOwnedStorageFailure },
    { createProviderDraftStore, ProviderDraftStorageError },
    { inspectRouteCatalog },
  ] = await Promise.all([
    import('@relavium/db'),
    import('@relavium/db/provider-drafts'),
    import('./catalog-route-scope.js'),
  ]);
  if (isStopping()) return { kind: 'stopped' };
  if (!sameRegistry(registry, registryState())) return { kind: 'registry_unavailable' };
  let opened: ReturnType<typeof openReadOnlyClient>;
  try {
    opened = openReadOnlyClient(join(directory, 'history.db'));
  } catch (cause) {
    if (!isOwnedStorageFailure(cause)) throw cause;
    return { kind: 'registry_unavailable' };
  }
  let found:
    | {
        readonly draft: ProviderDraft;
        readonly lifecycle: ProviderLifecycle;
        readonly providerUuid?: string;
        readonly approval: ProviderRouteApproval | undefined;
        readonly catalogBlock?:
          | 'origin_conflict'
          | 'review_origin'
          | 'withdrawn'
          | 'review_required';
        readonly keyBindingRevision?: number;
      }
    | undefined;
  try {
    if (!sameRegistry(registry, registryState())) return { kind: 'registry_unavailable' };
    const store = createProviderDraftStore(opened.db);
    const scope = process.platform === 'win32' ? undefined : providerKeyRegistryScope(registry);
    found = store.inspect(provider, route, scope);
    if (found !== undefined && route !== undefined) {
      const catalogBlock = inspectRouteCatalog(
        opened.db,
        found.draft,
        route,
        directory,
        Date.now(),
      );
      if (catalogBlock !== undefined) found = { ...found, catalogBlock };
    }
  } catch (cause) {
    if (cause instanceof ProviderDraftStorageError) return { kind: 'invalid_saved_draft' };
    if (isOwnedStorageFailure(cause)) return { kind: 'registry_unavailable' };
    throw cause;
  } finally {
    opened.sqlite.close();
  }
  if (!sameRegistry(registry, registryState())) return { kind: 'registry_unavailable' };
  return found === undefined ? { kind: 'draft_not_found' } : { kind: 'found', ...found, registry };
}
