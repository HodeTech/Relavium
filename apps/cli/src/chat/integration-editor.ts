/** Observe an already admitted root operation. The registry keeps all
 * preparation, approval, execution, journal settlement and recovery. */
import { createHash } from 'node:crypto';
import { realpathSync, statSync } from 'node:fs';
import { isAbsolute } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { effectScope } from '@relavium/shared';
import type { EffectJournalStore } from '@relavium/db';
import {
  IntegrationReview,
  ToolDeniedByUserError,
  type IntegrationObservation,
  type IntegrationPlan,
  type ToolDispatchContext,
} from '@relavium/core';
import type { IntegrationBinding } from './integration-host.js';

type Slot = { readonly turn: number; readonly slot: number };
type Write = Pick<IntegrationPlan['changes'][number], 'file' | 'before' | 'after' | 'metadata'>;
type Receipt = { beforeLocalDispatch: NonNullable<ToolDispatchContext['beforeLocalDispatch']> };
type Claim = Parameters<Receipt['beforeLocalDispatch']>[2];
/** Attach the live claim at observation time. A saved summary can
 * never substitute for evidence from this dispatch. */
type Observation = Pick<IntegrationObservation, 'observed' | 'complete' | 'exit'> & {
  readonly claim: Claim;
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
    if (review.observeFinding(finding) === 'invalid')
      throw new Error('Invalid integration evidence.');
  }
  let generation = binding.generation();
  if (!Number.isSafeInteger(generation) || generation < 0)
    throw new Error('Invalid input generation.');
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
    const address = { kind: 'session', sessionId, turn } as const;
    let started: Claim | undefined;
    const state = (claim = started) => {
      const rows = journal.recordsFor(address).filter((row) => row.identity.slot === slot);
      if (!rows.length) return 'absent';
      const [row] = rows;
      if (rows.length !== 1 || row?.identity.toolId !== tool) return 'conflict';
      if (
        claim &&
        (!claim.id ||
          claim.id !== row.recordId ||
          claim.identity.scope !== effectScope(address) ||
          claim.identity.slot !== slot ||
          claim.identity.toolId !== tool)
      )
        return 'conflict';
      return row.state;
    };
    if (state() !== 'absent') return;
    const initial = read();
    if (!initial) return;
    const { scope, candidate } = initial;
    const operation = 'turn.' + turn + '.slot.' + slot;
    let finished = false;
    const admit = (id: string, claim: Claim, matches: boolean) => {
      const live = read();
      const active = live && review.inspect(live.scope, live.candidate);
      if (
        finished ||
        // Managed commands recheck the very same registry preparation
        // immediately before release. A new preparation cannot inherit it.
        (started && (tool !== 'run_command' || started !== claim)) ||
        !claim ||
        !matches ||
        !active?.current ||
        active.stopped ||
        binding.generation() !== generation ||
        id !== tool ||
        !live ||
        !current() ||
        live.scope !== scope ||
        live.candidate !== candidate ||
        state(claim) !== 'prepared'
      )
        throw new ToolDeniedByUserError(tool, 'user_rejected', 'Review the current operation.', {
          denialClass: 'mode',
        });
      started = claim;
    };
    const outcome = () => {
      if (finished) return;
      finished = true;
      changed();
      try {
        const status = state();
        if (status === 'absent') {
          if (!started) return 'refused';
          if (tool === 'run_command' && started.commandOutcome() === 'denied') return 'denied';
        }
        if (started && status === 'committed' && current()) return 'committed';
      } catch {
        /* A lost receipt cannot be reconstructed from bytes. */
      }
      return 'uncertain';
    };
    return {
      scope,
      candidate,
      operation,
      admit,
      outcome,
      matchesClaim: (claim: Claim) => !!started && started === claim,
    };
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
        beforeLocalDispatch(id, actual, claim, replacement) {
          entry.admit(
            id,
            claim,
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
        beforeLocalDispatch(id, actual, claim) {
          entry.admit(id, claim, matches(actual.argv));
          dispatched = actual.argv;
        },
        settle(result) {
          const receipt = entry.outcome();
          if (!receipt) return false;
          if (receipt === 'denied' && result === 'denied')
            return review.finishCheck(owner, ticket, 'denied');
          if (receipt === 'refused' && typeof result === 'string')
            return review.finishCheck(owner, ticket, result);
          if (receipt === 'committed' && typeof result !== 'string') {
            try {
              const { claim, ...evidence } = result;
              if (
                !entry.matchesClaim(claim) ||
                claim.commandOutcome() !== evidence.exit ||
                'operation' in evidence ||
                'candidate' in evidence ||
                'command' in evidence
              )
                return review.finishCheck(owner, ticket, 'uncertain');
              const live = read();
              if (!matches(dispatched)) review.invalidate(owner);
              if (live && live.scope === entry.scope)
                return review.finishCheck(owner, ticket, {
                  ...evidence,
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
