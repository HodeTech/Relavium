import { classified, relayClassification } from '../diagnostics/source.js';
import { getSystemErrorName } from 'node:util';

import { DbOpenError, isOwnedStorageFailure } from '@relavium/db';
import { ProviderDraftStorageError } from '@relavium/db/provider-drafts';
import Database from 'better-sqlite3';
import { DrizzleError, DrizzleQueryError } from 'drizzle-orm';

import { CliError } from '../process/errors.js';

export class LocalAuthoringMetadataError extends CliError {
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
    error instanceof ProviderDraftStorageError ||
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

export function withReadableAuthoringMetadata<T>(read: () => T): T {
  try {
    return read();
  } catch (error) {
    if (isLocalMetadataReadFailure(error))
      throw classified(
        'storage_failed',
        relayClassification(error, new LocalAuthoringMetadataError(error)),
      );
    throw error;
  }
}
