import { classified } from '../diagnostics/source.js';
import { randomUUID } from 'node:crypto';
import {
  McpAuthorityDatabaseError,
  type McpAuthorityDatabase,
  type McpDecisionSubject,
} from '@relavium/db';
import { canonicalJson } from '@relavium/shared';
import { z } from 'zod';

import {
  publishMcpAttachmentAnchor,
  readMcpAttachmentAnchor,
  readMcpDecisionAnchor,
} from './attachment-anchor.js';
import { mcpDigest, withLocalMcpAuthority } from './authority-store.js';

export const permissionDigest = z.string().regex(/^[0-9a-f]{64}$/u);

export function permissionConflict(): never {
  throw new McpAuthorityDatabaseError('conflict');
}

export interface LocalPermission<T> {
  readonly version: string;
  readonly state: 'off' | 'review_required' | 'approved';
  readonly value?: T;
}

type Subject<T> = McpDecisionSubject<{ decisionId: string; value: T | null }> & {
  readonly searchReviewScope?: string;
};

function versionOf<T>(subject: Subject<T>, digest?: string, marker?: string) {
  return mcpDigest([
    subject.subject,
    digest ?? null,
    marker ?? null,
    ...(subject.searchReviewScope ? [subject.searchReviewScope] : []),
  ]);
}

/** The destination and unattended namespaces share the operator's private
 * journal. Distinct subjects, revisions and markers keep their grants separate. */
export function permissionSubject<T>(
  kind: 'destination' | 'unattended',
  parts: readonly string[],
  schema: z.ZodType<T>,
): Subject<T> {
  return {
    kind,
    subject: mcpDigest(['chat-permission-v1', kind, ...parts]),
    schema: {
      safeParse(input: unknown) {
        const record = z
          .object({ decisionId: z.string().uuid(), value: z.unknown() })
          .strict()
          .safeParse(input);
        if (!record.success || record.data.value === undefined) return { success: false };
        const parsed = schema.nullable().safeParse(record.data.value);
        if (!parsed.success) return { success: false };
        return { success: true, data: { decisionId: record.data.decisionId, value: parsed.data } };
      },
    },
  };
}

function proof<T>(subject: Subject<T>, revision: number, state: string, payload: unknown) {
  return mcpDigest([
    'chat-permission-marker-v1',
    subject.kind,
    subject.subject,
    revision,
    state,
    canonicalJson(payload),
  ]);
}

export function inspectPermission<T>(
  home: string,
  subject: Subject<T>,
  store?: McpAuthorityDatabase,
  readMarker = (key: string) =>
    subject.kind === 'unattended'
      ? readMcpDecisionAnchor(home, key)
      : readMcpAttachmentAnchor(home, key),
) {
  const marker = readMarker(subject.subject);
  const row = store?.read(subject);
  const digest = row && proof(subject, row.revision, row.state, row.payload);
  const revision = row?.revision ?? 0;
  const version = versionOf(subject, digest, marker);
  if (marker !== digest) return { revision, version, state: 'review_required' as const };
  if (!row || (row.state === 'withdrawn' && row.payload.value === null))
    return { revision, version, state: 'off' as const };
  if (row.state !== 'approved' || row.payload.value === null)
    return { revision, version, state: 'review_required' as const };
  return { revision, version, state: 'approved' as const, value: row.payload.value };
}

export function readPermission<T>(
  home: string,
  subject: Subject<T>,
): LocalPermission<T> & { readonly revision: number } {
  return (
    withLocalMcpAuthority(
      home,
      false,
      (store) => inspectPermission(home, subject, store),
      false,
      subject.searchReviewScope,
    ) ?? inspectPermission(home, subject)
  );
}

/** Caller holds the operator claim. A partial publication can only make the
 * previous record require review. A restored row cannot re-use the marker. */
export function replacePermission<T>(
  home: string,
  subject: Subject<T>,
  expected: string,
  value: T | null,
  verify: () => void,
): string {
  // An admission refusal or a changed permission is not a failed write.
  let refused = false;
  const admit = () => {
    try {
      verify();
    } catch (cause) {
      refused = true;
      throw cause;
    }
  };
  try {
    const result = withLocalMcpAuthority(
      home,
      true,
      (store) => store.admit(() => publish(home, store, subject, expected, value, admit)),
      false,
      subject.searchReviewScope,
    );
    if (result === undefined) throw new McpAuthorityDatabaseError('unavailable');
    return result;
  } catch (cause) {
    if (!refused && !(cause instanceof McpAuthorityDatabaseError && cause.reason === 'conflict'))
      classified('storage_failed', cause);
    throw cause;
  }
}

/** Only a dependent withdrawal may use the state already locked by the
 * caller's attachment transaction. There is no authorization path here. */
export function withdrawDependentPermission<T>(
  home: string,
  store: McpAuthorityDatabase,
  subject: Subject<T>,
  verify: () => void,
): void {
  publish(home, store, subject, undefined, null, verify);
}

function publish<T>(
  home: string,
  store: McpAuthorityDatabase,
  subject: Subject<T>,
  expected: string | undefined,
  value: T | null,
  verify: () => void,
): string {
  const current = inspectPermission(home, subject, store);
  if (expected !== undefined && current.version !== expected) return permissionConflict();
  verify();
  if (current.state === 'off' && value === null) return current.version;
  const parsed = subject.schema.safeParse({ decisionId: randomUUID(), value });
  if (!parsed.success || JSON.stringify(parsed.data).length > 64 * 1024)
    return permissionConflict();
  const state = value === null ? 'withdrawn' : 'approved';
  const digest = proof(subject, current.revision + 1, state, parsed.data);
  publishMcpAttachmentAnchor(home, subject.subject, digest, verify);
  verify();
  store.append(subject, current.revision, {
    state,
    recordedAt: Date.now(),
    payload: parsed.data,
  });
  return versionOf(subject, digest, digest);
}
