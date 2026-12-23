import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { expect, it, vi } from 'vitest';

import { McpAuthorityDatabaseError, withMcpAuthorityDatabase } from './mcp-authority-store.js';

const id = (value: number) => value.toString(16).padStart(64, '0');
const binding = id(600);
const decisionId = '00000000-0000-4000-8000-000000000001';
const choice = { decisionId, value: { route: 'exa-api', binding } };
const guided = {
  networkPurpose: 'guided-search',
  registrationSource: 'operator',
  scope: 'project',
  registrationName: 'lookup',
};

function fixture() {
  const home = mkdtempSync(join(tmpdir(), 'relavium-mcp-authority-'));
  const path = join(home, 'authority.db');
  writeFileSync(path, '', { mode: 0o600 });
  const options = { path, identity: id(0), verify: () => {} };
  withMcpAuthorityDatabase({ ...options, readonly: false, initialize: true }, () => {});
  // Insert raw rows, including cases the production append path refuses.
  const sqlite = new Database(path);
  const insert = sqlite.prepare('INSERT INTO mcp_decisions VALUES (?,?,?,?,?,0)');
  return {
    add(
      kind: 'destination' | 'attachment',
      subject: string,
      payload: unknown,
      revision = 1,
      state = 'approved',
    ) {
      insert.run(kind, subject, revision, state, JSON.stringify(payload));
    },
    damagePayload(value: string) {
      sqlite.pragma('ignore_check_constraints = ON');
      sqlite.prepare('UPDATE mcp_decisions SET payload = ?').run(value);
    },
    setIdentity(value: string) {
      sqlite.prepare('UPDATE mcp_identity SET identity = ?').run(value);
    },
    batch: (write: () => void) => sqlite.transaction(write)(),
    read: <T>(operation: Parameters<typeof withMcpAuthorityDatabase<T>>[1]) =>
      withMcpAuthorityDatabase({ ...options, readonly: true, initialize: false }, operation),
    close() {
      sqlite.close();
      rmSync(home, { recursive: true, force: true });
    },
  };
}

it('distinguishes a changed physical identity from an invalid journal without opening decisions', () => {
  const db = fixture();
  const operation = () => {
    throw new Error('unexpected admission');
  };
  try {
    const check = () => {
      try {
        db.read(operation);
      } catch (err) {
        if (err instanceof McpAuthorityDatabaseError) return err.changedStore;
        throw err;
      }
      throw new Error('unexpected success');
    };
    db.setIdentity(id(1));
    const first = check();
    expect(first).toMatch(/^[a-f0-9]{64}$/u);
    expect(check()).toBe(first);
    db.setIdentity(id(2));
    expect(check()).not.toBe(first);
    db.setIdentity('x'.repeat(64));
    expect(check()).toBeUndefined();
  } finally {
    db.close();
  }
});

it('counts current keyed choices and binds proof to sorted subjects, revisions and decisions', () => {
  const db = fixture();
  try {
    db.batch(() => {
      db.add('destination', id(3), choice);
      db.add('destination', id(2), choice);
      db.add('destination', id(1), choice);
      db.add('destination', id(1), {}, 2, 'withdrawn');
      db.add('destination', id(4), { ...choice, value: { ...choice.value, binding: id(601) } });
      db.add('destination', id(5), { ...choice, value: { route: 'exa-mcp', binding } });
    });
    const read = () => db.read((store) => store.keyedSearchProjects(binding));
    const initial = read();
    expect(initial).toEqual({
      count: 2,
      proof: createHash('sha256')
        .update(JSON.stringify([id(2), 1, decisionId]))
        .update(JSON.stringify([id(3), 1, decisionId]))
        .digest('hex'),
    });
    db.add('destination', id(3), choice, 2);
    expect(read().proof).not.toBe(initial.proof);
    db.add('destination', id(3), {}, 3, 'pending');
    expect(read().count).toBe(1);
  } finally {
    db.close();
  }
});

it('refuses invalid bindings and corrupt project identifiers and decisions', () => {
  for (const [subject, decision] of [
    [id(1), 'bad'],
    ['z'.repeat(64), decisionId],
    [id(1), 42],
  ] as const) {
    const db = fixture();
    try {
      db.add('destination', subject, { ...choice, decisionId: decision });
      for (const value of [binding, 'bad'])
        expect(() => db.read((store) => store.keyedSearchProjects(value))).toThrow(
          new McpAuthorityDatabaseError('unavailable'),
        );
    } finally {
      db.close();
    }
  }
});

it('lists only distinct live project choices for operator guided registrations and refuses overflow', () => {
  const db = fixture();
  try {
    const names = Array.from({ length: 512 }, (_, i) => 'lookup-' + String(i));
    db.batch(() => {
      for (const [i, registrationName] of names.entries())
        db.add('attachment', id(i), { ...guided, registrationName });
      db.add('attachment', id(512), { ...guided, registrationName: names[0] });
      db.add('attachment', id(513), { ...guided, scope: 'operator' });
      db.add('attachment', id(514), { ...guided, registrationSource: 'project' });
      db.add('attachment', id(515), { ...guided, networkPurpose: 'tools' });
      db.add('attachment', id(516), guided);
      db.add('attachment', id(516), {}, 2, 'withdrawn');
    });
    const read = () => db.read((store) => store.guidedRegistrationNames());
    expect(read()).toEqual(names.toSorted());
    db.add('attachment', id(517), guided);
    expect(read).toThrow(new McpAuthorityDatabaseError('unavailable'));
  } finally {
    db.close();
  }
});

it.each(['', 'x'.repeat(129), null])(
  'refuses a malformed guided registration name %#',
  (registrationName) => {
    const db = fixture();
    try {
      db.add('attachment', id(1), { ...guided, registrationName });
      expect(() => db.read((store) => store.guidedRegistrationNames())).toThrow(
        new McpAuthorityDatabaseError('unavailable'),
      );
    } finally {
      db.close();
    }
  },
);

it('refuses damaged decision text without exposing parser fragments', () => {
  const db = fixture();
  const schema = { safeParse: () => ({ success: false as const }) };
  try {
    db.add('attachment', id(1), guided);
    db.add('destination', id(2), choice);
    db.damagePayload('PRIVATE_OPERATOR_TEXT');
    const unavailable = new McpAuthorityDatabaseError('unavailable');
    expect(() =>
      db.read((store) => store.read({ kind: 'attachment', subject: id(1), schema })),
    ).toThrow(unavailable);
    expect(() =>
      db.read((store) => store.operatorRegistrationAttachments('lookup', schema)),
    ).toThrow(unavailable);
    expect(() => db.read((store) => store.guidedRegistrationNames())).toThrow(unavailable);
    expect(() => db.read((store) => store.keyedSearchProjects(binding))).toThrow(unavailable);
  } finally {
    db.close();
  }
});

it.each(['SQLITE_BUSY', 'SQLITE_LOCKED', 'SQLITE_IOERR'])(
  'preserves a native projection failure (%s)',
  (code) => {
    const db = fixture();
    const cause = new Database.SqliteError('projection unavailable', code);
    try {
      db.read((store) => {
        const prepare = vi.spyOn(Database.prototype, 'prepare').mockImplementationOnce(() => {
          throw cause;
        });
        try {
          let failure: unknown;
          try {
            store.guidedRegistrationNames();
          } catch (error) {
            failure = error;
          }
          expect(failure).toBe(cause);
          expect(prepare).toHaveBeenCalledWith(
            expect.stringContaining('SELECT DISTINCT json_extract'),
          );
        } finally {
          prepare.mockRestore();
        }
      });
    } finally {
      db.close();
    }
  },
);
