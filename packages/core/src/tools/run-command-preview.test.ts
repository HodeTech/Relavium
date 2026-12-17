import { describe, expect, it } from 'vitest';

import { BUILTIN_TOOLS, BUILTIN_TOOL_IDS } from './builtins.js';
import { commandMaskPolicy, createToolRegistry, scrubbedCommandDisplay } from './registry.js';
import type {
  ToolApprovalLiveContext,
  ToolApprovalRequest,
  ToolDispatchContext,
  ToolHost,
} from './types.js';
import { createInMemoryEffectJournal } from '../engine/execution-host.js';
import { redactSecretShapedText } from './bounding.js';
import { ToolArgsInvalidError } from './errors.js';

/**
 * What the approval card is given for a command (ADR-0118 §1): the whole command as one quoted line (a shortened target locks
 * Allow until the person has read it), one row per argument, and an event preview that tells `["cat","a b"]` from `["cat","a","b"]`.
 */
const host = {
  process: {
    spawn: () => Promise.resolve({ exitCode: 0, stdout: '', stderr: '', durationMs: 1 }),
  },
} as unknown as ToolHost;

async function asked(
  command: string,
  args: readonly string[],
): Promise<{
  readonly request: ToolApprovalRequest;
  readonly input: unknown;
  readonly projection: unknown;
  readonly live: ToolApprovalLiveContext | undefined;
}> {
  let seen: { request: ToolApprovalRequest; live: ToolApprovalLiveContext | undefined } | undefined;
  const effects = createInMemoryEffectJournal({
    kind: 'run',
    runId: 'r',
    nodeId: 'n1',
    attempt: 1,
  });
  let projection: unknown;
  const ctx = {
    nodeId: 'n1',
    grantedToolIds: new Set(BUILTIN_TOOL_IDS),
    config: {},
    toolPolicy: { allowedCommands: [] },
    fsScope: 'sandboxed',
    gateApproved: false,
    effects: {
      ...effects,
      prepare: (...params: Parameters<typeof effects.prepare>) => {
        projection = params[3];
        return effects.prepare(...params);
      },
    },
    effectSlot: 0,
    approval: {
      confirm: (request: ToolApprovalRequest, _signal: unknown, live?: ToolApprovalLiveContext) => {
        seen = { request, live };
        return Promise.resolve({ outcome: 'approve' as const });
      },
    },
  } as unknown as ToolDispatchContext;
  const result = await createToolRegistry({ tools: BUILTIN_TOOLS, host }).dispatch(
    { type: 'tool_call', id: 'c1', name: 'run_command', args: { command, args: [...args] } },
    ctx,
  );
  if (seen === undefined) throw new Error('the hook was not asked');
  return { ...seen, input: result.events.call.toolInput, projection };
}

describe('the run_command approval preview (ADR-0118 §1)', () => {
  it('target is the whole command as one quoted line, and every argument is its own bare row', async () => {
    const { live } = await asked('cat', ['a b', 'c', '']);
    expect(live?.preview.target).toBe("cat 'a b' c ''");
    // Bare values, the program first: a label would spend a row each on a card that has room for few.
    expect(live?.preview.fields).toEqual([
      { name: '', value: 'cat' },
      { name: '', value: 'a b' },
      { name: '', value: 'c' },
      { name: '', value: '' },
    ]);
  });

  it('keeps a leading or trailing space and a quote visible in the quoted line', async () => {
    const { live } = await asked('echo', [' lead', 'trail ', "it's"]);
    expect(live?.preview.target).toContain("' lead'");
    expect(live?.preview.target).toContain("'trail '");
  });

  it('the event preview and the in-process copy are the quoted line too, so the two shapes of one string differ', async () => {
    const joined = await asked('cat', ['a b']);
    const split = await asked('cat', ['a', 'b']);
    expect(joined.request.preview.command).not.toBe(split.request.preview.command);
    expect(joined.request.unredactedPreview?.command).toBe("cat 'a b'");
    expect(split.request.unredactedPreview?.command).toBe('cat a b');
  });

  it('a program with no arguments is a one-row command', async () => {
    const { live, request } = await asked('ls', []);
    expect(live?.preview.target).toBe('ls');
    expect(live?.preview.fields).toEqual([{ name: '', value: 'ls' }]);
    expect(request.argv).toEqual(['ls']);
  });
});

/**
 * The display copy is scrubbed, and since the line is shell-quoted an embedded quote is rewritten (`'"'"'`), which broke the
 * `key='value'` context the detector reads: half of these forms leaked in the quoted line and were masked in the joined one the
 * display copy was before. The joined projection is the oracle: whatever IT masks, the quoted preview must mask too.
 */
