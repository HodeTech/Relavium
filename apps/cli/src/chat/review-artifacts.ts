import { isDeepStrictEqual } from 'node:util';
import {
  ChildArtifactSchema,
  inspectArtifacts,
  type ArtifactEntry,
  type ArtifactReader,
  type ArtifactStore,
  type ChildArtifact,
} from '@relavium/core';
import {
  createSessionArtifactStore,
  SessionArtifactError,
  type Db,
  type SessionArtifactKey,
  type SessionChildOwner,
} from '@relavium/db';
import { REVIEW_LIMITS as limits } from '@relavium/shared';
import { looksLikeProviderKey } from '../render/provider-key-shape.js';

export interface ReviewStorageAccess {
  readonly sessionId: string;
  /** Digest of the reviewed project, reader, purpose and exact input set. */
  readonly scope: string;
  readonly recipient: string;
  readonly now: () => number;
  readonly current: () => boolean;
  readonly permits: (record: Readonly<ChildArtifact>, childRunId: string) => boolean;
}
interface StorageConsent extends ReviewStorageAccess {
  readonly positions: number;
  readonly deadline: number;
  readonly consent: () => boolean;
}

function denied(): never {
  throw new SessionArtifactError();
}
function reader(db: Db, key: SessionArtifactKey, access: ReviewStorageAccess): ArtifactReader {
  const ledger = createSessionArtifactStore(db, access.now);
  const { sessionId, operation, scope } = key;
  const recipient = access.recipient;
  const target = Object.freeze({ sessionId, operation, scope });
  const current = () =>
    access.sessionId === sessionId &&
    access.scope === scope &&
    access.current() &&
    access.recipient === recipient;
  return {
    parentSessionId: sessionId,
    operation,
    list: () => {
      if (!current()) denied();
      const snapshot = ledger.inspect(target);
      const items = snapshot.items.map((entry): ArtifactEntry => {
        const { position, state } = entry;
        if (state === 'lost') return { position, state };
        const { revision, childRunId, payload } = entry;
        if (state !== 'captured') return { position, state, revision };
        if (payload && childRunId) {
          try {
            const parsed = ChildArtifactSchema.safeParse(JSON.parse(payload));
            if (
              parsed.success &&
              parsed.data.revision === revision &&
              parsed.data.position === position &&
              JSON.stringify(parsed.data) === payload
            )
              return { position, state, record: parsed.data, childRunId };
          } catch {
            /* Damage to one slot does not invalidate independent evidence. */
          }
        }
        return { position, state: 'lost' };
      });
      return {
        expiresAt: snapshot.expiresAt,
        items,
        current: () => current() && isDeepStrictEqual(snapshot, ledger.inspect(target)),
      };
    },
    withdraw: (position, revision) => {
      if (!current()) denied();
      ledger.withdraw(target, position, revision);
    },
    cleanup: () => {
      if (!current()) denied();
      ledger.remove(target);
    },
  };
}

/** The historical handle exposes no write or dispatch capability. Every
 * inspection takes a fresh snapshot, even for a second page of the same report. */
export function openReviewArtifacts(db: Db, key: SessionArtifactKey, access: ReviewStorageAccess) {
  const port = reader(db, key, access);
  const recipient = access.recipient;
  return {
    inspect: () =>
      inspectArtifacts(port, {
        parentSessionId: access.sessionId,
        operation: port.operation,
        now: access.now,
        current: () => recipient === access.recipient && access.current(),
        mayInspect: (record, childRunId) =>
          record.recipient === recipient && access.permits(record, childRunId),
      }),
    withdraw: port.withdraw,
    cleanup: port.cleanup,
  };
}

/** One live operation only. A lost acknowledgement fences subsequent starts.
 * Callers can still inspect any previously committed records through the reader. */
export function admitReviewArtifacts(db: Db, access: StorageConsent) {
  const { sessionId, scope, recipient, deadline, positions, now } = access;
  let fenced = false;
  const current = () =>
    !fenced &&
    sessionId === access.sessionId &&
    scope === access.scope &&
    recipient === access.recipient &&
    deadline === access.deadline &&
    positions === access.positions &&
    access.current() &&
    access.consent() &&
    now() < deadline;
  if (!/^[a-f0-9]{64}$/u.test(recipient) || !current()) denied();
  const writer = createSessionArtifactStore(db, now).create(sessionId, scope, positions, deadline);
  const { key, expiresAt } = writer;
  const check = () => {
    if (!current() || now() >= expiresAt) denied();
    writer.check();
  };
  function guard<T>(action: () => T) {
    try {
      check();
      const value = action();
      check();
      return value;
    } catch {
      fenced = true;
      return denied();
    }
  }
  const counts = new Map<number, { observations: number; edges: number }>();
  let starts = 0;
  const owners = new Map<number, SessionChildOwner>();
  const port: ArtifactStore<SessionChildOwner> = {
    ...reader(db, key, access),
    begin: (position, previous, owner) =>
      guard(() => {
        if (starts >= limits.attempts) denied();
        const revision = writer.begin(position, previous, owner);
        starts++;
        owners.set(position, owner);
        counts.delete(position);
        return revision;
      }),
    write: (value, owner) =>
      guard(() => {
        const record = ChildArtifactSchema.parse(value);
        if (
          owners.get(record.position) !== owner ||
          record.recipient !== recipient ||
          record.observations.some((o) => [o.id, o.member, o.version].some(looksLikeProviderKey))
        )
          denied();
        const payload = JSON.stringify(record);
        if (!access.permits(record, owner.childRunId) || JSON.stringify(record) !== payload)
          denied();
        const next = { observations: record.observations.length, edges: record.depends.length };
        let { observations, edges } = next;
        for (const [position, prior] of counts)
          if (position !== record.position) {
            observations += prior.observations;
            edges += prior.edges;
          }
        if (observations > limits.observations || edges > limits.edges) denied();
        check();
        const result = writer.capture(record.position, record.revision, owner, payload);
        counts.set(record.position, next);
        return result;
      }),
  };
  return Object.freeze({
    key,
    expiresAt,
    begin: port.begin,
    write: port.write,
    available: () => {
      try {
        check();
        return true;
      } catch {
        fenced = true;
        return false;
      }
    },
    close: () => {
      fenced = true;
      owners.clear();
      counts.clear();
    },
  });
}
