import { batchApprovalDecisions } from '../chat/approval-decision-log.js';
import { recordingCase, verifyRecording } from '../diagnostics/recording.test-support.js';
import { describe, expect, it, vi } from 'vitest';

import { ApprovalCache } from '../chat/chat-mode.js';
import {
  ALLOWLIST_UNREADABLE,
  createPermissionsPort,
  MAX_ALLOWLIST_ENTRIES,
  MAX_ROW_TEXT,
  readPermissions,
  withdrawSessionApproval,
  type PermissionsDeps,
  type WithdrawAnswer,
} from './chat-permissions.js';

/** The `/permissions` popup's data (ADR-0137 §2, ADR-0174): this session's approvals and the repository's allowlist, and taking an approval back. */
function deps(options: { readonly session?: readonly (readonly string[])[] }): PermissionsDeps & {
  readonly cache: ApprovalCache;
} {
  const cache = new ApprovalCache();
  for (const argv of options.session ?? []) cache.rememberAlwaysCommand(argv);
  return { session: cache, cache };
}

it('keeps kind and tool withdrawals scoped and reports a log write failure once', () => {
  const fixture = deps({ session: [['ls']] });
  fixture.cache.allowVerify(fixture.cache.writeEpoch);
  fixture.cache.noteWrite();
  fixture.cache.rememberAlways('edit_file');
  const port = createPermissionsPort(
    {
      ...fixture,
      decisions: { recent: () => ({ rows: [], total: 0 }), dropped: 2 },
    },
    'chat',
  );
  const first = port.load();
  expect(first.kindGrant).toMatchObject({
    kind: 'verify',
    state: 'paused',
  });
  expect(first.kindGrant?.pausedAt).toBeTypeOf('number');
  expect(first.toolGrants).toMatchObject([{ toolId: 'edit_file' }]);
  expect(first.decisions?.dropped).toBe(2);
  expect(port.load().decisions?.dropped).toBe(0);
  if (first.kindGrant === undefined || first.toolGrants?.[0] === undefined)
    throw new Error('Missing session grant rows');
  expect(port.withdraw({ kind: 'kind-grant', row: first.kindGrant }).tone).toBe('done');
  expect(port.withdraw({ kind: 'tool', row: first.toolGrants[0] }).tone).toBe('done');
  expect(port.load().kindGrant).toBeUndefined();
  expect(port.load().toolGrants).toEqual([]);
  expect(fixture.cache.isAlwaysCommand(['ls'])).toBe(true);
});

