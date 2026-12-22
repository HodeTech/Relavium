import { createProviderObservationStore, type Db, type EgressWorkOptions } from '@relavium/db';

import { accountCheck } from './account-checks.js';
import { ProviderRouteAdmissionError, type AdmittedProviderRoute } from './approved-route.js';
import { discoverApprovedProviderModels, type RouteDiscovery } from './route-discovery.js';

interface RefreshJob {
  readonly controller: AbortController;
  readonly assertSnapshot: AdmittedProviderRoute['assertSnapshot'];
  readonly checkedAt: number;
  readonly start: number;
  readonly result: Promise<RouteDiscovery>;
  waiters: number;
  saved?: boolean;
}

// DB lifetime bounds sharing to this host's registry. Independent processes coordinate
// through the durable sequence. Every approved route has one listing/coverage domain.
const pending = new WeakMap<Db, Map<string, RefreshJob>>();

async function waitForRefresh(job: RefreshJob, signal: AbortSignal): Promise<RouteDiscovery> {
  job.waiters++;
  let stop: (() => void) | undefined;
  const cancelled = new Promise<RouteDiscovery>((resolve) => {
    stop = () => {
      if (job.waiters === 1) job.controller.abort();
      resolve({ kind: 'failed', reason: 'cancelled', models: [] });
    };
    signal.addEventListener('abort', stop, { once: true });
    if (signal.aborted) stop();
  });
  try {
    return await Promise.race([job.result, cancelled]);
  } finally {
    if (stop !== undefined) signal.removeEventListener('abort', stop);
    job.waiters--;
    if (job.waiters === 0 && signal.aborted) {
      job.controller.abort();
      // The last cancelled waiter owns draining the underlying work before DB teardown.
      await Promise.allSettled([job.result]);
    }
  }
}

/** Join an approved account read. Each waiter rechecks its own admission before use. */
export async function refreshReviewedProviderModels(
  db: Db,
  connection: AdmittedProviderRoute,
  now: () => number,
  signal: AbortSignal,
  {
    work,
    assertAdmitting,
    foreground = true,
    beforeListing,
  }: {
    readonly work?: EgressWorkOptions | undefined;
    readonly assertAdmitting?: (() => void) | undefined;
    readonly foreground?: boolean;
    readonly beforeListing?: (() => void) | undefined;
  } = {},
) {
  signal.throwIfAborted();
  if (connection.operation !== 'discover')
    throw new ProviderRouteAdmissionError('operation_refused');
  if (connection.credentialSource === 'environment') {
    const result = await accountCheck(db, signal, foreground, () =>
      discoverApprovedProviderModels(connection, signal, work, beforeListing),
    );
    assertAdmitting?.();
    connection.assertCurrent(signal);
    return { result, saved: false, superseded: false };
  }
  const key = {
    providerUuid: connection.providerUuid,
    routeId: connection.route.route,
    approvalRevision: connection.approvalRevision,
    bindingRevision: connection.keyBindingRevision ?? 0,
  };
  const id = JSON.stringify([
    key,
    connection.routeKey,
    connection.definitionSha256,
    connection.credentialSource,
  ]);
  const jobs = pending.get(db) ?? new Map<string, RefreshJob>();
  pending.set(db, jobs);
  const store = createProviderObservationStore(db);
  const current = jobs.get(id);
  let job: RefreshJob;
  if (current === undefined || current.controller.signal.aborted) {
    store.assertAvailable();
    const controller = new AbortController();
    const start = store.start(key, (tx) => connection.assertSnapshot(tx, signal));
    job = {
      controller,
      assertSnapshot: connection.assertSnapshot,
      checkedAt: now(),
      start,
      waiters: 0,
      result: accountCheck(db, controller.signal, foreground, () =>
        discoverApprovedProviderModels(connection, controller.signal, work, beforeListing),
      ),
    };
    jobs.set(id, job);
  } else {
    connection.assertCurrent(signal);
    job = current;
  }
  try {
    const result = await waitForRefresh(job, signal);
    signal.throwIfAborted();
    assertAdmitting?.();
    connection.assertCurrent(signal);
    if (
      result.kind === 'failed' &&
      (result.reason === 'unsafe_native_diagnostics' ||
        result.reason === 'route_changed' ||
        result.reason === 'route_withdrawn' ||
        result.reason === 'cancelled')
    )
      return { result, saved: false, superseded: false };
    job.saved ??=
      store.record(
        key,
        {
          start: job.start,
          checkedAt: job.checkedAt,
          finishedAt: Math.max(job.checkedAt, now()),
          status: result.kind,
          ...('reason' in result ? { reason: result.reason } : {}),
          models: result.kind === 'unsupported' ? [] : result.models,
        },
        (tx) => {
          // A joined waiter cannot revive a request from a retired lifecycle.
          job.assertSnapshot(tx, signal);
          if (job.assertSnapshot !== connection.assertSnapshot)
            connection.assertSnapshot(tx, signal);
        },
      ) === 'stored';
    return { result, saved: job.saved, superseded: !job.saved };
  } finally {
    if (job.waiters === 0 && jobs.get(id) === job) jobs.delete(id);
  }
}
