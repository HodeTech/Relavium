import { shouldEmitCategory } from '../process/diagnostic-policy.js';
import { CliError } from '../process/cli-error.js';
import { withCommandLifetime } from '../process/command-lifetime.js';
import { EXIT_CODES } from '../process/exit-codes.js';
import { isInteractiveTerminal } from '../process/output-mode.js';
import { stringifyJsonLine } from '../render/sanitize.js';
import { describeRelease } from '../updates/description.js';
import { compareReleases, releaseVersion, UpdateError } from '../updates/release.js';
import {
  checkForUpdate,
  installUpdate,
  holdMessage,
  nativeInstallation,
  updateErrorMessage,
  type UpdateStatus,
} from '../updates/service.js';
import type { CommandExecutor, DispatchContext } from './input.js';

function resultText(status: UpdateStatus, requested: unknown) {
  if (status.pending && status.held)
    return (
      'Relavium ' +
      status.pending +
      ' on hold. Running ' +
      status.current +
      '. ' +
      holdMessage(status.held) +
      ' Open /update to review or cancel.'
    );
  if (status.pending)
    return (
      'Relavium ' +
      status.pending +
      ' downloaded and pending activation. Close all Relavium sessions before the next start. Running ' +
      status.current +
      '.'
    );
  if (requested === status.current) return 'Relavium ' + status.current + ' is already installed.';
  if (status.installed)
    return (
      'Relavium ' +
      status.installed +
      ' installed. Restart when ready. Existing sessions keep their current version.'
    );
  if (!status.available) return 'Relavium ' + status.current + ' is up to date.';
  if (status.source === 'native') return nativeOffer(status, status.available);
  let action: string;
  if (!status.managed) action = 'Use your original installation method to update.';
  else if (compareReleases(status.available, status.current) === 'new-line')
    action =
      'Back up your history and review /update or run relavium update --version ' +
      status.available +
      '.';
  else action = 'Run relavium update to install it.';
  return 'Relavium ' + status.available + ' available (running ' + status.current + '). ' + action;
}

function nativeOffer(status: UpdateStatus, available: string) {
  const latest = status.stable?.version === available ? status.stable : status.line;
  const patch =
    status.line?.compatibility === 'compatible' &&
    compareReleases(status.line.version, status.current) === 'patch'
      ? status.line
      : undefined;
  const candidate = patch ?? latest;
  const note = candidate ? ' (' + describeRelease(candidate) + '). ' + candidate.notes : '';
  let action: string;
  if (patch) action = 'Run relavium update for ' + patch.version + '.';
  else if (candidate && candidate.compatibility !== 'compatible')
    action = updateErrorMessage(new UpdateError(candidate.compatibility));
  else action = 'Back up your history before running relavium update --version ' + available + '.';
  const nextLine =
    patch && latest && compareReleases(latest.version, status.current) === 'new-line'
      ? '\nNew release line ' +
        latest.version +
        ' (' +
        describeRelease(latest) +
        '). ' +
        latest.notes
      : '';
  return (
    'Native Relavium ' +
    (candidate?.version ?? available) +
    ' available' +
    note +
    ' Running ' +
    status.current +
    '. ' +
    action +
    nextLine
  );
}

function checkingMessage(check: boolean) {
  if (!check) return 'Checking the current installation…\n';
  return nativeInstallation
    ? 'Checking signed Relavium releases…\n'
    : 'Checking the npm registry…\n';
}

function performUpdate(
  owned: DispatchContext,
  check: boolean,
  target: string,
  interactive: boolean,
) {
  const { io, commandLifetime } = owned;
  const signal = commandLifetime?.work.signal;
  if (check) return checkForUpdate(signal);
  if (!interactive || !nativeInstallation) return installUpdate(target, signal);
  return installUpdate(target, signal, (percent) =>
    io.writeErr(
      percent === 100
        ? 'Downloaded 100%. Verifying package…\n'
        : 'Downloading · ' + percent + '%\n',
    ),
  );
}

function commandError(error: unknown) {
  const invalid =
    error instanceof UpdateError &&
    ['review', 'version', 'older', 'changed'].includes(error.reason);
  const message =
    nativeInstallation && (!(error instanceof UpdateError) || error.reason === 'ownership')
      ? 'Check relavium --version in a new terminal. Run maintain verify with an independently verified native helper before repair.'
      : updateErrorMessage(error);
  return new CliError(invalid ? 'invalid_invocation' : 'internal', message, { cause: error });
}

export const updateCommand: CommandExecutor = (input, ctx) =>
  withCommandLifetime(ctx, async (owned) => {
    const { io, global } = owned;
    const version = input.options['version'];
    const check = input.options['check'] === true;
    if (version !== undefined && (check || !releaseVersion.safeParse(version).success))
      throw new CliError(
        'invalid_invocation',
        'Use relavium update --check or relavium update --version X.Y.Z.',
      );
    // ADR-0121 and the native host currently admit only pre-1.0 releases.
    // Path recognition is broader so writer leases survive a future upgrade.
    if (nativeInstallation && typeof version === 'string' && !version.startsWith('0.'))
      throw new CliError(
        'invalid_invocation',
        'This native preview supports only 0.x releases. Check /update for eligible versions.',
      );
    const interactive =
      shouldEmitCategory(global, 'decoration') &&
      isInteractiveTerminal({ ...io, json: global.json }) &&
      io.nativeStderr?.isTTY === true;
    if (interactive) io.writeErr(checkingMessage(check));
    let status: UpdateStatus;
    try {
      const target = typeof version === 'string' ? version : 'latest';
      status = await performUpdate(owned, check, target, interactive);
    } catch (error) {
      throw commandError(error);
    }
    await io.writeOutAcknowledged(
      (global.json ? stringifyJsonLine(status) : resultText(status, version)) + '\n',
    );
    return EXIT_CODES.success;
  });
