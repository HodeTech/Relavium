import { shouldEmitCategory } from '../process/diagnostic-policy.js';
import { CliError } from '../process/cli-error.js';
import { withCommandLifetime } from '../process/command-lifetime.js';
import { EXIT_CODES } from '../process/exit-codes.js';
import { isInteractiveTerminal } from '../process/output-mode.js';
import { stringifyJsonLine } from '../render/sanitize.js';
import { compareReleases, releaseVersion, UpdateError } from '../updates/release.js';
import {
  checkForUpdate,
  installUpdate,
  holdMessage,
  nativeInstallation,
  updateErrorMessage,
  type UpdateStatus,
} from '../updates/service.js';
import type { CommandExecutor } from './input.js';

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
  if (status.source === 'native' && status.available) {
    const candidate = status.stable?.version === status.available ? status.stable : status.line;
    const patch =
      status.line?.compatibility === 'compatible' &&
      compareReleases(status.line.version, status.current) === 'patch'
        ? status.line.version
        : undefined;
    const note = candidate
      ? ' (' + candidate.bytes + ' bytes, ' + candidate.compatibility + '). ' + candidate.notes
      : '';
    const action = patch
      ? 'Run relavium update for ' + patch + '.'
      : 'Review /update before changing versions.';
    return (
      'Native Relavium ' +
      status.available +
      ' available' +
      note +
      ' Running ' +
      status.current +
      '. ' +
      action
    );
  }
  if (!status.available) return 'Relavium ' + status.current + ' is up to date.';
  const action = !status.managed
    ? 'Use your original installation method to update.'
    : compareReleases(status.available, status.current) === 'new-line'
      ? 'Back up your history and review /update or run relavium update --version ' +
        status.available +
        '.'
      : 'Run relavium update to install it.';
  return 'Relavium ' + status.available + ' available (running ' + status.current + '). ' + action;
}

export const updateCommand: CommandExecutor = (input, ctx) =>
  withCommandLifetime(ctx, async (owned) => {
    const { io, global, commandLifetime } = owned;
    const version = input.options['version'];
    const check = input.options['check'] === true;
    if (version !== undefined && (check || !releaseVersion.safeParse(version).success))
      throw new CliError(
        'invalid_invocation',
        'Use relavium update --check or relavium update --version X.Y.Z.',
      );
    const interactive =
      shouldEmitCategory(global, 'decoration') &&
      isInteractiveTerminal({ ...io, json: global.json }) &&
      io.nativeStderr?.isTTY;
    if (interactive)
      io.writeErr(
        check
          ? nativeInstallation
            ? 'Checking signed Relavium releases…\n'
            : 'Checking the npm registry…\n'
          : 'Verifying and staging Relavium. This may take a few minutes…\n',
      );
    let status: UpdateStatus;
    try {
      const signal = commandLifetime?.work.signal;
      const target = typeof version === 'string' ? version : 'latest';
      status = check
        ? await checkForUpdate(signal)
        : interactive && nativeInstallation
          ? await installUpdate(target, signal, (percent) =>
              io.writeErr(
                percent === 100
                  ? 'Downloaded 100%. Verifying package…\n'
                  : 'Downloading · ' + percent + '%\n',
              ),
            )
          : await installUpdate(target, signal);
    } catch (error) {
      const invalid =
        error instanceof UpdateError &&
        ['review', 'version', 'older', 'changed'].includes(error.reason);
      throw new CliError(invalid ? 'invalid_invocation' : 'internal', updateErrorMessage(error));
    }
    await io.writeOutAcknowledged(
      (global.json ? stringifyJsonLine(status) : resultText(status, version)) + '\n',
    );
    return EXIT_CODES.success;
  });
