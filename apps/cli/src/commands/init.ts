import { homedir } from 'node:os';
import { join, relative, resolve } from 'node:path';

import { prepareProjectInit } from '../authoring/project-init.js';
import { withSessionReadline } from '../chat/session-readline.js';
import {
  MacosManagedCheckoutError,
  prepareMacosManagedEnrollment,
  provisionMacosManagedCheckout,
} from '../engine/tool-host/confinement/macos-managed-enrollment.js';
import {
  MacosEnrollmentRouteRefused,
  MacosEnrollmentUnconfirmed,
  MacosAttachmentReceiptUnconfirmed,
} from '../engine/tool-host/confinement/macos-managed-project-record.js';
import { MacosManagedAttachmentUnconfirmed } from '../engine/tool-host/confinement/macos-managed-attachment.js';
import { HostDeniedError } from '../engine/tool-host/errors.js';
import { CliError } from '../process/cli-error.js';
import type { CommandLifetime } from '../process/command-lifetime.js';
import { EXIT_CODES, type ExitCode } from '../process/exit-codes.js';
import type { CliIo } from '../process/io.js';
import type { GlobalOptions } from '../process/options.js';
import { isInteractiveTerminal } from '../process/output-mode.js';
import {
  createNativeProcessController,
  nativeProcessesForInvocation,
} from '../process/native-process-owner.js';
import { sanitizeInline, stringifyJsonLine } from '../render/sanitize.js';
import type { CommandExecutor } from './input.js';

/** Explicit shell action; Home confirms the same prepared core in its existing native tree. */
export function initCommand(deps: {
  readonly io: CliIo;
  readonly global: GlobalOptions;
  readonly commandLifetime?: CommandLifetime;
  readonly homeDir?: string;
}): ExitCode {
  const admit = (): void => deps.commandLifetime?.work.assertAdmitting();
  admit();
  const result = prepareProjectInit(deps.global.cwd, deps.homeDir ?? homedir()).publish(admit);
  const path = relative(deps.global.cwd, result.projectConfigDir) || '.';
  const created = result.created.map((directory) => relative(deps.global.cwd, directory) || '.');
  if (deps.global.json)
    deps.io.writeOut(`${stringifyJsonLine({ status: result.status, path, created })}\n`);
  else if (result.status === 'already-initialized')
    deps.io.writeOut(`Already initialized at ${sanitizeInline(path)}.\n`);
  else for (const directory of created) deps.io.writeOut(`Created ${sanitizeInline(directory)}\n`);
  return EXIT_CODES.success;
}

const managedDiskSizeMiB = 1536;

export const executeInit: CommandExecutor = async (input, deps) => {
  const name = input.options['managed'];
  const mount = input.options['mount'];
  const revision = input.options['revision'];
  if (name === undefined && mount === undefined && revision === undefined) return initCommand(deps);
  if (
    typeof name !== 'string' ||
    !/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/u.test(name) ||
    name.length > 48 ||
    typeof mount !== 'string' ||
    typeof revision !== 'string'
  )
    throw new CliError(
      'invalid_invocation',
      'Use init --managed NAME --mount DIRECTORY --revision COMMIT.',
    );
  if (
    !isInteractiveTerminal({
      json: deps.global.json,
      stdoutIsTty: deps.io.stdoutIsTty,
      stdinIsTty: deps.io.stdinIsTty,
      env: deps.io.env,
    })
  )
    throw new CliError(
      'invalid_invocation',
      'Managed checkout enrollment needs an interactive terminal.',
    );

  const signal = deps.commandLifetime?.work.signal ?? new AbortController().signal;
  const prepared = await prepareMacosManagedEnrollment({
    source: deps.global.cwd,
    revision,
    mount: resolve(deps.global.cwd, mount),
    imageSizeMiB: managedDiskSizeMiB,
  }).catch((cause: unknown) => {
    if (cause instanceof MacosManagedCheckoutError)
      throw new CliError('invalid_invocation', cause.message);
    throw cause;
  });
  signal.throwIfAborted();
  const preview = [
    `Managed checkout  ${name}`,
    `Source            ${stringifyJsonLine(prepared.source)}`,
    `Commit            ${prepared.revision}`,
    `Checkout          ${stringifyJsonLine(join(prepared.mount.path, 'checkout'))}`,
    `Disk image        Up to ${prepared.imageSizeMiB.toLocaleString('en-US')} MiB`,
    'The original checkout and its local changes stay in place.',
    'Type yes to create the checkout, or press Enter to cancel. ',
  ];
  const approved = await withSessionReadline(
    deps.io.stdin,
    undefined,
    () => () => undefined,
    async (reader, stop) => {
      signal.addEventListener('abort', stop, { once: true });
      try {
        signal.throwIfAborted();
        await deps.io.writeOutAcknowledged(`${preview.join('\n')}\n`);
        const answers = reader[Symbol.asyncIterator]();
        try {
          const answer = await answers.next();
          return answer.done !== true && answer.value.trim().toLowerCase() === 'yes';
        } finally {
          await answers.return?.();
        }
      } finally {
        signal.removeEventListener('abort', stop);
      }
    },
  );
  signal.throwIfAborted();
  if (!approved) {
    deps.io.writeOut('Managed checkout creation cancelled.\n');
    return EXIT_CODES.success;
  }
  await provisionMacosManagedCheckout({
    home: homedir(),
    name,
    approval: prepared,
    signal,
    native: nativeProcessesForInvocation(deps.invocation) ?? createNativeProcessController(),
  }).catch((cause: unknown) => {
    if (cause instanceof MacosManagedCheckoutError) throw new CliError('internal', cause.message);
    if (cause instanceof MacosEnrollmentRouteRefused)
      throw new CliError('internal', 'The selected mount could not be reserved for this checkout.');
    if (
      cause instanceof MacosEnrollmentUnconfirmed ||
      cause instanceof MacosAttachmentReceiptUnconfirmed ||
      cause instanceof MacosManagedAttachmentUnconfirmed
    )
      throw new CliError(
        'internal',
        'Managed checkout creation is unconfirmed. Its local receipt was kept.',
      );
    if (cause instanceof HostDeniedError)
      throw new CliError('internal', 'Managed checkout creation was refused.');
    throw cause;
  });
  deps.io.writeOut(`Managed checkout ready. Open with relavium chat --managed ${name}.\n`);
  return EXIT_CODES.success;
};
