import { recordingCase, verifyRecording } from '../diagnostics/recording.test-support.js';
/**
 * The read behind the History tab's run detail ([ADR-0140](../../../../docs/decisions/0140-management-browsers-the-run-drill-down-and-the-durable-run-detail.md)
 * §2, §4, MVP-8 step 4): a run's log is read page by page with the cursor on the store's `scannedThroughSeq`, so a row a newer binary wrote
 * is counted once and never read again; and a run whose terminal is held in the outbox is built as over, so nothing on its page says
 * `in progress`. Every claim runs over a real in-memory `history.db`.
 */
import {
  createClient,
  createRunHistoryReader,
  runEvents,
  runMigrations,
  type DbClient,
  type RunHistoryReader,
} from '@relavium/db';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { seedRun } from '../test-support.js';
import { FIXTURE_RUN_IDS, FIXTURE_SNAPSHOT, seedFixtureRuns } from './node-run-fixture.js';
import {
  RUN_DETAIL_EVENT_PAGE,
  RUN_DETAIL_MAX_PAGES,
  RUN_DETAIL_MAX_STEPS,
  createRunDetailLoader,
  pageRunEvents,
  readRunDetail,
  type RunDetailLoad,
  type RunDetailRead,
} from './run-detail-source.js';

const T0 = 1_750_000_000_000;
/** The directory the Home is in: required by the read, and one no run here records (these tests are not about where a run started). */
const HOME_DIRECTORY = '/work/home';

let client: DbClient;
let reader: RunHistoryReader;
let tailCalls: ReturnType<typeof vi.fn<RunHistoryReader['loadRunEventsAfter']>>;

beforeEach(() => {
  client = createClient(':memory:');
  runMigrations(client.db);
  reader = createRunHistoryReader(client.db);
  tailCalls = vi.fn(reader.loadRunEventsAfter);
});
afterEach(() => {
  client.sqlite.close();
});

/** The reads the detail makes, with the tail wrapped so a test can see where each call started. */
const counted = () => ({ ...reader, loadRunEventsAfter: tailCalls });

const highestSeq = (runId: string): number => {
  const row = client.sqlite
    .prepare('SELECT max(seq) AS seq FROM run_events WHERE run_id = ?')
    .get(runId);
  if (typeof row !== 'object' || row === null || !('seq' in row) || typeof row.seq !== 'number')
    throw new Error('the run has no events');
  return row.seq;
};

/** A row a NEWER binary wrote: an event type this binary has never heard of. */
const insertNewerRow = (runId: string, seq: number): void => {
  client.db
    .insert(runEvents)
    .values({
      id: `00000000-0000-4000-8000-${String(seq).padStart(12, '0')}`,
      runId,
      seq,
      eventType: 'future:event',
      payloadJson: JSON.stringify({ type: 'future:event', runId, sequenceNumber: seq }),
      ts: 0,
    })
    .run();
};

function ready(load: RunDetailLoad): RunDetailRead {
  if (load.kind !== 'ready') throw new Error(`the detail is ${load.kind}`);
  return load.detail;
}