describe('the event preview of a command masks everything the joined projection masks', () => {
  const SECRET = 'S3cr3tValue9Zq';
  const KEYS = ['token', 'password', 'api_key', 'PGPASSWORD', 'client_secret', 'secret', 'auth'];
  const forms = [
    ...KEYS.flatMap((key) => [
      `${key}='${SECRET}'`,
      `${key}="${SECRET}"`,
      `${key}=${SECRET}`,
      `--${key}='${SECRET}'`,
      `--${key}=${SECRET}`,
      `{'${key}': '${SECRET}'}`,
      `{"${key}": "${SECRET}"}`,
      `${key}: '${SECRET}'`,
    ]),
    `Authorization: Bearer ${SECRET}${SECRET}`,
    `postgres://user:${SECRET}@db.example/app`,
  ];

  it('for every form the old projection masked', async () => {
    let compared = 0;
    for (const form of forms) {
      const joined = redactSecretShapedText(['psql', form].join(' '));
      if (!joined.includes('[redacted]') || joined.includes(SECRET)) continue; // the oracle masks nothing here: nothing to preserve
      compared += 1;
      const { request, input, projection } = await asked('psql', [form]);
      expect(JSON.stringify(input), form).not.toContain(SECRET);
      expect(JSON.stringify(projection), form).not.toContain(SECRET);
      expect(request.preview.command, form).not.toContain(SECRET);
      expect(request.preview.command, form).toContain('[redacted]');
    }
    expect(compared, 'the corpus exercised the oracle').toBeGreaterThan(40);
  });

  it('a secret in the program name or split from its key across two arguments is masked as well', async () => {
    // Exact and unconditional: an assertion guarded by "unless the oracle leaks" pins nothing exactly when the oracle leaks.
    for (const [command, args, shown] of [
      [`./sk-ant-api03-${SECRET}${SECRET}${SECRET}`, ['--version'], './[redacted] --version'],
      [
        'curl',
        ['--header', `Authorization: Bearer ${SECRET}${SECRET}`],
        "curl --header '[redacted] [redacted]'",
      ],
      // The label and its value are two arguments, so only the joined line reads the pair: the fallback masks every argument.
      ['curl', ['-H', 'Authorization:', `Bearer ${SECRET}${SECRET}`], 'curl [redacted]'],
    ] as const) {
      const { request } = await asked(command, args);
      expect(request.preview.command).toBe(shown);
      expect(request.preview.command).not.toContain(SECRET);
    }
  });

  it('a secret split over two arguments is masked wherever the joined line masks it, not only when the mask COUNT differs (PR #101 review)', async () => {
    // Each argument alone is harmless (`api_key:` has no value, a bare quoted value has no key), and quoting breaks the context the
    // detector reads, so the mask count of the quoted candidate equalled the joined line's while the secret itself stayed readable.
    for (const args of [
      ["token='abc", `${SECRET}'`],
      ['api_key:', `'${SECRET}'`],
      ['{"password":', `"${SECRET}"}`],
    ] as const) {
      const joined = redactSecretShapedText(['tool', ...args].join(' '));
      expect(joined, `the joined line masks it: ${args.join(' ')}`).not.toContain(SECRET);
      const { request } = await asked('tool', args);
      expect(request.preview.command, args.join(' ')).toBe('tool [redacted]');
    }
    // Arguments that are not touched by a mask of the joined line keep their text.
    const { request } = await asked('git', ['commit', '-m', 'fix the build']);
    expect(request.preview.command).toBe("git commit -m 'fix the build'");
  });

  it.each(['--password', '--token', '--api-key', '-p', '--db-password', '--auth-token'])(
    'masks the entire value after %s and keeps the real argv for the host',
    async (flag) => {
      const value = "it's " + SECRET + ' end';
      const args = ['--public', flag, value, 'tail'];
      const { request, live, input, projection } = await asked('tool', args);
      expect(JSON.stringify(input)).not.toContain(SECRET);
      expect(JSON.stringify(projection)).not.toContain(SECRET);
      expect(request.preview.command).toBe(`tool --public ${flag} [redacted] tail`);
      expect(request.argv).toEqual(['tool', ...args]);
      expect(live?.preview.fields[3]?.value).toBe(value);
      const joined = ['tool', ...args].join(' ');
      const policy = commandMaskPolicy(['tool', ...args]);
      expect(policy.joinedSpans.map(({ start, end }) => joined.slice(start, end))).toEqual([value]);
      expect(policy.hideArguments).toBe(false);
    },
  );

  it('keeps the vector rules for chained, inline and user-password flags and their public exceptions', () => {
    for (const args of [
      ['--password', '--token', SECRET],
      ['--password', '12345'],
      ['-u', 'alice:' + SECRET],
      ['--user=alice:' + SECRET],
      ['-ualice:' + SECRET],
      ['--password=short ' + SECRET],
    ]) {
      const display = scrubbedCommandDisplay(['tool', ...args]);
      expect(display).not.toMatch(/S3cr3tValue9Zq|12345|--token/);
      expect(display).toContain('[redacted]');
    }
    for (const args of [
      ['-p', '2222'],
      ['-p', '8080:80'],
      ['-u', '1000:1000'],
      ['--user', 'alice'],
      ['--password-stdin', 'file'],
      ['--max-tokens', '100'],
    ])
      expect(scrubbedCommandDisplay(['tool', ...args])).toBe(['tool', ...args].join(' '));
  });

  it.each([
    ['echo', ['api_key:', "'" + SECRET + "'"]],
    ['printf', ['%s%s', 'password=', SECRET]],
    ['echo', ['password=', 'x ' + SECRET]],
    ['echo', ['password:', 'hunter2 ' + SECRET]],
    ['-ualice:' + SECRET, []],
    ["token='" + SECRET, ["rest'"]],
  ] as const)(
    'protects the approval, tool event and journal of a split or glued credential (%#)',
    async (command, args) => {
      const { input, projection, request } = await asked(command, args);
      expect(request.argv).toEqual([command, ...args]);
      expect(request.preview.command).not.toContain(SECRET);
      expect(JSON.stringify(input)).not.toContain(SECRET);
      expect(projection).toBeDefined();
      expect(JSON.stringify(projection)).not.toContain(SECRET);
    },
  );

  it('refuses a disputed partial mask in a rewritten quoted argument', async () => {
    await expect(asked('echo', ['password:', "user's " + SECRET])).rejects.toBeInstanceOf(
      ToolArgsInvalidError,
    );
  });

  it('keeps the public arguments distinct in the journal when the preview hides all arguments', async () => {
    const record = async (prefix: string, value: string) =>
      (await asked('echo', [prefix, 'api_key:', "'" + value + "'", 'end'])).projection;
    const first = await record('one', SECRET);
    expect(first).toEqual(await record('one', 'AnotherSecret'));
    expect(first).not.toEqual(await record('two', SECRET));
    expect(first).toMatchObject({ args: ['one', '[redacted]', '[redacted]', 'end'] });
  });

  it('leaves an ordinary command readable', async () => {
    const { request } = await asked('git', ['log', '--oneline', '-n', '5', 'a b']);
    expect(request.preview.command).toBe("git log --oneline -n 5 'a b'");
  });
});

