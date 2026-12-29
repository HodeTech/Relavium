import { formatTimestamp } from '../render/notation.js';
import { describeRelease } from '../updates/description.js';
import type { NativeSummary } from '../updates/preferences.js';
import { compareReleases, releaseVersion, UpdateError } from '../updates/release.js';
import * as updateService from '../updates/service.js';
import type { UpdateMode, UpdateStatus } from '../updates/service.js';
import { wrapRows, type PopupContent, type PopupListRow } from './frame-model.js';
import type { PopupContext, PopupOpenResult } from './popup-host.js';
import type { PopupStep } from './popup-reducer.js';
import { macrotask, startPopupWork } from './popup-work.js';
import { SETTINGS_REPORT_WIDTH } from './settings-path.js';
import type { SettingsOpenRequest } from './settings-port.js';

const MAIN = 0,
  PREFERENCES = 1,
  CONSENT = 2,
  INSTALL = 3,
  DETAILS = 4,
  RESULT = 5;
const waiting: PopupContent = { kind: 'loading', what: 'Reading update settings' };
const review = (name: string, back: number, verb: string): PopupStep => ({
  name,
  back,
  content: waiting,
  holds: 'chord',
  chordOnDemand: true,
  chord: { verb, deny: 'Cancel', disarmOnResize: true },
  closeGivesWay: true,
});
const steps: PopupStep[] = [
  { name: 'Updates', content: waiting, enter: 'open' },
  { name: 'Preferences', back: MAIN, content: waiting, enter: 'review', deliberateEnter: true },
  review('Review', PREFERENCES, 'save'),
  review('Review', MAIN, 'install'),
  { name: 'Details', back: MAIN, content: waiting },
  { name: 'Result', back: MAIN, content: waiting, cancelOnBack: true },
];
const RELEASES = 'https://github.com/HodeTech/Relavium/releases';
const DOWNLOAD =
  'npm downloads the package and rebuilds SQLite. This can run native setup code and fetch binaries from GitHub.';
const RESTART = 'Open sessions keep their version. Restart Relavium to use the update.';
const labels: Record<UpdateMode, string> = {
  manual: 'Manual',
  notify: 'Notify me',
  automatic: 'Automatic patches',
};
const effects: Record<UpdateMode, string> = {
  manual: 'No background checks or downloads.',
  notify: 'Check from Home at most once a day. You decide when to install.',
  automatic:
    'Check from Home at most once a day. Install patches automatically. Review larger updates yourself.',
};
const AUTOMATIC_UNAVAILABLE =
  'This copy can show notices. Only website installations can install patches automatically.';

function page(...lines: string[]): PopupContent {
  return {
    kind: 'report',
    page: true,
    lines: lines.flatMap((line) => wrapRows(line, SETTINGS_REPORT_WIDTH)),
  };
}

function needsRestart({ selected, current }: UpdateStatus) {
  return selected !== undefined && selected !== current;
}

function preferenceAvailability(state: UpdateStatus, id: UpdateMode) {
  const { managed, installed, source } = state;
  if (!managed && source === 'native' && id !== 'manual') {
    const reason = needsRestart(state) ? 'Restart Relavium first' : 'Repair installation first';
    return { effect: reason + '.', reason };
  }
  if (!managed && id === 'automatic')
    return {
      reason: installed ? 'Restart Relavium first' : 'Requires a website installation',
      effect: installed ? effects[id] : AUTOMATIC_UNAVAILABLE,
    };
  return { effect: effects[id] };
}

function preferenceRow(state: UpdateStatus, id: UpdateMode): PopupListRow {
  const { mode } = state;
  const { effect, reason } = preferenceAvailability(state, id);
  const change = id === 'manual' ? 'save' : 'review';
  return {
    id,
    label: labels[id],
    detail: id === 'notify' ? 'Recommended' : undefined,
    tag: mode === id ? 'Current' : undefined,
    effect,
    ...(reason && mode !== id ? { enabled: false, reason } : {}),
    enterVerb: mode === id ? 'keep' : change,
  };
}

function preferences(state: UpdateStatus): PopupContent {
  const modes: UpdateMode[] = ['manual', 'notify', 'automatic'];
  return {
    kind: 'list',
    lead:
      'Update preference for all projects on this device' +
      (state.source === 'native' ? ' · ' + NATIVE_CONTACT : ''),
    focusRow: state.mode,
    rows: modes.map((id) => preferenceRow(state, id)),
  };
}