describe('the log is read page by page, with the cursor on scannedThroughSeq', () => {
  recordingCase('reports one incomplete detail when more than one event is skipped', async () => {
    await seedRun(client.db, { slug: 'wf', runId: 'run-a', state: 'completed', atMs: T0 });
    const last = highestSeq('run-a');
    insertNewerRow('run-a', last + 1);
    insertNewerRow('run-a', last + 2);
    await verifyRecording(['history_partial'], () => {
      expect(
        ready(
          readRunDetail({
            projectRoot: HOME_DIRECTORY,
            reader: counted(),
            runId: 'run-a',
            terminalHeld: false,
          }),
        ).skippedRows,
      ).toBe(2);
    });
  });

  it('counts a skipped row found only by the final one-row probe', async () => {
    await seedRun(client.db, { slug: 'wf', runId: 'run-a', state: 'completed', atMs: T0 });
    const last = highestSeq('run-a');
    insertNewerRow('run-a', last + 1);
    expect(pageRunEvents(counted(), 'run-a', { page: last + 1, maxPages: 1 })).toMatchObject({
      skipped: 1,
      complete: false,
    });
  });

  it('moves over a trailing row of a newer type and counts it once: the skipped row is not read again', async () => {
    await seedRun(client.db, { slug: 'wf', runId: 'run-a', state: 'completed', atMs: T0 });
    const last = highestSeq('run-a');
    insertNewerRow('run-a', last + 1);

    const read = ready(
      readRunDetail({
        projectRoot: HOME_DIRECTORY,
        reader: counted(),
        runId: 'run-a',
        terminalHeld: false,
      }),
    );
    expect(read.skippedRows, 'one row, counted once').toBe(1);
    expect(read.eventsComplete).toBe(true);
    expect(read.events).toHaveLength(last + 1);
    // The second call starts at the mark the first one scanned to (the skipped row), not at the last event.
    expect(tailCalls.mock.calls.map(([, afterSeq]) => afterSeq)).toEqual([-1, last + 1]);
  });

  it('pages a log across several calls without reading an event twice, and without losing a skipped row in the middle', async () => {
    await seedRun(client.db, { slug: 'wf', runId: 'run-b', state: 'completed', atMs: T0 });
    const last = highestSeq('run-b');
    insertNewerRow('run-b', last + 1);
    insertNewerRow('run-b', last + 2);

    const paged = pageRunEvents(counted(), 'run-b', { page: 2 });
    expect(paged.complete).toBe(true);
    expect(paged.skipped).toBe(2);
    expect(paged.events.map((event) => event.sequenceNumber)).toEqual(
      Array.from({ length: last + 1 }, (_, seq) => seq),
    );
    // Every call starts where the one before it stopped scanning: strictly increasing, never the same mark twice.
    const starts = tailCalls.mock.calls.map(([, afterSeq]) => afterSeq);
    expect(new Set(starts).size).toBe(starts.length);
    expect([...starts].sort((a, b) => a - b)).toEqual(starts);
    expect(starts.at(-1)).toBe(last + 2);
  });

  it('stops at the page limit and says the log goes on, and says it ended when the limit falls exactly on the end', async () => {
    await seedRun(client.db, { slug: 'wf', runId: 'run-c', state: 'completed', atMs: T0 });
    const total = highestSeq('run-c') + 1;
    const cut = pageRunEvents(counted(), 'run-c', { page: 2, maxPages: 1 });
    expect(cut.events).toHaveLength(2);
    expect(cut.complete, 'more events lie past the page read').toBe(false);
    const exact = pageRunEvents(counted(), 'run-c', { page: total, maxPages: 1 });
    expect(exact.events).toHaveLength(total);
    expect(exact.complete, 'the pages used were exactly the log').toBe(true);
    expect(RUN_DETAIL_MAX_PAGES).toBeGreaterThan(1);

    const read = ready(
      readRunDetail({
        projectRoot: HOME_DIRECTORY,
        reader: counted(),
        runId: 'run-c',
        terminalHeld: false,
        eventPage: 2,
        maxPages: 1,
      }),
    );
    expect(read.eventsComplete).toBe(false);
  });
});

describe('the read is bounded by two numbers the reference and the page both name', () => {
  it('reads at most 20 pages of 1,000 events, so a log longer than 20,000 events is read as far as that and flagged', () => {
    // The literals, not the constants: raising either bound is a decision about the page's cost, and it fails here until it is made.
    expect(RUN_DETAIL_MAX_PAGES).toBe(20);
    expect(RUN_DETAIL_EVENT_PAGE).toBe(1000);
    expect(RUN_DETAIL_MAX_PAGES * RUN_DETAIL_EVENT_PAGE).toBe(20_000);
  });
});

describe('a list of attempt rows as long as the store reads is a cut one (PR #102 review: P3)', () => {
  /** The run's own attempt rows, repeated to `length`: what a store that cut a longer list at its bound would return. */
  const stepsOf = (
    runId: string,
    length: number,
  ): ReturnType<RunHistoryReader['listStepSummaries']> => {
    const own = reader.listStepSummaries(runId);
    return Array.from({ length }, (_, index) => {
      const row = own[index % own.length];
      if (row === undefined) throw new Error('the run has attempt rows');
      return row;
    });
  };

  it('is complete below the bound, and is not complete at exactly the bound, where the list may have been cut', async () => {
    await seedRun(client.db, { slug: 'wf', runId: 'run-steps', state: 'completed', atMs: T0 });
    expect(RUN_DETAIL_MAX_STEPS).toBe(5000);
    const read = (length: number) =>
      ready(
        readRunDetail({
          projectRoot: HOME_DIRECTORY,
          reader: { ...reader, listStepSummaries: () => stepsOf('run-steps', length) },
          runId: 'run-steps',
          terminalHeld: false,
        }),
      );
    expect(read(RUN_DETAIL_MAX_STEPS - 1).stepsComplete).toBe(true);
    expect(read(RUN_DETAIL_MAX_STEPS).stepsComplete).toBe(false);
    // The real reader of a short run is whole.
    expect(
      ready(
        readRunDetail({
          projectRoot: HOME_DIRECTORY,
          reader,
          runId: 'run-steps',
          terminalHeld: false,
        }),
      ).stepsComplete,
    ).toBe(true);
  });
});