describe('readPermissions: the repository’s allowlist (ADR-0140 §3)', () => {
  const withAllowlist = (read: NonNullable<PermissionsDeps['allowlist']>): PermissionsDeps => ({
    ...deps({}),
    allowlist: read,
  });

  it('has none where the surface lists none: the snapshot is exactly what it was, with no allowlist key at all', () => {
    const snapshot = readPermissions(deps({}));
    expect('allowlist' in snapshot).toBe(false);
  });

  it('lists the exact entries and the patterns the config resolves, and reads them again on every call', () => {
    const read = vi
      .fn<NonNullable<PermissionsDeps['allowlist']>>()
      .mockReturnValueOnce({ commands: ['git status'], globs: ['npm *'] })
      .mockReturnValueOnce({ commands: ['git status', 'npm test'], globs: undefined });
    const d = withAllowlist(read);
    expect(readPermissions(d).allowlist).toEqual({
      ok: true,
      commands: ['git status'],
      globs: ['npm *'],
      omitted: 0,
    });
    expect(readPermissions(d).allowlist).toEqual({
      ok: true,
      commands: ['git status', 'npm test'],
      globs: [],
      omitted: 0,
    });
    expect(read).toHaveBeenCalledTimes(2);
  });

  it('is empty, not unreadable, for a config that lists nothing', () => {
    expect(
      readPermissions(withAllowlist(() => ({ commands: undefined, globs: undefined }))).allowlist,
    ).toEqual({
      ok: true,
      commands: [],
      globs: [],
      omitted: 0,
    });
  });

  it('keeps at most the bound of each list and counts what it left out; each entry is cut like a command row', () => {
    const many = (prefix: string, count: number): string[] =>
      Array.from({ length: count }, (_, i) => `${prefix}${String(i)}`);
    const list = readPermissions(
      withAllowlist(() => ({
        commands: many('c', MAX_ALLOWLIST_ENTRIES + 3),
        globs: [...many('g', MAX_ALLOWLIST_ENTRIES + 2), 'x'.repeat(MAX_ROW_TEXT + 50)],
      })),
    ).allowlist;
    if (list?.ok !== true) throw new Error('the allowlist was readable');
    expect(list.commands).toHaveLength(MAX_ALLOWLIST_ENTRIES);
    expect(list.globs).toHaveLength(MAX_ALLOWLIST_ENTRIES);
    expect(list.omitted).toBe(3 + 3);
    const long = readPermissions(
      withAllowlist(() => ({ commands: ['x'.repeat(1_000_000)], globs: undefined })),
    ).allowlist;
    if (long?.ok !== true) throw new Error('the allowlist was readable');
    expect([...(long.commands[0] ?? '')]).toHaveLength(MAX_ROW_TEXT);
    expect(long.commands[0]?.endsWith('…')).toBe(true);
  });

  it('masks a secret before it cuts the entry: a token that straddles the cut is not left as a fragment', () => {
    const secret = `sk-ant-api03-${'K'.repeat(40)}`;
    // The token starts 15 characters before the cut (the cut keeps MAX_ROW_TEXT - 1 characters and adds the ellipsis), so the cut text alone
    // would hold a 14-character fragment of it: under the length any secret pattern needs, so only masking the WHOLE entry first hides it.
    const straddling = `${'a'.repeat(MAX_ROW_TEXT - 16)} ${secret} ${'b'.repeat(50)}`;
    const list = readPermissions(
      withAllowlist(() => ({ commands: [straddling], globs: [straddling] })),
    ).allowlist;
    if (list?.ok !== true) throw new Error('the allowlist was readable');
    for (const entry of [...list.commands, ...list.globs]) {
      expect(entry).toContain('[REDACTED]');
      expect(entry).not.toContain('sk-ant');
      expect(entry).not.toContain('KKKK');
      expect([...entry].length).toBeLessThanOrEqual(MAX_ROW_TEXT);
    }
  });

  it('says a config that cannot be read in a fixed sentence that carries nothing of the error, and still reads the rest', () => {
    const snapshot = readPermissions({
      ...deps({ session: [['git', 'status']] }),
      allowlist: () => {
        throw new Error('/secret/path/config.toml: bad entry "rm -rf"');
      },
    });
    expect(snapshot.allowlist).toEqual({ ok: false, text: ALLOWLIST_UNREADABLE });
    expect(JSON.stringify(snapshot.allowlist)).not.toContain('secret');
    expect(snapshot.session?.map((row) => row.text)).toEqual(['git status']);
  });

  it('is carried by the port’s load, so a host that reads the port gets it with the rows', () => {
    const port = createPermissionsPort(
      {
        session: undefined,
        allowlist: () => ({ commands: ['git status'], globs: undefined }),
      },
      'project',
    );
    expect(port.load().allowlist).toMatchObject({ ok: true, commands: ['git status'] });
  });
});

