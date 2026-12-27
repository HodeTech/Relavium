import { nativePath } from '../native-path.js';
import { CLI_VERSION } from '../version.js';
import { managedStage, stageRelease } from './installer.js';
import {
  editPreferences,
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
export interface UpdateStatus {
  current: string;
  mode: UpdateMode;
  managed: boolean;
  available?: string;
  checkedAt?: number;
  installed?: string;
  skipped?: string;
}

const errors = {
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
} as const;
export function updateErrorMessage(error: unknown): string {
  return errors[error instanceof UpdateError ? error.reason : 'installer'];
}

export function createUpdates(ports: {
  current: string;
  managed: () => boolean;
  read: () => Preferences;
  edit: (change: (before: Preferences) => Preferences) => Preferences;
  check: (target: string, signal?: AbortSignal) => Promise<Release>;
  stage: typeof stageRelease;
  claim: typeof withInstallClaim;
  now: () => number;
}) {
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
      const due = ({ mode, attemptedAt }: Preferences) =>
        mode !== 'manual' &&
        (attemptedAt === undefined || now() - attemptedAt >= DAY || attemptedAt > now());
      const initial = read();
      if (!due(initial)) return;
      let reserved = false;
      edit((before) => {
        if (!due(before)) return before;
        reserved = true;
        return { ...before, attemptedAt: now() };
      });
      if (!reserved || signal?.aborted || read().mode === 'manual') return;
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

const service = createUpdates({
  current: CLI_VERSION,
  managed: () => managedStage() !== undefined,
  // A private runtime never inherits a previous npm installation's network consent.
  read: () => (nativePath() ? { mode: 'manual' } : readPreferences()),
  edit: (change) => {
    if (nativePath()) throw new UpdateError('changed');
    return editPreferences(change);
  },
  check: async (...args) => {
    if (nativePath()) throw new UpdateError('changed');
    return checkRelease(...args);
  },
  stage: stageRelease,
  claim: withInstallClaim,
  now: Date.now,
});
export const {
  readStatus: readUpdateStatus,
  changeMode: setUpdateMode,
  skip: skipUpdate,
  checkNow: checkForUpdate,
  install: installUpdate,
  background: runBackgroundUpdate,
} = service;
