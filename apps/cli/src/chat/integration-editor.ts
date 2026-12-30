/** Observe an already admitted root operation. The registry keeps all
 * preparation, approval, execution, journal settlement and recovery. */
import type { EffectJournalStore } from '@relavium/db';
import {
  IntegrationReview,
  type IntegrationObservation,
  type IntegrationPlan,
} from '@relavium/core';
import type { IntegrationBinding } from './integration-host.js';

type Slot = { readonly turn: number; readonly slot: number };
type Write = Pick<IntegrationPlan['changes'][number], 'file' | 'before' | 'after' | 'metadata'>;
type Observation = Pick<IntegrationObservation, 'observed' | 'complete' | 'exit'>;
type Receipt = { beforeDispatch: (tool: string) => void };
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
    if (!review.observe(finding)) throw Error('Invalid integration evidence.');
  }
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
    const initial = binding.read();
    if (!initial) return;
    const { scope, candidate } = initial;
    const operation = 'turn.' + turn + '.slot.' + slot;
    let started = false;
    let finished = false;
    const beforeDispatch = (id: string) => {
      const live = binding.read();
      if (
        finished ||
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
    return { scope, candidate, operation, beforeDispatch, outcome };
  }
  const observer: IntegrationObserver = {
    write(where, target) {
      const entry = slot(where, 'write_file');
      if (!entry) return;
      const ticket = review.begin(owner, entry.scope, entry.candidate, entry.operation, target);
      changed();
      if (!ticket) return;
      return {
        beforeDispatch: entry.beforeDispatch,
        settle(result) {
          const receipt = entry.outcome();
          if (!receipt) return false;
          if (receipt === 'refused' && result !== 'applied')
            return review.settle(owner, ticket, result);
          if (receipt === 'committed' && result === 'applied') {
            try {
              const live = binding.read(ticket.file);
              if (live && live.scope === entry.scope && live.content && live.operatorEdits)
                return review.settle(owner, ticket, 'applied', {
                  candidate: live.candidate,
                  content: live.content,
                  operatorEdits: live.operatorEdits,
                });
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
      return {
        beforeDispatch: entry.beforeDispatch,
        settle(result) {
          const receipt = entry.outcome();
          if (!receipt) return false;
          if (receipt === 'refused' && typeof result === 'string')
            return review.finishCheck(owner, ticket, result);
          if (receipt === 'committed' && typeof result !== 'string') {
            try {
              const live = binding.read();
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
  return { review, owner, revision: () => revision, changed };
}