describe('scrubbedCommandDisplay: the same line the approval preview shows, for an argv held without a tool call (ADR-0137 §2)', () => {
  it('quotes the argv like the card’s title and leaves an ordinary command readable', () => {
    expect(scrubbedCommandDisplay(['git', 'log', '--oneline', '-n', '5', 'a b'])).toBe(
      "git log --oneline -n 5 'a b'",
    );
    expect(scrubbedCommandDisplay([])).toBe('');
    expect(scrubbedCommandDisplay(['ls'])).toBe('ls');
  });

  it('is exactly the preview a real request carries, for every form of the oracle corpus used above', async () => {
    for (const [command, args] of [
      ['psql', ["password='S3cretValueHere'"]],
      ['curl', ['--header', 'Authorization: Bearer abcdefghijklmnopqrstuvwxyz0123456789ABCD']],
      ['tool', ['--password', 'hunter2hunter2hunter2']],
      ['git', ['status', '--short']],
    ] as const) {
      const { request } = await asked(command, args);
      expect(scrubbedCommandDisplay([command, ...args]), `${command} ${args.join(' ')}`).toBe(
        request.preview.command,
      );
    }
  });

  it('never chooses a quoted spelling that exposes an outer password', async () => {
    for (const delimiter of [',', '/']) {
      const argument = "password='Canary881 https://u:p" + delimiter + "Other936q@h'";
      for (const [program, args] of [
        ['tool', [argument]],
        [argument, []],
      ] as const) {
        const event = (await asked(program, args)).request.preview.command;
        expect(event).toBe(scrubbedCommandDisplay([program, ...args]));
        expect(event).not.toMatch(/Canary881|Other936q/);
      }
    }
  });

  it('masks a secret-shaped argument and never returns one', () => {
    const shown = scrubbedCommandDisplay(['psql', "password='S3cretValueHere'"]);
    expect(shown).not.toContain('S3cretValueHere');
    expect(shown).toContain('[redacted]');
  });
});