describe('a run whose terminal is held in the outbox is not in progress', () => {
  /** A run the engine never closed: its row says `running`, and no total was written to it. */
  async function seedLiveRun(runId: string): Promise<void> {
    await seedRun(client.db, { slug: 'wf', runId, state: 'running', atMs: T0 });
    client.sqlite
      .prepare('UPDATE runs SET total_input_tokens = 0, total_output_tokens = 0 WHERE id = ?')
      .run(runId);
  }

  it('says in progress for a run that is running, and never for the same run once its end is held', async () => {
    await seedLiveRun('run-live');
    const running = ready(
      readRunDetail({
        projectRoot: HOME_DIRECTORY,
        reader: reader,
        runId: 'run-live',
        terminalHeld: false,
      }),
    );
    expect(running.terminalHeld).toBe(false);
    expect(JSON.stringify(running.model), 'the control: a live run reads in progress').toContain(
      'in progress',
    );

    const held = ready(
      readRunDetail({
        projectRoot: HOME_DIRECTORY,
        reader: reader,
        runId: 'run-live',
        terminalHeld: true,
      }),
    );
    expect(held.terminalHeld).toBe(true);
    expect(held.status, 'its row still says running: the page says held, from the flag').toBe(
      'running',
    );
    expect(JSON.stringify(held.model), 'a held run is over').not.toContain('in progress');
    expect(held.model.header.tokensText).toBe('not recorded');
  });

  it('ignores the flag for a run that is finished: its end is durable, so it is not held', async () => {
    await seedRun(client.db, { slug: 'wf', runId: 'run-done', state: 'completed', atMs: T0 });
    const read = ready(
      readRunDetail({
        projectRoot: HOME_DIRECTORY,
        reader: reader,
        runId: 'run-done',
        terminalHeld: true,
      }),
    );
    expect(read.terminalHeld).toBe(false);
  });

  recordingCase('reports outbox failure once until a successful detail read', async () => {
    await seedLiveRun('run-live');
    let failed = true;
    const load = createRunDetailLoader({
      reader,
      projectRoot: HOME_DIRECTORY,
      listHeld: () => (failed ? Promise.reject(new Error('PRIVATE_OUTBOX')) : Promise.resolve([])),
    });
    await verifyRecording(['history_partial', 'history_partial'], async () => {
      for (const next of [true, true, false, true]) {
        failed = next;
        expect(ready(await load('run-live')).heldUnread).toBe(failed);
      }
    });
  });

  it('reads the outbox first: a run named there is held, an outbox that cannot be read is said so for an unfinished run only', async () => {
    await seedLiveRun('run-live');
    await seedRun(client.db, { slug: 'wf', runId: 'run-done', state: 'completed', atMs: T0 });
    const held = createRunDetailLoader({
      projectRoot: HOME_DIRECTORY,
      reader,
      listHeld: () => Promise.resolve([{ runId: 'other' }, { runId: 'run-live' }]),
    });
    expect(ready(await held('run-live')).terminalHeld).toBe(true);
    expect(ready(await held('run-done')).terminalHeld).toBe(false);
    // An unfinished run the outbox does not name is not held, however many other runs it does hold: the outbox is asked about THIS run.
    await seedLiveRun('run-live-elsewhere');
    expect(ready(await held('run-live-elsewhere')).terminalHeld).toBe(false);

    const unreadable = createRunDetailLoader({
      projectRoot: HOME_DIRECTORY,
      reader,
      listHeld: () => Promise.reject(new Error('no outbox')),
    });
    const live = ready(await unreadable('run-live'));
    expect(live.terminalHeld).toBe(false);
    expect(live.heldUnread, 'it may be held, and the page cannot say').toBe(true);
    expect(ready(await unreadable('run-done')).heldUnread).toBe(false);
  });
});

describe('what a detail can come to', () => {
  it('is missing for a run that is not there, and unreadable for a run whose log is damaged', async () => {
    expect(
      readRunDetail({ projectRoot: HOME_DIRECTORY, reader, runId: 'nope', terminalHeld: false }),
    ).toEqual({
      kind: 'missing',
    });

    await seedRun(client.db, { slug: 'wf', runId: 'run-bad', state: 'completed', atMs: T0 });
    client.db
      .insert(runEvents)
      .values({
        id: '00000000-0000-4000-8000-0000000000b1',
        runId: 'run-bad',
        seq: 900,
        eventType: 'node:started',
        payloadJson: JSON.stringify({ type: 'node:started', nodeId: 42 }),
        ts: 0,
      })
      .run();
    expect(
      readRunDetail({ projectRoot: HOME_DIRECTORY, reader, runId: 'run-bad', terminalHeld: false }),
    ).toEqual({
      kind: 'unreadable',
    });
  });

  it('reads the events of the run it was asked for and no other', async () => {
    await seedRun(client.db, { slug: 'wf', runId: 'run-x', state: 'completed', atMs: T0 });
    await seedRun(client.db, { slug: 'wf', runId: 'run-y', state: 'failed', atMs: T0 + 1 });
    const read = ready(
      readRunDetail({ projectRoot: HOME_DIRECTORY, reader, runId: 'run-x', terminalHeld: false }),
    );
    expect(read.status).toBe('completed');
    expect(read.events).toHaveLength(highestSeq('run-x') + 1);
    expect(read.model.header.runId).toBe('run-x');
  });
});

