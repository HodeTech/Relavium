import { randomUUID } from 'node:crypto';
import { basename } from 'node:path';
import { titleEntry } from '../process/title-entry.js';
import { nativePath } from '../native-path.js';
import { CLI_VERSION } from '../version.js';
import { nativeDelivery, pendingRequest, type TransferProgress } from './native.js';
import { managedStage, stageRelease } from './installer.js';
import {
  cachedFailure,
  editPreferences,
  editNativePreferences,
  readNativePreferences,
  type NativeSummary,
  readPreferences,
  withInstallClaim,
  type Preferences,
} from './preferences.js';
import {
  checkRelease,
  compareReleases,
  releaseVersion,
  UpdateError,
  type Release,
} from './release.js';

const DAY = 86_400_000;
export type UpdateMode = Preferences['mode'];
type BackgroundListener = (progress?: number) => void;
export interface UpdateStatus {
  current: string;
  mode: UpdateMode;
  managed: boolean;
  available?: string;
  checkedAt?: number;
  installed?: string;
  skipped?: string;
  skippedVersions?: string[];
  source?: 'native';
  selected?: string;
  pending?: string;
  pendingAutomatic?: boolean;
  [pendingRequest]?: string;
  held?: UpdateError['reason'];
  progress?: number;
  downloaded?: string;
  downloading?: string;
  stable?: NativeSummary;
  line?: NativeSummary;
  failure?: UpdateError['reason'];
}

const errors = {
  conflict: 'Another command owns this launcher. Check your installation before retrying.',
  backup:
    'Could not verify the saved launcher. Keep the original command and check the installation guide.',
  trust: 'Could not verify signed update data. Keep using this version and retry later.',
  expired: 'Signed update data expired. Check the clock and retry later.',
  clock: 'Check your system clock before trying again. Your current version still works.',
  migration:
    'This version requires a history migration. Back up your data and review the upgrade guide.',
  launcher: 'This version needs a newer launcher. Review the installation guide.',
  withdrawn: 'This release is unavailable. Check again for an eligible version.',
  space: 'Free disk space before downloading. Your current version still works.',
  connectivity: 'Could not reach Relavium updates. Check your connection and try again.',
  permissions: 'Update access denied. Check your installation and account permissions.',
  ownership:
    'Installation or pending update changed. Reopen /update or repair the native installation.',
  review:
    'This update changes the release line. Back up your history and review /update or use relavium update --version X.Y.Z.',
  version: 'Use a published stable version such as 0.2.0. Development builds cannot self-update.',
  signature:
    'Could not verify the npm release. Check the official installation guide before retrying.',
  network: 'Could not reach the npm registry. Check your connection and try again.',
  older: 'Earlier versions may be unable to read your history. No downgrade was made.',
  installer:
    'Update did not complete. Check relavium --version, npm, disk space and SQLite support.',
  changed:
    'This launcher is not managed here or changed. Check relavium --version and use your original installation method.',
  preferences: 'Could not access update settings. Check permissions under ~/.relavium.',
  busy: 'Another installation is running. Wait for it to finish, then check again.',
  cancelled: 'Update interrupted. Check relavium --version before retrying.',
  'cancel-unconfirmed': 'Update may still be pending. Check /update before closing Relavium.',
} as const;
export function updateErrorMessage(error: unknown): string {
  return errors[
    error instanceof UpdateError ? error.reason : nativeInstallation ? 'ownership' : 'installer'
  ];
}

type UpdateStore = {
  read: () => Preferences;
  edit: (change: (before: Preferences) => Preferences) => Preferences;
  now: () => number;
};

function reserve({ read, edit, now }: UpdateStore) {
  const stamp = now();
  const due = ({ mode, attemptedAt }: Preferences) =>
    mode !== 'manual' && (attemptedAt === undefined || stamp - attemptedAt >= DAY);
  if (!due(read())) return false;
  let reserved = false;
  edit((before) => {
    if (!due(before)) return before;
    reserved = true;
    return { ...before, attemptedAt: stamp };
  });
  return reserved && read().mode !== 'manual';
}

