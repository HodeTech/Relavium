import type { InstructionSource } from '../instructions/discover.js';
import {
  CONTEXT_CONTROLS,
  CONTEXT_LOADING,
  CONTEXT_STEP,
  contextCopy,
  contextDetail,
  contextDetailControls,
  contextList,
  contextSpec,
  withdrawInstructionLine,
} from './context-popup.js';
import type { ContextPort, ContextReading, ContextRow } from './context-port.js';
import type { PopupListRow } from './frame-model.js';
import { copyReport } from './popup-copy.js';
import type { PopupContext, PopupOpenResult } from './popup-host.js';
import { macrotask, startPopupWork } from './popup-work.js';
import type { ReportOpenRequest } from './report-port.js';

export function openContextPopup(
  request: ReportOpenRequest,
  contextPort: ContextPort,
): PopupOpenResult {
  const { host, port, origin, turnInFlight } = request;
  const pause = request.yieldToLoop ?? macrotask;
  let read: ContextReading | undefined;
  let detailed: ContextRow | undefined;
  let armed: InstructionSource | undefined;
  let loading = false;
  const find = (row: PopupListRow | undefined): ContextRow | undefined =>
    row === undefined ? undefined : read?.rows[Number(row.id)];

  function refresh(context: PopupContext, action?: () => Promise<void>): void {
    if (loading) return;
    loading = true;
    read = undefined;
    context.setContent(CONTEXT_STEP.list, CONTEXT_LOADING, []);
    startPopupWork(
      port.workOwner,
      async () => {
        try {
          await pause();
          if (context.signal.aborted) return;
          await action?.();
          if (context.signal.aborted) return;
          const value = await contextPort.read();
          if (context.signal.aborted) return;
          read = value;
          context.setContent(
            CONTEXT_STEP.list,
            contextList(value),
            CONTEXT_CONTROLS,
            value.rows.length === 0 ? false : 'details',
          );
        } catch (cause) {
          if (cause !== context.signal.reason) throw cause;
        } finally {
          loading = false;
        }
      },
      () => {
        if (!context.signal.aborted)
          context.setContent(
            CONTEXT_STEP.list,
            { kind: 'report', lines: ['This chat’s instructions could not be read.'] },
            [],
          );
      },
    );
  }

  const opened = host.openForUser(contextSpec(origin), {
    enter: (context, row) => {
      const selected = find(row);
      if (selected === undefined || read === undefined || context.stepIndex() !== CONTEXT_STEP.list)
        return;
      detailed = selected;
      context.setContent(
        CONTEXT_STEP.detail,
        contextDetail(selected, read),
        contextDetailControls(selected),
      );
      context.goToStep(CONTEXT_STEP.detail);
    },
    control: (context, key, row) => {
      const step = context.stepIndex();
      if (
        (step !== CONTEXT_STEP.list && step !== CONTEXT_STEP.detail) ||
        loading ||
        read === undefined
      )
        return;
      if (key === 'c') {
        copyReport(context, port, 'Context', contextCopy(read));
        return;
      }
      if (turnInFlight()) return;
      if (key === 'r' && step === CONTEXT_STEP.list) {
        refresh(context, () =>
          contextPort.reload(() => {
            context.signal.throwIfAborted();
            context.close();
          }),
        );
        return;
      }
      const selected = step === CONTEXT_STEP.detail ? detailed : find(row);
      const source = selected?.entry.source;
      if (source?.kind !== 'source') return;
      if (key === 't' && selected?.mayWithdraw === true) {
        armed = source;
        context.setContent(CONTEXT_STEP.withdraw, withdrawInstructionLine(source));
        context.goToStep(CONTEXT_STEP.withdraw);
      }
      if (key === 'a' && selected?.mayApprove === true) {
        loading = true;
        startPopupWork(
          port.workOwner,
          async () => {
            try {
              await pause();
              if (context.signal.aborted) return;
              const result = await contextPort.approve(source, () => {
                context.signal.throwIfAborted();
                context.close();
              });
              if (!context.signal.aborted)
                context.notify('The file changed. Reload before approving it.');
              else if (result === 'saved') contextPort.announce?.('Instruction approval saved.');
              else if (result === 'full' || result === 'unavailable')
                contextPort.announce?.('Instruction approval could not be saved.');
            } catch (cause) {
              if (cause !== context.signal.reason) throw cause;
            } finally {
              loading = false;
            }
          },
          () => {
            if (!context.signal.aborted)
              context.notify('Instruction approval could not be completed.');
          },
        );
      }
    },
    chord: (context) => {
      const source = armed;
      armed = undefined;
      if (source === undefined || turnInFlight()) return;
      const confirmed = contextPort.withdraw(source);
      context.goToStep(CONTEXT_STEP.list);
      refresh(context);
      context.notify(
        confirmed ? 'Instruction approval withdrawn.' : 'Withdrawal could not be verified.',
      );
    },
    chordRefused: (context) => {
      armed = undefined;
      context.notify('Instruction approval remains in place.');
    },
    stepChanged: (_context, from) => {
      if (from === CONTEXT_STEP.withdraw) armed = undefined;
      if (from === CONTEXT_STEP.detail) detailed = undefined;
    },
  });
  if (opened.opened) refresh(opened.context);
  return opened;
}
