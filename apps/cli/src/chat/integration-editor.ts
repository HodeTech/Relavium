/** Observe an already admitted root operation. The registry keeps all
 * preparation, approval, execution, journal settlement and recovery. */
import { createHash } from 'node:crypto';
import { realpathSync, statSync } from 'node:fs';
import { isAbsolute } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import type { EffectJournalStore } from '@relavium/db';
import {
  IntegrationReview,
  type IntegrationObservation,
  type IntegrationPlan,
  type PolicyTarget,
} from '@relavium/core';
import type { IntegrationBinding } from './integration-host.js';

type Slot = { readonly turn: number; readonly slot: number };
type Write = Pick<IntegrationPlan['changes'][number], 'file' | 'before' | 'after' | 'metadata'>;
type Observation = Pick<IntegrationObservation, 'observed' | 'complete' | 'exit'>;
type Receipt = {
  beforeLocalDispatch: (tool: string, target: PolicyTarget, replacement?: string) => void;
};
const digest = (input: string) => createHash('sha256').update(input).digest('hex');
/** Only a directly identified local program can participate in the pilot. */
export function executableIdentity(program: string) {
  if (!isAbsolute(program)) return;
  const path = realpathSync.native(program);
  const stat = statSync(path, { bigint: true });
  if (!stat.isFile()) return;
  return digest(
    JSON.stringify([program, path, ...[stat.dev, stat.ino, stat.size, stat.ctimeNs].map(String)]),
  );
}
export interface IntegrationObserver {
  readonly write: (
    where: Slot,
    target: Write,
  ) =>
    | (Receipt & {
        settle: (
          result: 'applied' | 'denied' | 'uncertain' | 'unsupported' | 'conflict',
        ) => boolean;
      })
    | undefined;
  readonly check: (
    where: Slot,
    command: IntegrationPlan['command'],
  ) =>
    | (Receipt & {
        settle: (result: Observation | 'denied' | 'uncertain' | 'unsupported') => boolean;
      })
    | undefined;
}

