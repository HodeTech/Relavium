import { isDeepStrictEqual } from 'node:util';
import { realpathSync } from 'node:fs';
import type { SessionStore } from '@relavium/db';
import { ChatNameError } from '@relavium/db';

import { safeChatTitle } from './session-title.js';
import { CliError } from '../process/errors.js';
import { looksLikeProviderKey } from '../render/provider-key-shape.js';
import { redactSourceExcerpt, sanitizeUntrustedInline } from '../render/sanitize.js';

export interface ExportOwner {
  readonly store: SessionStore;
  readonly sessionId: string;
  /** A live session already owns the writer. A saved session acquires it at publication. */
  readonly ownsWriter?: (() => boolean) | undefined;
  readonly claimSessionWriter?: ((id: string) => () => void) | undefined;
}

export type ExportSource = NonNullable<ReturnType<SessionStore['readExport']>>;

export function changedSource(): CliError {
  return new CliError(
    'invalid_invocation',
    'The chat or its workspace changed. Reopen the saved chat and review the export again.',
  );
}

/** Bind the loaded source to a single revision without holding a DB transaction over the catalog read. */
export function loadExportSource(
  { store, sessionId }: ExportOwner,
  projectCwd?: string,
): NonNullable<ReturnType<SessionStore['loadFull']>> & { readonly source: ExportSource } {
  try {
    const source = store.readExport(sessionId);
    if (projectCwd !== undefined && source?.hidden)
      throw new CliError(
        'invalid_invocation',
        'This historical chat has an unverified export name. Project export is unavailable.',
      );
    const loaded = store.loadFull(sessionId);
    if (!loaded) throw new CliError('invalid_invocation', `no session found with id ${sessionId}`);
    if (
      !source ||
      source.id !== loaded.session.id ||
      source.workingDir !== loaded.session.context.workingDir ||
      !isDeepStrictEqual(source, store.readExport(sessionId))
    )
      throw changedSource();
    if (projectCwd !== undefined) {
      let cwd: string;
      try {
        cwd = realpathSync.native(projectCwd);
      } catch {
        throw changedSource();
      }
      if (cwd !== source.workingDir) throw changedSource();
    }
    return { ...loaded, source };
  } catch (cause) {
    if (cause instanceof ChatNameError) throw changedSource();
    throw cause;
  }
}

/** A reviewed slug must survive the same redaction as its display, including after normalization. */
export function assertExportLabel(label: string, origin: 'target' | 'fixed-title' = 'target') {
  // Earlier writers may have accepted a title we now withhold. Check the
  // locked original before slugging can remove evidence of an assignment.
  if (
    (origin === 'fixed-title' && safeChatTitle(label) === undefined) ||
    looksLikeProviderKey(label) ||
    redactSourceExcerpt(label) !== label ||
    sanitizeUntrustedInline(label) !== label
  )
    throw new CliError(
      'invalid_invocation',
      'The workflow destination cannot be shown safely. Project export is unavailable.',
    );
}

export function authorizeExport(owner: ExportOwner, source: ExportSource): ExportSource {
  try {
    return owner.store.authorizeExport({ source, verify: owner.ownsWriter });
  } catch (cause) {
    if (cause instanceof ChatNameError) throw changedSource();
    throw cause;
  }
}

/** Check while staging as well as before admission. Never hold a transaction across filesystem I/O. */
export function checkExport(owner: ExportOwner, expected: ExportSource) {
  if (
    owner.ownsWriter?.() === false ||
    !isDeepStrictEqual(owner.store.readExport(owner.sessionId), expected)
  )
    throw changedSource();
}
