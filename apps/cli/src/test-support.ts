import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { Socket } from 'node:net';
import { Readable } from 'node:stream';
import { fileURLToPath } from 'node:url';

import { createRunHistoryStore, type Db, type DbClient } from '@relavium/db';
import { CapabilityFlagsSchema, type CapabilityFlags } from '@relavium/llm';
import { RunEventSchema, type NodeSkippedReason, type RunEvent } from '@relavium/shared';

import type { CliIo } from './process/io.js';

/**
 * A well-formed chat-surface {@link CapabilityFlags} (text-only output) — the `model_catalog.capabilities` blob
 * the D15 load-check projects and re-validates. Built THROUGH `CapabilityFlagsSchema` so the drift-refine
 * (`vision` mirrors `media.input.image`, ADR-0031) is enforced at module load: the single fixture both the
 * media-wiring and `run` command tests project, so that invariant is encoded once, not copied per file.
 */
export const CHAT_TEXT_CAPABILITY_FLAGS: CapabilityFlags = CapabilityFlagsSchema.parse({
  tools: true,
  streaming: true,
  parallelToolCalls: false,
  vision: false,
  promptCache: false,
  reasoning: false,
  media: {
    input: { image: false, audio: false, video: false, document: false },
    outputCombinations: [['text']],
    surface: 'chat',
  },
});

/**
 * A well-formed generative-surface {@link CapabilityFlags} — routes to `generateMedia` (ADR-0045 §1), so its
 * inline `outputCombinations` is empty and the load-check's generative branch keys on `media.surface`. The
 * matching catalog row drives the projection's generative path (distinct from the chat inline-membership path).
 */
export const GENERATIVE_IMAGE_CAPABILITY_FLAGS: CapabilityFlags = CapabilityFlagsSchema.parse({
  tools: false,
  streaming: false,
  parallelToolCalls: false,
  vision: false,
  promptCache: false,
  reasoning: false,
  media: {
    input: { image: false, audio: false, video: false, document: false },
    outputCombinations: [],
    surface: 'generative',
  },
});

/**
 * Test-only IO capture: a {@link CliIo} whose `writeOut`/`writeErr` accumulate into arrays, so a test
 * can assert on the exact stdout (NDJSON / human lines) and stderr (diagnostics) a command produced.
 * Shared by the command tests and the 2.K regression harness so the capture shape never diverges.
 */
export function captureIo(env: Readonly<Record<string, string | undefined>> = {}): {
  io: CliIo;
  out: () => string;
  err: () => string;
} {
  const outChunks: string[] = [];
  const errChunks: string[] = [];
  const io: CliIo = {
    verifiedConsole: true,
    writeOut: (text) => {
      outChunks.push(text);
    },
    writeErr: (text) => {
      errChunks.push(text);
    },
    writeOutAcknowledged: (text) => {
      outChunks.push(text);
      return Promise.resolve();
    },
    writeErrAcknowledged: (text) => {
      errChunks.push(text);
      return Promise.resolve();
    },
    env,
    stdoutIsTty: false,
    stdinIsTty: false,
    // An empty, already-ended stub: a chat test that exercises the plain loop overrides it with its own stream;
    // a test that forgets reads an immediate EOF here rather than silently draining the real process.stdin.
    stdin: Readable.from([]),
  };
  return { io, out: () => outChunks.join(''), err: () => errChunks.join('') };
}

/**
 * Parse an NDJSON stdout capture into typed records for assertions: split on newlines, `JSON.parse` each
 * non-empty line to `unknown`, and REJECT a line that is not a JSON object — so a malformed or non-object
 * fixture fails loudly here rather than being silently accepted by an inline cast. The element type `T` is the
 * caller's asserted contract (the runtime guard catches structural garbage; the per-test assertions verify the
 * fields), centralizing the one narrowing the read-command tests share.
 */
export function parseNdjson<T = Record<string, unknown>>(text: string): T[] {
  return text
    .trimEnd()
    .split('\n')
    .filter((line) => line.length > 0)
    .map((line): T => {
      const parsed: unknown = JSON.parse(line);
      if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
        throw new Error(`expected one JSON object per NDJSON line, got: ${line}`);
      }
      // The guard narrows to a non-null, non-array object; `T` is the caller's asserted record shape (a
      // test-only convenience). The structural garbage a real bug would emit is already rejected above.
      return parsed as T;
    });
}