export function observeIntegration(
  binding: IntegrationBinding,
  journal: Pick<EffectJournalStore, 'recordsFor'>,
  current: () => boolean,
) {
  const { sessionId } = binding;
  const owner = {};
  const review = new IntegrationReview(owner, binding.plan);
  for (const finding of binding.findings) {
    if (review.observeFinding(finding) === 'invalid') throw Error('Invalid integration evidence.');
  }
  let generation = binding.generation();
  if (!Number.isSafeInteger(generation) || generation < 0) throw Error('Invalid input generation.');
  let publishing: string | undefined;
  const read = () => {
    const live = binding.read();
    const stamp = binding.generation();
    // Only the reviewed publication may advance the counter. A second
    // change is stale even when all bytes have already been restored.
    const expected =
      publishing !== undefined && stamp === generation + 1 && live?.candidate === publishing;
    if (!live || !Number.isSafeInteger(stamp) || (!expected && stamp !== generation))
      review.invalidate(owner);
    return live;
  };
  let revision = {};
  const changed = () => {
    revision = {};
  };
  function slot({ turn, slot }: Slot, tool: 'write_file' | 'run_command') {
    if (
      !current() ||
      !Number.isSafeInteger(turn) ||
      turn < 0 ||
      !Number.isSafeInteger(slot) ||
      slot < 0
    )
      return;
    const state = () => {
      const rows = journal
        .recordsFor({ kind: 'session', sessionId, turn })
        .filter((row) => row.identity.slot === slot);
      if (!rows.length) return 'absent';
      const [row] = rows;
      return rows.length === 1 && row?.identity.toolId === tool ? row.state : 'conflict';
    };
    if (state() !== 'absent') return;
    const initial = read();
    if (!initial) return;
    const { scope, candidate } = initial;
    const operation = 'turn.' + turn + '.slot.' + slot;
    let started = false;
    let finished = false;
    const admit = (id: string, matches: boolean) => {
      const live = read();
      const active = live && review.inspect(live.scope, live.candidate);
      if (
        finished ||
        !matches ||
        !active?.current ||
        active.stopped ||
        binding.generation() !== generation ||
        id !== tool ||
        !live ||
        !current() ||
        live.scope !== scope ||
        live.candidate !== candidate ||
        state() !== 'prepared'
      )
        throw Error('Review the current operation.');
      started = true;
    };
    const outcome = () => {
      if (finished) return;
      finished = true;
      changed();
      try {
        const status = state();
        if (!started && status === 'absent') return 'refused';
        if (started && status === 'committed' && current()) return 'committed';
      } catch {
        /* A lost receipt cannot be reconstructed from bytes. */
      }
      return 'uncertain';
    };
    return { scope, candidate, operation, admit, outcome };
  }
  const observer: IntegrationObserver = {
    write(where, target) {
      const entry = slot(where, 'write_file');
      if (!entry) return;
      const { after } = target;
      const ticket = review.begin(owner, entry.scope, entry.candidate, entry.operation, target);
      changed();
      if (!ticket) return;
      return {
        beforeLocalDispatch(id, actual, replacement) {
          entry.admit(
            id,
            !!actual.path &&
              binding.fileFor(actual.path) === ticket.file &&
              replacement !== undefined &&
              digest(replacement) === after,
          );
          publishing = review
            .preview()
            .plan.changes.find((row) => row.file === ticket.file)?.expectedCandidate;
        },
        settle(result) {
          const receipt = entry.outcome();
          if (!receipt) return false;
          publishing = undefined;
          if (receipt === 'refused' && result !== 'applied')
            return review.settle(owner, ticket, result);
          if (receipt === 'committed' && result === 'applied') {
            try {
              const live = binding.read(ticket.file);
              if (live && live.scope === entry.scope && live.content && live.operatorEdits) {
                const stamp = binding.generation();
                if (!Number.isSafeInteger(stamp) || stamp !== generation + 1)
                  review.invalidate(owner);
                else generation = stamp;
                return review.settle(owner, ticket, 'applied', {
                  candidate: live.candidate,
                  content: live.content,
                  operatorEdits: live.operatorEdits,
                });
              }
            } catch {
              /* Attribution is incomplete. */
            }
          }
          return review.settle(owner, ticket, 'uncertain');
        },
      };
    },
    check(where, request) {
      const entry = slot(where, 'run_command');
      if (!entry) return;
      const command = { ...request };
      const ticket = review.startCheck(
        owner,
        entry.scope,
        entry.candidate,
        entry.operation,
        command,
      );
      changed();
      if (!ticket) return;
      let dispatched: readonly string[] | undefined;
      const matches = (argv: readonly string[] | undefined) => {
        const context = binding.context();
        if (!context || !argv?.[0]) return false;
        return isDeepStrictEqual(command, {
          ...context,
          executable: executableIdentity(argv[0]),
          arguments: digest(JSON.stringify(argv.slice(1))),
        });
      };
      return {
        beforeLocalDispatch(id, actual) {
          entry.admit(id, matches(actual.argv));
          dispatched = actual.argv;
        },
        settle(result) {
          const receipt = entry.outcome();
          if (!receipt) return false;
          if (receipt === 'refused' && typeof result === 'string')
            return review.finishCheck(owner, ticket, result);
          if (receipt === 'committed' && typeof result !== 'string') {
            try {
              const live = read();
              if (!matches(dispatched)) review.invalidate(owner);
              if (live && live.scope === entry.scope)
                return review.finishCheck(owner, ticket, {
                  ...result,
                  operation: entry.operation,
                  command,
                  candidate: live.candidate,
                });
            } catch {
              /* The verified candidate is unavailable. */
            }
          }
          return review.finishCheck(owner, ticket, 'uncertain');
        },
      };
    },
  };
  binding.attach(observer);
  return { review, owner, revision: () => revision, changed, read };
}