describe('readPermissions', () => {
  it('lists the session’s approvals as the command the card showed, scrubbed, in the order they were approved, and nothing else', () => {
    const d = deps({
      session: [
        ['git', 'push', 'origin', 'main'],
        ['npm', 'test'],
      ],
    });
    d.cache.rememberAlwaysCommand(['curl', 'https://x.test']);
    const snapshot = readPermissions(d);
    expect(snapshot.session).toEqual([
      { argv: ['git', 'push', 'origin', 'main'], text: 'git push origin main' },
      { argv: ['npm', 'test'], text: 'npm test' },
      { argv: ['curl', 'https://x.test'], text: 'curl https://x.test' },
    ]);
    // Nothing is remembered across sessions (ADR-0174): the snapshot has no project section.
    expect('project' in snapshot).toBe(false);
  });

  it('keeps a control, a bidi override and a tab in a command as the characters they are, for the sheet to make visible: nothing is stripped here', () => {
    const argv = ['echo', 'a\u001b[0mb', 'x\u202Ey', 'a\tb', 'l1\nl2'];
    const text = readPermissions(deps({ session: [argv] })).session?.[0]?.text ?? '';
    for (const raw of ['\u001b', '\u202E', '\t', '\n']) expect(text).toContain(raw);
  });

  it('bounds a command’s row once, at load, so a megabyte argument is not measured on every key', () => {
    const rows =
      readPermissions(deps({ session: [['echo', 'x'.repeat(1_000_000)]] })).session ?? [];
    expect([...(rows[0]?.text ?? '')].length).toBeLessThanOrEqual(MAX_ROW_TEXT);
    expect(rows[0]?.text.endsWith('…')).toBe(true);
    const short = readPermissions(deps({ session: [['ls', '-la']] })).session ?? [];
    expect(short[0]?.text).toBe('ls -la');
  });

  it('keeps a row of exactly 400 characters whole and cuts one of 401 to 400 with an ellipsis', () => {
    const argvOf = (length: number): readonly string[] => ['x'.repeat(length)];
    const exactly = readPermissions(deps({ session: [argvOf(400)] })).session?.[0]?.text ?? '';
    expect([...exactly]).toHaveLength(400);
    expect(exactly.endsWith('…')).toBe(false);
    const over = readPermissions(deps({ session: [argvOf(401)] })).session?.[0]?.text ?? '';
    expect([...over]).toHaveLength(400);
    expect(over.endsWith('…')).toBe(true);
  });

  it('lets a cache that throws surface to the host, never an empty list that claims nothing is approved', () => {
    const cache = {
      commandApprovals: (): never => {
        throw new Error('boom');
      },
      forgetCommandApproval: () => undefined,
    };
    expect(() => readPermissions({ session: cache })).toThrow('boom');
  });

  it('masks a secret-shaped argument in a session row, as the card’s title does', () => {
    const rows =
      readPermissions(
        deps({
          session: [
            ['psql', 'password=hunter2'],
            ['tool', '--password', 'hunter2'],
          ],
        }),
      ).session ?? [];
    expect(rows[0]?.text).not.toContain('hunter2');
    expect(rows[0]?.text).toContain('[redacted]');
    expect(rows[1]?.text).toBe('tool --password [redacted]');
  });

  it('has no session list on a surface with no chat', () => {
    expect(readPermissions({ session: undefined }).session).toBeUndefined();
  });
});

const done = (text: string): WithdrawAnswer => ({ tone: 'done', text });
const note = (text: string): WithdrawAnswer => ({ tone: 'note', text });

const row = (...argv: string[]) => ({ argv, text: argv.join(' ') });

describe('withdrawSessionApproval', () => {
  it('withdraws the exact approval and says only that, without claiming the live kind will ask again', () => {
    const argv = ['npm', 'test'];
    const d = deps({ session: [argv] });
    d.cache.allowVerify(d.cache.writeEpoch);
    expect(withdrawSessionApproval(row(...argv), d)).toEqual(done('Session approval withdrawn.'));
    expect(d.cache.commandApprovals()).toEqual([]);
    expect(d.cache.verifyKind()).toBe('live');
  });

  it('withdraws by the exact argv, so a position that moved cannot name another command', () => {
    const d = deps({
      session: [
        ['cat', 'a b'],
        ['cat', 'a', 'b'],
      ],
    });
    expect(withdrawSessionApproval(row('cat', 'a', 'b'), d)).toEqual(
      done('Session approval withdrawn.'),
    );
    expect(d.cache.commandApprovals().map((a) => a.argv)).toEqual([['cat', 'a b']]);
  });

  it('says a row that is already gone is already withdrawn', () => {
    expect(withdrawSessionApproval(row('npm', 'test'), deps({}))).toEqual(
      note('That row was already withdrawn.'),
    );
  });
});