/** The variant body of a RunEvent (envelope stripped) — so {@link seedRun}'s emits are type-checked per variant. */
type EventBody<T extends RunEvent['type']> = Omit<
  Extract<RunEvent, { type: T }>,
  'type' | 'runId' | 'timestamp' | 'sequenceNumber'
>;

/** The schema-validated event emitter `seedRun` threads through its state helpers. */
type EmitFn = <T extends RunEvent['type']>(type: T, rest: EventBody<T>) => Promise<void>;

/** One pending human gate to seed on a `paused` run (each gets a `human_gate:paused` event, at node `g` by default). */
export interface SeedGate {
  readonly gateId: string;
  readonly gateType: 'approval' | 'input' | 'review';
  readonly message?: string;
  /** The node the gate event names — only the event's; the seeded step rows stay at `g`. */
  readonly nodeId?: string;
}

/**
 * For a `paused` run, the human gate(s) to leave pending — `gate` (one) XOR `gates` (several distinct
 * `gateId`s, the fan-out case). The `never` arms make supplying both a COMPILE error rather than a silent drop.
 */
type SeedGateFields =
  | { readonly gate?: SeedGate; readonly gates?: never }
  | { readonly gate?: never; readonly gates?: readonly SeedGate[] };

export type SeedRunOptions = {
  readonly slug: string;
  readonly runId: string;
  readonly state: 'running' | 'paused' | 'completed' | 'failed';
  /** Drives `createdAt`/`updatedAt` (and the event timestamps) so a test can order runs deterministically. */
  readonly atMs?: number;
  /** For a `paused` run: also leave a BUDGET gate pending (excluded from the human-gate listings). */
  readonly budgetGateId?: string;
  /** A media park with a recorded billing basis. Legacy histories omit both fields. */
  readonly mediaCost?: {
    readonly units: number;
    readonly acceptedCostMicrocents: number;
  };
  /** Emit a `node:skipped` after the node lifecycle — for the surfaces that render a skip and its reason. */
  readonly skipped?: {
    readonly nodeId: string;
    readonly reason: NodeSkippedReason;
  };
  /** A `completed` run's `run:completed.outputs` — for the surfaces that print them (MVP-A1). Default `{}`. */
  readonly outputs?: Readonly<Record<string, unknown>>;
  /**
   * For a `paused` run: then end it with `run:cancelled`, as Esc at an inline gate prompt does, leaving its gate
   * unresolved and its gate node's step row open — a FINISHED run whose log still holds an open gate.
   */
  readonly cancelAfterPause?: boolean;
  /**
   * For a `paused` run: then approve each human gate and complete the run, as `relavium gate --approve` does. No
   * `node:completed` follows a decision, so the gate node's step row stays open, as the projection leaves it.
   */
  readonly decideAfterPause?: boolean;
} & SeedGateFields;

const DEFAULT_TS_MS = 1_750_000_000_000;

/**
 * Seed one run into the history db for the read-command tests (`list`/`logs`/`status`/`gate list`, 2.I):
 * `run:started` → one node lifecycle → the requested terminal/pause state. A `paused` run carries a pending
 * suspension reason: a human and/or budget gate when one is given, else an async media-job park (the only other
 * valid pause — `RunEventSchema` rejects a `run:paused` with no reason). Events go through the real `persistEvent`
 * (so `RunEventSchema` validates them and a malformed fixture fails loudly at seed time). Returns the run id.
 */
