import { CommanderError } from 'commander';
import { afterEach, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import type { HomeDeps } from './home/drive-home.js';
import { CliError } from './process/errors.js';
import { EXIT_CODES, type ExitCode } from './process/exit-codes.js';
import type { CliIo } from './process/io.js';
import { buildProgram, CLI_VERSION } from './program.js';
import { run, type OpenHome } from './run.js';
import { captureIo } from './test-support.js';

const argv = (...tokens: string[]): string[] => ['node', 'relavium', ...tokens];
const initRefusalDirectories: string[] = [];
afterEach(() => {
  for (const path of initRefusalDirectories.splice(0))
    rmSync(path, { recursive: true, force: true });
});
it.each(['.relavium', 'missing'])(
  'rejects a file or missing --cwd (%s) at admission only',
  async (name) => {
    const path = join(initRefusalCwd(), name);
    const { io, out, err } = captureIo();
    expect(await run(argv('--cwd', path, 'models', '--json'), io)).toBe(
      EXIT_CODES.invalidInvocation,
    );
    expect(out()).toBe('');
    expect(err()).toContain('--cwd');
    expect(err()).not.toContain(path);
    const help = captureIo();
    expect(await run(argv('--cwd', path, 'models', '--help'), help.io)).toBe(EXIT_CODES.success);
    const home = fakeOpenHome(EXIT_CODES.success);
    expect(await run(argv('--cwd', path), interactiveIo().io, home.openHome)).toBe(
      EXIT_CODES.invalidInvocation,
    );
    expect(home.calls()).toHaveLength(0);
  },
);

function initRefusalCwd(): string {
  const path = mkdtempSync(join(tmpdir(), 'relavium-init-refusal-'));
  initRefusalDirectories.push(path);
  writeFileSync(join(path, '.relavium'), 'not a directory');
  return path;
}

/** An interactive-TTY {@link CliIo}: the bare-invocation Home gate (`shouldOpenHome`) needs both TTYs. */
function interactiveIo(env: Record<string, string | undefined> = {}): {
  io: CliIo;
  out: () => string;
  err: () => string;
} {
  const base = captureIo();
  return { ...base, io: { ...base.io, stdoutIsTty: true, stdinIsTty: true, env } };
}

/** A scripted {@link OpenHome} that records the deps it was handed and returns/throws a sentinel. */
function fakeOpenHome(result: ExitCode | (() => Promise<never>)): {
  openHome: OpenHome;
  calls: () => HomeDeps[];
} {
  const seen: HomeDeps[] = [];
  const openHome: OpenHome = async (deps) => {
    seen.push(deps);
    if (typeof result === 'function') return result();
    return result;
  };
  return { openHome, calls: () => seen };
}

/** Runtime-validate the parsed `--json` error envelope rather than asserting its type. */
function isErrorEnvelope(value: unknown): value is { type: string; code: string; message: string } {
  return (
    typeof value === 'object' &&
    value !== null &&
    'type' in value &&
    typeof value.type === 'string' &&
    'code' in value &&
    typeof value.code === 'string' &&
    'message' in value &&
    typeof value.message === 'string'
  );
}

describe('run', () => {
  it.each([
    ['--json', 'chat', 'list', '--help'],
    ['chat', 'list', '-h', '--json'],
    ['chat-list', '--json', '--help'],
    ['--help', '--json'],
    ['--json', 'help', 'chat', 'list'],
    ['models', 'pricing', '--help', '--json'],
  ])('prints text for help request %# starting with %s', async (...args) => {
    const screen = captureIo();
    expect(await run(argv(...args), screen.io)).toBe(0);
    expect(screen.err()).toBe('');
    expect(screen.out()).toContain('Usage: relavium');
    if (args[0] === 'models') {
      expect(screen.out()).toContain('--input <usd-per-mtok>');
      expect(screen.out()).toContain('--output <usd-per-mtok>');
      expect(screen.out()).not.toMatch(/--(?:input|output)-price/u);
    }
  });
  it.each(['--input-price', '--output-price'])(
    'refuses future pricing flag %s at the parser',
    async (flag) => {
      const screen = captureIo();
      expect(await run(argv('models', 'pricing', 'fixture', flag, '2', '--json'), screen.io)).toBe(
        2,
      );
      expect(screen.out()).toBe('');
      expect(screen.err()).toContain('invalid_invocation');
    },
  );

  it('prints help and exits 0 for --help', async () => {
    const { io, out } = captureIo();
    expect(await run(argv('--help'), io)).toBe(0);
    expect(out()).toContain('Usage: relavium');
    expect(out()).toContain('run');
    expect(out()).toContain('Global options');
  });

  it('prints help and exits 0 for a bare invocation', async () => {
    const { io, out } = captureIo();
    expect(await run(argv(), io)).toBe(0);
    expect(out()).toContain('Usage: relavium');
  });

  it('prints the version and exits 0 for --version', async () => {
    const { io, out } = captureIo();
    expect(await run(argv('--version'), io)).toBe(0);
    expect(out()).toContain(CLI_VERSION);
  });

  // The `--json` machine-output contract (ADR-0049) is scoped to a workflow RUN. --help / --version /
  // a bare invocation are exit-0 meta-operations that still print human text to stdout under --json —
  // and nothing to stderr.
  it('keeps --help / --version / bare as human-on-stdout exit-0 meta-ops even under --json', async () => {
    const help = captureIo();
    expect(await run(argv('--json', '--help'), help.io)).toBe(0);
    expect(help.out()).toContain('Usage: relavium');
    expect(help.err()).toBe('');

    const version = captureIo();
    expect(await run(argv('--json', '--version'), version.io)).toBe(0);
    expect(version.out()).toContain(CLI_VERSION);
    expect(version.err()).toBe('');

    const bare = captureIo();
    expect(await run(argv('--json'), bare.io)).toBe(0);
    expect(bare.out()).toContain('Usage: relavium');
    expect(bare.err()).toBe('');
  });

  it('keeps stderr a single JSON envelope under --json even with --verbose (no raw stack)', async () => {
    const { io, out, err } = captureIo();
    expect(await run(argv('--cwd', initRefusalCwd(), 'init', '--json', '--verbose'), io)).toBe(2);
    expect(out()).toBe('');
    // stderr is exactly one parseable JSON line — --verbose adds no raw stack text under --json.
    const lines = err().trimEnd().split('\n');
    expect(lines).toHaveLength(1);
    expect(isErrorEnvelope(JSON.parse(lines[0] ?? ''))).toBe(true);
  });

  it.each(['unknown-operand', '--unknown-operand'])(
    'offers static help without echoing %s on a terminal',
    async (value) => {
      const { io, out, err } = interactiveIo({ TERM: 'xterm' });
      expect(await run(argv(value), io)).toBe(2);
      expect(err()).toContain('relavium: Unknown');
      expect(err()).toContain('relavium --help');
      expect(err()).not.toContain(value);
      expect(out()).toBe('');
    },
  );
  it('teaches the chat subtree before the flat compatibility names', async () => {
    const { io, out } = captureIo();
    expect(await run(argv('--help'), io)).toBe(0);
    const text = out().replace(/\s+/gu, ' ');
    for (const name of ['resume', 'list', 'export']) {
      expect(text).toContain('Compatibility alias for chat ' + name);
      expect(text.indexOf('chat ' + name)).toBeLessThan(text.indexOf('chat-' + name));
    }
  });

  it('exits 2 for an unknown command', async () => {
    const { io, err } = captureIo();
    expect(await run(argv('bogus'), io)).toBe(2);
    expect(err().toLowerCase()).toContain('unknown command');
  });

  it.each(['pipe', 'CI', 'JSON'])(
    'keeps rejected parser tokens and suggestions out of %s',
    async (mode) => {
      for (const [token, kind] of [
        ['provieder', 'command'],
        ['--verssion', 'option'],
      ] as const) {
        const { io, err, out } = captureIo(mode === 'CI' ? { CI: 'true' } : {});
        const flags = mode === 'JSON' ? ['--json'] : [];
        expect(await run(argv(...flags, token), io)).toBe(2);
        expect(out()).toBe('');
        expect(err()).toContain('Unknown ' + kind);
        expect(err()).toContain('relavium --help');
        expect(err()).not.toContain(token);
        expect(err()).not.toContain('Did you mean');
        if (mode === 'JSON')
          expect(JSON.parse(err())).toMatchObject({ code: 'invalid_invocation' });
      }
    },
  );

  it('exits 2 when a required argument is missing', async () => {
    const { io } = captureIo();
    expect(await run(argv('run'), io)).toBe(2);
  });

  it('exits 2 for a bare `gate` (no runId, no subcommand) — the guard, not a stack', async () => {
    // 2.G regression guard: restructuring `gate <runId>` → `gate [runId]` (so `gate list` can be a
    // subcommand) must keep a bare `gate` an exit-2 invocation fault. The runId guard throws before any
    // db/keychain access, so this exercises only the routing + guard.
    const { io, err } = captureIo();
    expect(await run(argv('gate'), io)).toBe(2);
    expect(err()).toContain('requires a <runId>');
  });

  it('exits 2 with a clean init refusal for an invalid marker (no stack leak)', async () => {
    const { io, out, err } = captureIo();
    expect(await run(argv('--cwd', initRefusalCwd(), 'init'), io)).toBe(2);
    expect(err()).toContain('not a directory');
    // No stack frame as primary output — a Node frame line is `    at …` (string check, no regex).
    const hasStackFrame = err()
      .split('\n')
      .some((line) => line.trimStart().startsWith('at '));
    expect(hasStackFrame).toBe(false);
    expect(out()).toBe(''); // human errors go to stderr, stdout stays clean
  });

  it('emits the structured JSON error envelope on stderr under --json, stdout empty (ADR-0049)', async () => {
    const { io, out, err } = captureIo();
    const code = await run(argv('--cwd', initRefusalCwd(), 'init', '--json'), io);
    expect(code).toBe(2);
    expect(out()).toBe(''); // stdout stays pure: a CLI fault is a stderr diagnostic
    const parsed: unknown = JSON.parse(err().trim());
    expect(isErrorEnvelope(parsed)).toBe(true);
    if (isErrorEnvelope(parsed)) {
      expect(parsed.type).toBe('error');
      expect(parsed.code).toBe('invalid_invocation');
    }
  });

  it('exits 2 when --verbose and --quiet are combined', async () => {
    const { io, err } = captureIo();
    expect(await run(argv('--verbose', '--quiet', 'list'), io)).toBe(2);
    expect(err()).toContain('cannot be combined');
  });

  it('renders the JSON error envelope on stderr when --json precedes a failing global flag', async () => {
    const { io, out, err } = captureIo();
    expect(await run(argv('--json', '--cwd'), io)).toBe(2);
    expect(out()).toBe('');
    const parsed: unknown = JSON.parse(err().trim());
    expect(isErrorEnvelope(parsed)).toBe(true);
    if (isErrorEnvelope(parsed)) {
      expect(parsed.type).toBe('error');
      expect(parsed.code).toBe('invalid_invocation');
    }
  });

  it('renders a commander parse error as a JSON envelope on stderr under --json, stdout empty', async () => {
    const { io, out, err } = captureIo();
    expect(await run(argv('--json', 'bogus'), io)).toBe(2);
    expect(out()).toBe(''); // stdout stays pure NDJSON territory — never a fault envelope
    const parsed: unknown = JSON.parse(err().trim()); // commander's own human message is suppressed
    expect(isErrorEnvelope(parsed)).toBe(true);
    if (isErrorEnvelope(parsed)) {
      expect(parsed.type).toBe('error');
      expect(parsed.code).toBe('invalid_invocation');
      expect(parsed.message.startsWith('error:')).toBe(false); // commander's prefix stripped
    }
  });

  it('treats a lone -- as a bare invocation (prints help, exits 0)', async () => {
    const { io, out } = captureIo();
    expect(await run(argv('--'), io)).toBe(0);
    expect(out()).toContain('Usage: relavium');
  });
});

describe('run parser diagnostics (ADR-0107)', () => {
  const opaque = 'opaque-run-argument-Q7v4';
  const invalidRunArguments: readonly (readonly string[])[] = [
    ['run', 'wf.relavium.yaml', `--secret-inputs-stdin=${opaque}`],
    ['run', 'wf.relavium.yaml', '--secret-inputs-stdin=false'],
    ['run', 'wf.relavium.yaml', `--${opaque}`],
    ['run', 'wf.relavium.yaml', '--secret-inputs-stdin', opaque],
    ['run', 'wf.relavium.yaml', '--', opaque],
    ['run', 'wf.relavium.yaml', '--input'],
  ];

  const modes: readonly (readonly [string, readonly string[]])[] = [
    ['human', []],
    ['human verbose', ['--verbose']],
    ['JSON', ['--json']],
    ['JSON verbose', ['--json', '--verbose']],
  ];
  for (const [label, flags] of modes) {
    it(`SECRETS_CAUSAL_RUN_COMMANDER_OPACITY: ${label} keeps parser values opaque`, async () => {
      for (const tokens of invalidRunArguments) {
        const { io, out, err } = captureIo();
        expect(await run(argv(...flags, ...tokens), io)).toBe(EXIT_CODES.invalidInvocation);
        expect(out()).toBe('');
        expect(err(), 'SECRETS_CAUSAL_RUN_COMMANDER_OPACITY').not.toContain(opaque);
        expect(err(), 'SECRETS_CAUSAL_RUN_COMMANDER_OPACITY').not.toContain(
          'secret-inputs-stdin=false',
        );
        if (flags.includes('--json')) {
          const lines = err().trimEnd().split('\n');
          expect(lines).toHaveLength(1);
          const parsed: unknown = JSON.parse(lines[0] ?? '');
          expect(isErrorEnvelope(parsed)).toBe(true);
          if (isErrorEnvelope(parsed)) {
            expect(parsed.code).toBe('invalid_invocation');
            expect(parsed.message, 'SECRETS_CAUSAL_RUN_COMMANDER_OPACITY').toBe(
              'invalid run arguments; use relavium run --help.',
            );
          }
        } else {
          expect(err(), 'SECRETS_CAUSAL_RUN_COMMANDER_OPACITY').toBe(
            'error: invalid run arguments; use relavium run --help.\n',
          );
        }
      }
    });
  }

  it('preserves root/run help, root version, and unrelated parser diagnostics', async () => {
    for (const tokens of [['--help'], ['run', '--help'], ['--version']]) {
      const { io, out, err } = captureIo();
      expect(await run(argv('--json', ...tokens), io)).toBe(EXIT_CODES.success);
      expect(out()).not.toBe('');
      expect(err()).toBe('');
    }
    const unrelated = captureIo();
    expect(await run(argv('provider', 'list', '--opaque-provider-option'), unrelated.io)).toBe(
      EXIT_CODES.invalidInvocation,
    );
    expect(unrelated.err()).toContain('Unknown option');
    expect(unrelated.err()).not.toContain('--opaque-provider-option');
  });

  it('retains Commander code/status while replacing the thrown parser message', async () => {
    for (const [tokens, code] of [
      [['run', 'wf.relavium.yaml', '--secret-inputs-stdin=false'], 'commander.unknownOption'],
      [['run', 'wf.relavium.yaml', '--', opaque], 'commander.excessArguments'],
      [['run', 'wf.relavium.yaml', '--input'], 'commander.optionMissingArgument'],
    ] as const) {
      const { io, err } = captureIo();
      const program = buildProgram(io);
      try {
        await program.parseAsync(argv(...tokens));
        throw new Error('expected a Commander parse refusal');
      } catch (error) {
        expect(error).toBeInstanceOf(CommanderError);
        if (error instanceof CommanderError) {
          expect(error.exitCode).toBe(1);
          expect(error.code).toBe(code);
          expect(error.message).toBe('error: invalid run arguments; use relavium run --help.');
          expect(error.message).not.toContain(opaque);
        }
      }
      expect(err()).toBe('error: invalid run arguments; use relavium run --help.\n');
    }
  });
});

// 2.5.B / ADR-0054 — a bare `relavium` opens the interactive Home in a genuine TTY, but EVERY non-interactive
// path (piped, --json, CI) keeps the byte-for-byte help + exit-0 meta-op. The gate predicate `shouldOpenHome`
// is unit-tested on its own; these assert run() ROUTES on it (Home vs help) and never opens the Home otherwise.
describe('run — bare-invocation Home gate', () => {
  it('opens the Home in a genuine TTY and returns its exit code (no help printed)', async () => {
    const { io, out } = interactiveIo();
    const { openHome, calls } = fakeOpenHome(EXIT_CODES.chatEnded); // a sentinel the help path could never return
    expect(await run(argv(), io, openHome)).toBe(EXIT_CODES.chatEnded);
    expect(calls()).toHaveLength(1);
    expect(out()).toBe(''); // the Home renders via ink, not the help meta-op
  });

  it('hands the Home its io + resolved globals (a lone -- still counts as bare)', async () => {
    const { io } = interactiveIo();
    const { openHome, calls } = fakeOpenHome(EXIT_CODES.success);
    await run(argv('--'), io, openHome);
    expect(calls()).toHaveLength(1);
    expect(calls()[0]?.io).toBe(io);
    expect(calls()[0]?.global.cwd).toBe(process.cwd());
  });

  it('keeps help + exit 0 (never opens the Home) when stdout is not a TTY', async () => {
    const { io, out } = captureIo(); // captureIo is non-TTY (a pipe / redirect)
    const { openHome, calls } = fakeOpenHome(EXIT_CODES.chatEnded);
    expect(await run(argv(), io, openHome)).toBe(0);
    expect(calls()).toHaveLength(0);
    expect(out()).toContain('Usage: relavium');
  });

  it('keeps help + exit 0 (never opens the Home) when stdin is not a TTY', async () => {
    const { io, out } = interactiveIo();
    const nonTtyStdin: CliIo = { ...io, stdinIsTty: false };
    const { openHome, calls } = fakeOpenHome(EXIT_CODES.chatEnded);
    expect(await run(argv(), nonTtyStdin, openHome)).toBe(0);
    expect(calls()).toHaveLength(0);
    expect(out()).toContain('Usage: relavium');
  });

  it('keeps help + exit 0 (never opens the Home) under --json even in a TTY', async () => {
    const { io, out, err } = interactiveIo();
    const { openHome, calls } = fakeOpenHome(EXIT_CODES.chatEnded);
    expect(await run(argv('--json'), io, openHome)).toBe(0);
    expect(calls()).toHaveLength(0);
    expect(out()).toContain('Usage: relavium'); // the --json bare meta-op is human-on-stdout (ADR-0049)
    expect(err()).toBe('');
  });

  it('keeps help + exit 0 (never opens the Home) under CI even in a TTY', async () => {
    const { io, out } = interactiveIo({ CI: 'true' });
    const { openHome, calls } = fakeOpenHome(EXIT_CODES.chatEnded);
    expect(await run(argv(), io, openHome)).toBe(0);
    expect(calls()).toHaveLength(0);
    expect(out()).toContain('Usage: relavium');
  });

  // ADR-0137 §3, ADR-0148 §10 — a bare `relavium permissions` opens the `/permissions` popup over the Home in a genuine terminal, as `relavium chat resume` opens the
  // session picker; anywhere else the group keeps its help and its two subcommands.
  describe('a bare `relavium permissions`', () => {
    it('opens the Home with the `/permissions` popup as its whole job in a genuine TTY (no help printed), and a lone -- still counts as bare', async () => {
      for (const args of [['permissions'], ['permissions', '--']]) {
        const { io, out } = interactiveIo();
        const { openHome, calls } = fakeOpenHome(EXIT_CODES.success);
        expect(await run(argv(...args), io, openHome)).toBe(EXIT_CODES.success);
        expect(calls(), args.join(' ')).toHaveLength(1);
        expect(calls()[0]?.openPermissions).toBe(true);
        expect(out()).toBe('');
      }
    });

    it('hands the Home the same wiring the bare route does: the io, the admitted globals and the invocation (so it runs under the product’s signal lifecycle)', async () => {
      const { io } = interactiveIo();
      const { openHome, calls } = fakeOpenHome(EXIT_CODES.success);
      await run(argv('permissions'), io, openHome);
      const deps = calls()[0];
      expect(deps?.io).toBe(io);
      expect(deps?.global.cwd).toBe(process.cwd());
      expect(deps?.invocation, 'without it the Home runs ownerless').toBeDefined();
    });

    it('a pipe on stdout alone is enough to keep the group: `relavium permissions | less` and `> file` never open the Home', async () => {
      const { io } = interactiveIo();
      const stdoutPiped: CliIo = { ...io, stdoutIsTty: false };
      const { openHome, calls } = fakeOpenHome(EXIT_CODES.chatEnded);
      await run(argv('permissions'), stdoutPiped, openHome);
      expect(calls()).toHaveLength(0);
    });

    it('never opens the Home anywhere else: a pipe, --json and CI keep the group’s help, exactly as before', async () => {
      const piped = captureIo();
      const interactive = interactiveIo();
      const ci = interactiveIo({ CI: 'true' });
      const cases: readonly [string, CliIo, readonly string[]][] = [
        ['a pipe', piped.io, ['permissions']],
        ['stdin not a TTY', { ...interactive.io, stdinIsTty: false }, ['permissions']],
        ['--json', interactive.io, ['--json', 'permissions']],
        ['CI', ci.io, ['permissions']],
      ];
      for (const [name, io, args] of cases) {
        const { openHome, calls } = fakeOpenHome(EXIT_CODES.chatEnded);
        await run(argv(...args), io, openHome);
        expect(calls(), name).toHaveLength(0);
      }
      // the help itself is the commander group's, unchanged
      const { io, err, out } = captureIo();
      await run(argv('permissions'), io, fakeOpenHome(EXIT_CODES.chatEnded).openHome);
      expect(out() + err()).toContain('Usage: relavium permissions');
    });

    it('accepts at most one `--` after the word, and none before it: more of them were an error before and stay one', async () => {
      for (const args of [
        ['--', 'permissions'],
        ['permissions', '--', '--'],
        ['--', '--', 'permissions'],
        ['permissions', '--', 'x'],
      ]) {
        const { io } = interactiveIo();
        const { openHome, calls } = fakeOpenHome(EXIT_CODES.chatEnded);
        await run(argv(...args), io, openHome);
        expect(calls(), args.join(' ')).toHaveLength(0);
      }
    });

    it('is only the bare group: `permissions --help` and an unknown subcommand never open the Home', async () => {
      // (`permissions list` and `revoke` are not run here: they read the real OS keychain; the routing is the same one-token test.)
      for (const args of [
        ['permissions', '--help'],
        ['permissions', 'bogus'],
        ['permissions', 'list', 'extra'],
      ]) {
        const { io } = interactiveIo();
        const { openHome, calls } = fakeOpenHome(EXIT_CODES.chatEnded);
        await run(argv(...args), io, openHome);
        expect(calls(), args.join(' ')).toHaveLength(0);
      }
    });
  });

  it('renders a Home build/config fault like a command fault (exit 2, stderr, stdout clean)', async () => {
    const { io, out, err } = interactiveIo();
    const { openHome } = fakeOpenHome(() =>
      Promise.reject(new CliError('invalid_invocation', 'home config is broken')),
    );
    expect(await run(argv(), io, openHome)).toBe(2);
    expect(out()).toBe('');
    expect(err()).toContain('home config is broken');
  });

  it('reports an unexpected Home throw as infrastructure (exit 9, no raw message/stack leak)', async () => {
    const { io, out, err } = interactiveIo();
    const { openHome } = fakeOpenHome(() => Promise.reject(new Error('internal boom')));
    expect(await run(argv(), io, openHome)).toBe(EXIT_CODES.infrastructureFailed);
    expect(out()).toBe('');
    expect(err()).not.toContain('internal boom'); // the raw message is never surfaced
    expect(err()).toContain('unexpected');
  });
});