describe('the node table follows the run`s frozen workflow', () => {
  const noHeld = (): Promise<readonly { readonly runId?: string }[]> => Promise.resolve([]);
  const rowsOf = (
    load: RunDetailLoad,
  ): { id: string; status: string; type?: string; text: string }[] =>
    ready(load).model.rows.map((row) => ({
      id: row.nodeId,
      status: row.status,
      ...(row.nodeType === undefined ? {} : { type: row.nodeType }),
      text: row.tokens.text,
    }));

  it('lists a node of the workflow that has no record after the nodes that ran, pending, with its type from the snapshot', async () => {
    await seedFixtureRuns(client.db);
    const load = createRunDetailLoader({
      projectRoot: HOME_DIRECTORY,
      reader,
      listHeld: noHeld,
      loadSnapshot: () => FIXTURE_SNAPSHOT,
    });
    const failed = rowsOf(await load(FIXTURE_RUN_IDS.failed));
    expect(failed.map((row) => row.id)).toEqual(['plan', 'build', 'review', 'ship']);
    expect(failed.at(-1)).toEqual({
      id: 'ship',
      status: 'pending',
      type: 'transform',
      text: 'did not run',
    });
    const running = rowsOf(await load(FIXTURE_RUN_IDS.running));
    expect(running.at(-1)).toMatchObject({ id: 'ship', status: 'pending', text: 'not yet run' });
  });

  it('says how many nodes the frozen workflow lists, as a figure for `r` to compare, and none when the snapshot cannot be read (round 2)', async () => {
    await seedFixtureRuns(client.db);
    const read = async (loadSnapshot: ((runId: string) => string | undefined) | undefined) =>
      ready(
        await createRunDetailLoader({
          projectRoot: HOME_DIRECTORY,
          reader,
          listHeld: noHeld,
          loadSnapshot,
        })(FIXTURE_RUN_IDS.failed),
      );
    // `plan`, `build`, `review` and `ship`: the nodes the snapshot lists, the one that never ran included.
    expect((await read(() => FIXTURE_SNAPSHOT)).authoredNodeCount).toBe(4);
    for (const loadSnapshot of [undefined, () => 'not json', () => '{"workflow":{}}']) {
      const detail = await read(loadSnapshot);
      expect('authoredNodeCount' in detail).toBe(false);
    }
  });

  it('keeps the nodes that ran in the order they ran, not the order the workflow authored', async () => {
    await seedFixtureRuns(client.db);
    const load = createRunDetailLoader({
      projectRoot: HOME_DIRECTORY,
      reader,
      listHeld: noHeld,
      loadSnapshot: () => FIXTURE_SNAPSHOT,
    });
    expect((await load(FIXTURE_RUN_IDS.reversed)).kind).toBe('ready');
    expect(rowsOf(await load(FIXTURE_RUN_IDS.reversed)).map((row) => row.id)).toEqual([
      'review',
      'build',
      'plan',
      'ship',
    ]);
  });

  it('says nothing of a workflow it cannot read: the table is the nodes the run recorded, and the page still opens', async () => {
    await seedFixtureRuns(client.db);
    for (const loadSnapshot of [
      undefined,
      () => 'not json',
      () => {
        throw new Error('the row is gone');
      },
    ]) {
      const load = createRunDetailLoader({
        projectRoot: HOME_DIRECTORY,
        reader,
        listHeld: noHeld,
        loadSnapshot,
      });
      expect(rowsOf(await load(FIXTURE_RUN_IDS.failed)).map((row) => row.id)).toEqual([
        'plan',
        'build',
        'review',
      ]);
    }
  });

  it('shows an empty run as the workflow`s nodes, none of them run', async () => {
    await seedFixtureRuns(client.db);
    const load = createRunDetailLoader({
      projectRoot: HOME_DIRECTORY,
      reader,
      listHeld: noHeld,
      loadSnapshot: () => FIXTURE_SNAPSHOT,
    });
    expect(rowsOf(await load(FIXTURE_RUN_IDS.empty)).map((row) => row.status)).toEqual([
      'pending',
      'pending',
      'pending',
      'pending',
    ]);
  });
});
