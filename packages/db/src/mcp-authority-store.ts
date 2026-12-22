import Database from 'better-sqlite3';
import { createHash } from 'node:crypto';
import { openOwnedExistingSqlite, withOwnedSqlite } from './storage-failure-facts.js';

const digest = /^[a-f0-9]{64}$/u;
const decisionKinds = ['destination', 'credential', 'attachment', 'unattended'] as const;
const decisionStates = ['pending', 'approved', 'withdrawn'] as const;
type DecisionKind = (typeof decisionKinds)[number];
type DecisionState = (typeof decisionStates)[number];

function isDecisionState(value: unknown): value is DecisionState {
  return decisionStates.some((state) => state === value);
}

function decisionRow(value: unknown) {
  if (
    value === null ||
    typeof value !== 'object' ||
    !('revision' in value) ||
    typeof value.revision !== 'number' ||
    !Number.isSafeInteger(value.revision) ||
    value.revision < 1 ||
    !('state' in value) ||
    !isDecisionState(value.state) ||
    !('payload' in value) ||
    typeof value.payload !== 'string' ||
    value.payload.length > 64 * 1024 ||
    !('recordedAt' in value) ||
    typeof value.recordedAt !== 'number' ||
    !Number.isSafeInteger(value.recordedAt) ||
    value.recordedAt < 0
  )
    throw new McpAuthorityDatabaseError('unavailable');
  return {
    revision: value.revision,
    state: value.state,
    payload: value.payload,
    recordedAt: value.recordedAt,
  };
}

function decodePayload(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    // SyntaxError can quote stored decision text. It cannot leave this boundary, even as a cause.
    throw new McpAuthorityDatabaseError('unavailable');
  }
}

/** SQLite may reject malformed JSON during projection, before a row reaches decodePayload.
 * Leave lock errors and native storage faults to their own classifier. */
function readProjection<T>(operation: () => T): T {
  try {
    return operation();
  } catch (error) {
    if (error instanceof Database.SqliteError && error.code === 'SQLITE_ERROR')
      throw new McpAuthorityDatabaseError('unavailable');
    throw error;
  }
}

const initialize = `
  CREATE TABLE mcp_identity (
    singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
    identity TEXT NOT NULL,
    version INTEGER NOT NULL CHECK (version = 1)
  ) STRICT;
  CREATE TABLE mcp_decisions (
    kind TEXT NOT NULL CHECK (kind IN ('destination', 'credential', 'attachment', 'unattended')),
    subject TEXT NOT NULL CHECK (length(subject) = 64),
    revision INTEGER NOT NULL CHECK (revision > 0),
    state TEXT NOT NULL CHECK (state IN ('pending', 'approved', 'withdrawn')),
    payload TEXT NOT NULL CHECK (length(payload) <= 65536 AND json_valid(payload)),
    recorded_at INTEGER NOT NULL,
    PRIMARY KEY (kind, subject, revision)
  ) STRICT, WITHOUT ROWID;
`;

export class McpAuthorityDatabaseError extends Error {
  constructor(
    readonly reason: 'unavailable' | 'conflict',
    /** Opaque scope for a separate review. Never authorizes reading the old store. */
    readonly changedStore?: string,
  ) {
    super(
      reason === 'conflict' ? 'MCP authority changed.' : 'MCP authority storage requires repair.',
    );
    this.name = 'McpAuthorityDatabaseError';
  }
}

export interface McpAuthorityDecision<T> {
  readonly revision: number;
  readonly state: DecisionState;
  readonly payload: T;
  readonly recordedAt: number;
}

export interface McpDecisionSubject<T> {
  readonly kind: DecisionKind;
  readonly subject: string;
  readonly schema: {
    safeParse(
      value: unknown,
    ): { readonly success: true; readonly data: T } | { readonly success: false };
  };
}

