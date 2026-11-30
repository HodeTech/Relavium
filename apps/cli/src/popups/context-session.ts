import type { InstructionSource } from '../instructions/discover.js';
import type { InstructionConsentDelegate } from '../instructions/loader.js';
import {
  CONTEXT_CONTROLS,
  CONTEXT_ENVIRONMENT,
  CONTEXT_LOADING,
  CONTEXT_RETRY,
  CONTEXT_STEP,
  contextCopy,
  contextApprovalSpec,
  contextDetail,
  contextDetailControls,
  contextEnvironmentDetails,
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

  function readFailed(context: PopupContext): void {
    if (!context.signal.aborted)
      context.setContent(
        CONTEXT_STEP.list,
        { kind: 'report', lines: ['This chat’s instructions could not be read.'] },
        CONTEXT_RETRY,
      );
  }

  function refresh(context: PopupContext, action?: () => Promise<void>, showLoading = true): void {
    if (loading) return;
    loading = true;
    read = undefined;
    if (showLoading) context.setContent(CONTEXT_STEP.list, CONTEXT_LOADING, []);
    startPopupWork(
      port.workOwner,
      async () => {
        try {
          await pause();
          if (context.signal.aborted) return;
          let value: ContextReading;
          try {
            await action?.();
            if (context.signal.aborted) return;
            value = await contextPort.read();
          } catch {
            readFailed(context);
            return;
          }
          if (context.signal.aborted) return;
          read = value;
          context.setContent(
            CONTEXT_STEP.list,
            contextList(value),
            value.memoryOff === true ? [] : CONTEXT_CONTROLS,
            value.rows.length === 0 && value.environment === undefined ? false : 'details',
          );
        } catch (cause) {
          if (cause !== context.signal.reason) throw cause;
        } finally {
          loading = false;
        }
      },
      () => readFailed(context),
    );
  }

  function confirmIn(parent: PopupContext): InstructionConsentDelegate {
    return (consent, signal) =>
      new Promise<'approve' | 'skip'>((resolve) => {
        const spec = contextApprovalSpec(consent, origin);
        if (spec === undefined || signal.aborted) {
          resolve('skip');
          return;
        }
        let answer: 'approve' | 'skip' = 'skip';
        const child = parent.openChild(spec, {
          enter: (context) => {
            const step = context.stepIndex();
            if (step !== undefined) context.goToStep(step + 1);
          },
          chord: (context) => {
            if (!signal.aborted && !turnInFlight()) answer = 'approve';
            context.close();
          },
          chordDenied: (context) => context.close(),
          closed: () => {
            signal.removeEventListener('abort', close);
            resolve(answer);
          },
        });
        function close(): void {
          if (child.opened) child.context.close();
        }
        if (!child.opened) resolve('skip');
        else if (signal.aborted) close();
        else signal.addEventListener('abort', close, { once: true });
      });
  }

  const opened = host.openForUser(contextSpec(origin), {
    enter: (context, row) => {
      if (read === undefined || context.stepIndex() !== CONTEXT_STEP.list) return;
      if (row?.id === CONTEXT_ENVIRONMENT && read.environment !== undefined) {
        context.setContent(
          CONTEXT_STEP.detail,
          contextEnvironmentDetails(read.environment),
          contextDetailControls(),
        );
        context.goToStep(CONTEXT_STEP.detail);
        return;
      }
      const selected = find(row);
      if (selected === undefined) return;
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
      if ((step !== CONTEXT_STEP.list && step !== CONTEXT_STEP.detail) || loading) return;
      if (key === 'c') {
        if (read !== undefined) copyReport(context, port, 'Context', contextCopy(read));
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
            let result: Awaited<ReturnType<ContextPort['approve']>> | undefined;
            try {
              await pause();
              if (context.signal.aborted) return;
              result = await contextPort.approve(source, confirmIn(context), context.signal);
            } catch (cause) {
              if (cause !== context.signal.reason) throw cause;
            } finally {
              loading = false;
            }
            if (context.signal.aborted) return;
            if (result === 'saved') {
              context.goToStep(CONTEXT_STEP.list);
              refresh(context, undefined, false);
              context.notify('Instruction approval saved.');
            } else if (result === 'stale') {
              context.notify('The file changed. Reload before approving it.');
            } else if (result === 'full' || result === 'unavailable') {
              context.notify('Instruction approval could not be saved.');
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
      refresh(context, undefined, false);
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
