import { OfflineSetupError } from '../engine/tool-host/confinement/offline-profile.js';
import { previewIsolation, isolationSummary } from '../engine/tool-host/confinement/isolation.js';
import { nodePlatformLimit } from './node-platform.js';
import { configurationFailure } from '../config/publication-observer.js';
import { classified } from '../diagnostics/source.js';
import { openDiagnostics } from './diagnostics-session.js';
import { openUpdates } from './updates-session.js';
import { workerPermissions } from './worker-permissions.js';
import { openAccess, type SettingsAnchor } from './access-navigation.js';
import { basename, join } from 'node:path';

import { REVIEWER_SESSION_MODEL, type GlobalConfig } from '@relavium/shared';

import type { LoadedConfig } from '../config/load.js';
import {
  OPERATOR_SETTINGS,
  configuredSetting,
  homeOnlySettingsSection,
  settingsSectionsFor,
  settingEffect,
  settingId,
  settingValueFits,
  type OperatorSetting,
  type SettingValue,
} from '../config/operator-settings.js';
import { ConfigRecoveryError, RetainedConfigRecoveryError } from '../config/recovery.js';
import {
  describeBudget,
  describeLiveWorkers,
  describeChatLimit,
  describeCompactionPreference,
  isBudgetKey,
} from '../config/resolve.js';
import {
  ConfigRevisionChangedError,
  ConfigWriteRefusedError,
  ConfigSymlinkError,
  ConfigWriteSizeError,
  RepositoryConfigTargetError,
  type PreparedOperatorSetting,
  type PreparedPreferenceRestore,
} from '../config/write.js';
import {
  canEnableNodeTestConfinement,
  qualifiedNodeTestCommand,
  unavailableDetail,
  type ConfinementState,
} from '../engine/tool-host/confinement/state.js';
import { preparePermissionState } from '../engine/tool-host/fs-native-metadata.js';
import { CliError } from '../process/cli-error.js';
import { displayPath, formatUsdExact, usdDecimal } from '../render/notation.js';
import { displayRoots } from '../render/display-roots.js';
import { resolveMouseMode, resolveRenderMode } from '../render/render-mode.js';
import { flowLine } from '../render/tui/flow-text.js';
import { clipLine } from '../render/tui/sheet-frame.js';
import { displayWidth } from '../render/tui/viewport.js';
import { CLI_VERSION } from '../version.js';

import type { CurrentProjectConfinementStatus } from '../engine/tool-host/confinement/macos-current-project.js';
import { titleDestination } from '../chat/title-review.js';
import type { TitleOperator } from '../chat/title-operator.js';
import { wrapRows, type PopupContent, type PopupListRow } from './frame-model.js';
import { INLINE_LIST_MAX_ROWS } from './geometry.js';
import { currentProviderOf } from './models-popup.js';
import { scrubPopupText } from './popup-text.js';
import {
  KEEP_REVIEWER_MODEL_ROW,
  reviewerModelOfRow,
  reviewerModelPicker,
} from './reviewer-model-picker.js';
import {
  AUTO_RISKS_ROW_ID,
  AUTO_RISKS_WITHDRAW_KEY,
  autoRisksRow,
  openAutoRisksReader,
  openAutoRisksWithdrawal,
} from './auto-risks-settings.js';
import { openCatalogSettings } from './catalog-settings-session.js';
import { openChatHistory } from './chat-history-session.js';
import { openHistoryMaintenance } from './history-maintenance-session.js';
import { openNodeSetup } from './node-setup-session.js';
import type { OperatorSettingsPort, SettingsSection } from './operator-settings-port.js';
import type { PopupContext, PopupOpenResult } from './popup-host.js';
import type { PopupStep } from './popup-reducer.js';
import { startPopupWork } from './popup-work.js';
import {
  concisePath,
  exactReviewPath,
  pathLines,
  reviewedPath,
  SETTINGS_REPORT_WIDTH,
} from './settings-path.js';
import {
  openSettings,
  settingsAvailable,
  type SettingsKind,
  type SettingsOpenRequest,
} from './settings-port.js';

const SEARCH = { key: '/', verb: 'search' };
const PATH = { key: 'f', verb: 'config file', short: 'file' };
const RESET = { key: 'd', verb: 'reset', firstPressOnly: true } as const;
const REFRESH = { key: 'r', verb: 'retry' };
const SAFEGUARD_TABS = ['All', 'Auto', 'Confinement', 'Reviewer'] as const;
const LOW_LIMIT =
  'Lower limits apply across repositories and can conflict with a repository setting.';
const LOAD_ERROR: Extract<PopupContent, { kind: 'error' }> = {
  kind: 'error',
  what: 'Configuration could not be read.',
  next: 'Correct the configuration and retry.',
};
const RESTORE = 'Restore editable preferences';
const RESTORE_UNAVAILABLE = 'Bulk reset is unavailable on Windows. Edit each setting here.';

const LINKS = [
  {
    id: 'models',
    label: 'Models',
    detail: 'Open /models',
    effect: 'Choose the connection, model and reasoning effort for this chat.',
  },
  {
    id: 'mode',
    label: 'Mode',
    detail: 'Open /mode',
    effect: 'Choose when Relavium can act and when it asks you for approval.',
  },
  {
    id: 'effort',
    label: 'Reasoning effort',
    detail: 'Open /effort',
    effect: 'Adjust how much reasoning the current model uses on its next answer.',
  },
  {
    id: 'permissions',
    label: 'Permissions',
    detail: 'Open /permissions',
    effect: 'Review what is allowed, what needs approval and what you can withdraw.',
  },
  {
    id: 'mcp',
    label: 'MCP servers',
    detail: 'Open /mcp',
    effect: 'Review server registrations, available tools and attachments.',
  },
] as const satisfies readonly {
  id: SettingsKind;
  label: string;
  detail: string;
  effect: string;
}[];

interface SectionSteps {
  readonly section: SettingsSection;
  readonly list: number;
  readonly number: number;
  readonly choice: number;
  readonly confirm: number;
  readonly path: number;
  readonly money: number;
}

interface Draft {
  readonly row: OperatorSetting;
  readonly steps: SectionSteps;
  readonly entry?: string;
}

interface PendingSave {
  readonly draft: Draft;
  readonly prepared: PreparedOperatorSetting;
  readonly summary: PopupContent;
  readonly value: SettingValue | undefined;
}

function valueLabel(row: OperatorSetting, value: SettingValue | undefined): string {
  if (row.kind === 'model')
    return value === undefined || value === REVIEWER_SESSION_MODEL
      ? 'Session model'
      : scrubPopupText(String(value));
  if (value === undefined) return 'Off';
  if (typeof value === 'boolean') return value ? 'On' : 'Off';
  if (row.kind === 'choice')
    return row.options.find((option) => option.value === value)?.label ?? 'Unavailable';
  if (row.kind === 'money' && typeof value === 'number')
    return value === 0 ? 'Off' : formatUsdExact(value);
  if (
    row.kind === 'count' &&
    typeof value === 'number' &&
    value === 0 &&
    row.zeroLabel !== undefined
  )
    return row.zeroLabel;
  if (row.kind === 'count' && row.unit === 'percent' && typeof value === 'number')
    return value < 0.01
      ? '<1%'
      : new Intl.NumberFormat('en', { style: 'percent', maximumFractionDigits: 2 }).format(value);
  if (isBudgetKey(row.name) && typeof value === 'number') return value.toLocaleString('en-US');
  return String(value);
}

function workerLabel(row: OperatorSetting, policy: ReturnType<typeof describeLiveWorkers>) {
  const operator = policy.operatorSource + ' ' + valueLabel(row, policy.ceiling);
  const details = policy.repositorySource
    ? policy.repositorySource + ' ' + valueLabel(row, policy.repository) + ' · ' + operator
    : policy.operatorSource;
  return valueLabel(row, policy.value) + ' (' + details + ')';
}

function timing(row: OperatorSetting): string {
  if (row.name === 'command_isolation')
    return 'Applies to new chats and the next workflow start or resume.';
  if (row.timing === 'user-turn') return 'Before each user turn, including queued messages.';
  if (isBudgetKey(row.name) || row.name === 'delegation_max_active')
    return 'On start, resume, model switch or Refresh tools.';
  if (row.kind === 'count' && row.webLimit)
    return 'Applies on chat start, resume, model switch or Refresh tools.';
  if (row.timing === 'authoring') return 'Applies when opening an authoring action.';
  if (row.timing === 'display') return 'Applies now and on restart.';
  if (row.timing === 'restart') return 'Applies the next time Relavium starts.';
  if (row.timing === 'model-list') return 'Applies the next time you list models from the shell.';
  return 'Applies to new or reopened chats.';
}

function report(lines: readonly string[]): Extract<PopupContent, { kind: 'report' }> {
  return { kind: 'report', lines: lines.flatMap((line) => wrapRows(line, SETTINGS_REPORT_WIDTH)) };
}

// Settings search is a literal substring match. Keep complete task phrases
// for both the Home actions and the read-only instructions shown in chat.
function historyAliases(...subjects: string[]) {
  return subjects
    .flatMap((subject) => [
      subject,
      subject + ' history',
      ...['delete', 'remove', 'restore', 'recover', 'deleted'].map((verb) => verb + ' ' + subject),
    ])
    .join(' ');
}
const CHAT_HISTORY_ALIASES = historyAliases('chats', 'conversations', 'chat');
const WORKFLOW_HISTORY_ALIASES = historyAliases('workflows', 'workflow runs', 'workflow');
const ACTIVITY_HISTORY_ALIASES = historyAliases(
  'agent runs',
  'worker runs',
  'activity',
  'inline runs',
  'agent',
  'summaries',
);

const UNAVAILABLE_SETTING_PREFIX = 'unavailable:';
const authoringSettings = new Set<string>(
  OPERATOR_SETTINGS.filter((row) => row.timing === 'authoring').map(settingId),
);

function explainUnavailableSetting(row: PopupListRow): PopupListRow {
  if (row.enabled !== false || row.section === true) return row;
  return {
    ...row,
    id: `${UNAVAILABLE_SETTING_PREFIX}${row.id}`,
    enabled: true,
    detail: 'Unavailable',
    enterVerb: 'view reason',
    deliberateEnter: undefined,
    controls: undefined,
  };
}

function saveError(cause: unknown, phase: 'prepare' | 'publish' = 'prepare'): string {
  if (!(cause instanceof CliError && cause.code === 'invalid_invocation'))
    configurationFailure(cause, phase);
  if (cause instanceof ConfigRecoveryError) return cause.message;
  if (cause instanceof ConfigRevisionChangedError)
    return 'File changed. Review the current value and retry.';
  if (cause instanceof ConfigSymlinkError)
    return 'The selected config is a symbolic link. Choose a regular config file.';
  if (cause instanceof ConfigWriteRefusedError) return 'Check the selected config and reload.';
  if (cause instanceof ConfigWriteSizeError)
    return 'Could not save. The resulting config exceeds the 256 KiB file size limit.';
  if (cause instanceof RepositoryConfigTargetError) return cause.message;
  if (cause instanceof CliError && cause.code === 'invalid_invocation')
    return flowLine(cause.message);
  return 'Could not save. Check the selected config and try again.';
}

function settingsTarget(port: OperatorSettingsPort) {
  const target = reviewedPath(displayPath(port.target, displayRoots(undefined, port.home)));
  const fileLabel = reviewedPath(basename(port.target));
  const targetSummary = displayWidth(target) <= 42 ? target : clipLine(`…/${fileLabel}`, 42);
  const header = `Editing ${targetSummary}${port.explicit ? ' (--config)' : ''}`;
  return { target, fileLabel, targetSummary, header };
}
function countInput(
  row: Extract<OperatorSetting, { kind: 'count' }>,
  value: SettingValue | undefined,
) {
  const initial = value ?? row.bounds.suggested ?? row.bounds.min;
  return row.unit === 'percent' && typeof initial === 'number'
    ? String(Math.max(1, Math.round(initial * 100)))
    : String(initial);
}
function historyKind(id: string): 'chats' | 'workflows' | 'activity' {
  if (id === 'workflow-history') return 'workflows';
  if (id === 'activity-history') return 'activity';
  return 'chats';
}