export function createUpdates(
  ports: UpdateStore & {
    current: string;
    managed: () => boolean;
    check: (target: string, signal?: AbortSignal) => Promise<Release>;
    stage: typeof stageRelease;
    claim: typeof withInstallClaim;
  },
) {
  const { current, read, edit, check, stage, claim, now } = ports;
  let installed: string | undefined;
  const managed = () => !installed && ports.managed();
  const status = (prefs: Preferences): UpdateStatus => {
    const { latest, mode, checkedAt, skipped } = prefs;
    const available =
      latest &&
      !installed &&
      releaseVersion.safeParse(current).success &&
      ['patch', 'new-line'].includes(compareReleases(latest, current))
        ? latest
        : undefined;
    return {
      current,
      mode,
      managed: managed(),
      ...(available ? { available } : {}),
      ...(checkedAt ? { checkedAt } : {}),
      ...(installed ? { installed } : {}),
      ...(skipped ? { skipped } : {}),
    };
  };
  const readStatus = () => status(read());
  const changeMode = (mode: UpdateMode) => {
    if (mode === 'automatic' && !managed()) throw new UpdateError('changed');
    return status(edit((prev) => (prev.mode === mode ? prev : { ...prev, mode })));
  };
  const skip = (version: string) =>
    status(
      edit((prev) => {
        if (prev.latest !== version) throw new UpdateError('changed');
        return { ...prev, skipped: version };
      }),
    );

  async function fetchLatest(signal?: AbortSignal) {
    if (!releaseVersion.safeParse(current).success) throw new UpdateError('version');
    const release = await check('latest', signal);
    if (signal?.aborted) throw new UpdateError('cancelled');
    const stamp = now();
    const prefs = edit((prev) => ({
      ...prev,
      latest: release.version,
      checkedAt: stamp,
      attemptedAt: stamp,
    }));
    return { release, prefs };
  }
  const checkNow = async (signal?: AbortSignal) => status((await fetchLatest(signal)).prefs);

  async function activate(release: Release, signal?: AbortSignal, automatic = false) {
    const kind = compareReleases(release.version, current);
    if (kind === 'older') throw new UpdateError('older');
    if (kind === 'current') return readStatus();
    const authorized = () => {
      if (!managed() || signal?.aborted) return false;
      if (!automatic) return true;
      const prefs = read();
      return (
        prefs.mode === 'automatic' &&
        prefs.skipped !== release.version &&
        prefs.latest === release.version &&
        kind === 'patch'
      );
    };
    return claim(async () => {
      if (!authorized()) throw new UpdateError('changed');
      const prefs = read();
      await stage(release, signal, authorized);
      installed = release.version;
      return status(prefs);
    });
  }
  async function install(version: string, signal?: AbortSignal) {
    if (version !== 'latest' && compareReleases(version, current) === 'older')
      throw new UpdateError('older');
    if (!managed()) throw new UpdateError('changed');
    const release =
      version === 'latest' ? (await fetchLatest(signal)).release : await check(version, signal);
    if (version === 'latest' && compareReleases(release.version, current) === 'new-line')
      throw new UpdateError('review');
    return activate(release, signal);
  }
  async function background(signal?: AbortSignal): Promise<string | undefined> {
    try {
      if (signal?.aborted || !releaseVersion.safeParse(current).success || installed) return;
      if (!reserve(ports) || signal?.aborted) return;
      const { release, prefs } = await fetchLatest(signal);
      const { available } = status(prefs);
      if (!available || prefs.mode === 'manual' || prefs.skipped === available || signal?.aborted)
        return;
      if (
        prefs.mode === 'automatic' &&
        managed() &&
        compareReleases(available, current) === 'patch'
      ) {
        try {
          await activate(release, signal, true);
          return 'Relavium ' + available + ' installed. Restart when ready.';
        } catch {
          if (!signal?.aborted && read().mode === 'automatic')
            return 'Update paused. Open /update to review.';
          return;
        }
      }
      return 'Relavium ' + available + ' available · /update';
    } catch {
      // Optional checks never interrupt startup. The manual check explains errors.
      return;
    }
  }
  return { readStatus, changeMode, skip, checkNow, install, background };
}