export async function seedRun(db: Db, opts: SeedRunOptions): Promise<string> {
  const tsMs = opts.atMs ?? DEFAULT_TS_MS;
  const ts = new Date(tsMs).toISOString();
  const store = createRunHistoryStore(db, {
    uuid: () => randomUUID(),
    now: () => tsMs,
    workflow: {
      slug: opts.slug,
      name: opts.slug,
      definitionJson: JSON.stringify({
        schema_version: '1.0',
        workflow: { id: opts.slug, nodes: [], edges: [] },
      }),
    },
  });
  const workflowId = await store.resolveWorkflowId(opts.slug);
  let seq = 0;
  const emit = async <T extends RunEvent['type']>(type: T, rest: EventBody<T>): Promise<void> => {
    // Build through the schema (no `as` cast): the envelope + the per-variant `rest` are validated into a
    // `RunEvent`, so a wrong/missing field fails loudly HERE at seed time. `rest: EventBody<T>` keeps the input
    // per-variant type-checked at compile time.
    const event = RunEventSchema.parse({
      type,
      runId: opts.runId,
      timestamp: ts,
      sequenceNumber: seq,
      ...rest,
    });
    seq += 1;
    await store.persistEvent(event);
  };

  await emit('run:started', { workflowId, inputs: {}, executionMode: 'local' });
  await emit('node:started', { nodeId: 'n1', nodeType: 'transform' });
  await emit('node:completed', {
    nodeId: 'n1',
    output: {},
    tokensUsed: { input: 1, output: 2 },
    durationMs: 5,
    cumulativeCostMicrocents: 100,
  });
  if (opts.skipped !== undefined) {
    await emit('node:skipped', { nodeId: opts.skipped.nodeId, reason: opts.skipped.reason });
  }
  if (opts.state === 'paused') {
    await emitPausedState(emit, opts, ts, tsMs);
    if (opts.cancelAfterPause === true)
      await emit('run:cancelled', { cumulativeCostMicrocents: 100 });
    if (opts.decideAfterPause === true) {
      await emitInOrder(opts.gates ?? (opts.gate === undefined ? [] : [opts.gate]), (gate) =>
        emit('human_gate:resumed', {
          nodeId: gate.nodeId ?? 'g',
          decision: 'approved',
          decidedBy: 'cli',
        }),
      );
      await emit('run:completed', {
        outputs: {},
        totalTokensUsed: { input: 1, output: 2 },
        totalCostMicrocents: 100,
        durationMs: 9,
      });
    }
  } else if (opts.state === 'completed') {
    await emit('run:completed', {
      outputs: opts.outputs ?? {},
      totalTokensUsed: { input: 1, output: 2 },
      totalCostMicrocents: 100,
      durationMs: 9,
    });
  } else if (opts.state === 'failed') {
    await emit('run:failed', {
      error: { code: 'internal', message: 'boom', retryable: false },
      partialOutputs: {},
    });
  }
  return opts.runId;
}

/** `T` without the envelope fields every event carries, distributed over the union so each variant keeps its own body. */
type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;

/** One event of a seeded run as a test states it: its type and its body, with no run id, timestamp or sequence number. */
export type SeedEvent = DistributiveOmit<RunEvent, 'runId' | 'timestamp' | 'sequenceNumber'>;

export interface SeedSnapshotRunOptions {
  readonly slug: string;
  readonly runId: string;
  /** The text stored as the run's frozen workflow snapshot (`runs.workflow_definition_snapshot`). */
  readonly definitionJson: string;
  /** Written after `run:started`, in order, through the real store (so the step rows are the ones the engine's own events fold into). */
  readonly events: readonly SeedEvent[];
  readonly atMs?: number;
}

/**
 * Seed one run whose frozen snapshot and node events the test states: `run:started`, then `events` as given, each validated through
 * `RunEventSchema` and persisted by the real store, so a malformed fixture fails at seed time and the `step_executions` rows are what
 * the writer folds. For the tests of the run and node pages, which read both the snapshot and the rows.
 */
export async function seedSnapshotRun(db: Db, opts: SeedSnapshotRunOptions): Promise<string> {
  const tsMs = opts.atMs ?? DEFAULT_TS_MS;
  const timestamp = new Date(tsMs).toISOString();
  const store = createRunHistoryStore(db, {
    uuid: () => randomUUID(),
    now: () => tsMs,
    workflow: { slug: opts.slug, name: opts.slug, definitionJson: opts.definitionJson },
  });
  const workflowId = await store.resolveWorkflowId(opts.slug);
  const bodies: readonly SeedEvent[] = [
    { type: 'run:started', workflowId, inputs: {}, executionMode: 'local' },
    ...opts.events,
  ];
  let sequenceNumber = 0;
  for (const body of bodies) {
    const event = RunEventSchema.parse({ ...body, runId: opts.runId, timestamp, sequenceNumber });
    sequenceNumber += 1;
    await store.persistEvent(event);
  }
  return opts.runId;
}

