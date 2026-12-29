import { randomUUID } from 'node:crypto';
import { titleEntry } from '../process/title-entry.js';
import { nativePath } from '../native-path.js';
import { CLI_VERSION } from '../version.js';
import {
  nativeDelivery,
  pendingRequest,
  type NativeState,
  type TransferProgress,
} from './native.js';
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
function backgroundObservers() {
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
  return { subscribe, changed };
}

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
    'This version requires a history migration. Back up your data and check the upgrade instructions at https://github.com/HodeTech/Relavium/releases.',
  launcher:
    'This version needs a newer launcher. Check for a verified native installer at https://relavium.ai.',
  withdrawn: 'This release is unavailable. Check again for an eligible version.',
  space: 'Free disk space before downloading. Your current version still works.',
  connectivity: 'Could not reach Relavium updates. Check your connection and try again.',
  permissions: 'Update access denied. Check your installation and account permissions.',
  ownership:
    'Check the installation or pending update in /update. Use a verified helper to run maintain verify before repair.',
  restart: 'The selected version changed. Close Relavium and start it again.',
  pending: 'A different version is pending. Open /update in Relavium to review or cancel it first.',
  'preference-changed': 'Update preferences changed. Review them again before saving.',
  review:
    'This update changes the release line. Back up your history and review /update or use relavium update --version X.Y.Z.',
  version: 'Use a published stable version such as 0.2.0. Development builds cannot self-update.',
  'not-found': 'The requested release was not found on npm. Check its version and try again.',
  signature:
    'Could not verify the npm release. Check the official installation guide before retrying.',
  network: 'Could not reach the npm registry. Check your connection and try again.',
  older: 'Earlier versions may be unable to read your history. No downgrade was made.',
  installer:
    'Update did not complete. Check relavium --version, npm, disk space and SQLite support.',
  changed:
    'This launcher is not managed here or changed. Check relavium --version and use your original installation method.',
  preferences: 'Could not access update settings. Check permissions under ~/.relavium.',
  'invalid-preferences':
    'Update settings are invalid. Check the update preferences file under ~/.relavium.',
  busy: 'Another update is in progress. Wait for it to finish, then try again.',
  cancelled: 'Update interrupted. Check relavium --version before retrying.',
  'cancel-unconfirmed': 'Update may still be pending. Check /update first.',
} as const;
export function updateErrorMessage(error: unknown): string {
  if (error instanceof UpdateError) return errors[error.reason];
  return nativeInstallation ? errors.ownership : errors.installer;
}

type UpdateStore = {
  read: () => Preferences;
  edit: (change: (before: Preferences) => Preferences) => Preferences;
  now: () => number;
};

function rememberFailure(edit: UpdateStore['edit'], error: unknown) {
  if (!(error instanceof UpdateError) || error.reason === 'cancelled') return;
  const parsed = cachedFailure.safeParse(error.reason);
  if (!parsed.success) return;
  try {
    edit((prev) => ({ ...prev, failure: parsed.data, failureId: randomUUID() }));
  } catch (saveError) {
    // Preserve a possible pending activation even if the cache could not be saved.
    if (error.reason === 'cancel-unconfirmed') throw error;
    throw saveError;
  }
}

