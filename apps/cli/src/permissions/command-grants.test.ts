import { execFileSync, spawn } from 'node:child_process';
import { createHmac } from 'node:crypto';
import {
  appendFileSync,
  chmodSync,
  existsSync,
  linkSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { KeychainUnavailableError, type KeychainStore } from '../secrets/keychain.js';
import {
  COMMAND_GRANT_LIMITS,
  COMMAND_GRANTS_KEY_ACCOUNT,
  UNNAMED_PROGRAM,
  canonicalRoot,
  commandGrantRoot,
  commandGrantsPath,
  createCommandGrantStore,
  grantRecordMac,
  removeCommandGrantsFile,
  rootDigest,
  type CommandGrantStore,
} from './command-grants.js';
import { SEEDED_AT as AT, grantLine } from './command-grants.test-support.js';

/**
 * What is left of ADR-0118 §2 after Remember retired (ADR-0174, OD-U9-38): the housekeeping that lists and withdraws what an older
 * version stored. Nothing here writes a grant, so every file a test needs is SEEDED as that older version would have left it.
 * The keychain is an in-memory fake; the file system is a real temp directory.
 */
class FakeKeychain implements KeychainStore {
  readonly entries = new Map<string, string>();
  failure: 'none' | 'throws' = 'none';
  get(account: string): string | null {
    if (this.failure === 'throws') throw new KeychainUnavailableError('locked');
    return this.entries.get(account) ?? null;
  }
  set(account: string, secret: string): void {
    if (this.failure === 'throws') throw new KeychainUnavailableError('locked');
    this.entries.set(account, secret);
  }
  delete(account: string): boolean {
    // A locked keychain refuses a delete as it refuses a read (the seam's contract: a backend failure throws), and the entry stays.
    if (this.failure === 'throws') throw new KeychainUnavailableError('locked');
    return this.entries.delete(account);
  }
}

let home: string;
let project: string;
let keychain: FakeKeychain;
let messages: string[];

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'relavium-grants-home-'));
  project = mkdtempSync(join(tmpdir(), 'relavium-grants-project-'));
  keychain = new FakeKeychain();
  messages = [];
});
afterEach(() => {
  rmSync(home, { recursive: true, force: true });
  rmSync(project, { recursive: true, force: true });
});

const NOW = new Date('2026-11-19T12:00:00.000Z');

function store(
  root = project,
  overrides: Partial<Parameters<typeof createCommandGrantStore>[0]> = {},
): CommandGrantStore {
  return createCommandGrantStore({
    homeDir: home,
    projectRoot: root,
    keychain,
    notify: (message) => messages.push(message),
    now: () => NOW,
    ...overrides,
  });
}

const file = (): string => commandGrantsPath(home);
const text = (): string => readFileSync(file(), 'utf8');
/** chmod-based refusals do not hold for root (a container run) or on Windows. */
const CAN_REFUSE = process.platform !== 'win32' && process.getuid?.() !== 0;
const nonEmptyLines = (): string[] =>
  text()
    .split('\n')
    .filter((line) => line !== '');
const tombstones = (): string[] => nonEmptyLines().filter((line) => line.includes('"revoked"'));
/** A valid tombstone line for an id that names nothing: it costs a line and bytes, grants nothing and revokes nothing. */
const filler = (index: number): string =>
  JSON.stringify({ v: 1, revoked: `filler-${String(index)}`, at: AT });
function writeFile(content: string): void {
  mkdirSync(dirname(file()), { recursive: true });
  writeFileSync(file(), content);
}
/** Make the keychain hold a usable key, as the version that stored the grants would have left it. */
function useKey(fill = 5): Buffer {
  const key = Buffer.alloc(32, fill);
  keychain.entries.set(COMMAND_GRANTS_KEY_ACCOUNT, key.toString('base64'));
  return key;
}
/** A grant line for THIS project under the seeded key. */
function line(
  argv: readonly string[],
  id: string,
  options?: { readonly program?: string; readonly at?: string },
): string {
  return grantLine(Buffer.alloc(32, 5), canonicalRoot(project), argv, id, options);
}
/** Seed the file and the key with these lines, as an older version's chat would have left them. */
function seed(...lines: readonly string[]): void {
  useKey();
  writeFile(`\n${lines.join('\n')}\n`);
}
const NPM_TEST = (id = 'grant-1'): string => line(['npm', 'test'], id, { program: 'npm' });
const GIT_STATUS = (id = 'grant-2'): string => line(['git', 'status'], id, { program: 'git' });

describe('the root digest', () => {
  const key = Buffer.alloc(32, 7);
  const root = rootDigest(key, '/work/repo');

  it('is keyed, versioned and deterministic', () => {
    expect(root).toMatch(/^[0-9a-f]{64}$/u);
    expect(rootDigest(key, '/work/repo')).toBe(root);
    expect(rootDigest(Buffer.alloc(32, 8), '/work/repo'), 'another key, another digest').not.toBe(
      root,
    );
    expect(rootDigest(key, '/work/other'), 'another root, another digest').not.toBe(root);
  });
});

describe('the project root', () => {
  it('is the directory that holds the nearest .relavium/, else the working directory', () => {
    expect(commandGrantRoot('/work/repo/packages/app', '/work/repo/.relavium')).toBe('/work/repo');
    expect(commandGrantRoot('/work/repo', undefined)).toBe('/work/repo');
  });
});