function versionSummary(
  { installed, available, skipped, checkedAt, failure }: UpdateStatus,
  stable: boolean,
) {
  if (installed) return installed + ' ready · Restart Relavium';
  if (!stable) return 'Development build';
  if (failure) return 'Last update attempt failed';
  if (available) return available + (available === skipped ? ' skipped' : ' available');
  return checkedAt === undefined ? 'Not checked yet' : 'No newer version found';
}

const NATIVE_CONTACT =
  'updates.relavium.ai and downloads.relavium.ai see your IP address and platform.';
const NATIVE_RESTART =
  'Finish your work and close all Relavium sessions. Your next start rechecks the download before switching.';
const NATIVE_DOWNLOAD =
  'Download and verify the signed package for this platform. Your open sessions keep running.';

function failureRow(reason: UpdateError['reason']): PopupListRow {
  return {
    id: 'failure',
    label: 'Why the update failed',
    effect: updateService.updateErrorMessage(new UpdateError(reason)),
  };
}

function appendNativeOffers(state: UpdateStatus, lead: string[], rows: PopupListRow[]) {
  const { current, available, stable, line, checkedAt, failure, downloaded } = state;
  if (downloaded) lead.push(downloaded + ' downloaded');
  const offers = [stable, line].filter(
    (r): r is NativeSummary =>
      r !== undefined && ['patch', 'new-line'].includes(compareReleases(r.version, current)),
  );
  if (checkedAt !== undefined && stable && !available && !failure)
    lead.push('No newer version found');
  for (const release of new Map(offers.map((r) => [r.version, r])).values()) {
    const { version, compatibility } = release;
    const label = compatibility === 'compatible' ? 'Review ' : 'Details ';
    rows.push({
      id: version === available ? 'install' : 'patch',
      label: label + version + (updateService.isSkipped(state, version) ? ' · skipped' : ''),
      detail: describeRelease(release),
      effect: release.notes
        ? 'Release notes · ' + Array.from(release.notes).slice(0, 80).join('')
        : 'Review release details.',
    });
  }
}

function nativeInstallationRow(state: UpdateStatus): PopupListRow {
  const restart = needsRestart(state);
  return {
    id: 'external',
    label: restart ? 'Restart Relavium' : 'Repair installation',
    effect: restart
      ? 'Close Relavium and start again to use the selected version.'
      : 'Check the selected version and native launcher. Manual mode remains available.',
  };
}

function appendNativeStatus(state: UpdateStatus, lead: string[], rows: PopupListRow[]) {
  const { current, managed, pending, downloading } = state;
  if (!managed) {
    rows.push(nativeInstallationRow(state));
  } else if (pending) {
    const held = state.held;
    lead.push(pending + (held ? ' on hold' : ' ready for next start'));
    rows.push(
      {
        id: 'ready',
        label: (held ? 'Activation on hold · ' : 'Pending activation · ') + pending,
        effect: held ? updateService.holdMessage(held) : NATIVE_RESTART,
      },
      {
        id: 'cancel',
        label: 'Cancel pending update',
        deliberateEnter: true,
        enterVerb: 'cancel',
        effect: 'Keep ' + current + ' selected. This does not change your update preference.',
      },
    );
  } else if (downloading) {
    lead.push(
      'Downloading and verifying ' +
        downloading +
        (state.progress ? ' · ' + state.progress + '%' : ''),
    );
    rows.push({
      id: 'stop',
      label: 'Cancel download and skip ' + downloading,
      deliberateEnter: true,
      enterVerb: 'cancel',
      effect: 'Stop this automatic update. You can still install the patch manually.',
    });
  } else {
    appendNativeOffers(state, lead, rows);
  }
}

function appendSkipActions(state: UpdateStatus, rows: PopupListRow[]) {
  const { pending, available, current, line } = state;
  if (pending && !state.pendingAutomatic) return;
  const versions = pending ? [pending] : [available, line?.version];
  for (const version of new Set(versions)) {
    if (
      version &&
      !updateService.isSkipped(state, version) &&
      ['patch', 'new-line'].includes(compareReleases(version, current))
    )
      rows.push({
        id: version === available ? 'skip' : 'skip-patch',
        label: 'Skip ' + version,
        deliberateEnter: true,
        enterVerb: 'skip',
        effect:
          'Stop reminders and automatic activation for this version. Manual checks still show it.',
      });
  }
}

