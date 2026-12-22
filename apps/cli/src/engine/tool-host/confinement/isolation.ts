import { offlineCommand } from './offline-command.js';
import { tokenizeCommandLine, type GlobalConfig } from '@relavium/shared';
import { inProcessNodeTestMajor } from '../../../chat/command-classifier.js';
import { supportsNodeTestMajor, unavailableDetail, type ConfinementState } from './state.js';

export type CommandIsolation = NonNullable<
  NonNullable<GlobalConfig['preferences']>['command_isolation']
>;
export const ISOLATION_LABEL = {
  standard: 'Standard',
  protected: 'Protected',
  isolated: 'Isolated',
};

/** Syntax selects the required boundary even if preparation later fails. */
export function isolationRoute(
  mode: CommandIsolation,
  argv: readonly string[],
  offline?: ConfinementState['offlineTools'],
) {
  if (mode === 'standard') return 'standard';
  if (argv[0] === 'node' && inProcessNodeTestMajor(argv.slice(1))) return 'node';
  if (offline && offline !== 'off' && offlineCommand(argv))
    return offline === 'selected' ? 'offline' : 'blocked';
  return mode === 'isolated' ? 'blocked' : 'local';
}

export function optionalIsolation(state: ConfinementState): boolean {
  return (
    state.commandIsolation === 'standard' &&
    !state.nodeRequested &&
    !state.currentProjectRequired &&
    !state.homeAccessWithdrawn &&
    (state.kind !== 'unavailable' ||
      ![
        'start-failed',
        'current-project-grant-changed',
        'current-project-unverified',
        'workspace-protection',
        'linux-workspace-output',
      ].includes(state.reason))
  );
}

// A failed Home preference read has neither a current mode nor an
// authoritative offline profile. Absence here cannot mean Standard or off.
function unknownSettings(state: ConfinementState | undefined): boolean {
  return (
    state?.kind === 'unavailable' &&
    state.reason === 'current-project-unverified' &&
    state.commandIsolation === undefined
  );
}

const RECHECK = 'Command settings unavailable. Check project access again in Safeguards.';

export function isolationSummary(state: ConfinementState): string {
  if (unknownSettings(state)) return RECHECK;
  const mode = state.commandIsolation ?? 'standard';
  const scope =
    state.kind === 'active'
      ? 'Direct Node tests ready'
      : optionalIsolation(state)
        ? 'Optional Node tests off'
        : 'Direct Node tests not ready';
  const rest =
    mode === 'isolated'
      ? 'Unsupported commands stop.'
      : mode === 'protected'
        ? 'Other commands need local approval.'
        : 'Local commands follow normal permissions.';
  const tools =
    state.offlineTools && state.offlineTools !== 'off'
      ? state.offlineTools === 'selected'
        ? ' Offline tools selected.'
        : ' Offline tools stopped. Review Safeguards.'
      : '';
  return ISOLATION_LABEL[mode] + ' · ' + scope + '.' + tools + ' ' + rest;
}

/** No access to a launcher, grant writer, config loader or model. */
export function previewIsolation(
  input: string,
  mode: CommandIsolation,
  state: ConfinementState | undefined,
  offline = state?.offlineTools,
): string[] {
  const { tokens, unterminatedQuote } = tokenizeCommandLine(input);
  if (!tokens[0] || unterminatedQuote || /[\p{Cc}\p{Cf}]/u.test(input))
    return ['Enter a single command with complete quotes.'];
  if (unknownSettings(state)) return [RECHECK, 'No preview available. Nothing ran.'];
  const route = isolationRoute(mode, tokens, offline);
  const major = tokens[0] === 'node' ? inProcessNodeTestMajor(tokens.slice(1)) : undefined;
  const heading = ISOLATION_LABEL[mode] + ' · Preview only';
  const recheck = 'Nothing ran. Permissions and readiness are checked again at launch.';
  if (route === 'offline')
    return [
      heading,
      'Linux · private files and subprocesses · private loopback only.',
      'Requires current project access and the selected offline image. Review outputs separately.',
      recheck,
    ];
  if (route === 'blocked')
    return [
      heading,
      'Isolation required. This command cannot start.',
      offlineCommand(tokens)
        ? 'Review Offline tools in Safeguards.'
        : 'Use a supported Node test or an enrolled offline tool.',
      recheck,
    ];
  if (
    major &&
    (route === 'node' || state?.currentProjectRequired || state?.kind === 'active' || !state)
  ) {
    const available = state?.kind === 'active' && supportsNodeTestMajor(state, major);
    const status = available
      ? 'Private copy · network off · checked changes can reach the project.'
      : state?.kind === 'unavailable'
        ? unavailableDetail(state)
        : 'Verify Node setup and project access in Safeguards.';
    return [
      heading,
      mode === 'standard'
        ? 'Auto uses verified isolation where active. A project grant makes it mandatory. Other modes can run locally.'
        : 'Requires verified Node isolation or stops.',
      status,
      recheck,
    ];
  }
  return [
    heading,
    route === 'local'
      ? 'Local approval required · once or eligible chat approval.'
      : 'Local access · normal command permissions apply.',
    'May change files and use your network.',
    recheck,
  ];
}
