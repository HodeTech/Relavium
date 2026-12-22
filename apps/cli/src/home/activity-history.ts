/**
 * Merge the session's bounded activity journal into a chat's live `/activity` views. The live delegation
 * host and inline store are process-local; a resumed chat still has the settled summaries this helper adds,
 * marked read-only so the sheet never offers a stop or a chat flow for work from a previous process.
 */
import type { InlineWorkflowActivityView } from '../chat/inline-activity.js';
import { SESSION_ACTIVITY_LIMIT, type SessionActivityRecord } from '@relavium/db';
import { ACTIVITY_LIMIT_NOTE, type RestoredSessionActivity } from '../chat/session-activity.js';
import type { HostedActivityDelegations, HostedActivityHistory } from './hosted-activity.js';

export interface ActivityWithHistory {
  readonly delegations: HostedActivityDelegations;
  readonly inline?: InlineWorkflowActivityView;
  readonly history: HostedActivityHistory;
  readonly retain: (rows: readonly SessionActivityRecord[]) => void;
}

export function activityWithHistory(
  delegations: HostedActivityDelegations | undefined,
  inline: InlineWorkflowActivityView | undefined,
  restored: RestoredSessionActivity,
): ActivityWithHistory | undefined {
  const operator = delegations?.operator;
  const liveWorkers = (): readonly import('@relavium/shared').DelegationSnapshot[] =>
    operator?.snapshot().workers ?? delegations?.list() ?? [];
  const current = (id: string) =>
    operator === undefined
      ? liveWorkers().some((worker) => worker.id === id)
      : operator.worker(id) !== undefined;
  const liveInline = inline?.list() ?? [];
  const historyWorkers = restored.workers.filter((worker) => !current(worker.id));
  const earlierIds = new Set(historyWorkers.map((worker) => worker.id));
  const historyInline = restored.inline.filter(
    (run) => !liveInline.some((live) => live.id === run.id),
  );
  if (
    delegations === undefined &&
    inline === undefined &&
    historyWorkers.length === 0 &&
    historyInline.length === 0 &&
    restored.note === undefined
  )
    return undefined;

  const workerEvidence = new Map(restored.workerEvidence);
  const retireWorker = (id: string): void => {
    earlierIds.delete(id);
    workerEvidence.delete(id);
  };
  for (const id of workerEvidence.keys()) if (!earlierIds.has(id)) retireWorker(id);
  const mergedDelegations: HostedActivityDelegations = {
    ...(operator === undefined ? {} : { operator }),
    list: () => {
      const live = liveWorkers();
      for (const worker of live) retireWorker(worker.id);
      if (operator) {
        // A current id on another page must not reappear as a historical one.
        for (const id of earlierIds) if (operator.worker(id)) retireWorker(id);
      }
      return [...live, ...historyWorkers.filter((worker) => earlierIds.has(worker.id))];
    },
    result: (id) => {
      const live = operator?.result(id) ?? delegations?.result(id);
      if (live?.status === 'ok') return live;
      const worker =
        earlierIds.has(id) && !current(id)
          ? historyWorkers.find((entry) => entry.id === id)
          : undefined;
      if (worker === undefined)
        return live ?? { status: 'refused', reason: `No delegated worker has id '${id}'.` };
      const result = restored.workerResults.get(id);
      return {
        status: 'ok',
        worker,
        ...(result === undefined ? {} : { result }),
        ...(workerEvidence.get(id)?.truncated ? { truncated: true } : {}),
      };
    },
    transcript: (id) =>
      operator !== undefined
        ? operator.transcript(id)
        : current(id)
          ? delegations?.transcript?.(id)
          : undefined,
    stop: (id) => {
      if (!operator) return current(id) && delegations?.stop(id) === true;
      // A lead requires the inspector's explicit confirmation.
      if (operator.worker(id)?.descendants.current) return false;
      const preview = operator.previewStop(id);
      return preview?.activeDescendants === 0 && operator.confirmStop(preview) === 'requested';
    },
  };
  const earlierRuns = new Set(historyInline.map((run) => run.id));
  const historyDisplays = new Set<() => void>();
  const mergedInline: InlineWorkflowActivityView | undefined =
    inline === undefined && historyInline.length === 0 && !historyWorkers.length && !restored.note
      ? undefined
      : {
          ...(inline?.projectUsage ? { projectUsage: inline.projectUsage } : {}),
          ...(inline?.actions ? { actions: inline.actions } : {}),
          ...(inline?.liveCount ? { liveCount: inline.liveCount } : {}),
          ...(inline?.omitted ? { omitted: inline.omitted } : {}),
          subscribe: (listener) => {
            historyDisplays.add(listener);
            const detach = inline?.subscribe?.(listener) ?? inline?.observe?.(listener);
            return () => {
              historyDisplays.delete(listener);
              detach?.();
            };
          },
          ...(inline?.observe === undefined ? {} : { observe: inline.observe }),
          list: () => {
            const live = inline?.list() ?? [];
            for (const run of live) earlierRuns.delete(run.id);
            return [...live, ...historyInline.filter((run) => earlierRuns.has(run.id))];
          },
          detail: (id) =>
            inline?.detail(id) ??
            (earlierRuns.has(id) ? historyInline.find((run) => run.id === id) : undefined),
          stop: (id) =>
            inline?.list().some((run) => run.id === id) === true
              ? (inline.stop(id) ?? false)
              : false,
        };
  const history = {
    workers: earlierIds,
    earlier: historyWorkers,
    ...(restored.note === undefined ? {} : { note: restored.note }),
    workerEvidence,
    inline: earlierRuns,
  };
  return {
    delegations: mergedDelegations,
    ...(mergedInline === undefined ? {} : { inline: mergedInline }),
    history,
    retain(rows) {
      // Observe the committed prune, including equal creation times. Do not
      // move newly settled live workers into Earlier when they leave the dock.
      const previousWorkers = history.earlier.length;
      const previousNote = history.note;
      for (const id of earlierIds) {
        if (rows.some((row) => row.kind === 'worker' && row.refId === id)) continue;
        retireWorker(id);
      }
      history.earlier = history.earlier.filter((worker) => earlierIds.has(worker.id));
      const previousRuns = earlierRuns.size;
      for (const id of earlierRuns)
        if (!rows.some((row) => row.kind === 'inline_workflow' && row.refId === id))
          earlierRuns.delete(id);
      if (rows.length === SESSION_ACTIVITY_LIMIT && !history.note?.includes(ACTIVITY_LIMIT_NOTE))
        history.note = [history.note, ACTIVITY_LIMIT_NOTE].filter(Boolean).join(' ');
      if (
        previousRuns !== earlierRuns.size ||
        previousWorkers !== history.earlier.length ||
        previousNote !== history.note
      )
        for (const display of historyDisplays) {
          try {
            display();
          } catch {
            // A display fault cannot make a committed prune appear to have failed.
          }
        }
    },
  };
}
