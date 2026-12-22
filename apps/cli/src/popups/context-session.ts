import type { InstructionSubject } from '../instructions/discover.js';
import { confirmInstructionInPopup } from './instruction-confirmation.js';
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
  contextSectionDetail,
  contextSpec,
  managedContextControls,
  managedContextDetails,
  withdrawInstructionLine,
  withdrawalNotice,
  withdrawalRefused,
} from './context-popup.js';
import {
  approvalWriteNotice,
  type ContextPort,
  type ContextReading,
  type ContextRow,
  type ManagedContextRow,
} from './context-port.js';
import type { PopupListRow } from './frame-model.js';
import { copyReport } from './popup-copy.js';
import type { PopupContext, PopupOpenResult } from './popup-host.js';
import { macrotask, popupFailure, startPopupWork } from './popup-work.js';
import type { ReportOpenRequest } from './report-port.js';

export function openContextPopup(
  request: ReportOpenRequest,
  contextPort: ContextPort,
): PopupOpenResult {
  const { host, port, origin, turnInFlight } = request;
  const pause = request.yieldToLoop ?? macrotask;
  let read: ContextReading | undefined;
  let detailed: ContextRow | undefined;
  let managed: ManagedContextRow | undefined;
  let armed: { source: InstructionSubject; ids: readonly string[] } | undefined;
  let loading = false;
  const find = (row: PopupListRow | undefined): ContextRow | undefined =>
    row === undefined ? undefined : read?.rows[Number(row.id)];
  const findManaged = (row: PopupListRow | undefined): ManagedContextRow | undefined =>
    row?.id.startsWith('managed-') === true ? read?.managed?.[Number(row.id.slice(8))] : undefined;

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
          } catch (cause) {
            if (!context.signal.aborted) popupFailure(cause);
            readFailed(context);
            return;
          }
          if (context.signal.aborted) return;
          read = value;
          const content = contextList(value);
          context.setContent(
            CONTEXT_STEP.list,
            content,
            value.memoryOff === true ? [] : CONTEXT_CONTROLS,
            content.kind === 'list' ? 'details' : false,
          );
        } catch (cause) {
          if (cause !== context.signal.reason) throw cause;
        } finally {
          loading = false;
        }
      },
      (cause) => {
        if (!context.signal.aborted) popupFailure(cause);
        readFailed(context);
      },
    );
  }

  const opened = host.openForUser(contextSpec(origin), {
    enter: (context, row) => {
      if (read === undefined || context.stepIndex() !== CONTEXT_STEP.list) return;
      const item = findManaged(row);
      if (item !== undefined) {
        managed = item;
        context.setContent(
          CONTEXT_STEP.detail,
          managedContextDetails(item, read),
          managedContextControls(item),
        );
        context.goToStep(CONTEXT_STEP.detail);
        return;
      }
      if (row?.id === CONTEXT_ENVIRONMENT && read.environment !== undefined) {
        context.setContent(
          CONTEXT_STEP.detail,
          contextEnvironmentDetails(read.environment),
          contextDetailControls(),
        );
        context.goToStep(CONTEXT_STEP.detail);
        return;
      }
      const extra = row && contextSectionDetail(read, row.id);
      if (extra) {
        context.setContent(
          CONTEXT_STEP.detail,
          extra,
          read.memoryOff ? [] : contextDetailControls(),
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
      const active = step === CONTEXT_STEP.detail ? managed : findManaged(row);
      if (key === 't' && active?.mayWithdraw === true) {
        armed = { source: active.source, ids: active.withdrawalIds ?? [] };
        context.setContent(CONTEXT_STEP.withdraw, withdrawInstructionLine(armed.source));
        context.goToStep(CONTEXT_STEP.withdraw);
        return;
      }
      const selected = active?.automatic ?? (step === CONTEXT_STEP.detail ? detailed : find(row));
      const source = selected?.entry.source;
      if (source?.kind !== 'source') return;
      if (key === 't' && selected?.mayWithdraw === true) {
        armed = { source, ids: selected.withdrawalIds ?? [] };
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
              result = await contextPort.approve(
                source,
                confirmInstructionInPopup(context, turnInFlight, (consent) =>
                  contextApprovalSpec(
                    consent,
                    origin,
                    source.layer === 'skill' || source.layer === 'rule',
                  ),
                ),
                context.signal,
              );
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
              context.notify(approvalWriteNotice(result));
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
      const review = armed;
      armed = undefined;
      if (review === undefined || turnInFlight()) return;
      const confirmed = contextPort.withdraw(review.source, review.ids);
      context.goToStep(CONTEXT_STEP.list);
      refresh(context, undefined, false);
      context.notify(withdrawalNotice(confirmed));
    },
    chordRefused: (context, reason) => {
      armed = undefined;
      context.notify(withdrawalRefused(reason));
    },
    stepChanged: (_context, from) => {
      if (from === CONTEXT_STEP.withdraw) armed = undefined;
      if (from === CONTEXT_STEP.detail) {
        detailed = undefined;
        managed = undefined;
      }
    },
  });
  if (opened.opened) refresh(opened.context);
  return opened;
}
