import { beforeEach, afterEach, it, describe, expect, vi } from 'vitest';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import {
  writeFileSync,
  realpathSync,
  rmSync,
  readFileSync,
  statSync,
  mkdtempSync,
  readdirSync,
  truncateSync,
} from 'node:fs';
import { diagnosticLine } from '@relavium/shared';
import { diagnosticNative, type DiagnosticNative } from './native.js';
import { locked, nonce } from './disk.js';
import { Library, release, type WriterClaim } from './library.js';
import {
  consent,
  noLoss,
  MAX_EVENTS,
  MAX_PART,
  MAX_PARTS,
  MAX_STORE,
  type Destination,
  type Grant,
} from './schema.js';

function line(order: number) {
  const text = diagnosticLine({
    version: 1,
    product: '0.1.1',
    utc: '2026-12-19T01:00:00Z',
    platform: 'darwin',
    node: 22,
    order,
    site: 'tool_failed',
    delivery: 'unknown',
  });
  if (!text) throw new Error('invalid fixture');
  return text;
}
function batch(first: number, length = 1) {
  return { lost: noLoss(), rows: Array.from({ length }, (_, i) => line(first + i)) };
}
describe.runIf(process.platform === 'darwin' || process.platform === 'linux')(
  'private recording recovery',
  () => {
    let api: DiagnosticNative;
    let root: string;
    let home: string;
    let folder: string;
    let where: Destination;
    let grant: Grant;
    let current: WriterClaim;
    function use<T>(action: (lib: Library) => T, host = api) {
      return locked(host, home, false, (tx) => {
        tx.grant(grant.generation);
        return action(new Library(tx, tx.attach(where)));
      });
    }
    beforeEach(async () => {
      api = await diagnosticNative();
      root = mkdtempSync(join(realpathSync(tmpdir()), 'diag-book-'));
      home = join(root, '.relavium', 'diagnose-control');
      folder = join(root, '.relavium', 'diagnostics');
      locked(api, home, true, (tx) => {
        const names = tx.attach(
          { path: folder, parent: api.diagnoseParent(folder), folder: '' },
          true,
        );
        tx.probe();
        where = tx.target;
        const lib = new Library(tx, names, true);
        const now = tx.clock();
        grant = {
          version: 1,
          active: true,
          owner: tx.owner,
          generation: nonce(),
          revision: nonce(),
          settings: { folder, interval: 10, minutes: 30, days: 7 },
          destination: where,
          started: now.wall,
          elapsed: now.elapsed,
          until: now.wall + 1800000,
        };
        tx.control('consent.json', '', grant, consent, grant);
        current = lib.start(nonce(), grant.generation);
      });
    });
    afterEach(() => {
      release(api, current);
      if (root) rmSync(root, { recursive: true, force: true });
    });
    function logs() {
      return readdirSync(folder).filter((s) => s.endsWith('.jsonl'));
    }
    function body() {
      const file = logs()[0];
      if (!file) throw new Error('no log');
      return readFileSync(join(folder, file), 'utf8');
    }
    it('keeps ordinal order, suppresses an exact retry and retains validated bytes only', () => {
      const one = batch(1, 2);
      expect(logs()).toEqual([]);
      use((lib) => lib.append(current, one, 7));
      use((lib) => lib.append(current, one, 7));
      use((lib) => lib.append(current, batch(4), 7));
      expect(() => use((lib) => lib.append(current, batch(2), 7))).toThrow('changed');
      expect(() =>
        use((lib) => lib.append(current, { lost: noLoss(), rows: [line(5) + 'PRIVATE'] }, 7)),
      ).toThrow('invalid');
      expect(body() === [line(1), line(2), line(4), ''].join('\n')).toBe(true);
      expect(logs().length).toBe(1);
      expect(readdirSync(folder).some((p) => p.endsWith('.tmp'))).toBe(false);
    });
    it('reserves room before opening the next recording at the file count limit', () => {
      use((lib) => {
        lib.append(current, batch(1), 7);
        const evicted = nonce();
        for (let i = 1; i <= 128; i++) {
          const next = lib.acquire(
            {
              recording: i === 1 ? evicted : nonce(),
              generation: grant.generation,
              previous: null,
            },
            7,
          );
          try {
            lib.append(next, batch(1), 7);
            if (i > 1) lib.close(next, noLoss());
          } finally {
            release(api, next);
          }
        }
        expect(() =>
          lib.acquire({
            recording: evicted,
            generation: grant.generation,
            previous: null,
            rows: [line(1)],
          }),
        ).toThrow('uncertain');
        expect(lib.data.recordings.length).toBe(128);
        expect(lib.recording(current.recording).closed).toBe(false);
        // A full backlog must yield the lock to a foreground writer.
        expect(lib.cleanup(0)).toBe(false);
        const before = lib.data.recordings.length;
        expect(before).toBeGreaterThanOrEqual(126);
        expect(before).toBeLessThan(128);
        const live = lib.acquire(
          { recording: nonce(), generation: grant.generation, previous: null },
          0,
        );
        try {
          lib.append(live, batch(1), 0);
          expect(lib.data.recordings).toHaveLength(before + 1);
          expect(lib.recording(live.recording).order).toBe(1);
        } finally {
          release(api, live);
        }
        expect(lib.cleanup(0)).toBe(false);
        expect(lib.data.recordings.length).toBeLessThan(before + 1);
      });
    }, 60000);
    it('recognizes an exact commit when the acknowledgement was lost', () => {
      let lost = 0;
      const host: DiagnosticNative = {
        ...api,
        diagnoseCommit: (guard, op) => {
          api.diagnoseCommit(guard, op);
          if (op.name.endsWith('.jsonl')) {
            lost++;
            throw new Error('after commit');
          }
        },
      };
      use((lib) => lib.append(current, batch(1), 7), host);
      expect(lost).toBe(1);
      expect(body() === line(1) + '\n').toBe(true);
    });
    it.each([true, false])(
      'recovers the same reservation after an inventory fault, published %s',
      (published) => {
        const recording = nonce();
        const input = { recording, generation: grant.generation, previous: null };
        const fault: DiagnosticNative = {
          ...api,
          diagnoseConfirm: () => {
            throw Error('unconfirmed');
          },
          diagnoseCommit: (guard, op) => {
            if (published) api.diagnoseCommit(guard, op);
            throw Error('interrupted');
          },
        };
        expect(() => use((lib) => lib.acquire(input, 7), fault)).toThrow();
        expect(use((lib) => lib.data.recordings.some((r) => r.id === recording))).toBe(published);
        const resumed = use((lib) => lib.acquire(input, 7));
        try {
          use((lib) => lib.append(resumed, batch(1), 7));
          expect(use((lib) => lib.recording(recording).order)).toBe(1);
        } finally {
          release(api, resumed);
        }
      },
    );
    it.each(['log', 'report'])(
      'removes only unpublished %s stages on a failed inventory reservation',
      (kind) => {
        for (const published of [false, true]) {
          const fault: DiagnosticNative = {
            ...api,
            diagnoseConfirm: () => {
              throw Error('unconfirmed');
            },
            diagnoseCommit: (guard, op) => {
              if (published) api.diagnoseCommit(guard, op);
              throw Error('interrupted');
            },
          };
          const name = 'support-' + nonce() + '.txt';
          const attempt = (lib: Library) =>
            kind === 'log'
              ? lib.append(current, batch(published ? 2 : 1), 7)
              : lib.copy(name, Buffer.from('fixture'));
          const stages = () => readdirSync(folder).filter((n) => n.startsWith('.stage-'));
          expect(() => use(attempt, fault)).toThrow();
          expect(stages()).toHaveLength(published ? 1 : 0);
          use((lib) => lib.reconcile());
          expect(stages()).toHaveLength(0);
          use(attempt);
          expect(stages()).toHaveLength(0);
        }
      },
    );
    it.each(['partial', 'published'])('reconciles a %s reservation without replay', (phase) => {
      let fail = false;
      const host: DiagnosticNative = {
        ...api,
        diagnoseCommit: (guard, op) => {
          if (op.name.endsWith('.jsonl')) {
            fail = true;
            if (phase === 'partial') {
              writeFileSync(join(folder, op.stage), 'truncated');
              throw new Error('interrupted');
            }
          } else if (fail) throw new Error('inventory update interrupted');
          api.diagnoseCommit(guard, op);
        },
      };
      expect(() => use((lib) => lib.append(current, batch(1), 7), host)).toThrow('uncertain');
      expect(use((lib) => lib.data.pending?.kind)).toBe('log');
      use((lib) => lib.append(current, batch(1), 7));
      expect(use((lib) => lib.data.pending)).toBeNull();
      expect(body() === line(1) + '\n').toBe(true);
      expect(readdirSync(folder).some((p) => p.endsWith('.tmp'))).toBe(false);
    });
    it('keeps support copies and unrelated files outside retention and log removal', () => {
      const name = 'support-' + nonce() + '.txt';
      writeFileSync(join(folder, 'personal.txt'), 'private');
      use((lib) => {
        lib.append(current, batch(1), 7);
        lib.copy(name, Buffer.from('known\n'));
        expect(() => lib.remove({ kind: 'log', item: current.recording })).toThrow('changed');
        lib.cleanup(0);
        expect(logs()).toHaveLength(1);
        lib.close(current, noLoss());
        lib.cleanup(0);
      });
      expect(logs()).toHaveLength(0);
      expect(readFileSync(join(folder, name), 'utf8')).toBe('known\n');
      expect(readFileSync(join(folder, 'personal.txt'), 'utf8')).toBe('private');
      use((lib) => lib.remove({ kind: 'report', item: name.slice(8, -4) }));
      expect(readdirSync(folder)).not.toContain(name);
    });
    it('will not replace or remove a truncated file and keeps prior rows inspectable', () => {
      use((lib) => lib.append(current, batch(1, 2), 7));
      const file = join(folder, logs()[0] ?? 'missing');
      truncateSync(file, statSync(file).size - 3);
      use((lib) => {
        const part = lib.recording(current.recording).parts[0];
        if (!part) throw new Error('missing part');
        expect(lib.read(part).intact).toBe(false);
        expect(() => lib.append(current, batch(3), 7)).toThrow('changed');
        lib.close(current, noLoss());
        expect(() => lib.remove({ kind: 'log', item: current.recording })).toThrow('changed');
      });
      expect(body().startsWith(line(1) + '\n')).toBe(true);
    });
    it('extends a live part at the slot bound without reserving it twice', () => {
      use((lib) => {
        lib.append(current, batch(1), 7);
        for (let i = 1; i < MAX_PARTS; ++i) lib.tx.stage(true);
        const reserve = vi.spyOn(lib, 'cleanup');
        const size = Buffer.byteLength(body());
        lib.append(current, batch(2), 7);
        expect(reserve).toHaveBeenCalledExactlyOnceWith(
          7,
          Buffer.byteLength(body()) - size,
          false,
          false,
        );
        reserve.mockRestore();
        expect(lib.recording(current.recording).order).toBe(2);
        expect(() => lib.cleanup(7, 1)).toThrow('quota');
      });
    }, 30000);
    it('rotates at the file bound and refuses a quota reservation that would evict live data', () => {
      let i = 1;
      use((lib) => {
        while (logs().length < 2) {
          lib.append(current, batch(i, MAX_EVENTS), 7);
          i += MAX_EVENTS;
          expect(i).toBeLessThan(25000);
        }
        const sizes = logs().map((s) => statSync(join(folder, s)).size);
        expect(Math.max(...sizes)).toBeLessThanOrEqual(MAX_PART);
        expect(Math.min(...sizes)).toBeGreaterThan(0);
        expect(() => lib.cleanup(7, MAX_STORE)).toThrow('quota');
        expect(logs()).toHaveLength(2);
      });
    }, 30000);
  },
);