function nativeOverview(state: UpdateStatus): PopupContent {
  const { current, selected, managed, mode, checkedAt, downloading, failure } = state;
  const rows: PopupListRow[] = [];
  const lead = [
    'Native · Running ' + current + ' · Selected ' + (selected ?? 'unknown'),
    labels[mode],
    checkedAt === undefined
      ? 'Not checked yet'
      : 'Last successful check ' + formatTimestamp(checkedAt),
  ];
  if (failure) {
    lead.push('Last update attempt failed');
    rows.push(failureRow(failure));
  }
  appendNativeStatus(state, lead, rows);
  if (managed && !downloading)
    rows.push({
      id: 'check',
      label: 'Check now',
      enterVerb: 'check',
      deliberateEnter: true,
      effect: NATIVE_CONTACT + ' No installation.',
    });
  rows.push(
    { id: 'preferences', label: 'Update preferences', detail: labels[mode], effect: effects[mode] },
    { id: 'notes', label: 'Release notes', effect: 'Read cached notes. No browser opens.' },
  );
  if (managed && !downloading && mode !== 'manual') appendSkipActions(state, rows);
  return { kind: 'list', lead: lead.join(' · '), rows, focusRow: rows[0]?.id };
}

function overview(state: UpdateStatus): PopupContent {
  if (state.source === 'native') return nativeOverview(state);
  const { current, checkedAt, installed, available, managed, mode, skipped } = state;
  const stable = releaseVersion.safeParse(current).success;
  const rows: PopupListRow[] = [];
  if (state.failure && !installed && stable) rows.push(failureRow(state.failure));
  if (available && managed && !installed)
    rows.push({
      id: 'install',
      label: 'Review ' + available,
      enterVerb: 'review',
      effect: 'Review installation steps and the release notes link before confirming.',
    });
  if (!managed && !installed)
    rows.push({
      id: 'external',
      label: 'How to update',
      detail: 'Self-update unavailable',
      effect: 'Use the same method you used to install Relavium. This copy cannot update itself.',
    });
  rows.push(
    {
      id: 'check',
      label: 'Check now',
      detail:
        checkedAt === undefined || !stable
          ? undefined
          : 'Last successful check ' + formatTimestamp(checkedAt),
      ...(stable ? {} : { enabled: false, reason: 'Requires a published version' }),
      enterVerb: 'check',
      deliberateEnter: true,
      effect: 'Contact registry.npmjs.org once. It sees your IP address. Nothing is installed.',
    },
    {
      id: 'preferences',
      label: 'Update preferences',
      detail: labels[mode],
      effect:
        mode === 'automatic' && !managed && !installed ? AUTOMATIC_UNAVAILABLE : effects[mode],
    },
    {
      id: 'notes',
      label: 'Release notes',
      effect: 'Show the GitHub address without opening a browser.',
    },
  );
  if (available && !installed && mode !== 'manual' && available !== skipped)
    rows.push({
      id: 'skip',
      label: 'Skip ' + available,
      enterVerb: 'skip',
      deliberateEnter: true,
      effect:
        'Skip reminders and automatic installation for this version. You can still check manually.',
    });
  return {
    kind: 'list',
    lead: 'Running ' + current + ' · ' + versionSummary(state, stable),
    rows,
    focusRow: available || !stable || state.failure ? rows[0]?.id : 'check',
  };
}

type Pending = { kind: 'install'; version: string } | { kind: 'mode'; mode: UpdateMode };