function backgroundFailure(error: unknown, read: UpdateStore['read'], signal?: AbortSignal) {
  if (error instanceof UpdateError && error.reason === 'cancel-unconfirmed')
    return errors[error.reason];
  if (signal?.aborted || (error instanceof UpdateError && error.reason === 'cancelled')) return;
  try {
    if (read().mode === 'manual') return;
  } catch {
    // An unreadable preference file cannot authorize a notice.
    return;
  }
  // Reserve space for the action even on the narrowest supported popup.
  const notices: Partial<Record<UpdateError['reason'], string>> = {
    clock: 'Check the system clock',
    expired: 'Signed update data expired',
    connectivity: 'Could not reach Relavium updates',
    network: 'Could not reach npm',
    space: 'Free disk space to update',
    permissions: 'Check installation permissions',
    ownership: 'Verify or repair the installation',
    restart: 'Restart to use the selected version',
    trust: 'Could not verify signed update data',
    signature: 'Could not verify the npm release',
    busy: 'Another update is in progress',
  };
  return (
    ((error instanceof UpdateError ? notices[error.reason] : undefined) ?? 'Update failed') +
    ' · /update'
  );
}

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
  const { subscribe, changed } = backgroundObservers();
  let installed: string | undefined;
  const managed = () => !installed && ports.managed();
  const status = (prefs: Preferences): UpdateStatus => {
    const { latest, mode, checkedAt, skipped, failure } = prefs;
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
      ...(checkedAt !== undefined ? { checkedAt } : {}),
      ...(failure ? { failure } : {}),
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

  async function fetchRelease(version: string, signal?: AbortSignal) {
    if (!releaseVersion.safeParse(current).success) throw new UpdateError('version');
    const before = read();
    let release: Release;
    try {
      release = await check(version, signal);
      if (signal?.aborted) throw new UpdateError('cancelled');
    } catch (error) {
      rememberFailure(edit, error);
      throw error;
    }
    if (version !== 'latest') return { release, prefs: before, before };
    const stamp = now();
    const prefs = edit((prev) => ({
      ...clearFailure(before, prev),
      latest: release.version,
      checkedAt: stamp,
      attemptedAt: stamp,
    }));
    return { release, prefs, before };
  }
  const checkNow = async (signal?: AbortSignal) =>
    status((await fetchRelease('latest', signal)).prefs);

  async function activate(
    release: Release,
    before: Preferences,
    signal?: AbortSignal,
    automatic = false,
  ) {
    const kind = compareReleases(release.version, current);
    if (kind === 'older') throw new UpdateError('older');
    const success = () => {
      const latest = read();
      // A latest-version check already cleared its own failure. Avoid taking
      // another preferences claim or clearing an unrelated, newer event.
      if (clearFailure(before, latest) === latest) return status(latest);
      return status(edit((prev) => clearFailure(before, prev)));
    };
    if (kind === 'current') return success();
    let preferenceChanged = false;
    const authorized = () => {
      if (!managed() || signal?.aborted) return false;
      if (!automatic) return true;
      const prefs = read();
      preferenceChanged =
        prefs.mode !== 'automatic' ||
        prefs.skipped === release.version ||
        prefs.latest !== release.version;
      return !preferenceChanged && kind === 'patch';
    };
    try {
      await claim(async () => {
        if (!authorized()) throw new UpdateError('changed');
        await stage(release, signal, authorized);
        installed = release.version;
      });
    } catch (error) {
      if (preferenceChanged && error instanceof UpdateError && error.reason === 'changed')
        throw new UpdateError('cancelled');
      rememberFailure(edit, error);
      throw error;
    }
    try {
      return success();
    } catch (error) {
      // The child already confirmed an atomic switch. A busy or inaccessible
      // cache cannot change that outcome. Never use the fallback for consent.
      if (!(error instanceof UpdateError)) throw error;
      return status(clearFailure(before, before));
    }
  }
  async function install(version: string, signal?: AbortSignal) {
    if (version !== 'latest' && compareReleases(version, current) === 'older')
      throw new UpdateError('older');
    if (!managed()) throw new UpdateError('changed');
    const { release, before } = await fetchRelease(version, signal);
    if (version === 'latest' && compareReleases(release.version, current) === 'new-line')
      throw new UpdateError('review');
    return activate(release, before, signal);
  }
  async function background(signal?: AbortSignal): Promise<string | undefined> {
    let started = false;
    try {
      if (signal?.aborted || !releaseVersion.safeParse(current).success || installed) return;
      if (!reserve(ports) || signal?.aborted) return;
      started = true;
      const { release, prefs, before } = await fetchRelease('latest', signal);
      const { available } = status(prefs);
      if (!available || prefs.mode === 'manual' || prefs.skipped === available || signal?.aborted)
        return;
      if (
        prefs.mode === 'automatic' &&
        managed() &&
        compareReleases(available, current) === 'patch'
      ) {
        await activate(release, before, signal, true);
        return 'Relavium ' + available + ' installed. Restart when ready.';
      }
      return 'Relavium ' + available + ' available · /update';
    } catch (error) {
      return backgroundFailure(error, read, signal);
    } finally {
      if (started) changed();
    }
  }
  return { readStatus, changeMode, skip, checkNow, install, background, subscribe };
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

// Closing stdin requests cancellation. Only the helper's exit releases its
// writer lock, so foreground work waits for the interrupted operation.
function operation(signal?: AbortSignal) {
  const controller = new AbortController();
  let finish!: () => void;
  const done = new Promise<void>((resolve) => {
    finish = resolve;
  });
  const lifetime = signal ? AbortSignal.any([controller.signal, signal]) : controller.signal;
  return {
    lifetime,
    finish,
    stop: () => {
      controller.abort();
      return done;
    },
  };
}

function activationHold(local: NativeState, prefs: Preferences, cache: Preferences['native']) {
  if (local.held || !local.pending || !local.pendingAutomatic) return local.held;
  if (prefs.mode !== 'automatic' || isSkipped(prefs, local.pending)) return 'cancelled';
  if (cache && cache.line?.version !== local.pending) return 'changed';
  if (cache?.line && cache.line.compatibility !== 'compatible') return cache.line.compatibility;
  return undefined;
}

export function createNativeUpdates(
  ports: UpdateStore & {
    current: string;
    delivery: ReturnType<typeof nativeDelivery>;
  },
) {
  const { current, read, edit, now, delivery } = ports;
  let foreground = 0;
  let checking: ReturnType<typeof operation> | undefined;
  let transfer: (ReturnType<typeof operation> & { version: string; progress?: number }) | undefined;
  async function prioritize(run: () => Promise<UpdateStatus>, signal?: AbortSignal) {
    foreground++;
    try {
      if (checking) await checking.stop();
      if (signal?.aborted) throw new UpdateError('cancelled');
      return await run();
    } finally {
      foreground--;
    }
  }
  const { subscribe, changed } = backgroundObservers();
  function requireManaged(state: UpdateStatus) {
    if (!state.managed)
      throw new UpdateError(state.selected && state.selected !== current ? 'restart' : 'ownership');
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
    const held = activationHold(local, prefs, cache);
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
  async function cancelReviewed(review: UpdateStatus, signal?: AbortSignal) {
    const { pending: version, pendingAutomatic: automatic } = review;
    const state = readStatus();
    if (version && automatic !== undefined && state.managed && !state.pending) return state;
    if (
      !version ||
      automatic === undefined ||
      !state.managed ||
      state.pending !== version ||
      state.pendingAutomatic !== automatic ||
      state[pendingRequest] !== review[pendingRequest]
    )
      throw new UpdateError('ownership');
    try {
      await delivery.cancel(version, automatic, signal, review[pendingRequest]);
    } catch (error) {
      // Another terminal (or a retract after publication) may have removed
      // this exact intent under the writer lock. Never retry a replacement.
      const after = readStatus();
      if (
        after.managed &&
        !after.pending &&
        error instanceof UpdateError &&
        (error.reason === 'ownership' || error.reason === 'busy')
      )
        return after;
      throw error;
    }
    return readStatus();
  }
  const cancel = (review: UpdateStatus, signal?: AbortSignal) =>
    prioritize(() => cancelReviewed(review, signal), signal);
  async function reconcile(prefs: Preferences, signal?: AbortSignal) {
    if (prefs.mode === 'manual' && checking) await checking.stop();
    if (transfer && (prefs.mode !== 'automatic' || isSkipped(prefs, transfer.version))) {
      await transfer.stop();
    }
    const state = readStatus();
    if (
      state.pending &&
      state.pendingAutomatic &&
      (state.mode !== 'automatic' || isSkipped(state, state.pending))
    )
      return cancel(state, signal);
    return state;
  }
  async function changeMode(mode: UpdateMode, signal?: AbortSignal) {
    const before = read();
    if (mode !== 'manual') {
      requireManaged(status(before));
      await delivery.verify(signal);
    }
    if (signal?.aborted) throw new UpdateError('cancelled');
    return reconcile(
      edit((prev) => {
        // Every explicit save counts, including Manual over Manual while
        // another terminal is still verifying a prospective opt-in.
        if (mode !== 'manual' && (prev.revision !== before.revision || prev.mode !== before.mode))
          throw new UpdateError('preference-changed');
        return { ...prev, mode, revision: (prev.revision ?? 0) + 1 };
      }),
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
  async function check(signal?: AbortSignal, background = false) {
    const before = read();
    requireManaged(status(before));
    const task = background ? operation(signal) : undefined;
    if (task) checking = task;
    const lifetime = task?.lifetime ?? signal;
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
      rememberFailure(edit, error);
      throw error;
    } finally {
      if (checking === task) checking = undefined;
      task?.finish();
    }
  }
  const checkNow = (signal?: AbortSignal) => prioritize(() => check(signal), signal);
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
    const active = automatic ? { version, ...operation(signal) } : undefined;
    if (active) transfer = active;
    const lifetime = active?.lifetime ?? signal;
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
      rememberFailure(edit, error);
      throw error;
    } finally {
      if (transfer === active) transfer = undefined;
      active?.finish();
    }
    const result = readStatus();
    if (kind !== 'current' && result.pending !== version) throw new UpdateError('ownership');
    return before.failure ? status(edit((prev) => clearFailure(before, prev))) : result;
  }
  async function installRequested(
    version: string,
    signal?: AbortSignal,
    report?: TransferProgress,
  ) {
    const local = readStatus();
    requireManaged(local);
    if (local.pending) {
      if (version === 'latest' || version === local.pending) return local;
      throw new UpdateError('pending');
    }
    if (version !== 'latest') return stage(version, false, signal, report);
    const state = await check(signal);
    if (state.pending) return state;
    if (state.line && compareReleases(state.line.version, current) === 'patch')
      return stage(state.line.version, false, signal, report);
    if (state.available) throw new UpdateError('review');
    return state;
  }
  const install = (version: string, signal?: AbortSignal, report?: TransferProgress) =>
    prioritize(() => installRequested(version, signal, report), signal);
  async function background(signal?: AbortSignal): Promise<string | undefined> {
    let started = false;
    try {
      if (
        signal?.aborted ||
        foreground ||
        checking ||
        transfer ||
        !releaseVersion.safeParse(current).success
      )
        return;
      const before = read();
      if (before.mode === 'manual') return;
      requireManaged(status(before));
      if (!reserve(ports)) return;
      started = true;
      const state = await check(signal, true);
      if (signal?.aborted || foreground || state.mode === 'manual') return;
      if (state.held) return 'Update on hold. Open /update to review.';
      if (state.pending) return;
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
      return available ? 'Relavium ' + available + ' available · /update' : undefined;
    } catch (error) {
      return backgroundFailure(error, read, signal);
    } finally {
      if (started) changed();
    }
  }
  return { readStatus, changeMode, skip, checkNow, install, background, cancel, subscribe };
}

// Bind the source once. A missing or damaged paired installation must never
// pick up a previous npm installation's grant, even if the files disappear.
export const nativeInstallation =
  !!nativePath() ||
  /[\\/]versions[\\/][^\\/]+[\\/]runtime[\\/]Relavium(?:\.exe)?$/iu.test(process.execPath) ||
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
  return service.subscribe(listener);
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
