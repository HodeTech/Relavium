/**
 * Merge the session's bounded activity journal into a chat's live `/activity` views. The live delegation
 * host and inline store are process-local; a resumed chat still has the settled summaries this helper adds,
 * marked read-only so the sheet never offers a stop or a chat flow for work from a previous process.
 */
import type { InlineWorkflowActivityView } from '../chat/inline-activity.js';
import type { RestoredSessionActivity } from '../chat/session-activity.js';
import type { HostedActivityDelegations, HostedActivityHistory } from './hosted-activity.js';

export interface ActivityWithHistory {
  readonly delegations: HostedActivityDelegations;
  readonly inline?: InlineWorkflowActivityView;
  readonly history: HostedActivityHistory;
}

export function activityWithHistory(
  delegations: HostedActivityDelegations | undefined,
  inline: InlineWorkflowActivityView | undefined,
  restored: RestoredSessionActivity,
): ActivityWithHistory | undefined {
  const liveWorkers = delegations?.list() ?? [];
  const liveInline = inline?.list() ?? [];
  const historyWorkers = restored.workers.filter(
    (worker) => !liveWorkers.some((live) => live.id === worker.id),
  );
  const historyInline = restored.inline.filter(
    (run) => !liveInline.some((live) => live.id === run.id),
  );
  if (
    delegations === undefined &&
    inline === undefined &&
    historyWorkers.length === 0 &&
    historyInline.length === 0
  )
    return undefined;

  const mergedDelegations: HostedActivityDelegations = {
    list: () => [
      ...(delegations?.list() ?? []),
      ...restored.workers.filter(
        (worker) => !(delegations?.list() ?? []).some((live) => live.id === worker.id),
      ),
    ],
    result: (id) => {
      const live = delegations?.result(id);
      if (live?.status === 'ok') return live;
      const worker = restored.workers.find((entry) => entry.id === id);
      if (worker === undefined)
        return live ?? { status: 'refused', reason: `No delegated worker has id '${id}'.` };
      const result = restored.workerResults.get(id);
      return { status: 'ok', worker, ...(result === undefined ? {} : { result }) };
    },
    transcript: (id) =>
      delegations?.list().some((worker) => worker.id === id) === true
        ? delegations.transcript?.(id)
        : undefined,
    stop: (id) =>
      delegations?.list().some((worker) => worker.id === id) === true
        ? (delegations.stop(id) ?? false)
        : false,
  };
  const mergedInline: InlineWorkflowActivityView | undefined =
    inline === undefined && historyInline.length === 0
      ? undefined
      : {
          list: () => [...(inline?.list() ?? []), ...historyInline],
          detail: (id) => inline?.detail(id) ?? historyInline.find((run) => run.id === id),
          stop: (id) =>
            inline?.list().some((run) => run.id === id) === true
              ? (inline.stop(id) ?? false)
              : false,
        };
  return {
    delegations: mergedDelegations,
    ...(mergedInline === undefined ? {} : { inline: mergedInline }),
    history: {
      workers: new Set(historyWorkers.map((worker) => worker.id)),
      inline: new Set(historyInline.map((run) => run.id)),
    },
  };
}
