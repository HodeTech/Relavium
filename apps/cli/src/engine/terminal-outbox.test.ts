import { execFileSync } from 'node:child_process';
import {
  chmodSync,
  closeSync,
  constants,
  linkSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  truncateSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  createInMemoryHost,
  InMemoryRunStore,
  WorkflowEngine,
  type NodeOutcome,
} from '@relavium/core';
import type { RunEvent } from '@relavium/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  MAX_OUTBOX_BYTES,
  createFileTerminalOutbox,
  terminalOutboxStamp,
} from './terminal-outbox.js';

/**
 * The file-backed outbox had NO test when it landed, and it is the half the maintainer specifically chose
 * over an in-database row — so it is the half whose failure modes matter most (ADR-0078 §4).
 */
const TS = '2026-01-01T00:00:00.000Z';

const terminal = (runId: string, seq = 9, outputs: Record<string, unknown> = {}): RunEvent => ({
  type: 'run:completed',
  runId,
  sequenceNumber: seq,
  timestamp: TS,
  outputs,
  totalTokensUsed: { input: 1, output: 1 },
  totalCostMicrocents: 5,
  durationMs: 10,
});

describe('createFileTerminalOutbox', () => {
  const removalFailure = /^the terminal outbox removal could not be recorded$/u;
  let dir: string;
  let path: string;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'relavium-outbox-'));
    path = join(dir, 'terminal-outbox.ndjson');
  });
  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it('round-trips a terminal through the file', async () => {
    const outbox = createFileTerminalOutbox(path);
    await outbox.put(terminal('r1', 9, { answer: 42 }));

    const held = await outbox.list();
    expect(held).toHaveLength(1);
    expect(held[0]?.runId).toBe('r1');
    expect(held[0]?.type === 'run:completed' ? held[0].outputs : undefined).toEqual({ answer: 42 });
  });

  it('ignores an inherited tombstone without reading it', async () => {
    const outbox = createFileTerminalOutbox(path);
    const event = terminal('r1');
    await outbox.put(event);
    const read = vi.fn(() => 'r1');
    const marker = Object.defineProperty({}, '__relaviumOutboxRemoved', { get: read });
    const parse = vi.spyOn(JSON, 'parse').mockReturnValueOnce(Object.setPrototypeOf(event, marker));
    try {
      const held = await outbox.list();
      expect(held).toHaveLength(1);
      expect(held[0]?.runId).toBe('r1');
      expect(parse).toHaveBeenCalled();
      expect(read).not.toHaveBeenCalled();
    } finally {
      parse.mockRestore();
    }
  });

  it('is EMPTY-safe — listing a file that does not exist yields nothing, never a throw', async () => {
    const outbox = createFileTerminalOutbox(join(dir, 'never-written.ndjson'));
    await expect(outbox.list()).resolves.toEqual([]);
  });

  it('keeps the NEWEST entry per run — the file is append-only, the read is last-wins', async () => {
    // Appending rather than rewriting is deliberate: the process writing here has already demonstrated a
    // write can fail, and a rewrite that dies mid-truncate would lose every OTHER run's entry too.
    const outbox = createFileTerminalOutbox(path);
    await outbox.put(terminal('r1', 5, { v: 'first' }));
    await outbox.put(terminal('r1', 9, { v: 'second' }));

    const held = await outbox.list();
    expect(held).toHaveLength(1);
    expect(held[0]?.sequenceNumber).toBe(9);
    // …and both lines really are on disk, so this is last-wins on READ, not overwrite on write. Counting
    // NON-BLANK lines: each entry is written with a leading newline as well as a trailing one, so a partial
    // line left by a killed process cannot swallow the next entry.
    const lines = readFileSync(path, 'utf8')
      .split('\n')
      .filter((l) => l.trim() !== '');
    expect(lines).toHaveLength(2);
  });

  it('SKIPS a corrupt or truncated line instead of failing the whole read', async () => {
    // A process killed mid-append leaves a partial last line. That must cost one entry, never the file.
    const outbox = createFileTerminalOutbox(path);
    await outbox.put(terminal('r1'));
    writeFileSync(path, `${readFileSync(path, 'utf8')}{"type":"run:completed","runId":"trunc`, {
      mode: 0o600,
    });
    await outbox.put(terminal('r2'));

    const held = await outbox.list();
    expect(held.map((e) => e.runId).sort()).toEqual(['r1', 'r2']);
  });

  it('REJECTS a line that is valid JSON but not a valid RunEvent', async () => {
    // This file is read on a LATER start, possibly by a different binary. A malformed line must not become
    // a fabricated terminal — it is parsed through the canonical schema, not trusted.
    writeFileSync(path, `${JSON.stringify({ type: 'run:completed', runId: 'evil' })}\n`, {
      mode: 0o600,
    });
    const outbox = createFileTerminalOutbox(path);
    await expect(outbox.list()).resolves.toEqual([]);
  });

  it('remove TOMBSTONES rather than rewriting — only that run disappears from the read', async () => {
    const outbox = createFileTerminalOutbox(path);
    await outbox.put(terminal('r1'));
    await outbox.put(terminal('r2'));
    await outbox.remove('r1');

    expect((await outbox.list()).map((e) => e.runId)).toEqual(['r2']);
    // The file was APPENDED to, never truncated — r1's original line is still there, retired by a marker.
    // Rewriting is what raced a concurrent process's `put` and destroyed it.
    expect(readFileSync(path, 'utf8')).toContain('"r1"');
  });

  it('never TRUNCATES — a concurrent append cannot be destroyed by a removal', async () => {
    // The race this replaced, reproduced in the shape that matters: an append that lands "during" a removal
    // must survive. With the old truncate-then-write compaction the interleaved entry vanished silently.
    const outbox = createFileTerminalOutbox(path);
    await outbox.put(terminal('r1'));
    const removal = outbox.remove('r1');
    await outbox.put(terminal('r2')); // a second process, mid-removal
    await removal;

    expect((await outbox.list()).map((e) => e.runId)).toEqual(['r2']);
  });

  it('a run put AGAIN after its tombstone is held again — a second failed retry must re-enter', async () => {
    // Order-sensitivity, stated as a property: the reader replays the file, so a later `put` outranks an
    // earlier tombstone. Without this a run whose retry also failed would be forgotten forever.
    const outbox = createFileTerminalOutbox(path);
    await outbox.put(terminal('r1', 5));
    await outbox.remove('r1');
    await outbox.put(terminal('r1', 9));

    const held = await outbox.list();
    expect(held.map((e) => e.runId)).toEqual(['r1']);
    expect(held[0]?.sequenceNumber).toBe(9);
  });

  it('removing an ABSENT run is harmless', async () => {
    const outbox = createFileTerminalOutbox(path);
    await outbox.put(terminal('r1'));
    await outbox.remove('nobody');
    expect((await outbox.list()).map((e) => e.runId)).toEqual(['r1']);
  });

  it('creates the file 0600, like history.db (ADR-0050)', async () => {
    // A terminal payload carries `run:completed.outputs` — model output, not secrets, but run data all the
    // same, so it inherits the at-rest posture rather than whatever the umask says.
    const outbox = createFileTerminalOutbox(path);
    await outbox.put(terminal('r1'));
    expect(statSync(path).mode & 0o777).toBe(0o600);
  });

  it('NEVER throws when the directory is gone — the caller is already handling a failed write', async () => {
    // `put` is called from inside the engine's terminal path, having just failed one write. A throw here
    // would break exactly-one-terminal on the way out of the code that exists to protect it.
    const missing = join(dir, 'no-such-dir', 'outbox.ndjson');
    const outbox = createFileTerminalOutbox(missing);
    await expect(outbox.put(terminal('r1'))).resolves.toBeUndefined();
    await expect(outbox.list()).resolves.toEqual([]);
    await expect(outbox.remove('r1')).resolves.toBeUndefined();
  });

  it('reports failed reads and removals while keeping the terminal write nonthrowing', async () => {
    const outbox = createFileTerminalOutbox(path);
    await outbox.put(terminal('r1'));
    // A directory where a file is expected is the portable way to make a read fail (chmod 000 is a no-op
    // for root and on Windows).
    rmSync(path);
    mkdirSync(path);
    // "Nothing held" and "could not look" differ: a reconcile that read the second as the first would repair a
    // run whose held terminal it could not see. The rejection is fixed text — the path stays out of it.
    await expect(outbox.list()).rejects.toThrow(/^the terminal outbox could not be read$/u);
    await expect(outbox.put(terminal('r2'))).resolves.toBeUndefined();
    await expect(outbox.remove('r1')).rejects.toThrow(removalFailure);
  });

  it('refuses to write THROUGH a symlink — the guard added with the consent store (ADR-0084 §5)', async () => {
    // `appendFileSync` and `chmodSync` both follow links, so a planted symlink turns this outbox into a
    // write primitive against any file the CLI can write. The guard landed with the identical one on the
    // consent store, and only that one had a test; this is the copy that could have rotted unnoticed.
    const target = join(dir, 'victim.txt');
    writeFileSync(target, 'untouched');
    rmSync(path, { force: true });
    symlinkSync(target, path);
    const outbox = createFileTerminalOutbox(path);

    // A refusal, not a crash: `put` runs on a path where I/O has ALREADY failed once, so throwing here
    // would replace a delivered terminal event with an unhandled rejection.
    await expect(outbox.put(terminal('r1'))).resolves.toBeUndefined();
    await expect(outbox.remove('r1')).rejects.toThrow(removalFailure);
    expect(readFileSync(target, 'utf8')).toBe('untouched');
    rmSync(target);
    await expect(outbox.remove('r1')).rejects.toThrow(removalFailure);
    // The read refuses the link too (it used to follow it): "could not look", never an empty answer and never the target's text.
    await expect(outbox.list()).rejects.toThrow(/^the terminal outbox could not be read$/u);
  });

  it('signals an incomplete outbox removal once, then retries without duplicating the durable terminal', async () => {
    const outbox = createFileTerminalOutbox(path);
    const event = terminal('r1', 1);
    await outbox.put(event);
    // The descriptor permits a read through a regular hard link but refuses any append.
    const alias = join(dir, 'alias.ndjson');
    linkSync(path, alias);
    expect(await outbox.list()).toEqual([event]);
    const store = new InMemoryRunStore();
    await store.persistEvent({
      type: 'run:started',
      runId: 'r1',
      timestamp: TS,
      sequenceNumber: 0,
      workflowId: await store.resolveWorkflowId('outbox-test'),
      inputs: {},
      executionMode: 'local',
    });
    const host = createInMemoryHost({ store, terminalOutbox: outbox });
    const execute = vi.fn(
      (): Promise<NodeOutcome> => Promise.resolve({ kind: 'completed', output: '' }),
    );
    const engine = new WorkflowEngine({ host, executor: { execute } });
    const incomplete = vi.fn();
    expect(await engine.reconcile(incomplete)).toEqual([event]);
    expect(incomplete).toHaveBeenCalledExactlyOnceWith();
    expect(await outbox.list()).toEqual([event]);
    expect(await host.runLeases.read('r1')).toBeUndefined();
    rmSync(alias);
    expect(await engine.reconcile(incomplete)).toEqual([]);
    expect(incomplete).toHaveBeenCalledOnce();
    expect(await outbox.list()).toEqual([]);
    expect(store.eventsFor('r1').map((entry) => entry.type)).toEqual([
      'run:started',
      'run:completed',
    ]);
    expect(execute).not.toHaveBeenCalled();
  });

  describe('the read refuses what the write refuses (review M-E2)', () => {
    const posix = process.platform !== 'win32';
    const unreadable = /^the terminal outbox could not be read$/u;

    it.skipIf(!posix)(
      'does not read terminals through a link: a planted target is never listed',
      async () => {
        // The target is a WHOLE, valid outbox (so the old read, which followed the link, listed `r1` from it).
        const planted = join(dir, 'planted.ndjson');
        await createFileTerminalOutbox(planted).put(terminal('r1'));
        symlinkSync(planted, path);
        await expect(createFileTerminalOutbox(planted).list()).resolves.toHaveLength(1);
        await expect(createFileTerminalOutbox(path).list()).rejects.toThrow(unreadable);
        expect(terminalOutboxStamp(path)).toMatch(/^\d+:/); // the stamp only stats: a poll still tells the file changed
      },
    );

    it.skipIf(!posix)(
      'does not write through a hard link: the other name keeps its content and mode',
      async () => {
        const victim = join(dir, 'victim.txt');
        writeFileSync(victim, 'untouched');
        chmodSync(victim, 0o644);
        linkSync(victim, path);
        const outbox = createFileTerminalOutbox(path);
        await expect(outbox.put(terminal('r1'))).resolves.toBeUndefined();
        await expect(outbox.remove('r1')).rejects.toThrow(removalFailure);
        expect(readFileSync(victim, 'utf8')).toBe('untouched');
        expect(statSync(victim).mode & 0o777).toBe(0o644);
      },
    );

    it.skipIf(!posix)('does not wait on a FIFO, and neither lists nor writes it', async () => {
      execFileSync('mkfifo', [path]);
      // A reader and a writer are held so that a read that forgot O_NONBLOCK could not hang the test worker on the open.
      const reader = openSync(path, constants.O_RDONLY | constants.O_NONBLOCK);
      const writer = openSync(path, constants.O_WRONLY);
      try {
        const outbox = createFileTerminalOutbox(path);
        await expect(outbox.list()).rejects.toThrow(unreadable);
        await expect(outbox.put(terminal('r1'))).resolves.toBeUndefined();
        await expect(outbox.remove('r1')).rejects.toThrow(removalFailure);
        expect(statSync(path).isFIFO()).toBe(true); // still a FIFO, and nothing was written into it
      } finally {
        closeSync(writer);
        closeSync(reader);
      }
    });

    it('refuses a file over the size bound before reading it, and reads one of exactly the bound', async () => {
      writeFileSync(path, '');
      truncateSync(path, MAX_OUTBOX_BYTES);
      await expect(createFileTerminalOutbox(path).list()).resolves.toEqual([]); // NULs only: no line is a terminal
      truncateSync(path, MAX_OUTBOX_BYTES + 1);
      await expect(createFileTerminalOutbox(path).list()).rejects.toThrow(unreadable);
    });
  });

  it('survives an event carrying a C1 / bidi payload — the line is re-read, so it must round-trip', async () => {
    // The entry is written with `stringifyJsonLine` and parsed back on a later start. A bare
    // `JSON.stringify` leaves `U+009B` and the Trojan-Source family raw, and this file is read by a process
    // that then persists what it finds (`CR-03`).
    const hostile = { text: `ok${String.fromCharCode(0x9b)}2J${String.fromCharCode(0x202e)}evil` };
    const outbox = createFileTerminalOutbox(path);
    await outbox.put(terminal('r1', 9, hostile));

    expect(readFileSync(path, 'utf8')).not.toContain(String.fromCharCode(0x9b));
    const held = await outbox.list();
    expect(held[0]?.type === 'run:completed' ? held[0].outputs : undefined).toEqual(hostile);
  });

  it('stamps the file by its size, so a poll can tell an unchanged outbox from one that was appended to', async () => {
    expect(terminalOutboxStamp(path), 'an absent file has a stamp of its own').toBe('absent');
    const outbox = createFileTerminalOutbox(path);
    await outbox.put(terminal('r1'));
    const first = terminalOutboxStamp(path);
    expect(first).toMatch(/^\d+:/);
    expect(terminalOutboxStamp(path), 'the same file is the same stamp').toBe(first);
    await outbox.remove('r1');
    expect(terminalOutboxStamp(path), 'a tombstone appends, so the size moves').not.toBe(first);
  });

  it('has no stamp for a file it cannot look at, which is a reason to read it whole', () => {
    // A path whose parent is a regular file: POSIX stat fails with ENOTDIR, which is not ENOENT, so there is no stamp and the file is read
    // whole. Windows reports ENOENT for the same path, which stamps as an absent file (`absent`), so only there is that answer accepted: on
    // POSIX an `absent` would be a stamp for an error that is not "the file is not there", and the poll would never read the file.
    const file = join(dir, 'plain');
    writeFileSync(file, 'x');
    const stamp = terminalOutboxStamp(join(file, 'inside'));
    if (process.platform === 'win32') expect([undefined, 'absent']).toContain(stamp);
    else expect(stamp).toBeUndefined();
  });
});