export function openOperatorSettings(
  request: SettingsOpenRequest,
  port: OperatorSettingsPort,
  anchor?: SettingsAnchor,
): PopupOpenResult {
  switch (request.section) {
    case 'diagnostics':
      return openDiagnostics(request, port);
    case 'updates':
      return openUpdates(request);
    case 'web':
      return openAccess(request);
  }
  const { host, origin } = request;
  const confinement = request.port.permissions?.confinement;
  const projectConfinement = confinement?.currentProject;
  const atHome = request.port.surface === 'home';
  const available = settingsSectionsFor(atHome);
  const sections = available.filter(
    ({ id }) => id !== 'web' && id !== 'diagnostics' && id !== 'updates',
  );
  const diagnostics = available.find((section) => section.id === 'diagnostics');
  const updates = available.find((section) => section.id === 'updates');
  const webSection = available.find((section) => section.id === 'web');
  const { target, fileLabel, targetSummary, header } = settingsTarget(port);
  const pathStep: PopupContent = {
    kind: 'report',
    lines: ['Operator config', ...pathLines(port.target)],
    page: true,
  };
  const sectionSteps = new Map<SettingsSection, SectionSteps>();
  let safeguardTab = 0;
  const safeguardPositions = new Map<number, string>();
  const specs: PopupStep[] = [
    {
      name: 'Settings',
      content: { kind: 'loading', what: 'Reading settings' },
      enter: 'open',
      controls: [SEARCH, PATH],
      legendKeep: ['Enter', '/', 'f'],
    },
    {
      name: 'Search',
      back: 0,
      ...(anchor ? { initialFilter: anchor.filter } : {}),
      content: { kind: 'loading', what: 'Reading settings' },
      filter: true,
      legendKeep: ['Enter'],
      closeGivesWay: true,
    },
    { name: 'Config file', back: 0, content: pathStep },
  ];
  for (const section of sections) {
    const list = specs.length;
    const steps = {
      section: section.id,
      list,
      number: list + 1,
      choice: list + 2,
      confirm: list + 3,
      path: list + 4,
      money: list + 5,
    };
    sectionSteps.set(section.id, steps);
    specs.push(
      {
        name: `${section.label} · ${section.id}`,
        back: 0,
        content: { kind: 'list', rows: [] },
        controls: [SEARCH, PATH],
        legendKeep: ['Enter', 'd', 'f', '/'],
        closeGivesWay: true,
      },
      {
        name: 'Edit value',
        back: list,
        content: report([]),
        filter: true,
        integerEntry: true,
        deliberateEnter: true,
        wholeReport: true,
        enter: 'save',
        closeGivesWay: true,
      },
      { name: 'Choose value', back: list, content: { kind: 'form' }, enter: 'apply' },
      {
        name: 'Confirm',
        back: list,
        content: report([]),
        holds: 'chord',
        chordOnDemand: true,
        chord: { verb: 'save' },
      },
      { name: 'Config file', back: list, content: pathStep },
      {
        name: 'Edit amount',
        back: list,
        content: report([]),
        filter: true,
        textEntry: true,
        deliberateEnter: true,
        wholeReport: true,
        enter: 'save',
        closeGivesWay: true,
      },
    );
  }
  // Reviewer models use the current provider's catalog. Both specialized editors return to safeguards.
  const safeguardsList = sectionSteps.get('safeguards')?.list;
  let pickStep: number | undefined;
  if (safeguardsList !== undefined) {
    pickStep = specs.length;
    specs.push({
      name: 'Reviewer model',
      back: safeguardsList,
      content: { kind: 'list', rows: [] },
      filter: true,
      legendKeep: ['Enter'],
      closeGivesWay: true,
    });
  }
  const projectConfirm = specs.length;
  const projectReturn = safeguardsList ?? 0;
  specs.push({
    name: 'Confirm project setting',
    back: projectReturn,
    content: report([]),
    waitForResult: true,
    holds: 'chord',
    chordOnDemand: true,
    deliberateEnter: true,
    chord: { verb: 'confirm', disarmOnResize: true },
  });
  const checkCommand = specs.length;
  specs.push(
    {
      name: 'Check a command',
      back: projectReturn,
      content: report([
        'Preview file and network access without running anything.',
        'Use a command such as pnpm test. Avoid secrets.',
      ]),
      textEntry: true,
      filter: true,
      deliberateEnter: true,
      exactPaste: true,
      entryLabel: 'Command',
      entryDisplay: scrubPopupText,
      enter: 'preview',
    },
    {
      name: 'Command access',
      back: checkCommand,
      content: report([]),
      enter: 'edit',
    },
  );
  const packageCommand = specs.length;
  specs.push({
    name: 'Prepare dependencies',
    back: projectReturn,
    content: report([
      'Enter the exact offline command, for example pnpm test. Review packages before downloading. No command starts here.',
    ]),
    textEntry: true,
    filter: true,
    deliberateEnter: true,
    exactPaste: true,
    entryLabel: 'Command',
    entryDisplay: scrubPopupText,
    enter: 'review',
  });
  const transferStep = specs.length;
  specs.push({ name: 'Package download', back: projectReturn, content: report([]) });
  let transferCancel: AbortController | undefined;
  const offlineLoading = specs.length;
  specs.push({ name: 'Offline tools', back: projectReturn, content: report([]) });
  let offlineCancel: AbortController | undefined;
  const offlineStep = specs.length;
  specs.push({
    name: 'Offline tools',
    back: projectReturn,
    content: report([]),
    waitForResult: true,
    holds: 'chord',
    chordOnDemand: true,
    deliberateEnter: true,
    chord: { verb: 'confirm', disarmOnResize: true },
  });
  let offlinePending:
    | import('../engine/tool-host/confinement/offline-project.js').OfflineReview
    | undefined;
  let offlineArmed = false;
  let offlineAttempt = 0;
  type ProjectSetting = {
    readonly seen: Exclude<CurrentProjectConfinementStatus, { kind: 'unavailable' }>;
    readonly granted: boolean;
    readonly runtime: string | undefined;
  };
  let pendingProject: ProjectSetting | undefined;
  let projectArmed = false;
  let refreshingSetup = false;
  let projectReview: readonly string[] = [];
  const maintenance = sectionSteps.get('maintenance')?.list;
  const restore = specs.length;
  const receipt = restore + 1;
  if (maintenance !== undefined) {
    specs.push(
      {
        name: RESTORE,
        back: maintenance,
        content: report([]),
        holds: 'chord',
        chordOnDemand: true,
        chord: { verb: 'restore defaults' },
      },
      { name: 'Result', back: maintenance, content: report([]) },
    );
  }

  const titleStep = specs.length;
  const titleList = sectionSteps.get('requests')?.list;
  const titles = port.titles;
  type TitleState = ReturnType<TitleOperator['read']>;
  let titleSeen: TitleState | undefined;
  let titleReadFailed = false;
  let titleReview: TitleState | undefined;
  let titleArmed = false;
  if (titleList !== undefined && titles) {
    specs.push({
      name: 'Automatic chat titles',
      back: titleList,
      content: report([]),
      holds: 'chord',
      chordOnDemand: true,
      chord: { verb: 'enable' },
    });
  }
  function titleRows(): PopupListRow[] {
    if (!titles) return [];
    if (titles.unsupported)
      return [
        explainUnavailableSetting({
          id: 'titles-host',
          label: 'Automatic chat titles',
          enabled: false,
          reason: titles.unsupported,
          effect:
            'This CLI cannot change earlier permission. To withdraw it, use a supported CLI with the same operator file.',
        }),
      ];
    try {
      titleSeen = titles.read();
      titleReadFailed = false;
    } catch (cause) {
      if (!titleReadFailed) classified('storage_failed', cause);
      titleReadFailed = true;
      titleSeen = undefined;
    }
    const seen = titleSeen;
    if (!seen)
      return [
        {
          id: 'titles-read',
          label: 'Automatic chat titles',
          detail: 'Unconfirmed',
          deliberateEnter: true,
          enterVerb: 'check again',
          effect:
            'Cannot read permission. Earlier access may still apply. Check again before changing it.',
        },
      ];
    const exactTarget = exactReviewPath(port.target);
    const canReview = exactTarget && seen.target && titleDestination(seen.target);
    const effect =
      'New chats on this connection across projects. One extra request uses part of your first task. Edit locally with /rename.';
    const reset: PopupListRow = {
      id: 'titles-reset',
      label:
        seen.active && !seen.enabled ? 'Stop earlier title permission' : 'Reset title permission',
      detail: 'Keep saved names',
      deliberateEnter: true,
      enterVerb: 'stop',
      effect:
        'Stop across open CLIs using this operator file. Cancel pending title requests. A request already sent may still count.',
    };
    const titleStatus = () => {
      if (seen.enabled) return 'On · this CLI';
      if (seen.active) return 'Earlier permission';
      return 'Off';
    };
    return [
      {
        id: 'titles-automatic',
        label: 'Automatic chat titles',
        detail: titleStatus(),
        enterVerb: seen.enabled ? 'turn off' : 'review',
        deliberateEnter: true,
        enabled: !!canReview || seen.enabled,
        ...(canReview
          ? { effect }
          : {
              reason: !exactTarget
                ? 'Cannot display the complete operator file. Choose another target.'
                : 'Requires a reviewed keyless local chat model with a verified zero price and spare request capacity.',
            }),
      },
      reset,
    ];
  }
  function finishTitleSetting(
    context: PopupContext,
    enable: boolean,
    before: TitleState | undefined,
  ) {
    if (!titles || titleList === undefined || !before) return;
    titleReview = undefined;
    titleArmed = false;
    let message: string;
    try {
      assertAdmitting(context);
      titles.change(before, enable);
      message = enable
        ? 'On for new chats in this CLI.'
        : 'Off. Names kept. Sent requests may still count.';
    } catch (cause) {
      if (!context.signal.aborted) {
        classified('persistence_failed', cause);
        // Rebuilding the same setting must not repeat the failed change.
        titleReadFailed = true;
      }
      message = enable
        ? 'Change unconfirmed. Review permission again.'
        : 'Stop unconfirmed. Close other CLIs and retry.';
    }
    paintSections(context);
    context.setContent(titleList, sectionView('requests', 'titles-automatic'));
    context.goToStep(titleList);
    context.notify(message);
  }
  function openTitleReview(context: PopupContext) {
    if (!titles || !titleSeen?.target) return;
    const recipient = titleDestination(titleSeen.target);
    const file = exactReviewPath(port.target);
    if (!file || !recipient) {
      context.notify('Cannot display the complete destination. Titles stay off.');
      return;
    }
    titleReview = titleSeen;
    titleArmed = false;
    context.setContent(
      titleStep,
      {
        ...report([
          'Enable automatic chat titles?',
          'For this operator file across all projects',
          file,
          'Only new chats in this CLI on this connection.',
          ...recipient,
          'Send up to 2 KiB of your first saved task with the title instruction. No attachments or replies.',
          'Save the resulting name in local chat history.',
          'Use /rename to edit. Stop here to keep future names local.',
          ...(titleSeen.active ? ['Replaces the earlier title permission.'] : []),
          'Review all rows before confirming.',
        ]),
        page: true,
      },
      [],
      'review permission',
    );
    context.goToStep(titleStep);
  }

  let loaded: LoadedConfig | undefined;
  let result: string | undefined;
  let draft: Draft | undefined;
  let pending: PendingSave | undefined;
  let pendingRestore: PreparedPreferenceRestore | undefined;
  let restorePreparation: symbol | undefined;
  let searchedFrom = anchor?.from ?? 0;
  const config = (): GlobalConfig => loaded?.globalConfig ?? {};

  const activeLimit = (row: OperatorSetting): string | undefined => {
    if (row.kind !== 'count' || loaded === undefined) return;
    if (row.webLimit !== undefined) {
      if (!atHome && port.activeLimits !== undefined)
        return `This chat: ${valueLabel(row, port.activeLimits()[row.webLimit])}`;
      return `Next chat: ${valueLabel(row, configuredSetting(config(), row))}`;
    }
    if (row.chatLimit === undefined) return;
    const { value, source } = describeChatLimit(
      row.chatLimit,
      loaded.projectConfig?.chat,
      loaded.workspaceConfig?.chat,
      loaded.globalConfig,
    );
    const next = `Next chat: ${valueLabel(row, value ?? row.default)} (${source})`;
    if (atHome || !port.activeLimits) return next;
    const active = port.activeLimits()[row.chatLimit];
    const initial =
      row.chatLimit === 'max_turns' || row.chatLimit === 'max_tool_turns'
        ? port.activeSources?.[row.chatLimit]
        : undefined;
    const limitOwner = () => {
      if (!initial) return '';
      if (initial.value === active) return ' (' + initial.source + ')';
      if (active !== undefined && (initial.value === undefined || active < initial.value))
        return ' (lower agent limit)';
      return ' (session)';
    };
    const owner = limitOwner();
    return `This chat: ${valueLabel(row, active)}${owner} · ${next}`;
  };

  const activeBudgetOwner = (
    name: keyof NonNullable<OperatorSettingsPort['activeBudgets']>,
    active: number | undefined,
    workerMissing: boolean,
  ) => {
    const pin = port.activeSources?.[name];
    return !workerMissing && pin && pin.value === active && active ? ' (' + pin.source + ')' : '';
  };
  const workerDetails = (row: OperatorSetting, editing = false): string[] => {
    if (!loaded || row.name !== 'delegation_max_active') return [];
    const layers = [loaded.projectConfig?.chat, loaded.workspaceConfig?.chat] as const;
    const next = describeLiveWorkers(...layers, loaded.globalConfig);
    const lines = ['On reload: ' + workerLabel(row, next)];
    if (!atHome) {
      const pin = port.activeSources?.delegation_max_active;
      const current = port.activeMaxWorkers;
      const active = () => {
        if (port.workerAvailable === false) return 'Workers unavailable';
        if (current === undefined) return 'Unavailable';
        return pin?.value === current ? workerLabel(row, pin) : valueLabel(row, current);
      };
      lines.unshift('This chat: ' + active());
    }
    if (!editing && configuredSetting(config(), row) !== undefined)
      lines.push('Reset: ' + workerLabel(row, describeLiveWorkers(...layers, undefined)));
    return lines;
  };
  const budgetDetails = (row: OperatorSetting, editing = false): string[] => {
    if (loaded === undefined || !isBudgetKey(row.name)) return [];
    const project = loaded.projectConfig?.chat;
    const workspace = loaded.workspaceConfig?.chat;
    const { value, source, warnOnly } = describeBudget(
      row.name,
      project,
      workspace,
      loaded.globalConfig,
    );
    const next = row.timing === 'user-turn' ? 'Next user turn' : 'On reload';
    const money = row.name === 'chat_max_cost_microcents';
    const warning = warnOnly ? ' · warn only' : '';
    const lines = [`${next}: ${valueLabel(row, value)} (${source})${warning}`];
    if (!atHome && row.name !== 'chat_max_total_tokens') {
      const active = port.activeBudgets?.[row.name];
      const warn = money && port.activeCostWarn && active ? ' · warn only' : '';
      const workerMissing = !money && port.workerAvailable === false;
      const activeBudget = () => {
        if (workerMissing) return 'Workers unavailable';
        if (port.activeBudgets) return valueLabel(row, active);
        return 'Unavailable';
      };
      const shown = activeBudget();
      const owner = activeBudgetOwner(row.name, active, workerMissing);
      lines.unshift(`This chat: ${shown}${owner}${warn}`);
    }
    if (!editing && configuredSetting(config(), row) !== undefined) {
      const reset = describeBudget(row.name, project, workspace, undefined);
      lines.push(
        `Reset: ${valueLabel(row, reset.value)} (${reset.source})${reset.warnOnly ? ' · warn only' : ''}`,
      );
    }
    return lines;
  };

  const displayHint = (row: OperatorSetting): string | undefined => {
    const prefs = config().preferences;
    const current = port.display?.snapshot();
    if (current && row.name === 'terminal_palette_v1') {
      if (current.palette === 'off') return 'Colour is off here. Your saved choice is kept.';
      if (
        current.palette === 'terminal' &&
        prefs?.terminal_palette_v1?.startsWith('pastel') &&
        port.display?.preview(prefs.terminal_palette_v1) === 'terminal'
      )
        return 'Used now: Terminal. Pastels need truecolour.';
      return 'Used now: ' + valueLabel(row, current.palette);
    }
    if (current && row.name === 'reduce_motion')
      return current.mode === 'inline'
        ? 'Used now: still. Inline does not use motion.'
        : 'Used now: ' + valueLabel(row, current.reduceMotion);
    return undefined;
  };
  const terminalHint = (row: OperatorSetting): string | undefined => {
    const immediate = displayHint(row);
    if (immediate !== undefined) return immediate;
    const prefs = config().preferences;
    const mode = resolveRenderMode({
      outputMode: 'tui',
      noAltScreenFlag: port.noAltScreen,
      configAltScreen: prefs?.alt_screen,
    });
    const mouse = resolveMouseMode({
      renderMode: mode,
      noMouseFlag: port.noMouse,
      configMouse: prefs?.mouse,
    });
    if (row.name === 'alt_screen' && port.noAltScreen)
      return 'This invocation uses --no-alt-screen.';
    if (row.name === 'mouse' && (port.noMouse || mode !== 'alt'))
      return port.noMouse
        ? 'This invocation uses --no-mouse.'
        : 'On next start, mouse reporting needs the alternate screen.';
    if (row.name === 'copy_on_select' && !mouse)
      return 'On next start, copy on select needs mouse reporting.';
    return undefined;
  };

  const compactionHint = (row: OperatorSetting): string | undefined => {
    if (loaded === undefined || (row.name !== 'auto_compact' && row.name !== 'compact_threshold'))
      return;
    const effective = describeCompactionPreference(
      row.name,
      loaded.projectConfig?.chat,
      loaded.workspaceConfig?.chat,
      loaded.globalConfig,
    );
    return `Next chat: ${valueLabel(row, effective.value ?? row.default)} (${effective.source}).`;
  };

  const resetHint = (row: OperatorSetting): string => {
    const project = loaded?.projectConfig?.chat;
    const workspace = loaded?.workspaceConfig?.chat;
    const chatLimitKey = () => {
      if (row.kind === 'count' && row.chatLimit !== undefined) return row.chatLimit;
      if (row.name === 'auto_compact' || row.name === 'compact_threshold') return row.name;
      return undefined;
    };
    const key = chatLimitKey();
    if (key !== undefined) {
      if (
        row.kind === 'count' &&
        row.chatLimit !== undefined &&
        row.default !== undefined &&
        ((project?.[row.chatLimit] ?? 0) > row.default ||
          (workspace?.[row.chatLimit] ?? 0) > row.default)
      )
        return 'Reset conflicts with a repository limit.';
      const layer = project?.[key] ?? workspace?.[key];
      if (layer !== undefined)
        return `Reset: ${valueLabel(row, layer)} (${project?.[key] !== undefined ? 'Project' : 'Workspace'})`;
    }
    return `Reset: ${valueLabel(row, row.default)} (Default)`;
  };

  const nodeTestConfinementAvailable = () => canEnableNodeTestConfinement(confinement?.peek());
  const canReviewProject = (
    project: Exclude<CurrentProjectConfinementStatus, { kind: 'unavailable' }>,
  ) => {
    if (project.kind === 'granted' || nodeTestConfinementAvailable()) return true;
    // A changed checkout has neither a grant nor a selected runtime. Setup
    // cannot use the old record, so let the operator review this checkout first.
    const state = confinement?.peek();
    return (
      project.replaced === true &&
      state?.kind === 'unavailable' &&
      (state.reason === 'current-project-runtime-required' ||
        state.reason === 'node-launch-unverified')
    );
  };
  const nodeTestConfinementBlocker = (state: ConfinementState | undefined): string => {
    if (state?.kind === 'off')
      return 'Confinement is off here. Check [preferences].confinement in the operator config.';
    if (state?.kind === 'unavailable') {
      const limit = nodePlatformLimit(state.reason);
      return limit
        ? limit + ' You can keep your current Node installation.'
        : `${unavailableDetail(state)}. See /doctor.`;
    }
    if (confinement !== undefined && state === undefined)
      return 'Checking this checkout for confinement.';
    return 'Requires a qualified macOS profile. See /doctor.';
  };
  const nodeTestConfinementHint = () => {
    const command = qualifiedNodeTestCommand(confinement?.peek());
    return command === undefined ? undefined : `In Auto use ${command}.`;
  };
  const rowView = (row: OperatorSetting): PopupListRow => {
    const configured = configuredSetting(config(), row);
    const tail = configured === undefined ? '' : ' · saved';
    const on =
      row.kind === 'count' && row.default === undefined && configured !== undefined ? 'On · ' : '';
    const confinementState = row.name === 'node_test_confinement' ? confinement?.peek() : undefined;
    const inactiveNodeSetting =
      configured === true && confinementState?.kind === 'unavailable'
        ? nodePlatformLimit(confinementState.reason)
        : undefined;
    const awaitingNodeProfile =
      row.name === 'node_test_confinement' &&
      configured !== true &&
      !canEnableNodeTestConfinement(confinementState);
    const skillsPaused =
      row.table === 'skills' &&
      (configured ?? row.default) === true &&
      (loaded?.config.instructions.enabled ?? config().instructions?.enabled) === false;
    const settingDetail = () => {
      if (inactiveNodeSetting) return 'On · saved · unavailable here';
      if (skillsPaused) return 'Paused · instructions off';
      return `${on}${valueLabel(row, configured ?? row.default)}${tail}`;
    };
    const common = {
      id: settingId(row),
      detail: settingDetail(),
      match: `${row.detail} ${row.name.replaceAll('_', ' ')} ${row.tasks ?? ''}`,
    };
    const resolved = activeLimit(row);
    const special = row.section === 'terminal' ? terminalHint(row) : undefined;
    const display = row.section === 'terminal' ? port.display?.snapshot() : undefined;
    const appliedDisplayValue = () => {
      if (display === undefined) return undefined;
      if (row.name === 'alt_screen') return display.mode === 'alt';
      if (row.name === 'mouse') return display.mouse;
      if (row.name === 'copy_on_select') return display.copyOnSelect;
      return undefined;
    };
    const used = appliedDisplayValue();
    const extra = [
      ...workerDetails(row),
      ...budgetDetails(row),
      resolved,
      used === undefined ? undefined : 'Used now: ' + valueLabel(row, used),
      special,
      compactionHint(row),
      configured !== undefined && row.section !== 'delegation' ? resetHint(row) : undefined,
      skillsPaused ? 'Skills is set to On. Turn on Instructions and rules to use it.' : undefined,
      row.name === 'auto_compact' ? 'An authored agent can set its own memory policy.' : undefined,
      row.table === 'reviewer' && row.name === 'mode'
        ? 'A review sends your eligible recent typed messages and the command as shown to the session’s model provider.'
        : undefined,
      row.name === 'node_test_confinement' ? nodeTestConfinementHint() : undefined,
      row.kind === 'count' && !isBudgetKey(row.name)
        ? `Range: ${String(row.bounds.min)}–${String(row.bounds.max)}${row.unit === 'percent' ? '%' : ''}`
        : undefined,
      row.section === 'limits' &&
      row.kind === 'count' &&
      row.chatLimit !== undefined &&
      row.default === undefined &&
      (port.activeMode?.() ?? loaded?.config.chat.defaultMode) === 'auto'
        ? 'Off removes this operator limit. Approval and budget checks still apply.'
        : undefined,
      row.name === 'prompt_cache' && config().preferences?.prompt_cache_ttl === '1h'
        ? 'The requested 1h lifetime currently uses 5m.'
        : undefined,
    ].filter((item) => item !== undefined);
    return {
      ...common,
      label: row.label,
      ...(awaitingNodeProfile
        ? {
            enabled: false,
            reason: nodeTestConfinementBlocker(confinementState),
          }
        : {}),
      effect:
        inactiveNodeSetting ??
        (isBudgetKey(row.name) && row.timing !== 'user-turn'
          ? row.detail
          : `${row.detail} ${timing(row)}`),
      effectDetails: extra,
      enterVerb: row.kind === 'toggle' ? 'toggle' : 'edit',
      ...(row.kind === 'toggle' ? { deliberateEnter: true } : {}),
      controls: [
        SEARCH,
        PATH,
        ...(configured === undefined
          ? []
          : [
              row.kind === 'count' && row.default === undefined
                ? { ...RESET, verb: 'turn off' }
                : RESET,
            ]),
      ],
    };
  };

  const modelRows = (): PopupListRow[] => {
    const state = confinement?.peek();
    const confinementStatus = state?.kind === 'active' ? 'ready' : state?.kind;
    return LINKS.filter(({ id }) => id !== 'mcp' && settingsAvailable(request.port, id)).map(
      ({ id, label, detail, effect }) => ({
        id: `link:${id}`,
        label,
        detail,
        enterVerb: 'open',
        effect:
          id === 'models' && atHome
            ? 'Choose the default model and reasoning effort for new chats.'
            : id === 'mode' && atHome
              ? 'Choose the mode that new chats start in. It controls when Relavium asks for approval.'
              : effect,
        effectDetails:
          id === 'permissions' && confinementStatus !== undefined
            ? [`Confinement is ${confinementStatus}.`]
            : undefined,
      }),
    );
  };

  const safeguardRows = (tab = 0): PopupListRow[] => {
    const auto = port.autoRisks === undefined ? [] : [autoRisksRow(port.autoRisks, [SEARCH, PATH])];
    if (tab === 1) return auto;
    const reviewer = OPERATOR_SETTINGS.filter((row) => row.table === 'reviewer').map((row) =>
      rowView(row),
    );
    if (tab === 3) return reviewer;
    const confinementState = confinement?.peek();
    const rows = OPERATOR_SETTINGS.filter((row) => row.name === 'command_isolation').map((row) =>
      rowView(row),
    );
    rows.push(
      {
        id: 'check-command',
        label: 'Check a command',
        detail: 'Preview only',
        enterVerb: 'preview',
        effect: 'Check the saved preference without running a command or granting access.',
        ...(confinementState
          ? {
              effectDetails: [
                (atHome ? 'New chats · ' : 'This chat · ') + isolationSummary(confinementState),
              ],
            }
          : {}),
      },
      ...OPERATOR_SETTINGS.filter((row) => row.name === 'node_test_confinement').map((row) =>
        rowView(row),
      ),
    );
    const offline = confinement?.offline;
    if (offline) {
      const status = offline.state();
      const offlineStatus = () => {
        if (status === 'selected') return 'Selected';
        if (status === 'off') return 'Optional';
        return status;
      };
      rows.push({
        id: 'offline-setup',
        label: status === 'uncertain' ? 'Inspect offline cleanup' : 'Offline tools',
        detail: offlineStatus(),
        enterVerb: 'review',
        effect:
          'Check local Docker and review project access for TypeScript, Vitest, pnpm and Turbo. No download or command.',
      });
      if (status === 'selected' || status === 'uncertain' || status === 'unavailable')
        rows.push({
          id: 'offline-withdraw',
          label: 'Withdraw offline access',
          enterVerb: 'review',
          effect: 'Stop future jobs and pending file transfers for this folder.',
        });
      if (status === 'selected' && offline.packages) {
        const prepared = offline.prepared();
        rows.push(
          prepared
            ? {
                id: 'offline-forget',
                label: 'Discard prepared packages',
                detail: prepared,
                enterVerb: 'discard',
                effect: 'Forget the private copy. Completed downloads cannot be undone.',
              }
            : {
                id: 'offline-packages',
                label: 'Prepare dependencies',
                detail: 'For one command',
                enterVerb: 'choose',
                effect:
                  'Review public packages from the project lockfile. The command stays offline.',
              },
        );
      }
      if (offline.pending().length)
        rows.push({
          id: 'offline-discard',
          label: 'Discard pending files',
          enterVerb: 'review',
          effect: 'Drop pending proposals without changing the project.',
        });
      for (const item of offline.pending())
        rows.push({
          id: 'offline-file-' + item.key,
          label: scrubPopupText(item.title),
          enterVerb: 'review',
          effect:
            'Compare one proposed file before applying it. Closing the chat discards pending changes.',
        });
    }
    const project = projectConfinement?.status();
    if (
      project?.kind === 'unavailable' ||
      (confinementState?.kind === 'unavailable' &&
        confinementState.reason === 'current-project-unverified')
    ) {
      rows.push({
        id: 'project-confinement-retry',
        label: 'Check project access again',
        effect: 'Relavium couldn’t verify this checkout or its settings. Retry the local check.',
        enterVerb: 'check again',
      });
    }
    if (project !== undefined) {
      const grantReady = project.kind !== 'unavailable' && canReviewProject(project);
      rows.push({
        id: 'project-confinement-grant',
        label: 'Current project confinement',
        detail:
          project.kind === 'granted'
            ? 'Access granted'
            : project.kind === 'off' && project.replaced === true
              ? 'Project changed · review access'
              : 'Access off',
        enabled: project.kind !== 'unavailable' && grantReady,
        ...(project.kind === 'unavailable'
          ? { reason: 'The project settings could not be read.' }
          : !grantReady
            ? { reason: nodeTestConfinementBlocker(confinementState) }
            : {}),
        effect:
          project.kind === 'granted'
            ? 'Review withdrawing access across chats. Eligible Node tests will lose access to a private copy of this checkout.'
            : 'The grant applies to this project across chats. Protected and Isolated include approved Node tests outside Auto.',
        enterVerb: project.kind === 'granted' ? 'review withdrawal' : 'review access',
      });
      const profile = refreshingSetup ? undefined : confinement?.nodeSetup?.profile();
      const platformLimit =
        confinementState?.kind === 'unavailable'
          ? nodePlatformLimit(confinementState.reason)
          : undefined;
      if (project.kind !== 'unavailable') {
        const setupBlocked = () => {
          if (profile === undefined) {
            if (refreshingSetup) return 'Checking this checkout for confinement.';
            if (project.replaced === true)
              return 'Review Current project confinement for this checkout first.';
            return (
              platformLimit ?? 'Node setup is unavailable for this Mac or checkout. See /doctor.'
            );
          }
          return undefined;
        };
        rows.push({
          id: 'project-confinement-node',
          label: 'Node for confined tests',
          detail:
            project.runtime === undefined
              ? 'Relavium’s Node'
              : flowLine(reviewedPath(project.runtime)),
          enabled: profile !== undefined,
          reason: setupBlocked(),
          effect:
            profile === undefined
              ? undefined
              : 'Check this Mac for a compatible copy. Nothing downloads or changes without review.',
          effectDetails:
            project.runtime === undefined
              ? ['Relavium’s Node is the executable that started this Relavium process.']
              : undefined,
          enterVerb: 'find Node',
        });
        if (project.runtime !== undefined)
          rows.push({
            id: 'project-confinement-node-default',
            label: 'Use Relavium’s Node for confined tests',
            effect: 'Clear the project’s executable choice and use the Node that starts Relavium.',
            enterVerb: 'review',
          });
      }
    }
    if (tab === 2) return rows;
    return [
      ...auto,
      {
        id: 'confinement-heading',
        label: 'Confinement',
        section: true,
        sectionStyle: 'divider',
        enabled: false,
      },
      ...rows,
      {
        id: 'reviewer-heading',
        label: 'Reviewer',
        section: true,
        sectionStyle: 'divider',
        enabled: false,
      },
      ...reviewer,
    ];
  };

  const installReport = (): PopupContent => {
    const dir = loaded?.projectConfigDir;
    const platform =
      process.platform === 'darwin'
        ? 'macOS'
        : process.platform === 'win32'
          ? 'Windows'
          : process.platform === 'linux'
            ? 'Linux'
            : process.platform;
    return {
      kind: 'report',
      page: true,
      lines: [
        `Relavium ${CLI_VERSION}${CLI_VERSION === '0.0.0-dev' ? ' · source run' : ''}`,
        `${platform} ${process.arch} · Node ${process.versions.node}`,
        `Settings display: ${host.getSnapshot().placement === 'overlay' ? 'alternate screen' : 'inline'}`,
        'Local execution · model requests go to the configured provider.',
        ...(process.argv[1] === undefined ? [] : ['Launch entry', ...pathLines(process.argv[1])]),
        'Operator config' + (port.explicit ? ' (--config)' : ''),
        ...pathLines(port.target),
        'Operator home',
        ...pathLines(port.home),
        'History database',
        ...pathLines(join(port.home, '.relavium', 'history.db')),
        ...(loaded === undefined
          ? ['Repository configuration: could not be read']
          : dir === undefined
            ? ['Repository configuration: none']
            : [
                'Repository layers (read-only)',
                ...(loaded?.projectConfig === undefined
                  ? []
                  : pathLines(join(dir, 'project.toml'))),
                ...(loaded?.workspaceConfig === undefined
                  ? []
                  : pathLines(join(dir, 'workspace.toml'))),
              ]),
        ...(request.openDoctor === undefined ? ['For local checks, open /doctor.'] : []),
      ],
    };
  };

  const sectionView = (section: SettingsSection, initialRow?: string): PopupContent => {
    if (section === 'install') return installReport();
    if (section === 'safeguards') {
      const rows = safeguardRows(safeguardTab).map(explainUnavailableSetting);
      return {
        kind: 'list',
        lead: result === undefined ? header : `${header} · ${result}`,
        rows,
        tabs: { labels: SAFEGUARD_TABS, selected: safeguardTab },
        initialRow: initialRow ?? safeguardPositions.get(safeguardTab),
      };
    }
    if (section === 'maintenance')
      return {
        kind: 'list',
        initialRow,
        rows: [
          ...(port.history?.chats && port.history.chatsChanged
            ? [
                {
                  id: 'chat-history',
                  label: 'Chat history',
                  match: CHAT_HISTORY_ALIASES,
                  detail: 'This folder',
                  effect:
                    'Move selected chats to Deleted chats or restore them. Chats stay on disk. Runs stay where they are.',
                  enterVerb: 'open',
                },
              ]
            : []),
          ...(port.history?.workflows
            ? [
                {
                  id: 'workflow-history',
                  label: 'Workflow runs',
                  detail: 'This folder',
                  match: WORKFLOW_HISTORY_ALIASES,
                  effect:
                    'Move or restore selected finished runs and their pins. Run data stays on disk.',
                  enterVerb: 'open',
                },
              ]
            : []),
          ...(port.history?.activity
            ? [
                {
                  id: 'activity-history',
                  label: 'Agent & inline runs',
                  detail: 'This folder',
                  match: ACTIVITY_HISTORY_ALIASES,
                  effect:
                    'Move or restore Activity summaries for saved chats. Conversation text stays unchanged.',
                  enterVerb: 'open',
                },
              ]
            : []),
          ...(port.history === undefined
            ? []
            : [
                {
                  id: 'archive-history',
                  label: 'Archive local history',
                  detail: 'This project',
                  effect:
                    'Move finished chats and runs, including failed or canceled runs, out of History and Resume. You can restore them later.',
                  enterVerb: 'review',
                },
                {
                  id: 'restore-history',
                  label: 'Restore archived history',
                  detail: 'This project',
                  effect:
                    'Choose a local archive to bring its conversations and runs back to History and Resume.',
                  enterVerb: 'open',
                },
              ]),
          {
            id: 'restore',
            label: RESTORE,
            match: 'reset settings restore defaults',
            detail: process.platform === 'win32' ? 'Unavailable' : 'Review saved settings',
            enabled: loaded !== undefined && process.platform !== 'win32',
            reason:
              process.platform === 'win32'
                ? RESTORE_UNAVAILABLE
                : loaded === undefined
                  ? 'Repair the operator config first.'
                  : undefined,
            effect:
              'Preview the defaults, then clear saved editable preferences. A private copy keeps the previous file available for recovery.',
            enterVerb: 'review',
          },
        ].map(explainUnavailableSetting),
      };
    return {
      kind: 'list',
      lead: result === undefined ? header : `${header} · ${result}`,
      rows:
        section === 'models'
          ? modelRows()
          : [
              ...(section === 'requests' ? titleRows() : []),
              ...(section === 'catalog' && port.catalog !== undefined
                ? [
                    {
                      id: 'signed-catalog',
                      label: 'Signed catalog',
                      detail: 'Status, changes and updates',
                      enterVerb: 'open',
                    },
                  ]
                : []),
              ...(section === 'delegation' && request.port.workerChoices
                ? [
                    {
                      id: 'worker-permissions',
                      label: 'Model permissions',
                      detail: 'Inspect, change or withdraw for this chat',
                    },
                  ]
                : []),
              ...OPERATOR_SETTINGS.filter((row) => row.section === section).map((row) =>
                rowView(row),
              ),
            ],
      initialRow,
    };
  };

  const shortcuts: PopupListRow[] = LINKS.filter(
    ({ id }) => (id === 'permissions' || id === 'mcp') && settingsAvailable(request.port, id),
  ).map(({ id, label, detail, effect }) => ({
    id: 'link:' + id,
    label,
    detail,
    effect,
    match: effect + ' tools',
    enterVerb: 'open',
  }));
  if (webSection && port.web)
    shortcuts.unshift({
      id: webSection.id,
      label: webSection.label,
      detail: 'Open /settings web',
      effect: webSection.effect,
      match: 'search page fetch domain internet web tools',
      enterVerb: 'open',
    });
  if (updates)
    shortcuts.push({
      id: updates.id,
      label: updates.label,
      effect: updates.effect,
      match: 'update updates upgrade version install release automatic notifications /update',
      enterVerb: 'open',
    });
  if (diagnostics)
    shortcuts.push({
      id: diagnostics.id,
      label: diagnostics.label,
      effect: diagnostics.effect,

      match: 'diagnose diagnostics logs support crash crashes warnings errors fatal',
      enterVerb: 'open',
    });
  const historyHelp = explainUnavailableSetting({
    id: 'chat-history-help',
    label: 'Chat history',
    match: [
      'maintenance',
      CHAT_HISTORY_ALIASES,
      WORKFLOW_HISTORY_ALIASES,
      ACTIVITY_HISTORY_ALIASES,
    ].join(' '),
    enabled: false,
    reason:
      'On Home open /settings maintenance and choose Chat history, Workflow runs or Agent & inline runs.',
    effect:
      request.port.surface === 'home-chat'
        ? 'Use /exit to return to Home when ready. Use /resume in this folder to return to a saved chat.'
        : 'Start Relavium without arguments in this folder. In Home, use /resume for saved chats.',
  });
  // Keep frequent tasks together and support tools last, including on a config error.
  const rootRows = (failed: boolean): PopupListRow[] => {
    const rows: PopupListRow[] = [
      ...sections
        .filter(({ id }) => !failed || homeOnlySettingsSection(id))
        .map(({ id, label, effect }) => ({
          id,
          label,
          effect,
          ...(id === 'maintenance' ? { detail: 'Chats, workflow runs, agents & archives' } : {}),
        })),
      ...shortcuts,
      ...(!atHome ? [historyHelp] : []),
    ];
    const order: string[] = [
      'models',
      'maintenance',
      historyHelp.id,
      'context',
      'delegation',
      'limits',
      'requests',
      'web',
      'link:mcp',
      'link:permissions',
      'safeguards',
      'catalog',
      'terminal',
      'updates',
      'diagnostics',
      'install',
    ];
    return rows.sort((left, right) => order.indexOf(left.id) - order.indexOf(right.id));
  };
  const searchSections = new Map<string, SettingsSection>();

  const paintSections = (context: PopupContext): void => {
    searchSections.clear();
    const rows: PopupListRow[] = [...shortcuts];
    const authoring: PopupListRow[] = [];
    let install: PopupListRow | undefined;
    for (const { id, label, effect } of sections) {
      const steps = sectionSteps.get(id);
      if (steps === undefined) continue;
      const content = sectionView(id);
      context.setContent(
        steps.list,
        content,
        [SEARCH, PATH],
        id === 'install' && request.openDoctor !== undefined ? 'run local checks' : undefined,
      );
      if (id === 'install') {
        install = {
          id,
          label,
          effect,
          match: 'about platform config path history database version doctor local checks',
          enterVerb: 'go to setting',
        };
        searchSections.set(id, id);
      }
      if (content.kind !== 'list') continue;
      const searchable =
        id === 'safeguards' && safeguardTab !== 0
          ? safeguardRows().map(explainUnavailableSetting)
          : content.rows;
      for (const row of searchable) {
        if (row.section === true || shortcuts.some((action) => action.id === row.id)) continue;
        const unavailable = row.id.startsWith(UNAVAILABLE_SETTING_PREFIX);
        const setting = unavailable ? row.id.slice(UNAVAILABLE_SETTING_PREFIX.length) : row.id;
        const results = authoringSettings.has(setting) ? authoring : rows;
        results.push({
          ...row,
          label: `${label} / ${row.label}`,
          match: [id, row.match, row.effect].filter((part) => part !== undefined).join(' '),
          enterVerb: unavailable ? 'view reason' : 'go to setting',
          deliberateEnter: undefined,
          controls: [],
        });
        searchSections.set(row.id, id);
      }
    }
    if (!atHome) rows.push(historyHelp);
    // Keep history actions first for "workflow runs" and "history".
    // Explicit comparison and rehearsal queries still reach their settings.
    rows.push(...authoring);
    // Prefer actionable settings over matches in the install facts.
    if (install) rows.push(install);
    context.setContent(1, { kind: 'list', lead: header, rows, initialRow: anchor?.selection });
  };

  const read = (context: PopupContext, publishedResult?: string): boolean => {
    try {
      loaded = port.load();
      port.onChatTokenCap?.(loaded.config.chat.maxTotalTokens);
    } catch (cause) {
      classified('configuration_invalid', cause);
      loaded = undefined;
      port.onChatTokenCap?.('unverified');
      const error =
        publishedResult === undefined
          ? LOAD_ERROR
          : {
              ...LOAD_ERROR,
              what: publishedResult,
              next: 'The configuration could not be reloaded. Correct it and retry.',
            };
      if (atHome || shortcuts.length) {
        context.setContent(
          0,
          {
            kind: 'list',
            lead: error.what,
            initialRow: anchor?.selection,
            rows: rootRows(true),
          },
          [REFRESH, PATH],
          'open',
        );
        context.setContent(1, { kind: 'list', rows: shortcuts });
      } else context.setContent(0, error, [REFRESH, PATH], false);
      for (const steps of sectionSteps.values()) {
        const install = steps.section === 'install';
        context.setContent(
          steps.list,
          homeOnlySettingsSection(steps.section) ? sectionView(steps.section) : error,
          [REFRESH, PATH],
          install && request.openDoctor !== undefined
            ? 'run local checks'
            : steps.section === 'maintenance' && port.history !== undefined
              ? 'open'
              : false,
        );
      }
      return false;
    }
    context.setContent(
      0,
      {
        kind: 'list',
        lead: header,
        initialRow: anchor?.selection,
        rows: rootRows(false),
      },
      [SEARCH, PATH],
      'open',
    );
    paintSections(context);
    return true;
  };

  const openSection = (context: PopupContext, id: string, focus?: string): void => {
    const steps = [...sectionSteps.values()].find(({ section }) => section === id);
    if (steps === undefined) return;
    if (focus !== undefined) {
      if (
        steps.section === 'safeguards' &&
        safeguardTab !== 0 &&
        !safeguardRows(safeguardTab)
          .map(explainUnavailableSetting)
          .some(({ id }) => id === focus)
      )
        safeguardTab = 0;
      context.setContent(steps.list, { kind: 'loading', what: 'Opening section' });
      context.setContent(steps.list, sectionView(steps.section, focus));
    }
    context.goToStep(steps.list);
  };

  const checkConfinement = (
    context: PopupContext,
    action: 'detect' | 'refresh' | 'retry' = 'detect',
  ): void => {
    if (!confinement) return;
    const fresh = action !== 'detect';
    if (fresh) refreshingSetup = true;
    const redraw = () => {
      if (fresh) refreshingSetup = false;
      if (context.signal.aborted || loaded === undefined) return;
      // The operator may have repaired the file outside this popup. Read its
      // current value together with the refreshed Home readiness.
      if (action === 'retry' && atHome) read(context);
      else paintSections(context);
    };
    startPopupWork(
      request.port.workOwner,
      async () => {
        if (fresh && confinement.refresh) await confinement.refresh();
        else await confinement.detect(context.signal);
        redraw();
      },
      redraw,
    );
  };

  const showReceipt = (context: PopupContext, lines: readonly string[]): void => {
    context.setContent(receipt, { ...report(lines), page: true });
    context.goToStep(receipt);
  };

  const assertAdmitting = (context: PopupContext): void => {
    context.signal.throwIfAborted();
    port.assertAdmitting();
  };

  const assertMaintenanceAdmitting = (context: PopupContext): void => {
    assertAdmitting(context);
    port.assertMaintenanceAdmitting?.();
  };

  const reviewProject = (context: PopupContext, setting: ProjectSetting): void => {
    if (projectConfinement === undefined) return;
    projectArmed = false;
    pendingProject = undefined;
    const grantChanged = (setting.seen.kind === 'granted') !== setting.granted;
    if (grantChanged && setting.granted && !exactReviewPath(projectConfinement.root)) {
      context.notify('Can’t show the exact project path. Access was not granted.');
      return;
    }
    pendingProject = setting;
    const heading = grantChanged
      ? setting.granted
        ? 'Allow confined tests to read this project?'
        : 'Withdraw this project’s confinement grant?'
      : 'Use Relavium’s Node for confined tests?';
    projectReview = [
      heading,
      ...pathLines(projectConfinement.root),
      ...(setting.seen.replaced === true
        ? [
            'This checkout changed. Neither previous access nor the previous Node choice carries over.',
            ...(!nodeTestConfinementAvailable()
              ? ['Eligible Auto tests will stop until you finish Node for confined tests.']
              : []),
          ]
        : []),
      ...(grantChanged
        ? setting.granted
          ? [
              'Eligible tests in Auto read a private copy of tracked edits and nonignored files. Future edits are included.',
              'Preparing the private copy adds time before each test. The first command also prepares the private volume.',
              'Protected paths and known secret files are excluded. Captured test output can reach the model provider, including anything sensitive the test prints.',
              'In Protected or Isolated, Ask and Accept edits also use this grant after your approval. Eligible commands stop if confinement cannot start.',
            ]
          : [
              'New launches and pending writes under this grant stop. A running confined test or an entered checked write can finish.',
              'Chats that saw this grant still stop covered commands without confinement. A new chat without a grant in Standard may run commands without isolation. Protected and Isolated still stop covered tests.',
            ]
        : [
            'Clear this project’s choice across open and future chats. Each will follow the Node that started Relavium.',
            'Project access and your shell stay unchanged. Pending tests or writes using the previous choice may stop.',
            'If the default Node fails verification, chats that require confinement stop eligible Auto commands.',
          ]),
    ];
    context.setContent(
      projectConfirm,
      { ...report(projectReview), page: true },
      [],
      'confirm details',
    );
    context.goToStep(projectConfirm);
  };

  const publishProject = (context: PopupContext, setting: ProjectSetting): void => {
    if (projectConfinement === undefined) return;
    context.setContent(projectConfirm, { kind: 'loading', what: 'Saving project setting' });
    startPopupWork(
      request.port.workOwner,
      async () => {
        assertAdmitting(context);
        await projectConfinement.save(setting.seen, setting.granted, setting.runtime, () =>
          assertAdmitting(context),
        );
        let message = 'Project confinement settings saved.';
        try {
          await confinement?.refresh?.();
        } catch {
          message = 'Saved. Couldn’t verify readiness. Check /doctor.';
        }
        if (context.signal.aborted) return;
        result = message;
        read(context, message);
        context.goToStep(projectReturn);
      },
      () => {
        if (context.signal.aborted) return;
        result = 'The change could not be confirmed. Review the project setting and try again.';
        read(context, result);
        context.goToStep(projectReturn);
      },
    );
  };

  const openRestore = (context: PopupContext): void => {
    if (maintenance === undefined || loaded === undefined || process.platform === 'win32') return;
    const showPreview = () => {
      assertMaintenanceAdmitting(context);
      const prepared = port.prepareRestore();
      if (prepared.removals.length === 0) {
        showReceipt(context, [
          'No saved editable preferences to restore.',
          ...pathLines(port.target),
        ]);
        return;
      }
      pendingRestore = prepared;
      const removesStop = prepared.removals.some(
        ({ row }) =>
          row.kind === 'count' && row.chatLimit !== undefined && row.default === undefined,
      );
      const lines = prepared.removals.flatMap(
        ({ row, previous, effective, source, warnOnly, workers }) => {
          const after = source === 'Default' ? effective : row.default;
          const effect = settingEffect(settingId(row), previous, after);
          const lowersCap =
            row.kind === 'count' &&
            row.chatLimit !== undefined &&
            typeof after === 'number' &&
            typeof previous === 'number' &&
            after < previous;
          const warning = warnOnly ? ' · warn only' : '';
          return [
            workers
              ? row.label + ': ' + valueLabel(row, previous) + ' → ' + workerLabel(row, workers)
              : `${row.label}: ${valueLabel(row, previous)} → ${valueLabel(row, effective)} (${source})${warning}`,
            timing(row),
            ...(source === 'Default'
              ? []
              : [`Operator fallback: ${valueLabel(row, row.default)}.`]),
            ...(effect === undefined ? [] : [effect]),
            ...(lowersCap ? [LOW_LIMIT] : []),
          ];
        },
      );
      context.setContent(
        restore,
        {
          ...report([
            'Restore saved values to their defaults?',
            'Automatic chat titles stay unchanged. Use Requests & data to reset title permission.',
            'Operator config',
            ...pathLines(prepared.target ?? port.target),
            'The updated file is owner-only.',
            'A private recovery copy keeps the original file on disk.',
            ...(removesStop
              ? [
                  'In Auto, removing a limit removes that automatic stop wherever a repository or agent leaves it unset.',
                ]
              : []),
            ...(prepared.reformats === true
              ? ['Comments and ordering can change in the updated file.']
              : []),
            ...lines,
          ]),
          page: true,
        },
        [],
        'review reset',
      );
      context.goToStep(restore);
    };
    try {
      const ready = preparePermissionState();
      if (ready === undefined) {
        showPreview();
        return;
      }
      const ticket = Symbol();
      restorePreparation = ticket;
      context.setContent(
        restore,
        { kind: 'loading', what: 'Checking private recovery support' },
        [],
        false,
      );
      context.goToStep(restore);
      startPopupWork(
        request.port.workOwner,
        async () => {
          await ready;
          if (restorePreparation === ticket && !context.signal.aborted) showPreview();
        },
        (cause) => {
          if (restorePreparation === ticket && !context.signal.aborted)
            showReceipt(context, [saveError(cause)]);
        },
      );
    } catch (cause) {
      showReceipt(context, [saveError(cause)]);
    }
  };

  const resetDisplay = (prepared: PreparedPreferenceRestore) => {
    for (const { row } of prepared.removals) {
      if (row.name === 'terminal_palette_v1') port.display?.update({ choice: 'terminal' });
      if (row.name === 'reduce_motion') port.display?.update({ reduceMotion: false });
    }
  };
  const publishRestore = (context: PopupContext): void => {
    const prepared = pendingRestore;
    pendingRestore = undefined;
    if (prepared === undefined) return;
    try {
      const { durability, recoveryPath } = prepared.publish(() =>
        assertMaintenanceAdmitting(context),
      );
      resetDisplay(prepared);
      const count = prepared.removals.length;
      const label = `Restored ${String(count)} editable ${count === 1 ? 'preference' : 'preferences'}.`;
      const reloaded = read(context, label);
      if (
        atHome &&
        prepared.removals.some(
          ({ row }) => row.name === 'command_isolation' || row.name === 'node_test_confinement',
        )
      )
        checkConfinement(context, 'refresh');
      showReceipt(context, [
        label,
        `Applied ${new Date().toISOString()}`,
        'Operator config',
        ...pathLines(prepared.target ?? port.target),
        ...(recoveryPath === undefined
          ? []
          : ['Original file · recovery copy', ...pathLines(recoveryPath)]),
        ...(durability === 'unconfirmed' ? ['Directory sync could not be confirmed.'] : []),
        ...(reloaded ? [] : ['The updated config could not be reloaded.']),
      ]);
    } catch (cause) {
      read(context);
      const lines =
        cause instanceof RetainedConfigRecoveryError
          ? [
              saveError(cause.failure, 'publish'),
              'Original file · recovery copy',
              ...pathLines(cause.recoveryPath),
            ]
          : [saveError(cause, 'publish')];
      if (cause instanceof ConfigRecoveryError && cause.unconfirmedCopyPath !== undefined)
        lines.push(
          'An unconfirmed recovery file may remain at',
          ...pathLines(cause.unconfirmedCopyPath),
        );
      showReceipt(context, lines);
    }
  };

  const numberBody = (row: Extract<OperatorSetting, { kind: 'count' }>, error?: string) =>
    report([
      row.label,
      row.detail,
      row.unit === 'percent'
        ? `Enter a whole percentage from 1 to 100. ${timing(row)}`
        : `Whole number from ${String(row.bounds.min)} to ${String(row.bounds.max)}. ${timing(row)}`,
      ...workerDetails(row, true),
      ...(isBudgetKey(row.name)
        ? ['0 = Off for the operator. Other limits still apply.', ...budgetDetails(row, true)]
        : []),
      ...(row.section === 'limits' && row.chatLimit !== undefined ? [LOW_LIMIT] : []),
      ...(error === undefined ? [] : [error]),
    ]);

  const moneyBody = (row: Extract<OperatorSetting, { kind: 'money' }>, error?: string) =>
    report([
      row.label,
      row.detail,
      `Maximum USD amount: ${usdDecimal(row.bounds.max)} with up to 8 decimal places.`,
      '0 = Off for the operator. Other limits still apply.',
      ...budgetDetails(row, true),
      ...(error === undefined ? [] : [error]),
    ]);

  const fail = (context: PopupContext, current: Draft, message: string): void => {
    result = message;
    const reloaded = read(context);
    if (current.row.kind === 'count' && current.entry !== undefined) {
      if (reloaded) context.setContent(current.steps.number, numberBody(current.row, message));
      else context.setContent(current.steps.number, LOAD_ERROR, [REFRESH], false);
      context.goToStep(current.steps.number);
    } else if (current.row.kind === 'money' && current.entry !== undefined) {
      if (reloaded) context.setContent(current.steps.money, moneyBody(current.row, message));
      else context.setContent(current.steps.money, LOAD_ERROR, [REFRESH], false);
      context.goToStep(current.steps.money);
    } else context.goToStep(current.steps.list);
  };

  const publish = (
    context: PopupContext,
    current: Draft,
    prepared: PreparedOperatorSetting,
    value: SettingValue | undefined,
  ): void => {
    try {
      const { durability } = prepared.publish(() => {
        assertAdmitting(context);
        if (
          current.row.name === 'node_test_confinement' &&
          value === true &&
          !nodeTestConfinementAvailable()
        )
          throw new CliError(
            'invalid_invocation',
            'A verified macOS Node profile is required. See /doctor.',
          );
      });
      if (
        current.row.name === 'terminal_palette_v1' &&
        (value === 'terminal' || value === 'pastel-light' || value === 'pastel-dark')
      )
        port.display?.update({ choice: value });
      if (current.row.name === 'reduce_motion')
        port.display?.update({ reduceMotion: value === true });
      result =
        durability === 'confirmed'
          ? `Saved ${current.row.label} to ${fileLabel}. ${timing(current.row)}`
          : `Saved ${current.row.label} to ${fileLabel}. Directory sync could not be confirmed.`;
    } catch (cause) {
      fail(context, current, saveError(cause, 'publish'));
      return;
    }
    read(context, result);
    context.goToStep(current.steps.list);
    if (
      atHome &&
      (current.row.name === 'node_test_confinement' || current.row.name === 'command_isolation')
    )
      checkConfinement(context, 'refresh');
  };

  const commit = (context: PopupContext, current: Draft, value: SettingValue | null): void => {
    if (loaded === undefined) return;
    if (
      current.row.name === 'node_test_confinement' &&
      value === true &&
      !nodeTestConfinementAvailable()
    ) {
      fail(context, current, 'A verified macOS Node profile is required. See /doctor.');
      return;
    }
    let prepared: PreparedOperatorSetting;
    try {
      assertAdmitting(context);
      prepared = port.prepare(settingId(current.row), value);
    } catch (cause) {
      fail(context, current, saveError(cause));
      return;
    }
    if (prepared.previousConfigured !== configuredSetting(config(), current.row)) {
      fail(context, current, 'This setting changed on disk. Review the current value and retry.');
      return;
    }
    if (prepared.text === undefined) {
      result = 'Already set. No write needed.';
      read(context);
      context.goToStep(current.steps.list);
      return;
    }

    const next = value === null ? current.row.default : value;
    const effect = settingEffect(settingId(current.row), prepared.previous, next);
    if (
      prepared.workers ||
      prepared.budget ||
      effect !== undefined ||
      prepared.reformats === true
    ) {
      const nodeHint =
        current.row.name === 'node_test_confinement' && next === true
          ? nodeTestConfinementHint()
          : undefined;
      const disclosure = [
        `Save ${current.row.label} as ${valueLabel(current.row, next)}?`,
        ...(prepared.workers
          ? [
              'Changes the operator setting across projects.',
              timing(current.row),
              'On reload: ' + workerLabel(current.row, prepared.workers),
            ]
          : []),
        ...(prepared.budget
          ? [
              'Changes the operator setting across projects.',
              timing(current.row),
              `Effective here: ${valueLabel(current.row, prepared.budget.value)} (${prepared.budget.source})${prepared.budget.warnOnly ? ' · warn only' : ''}`,
            ]
          : []),
        ...(effect === undefined ? [] : [effect]),
        ...(nodeHint === undefined ? [] : [nodeHint]),
        ...(prepared.reformats === true
          ? ['Saving reformats this file and can remove comments and key order.']
          : []),
        'Operator config',
      ];
      const path = pathLines(port.target);
      const full = report([...disclosure, ...path]);
      const needsReview = full.lines.length > INLINE_LIST_MAX_ROWS;
      const summary = needsReview
        ? report([...disclosure, `${targetSummary} (path reviewed)`])
        : full;
      pending = { draft: current, prepared, summary, value: next };
      if (needsReview)
        context.setContent(current.steps.confirm, { ...full, page: true }, [], 'review save');
      else context.setContent(current.steps.confirm, summary, [], false);
      context.goToStep(current.steps.confirm);
      if (!needsReview) context.armReviewedChord();
    } else publish(context, current, prepared, next);
  };

  /** The reviewer's model list for the provider in play (a chat's, or the one new chats start on); `undefined` when it cannot be known here. */
  const reviewerPicker = (row: OperatorSetting) => {
    const models = request.port.models;
    if (models === undefined) return undefined;
    try {
      const { entries } = models.load();
      const sessionModel = models.current();
      const known = currentProviderOf(entries, sessionModel, models.currentProvider());
      const deployment = models.currentDeployment?.();
      const provider =
        deployment?.provider ?? entries.find((entry) => entry.provider === known)?.provider;
      if (provider === undefined) return undefined;
      const endpointKind = models.endpointKind?.(provider);
      const boundSession =
        endpointKind === 'custom' &&
        sessionModel !== undefined &&
        !models.connectionNeedsReapply &&
        (deployment === undefined ||
          (provider === deployment.provider && sessionModel === deployment.model)) &&
        models.captureConnection?.(provider, deployment) !== undefined;
      return reviewerModelPicker({
        entries,
        provider,
        endpointKind,
        boundSession,
        reviewedRoute: deployment !== undefined,
        sessionModel,
        configured: String(configuredSetting(config(), row) ?? row.default),
        scope: models.scope,
        providerName: models.providerName,
      });
    } catch (cause) {
      classified('storage_failed', cause);
      return 'unavailable' as const;
    }
  };

  const chooseReviewer = (
    context: PopupContext,
    current: Draft,
    row: Extract<OperatorSetting, { kind: 'model' }>,
  ) => {
    const picker = reviewerPicker(row);
    if (picker === 'unavailable') {
      context.notify('Model list unavailable. Check /models and try again.');
      return;
    }
    if (picker === undefined || pickStep === undefined) {
      context.notify('Choose this chat’s model first: /models.');
      return;
    }
    draft = current;
    context.setContent(pickStep, {
      kind: 'list',
      lead: picker.lead,
      rows: picker.rows,
      initialRow: picker.initialRow,
    });
    context.goToStep(pickStep);
  };
  const openRow = (context: PopupContext, steps: SectionSteps, row: OperatorSetting): void => {
    const current: Draft = { row, steps };
    const value = configuredSetting(config(), row) ?? row.default;
    switch (row.kind) {
      case 'toggle':
        if (row.name === 'reduce_motion') {
          draft = current;
          context.setContent(steps.choice, {
            kind: 'form',
            guarded: true,
            summary: row.label,
            radio: {
              label: 'Preview',
              verb: 'choose',
              initial: value === true ? 'on' : 'off',
              options: [
                {
                  id: 'off',
                  label: 'Off',
                  warning: 'Home slides and progress moves on a full screen. Inline stays still.',
                },
                {
                  id: 'on',
                  label: 'On',
                  warning: 'Home opens directly. Progress stays still. Deadlines still apply.',
                },
              ],
            },
          });
          context.goToStep(steps.choice);
          break;
        }
        commit(context, current, value !== true);
        break;
      case 'count': {
        draft = current;
        context.setContent(steps.number, numberBody(row), [], 'save', {
          value: countInput(row, value),
          min: row.bounds.min,
          max: row.bounds.max,
        });
        context.goToStep(steps.number);
        break;
      }
      case 'money': {
        draft = current;
        context.setContent(steps.money, moneyBody(row), [], 'save', {
          value: usdDecimal(typeof value === 'number' ? value : 0),
        });
        context.goToStep(steps.money);
        break;
      }
      case 'model':
        return chooseReviewer(context, current, row);
      case 'choice':
        draft = current;
        context.setContent(steps.choice, {
          kind: 'form',
          guarded: true,
          summary:
            row.name === 'terminal_palette_v1'
              ? 'Use Terminal colours if the background is unknown.'
              : row.label,
          radio: {
            label: row.name === 'terminal_palette_v1' ? 'Colours' : 'Value',
            verb: 'choose',
            initial: String(value),
            options: row.options.map(({ value: id, label }) => {
              if (
                row.name !== 'terminal_palette_v1' ||
                (id !== 'terminal' && id !== 'pastel-dark' && id !== 'pastel-light')
              )
                return { id, label };
              const preview = port.display?.preview(id) ?? 'terminal';
              const paletteTarget = () => {
                if (id === 'terminal') return 'Uses the terminal palette.';
                if (id === 'pastel-dark') return 'For a dark background.';
                return 'For a light background.';
              };
              const target = paletteTarget();
              const paletteEffect = () => {
                if (preview === 'off') return 'Colour is off here.';
                if (preview !== id) return 'Needs truecolour. Using Terminal here.';
                return 'Applies after saving.';
              };
              const effect = paletteEffect();
              return { id, label, preview, warning: target + ' ' + effect };
            }),
          },
          warning: row.name === 'terminal_palette_v1' ? undefined : `${row.detail} ${timing(row)}`,
        });
        context.goToStep(steps.choice);
        break;
    }
  };

  const initial =
    anchor?.step ??
    (request.section === undefined ? 0 : (sectionSteps.get(request.section)?.list ?? 0));
  const applyOfflineReview = (context: PopupContext) => {
    if (!offlineArmed || !offlinePending) return;
    const pending = offlinePending;
    offlineArmed = false;
    offlinePending = undefined;
    const ticket = offlineAttempt;
    const applying = pending.transfer ? transferStep : offlineStep;
    if (pending.transfer) {
      transferCancel = new AbortController();
      context.setContent(transferStep, {
        kind: 'loading',
        what: 'Fetching approved packages',
      });
      context.goToStep(transferStep);
    }
    const cancel = transferCancel
      ? AbortSignal.any([context.signal, transferCancel.signal])
      : context.signal;
    const admit = () => {
      assertAdmitting(context);
      if (offlineAttempt !== ticket || context.stepIndex() !== applying)
        throw new Error('Review closed.');
    };
    if (!pending.transfer)
      context.setContent(offlineStep, { kind: 'loading', what: 'Checking reviewed access' });
    const done = (message: string) => {
      if (context.signal.aborted || offlineAttempt !== ticket) return;
      transferCancel = undefined;
      result = message;
      read(context, message);
      context.goToStep(projectReturn);
    };
    startPopupWork(
      request.port.workOwner,
      async () => {
        admit();
        done(await pending.confirm(cancel, admit));
      },
      () =>
        done('Could not confirm the change. Check access and file conflicts before trying again.'),
    );
  };
  const leaveOfflineStep = (context: PopupContext, from: number, to: number) => {
    if (from === offlineLoading) {
      offlineCancel?.abort();
      offlineCancel = undefined;
      if (to !== offlineStep) offlineAttempt++;
    }
    if (from === transferStep) {
      if (transferCancel) {
        transferCancel.abort();
        context.notify(
          'Download stopped. Earlier requests may have reached the registry. Check /activity.',
        );
      }
      transferCancel = undefined;
      offlineAttempt++;
    }
    if (from === offlineStep && to !== transferStep) {
      offlineAttempt++;
      offlinePending = undefined;
      offlineArmed = false;
    }
  };
  const initialize = (context: PopupContext) => {
    const loadedNow = read(context);
    if (loadedNow && anchor && anchor.step > 1) {
      const current = [...sectionSteps.values()].find((steps) => steps.list === anchor.step);
      if (current) openSection(context, current.section, anchor.selection);
    }
    if (
      loadedNow &&
      confinement &&
      (confinement.peek() === undefined || atHome || confinement.currentProject)
    )
      checkConfinement(context);
  };
  const opened = host.openForUser(
    {
      id: 'operator-settings',
      title: '/settings',
      origin,
      steps: specs,
      rail: 'path',
      initialStep: initial,
    },
    {
      closed: (reason) => {
        if (reason === 'escape') request.returnToSettings?.();
      },
      switchList: (context, direction, selected) => {
        const step = context.stepIndex();
        if (step === undefined || step !== safeguardsList) return;
        const next = safeguardTab + direction;
        if (next < 0 || next >= SAFEGUARD_TABS.length) return;
        if (selected !== undefined) safeguardPositions.set(safeguardTab, selected.id);
        safeguardTab = next;
        context.setContent(step, sectionView('safeguards'), [SEARCH, PATH]);
      },
      enter: (context, selected, entry) => {
        const offlineAction =
          context.stepIndex() === safeguardsList && selected?.id.startsWith('offline-');
        if (offlineAction && selected?.id === 'offline-packages') {
          context.goToStep(packageCommand);
          return;
        }
        if (offlineAction && selected?.id === 'offline-forget') {
          if (confinement?.offline?.prepared()) {
            confinement.offline.dropPackages();
            result = 'Prepared packages discarded.';
          } else result = 'No batch remains. Prepare packages again if needed.';
          read(context);
          return;
        }
        if ((offlineAction || context.stepIndex() === packageCommand) && confinement?.offline) {
          const service = confinement.offline;
          const id =
            context.stepIndex() === packageCommand ? 'offline-packages' : (selected?.id ?? '');
          const owner = request.port.workOwner;
          const ticket = ++offlineAttempt;
          offlineArmed = false;
          offlinePending = undefined;
          offlineCancel = new AbortController();
          const check = AbortSignal.any([
            context.signal,
            offlineCancel.signal,
            AbortSignal.timeout(30000),
          ]);
          context.setContent(offlineLoading, { kind: 'loading', what: 'Checking offline access' });
          context.goToStep(offlineLoading);
          const relevant = () =>
            !context.signal.aborted &&
            ticket === offlineAttempt &&
            context.stepIndex() === offlineLoading;
          startPopupWork(
            request.port.workOwner,
            async () => {
              let pending;
              if (id === 'offline-packages' && service.packages)
                pending = await service.packages(
                  entry ?? '',
                  check,
                  owner ? { retainWork: (factory) => owner.enter(factory) } : undefined,
                );
              else if (id === 'offline-discard') pending = service.discard();
              else if (id.startsWith('offline-file-'))
                pending = service.change(id.slice('offline-file-'.length));
              else pending = await service.review(id === 'offline-withdraw', check);
              if (!relevant()) return;
              if (pending.lines.some((line) => scrubPopupText(line) !== line))
                throw new OfflineSetupError(
                  'This review contains text that cannot be shown exactly. No changes made.',
                );
              offlinePending = pending;
              context.goToStep(offlineStep);
              context.setContent(
                offlineStep,
                { ...report(pending.lines.map((line) => scrubPopupText(line))), page: true },
                [],
                'confirm details',
              );
            },
            (error) => {
              if (relevant())
                context.setContent(
                  offlineLoading,
                  report([
                    'Offline tools unavailable.',
                    error instanceof OfflineSetupError
                      ? error.message
                      : 'Check access to this project and review the current selection.',
                    'No image downloaded or project files sent.',
                  ]),
                  [],
                  false,
                );
            },
          );
          return;
        }
        if (context.stepIndex() === offlineStep) {
          if (!offlinePending || offlineArmed) return;
          if (!context.reportRead()) {
            context.notify('Read the full scope before confirming.');
            return;
          }
          context.setContent(
            offlineStep,
            report([
              scrubPopupText(offlinePending.lines[0] ?? 'Confirm offline access.'),
              'Confirm this review only.',
            ]),
            [],
            false,
          );
          offlineArmed = context.armReviewedChord();
          return;
        }
        if (selected?.id === 'check-command') {
          context.goToStep(checkCommand);
          return;
        }
        if (context.stepIndex() === checkCommand) {
          const preferences = config().preferences;
          const mode = preferences?.command_isolation ?? 'standard';
          const observed = confinement?.peek();
          const stale =
            observed &&
            ((observed.commandIsolation && observed.commandIsolation !== mode) ||
              (observed.nodeRequested !== undefined &&
                observed.nodeRequested !== (preferences?.node_test_confinement === true)));
          context.setContent(
            checkCommand + 1,
            report(
              stale && atHome
                ? [
                    'Command settings changed. Reopen Settings to check them again.',
                    'No preview available. Nothing ran.',
                  ]
                : [
                    'Saved settings · new sessions',
                    ...previewIsolation(
                      entry ?? '',
                      mode,
                      stale ? undefined : observed,
                      confinement?.offline?.state(),
                    ),
                    ...(stale
                      ? ['Settings changed. Readiness will be checked in a new chat.']
                      : []),
                  ],
            ),
          );
          context.goToStep(checkCommand + 1);
          return;
        }
        if (context.stepIndex() === checkCommand + 1) {
          context.goToStep(checkCommand);
          return;
        }
        const choices = request.port.workerChoices;
        if (selected?.id === 'worker-permissions' && choices)
          return workerPermissions(
            { host, origin: request.origin, turnInFlight: () => false },
            context,
            choices,
          );
        const step = context.stepIndex();
        if (step !== undefined && selected && shortcuts.some((link) => link.id === selected.id)) {
          const target = selected.id;
          const frame = host.getSnapshot().frame;
          const place: SettingsAnchor = {
            step,
            filter: frame?.steps[1]?.filter ?? '',
            selection: target,
            from: searchedFrom,
          };
          const returnToSettings = () => {
            openOperatorSettings(request, port, place);
          };
          context.close();
          if (target === 'diagnostics') openDiagnostics({ ...request, returnToSettings }, port);
          else if (target === 'updates') openUpdates({ ...request, returnToSettings });
          else if (target === 'web') openAccess({ ...request, returnToSettings });
          else
            void openSettings({
              ...request,
              command: target === 'link:mcp' ? 'mcp' : 'permissions',
              returnToSettings,
            }).catch(() => request.port.announce('The selected popup could not open.'));
          return;
        }
        if (step === titleStep && titleReview) {
          if (!context.reportRead()) {
            context.notify('Read the complete destination and cost first.');
            return;
          }
          context.setContent(
            titleStep,
            report(['Enable for new chats in this CLI on the reviewed connection?']),
            [],
            false,
          );
          titleArmed = context.armReviewedChord();
          return;
        }
        if (step === titleList && titles && selected?.id === 'titles-read') {
          // A retry can only refresh the view. Never replay a failed change.
          paintSections(context);
          return;
        }
        if (step === titleList && titles && titleSeen) {
          if (
            selected?.id === 'titles-reset' ||
            (selected?.id === 'titles-automatic' && titleSeen.enabled)
          ) {
            finishTitleSetting(context, false, titleSeen);
            return;
          }
          if (selected?.id === 'titles-automatic') {
            openTitleReview(context);
            return;
          }
        }

        if (selected?.id.startsWith(UNAVAILABLE_SETTING_PREFIX) === true) {
          context.openChild({
            id: 'operator-setting-details',
            title: '/settings',
            origin,
            steps: [
              {
                name: 'Why unavailable',
                content: {
                  ...report([
                    selected.label,
                    selected.reason ?? 'This setting is unavailable.',
                    ...(selected.effect === undefined ? [] : ['', selected.effect]),
                    ...(selected.effectDetails ?? []),
                  ]),
                  page: true,
                },
              },
            ],
          });
        } else if (step === projectConfirm && pendingProject !== undefined) {
          if (!context.reportRead()) {
            context.notify('Read the full project scope before confirming.');
            return;
          }
          context.setContent(
            projectConfirm,
            report([
              projectReview[0] ?? 'Confirm project setting.',
              ...(projectConfinement
                ? [concisePath(projectConfinement.root, SETTINGS_REPORT_WIDTH)]
                : []),
            ]),
            [],
            false,
          );
          projectArmed = context.armReviewedChord();
        } else if (pendingRestore !== undefined && step === restore) {
          if (!context.reportRead()) {
            context.notify('Scroll through every change before confirming.');
            return;
          }
          context.setContent(
            restore,
            report([
              RESTORE,
              `${String(pendingRestore.removals.length)} saved values in ${targetSummary}`,
              'Original file kept in a private recovery copy.',
            ]),
            [],
            false,
          );
          context.armReviewedChord();
        } else if (
          step === sectionSteps.get('catalog')?.list &&
          selected?.id === 'signed-catalog' &&
          port.catalog !== undefined
        )
          openCatalogSettings(
            context,
            origin,
            port.catalog,
            request.port.workOwner,
            port.catalogBase,
          );
        else if (step === maintenance && selected?.id === 'restore') openRestore(context);
        else if (
          atHome &&
          step === maintenance &&
          (selected?.id === 'chat-history' ||
            selected?.id === 'workflow-history' ||
            selected?.id === 'activity-history') &&
          port.history
        )
          openChatHistory(
            context,
            port.history,
            () => assertMaintenanceAdmitting(context),
            request.port.workOwner,
            historyKind(selected.id),
          );
        else if (
          step === maintenance &&
          port.history !== undefined &&
          (selected?.id === 'archive-history' || selected?.id === 'restore-history')
        )
          openHistoryMaintenance(
            context,
            port.history,
            selected.id === 'archive-history' ? 'archive' : 'restore',
            () => assertMaintenanceAdmitting(context),
            request.port.workOwner,
          );
        else if (pending !== undefined && step === pending.draft.steps.confirm) {
          if (!context.reportRead()) {
            context.notify('Read the full config path before confirming.');
            return;
          }
          context.setContent(step, pending.summary, [], false);
          context.armReviewedChord();
        } else if (step === pickStep && draft?.row.kind === 'model' && selected !== undefined) {
          if (selected.id === KEEP_REVIEWER_MODEL_ROW) context.goToStep(draft.steps.list);
          else commit(context, draft, reviewerModelOfRow(selected.id) ?? null);
        } else if (
          selected?.id.startsWith('link:') === true &&
          (step !== 1 || shortcuts.some((action) => action.id === selected.id))
        ) {
          const link = LINKS.find(({ id }) => `link:${id}` === selected.id);
          if (link !== undefined && settingsAvailable(request.port, link.id)) {
            context.close();
            void openSettings({
              ...request,
              host,
              command: link.id,
              port: request.port,
              origin,
            }).catch(() => {
              request.port.announce('The selected popup could not open.');
            });
          }
        } else if (step === 0 && selected !== undefined) openSection(context, selected.id);
        else if (step === 1) {
          if (selected === undefined) return;
          const section = searchSections.get(selected.id);
          if (section !== undefined) openSection(context, section, selected.id);
        } else if (
          entry !== undefined &&
          draft?.row.kind === 'money' &&
          step === draft.steps.money
        ) {
          const text = entry.trim();
          const dollars = /^\d{1,10}(?:\.\d{1,8})?$/u.test(text) ? Number(text) : Number.NaN;
          const microcents = Math.round(dollars * 100_000_000);
          if (
            Number.isSafeInteger(microcents) &&
            microcents >= draft.row.bounds.min &&
            microcents <= draft.row.bounds.max
          )
            commit(context, { ...draft, entry }, microcents);
          else
            context.setContent(
              draft.steps.money,
              moneyBody(draft.row, 'Enter a USD amount such as 1.50, or 0 to turn the budget off.'),
            );
        } else if (
          entry !== undefined &&
          draft?.row.kind === 'count' &&
          step === draft.steps.number
        ) {
          if (draft.row.unit === 'percent' && !context.entryEdited()) {
            context.goToStep(draft.steps.list);
            return;
          }
          const text = entry.trim();
          const digits = isBudgetKey(draft.row.name) ? /^\d+$/u : /^\d{1,10}$/u;
          const number = digits.test(text) ? Number(text) : Number.NaN;
          const value = draft.row.unit === 'percent' ? number / 100 : number;
          if (settingValueFits(draft.row, value)) commit(context, { ...draft, entry }, value);
          else
            context.setContent(
              draft.steps.number,
              numberBody(draft.row, 'Enter a whole number in the displayed range.'),
            );
        } else {
          const steps = [...sectionSteps.values()].find(({ list }) => list === step);
          if (steps === undefined) return;
          if (steps.section === 'install' && request.openDoctor !== undefined) {
            context.close();
            void request.openDoctor().catch(() => {
              request.port.announce('Diagnostics could not open.');
            });
            return;
          }
          if (selected?.id.startsWith('project-confinement-') === true) {
            if (selected.id === 'project-confinement-retry') {
              checkConfinement(context, 'retry');
              return;
            }
            if (selected.id === 'project-confinement-node' && confinement !== undefined) {
              openNodeSetup({
                parent: context,
                origin,
                confinement,
                owner: request.port.workOwner,
                assertAdmitting: port.assertAdmitting,
                onReturn: () => {
                  result = undefined;
                  checkConfinement(context, 'refresh');
                  read(context);
                },
              });
              return;
            }
            const seen = projectConfinement?.status();
            if (seen === undefined || seen.kind === 'unavailable') return;
            if (selected.id === 'project-confinement-node-default') {
              if (seen.runtime === undefined) {
                read(context, 'Already using Relavium’s Node.');
                return;
              }
              reviewProject(context, {
                seen,
                granted: seen.kind === 'granted',
                runtime: undefined,
              });
            } else if (selected.id === 'project-confinement-grant' && canReviewProject(seen)) {
              reviewProject(context, {
                seen,
                granted: seen.kind !== 'granted',
                runtime: seen.runtime,
              });
            }
            return;
          }
          const row = OPERATOR_SETTINGS.find((candidate) => settingId(candidate) === selected?.id);
          if (row !== undefined) openRow(context, steps, row);
          if (selected?.id === AUTO_RISKS_ROW_ID && port.autoRisks !== undefined)
            openAutoRisksReader(context, origin, port.autoRisks);
        }
      },
      apply: (context, { radio }) => {
        if (draft?.row.name === 'reduce_motion' && (radio === 'on' || radio === 'off')) {
          commit(context, draft, radio === 'on');
          return;
        }
        if (
          draft?.row.kind === 'choice' &&
          radio !== undefined &&
          settingValueFits(draft.row, radio)
        )
          commit(context, draft, radio);
      },
      control: (context, key, selected) => {
        const steps = [...sectionSteps.values()].find(({ list }) => list === context.stepIndex());
        if (key === SEARCH.key) {
          if (steps?.section === 'safeguards' && selected !== undefined)
            safeguardPositions.set(safeguardTab, selected.id);
          searchedFrom = context.stepIndex() ?? 0;
          context.goToStep(1);
        } else if (key === PATH.key) context.goToStep(steps?.path ?? 2);
        else if (key === REFRESH.key) {
          if (
            read(context) &&
            draft?.row.kind === 'count' &&
            context.stepIndex() === draft.steps.number
          )
            context.setContent(draft.steps.number, numberBody(draft.row), [], 'save');
        } else if (key === RESET.key && steps !== undefined) {
          const row = OPERATOR_SETTINGS.find((candidate) => settingId(candidate) === selected?.id);
          if (row !== undefined) commit(context, { row, steps }, null);
          else if (
            key === AUTO_RISKS_WITHDRAW_KEY &&
            selected?.id === AUTO_RISKS_ROW_ID &&
            port.autoRisks !== undefined &&
            !port.autoRisks.accepted()
          )
            read(context); // the record went since the list was drawn (elsewhere): draw the list as it is now, rather than do nothing
          else if (
            key === AUTO_RISKS_WITHDRAW_KEY &&
            selected?.id === AUTO_RISKS_ROW_ID &&
            port.autoRisks !== undefined
          )
            openAutoRisksWithdrawal({
              parent: context,
              origin,
              port: port.autoRisks,
              file: target,
              workOwner: request.port.workOwner,
              announce: (text) => request.port.announce(text),
              settled: () => {
                read(context);
              },
            });
        }
      },
      chord: (context) => {
        if (context.stepIndex() === titleStep) {
          if (titleReview && titleArmed) finishTitleSetting(context, true, titleReview);
          return;
        }
        if (context.stepIndex() === offlineStep) return applyOfflineReview(context);
        if (context.stepIndex() === projectConfirm) {
          const setting = pendingProject;
          pendingProject = undefined;
          projectArmed = false;
          if (setting !== undefined) publishProject(context, setting);
          return;
        }
        if (context.stepIndex() === restore) {
          publishRestore(context);
          return;
        }
        const save = pending;
        pending = undefined;
        if (save !== undefined && context.stepIndex() === save.draft.steps.confirm)
          publish(context, save.draft, save.prepared, save.value);
      },
      stepChanged: (context, from, to) => {
        if (from === titleStep && to !== titleStep) {
          titleReview = undefined;
          titleArmed = false;
        }
        if (to === 0 && from === initial && request.returnToSettings && request.section) {
          context.close();
          request.returnToSettings();
          return;
        }
        leaveOfflineStep(context, from, to);
        if (from === projectConfirm) {
          if (projectArmed && pendingProject !== undefined) {
            reviewProject(context, pendingProject);
            return;
          }
          pendingProject = undefined;
        }
        if (from === restore) {
          restorePreparation = undefined;
          pendingRestore = undefined;
        }
        if (pending?.draft.steps.confirm === from) pending = undefined;
        if (from === 1 && searchedFrom !== 0) context.goToStep(searchedFrom);
      },
      chordRefused: (context) =>
        context.notify(
          context.stepIndex() === projectConfirm
            ? 'No confirmation. Review the project details again.'
            : 'Save was not confirmed. Choose the setting again to retry.',
        ),
    },
  );
  if (opened.opened) initialize(opened.context);
  return opened;
}