/** The words of the Home reference's "Words for what is absent" section: its sentence table and its tool outcome table. */
export interface AbsenceReference {
  readonly sentences: readonly string[];
  readonly toolOutcomes: readonly string[];
}

const ABSENCE_HEADING = '## Words for what is absent';
const OUTCOMES_HEADING = '### Tool outcomes';

/** The first backticked cell of each table row of `lines`. */
function firstCells(lines: readonly string[]): string[] {
  return lines.flatMap((line) => {
    const cell = /^\|\s*`([^`]+)`\s*\|/u.exec(line)?.[1];
    return cell === undefined ? [] : [cell];
  });
}

/**
 * Read the two tables of the reference's "Words for what is absent" section out of `docs/reference/cli/home.md`, by their first column. The
 * tests that compare the code's sentences with the reference read it through this one function, so the reference is what they check against.
 */
export function readAbsenceReference(): AbsenceReference {
  const path = fileURLToPath(new URL('../../../docs/reference/cli/home.md', import.meta.url));
  const lines = readFileSync(path, 'utf8').split('\n');
  const from = lines.findIndex((line) => line.trimEnd() === ABSENCE_HEADING);
  if (from < 0) throw new Error('the reference has no "Words for what is absent" section');
  const rest = lines.slice(from + 1);
  const end = rest.findIndex((line) => line.startsWith('## '));
  const section = end < 0 ? rest : rest.slice(0, end);
  const split = section.findIndex((line) => line.trimEnd() === OUTCOMES_HEADING);
  if (split < 0) throw new Error('the reference section has no "Tool outcomes" table');
  return {
    sentences: firstCells(section.slice(0, split)),
    toolOutcomes: firstCells(section.slice(split + 1)),
  };
}

/**
 * Write a run's status, and its steps', past the schema's CHECK: what a crafted or damaged `history.db` can hold,
 * for the tests that pin the one-line floor on every status a command reads back.
 */
export function forgeRunStatus(client: DbClient, runId: string, status: string): void {
  client.sqlite.pragma('ignore_check_constraints = ON');
  try {
    client.sqlite.prepare('UPDATE runs SET status = ? WHERE id = ?').run(status, runId);
    client.sqlite
      .prepare('UPDATE step_executions SET status = ? WHERE run_id = ?')
      .run(status, runId);
  } finally {
    client.sqlite.pragma('ignore_check_constraints = OFF');
  }
}

/** Emit one event per item, each after the last: an event's sequence number follows the one before it. */
async function emitInOrder<T>(
  items: readonly T[],
  emitOne: (item: T) => Promise<void>,
): Promise<void> {
  await items.reduce<Promise<void>>(
    (previous, item) => previous.then(() => emitOne(item)),
    Promise.resolve(),
  );
}

/** Emit the `paused`-state events for {@link seedRun} — a human/budget gate park, or (no gate) a media-job park. */
async function emitPausedState(
  emit: EmitFn,
  opts: SeedRunOptions,
  ts: string,
  tsMs: number,
): Promise<void> {
  // Fail fast on a malformed gate spec so a test mistake can't silently seed the WRONG scenario: an explicit
  // empty `gates: []` (use no gate for the media-job park) or a duplicate `gateId` (each gate must be distinct).
  if (opts.gates !== undefined) {
    if (opts.gates.length === 0) {
      throw new Error(
        'seedRun: `gates: []` is ambiguous — omit it for a zero-gate (media-job) pause, or pass ≥1',
      );
    }
    if (new Set(opts.gates.map((g) => g.gateId)).size !== opts.gates.length) {
      throw new Error(
        'seedRun: duplicate gateId in `gates` — each human gate needs a distinct gateId',
      );
    }
  }
  const gates: readonly SeedGate[] = opts.gates ?? (opts.gate === undefined ? [] : [opts.gate]);

  if (opts.budgetGateId === undefined && gates.length === 0) {
    // No human/budget gate — model an async MEDIA-JOB park (1.AG Section D, ADR-0045 §2): a generative node
    // parks awaiting its job, so `run:paused` carries `pendingMediaJobNodeIds` (NOT a gate). This is the only
    // valid zero-gate pause — `RunEventSchema` rejects a `run:paused` that carries no suspension reason at all,
    // so the park MUST seed the parked node + its `media_job:submitted` (an empty `run:paused` is malformed).
    await emit('node:started', { nodeId: 'g', nodeType: 'agent' });
    await emit('media_job:submitted', {
      nodeId: 'g',
      jobId: 'job-1',
      ...opts.mediaCost,
      provider: 'openai',
      model: 'gpt-image-1',
      modality: 'image',
      startedAt: ts,
      deadlineAt: new Date(tsMs + 60_000).toISOString(),
    });
    await emit('run:paused', { pendingGateCount: 0, gateIds: [], pendingMediaJobNodeIds: ['g'] });
    return;
  }

  // A real gate parks AT node `g`, so emit its start (the step row a `status` listing shows).
  await emit('node:started', { nodeId: 'g', nodeType: 'human_in_the_loop' });
  if (opts.budgetGateId !== undefined) {
    await emit('budget:paused', {
      nodeId: 'g',
      gateId: opts.budgetGateId,
      spentMicrocents: 100,
      limitMicrocents: 50,
    });
  }
  // Each human gate (distinct gateId) folds into a separate pending entry — exercises the multi-gate fan-out.
  for (const gate of gates) {
    await emit('human_gate:paused', {
      nodeId: gate.nodeId ?? 'g',
      gateId: gate.gateId,
      gateType: gate.gateType,
      message: gate.message ?? 'ok?',
    });
  }
}

/** Handle-free sockets satisfy Ink's TTY ports without opening a descriptor, network or real terminal. */
export class OwnedTtyInput extends Socket implements NodeJS.ReadStream {
  isTTY = true;
  isRaw = false;
  failRaw = false;
  setRawMode(mode: boolean): this {
    if (mode && this.failRaw) throw new Error('owned synthetic raw-mode failure');
    this.isRaw = mode;
    return this;
  }
  override _read(): void {}
}

export class OwnedTtyOutput extends Socket implements NodeJS.WriteStream {
  isTTY = true;
  columns = 100;
  rows = 24;
  readonly frames: string[] = [];
  onFrame: ((frame: string) => void) | undefined;
  override _write(
    chunk: unknown,
    _encoding: BufferEncoding,
    callback: (error?: Error | null) => void,
  ): void {
    const frame =
      typeof chunk === 'string' ? chunk : Buffer.isBuffer(chunk) ? chunk.toString('utf8') : '';
    this.frames.push(frame);
    this.onFrame?.(frame);
    callback();
  }
  clearLine(): boolean {
    return true;
  }
  clearScreenDown(): boolean {
    return true;
  }
  cursorTo(): boolean {
    return true;
  }
  moveCursor(): boolean {
    return true;
  }
  getColorDepth(): number {
    return 1;
  }
  hasColors(): boolean {
    return false;
  }
  getWindowSize(): [number, number] {
    return [this.columns, this.rows];
  }
}

/**
 * {@link OwnedTtyOutput} with the styling taken out of every chunk it receives, for a test that asks a frame for its WORDS. The host writes
 * bold and inverse into its text whatever the colour setting is (`render/tui/emphasis.ts`), a terminal draws them in no column, and a bold
 * key (`Esc`) splits a sentence (`Esc stops the turn`) in the raw bytes. A test about the styling itself reads an {@link OwnedTtyOutput}.
 */
export class PlainTtyOutput extends OwnedTtyOutput {
  override _write(
    chunk: unknown,
    encoding: BufferEncoding,
    callback: (error?: Error | null) => void,
  ): void {
    // eslint-disable-next-line no-control-regex -- the point of the pattern is the escape byte
    const plain = typeof chunk === 'string' ? chunk.replace(/\u001b\[[0-9;]*m/gu, '') : chunk;
    super._write(plain, encoding, callback);
  }
}