function reviewPage(choice: Pending, state: UpdateStatus): PopupContent {
  const { current } = state;
  if (state.source === 'native') {
    if (choice.kind === 'install') {
      const release = choice.version === state.stable?.version ? state.stable : state.line;
      return page(
        'Update Relavium from ' + current + ' to ' + choice.version,
        ...(release ? [describeRelease(release), 'Release notes · ' + release.notes] : []),
        'Back up local history first.',
        NATIVE_CONTACT,
        NATIVE_DOWNLOAD,
        NATIVE_RESTART,
      );
    }
    return page(
      labels[choice.mode] + ' · Native installation',
      effects[choice.mode],
      NATIVE_CONTACT,
      ...(choice.mode === 'automatic' ? [NATIVE_DOWNLOAD, NATIVE_RESTART] : []),
      'Choose Manual to stop future checks and automatic activation.',
    );
  }
  if (choice.kind === 'install')
    return page(
      'Update Relavium from ' + current + ' to ' + choice.version,
      'Review the release notes and back up your local history first.',
      RELEASES,
      'Relavium checks the npm registry signature before installation.',
      DOWNLOAD,
      RESTART,
    );
  return page(
    labels[choice.mode] + ' · All projects on this device',
    effects[choice.mode],
    'registry.npmjs.org sees your IP address during update checks.',
    ...(choice.mode === 'automatic' ? [DOWNLOAD, RESTART] : []),
    'To stop future checks, choose Manual in /update.',
  );
}

function installationGuide(state: UpdateStatus) {
  if (state.source !== 'native')
    return page(
      'This copy cannot replace the active launcher. Check the version in a new terminal first.',
      'Update it with your original package manager or rebuild from source.',
      'For the website installer, see https://relavium.ai.',
    );
  if (needsRestart(state))
    return page(
      'Close all sessions and restart Relavium to load ' + state.selected + '.',
      'Check relavium --version in a new terminal.',
    );
  return page(
    'Check relavium --version in a new terminal.',
    'Use an independently verified helper outside the installation. Close all sessions before repair.',
    'Run maintain verify, then maintain repair if needed.',
    RELEASES,
  );
}

function armReview(ctx: PopupContext, pending: Pending) {
  if (!ctx.reportRead()) {
    ctx.notify('Read the full update details before confirming.');
    return;
  }
  const title =
    pending.kind === 'install'
      ? 'Install Relavium ' + pending.version + '?'
      : 'Use ' + labels[pending.mode] + ' for all projects?';
  ctx.setContent(
    pending.kind === 'install' ? INSTALL : CONSENT,
    { kind: 'report', lines: [title] },
    [],
    false,
  );
  return ctx.armReviewedChord();
}

