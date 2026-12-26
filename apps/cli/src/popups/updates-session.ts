import { formatTimestamp } from '../render/notation.js';
import { releaseVersion } from '../updates/release.js';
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
  { name: 'Result', back: MAIN, content: waiting },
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
  manual: 'Check only when you ask. No background downloads.',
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

function preferences({ mode, managed, installed }: UpdateStatus): PopupContent {
  const modes: UpdateMode[] = ['manual', 'notify', 'automatic'];
  return {
    kind: 'list',
    lead: 'Update preference for all projects on this device',
    focusRow: mode,
    rows: modes.map((id) => ({
      id,
      label: labels[id],
      detail: id === 'notify' ? 'Recommended' : undefined,
      tag: mode === id ? 'Current' : undefined,
      effect: id === 'automatic' && !managed && !installed ? AUTOMATIC_UNAVAILABLE : effects[id],
      ...(id === 'automatic' && mode !== id && !managed
        ? {
            enabled: false,
            reason: installed ? 'Restart Relavium first' : 'Requires a website installation',
          }
        : {}),
      enterVerb: mode === id ? 'keep' : id === 'manual' ? 'save' : 'review',
    })),
  };
}

function versionSummary(
  { installed, available, skipped, checkedAt }: UpdateStatus,
  stable: boolean,
) {
  if (installed) return installed + ' ready · Restart Relavium';
  if (!stable) return 'Development build';
  if (available) return available + (available === skipped ? ' skipped' : ' available');
  return checkedAt === undefined ? 'Not checked yet' : 'No newer version found';
}

function overview(state: UpdateStatus): PopupContent {
  const { current, checkedAt, installed, available, managed, mode, skipped } = state;
  const stable = releaseVersion.safeParse(current).success;
  const rows: PopupListRow[] = [];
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
          : 'Last checked ' + formatTimestamp(checkedAt),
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
    focusRow: available || !stable ? rows[0]?.id : 'check',
  };
}

type Pending = { kind: 'install'; version: string } | { kind: 'mode'; mode: UpdateMode };

function reviewPage(choice: Pending, current: string): PopupContent {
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
  ctx.armReviewedChord();
}

/** Opening this view reads local state only. A review always pins the exact version shown. */
export function openUpdates(request: SettingsOpenRequest): PopupOpenResult {
  let status: UpdateStatus | undefined;
  let pending: Pending | undefined;
  let active: AbortController | undefined;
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
  const save = (ctx: PopupContext, change: () => UpdateStatus, notice?: string) => {
    try {
      refresh(ctx, change());
      if (notice) ctx.notify(notice, 'success');
    } catch (error) {
      failure(ctx, error);
    }
  };
  const run = (ctx: PopupContext, version?: string) => {
    stop();
    const controller = new AbortController();
    active = controller;
    const signal = AbortSignal.any([
      controller.signal,
      ctx.signal,
      ...(owner?.signal ? [owner.signal] : []),
    ]);
    show(ctx, RESULT, {
      kind: 'loading',
      what: version
        ? 'Installing ' + version + ' · Esc requests cancellation'
        : 'Checking for updates · Esc cancels',
    });
    const failed = (error: unknown) => {
      if (active === controller) active = undefined;
      if (!signal.aborted) failure(ctx, error);
    };
    startPopupWork(
      owner,
      async () => {
        await macrotask();
        if (signal.aborted) return;
        try {
          const next = version
            ? await service.installUpdate(version, signal)
            : await service.checkForUpdate(signal);
          if (signal.aborted) return;
          active = undefined;
          refresh(ctx, next);
          if (version && next.installed)
            show(ctx, RESULT, page('Relavium ' + next.installed + ' is ready.', RESTART));
        } catch (error) {
          failed(error);
        }
      },
      failed,
    );
  };
  const choose = (ctx: PopupContext, choice: Pending, current: string) => {
    pending = choice;
    show(ctx, choice.kind === 'install' ? INSTALL : CONSENT, reviewPage(choice, current), 'review');
  };
  function enter(ctx: PopupContext, row: PopupListRow | undefined) {
    if (!status) return;
    if (pending) return armReview(ctx, pending);
    const id = row?.id;
    const { available, current, mode, managed } = status;
    if (ctx.stepIndex() === PREFERENCES) {
      if (id === 'manual')
        save(ctx, () => service.setUpdateMode('manual'), 'Background updates off.');
      else if (id === mode) save(ctx, () => service.readUpdateStatus());
      else if (id === 'notify' || (id === 'automatic' && managed))
        choose(ctx, { kind: 'mode', mode: id }, current);
      return;
    }
    if (ctx.stepIndex() !== MAIN) return;
    switch (id) {
      case 'preferences':
        show(ctx, PREFERENCES, preferences(status), 'review');
        break;
      case 'check':
        run(ctx);
        break;
      case 'notes':
        show(ctx, DETAILS, page('Read release notes on GitHub', RELEASES));
        break;
      case 'external':
        show(
          ctx,
          DETAILS,
          page(
            'This copy cannot replace the active launcher. Check the version in a new terminal first.',
            'Update it with your original package manager or rebuild from source.',
            'For the website installer, see https://relavium.ai.',
          ),
        );
        break;
      case 'install':
        if (available && managed) choose(ctx, { kind: 'install', version: available }, current);
        break;
      case 'skip':
        if (available) save(ctx, () => service.skipUpdate(available), 'Skipped ' + available + '.');
        break;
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
          save(ctx, () => service.setUpdateMode(choice.mode), 'Saved · ' + labels[choice.mode]);
      },
      chordRefused: (ctx) => ctx.notify('Nothing changed. Review again to confirm.'),
      chordDenied: (ctx) => ctx.notify('Cancelled. Nothing changed.'),
      stepChanged(ctx, from) {
        if (from === RESULT && active) {
          stop();
          ctx.notify('Cancellation requested. Reopen /update to see the latest status.');
        }
        pending = undefined;
      },
      closed(reason) {
        stop();
        if (reason === 'escape') request.returnToSettings?.();
      },
    },
  );
  if (opened.opened) {
    try {
      refresh(opened.context, service.readUpdateStatus());
    } catch (error) {
      failure(opened.context, error);
    }
  }
  return opened;
}