describe('createPermissionsPort', () => {
  it('loads and withdraws through the deps it was given, for the surface it was made for', () => {
    const d = deps({ session: [['git', 'status']] });
    const port = createPermissionsPort(d, 'chat');
    expect(port.surface).toBe('chat');
    const snapshot = port.load();
    expect(snapshot.session).toEqual([{ argv: ['git', 'status'], text: 'git status' }]);
    const first = snapshot.session?.[0];
    if (first === undefined) throw new Error('expected a session row');
    expect(port.withdraw({ kind: 'session', row: first })).toEqual(
      done('Session approval withdrawn.'),
    );
    expect(port.load().session).toEqual([]);
  });

  it('says a verify kind or a tool approval that is already gone is already withdrawn, and a session row the same', () => {
    const port = createPermissionsPort(deps({}), 'chat');
    const gone = note('That row was already withdrawn.');
    expect(
      port.withdraw({
        kind: 'kind-grant',
        row: { kind: 'verify', state: 'live', pausedAt: undefined, text: 'verify' },
      }),
    ).toEqual(gone);
    expect(
      port.withdraw({ kind: 'tool', row: { toolId: 'edit_file', text: 'edit_file' } }),
    ).toEqual(gone);
    expect(port.withdraw({ kind: 'session', row: row('git', 'status') })).toEqual(gone);
  });
});

describe('ApprovalCache.forgetCommandApproval', () => {
  it('takes back one exact argv and reports what it was, or nothing for one that is not there', () => {
    const cache = new ApprovalCache();
    cache.rememberAlwaysCommand(['cat', 'a b']);
    cache.rememberAlwaysCommand(['cat', 'a', 'b']);
    expect(cache.forgetCommandApproval(['cat', 'a', 'b'])).toEqual({ argv: ['cat', 'a', 'b'] });
    expect(cache.commandApprovals().map((a) => a.argv)).toEqual([['cat', 'a b']]);
    expect(cache.forgetCommandApproval(['cat', 'a', 'b'])).toBeUndefined();
    expect(cache.forgetCommandApproval(['nope'])).toBeUndefined();
  });
});

it('never withdraws replacement approvals under stale rows or hides them on a history fault', () => {
  const fixture = deps({ session: [['pnpm', 'test']] });
  const { cache } = fixture;
  cache.allowVerify(cache.writeEpoch);
  cache.rememberAlways('edit_file');
  const owner = createPermissionsPort(
    {
      ...fixture,
      decisions: {
        dropped: 0,
        recent() {
          throw new Error('unreadable');
        },
      },
    },
    'chat',
  );
  const first = owner.load();
  expect(first.decisions?.unavailable).toBe(true);
  const command = first.session?.[0],
    kind = first.kindGrant,
    tool = first.toolGrants?.[0];
  if (!command || !kind || !tool) throw new Error('Missing approvals');
  cache.forgetCommandApproval(command.argv);
  cache.rememberAlwaysCommand(command.argv);
  cache.noteWrite();
  cache.forgetAlways(tool.toolId);
  cache.rememberAlways(tool.toolId);
  expect(owner.withdraw({ kind: 'session', row: command }).tone).toBe('failed');
  expect(owner.withdraw({ kind: 'kind-grant', row: kind }).tone).toBe('failed');
  expect(owner.withdraw({ kind: 'tool', row: tool }).tone).toBe('failed');
  expect(cache.verifyKind()).toBe('paused');
  expect(cache.isAlways(tool.toolId)).toBe(true);
  expect(cache.isAlwaysCommand(command.argv)).toBe(true);
});

recordingCase(
  'keeps decision history loss independent of authority and allowlist errors',
  async () => {
    const fail = () => {
      throw Error('PRIVATE_DENIAL');
    };
    await verifyRecording(
      ['approvals_unreadable', 'configuration_invalid', 'cleanup_failed', 'persistence_failed'],
      () => {
        const decisions = batchApprovalDecisions(
          { prune: fail, append: fail, recent: fail },
          'PRIVATE_SESSION',
          () => 0,
        );
        try {
          const result = readPermissions({ session: undefined, decisions, allowlist: fail });
          expect(result.decisions?.unavailable).toBe(true);
          expect(result.allowlist?.ok).toBe(false);
          decisions.enqueue({
            turnIndex: 0,
            createdAt: 1,
            actionClass: 'fs_write',
            toolLabel: 'PRIVATE_NAME',
            mode: 'ask',
            commandClass: null,
            scope: 'once',
            answer: 'reject',
            denialClass: 'user',
            latencyMs: 10,
          });
        } finally {
          decisions.close();
        }
        expect(decisions.dropped).toBe(1);
        readPermissions({ session: undefined });
      },
    );
  },
);
