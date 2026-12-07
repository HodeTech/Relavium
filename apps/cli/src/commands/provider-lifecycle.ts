import { select } from '@clack/prompts';
import { CustomProviderIdentitySchema } from '@relavium/shared/provider-definition';

import { runSessionPrompt } from '../chat/session-prompt.js';
import { resolveHomeDir } from '../config/load.js';
import { globalConfigDir } from '../config/paths.js';
import { withCommandLifetime } from '../process/command-lifetime.js';
import { EXIT_CODES, type ExitCode } from '../process/exit-codes.js';
import { isInteractiveTerminal } from '../process/output-mode.js';
import {
  changeProviderLifecycle,
  lifecycleEffect,
  lifecycleRepair,
} from '../providers/provider-lifecycle.js';
import { writeRecordLines } from '../render/records.js';
import type { ProviderLifecycleOperation } from './descriptors.js';
import type { CommandInput, DispatchContext } from './input.js';

export function providerLifecycleCommand(
  operation: ProviderLifecycleOperation,
  input: CommandInput,
  ctx: DispatchContext,
): Promise<ExitCode> {
  return withCommandLifetime(ctx, async (owned) => {
    const provider = CustomProviderIdentitySchema.safeParse(input.positionals[0]);
    const report = (
      reason: string,
      detail: string,
      code: ExitCode = EXIT_CODES.invalidInvocation,
    ): ExitCode => {
      if (owned.global.json) {
        writeRecordLines(owned.io, [
          {
            schemaVersion: 1,
            action: `provider ${operation.action}`,
            status: 'refused',
            reason,
            ...(provider.success ? { provider: provider.data } : {}),
          },
        ]);
      } else owned.io.writeErr(`${detail}\n`);
      return code;
    };
    if (!provider.success)
      return report('invalid_provider', 'Choose an exact imported provider ID.');
    const { io } = owned;
    const lifetime = owned.commandLifetime;
    const tty =
      lifetime !== undefined &&
      isInteractiveTerminal({
        stdoutIsTty: io.stdoutIsTty,
        stdinIsTty: io.stdinIsTty,
        env: io.env,
        json: owned.global.json,
      });
    const forced = input.options['force'] === true;
    if (operation.action !== 'enable' && !forced && !tty)
      return report('confirmation_required', 'Use an interactive terminal or pass --force.');
    const confirm = async () => {
      if (operation.action === 'enable' || forced) return true;
      if (lifetime === undefined) return false;
      const { terminalIo, work } = lifetime;
      const { nativeStdin: input, nativeStdout: output } = terminalIo;
      if (input === undefined || output === undefined) return false;
      await io.writeOutAcknowledged(`${provider.data}\n${lifecycleEffect[operation.state]}\n`);
      const answer = await runSessionPrompt(
        work.invocation,
        terminalIo,
        work.assertAdmitting,
        work.failure,
        (signal) =>
          select({
            message: operation.label,
            initialValue: 'cancel',
            options: [
              { value: 'cancel', label: 'Cancel' },
              { value: 'confirm', label: 'Confirm' },
            ],
            input,
            output,
            signal,
          }),
        work.signal,
      );
      return answer === 'confirm';
    };
    const result = await changeProviderLifecycle(
      globalConfigDir(resolveHomeDir({})),
      provider.data,
      operation.state,
      confirm,
      lifetime?.work.assertAdmitting ?? (() => {}),
    );
    if (result.kind !== 'saved') return report(result.kind, lifecycleRepair[result.kind]);
    if (owned.global.json)
      writeRecordLines(io, [
        {
          schemaVersion: 1,
          action: `provider ${operation.action}`,
          status: 'saved',
          provider: provider.data,
          ...result.lifecycle,
          ...('cleanupPending' in result && result.cleanupPending ? { cleanupPending: true } : {}),
        },
      ]);
    else {
      io.writeOut(`${provider.data}: ${result.lifecycle.state}.\n`);
      if ('cleanupPending' in result && result.cleanupPending)
        io.writeErr('Keychain cleanup is pending. Unlock the OS keychain and repeat removal.\n');
    }
    return EXIT_CODES.success;
  });
}