/** Opening this view reads local state only. A review always pins the exact version shown. */
export function openUpdates(request: SettingsOpenRequest): PopupOpenResult {
  let status: UpdateStatus | undefined;
  let pending: Pending | undefined;
  let active: AbortController | undefined;
  let backgroundChanged = false;
  const owner = request.port.workOwner;
  const service = request.port.operator?.updates ?? updateService;
  const stop = () => {
    active?.abort();
    active = undefined;
  };
  const show = (ctx: PopupContext, step: number, content: PopupContent, enter?: string) => {
    ctx.setContent(step, content, [], enter);
    if (ctx.stepIndex() !== step) ctx.goToStep(step);
  };
  const refresh = (ctx: PopupContext, next: UpdateStatus) => {
    status = next;
    show(ctx, MAIN, overview(next), 'open');
  };
  const failure = (ctx: PopupContext, error: unknown) => {
    show(ctx, status ? RESULT : MAIN, {
      kind: 'error',
      what: service.updateErrorMessage(error),
      next: status
        ? 'Return to Updates to try again.'
        : 'Check your local settings and reopen /update.',
    });
  };
  // Don't replace a review, an active operation or a preference choice.
  // Refresh on return and keep the highlighted action stable across progress frames.
  const syncBackground = (ctx: PopupContext, progress?: number) => {
    if (ctx.signal.aborted) return;
    backgroundChanged = true;
    if (ctx.stepIndex() !== MAIN || active) return;
    backgroundChanged = false;
    try {
      // Refresh local records at state changes, not on every transfer percentage.
      const next =
        progress !== undefined && status?.downloading
          ? { ...status, progress }
          : service.readUpdateStatus();
      const content = overview(next);
      status = next;
      if (content.kind === 'list')
        ctx.setContent(MAIN, { ...content, focusRow: undefined, preserveChoice: true }, [], 'open');
    } catch (error) {
      failure(ctx, error);
    }
  };
  const save = (
    ctx: PopupContext,
    change: (signal?: AbortSignal) => UpdateStatus | Promise<UpdateStatus>,
    notice?: string,
  ) => {
    if (status?.source === 'native') {
      run(ctx, undefined, change, notice);
      return;
    }
    try {
      const next = change();
      if (next instanceof Promise) {
        run(ctx, undefined, () => next, notice);
        return;
      }
      refresh(ctx, next);
      if (notice) ctx.notify(notice, 'success');
    } catch (error) {
      failure(ctx, error);
    }
  };
  const performAction = (
    signal: AbortSignal,
    report: (percent: number) => void,
    version?: string,
    change?: (signal: AbortSignal) => UpdateStatus | Promise<UpdateStatus>,
  ) => {
    if (change) return change(signal);
    if (!version) return service.checkForUpdate(signal);
    if (status?.source === 'native') return service.installUpdate(version, signal, report);
    return service.installUpdate(version, signal);
  };
  const run = (
    ctx: PopupContext,
    version?: string,
    change?: (signal: AbortSignal) => UpdateStatus | Promise<UpdateStatus>,
    notice?: string,
  ) => {
    stop();
    const controller = new AbortController();
    active = controller;
    const signal = AbortSignal.any([
      controller.signal,
      ctx.signal,
      ...(owner?.signal ? [owner.signal] : []),
    ]);
    let what = 'Checking for updates';
    if (change) what = 'Updating local settings';
    else if (version)
      what = (status?.source === 'native' ? 'Downloading and verifying ' : 'Installing ') + version;
    show(ctx, RESULT, { kind: 'loading', what });
    const report = (percent: number) => {
      if (active !== controller || signal.aborted) return;
      const progress =
        percent === 100
          ? 'Downloaded 100% · Verifying'
          : 'Downloading ' + version + ' · ' + percent + '%';
      ctx.setContent(RESULT, { kind: 'loading', what: progress }, []);
    };
    const failed = (error: unknown) => {
      if (active === controller) active = undefined;
      if (signal.aborted && error instanceof UpdateError && error.reason === 'cancel-unconfirmed') {
        request.host.handoffFailed(service.updateErrorMessage(error));
      }
      if (signal.aborted) return syncBackground(ctx);
      try {
        const latest = service.readUpdateStatus();
        status = latest;
        ctx.setContent(MAIN, overview(latest), [], 'open');
      } catch {
        // Preserve the original failure if the preference store also became unavailable.
      }
      failure(ctx, error);
    };
    startPopupWork(
      owner,
      async () => {
        await macrotask();
        if (signal.aborted) return;
        try {
          const next = await performAction(signal, report, version, change);
          if (signal.aborted) return syncBackground(ctx);
          active = undefined;
          refresh(ctx, next);
          if (notice) ctx.notify(notice, 'success');
          if (version && next.pending === version && !next.held)
            show(
              ctx,
              RESULT,
              page('Relavium ' + version + ' downloaded. Ready for next start.', NATIVE_RESTART),
            );
          if (version && next.installed)
            show(ctx, RESULT, page('Relavium ' + next.installed + ' is ready.', RESTART));
        } catch (error) {
          failed(error);
        }
      },
      failed,
    );
  };
  const choose = (ctx: PopupContext, choice: Pending, current: UpdateStatus) => {
    pending = choice;
    show(ctx, choice.kind === 'install' ? INSTALL : CONSENT, reviewPage(choice, current), 'review');
  };
  function choosePreference(ctx: PopupContext, id: string, current: UpdateStatus) {
    const { mode, managed } = current;
    if (id === 'manual')
      save(
        ctx,
        (signal) =>
          signal ? service.setUpdateMode('manual', signal) : service.setUpdateMode('manual'),
        'Background updates off.',
      );
    else if (id === mode) save(ctx, () => service.readUpdateStatus());
    else if (id === 'notify' || (id === 'automatic' && managed))
      choose(ctx, { kind: 'mode', mode: id }, current);
  }
  function showDetails(ctx: PopupContext, id: string, current: UpdateStatus) {
    const { pending: queued, stable, line, failure: reason } = current;
    switch (id) {
      case 'ready':
        show(
          ctx,
          DETAILS,
          page(
            (current.held ? 'Activation on hold · ' : 'Pending activation · ') + queued,
            current.held ? updateService.holdMessage(current.held) : NATIVE_RESTART,
          ),
        );
        break;
      case 'failure':
        if (reason)
          show(
            ctx,
            DETAILS,
            page(
              service.updateErrorMessage(new UpdateError(reason)),
              'Check again to retry. The last successful result stays available.',
            ),
          );
        break;
      case 'notes':
        show(
          ctx,
          DETAILS,
          page(
            ...(stable ? [stable.version + ' · ' + describeRelease(stable), stable.notes] : []),
            ...(line && line.version !== stable?.version
              ? [line.version + ' · ' + describeRelease(line), line.notes]
              : []),
            'Read release notes on GitHub',
            RELEASES,
          ),
        );
        break;
      case 'external':
        show(ctx, DETAILS, installationGuide(current));
        break;
    }
  }
  function chooseRelease(ctx: PopupContext, id: string, current: UpdateStatus) {
    const { available, line, stable, managed, pending: queued } = current;
    const version = id === 'patch' ? line?.version : available;
    const release = version === stable?.version ? stable : line;
    if (release && release.compatibility !== 'compatible')
      show(
        ctx,
        DETAILS,
        page(
          release.version + ' · ' + describeRelease(release),
          release.notes,
          service.updateErrorMessage(new UpdateError(release.compatibility)),
        ),
      );
    else if (version && managed && !queued) choose(ctx, { kind: 'install', version }, current);
  }
  function skipVersion(ctx: PopupContext, version: string | undefined) {
    if (version)
      save(
        ctx,
        (signal) => (signal ? service.skipUpdate(version, signal) : service.skipUpdate(version)),
        'Skipped ' + version + '.',
      );
  }
  function enter(ctx: PopupContext, row: PopupListRow | undefined) {
    if (!status) return;
    if (pending) {
      if (armReview(ctx, pending) === false) {
        pending = undefined;
        refresh(ctx, status);
        ctx.notify('Nothing changed. Review again to confirm.');
      }
      return;
    }
    const id = row?.id;
    if (!id) return;
    if (ctx.stepIndex() === PREFERENCES) return choosePreference(ctx, id, status);
    if (ctx.stepIndex() !== MAIN) return;
    const { pending: queued, pendingAutomatic, available, line } = status;
    switch (id) {
      case 'preferences':
        show(ctx, PREFERENCES, preferences(status), 'review');
        break;
      case 'check':
        run(ctx);
        break;
      case 'stop':
        skipVersion(ctx, status.downloading);
        break;
      case 'cancel': {
        const reviewed = status;
        if (queued && pendingAutomatic !== undefined)
          run(
            ctx,
            undefined,
            (signal) => service.cancelUpdate(reviewed, signal),
            'Pending update cancelled.',
          );
        break;
      }
      case 'patch':
      case 'install':
        chooseRelease(ctx, id, status);
        break;
      case 'skip-patch':
      case 'skip':
        skipVersion(ctx, queued ?? (id === 'skip' ? available : line?.version));
        break;
      default:
        showDetails(ctx, id, status);
    }
  }
  const opened = request.host.openForUser(
    { id: 'updates', title: 'CLI updates', origin: request.origin, rail: 'path', steps },
    {
      enter,
      chord(ctx) {
        const choice = pending;
        pending = undefined;
        if (choice?.kind === 'install' && ctx.stepIndex() === INSTALL) run(ctx, choice.version);
        if (choice?.kind === 'mode' && ctx.stepIndex() === CONSENT)
          save(
            ctx,
            (signal) =>
              signal
                ? service.setUpdateMode(choice.mode, signal)
                : service.setUpdateMode(choice.mode),
            'Saved · ' + labels[choice.mode],
          );
      },
      chordRefused: (ctx) => ctx.notify('Nothing changed. Review again to confirm.'),
      chordDenied: (ctx) => ctx.notify('Cancelled. Nothing changed.'),
      stepChanged(ctx, from, to) {
        if (from === RESULT && active) {
          stop();
          backgroundChanged = true;
          ctx.notify('Cancellation requested.');
        }
        pending = undefined;
        if (to === MAIN && backgroundChanged) syncBackground(ctx);
      },
      closed(reason) {
        stop();
        if (reason === 'escape') request.returnToSettings?.();
      },
    },
  );
  if (opened.opened) {
    try {
      const initial = service.readUpdateStatus();
      refresh(opened.context, initial);
      const unsubscribe = service.subscribeBackgroundUpdates?.((progress) =>
        syncBackground(opened.context, progress),
      );
      if (unsubscribe) opened.context.signal.addEventListener('abort', unsubscribe, { once: true });
    } catch (error) {
      failure(opened.context, error);
    }
  }
  return opened;
}