describe('listing', () => {
  it('lists this root’s live grants in file order by 1-based index, with the program and the argument count and never the command', () => {
    seed(NPM_TEST('a'), GIT_STATUS('b'), line(['cat', 'x', 'y', 'z'], 'c', { program: 'cat' }));
    expect(store().list()).toEqual({
      ok: true,
      grants: [
        { index: 1, id: 'a', program: 'npm', args: 1, grantedAt: AT },
        { index: 2, id: 'b', program: 'git', args: 1, grantedAt: AT },
        { index: 3, id: 'c', program: 'cat', args: 3, grantedAt: AT },
      ],
    });
  });

  it('says UNNAMED for a record that did not name its program', () => {
    seed(line(['./scripts/build.sh', '--release'], 'a'));
    const listed = store().list();
    expect(listed.ok && listed.grants.map((g) => [g.program, g.args])).toEqual([
      [UNNAMED_PROGRAM, 1],
    ]);
  });

  it('lists nothing from another root, and shares grants between two paths to one tree and by nothing else', () => {
    seed(NPM_TEST('a'));
    const real = canonicalRoot(project);
    const link = join(
      tmpdir(),
      `relavium-grants-link-${String(process.pid)}-${String(Date.now())}`,
    );
    symlinkSync(real, link, 'dir');
    const other = mkdtempSync(join(tmpdir(), 'relavium-grants-other-'));
    try {
      const viaLink = store(link).list();
      expect(viaLink.ok && viaLink.grants.map((g) => g.id), 'the symlinked path sees it').toEqual([
        'a',
      ]);
      expect(store(other).list(), 'a clone elsewhere shares none').toEqual({
        ok: true,
        grants: [],
      });
    } finally {
      rmSync(other, { recursive: true, force: true });
      rmSync(link, { force: true });
    }
  });

  it('is empty, not a fault, with no key and no file, and a read never generates the key or the file', () => {
    expect(store().list()).toEqual({ ok: true, grants: [] });
    expect(keychain.entries.size, 'a read never generates the key').toBe(0);
    expect(existsSync(file()), 'and creates no file').toBe(false);
    expect(existsSync(dirname(file())), 'nor the directory').toBe(false);
  });

  it('with no key yet still reports an unreadable file, so the recovery is offered', () => {
    writeFile('not json\n');
    expect(store().list()).toEqual({ ok: false, reason: 'unreadable' });
  });

  it('with no key yet counts a well-formed record as one it cannot verify instead of listing it', () => {
    writeFile(`\n${NPM_TEST('a')}\n`);
    expect(store().list()).toEqual({ ok: true, grants: [], ignored: 1 });
  });

  it('a renewal (a later record for the same argv) is one grant dated by the latest of them', () => {
    seed(
      line(['npm', 'test'], 'old', { program: 'npm', at: '2026-11-01T00:00:00.000Z' }),
      line(['npm', 'test'], 'new', { program: 'npm', at: '2026-11-15T00:00:00.000Z' }),
    );
    const listed = store().list();
    expect(listed.ok && listed.grants).toEqual([
      { index: 1, id: 'old', program: 'npm', args: 1, grantedAt: '2026-11-15T00:00:00.000Z' },
    ]);
  });
});

