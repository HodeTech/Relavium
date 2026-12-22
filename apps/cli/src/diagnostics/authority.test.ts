import { it, describe, expect, afterEach, beforeEach } from 'vitest';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import {
  realpathSync,
  statSync,
  renameSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  existsSync,
  readdirSync,
} from 'node:fs';
import { apply, prepare, controlPath, participate, stop, state, defaults } from './authority.js';
import { locked, type Transaction } from './disk.js';
import { diagnosticNative, type DiagnosticNative } from './native.js';
import type { Options } from './schema.js';

describe.runIf(process.platform === 'darwin' || process.platform === 'linux')(
  'diagnostic consent',
  () => {
    let home: string;
    let native: DiagnosticNative;
    function run<T>(action: (tx: Transaction) => T, api = native) {
      return locked(api, controlPath(home), true, action);
    }
    const view = () => run((tx) => state(tx, home));
    function review(
      change: 'start' | 'change' | 'preferences',
      settings: Options = defaults(home),
    ) {
      return run((tx) => prepare(tx, home, change, state(tx, home).revision, settings));
    }
    function activate() {
      const proposal = review('start');
      const grant = run((tx) => apply(tx, home, proposal));
      if (!grant) throw new Error('no activation');
      return grant;
    }
    beforeEach(async () => {
      home = mkdtempSync(join(realpathSync(tmpdir()), 'consent-'));
      native = await diagnosticNative();
    });
    afterEach(() => rmSync(home, { recursive: true, force: true }));
    it('keeps preferences inactive and validates the exact initial authority for new commands', () => {
      const path = join(controlPath(home), 'consent.json');
      const proposal = review('preferences', { ...defaults(home), interval: 1 });
      expect(run((tx) => apply(tx, home, proposal))).toBeNull();
      expect(existsSync(path)).toBe(false);
      expect(existsSync(defaults(home).folder)).toBe(false);
      expect(view().settings.interval).toBe(1);
      const grant = activate();
      const file = statSync(path, { bigint: true });
      const candidate = [file.dev, file.ino, file.birthtimeNs].map((v) => v.toString(16)).join('.');
      expect(run((tx) => participate(tx, candidate))).toEqual(grant);
      expect(file.size).toBeGreaterThan(256n);
      expect(readdirSync(grant.settings.folder).sort()).toEqual([
        '.diagnose.lock',
        'inventory.json',
      ]);
      run((tx) => stop(tx, grant.generation, grant.revision));
      expect(statSync(path).size).toBeLessThan(256);
      expect(view().grant).toBeNull();
      const next = activate();
      expect(next.generation).not.toBe(grant.generation);
      expect(() => run((tx) => participate(tx, candidate))).toThrow('withdrawn');
      expect(() => run((tx) => tx.grant(grant.generation))).toThrow('withdrawn');
    });
    it('checks reviewed state after another CLI edits settings without changing the deadline', () => {
      const grant = activate();
      const first = review('change', { ...grant.settings, interval: 2 });
      const other = review('change', { ...grant.settings, interval: 5 });
      const updated = run((tx) => apply(tx, home, other));
      expect(updated?.generation).toBe(grant.generation);
      expect(updated?.until).toBe(grant.until);
      expect(() => run((tx) => apply(tx, home, first))).toThrow('changed');
      expect(() => run((tx) => stop(tx, grant.generation, grant.revision))).toThrow('changed');
      expect(view().settings.interval).toBe(5);
    });
    it('requires the reviewed parent and keeps the original expiry on a destination switch', () => {
      const first = activate();
      const custom = join(home, 'chosen');
      mkdirSync(custom, { mode: 0o700 });
      const settings = { ...first.settings, folder: join(custom, '.relavium-diagnostics') };
      const draft = review('change', settings);
      renameSync(custom, custom + '-old');
      mkdirSync(custom, { mode: 0o700 });
      expect(() => run((tx) => apply(tx, home, draft))).toThrow('changed');
      const fresh = review('change', settings);
      const changed = run((tx) => apply(tx, home, fresh));
      expect(changed?.generation).not.toBe(first.generation);
      expect(changed?.until).toBe(first.until);
      expect(view().places.map((p) => p.path)).toEqual([settings.folder, first.settings.folder]);
      expect(() => run((tx) => tx.grant(first.generation))).toThrow('withdrawn');
    });
    it('measures a shortened deadline from the original start, even when already elapsed', () => {
      const initial = review('start');
      const wall = initial.started.wall - 20 * 60000;
      // Keep the real publication clock. This simulates a forward wall
      // clock adjustment after the initial start.
      const grant = run((tx) =>
        apply(tx, home, {
          ...initial,
          started: { ...initial.started, wall },
          until: wall + 30 * 60000,
        }),
      );
      if (!grant) throw new Error('no grant');
      const proposal = review('change', { ...grant.settings, minutes: 15 });
      expect(proposal.until).toBe(grant.started + 15 * 60000);
      expect(proposal.started.wall).toBe(grant.started);
      expect(run((tx) => apply(tx, home, proposal))).toBeNull();
      expect(view().grant).toBeNull();
    });
    it.each([5, 20])(
      'measures a new finite limit from the persistent start %i minutes ago',
      (minutes) => {
        const initial = review('start', { ...defaults(home), minutes: null });
        const started = { ...initial.started, wall: initial.started.wall - minutes * 60000 };
        const grant = run((tx) => apply(tx, home, { ...initial, started }));
        if (!grant) throw new Error('not active');
        const proposal = review('change', { ...grant.settings, minutes: 15 });
        expect(proposal.until).toBe(started.wall + 900000);
        const changed = run((tx) => apply(tx, home, proposal));
        expect(changed?.until ?? null).toBe(minutes > 15 ? null : proposal.until);
        expect(view().grant).toEqual(changed);
      },
    );
    it('withdraws under the home lock even after losing access to the old folder', () => {
      const grant = activate();
      renameSync(grant.settings.folder, grant.settings.folder + '-moved');
      run((tx) => stop(tx, grant.generation, grant.revision));
      expect(view().grant).toBeNull();
      expect(() => run((tx) => tx.grant(grant.generation))).toThrow('withdrawn');
    });
    it('rejects expiry, time reversal, delayed review and a clock step during publication', () => {
      const first = review('start');
      function at(delta: number, elapsed = delta) {
        return {
          ...native,
          diagnoseClock: () => ({
            wall: first.reviewed.wall + delta,
            elapsed: first.reviewed.elapsed + elapsed,
          }),
        };
      }
      expect(() => run((tx) => apply(tx, home, first), at(121000))).toThrow('changed');
      const grant = run((tx) => apply(tx, home, first));
      if (!grant) throw new Error('not active');
      const delayed = review('change', { ...grant.settings, minutes: 60 });
      expect(() => run((tx) => apply(tx, home, delayed), at(5000))).toThrow('uncertain');
      expect(view().grant).toEqual(grant);
    });
    it.each(['state', 'save'] as const)(
      'retires expired consent at %s across clock correction and restart',
      (read) => {
        for (const [wall, elapsed] of [
          [1860000, 60000],
          [-1, 1],
          [5, 1200000],
        ] as const) {
          const grant = activate();
          const host = {
            ...native,
            diagnoseClock: () => ({
              wall: grant.started + wall,
              elapsed: grant.elapsed + elapsed,
            }),
          };
          if (read === 'state') expect(run((tx) => state(tx, home), host).grant).toBeNull();
          else expect(() => run((tx) => tx.grant(grant.generation), host)).toThrow('expired');
          expect(view().grant).toBeNull();
          expect(() => run((tx) => tx.grant(grant.generation))).toThrow('withdrawn');
        }
      },
    );
    it.each([
      ['wall', 905000, 895500],
      ['elapsed', 899900, 900100],
    ] as const)(
      'retires at confirmation when the shortened deadline passes on the %s clock',
      (_, wall, elapsed) => {
        const grant = activate();
        const at = (w: number, e: number): DiagnosticNative => ({
          ...native,
          diagnoseClock: () => ({
            wall: grant.started + w,
            elapsed: grant.elapsed + e,
          }),
          // The real native clock still verifies actual publication. Only
          // settings written after withdrawal use the fixture's real wall.
          diagnoseCommit: (guard, operation) =>
            native.diagnoseCommit(
              guard,
              operation.name === 'settings.json'
                ? { ...operation, earliest: native.diagnoseClock().wall }
                : operation,
            ),
        });
        const revision = view().revision;
        const proposal = run(
          (tx) => prepare(tx, home, 'change', revision, { ...grant.settings, minutes: 15 }),
          at(895000, 895000),
        );
        expect(run((tx) => apply(tx, home, proposal), at(wall, elapsed))).toBeNull();
        expect(view().grant).toBeNull();
        expect(view().settings.minutes).toBe(15);
      },
    );
  },
);
