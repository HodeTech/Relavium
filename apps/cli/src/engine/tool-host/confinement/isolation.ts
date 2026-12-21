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
export function isolationRoute(mode: CommandIsolation, argv: readonly string[]) {
  if (mode === 'standard') return 'standard';
  if (argv[0] === 'node' && inProcessNodeTestMajor(argv.slice(1))) return 'node';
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

export function isolationSummary(state: ConfinementState): string {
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
  return ISOLATION_LABEL[mode] + ' · ' + scope + '. ' + rest;
}

/** No access to a launcher, grant writer, config loader or model. */
export function previewIsolation(
  input: string,
  mode: CommandIsolation,
  state: ConfinementState | undefined,
): string[] {
  const { tokens, unterminatedQuote } = tokenizeCommandLine(input);
  if (!tokens[0] || unterminatedQuote || /[\p{Cc}\p{Cf}]/u.test(input))
    return ['Enter a single command with complete quotes.'];
  const route = isolationRoute(mode, tokens);
  const major = tokens[0] === 'node' ? inProcessNodeTestMajor(tokens.slice(1)) : undefined;
  const heading = ISOLATION_LABEL[mode] + ' · Preview only';
  const recheck = 'Nothing ran. Permissions and readiness are checked again at launch.';
  if (route === 'blocked')
    return [
      heading,
      'Isolation required. This command cannot start.',
      'Only explicit in-process Node tests are supported.',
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