describe('the fold fails closed (ADR-0084 §5)', () => {
  it('a garbage line makes the WHOLE store unreadable and says so exactly once, without a command in the message', () => {
    seed(NPM_TEST());
    appendFileSync(file(), '\n{"v":1,"revoked":\n');
    const grants = store();
    expect(grants.list()).toEqual({ ok: false, reason: 'unreadable' });
    expect(grants.list()).toEqual({ ok: false, reason: 'unreadable' });
    expect(messages).toHaveLength(1);
    expect(messages[0]).toContain('relavium permissions revoke --all');
    expect(messages[0]?.replace(file(), ''), 'no command in the message').not.toContain('npm');
    // The one place a person learns why the list is empty: the reason is in the message, with what the file now is.
    expect(messages[0]).toContain('a line does not parse');
    expect(messages[0]).toContain('no effect');
  });

  it('a truncated TOMBSTONE does not resurrect the grant it was revoking', () => {
    seed(NPM_TEST());
    // The revocation line, cut in half: a skipping reader would drop it and the grant would be live again.
    appendFileSync(file(), '\n{"v":1,"revoked":"grant-1","at":"2026-1');
    expect(store().list()).toEqual({ ok: false, reason: 'unreadable' });
  });

  it('a record that is not a grant or a revocation reads as unreadable too', () => {
    seed(NPM_TEST());
    appendFileSync(file(), '\n{"v":1,"unexpected":true}\n');
    expect(store().list()).toEqual({ ok: false, reason: 'unreadable' });
    expect(messages).toHaveLength(1);
    expect(messages[0]).toContain('a line is not a grant or a revocation');
  });

  it('a torn tail (a process killed mid-append) makes the store unreadable, and nothing is appended behind it', () => {
    seed(NPM_TEST());
    appendFileSync(file(), '{"v":1,"revoked":"gr'); // no terminator
    const before = text();
    const grants = store();
    expect(grants.list()).toEqual({ ok: false, reason: 'unreadable' });
    expect(grants.revoke(1)).toEqual({ ok: false, reason: 'unreadable' });
    expect(grants.revokeById('grant-1')).toEqual({ ok: false, reason: 'unreadable' });
    expect(text(), 'a store that cannot be read is not appended to').toBe(before);
  });

  it('a grant time that is not an ISO instant is not a grant: a hand-edited line cannot carry a newline or an escape into a listing', () => {
    seed(NPM_TEST());
    writeFile(text().replace(/"at":"[^"]*"/u, String.raw`"at":"x\n  2. sudo  (0 arguments)"`));
    expect(store().list()).toEqual({ ok: false, reason: 'unreadable' });
  });

  it('each distinct failure is reported once: a first failure does not use up the notice for a later one', () => {
    writeFile('not json\n');
    const grants = store();
    useKey();
    grants.list();
    grants.list();
    expect(messages).toHaveLength(1);
    writeFile('\n{"v":1}\n');
    grants.list();
    expect(messages).toHaveLength(2);
  });
});

describe('revocation does not depend on file order, and one argv is one grant', () => {
  it('a replayed grant line stays revoked, and so does a tombstone placed above its grant', () => {
    seed(NPM_TEST());
    const grantRecord = nonEmptyLines()[0] ?? '';
    expect(store().revoke(1)).toMatchObject({ ok: true });
    expect(store().list()).toEqual({ ok: true, grants: [] });
    appendFileSync(file(), `\n${grantRecord}\n`); // the same line again, after its tombstone
    expect(store().list(), 'a replayed line').toEqual({ ok: true, grants: [] });
    const tombstone = nonEmptyLines()[1] ?? '';
    writeFile(`\n${tombstone}\n${grantRecord}\n`); // the tombstone moved above the grant
    expect(store().list(), 'a reordered tombstone').toEqual({ ok: true, grants: [] });
  });

  it('a revoked argv that was remembered again is the NEW record: a tombstone names an id, never an argv', () => {
    seed(NPM_TEST('first'));
    expect(store().revoke(1)).toMatchObject({ ok: true, id: 'first' });
    appendFileSync(file(), `\n${NPM_TEST('second')}\n`);
    const listed = store().list();
    expect(listed.ok && listed.grants.map((g) => g.id)).toEqual(['second']);
  });

  it('two records for one argv (two processes remembered it at the same moment) are one listed grant, and one revoke withdraws both', () => {
    seed(NPM_TEST('twin-a'), NPM_TEST('twin-b'));
    const grants = store();
    const listed = grants.list();
    expect(listed.ok && listed.grants.map((g) => g.id)).toEqual(['twin-a']);
    expect(grants.revoke(1)).toMatchObject({ ok: true, id: 'twin-a', ids: ['twin-a', 'twin-b'] });
    expect(grants.list(), 'the twin did not keep the command listed').toEqual({
      ok: true,
      grants: [],
    });
    expect(tombstones()).toHaveLength(2);
  });

  it('revokeById names an identity: it takes the grant that holds the id (or a twin’s id), with every record, and is blind to positions', () => {
    seed(NPM_TEST('twin-a'), NPM_TEST('twin-b'), GIT_STATUS('solo'));
    const grants = store();
    // The twin's own id, not the listed one, still names the grant: both records are withdrawn.
    expect(grants.revokeById('twin-b')).toMatchObject({
      ok: true,
      id: 'twin-a',
      ids: ['twin-a', 'twin-b'],
    });
    const left = grants.list();
    expect(left.ok && left.grants.map((g) => g.id), 'the other grant is untouched').toEqual([
      'solo',
    ]);
    expect(tombstones()).toHaveLength(2);
    // A grant that is gone is gone: the same id again, and an id that never existed, name nothing.
    expect(grants.revokeById('twin-a')).toEqual({ ok: false, reason: 'no-such-grant' });
    expect(grants.revokeById('never')).toEqual({ ok: false, reason: 'no-such-grant' });
    // What is left is still withdrawn by its own id, wherever it now sits in the list.
    expect(grants.revokeById('solo')).toMatchObject({ ok: true, id: 'solo', ids: ['solo'] });
    expect(grants.list()).toEqual({ ok: true, grants: [] });
  });

  it('revokeById reads the store like revoke does: a file that does not parse is unreadable, never an empty store', () => {
    seed(NPM_TEST());
    appendFileSync(file(), 'not a line\n');
    expect(store().revokeById('grant-1')).toEqual({ ok: false, reason: 'unreadable' });
  });
});

describe('revoking', () => {
  it('appends one tombstone for exactly the numbered grant, and the numbers close up', () => {
    seed(NPM_TEST('g1'), GIT_STATUS('g2'), line(['cat', 'a'], 'g3', { program: 'cat' }));
    const grants = store();
    expect(grants.revoke(2)).toEqual({ ok: true, id: 'g2', ids: ['g2'], program: 'git', args: 1 });
    const listed = grants.list();
    expect(listed.ok && listed.grants.map((g) => [g.index, g.id])).toEqual([
      [1, 'g1'],
      [2, 'g3'],
    ]);
    // Append-only: the file grew by a tombstone; nothing was rewritten.
    expect(nonEmptyLines()).toHaveLength(4);
  });

  it('writes exactly one framed tombstone and nothing else: a leading newline, the id, the time, no command and no key', () => {
    seed(NPM_TEST('g1'));
    const before = text();
    store().revoke(1);
    expect(text()).toBe(
      `${before}\n${JSON.stringify({ v: 1, revoked: 'g1', at: NOW.toISOString() })}\n`,
    );
    const key = keychain.entries.get(COMMAND_GRANTS_KEY_ACCOUNT) ?? '';
    expect(key.length).toBeGreaterThan(20);
    expect(text(), 'the digest key never enters the file').not.toContain(key);
  });

  it('refuses an index that is not there and changes nothing', () => {
    seed(NPM_TEST());
    const before = text();
    const grants = store();
    expect(grants.revoke(0)).toEqual({ ok: false, reason: 'no-such-grant' });
    expect(grants.revoke(2)).toEqual({ ok: false, reason: 'no-such-grant' });
    expect(text()).toBe(before);
  });

  it('cannot reach another root’s grant by number', () => {
    const other = mkdtempSync(join(tmpdir(), 'relavium-grants-other-'));
    try {
      seed(NPM_TEST());
      const before = text();
      expect(store(other).revoke(1)).toEqual({ ok: false, reason: 'no-such-grant' });
      expect(text()).toBe(before);
    } finally {
      rmSync(other, { recursive: true, force: true });
    }
  });

  it('with no key yet there is no grant to name, and with a locked keychain the key is checked BEFORE the file', () => {
    expect(store().revoke(1)).toEqual({ ok: false, reason: 'no-such-grant' });
    expect(keychain.entries.size, 'a revoke never generates the key').toBe(0);
    writeFile('not json\n');
    keychain.failure = 'throws';
    expect(store().revoke(1)).toEqual({ ok: false, reason: 'no-key' });
  });

  it.skipIf(!CAN_REFUSE)(
    'a tombstone that cannot be written says unwritable, changes nothing and leaves the grant listed',
    () => {
      seed(NPM_TEST());
      chmodSync(file(), 0o400);
      try {
        const before = text();
        expect(store().revoke(1)).toEqual({ ok: false, reason: 'unwritable' });
        expect(text(), 'a revoke that could not be written changed nothing, and said so').toBe(
          before,
        );
        const listed = store().list();
        expect(listed.ok && listed.grants).toHaveLength(1);
      } finally {
        chmodSync(file(), 0o600);
      }
    },
  );

  it.skipIf(process.platform === 'win32')('heals a looser mode on the file it appends to', () => {
    seed(NPM_TEST());
    chmodSync(file(), 0o644);
    expect(store().revoke(1)).toMatchObject({ ok: true });
    expect(statSync(file()).mode & 0o777, 'healed').toBe(0o600);
  });

  it('two stores appending in turn (two processes) lose no line and withdraw one grant each', () => {
    seed(NPM_TEST('g1'), GIT_STATUS('g2'));
    const a = store();
    const b = store();
    expect(a.revoke(1)).toMatchObject({ ok: true, id: 'g1' });
    expect(b.revokeById('g2')).toMatchObject({ ok: true, id: 'g2' });
    expect(nonEmptyLines()).toHaveLength(4);
    expect(a.list()).toEqual({ ok: true, grants: [] });
  });

  it.skipIf(process.platform === 'win32')(
    'does not create the directory it appends into: a store that vanished after the read is unwritable, not rebuilt',
    () => {
      seed(NPM_TEST());
      const vanishing = store(project, {
        // `now` runs after the file was read and before it is appended to.
        now: () => {
          rmSync(dirname(file()), { recursive: true, force: true });
          return NOW;
        },
      });
      expect(vanishing.revoke(1)).toEqual({ ok: false, reason: 'unwritable' });
      expect(existsSync(dirname(file()))).toBe(false);
    },
  );
});

describe('revokeAll', () => {
  it('removes the file, every root’s grants with it, and the key too, and is the recovery from a bad file', () => {
    seed(NPM_TEST());
    appendFileSync(file(), '\nnot json\n');
    const grants = store();
    expect(grants.list().ok).toBe(false);
    expect(grants.revokeAll()).toEqual({ ok: true, removed: true });
    expect(existsSync(file())).toBe(false);
    expect(
      keychain.entries.has(COMMAND_GRANTS_KEY_ACCOUNT),
      'the store’s own revokeAll forgets the key too',
    ).toBe(false);
    expect(grants.revokeAll()).toEqual({ ok: true, removed: false });
    expect(grants.list()).toEqual({ ok: true, grants: [] });
  });

  it.skipIf(!CAN_REFUSE)(
    'that cannot remove the file says so, never "nothing to remove", and keeps the key',
    () => {
      seed(NPM_TEST());
      chmodSync(dirname(file()), 0o500); // the directory refuses the unlink
      try {
        expect(store().revokeAll()).toEqual({ ok: false, reason: 'unwritable' });
        expect(existsSync(file())).toBe(true);
        expect(keychain.entries.has(COMMAND_GRANTS_KEY_ACCOUNT)).toBe(true);
      } finally {
        chmodSync(dirname(file()), 0o700);
      }
    },
  );
});

describe('the bounds (ADR-0118 §2), kept for reading', () => {
  it('reads a file past the LINE bound as unreadable at exactly the boundary: 8,192 lines read, 8,193 do not, blank lines are free', () => {
    useKey();
    const lines = (count: number): string =>
      Array.from({ length: count }, (_, i) => filler(i)).join('\n');
    writeFile(`\n${lines(COMMAND_GRANT_LIMITS.lines)}\n\n\n\n`);
    expect(store().list(), 'the 8,192nd line, with blank lines around it').toEqual({
      ok: true,
      grants: [],
    });
    writeFile(`\n${lines(COMMAND_GRANT_LIMITS.lines + 1)}\n`);
    expect(store().list()).toEqual({ ok: false, reason: 'unreadable' });
    expect(messages).toHaveLength(1);
    expect(messages[0]).toContain('more lines than the bound');
  });

  it('reads a file past the SIZE bound as unreadable at exactly the boundary: 2 MiB reads, 2 MiB + 1 byte does not', () => {
    useKey();
    const padded = (size: number): string => {
      const framed = `\n${filler(0)}\n`;
      return framed + '\n'.repeat(size - Buffer.byteLength(framed));
    };
    writeFile(padded(COMMAND_GRANT_LIMITS.bytes));
    expect(statSync(file()).size).toBe(COMMAND_GRANT_LIMITS.bytes);
    expect(store().list()).toEqual({ ok: true, grants: [] });
    writeFile(padded(COMMAND_GRANT_LIMITS.bytes + 1));
    expect(store().list()).toEqual({ ok: false, reason: 'unreadable' });
    expect(messages.join()).toContain('larger than the size bound');
  });

  it('reads a file past the GRANT bounds as unreadable too: 65 live grants for one root, or 1,025 in all', () => {
    const key = useKey();
    const forRoot = (n: number, root: string, offset = 0): string[] =>
      Array.from({ length: n }, (_, i) =>
        grantLine(key, root, ['cmd', String(i + offset)], `p${String(i + offset)}`),
      );
    writeFile(`\n${forRoot(COMMAND_GRANT_LIMITS.perRoot, canonicalRoot(project)).join('\n')}\n`);
    expect(store().list().ok, '64 for a root').toBe(true);
    writeFile(
      `\n${forRoot(COMMAND_GRANT_LIMITS.perRoot + 1, canonicalRoot(project)).join('\n')}\n`,
    );
    expect(store().list(), '65 for a root').toEqual({ ok: false, reason: 'unreadable' });
    const many = Array.from({ length: COMMAND_GRANT_LIMITS.total }, (_, i) =>
      grantLine(key, `/r/${String(Math.floor(i / 60))}`, ['cmd', String(i)], `t${String(i)}`),
    );
    writeFile(`\n${many.join('\n')}\n`);
    expect(store().list().ok, '1,024 in all').toBe(true);
    writeFile(`\n${[...many, grantLine(key, '/r/extra', ['cmd', 'extra'], 'extra')].join('\n')}\n`);
    expect(store().list(), '1,025 in all').toEqual({ ok: false, reason: 'unreadable' });
  });

  it('a revoke that would push the file past the line bound says so instead of making every grant unreadable', () => {
    const extra = (count: number): string =>
      Array.from({ length: count }, (_, i) => filler(i)).join('\n');
    seed(NPM_TEST());
    appendFileSync(file(), `\n${extra(COMMAND_GRANT_LIMITS.lines - 2)}\n`); // 1 grant + 8,190 = 8,191 lines
    expect(store().revoke(1)).toMatchObject({ ok: true }); // 8,192: exactly the bound
    expect(store().list(), 'still readable at the bound').toEqual({ ok: true, grants: [] });
    seed(NPM_TEST());
    appendFileSync(file(), `\n${extra(COMMAND_GRANT_LIMITS.lines - 1)}\n`); // 8,192 lines
    const before = text();
    expect(store().revoke(1)).toEqual({ ok: false, reason: 'full' });
    expect(text(), 'nothing was written').toBe(before);
    const listed = store().list();
    expect(
      listed.ok && listed.grants,
      'the grant is still readable; --all is the recovery',
    ).toHaveLength(1);
    expect(removeCommandGrantsFile(home)).toEqual({ ok: true, removed: true });
  });

  it('a revoke needs room for its tombstone bytes: a file within 256 bytes of the size bound refuses it', () => {
    seed(NPM_TEST());
    const pad = (size: number): void => {
      const current = statSync(file()).size;
      appendFileSync(file(), '\n'.repeat(size - current));
    };
    pad(COMMAND_GRANT_LIMITS.bytes - 255);
    const before = text();
    expect(store().revoke(1)).toEqual({ ok: false, reason: 'full' });
    expect(text()).toBe(before);
    seed(NPM_TEST());
    pad(COMMAND_GRANT_LIMITS.bytes - 256);
    expect(store().revoke(1)).toMatchObject({ ok: true });
  });

  it('revoking a twinned grant needs a line for EACH twin: at the line bound it is refused, one line sooner it works', () => {
    useKey();
    const twins = [NPM_TEST('t-a'), NPM_TEST('t-b')];
    const fillers = (count: number): string[] => Array.from({ length: count }, (_, i) => filler(i));
    writeFile(`\n${[...twins, ...fillers(COMMAND_GRANT_LIMITS.lines - 3)].join('\n')}\n`); // 8,191 lines
    expect(store().revoke(1)).toEqual({ ok: false, reason: 'full' });
    writeFile(`\n${[...twins, ...fillers(COMMAND_GRANT_LIMITS.lines - 4)].join('\n')}\n`); // 8,190 lines
    expect(store().revoke(1)).toMatchObject({ ok: true });
    expect(store().list()).toEqual({ ok: true, grants: [] });
  });

  it('revoking a twinned grant needs the tombstone BYTES for each twin', () => {
    useKey();
    const twins = `\n${NPM_TEST('t-a')}\n${NPM_TEST('t-b')}\n`;
    const pad = (size: number): string => twins + '\n'.repeat(size - Buffer.byteLength(twins));
    writeFile(pad(COMMAND_GRANT_LIMITS.bytes - 511));
    expect(store().revoke(1)).toEqual({ ok: false, reason: 'full' });
    writeFile(pad(COMMAND_GRANT_LIMITS.bytes - 512));
    expect(store().revoke(1)).toMatchObject({ ok: true });
  });
});

describe('the keychain (ADR-0118 §2, failure modes)', () => {
  it('a locked keychain: list and both revokes say no-key, and nothing is written', () => {
    seed(NPM_TEST());
    const before = text();
    keychain.failure = 'throws';
    const locked = store();
    expect(locked.list()).toEqual({ ok: false, reason: 'no-key' });
    expect(locked.revoke(1)).toEqual({ ok: false, reason: 'no-key' });
    expect(locked.revokeById('grant-1')).toEqual({ ok: false, reason: 'no-key' });
    expect(text()).toBe(before);
  });

  it('a key that was replaced (a reset keychain, a new installation) makes old grants stop listing, and they are counted', () => {
    seed(NPM_TEST());
    keychain.entries.set(COMMAND_GRANTS_KEY_ACCOUNT, Buffer.alloc(32, 1).toString('base64'));
    const grants = store();
    expect(grants.list()).toEqual({ ok: true, grants: [], ignored: 1 });
    expect(grants.revoke(1), 'and there is nothing to withdraw').toEqual({
      ok: false,
      reason: 'no-such-grant',
    });
  });

  it('a 31-byte entry is not a key anywhere, nothing is regenerated over it, and 32 bytes is one', () => {
    keychain.entries.set(COMMAND_GRANTS_KEY_ACCOUNT, Buffer.alloc(31, 1).toString('base64'));
    const stored = keychain.entries.get(COMMAND_GRANTS_KEY_ACCOUNT);
    const grants = store();
    expect(grants.list()).toEqual({ ok: false, reason: 'no-key' });
    expect(grants.revoke(1)).toEqual({ ok: false, reason: 'no-key' });
    expect(grants.revokeById('grant-1')).toEqual({ ok: false, reason: 'no-key' });
    expect(keychain.entries.get(COMMAND_GRANTS_KEY_ACCOUNT), 'not overwritten').toBe(stored);
    expect(existsSync(file())).toBe(false);
    keychain.entries.set(COMMAND_GRANTS_KEY_ACCOUNT, Buffer.alloc(32, 1).toString('base64'));
    expect(store().list()).toEqual({ ok: true, grants: [] });
  });

  it('a stored entry too short to be a key is not used as one', () => {
    keychain.entries.set(COMMAND_GRANTS_KEY_ACCOUNT, Buffer.alloc(4, 1).toString('base64'));
    expect(store().list()).toEqual({ ok: false, reason: 'no-key' });
  });
});

describe('the file protocol', () => {
  it('refuses a symlink at the grants path for reads AND writes: nothing is followed, nothing is written through it', () => {
    const target = join(home, 'elsewhere.txt');
    writeFileSync(target, ''); // an empty file would read as “no grants”, so only the refusal can explain a failure
    mkdirSync(join(home, '.relavium'), { recursive: true });
    symlinkSync(target, file());
    useKey();
    const grants = store();
    expect(grants.list()).toEqual({ ok: false, reason: 'unreadable' });
    expect(grants.revoke(1)).toEqual({ ok: false, reason: 'unreadable' });
    expect(grants.revokeById('x')).toEqual({ ok: false, reason: 'unreadable' });
    expect(readFileSync(target, 'utf8'), 'nothing was written through the link').toBe('');
    expect(messages.join()).toContain('revoke --all');
    // The recovery removes the link itself and leaves what it pointed at.
    expect(removeCommandGrantsFile(home)).toEqual({ ok: true, removed: true });
    expect(existsSync(target)).toBe(true);
    expect(() => lstatSync(file())).toThrow();
  });

  it('a symlink to a REAL grants file is not followed either: the same grants would otherwise be listed through a link', () => {
    seed(NPM_TEST());
    const real = join(home, 'real-grants.ndjson');
    writeFileSync(real, readFileSync(file()));
    rmSync(file());
    symlinkSync(real, file());
    expect(store().list()).toEqual({ ok: false, reason: 'unreadable' });
  });

  it('a grants file with a second hard link is not written through: the other name keeps its bytes and its mode', () => {
    seed(NPM_TEST());
    const other = join(home, 'other-name.txt');
    linkSync(file(), other);
    const before = readFileSync(other, 'utf8');
    const modeBefore = statSync(other).mode & 0o777;
    expect(store().revoke(1)).toEqual({ ok: false, reason: 'unwritable' });
    expect(readFileSync(other, 'utf8'), 'nothing was appended through the link').toBe(before);
    expect(statSync(other).mode & 0o777).toBe(modeBefore);
  });

  it.skipIf(process.platform === 'win32')(
    'a FIFO at the path is unreadable at once instead of blocking',
    () => {
      mkdirSync(join(home, '.relavium'), { recursive: true });
      execFileSync('mkfifo', [file()]);
      // A regression would block this synchronous open for ever and hang the worker instead of failing the test, so a helper
      // process opens the FIFO for writing after a second: that releases a blocked open, and the elapsed time then fails the test.
      const releaser = spawn('sh', ['-c', 'sleep 1; exec 3>"$1"; sleep 2', 'sh', file()], {
        stdio: 'ignore',
      });
      try {
        const started = Date.now();
        expect(store().list()).toEqual({ ok: false, reason: 'unreadable' });
        expect(Date.now() - started, 'it did not wait for a writer').toBeLessThan(800);
      } finally {
        releaser.kill('SIGKILL');
      }
    },
  );

  it('a directory at the path is unreadable, and removing it as a file is a failure, not “nothing to remove”', () => {
    mkdirSync(file(), { recursive: true });
    expect(store().list()).toEqual({ ok: false, reason: 'unreadable' });
    expect(removeCommandGrantsFile(home)).toEqual({ ok: false, reason: 'unwritable' });
  });

  it('a directory at the path says to remove it by hand, not that --all does', () => {
    mkdirSync(file(), { recursive: true });
    store().list();
    expect(messages.join()).toContain('by hand');
    expect(messages.join()).not.toContain('revoke --all');
  });

  it.skipIf(process.platform === 'win32')(
    'a symlink swapped in after the read is not written through, and a FIFO swapped in is not waited on',
    () => {
      const target = join(home, 'elsewhere.txt');
      writeFileSync(target, '');
      const swap = (replace: () => void) => ({
        // `now` runs after the file was read and before it is appended to.
        now: () => {
          rmSync(file());
          replace();
          return NOW;
        },
      });
      seed(NPM_TEST());
      const linked = store(
        project,
        swap(() => symlinkSync(target, file())),
      );
      expect(linked.revoke(1)).toEqual({ ok: false, reason: 'unwritable' });
      expect(readFileSync(target, 'utf8'), 'nothing was written through the link').toBe('');
      rmSync(file());
      seed(NPM_TEST());
      const fifo = store(
        project,
        swap(() => execFileSync('mkfifo', [file()])),
      );
      const started = Date.now();
      expect(fifo.revoke(1)).toEqual({ ok: false, reason: 'unwritable' });
      expect(Date.now() - started, 'did not wait for a reader').toBeLessThan(2000);
    },
  );

  it.skipIf(!CAN_REFUSE)(
    'a directory that cannot be inspected hides the file: list and revoke are unreadable, and --all is a failure, not “nothing to remove”',
    () => {
      seed(NPM_TEST());
      chmodSync(dirname(file()), 0o000);
      try {
        expect(store().list()).toEqual({ ok: false, reason: 'unreadable' });
        expect(store().revoke(1)).toEqual({ ok: false, reason: 'unreadable' });
        expect(removeCommandGrantsFile(home)).toEqual({ ok: false, reason: 'unwritable' });
      } finally {
        chmodSync(dirname(file()), 0o700);
      }
      expect(existsSync(file())).toBe(true);
    },
  );

  it.skipIf(process.platform === 'win32')(
    'a case-variant spelling of the project root shares its grants where the file system folds case',
    () => {
      seed(NPM_TEST());
      // The last segment only: a symlink in the leading path (macOS /var) would be resolved and hide the difference.
      const variant = join(dirname(project), basename(project).replace(/^r/u, 'R'));
      if (!existsSync(variant) || lstatSync(variant).ino !== lstatSync(project).ino) return; // a case-sensitive file system
      const listed = store(variant).list();
      expect(listed.ok && listed.grants).toHaveLength(1);
    },
  );
});

describe('a grant record is authenticated (ADR-0118 §2, review round 2)', () => {
  it('a revoked grant copied under a NEW id does not come back: a record not made with the key is ignored and counted', () => {
    seed(NPM_TEST('g1'));
    const original = JSON.parse(nonEmptyLines()[0] ?? '{}') as Record<string, unknown>;
    expect(store().revoke(1)).toMatchObject({ ok: true });
    appendFileSync(file(), `\n${JSON.stringify({ ...original, id: 'attacker-new-id' })}\n`);
    const fresh = store();
    // The record that does not verify is counted, so a caller can say a list that shows nothing could not be verified.
    expect(fresh.list()).toEqual({ ok: true, grants: [], ignored: 1 });
    expect(messages.join()).toContain('were not made with this installation');
  });

  it.each([
    ['its label', (record: Record<string, unknown>) => ({ ...record, program: 'ls', args: 0 })],
    [
      'its time',
      (record: Record<string, unknown>) => ({ ...record, at: '2030-01-01T00:00:00.000Z' }),
    ],
    ['its id', (record: Record<string, unknown>) => ({ ...record, id: 'renamed' })],
    ['its mac', (record: Record<string, unknown>) => ({ ...record, mac: 'f'.repeat(64) })],
  ])('a record whose %s was edited is ignored, not listed', (_what, edit) => {
    seed(NPM_TEST());
    const record = JSON.parse(nonEmptyLines()[0] ?? '{}') as Record<string, unknown>;
    writeFile(`\n${JSON.stringify(edit(record))}\n`);
    expect(store().list()).toEqual({ ok: true, grants: [], ignored: 1 });
  });

  it('a record made under ANOTHER key is ignored without making the store unreadable: the others are still listed', () => {
    const other = Buffer.alloc(32, 77);
    useKey();
    writeFile(
      `\n${grantLine(other, canonicalRoot(project), ['git', 'status'], 'foreign-1')}\n${NPM_TEST('mine')}\n`,
    );
    const listed = store().list();
    expect(listed.ok && listed.grants.map((g) => g.id)).toEqual(['mine']);
    expect(listed.ok && listed.ignored).toBe(1);
  });

  it('the root digest and the MAC have the documented byte layout (an independent re-computation)', () => {
    const key = Buffer.alloc(32, 3);
    const root = createHmac('sha256', key)
      .update('relavium/command-grants/root/v1\0')
      .update('/work/repo', 'utf8')
      .digest('hex');
    expect(rootDigest(key, '/work/repo')).toBe(root);
    const grant = 'a'.repeat(64);
    const fields = { v: 1 as const, id: 'abc', root, grant, program: 'npm', args: 1, at: AT };
    const mac = createHmac('sha256', key)
      .update(
        ['relavium/command-grants/record/v1', 'abc', root, grant, 'npm', '1', AT].join('\0'),
        'utf8',
      )
      .digest('hex');
    expect(grantRecordMac(key, fields)).toBe(mac);
    expect(grantRecordMac(key, { ...fields, program: undefined })).toBe(
      createHmac('sha256', key)
        .update(
          ['relavium/command-grants/record/v1', 'abc', root, grant, '', '1', AT].join('\0'),
          'utf8',
        )
        .digest('hex'),
    );
  });

  it('a record the way an older version wrote it verifies: the seeding helper and the reader agree on the layout', () => {
    // The helper computes the `grant` field and the MAC as that version did; a drift in either would turn every seeded record
    // into a foreign one here and in every test that lists one.
    const key = useKey();
    const record = JSON.parse(NPM_TEST('a')) as { mac: string; grant: string; root: string };
    expect(record.root).toBe(rootDigest(key, canonicalRoot(project)));
    expect(record.grant).toMatch(/^[0-9a-f]{64}$/u);
    seed(NPM_TEST('a'));
    expect(store().list()).toMatchObject({ ok: true, grants: [{ id: 'a' }] });
  });
});

describe('revoke --all forgets the key, so a restored older copy stops validating', () => {
  it('removes the file and the key; a backup restored afterwards is not trusted under a new key', () => {
    seed(NPM_TEST());
    const backup = readFileSync(file());
    expect(removeCommandGrantsFile(home, keychain)).toEqual({ ok: true, removed: true });
    expect(keychain.entries.has(COMMAND_GRANTS_KEY_ACCOUNT)).toBe(false);
    writeFile(backup.toString('utf8')); // the dotfile sync / backup restore
    useKey(9); // a new installation key
    expect(store().list(), 'the restored grant does not verify under the new key').toEqual({
      ok: true,
      grants: [],
      ignored: 1,
    });
  });

  it('works with a locked keychain (the file goes; the key stays and the failure is ignored)', () => {
    seed(NPM_TEST());
    const key = keychain.entries.get(COMMAND_GRANTS_KEY_ACCOUNT);
    expect(key, 'a key exists to be kept').toBeDefined();
    keychain.failure = 'throws';
    expect(removeCommandGrantsFile(home, keychain)).toEqual({ ok: true, removed: true });
    expect(existsSync(file())).toBe(false);
    expect(
      keychain.entries.get(COMMAND_GRANTS_KEY_ACCOUNT),
      'the locked keychain refused the delete, so the key is exactly as it was',
    ).toBe(key);
  });

  it('with a locked keychain and no file, there is nothing to remove, and the failure is ignored there too', () => {
    useKey();
    keychain.failure = 'throws';
    expect(removeCommandGrantsFile(home, keychain)).toEqual({ ok: true, removed: false });
    expect(keychain.entries.has(COMMAND_GRANTS_KEY_ACCOUNT)).toBe(true);
  });

  it('the store’s own revokeAll with a locked keychain removes the file and leaves the key', () => {
    seed(NPM_TEST());
    keychain.failure = 'throws';
    expect(store().revokeAll()).toEqual({ ok: true, removed: true });
    expect(existsSync(file())).toBe(false);
    expect(keychain.entries.has(COMMAND_GRANTS_KEY_ACCOUNT)).toBe(true);
  });

  it('keeps the key when the file could not be removed: the grants in it still verify', () => {
    mkdirSync(file(), { recursive: true }); // a directory cannot be unlinked as a file
    useKey();
    expect(removeCommandGrantsFile(home, keychain)).toEqual({ ok: false, reason: 'unwritable' });
    expect(keychain.entries.has(COMMAND_GRANTS_KEY_ACCOUNT)).toBe(true);
  });

  it('clears an unusable (short) key entry too, which is the recovery from it', () => {
    keychain.entries.set(COMMAND_GRANTS_KEY_ACCOUNT, Buffer.alloc(8).toString('base64'));
    expect(removeCommandGrantsFile(home, keychain)).toEqual({ ok: true, removed: false });
    expect(keychain.entries.size).toBe(0);
  });

  it('leaves the key alone when no keychain is given (a caller with none to reach)', () => {
    seed(NPM_TEST());
    expect(removeCommandGrantsFile(home)).toEqual({ ok: true, removed: true });
    expect(keychain.entries.has(COMMAND_GRANTS_KEY_ACCOUNT)).toBe(true);
  });
});

describe('the strict shape of a line, and what is merely ignored', () => {
  it.each([
    ['an extra field on a grant', (r: Record<string, unknown>) => ({ ...r, extra: 1 })],
    ['a non-integer argument count', (r: Record<string, unknown>) => ({ ...r, args: 1.5 })],
    ['an argument count past the cap', (r: Record<string, unknown>) => ({ ...r, args: 100_001 })],
    ['an id with a slash', (r: Record<string, unknown>) => ({ ...r, id: 'a/b' })],
    ['an id that is not a string', (r: Record<string, unknown>) => ({ ...r, id: 7 })],
    ['a program with a path in it', (r: Record<string, unknown>) => ({ ...r, program: '/bin/ls' })],
    ['a missing mac', (r: Record<string, unknown>) => ({ ...r, mac: undefined })],
    ['a version other than 1', (r: Record<string, unknown>) => ({ ...r, v: 2 })],
  ])('%s makes the whole store unreadable', (_what, edit) => {
    seed(NPM_TEST());
    const record = JSON.parse(nonEmptyLines()[0] ?? '{}') as Record<string, unknown>;
    appendFileSync(file(), `\n${JSON.stringify(edit(record))}\n`);
    expect(store().list()).toEqual({ ok: false, reason: 'unreadable' });
  });

  it.each([
    ['a tombstone with a free-text time', { v: 1, revoked: 'x', at: 'later' }],
    ['a tombstone with a bad id', { v: 1, revoked: 'a b', at: AT }],
    ['a tombstone with an extra field', { v: 1, revoked: 'x', at: AT, why: 'because' }],
  ])('%s makes the whole store unreadable', (_what, tombstone) => {
    seed(NPM_TEST());
    appendFileSync(file(), `\n${JSON.stringify(tombstone)}\n`);
    expect(store().list()).toEqual({ ok: false, reason: 'unreadable' });
  });

  it('the first record with an id wins: a later one cannot reuse it for another argv', () => {
    seed(
      line(['git', 'status'], 'same-id', { program: 'git' }),
      line(['rm', '-rf', 'x'], 'same-id', { program: 'rm' }),
    );
    const listed = store().list();
    expect(listed.ok && listed.grants.map((g) => [g.id, g.program, g.args])).toEqual([
      ['same-id', 'git', 1],
    ]);
  });

  it('whitespace-only lines are free and carriage returns are tolerated', () => {
    useKey();
    writeFile(`\r\n   \r\n${NPM_TEST('crlf-1')}\r\n\t\r\n`);
    const listed = store().list();
    expect(listed.ok && listed.grants.map((g) => g.id)).toEqual(['crlf-1']);
  });
});
