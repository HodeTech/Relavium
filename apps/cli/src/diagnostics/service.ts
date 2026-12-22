import {
  apply,
  live,
  controlPath,
  fresh,
  participate,
  prepare,
  repair,
  state,
  stop,
} from './authority.js';
import { batchStamp, digest, locked, nonce, type Transaction } from './disk.js';
import { Library, release, type WriterClaim } from './library.js';
import type { DiagnosticNative } from './native.js';
import type { Answer, Binding, Request, Snapshot } from './protocol.js';
import { collection, incidents, preview, removal } from './review.js';
import { check, failure, type Grant } from './schema.js';

function binding(grant: Grant): Binding {
  return {
    generation: grant.generation,
    revision: grant.revision,
    until: grant.until,
    interval: grant.settings.interval,
  };
}
type Target = Extract<Request, { place: number }>;
interface PendingReview {
  ticket: string;
  recovery: boolean;
  apply: (tx: Transaction) => Answer;
}

/** One service per authenticated child. A confirmation consumes only this
 * child's exact review. A request cannot supply report text or a new path
 * at publication time. */
export class DiagnosticService {
  #pending: PendingReview | undefined;
  #claim: WriterClaim | undefined;
  #generation: string | undefined;
  #sweep = 0;

  constructor(
    readonly native: DiagnosticNative,
    readonly home: string,
  ) {}
  close() {
    this.#pending = undefined;
    this.#release();
  }
  #release() {
    const value = this.#claim;
    this.#claim = undefined;
    this.#generation = undefined;
    release(this.native, value);
  }
  #state(tx: Transaction): Snapshot {
    const current = state(tx, this.home);
    return {
      settings: current.settings,
      active: current.grant ? binding(current.grant) : null,
      revision: current.revision,
      places: current.places.map((p) => p.path),
      ...(current.damage ? { degraded: true as const } : {}),
      ...(current.damage && !current.grant ? { repair: current.damage } : {}),
    };
  }
  #review(tx: Transaction, apply: (tx: Transaction) => Answer, recovery = false) {
    const ticket = nonce();
    const now = tx.clock();
    this.#pending = {
      ticket,
      recovery,
      apply: (next) => {
        fresh(next, now);
        return apply(next);
      },
    };
    return ticket;
  }
  #library(tx: Transaction, input: Target) {
    const current = state(tx, this.home);
    const target = current.places[input.place];
    check(current.revision === input.revision && target, 'changed');
    const names = tx.attach(target);
    const lib = new Library(tx, names);
    lib.reconcile();
    return lib;
  }
  #selection(tx: Transaction, input: Target): Answer {
    const lib = this.#library(tx, input);
    switch (input.kind) {
      case 'collection':
        return { kind: 'collection', ...collection(lib) };
      case 'incidents':
        return { kind: 'incidents', ...incidents(lib, input.recording, input.offset) };
      case 'preview': {
        const view = preview(lib, input.selected, input.stamp);
        const ticket = this.#review(tx, (next) => {
          const target = this.#library(next, input);
          const current = preview(target, input.selected, input.stamp, view.name);
          check(current.text === view.text && current.path === view.path, 'changed');
          target.copy(view.name, Buffer.from(view.text));
          return { kind: 'copied', path: view.path, bytes: view.bytes };
        });
        return { kind: 'preview', ticket, path: view.path, bytes: view.bytes, output: view.output };
      }
      case 'remove': {
        const view = removal(lib, input.selected);
        const ticket = this.#review(tx, (next) => {
          const target = this.#library(next, input);
          check(removal(target, input.selected).stamp === view.stamp, 'changed');
          target.remove(input.selected);
          return { kind: 'removed' };
        });
        return {
          kind: 'removal',
          ticket,
          path: view.path,
          at: view.at,
          bytes: view.bytes,
          selected: input.selected,
        };
      }
    }
  }
  #readState(tx: Transaction): Answer {
    try {
      return { kind: 'view', state: this.#state(tx) };
    } catch (error) {
      // Withdrawal needs verified consent only. Unreadable preferences
      // must not keep a persistent authorization alive indefinitely.
      const grant = live(tx);
      if (!grant) throw error;
      return {
        kind: 'view',
        state: {
          settings: grant.settings,
          active: binding(grant),
          degraded: true,
          revision: digest(grant.revision),
          places: [],
        },
      };
    }
  }
  #append(tx: Transaction, input: Extract<Request, { kind: 'save' }>): Answer {
    const grant = tx.grant(input.generation);
    const lib = new Library(tx, tx.attach(grant.destination));
    if (!this.#claim) {
      this.#claim = lib.acquire(input);
      this.#generation = grant.generation;
    } else {
      lib.reconcile();
      const record = lib.recording(input.recording);
      check(
        record.batch === input.previous || record.batch === batchStamp(input.rows),
        'uncertain',
      );
    }
    check(
      this.#generation === grant.generation && this.#claim.recording === input.recording,
      'withdrawn',
    );
    lib.append(this.#claim, input, grant.settings.days);
    return { kind: 'saved', active: binding(grant), count: input.rows.length };
  }
  #finish(tx: Transaction, input: Extract<Request, { kind: 'finish' }>): Answer {
    const grant = tx.grant(input.generation);
    const lib = new Library(tx, tx.attach(grant.destination));
    lib.reconcile();
    const record = lib.data.recordings.find((r) => r.id === input.recording);
    // An end can have reached disk before its acknowledgement.
    // Match the recording, grant, prefix and loss counts. A late fatal
    // can increase one counter from a known value without reopening.
    if (record?.closed) {
      check(
        record.owner === digest(grant.generation + input.recording) &&
          (!this.#claim ||
            (this.#claim.recording === input.recording && this.#claim.identity === record.claim)) &&
          record.lost.warn === input.lost.warn &&
          record.lost.error === input.lost.error &&
          (record.lost.fatal === input.lost.fatal || record.lost.fatal === input.lateFatalFrom) &&
          record.lost.rejected === input.lost.rejected &&
          record.lost.interrupted === input.lost.interrupted,
        'uncertain',
      );
      lib.checkpoint(record, input);
      if (input.lateFatalFrom !== undefined && input.lost.fatal !== record.lost.fatal)
        lib.noteLateFatal(record, input.lateFatalFrom, input.lost.fatal, grant);
      tx.confirm(true, 'inventory.json', lib.revision);
      this.#release();
      return { kind: 'finished' };
    }
    if (!this.#claim) {
      this.#claim = lib.acquire(input);
      this.#generation = grant.generation;
    }
    check(
      this.#claim.recording === input.recording && this.#generation === input.generation,
      'changed',
    );
    lib.reconcile();
    lib.checkpoint(lib.recording(input.recording), input);
    lib.close(this.#claim, input.lost);
    this.#release();
    return { kind: 'finished' };
  }
  #reserve(tx: Transaction, input: Extract<Request, { kind: 'reserve' }>): Answer {
    const grant = tx.grant(input.generation);
    if (!this.#claim) {
      const lib = new Library(tx, tx.attach(grant.destination));
      this.#claim = lib.acquire({ ...input, previous: null }, grant.settings.days);
      this.#generation = grant.generation;
    }
    check(
      this.#generation === grant.generation && this.#claim.recording === input.recording,
      'withdrawn',
    );
    return { kind: 'reserved' };
  }
  #work(tx: Transaction, input: Request): Answer {
    switch (input.kind) {
      case 'join':
        return { kind: 'active', active: binding(participate(tx, input.candidate)) };
      case 'state':
        return this.#readState(tx);
      case 'repair': {
        const current = this.#state(tx);
        check(current.repair && current.revision === input.revision, 'changed');
        const ticket = this.#review(
          tx,
          (next) => {
            repair(next, this.home, input.revision);
            return { kind: 'view', state: this.#state(next) };
          },
          true,
        );
        return { kind: 'repair', ticket };
      }
      case 'prepare': {
        const proposal = prepare(tx, this.home, input.change, input.revision, input.settings);
        const ticket = this.#review(tx, (next) => {
          const grant = apply(next, this.home, proposal);
          if (grant?.generation !== this.#generation) this.#release();
          this.#sweep = 0;
          return { kind: 'view', state: this.#state(next) };
        });
        return {
          kind: 'review',
          ...(proposal.retention ? { affected: proposal.retention.affected } : {}),
          change: input.change,
          settings: input.settings,
          until: proposal.until,
          ticket,
        };
      }
      case 'confirm': {
        const pending = this.#pending;
        this.#pending = undefined;
        check(pending?.ticket === input.ticket, 'changed');
        return pending.apply(tx);
      }
      case 'poll': {
        const grant = tx.grant(input.generation);
        const now = tx.clock().wall;
        const names = tx.attach(grant.destination);
        if (now >= this.#sweep) {
          const complete = new Library(tx, names).cleanup(grant.settings.days);
          this.#sweep = complete ? now + 60_000 : 0;
        }
        return { kind: 'active', active: binding(grant) };
      }
      case 'retire':
        tx.retire(input.generation);
        this.#release();
        return { kind: 'stopped' };
      case 'reserve':
        return this.#reserve(tx, input);
      case 'save':
        return this.#append(tx, input);
      case 'finish':
        return this.#finish(tx, input);
      case 'stop': {
        this.#pending = undefined;
        stop(tx, input.generation, input.revision);
        this.#release();
        return { kind: 'stopped' };
      }
      default:
        return this.#selection(tx, input);
    }
  }
  run(input: Request): Answer {
    let verified = false;
    try {
      const recovery =
        input.kind === 'state' ||
        input.kind === 'repair' ||
        (input.kind === 'confirm' &&
          this.#pending?.ticket === input.ticket &&
          this.#pending.recovery);
      return locked(
        this.native,
        controlPath(this.home),
        input.kind === 'state',
        (tx) => {
          verified = true;
          // Read-only polling in Settings can keep the child alive. A
          // withdrawn generation must relinquish its file claim now.
          const consent = tx.consent?.data;
          if (this.#claim && (!consent?.active || consent.generation !== this.#generation))
            this.#release();
          try {
            return this.#work(tx, input);
          } finally {
            if (this.#claim && !tx.consent?.data.active) this.#release();
          }
        },
        recovery,
      );
    } catch (error) {
      const reason = failure(error);
      if (!verified && reason !== 'busy') this.#release();
      // A busy home is a transient scheduling conflict. A failed open or
      // invalid consent must fence intake even if the next read succeeds.
      return {
        kind: 'failed',
        reason: verified || reason === 'busy' || reason === 'withdrawn' ? reason : 'authority',
      };
    }
  }
}