export function isSkipped(
  state: Pick<Preferences, 'skipped' | 'skippedVersions'>,
  version: string,
) {
  return state.skipped === version || state.skippedVersions?.includes(version) === true;
}

export function holdMessage(reason: UpdateError['reason']) {
  if (reason === 'cancelled') return 'Automatic activation is blocked by your update preference.';
  if (reason === 'changed')
    return 'This update is no longer recommended or the installation changed. Check again or cancel the pending update.';
  return errors[reason];
}

// Each failure is its own event, even if another terminal records the same
// reason in the same millisecond. A retry may clear only its starting event.
function clearFailure(before: Preferences, latest: Preferences): Preferences {
  if (!before.failure || before.failure !== latest.failure || before.failureId !== latest.failureId)
    return latest;
  return { ...latest, failure: undefined, failureId: undefined };
}

export function createNativeUpdates(
  ports: UpdateStore & {
    current: string;
    delivery: ReturnType<typeof nativeDelivery>;
  },
) {
  const { current, read, edit, now, delivery } = ports;
  let transfer: { version: string; abort: AbortController; progress?: number } | undefined;
  let checking: AbortController | undefined;
  const observers = new Set<BackgroundListener>();
  function subscribe(listener: BackgroundListener) {
    observers.add(listener);
    return () => {
      observers.delete(listener);
    };
  }
  function changed(progress?: number) {
    for (const listener of observers) listener(progress);
  }
  function rememberFailure(error: unknown) {
    if (!(error instanceof UpdateError) || error.reason === 'cancelled') return;
    const parsed = cachedFailure.safeParse(error.reason);
    if (!parsed.success) return;
    try {
      edit((prev) => ({ ...prev, failure: parsed.data, failureId: randomUUID() }));
    } catch (saveError) {
      // The user must still learn of a possible pending activation if storage failed.
      if (error.reason === 'cancel-unconfirmed') throw error;
      throw saveError;
    }
  }
  function status(prefs: Preferences): UpdateStatus {
    const { mode, skipped, checkedAt, native, failure } = prefs;
    const cache = native?.running === current ? native : undefined;
    const newer = (r?: NativeSummary | null) =>
      r && ['patch', 'new-line'].includes(compareReleases(r.version, current))
        ? r.version
        : undefined;
    const available = newer(cache?.stable) ?? newer(cache?.line);
    const local = delivery.inspect(available, newer(cache?.line));
    let held = local.held;
    if (local.pending && !held) {
      if (local.pendingAutomatic && (mode !== 'automatic' || isSkipped(prefs, local.pending)))
        held = 'cancelled';
      else if (local.pendingAutomatic && cache && cache.line?.version !== local.pending)
        held = 'changed';
      else if (local.pendingAutomatic && cache?.line && cache.line.compatibility !== 'compatible')
        held = cache.line.compatibility;
    }
    // A failed check is independent of the helper's activation decision.
    // An earlier verified download can still activate from its cached metadata.
    return {
      source: 'native',
      current,
      mode,
      ...local,
      ...(held ? { held } : {}),
      ...(transfer?.progress !== undefined ? { progress: transfer.progress } : {}),
      ...(transfer ? { downloading: transfer.version } : {}),
      ...(available ? { available } : {}),
      ...(checkedAt !== undefined ? { checkedAt } : {}),
      ...(skipped ? { skipped } : {}),
      ...(prefs.skippedVersions ? { skippedVersions: prefs.skippedVersions } : {}),
      ...(cache ? { stable: cache.stable } : {}),
      ...(cache?.line ? { line: cache.line } : {}),
      ...(failure ? { failure } : {}),
    };
  }
  const readStatus = () => status(read());
  async function cancel(review: UpdateStatus, signal?: AbortSignal) {
    const { pending: version, pendingAutomatic: automatic } = review;
    const state = readStatus();
    if (
      !version ||
      automatic === undefined ||
      !state.managed ||
      state.pending !== version ||
      state.pendingAutomatic !== automatic ||
      state[pendingRequest] !== review[pendingRequest]
    )
      throw new UpdateError('ownership');
    await delivery.cancel(version, automatic, signal, review[pendingRequest]);
    return readStatus();
  }
  async function reconcile(prefs: Preferences, signal?: AbortSignal) {
    if (prefs.mode === 'manual') checking?.abort();
    if (transfer && (prefs.mode !== 'automatic' || isSkipped(prefs, transfer.version))) {
      transfer.abort.abort();
      transfer = undefined;
    }
    const state = status(prefs);
    if (
      state.pending &&
      state.pendingAutomatic &&
      (prefs.mode !== 'automatic' || isSkipped(prefs, state.pending))
    )
      return cancel(state, signal);
    return state;
  }
  async function changeMode(mode: UpdateMode, signal?: AbortSignal) {
    if (mode !== 'manual') {
      if (!readStatus().managed) throw new UpdateError('ownership');
      await delivery.verify(signal);
    }
    if (signal?.aborted) throw new UpdateError('cancelled');
    return reconcile(
      edit((prev) => (prev.mode === mode ? prev : { ...prev, mode })),
      signal,
    );
  }
  async function skip(version: string, signal?: AbortSignal) {
    const local = readStatus();
    if (signal?.aborted) throw new UpdateError('cancelled');
    return reconcile(
      edit((prev) => {
        if (
          version !== prev.native?.stable.version &&
          version !== prev.native?.line?.version &&
          !(local.pendingAutomatic && local.pending === version)
        )
          throw new UpdateError('changed');
        const skipped = new Set(prev.skippedVersions);
        if (prev.skipped) skipped.add(prev.skipped);
        skipped.add(version);
        const skippedVersions = [...skipped].filter((v) =>
          ['patch', 'new-line'].includes(compareReleases(v, current)),
        );
        return { ...prev, skipped: version, skippedVersions };
      }),
      signal,
    );
  }
  async function checkNow(signal?: AbortSignal, background = false) {
    const before = read();
    if (!status(before).managed) throw new UpdateError('ownership');
    const controller = background ? new AbortController() : undefined;
    if (controller) checking = controller;
    const lifetime = controller
      ? AbortSignal.any([controller.signal, ...(signal ? [signal] : [])])
      : signal;
    try {
      const { stable, line } = await delivery.check(
        lifetime,
        background ? () => read().mode !== 'manual' : undefined,
      );
      if (lifetime?.aborted) throw new UpdateError('cancelled');
      const stamp = now();
      return status(
        edit((prev) => ({
          ...clearFailure(before, prev),
          native: { running: current, stable, line },
          checkedAt: stamp,
          attemptedAt: stamp,
        })),
      );
    } catch (error) {
      rememberFailure(error);
      throw error;
    } finally {
      if (checking === controller) checking = undefined;
    }
  }
  async function stage(
    version: string,
    automatic: boolean,
    signal?: AbortSignal,
    report?: TransferProgress,
  ) {
    const kind = compareReleases(version, current);
    if (kind === 'older') throw new UpdateError('older');
    const authorized = () => {
      const state = readStatus();
      if (!state.managed || state.pending || (!automatic && transfer)) return false;
      return (
        !automatic ||
        (state.mode === 'automatic' &&
          !isSkipped(state, version) &&
          state.line?.version === version &&
          state.line.compatibility === 'compatible' &&
          kind === 'patch')
      );
    };
    if (!authorized()) throw new UpdateError('changed');
    const before = read();
    const active = automatic ? { version, abort: new AbortController() } : undefined;
    if (active) transfer = active;
    const lifetime = active
      ? AbortSignal.any([active.abort.signal, ...(signal ? [signal] : [])])
      : signal;
    try {
      if (active) changed();
      await delivery.stage(version, automatic, lifetime, authorized, (percent) => {
        if (lifetime?.aborted) return;
        if (transfer && active === transfer) {
          transfer.progress = percent;
          changed(percent);
        }
        report?.(percent);
      });
    } catch (error) {
      rememberFailure(error);
      throw error;
    } finally {
      if (transfer === active) transfer = undefined;
    }
    const result = readStatus();
    if (kind !== 'current' && result.pending !== version) throw new UpdateError('ownership');
    return before.failure ? status(edit((prev) => clearFailure(before, prev))) : result;
  }
  async function install(version: string, signal?: AbortSignal, report?: TransferProgress) {
    if (version !== 'latest') return stage(version, false, signal, report);
    const state = await checkNow(signal);
    if (state.pending) return state;
    if (state.line && compareReleases(state.line.version, current) === 'patch')
      return stage(state.line.version, false, signal, report);
    if (state.available) throw new UpdateError('review');
    return state;
  }
  async function background(signal?: AbortSignal): Promise<string | undefined> {
    let started = false;
    try {
      if (signal?.aborted || !releaseVersion.safeParse(current).success || !reserve(ports)) return;
      started = true;
      const state = await checkNow(signal, true);
      if (signal?.aborted || state.mode === 'manual' || state.pending) return;
      const line = state.line;
      if (
        state.mode === 'automatic' &&
        line?.compatibility === 'compatible' &&
        !isSkipped(state, line.version) &&
        compareReleases(line.version, current) === 'patch'
      ) {
        const result = await stage(line.version, true, signal);
        if (result.held) return 'Update on hold. Open /update to review.';
        return 'Relavium ' + line.version + ' ready for next start · /update';
      }
      const available = [state.available, line?.version].find(
        (v) =>
          v && !isSkipped(state, v) && ['patch', 'new-line'].includes(compareReleases(v, current)),
      );
      if (available) return 'Relavium ' + available + ' available · /update';
    } catch (error) {
      if (error instanceof UpdateError && error.reason === 'cancelled') return;
      if (error instanceof UpdateError && error.reason === 'cancel-unconfirmed')
        return errors[error.reason];
      if (!signal?.aborted) {
        try {
          if (read().mode !== 'manual') return 'Update paused. Open /update to review.';
        } catch {
          // An unreadable preference file cannot authorize a notice.
          return;
        }
      }
    } finally {
      if (started) changed();
    }
    return;
  }
  return { readStatus, changeMode, skip, checkNow, install, background, cancel, subscribe };
}