/** The connection owns one verified file identity and closes before returning to the host. */
export function withMcpAuthorityDatabase<T>(
  options: {
    readonly path: string;
    readonly identity: string;
    readonly readonly: boolean;
    readonly initialize: boolean;
    readonly verify: () => void;
  },
  operation: (store: McpAuthorityDatabase) => T,
): T {
  if (!digest.test(options.identity) || (options.readonly && options.initialize))
    throw new McpAuthorityDatabaseError('unavailable');
  options.verify();
  const sqlite = openOwnedExistingSqlite(options.path, { readonly: options.readonly, timeout: 0 });
  try {
    return withOwnedSqlite(() => {
      options.verify();
      sqlite.pragma('trusted_schema = OFF');
      if (!options.readonly) {
        sqlite.pragma('synchronous = FULL');
        if (process.platform === 'darwin') sqlite.pragma('fullfsync = ON');
      }
      if (options.initialize) {
        sqlite
          .transaction(() => {
            options.verify();
            sqlite.exec(initialize);
            sqlite.prepare('INSERT INTO mcp_identity VALUES (1, ?, 1)').run(options.identity);
            options.verify();
          })
          .immediate();
      }
      const readIdentity = sqlite.prepare(
        'SELECT identity, version FROM mcp_identity WHERE singleton = 1',
      );
      const approvedRegistrationAttachments = sqlite.prepare(
        'SELECT subject, revision, state, payload, recorded_at AS recordedAt FROM mcp_decisions row ' +
          "WHERE kind = 'attachment' AND state = 'approved' AND json_extract(payload, '$.registrationName') = ? " +
          "AND json_extract(payload, '$.registrationSource') = 'operator' " +
          'AND NOT EXISTS (SELECT 1 FROM mcp_decisions newer WHERE newer.kind = row.kind ' +
          'AND newer.subject = row.subject AND newer.revision > row.revision) LIMIT 513',
      );
      const latest = sqlite.prepare(
        'SELECT revision, state, payload, recorded_at AS recordedAt FROM mcp_decisions ' +
          'WHERE kind = ? AND subject = ? ORDER BY revision DESC LIMIT 1',
      );
      const insert = options.readonly
        ? undefined
        : sqlite.prepare(
            'INSERT INTO mcp_decisions (kind, subject, revision, state, payload, recorded_at) ' +
              'VALUES (?, ?, ?, ?, ?, ?)',
          );
      const verify = () => {
        options.verify();
        const identity: unknown = readIdentity.get();
        if (
          identity === null ||
          typeof identity !== 'object' ||
          !('identity' in identity) ||
          typeof identity.identity !== 'string' ||
          !digest.test(identity.identity) ||
          !('version' in identity) ||
          identity.version !== 1
        )
          throw new McpAuthorityDatabaseError('unavailable');
        if (identity.identity !== options.identity) {
          // ADR-0259. Keep the old journal inaccessible. Classify only a
          // supported identity mismatch, never a failed filesystem check.
          const scope = createHash('sha256')
            .update(JSON.stringify(['mcp-store-change-v1', options.identity, identity.identity]))
            .digest('hex');
          throw new McpAuthorityDatabaseError('unavailable', scope);
        }
      };
      const read = <Value>(
        subject: McpDecisionSubject<Value>,
      ): McpAuthorityDecision<Value> | undefined => {
        verify();
        if (!digest.test(subject.subject) || !decisionKinds.includes(subject.kind))
          throw new McpAuthorityDatabaseError('unavailable');
        const row = latest.get(subject.kind, subject.subject);
        if (row === undefined) return undefined;
        const parsed = decisionRow(row);
        const payload = subject.schema.safeParse(decodePayload(parsed.payload));
        if (!payload.success) throw new McpAuthorityDatabaseError('unavailable');
        return { ...parsed, payload: payload.data };
      };
      verify();
      return operation({
        read,
        keyedSearchProjects(binding: string) {
          verify();
          if (!digest.test(binding)) throw new McpAuthorityDatabaseError('unavailable');
          // This is a conservative count of saved choices, including ones
          // awaiting review. It conveys no authority to use the credential.
          return readProjection(() => {
            const rows = sqlite
              .prepare(
                "SELECT subject,revision,json_extract(payload,'$.decisionId') AS decision FROM mcp_decisions row " +
                  "WHERE kind='destination' AND state='approved' AND json_extract(payload,'$.value.route')='exa-api' " +
                  "AND json_extract(payload,'$.value.binding')=? AND NOT EXISTS " +
                  '(SELECT 1 FROM mcp_decisions newer WHERE newer.kind=row.kind AND newer.subject=row.subject ' +
                  'AND newer.revision>row.revision) ORDER BY subject',
              )
              .iterate(binding);
            const proof = createHash('sha256');
            let count = 0;
            for (const row of rows) {
              if (
                typeof row !== 'object' ||
                !row ||
                !('subject' in row) ||
                typeof row.subject !== 'string' ||
                !digest.test(row.subject) ||
                !('revision' in row) ||
                typeof row.revision !== 'number' ||
                !Number.isSafeInteger(row.revision) ||
                row.revision < 1 ||
                !('decision' in row) ||
                typeof row.decision !== 'string' ||
                row.decision.length !== 36
              )
                throw new McpAuthorityDatabaseError('unavailable');
              proof.update(JSON.stringify([row.subject, row.revision, row.decision]));
              count++;
            }
            return { count, proof: proof.digest('hex') };
          });
        },
        guidedRegistrationNames() {
          verify();
          const rows = readProjection(() =>
            sqlite
              .prepare(
                "SELECT DISTINCT json_extract(payload, '$.registrationName') AS name FROM mcp_decisions row " +
                  "WHERE kind = 'attachment' AND state = 'approved' " +
                  "AND json_extract(payload, '$.networkPurpose') = 'guided-search' " +
                  "AND json_extract(payload, '$.registrationSource') = 'operator' " +
                  "AND json_extract(payload, '$.scope') = 'project' " +
                  'AND NOT EXISTS (SELECT 1 FROM mcp_decisions newer WHERE newer.kind = row.kind ' +
                  'AND newer.subject = row.subject AND newer.revision > row.revision) ORDER BY name LIMIT 513',
              )
              .all(),
          );
          if (rows.length > 512) throw new McpAuthorityDatabaseError('unavailable');
          return rows.map((row: unknown) => {
            if (
              typeof row !== 'object' ||
              !row ||
              !('name' in row) ||
              typeof row.name !== 'string' ||
              !row.name.length ||
              row.name.length > 128
            )
              throw new McpAuthorityDatabaseError('unavailable');
            return row.name;
          });
        },
        operatorRegistrationAttachments<Value>(
          name: string,
          schema: McpDecisionSubject<Value>['schema'],
        ) {
          verify();
          const rows = readProjection(() => approvedRegistrationAttachments.all(name));
          if (rows.length > 512) throw new McpAuthorityDatabaseError('unavailable');
          return rows.map((row: unknown) => {
            if (
              typeof row !== 'object' ||
              row === null ||
              !('subject' in row) ||
              typeof row.subject !== 'string' ||
              !digest.test(row.subject)
            )
              throw new McpAuthorityDatabaseError('unavailable');
            const parsed = decisionRow(row);
            const payload = schema.safeParse(decodePayload(parsed.payload));
            if (!payload.success) throw new McpAuthorityDatabaseError('unavailable');
            return { ...parsed, subject: row.subject, payload: payload.data };
          });
        },
        admit<Value>(operation: () => Value): Value {
          if (insert === undefined) throw new McpAuthorityDatabaseError('unavailable');
          return sqlite
            .transaction(() => {
              verify();
              return { result: operation() };
            })
            .immediate().result;
        },
        append<Value>(
          subject: McpDecisionSubject<Value>,
          expectedRevision: number,
          decision: Omit<McpAuthorityDecision<Value>, 'revision'>,
        ) {
          if (insert === undefined) throw new McpAuthorityDatabaseError('unavailable');
          return sqlite
            .transaction(() => {
              const current = read(subject);
              if ((current?.revision ?? 0) !== expectedRevision)
                throw new McpAuthorityDatabaseError('conflict');
              const admitted = subject.schema.safeParse(decision.payload);
              if (!admitted.success) throw new McpAuthorityDatabaseError('unavailable');
              const { revision, state, payload, recordedAt } = decisionRow({
                revision: expectedRevision + 1,
                state: decision.state,
                payload: JSON.stringify(admitted.data),
                recordedAt: decision.recordedAt,
              });
              insert.run(subject.kind, subject.subject, revision, state, payload, recordedAt);
              verify();
              return revision;
            })
            .immediate();
        },
      });
    });
  } finally {
    sqlite.close();
  }
}

export interface McpAuthorityDatabase {
  admit<T>(operation: () => T): T;
  read<T>(subject: McpDecisionSubject<T>): McpAuthorityDecision<T> | undefined;
  /** Candidate names for local withdrawal only. The caller verifies the project, record and revision. */
  guidedRegistrationNames(): readonly string[];
  /** Metadata for comparing a reviewed replacement with current project choices. */
  keyedSearchProjects(binding: string): { readonly count: number; readonly proof: string };
  operatorRegistrationAttachments<T>(
    name: string,
    schema: McpDecisionSubject<T>['schema'],
  ): readonly (McpAuthorityDecision<T> & { readonly subject: string })[];
  append<T>(
    subject: McpDecisionSubject<T>,
    expectedRevision: number,
    decision: Omit<McpAuthorityDecision<T>, 'revision'>,
  ): number;
}