// Bind the source once. A missing or damaged paired installation must never
// pick up a previous npm installation's grant, even if the files disappear.
export const nativeInstallation =
  !!nativePath() ||
  /^Relavium(?:\.exe)?$/iu.test(basename(process.execPath)) ||
  /[\\/]relavium(?:-native)?[\\/]versions[\\/][^\\/]+[\\/]node_modules[\\/]relavium[\\/]dist[\\/]index\.js$/iu.test(
    titleEntry() ?? '',
  );
const nativeService = nativeInstallation
  ? createNativeUpdates({
      current: CLI_VERSION,
      read: readNativePreferences,
      edit: editNativePreferences,
      delivery: nativeDelivery(CLI_VERSION),
      now: Date.now,
    })
  : undefined;
const service =
  nativeService ??
  createUpdates({
    current: CLI_VERSION,
    managed: () => managedStage() !== undefined,
    read: readPreferences,
    edit: editPreferences,
    check: checkRelease,
    stage: stageRelease,
    claim: withInstallClaim,
    now: Date.now,
  });

export function subscribeBackgroundUpdates(listener: BackgroundListener) {
  return nativeService?.subscribe(listener);
}

export async function cancelUpdate(review: UpdateStatus, signal?: AbortSignal) {
  if (!nativeService) throw new UpdateError('changed');
  return nativeService.cancel(review, signal);
}
export function setUpdateMode(mode: UpdateMode, signal?: AbortSignal) {
  return service.changeMode(mode, signal);
}
export function skipUpdate(version: string, signal?: AbortSignal) {
  return service.skip(version, signal);
}

export function installUpdate(version: string, signal?: AbortSignal, report?: TransferProgress) {
  return service.install(version, signal, report);
}
export const {
  readStatus: readUpdateStatus,
  checkNow: checkForUpdate,
  background: runBackgroundUpdate,
} = service;
