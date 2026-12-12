import { CliError } from '../process/cli-error.js';
import type { ExitCode } from '../process/exit-codes.js';
import { writeRecordLines } from '../render/records.js';
import type { DispatchContext } from './input.js';

/** Once dispatched, known model command refusals have the same result channel as success.
 * Leave cancellation, output failures and unexpected exceptions to the process owner. */
export async function modelCommandResult(
  ctx: DispatchContext,
  action: string,
  run: () => Promise<ExitCode>,
): Promise<ExitCode> {
  try {
    return await run();
  } catch (error) {
    if (
      !ctx.global.json ||
      !(error instanceof CliError) ||
      ![
        'invalid_invocation',
        'config_error',
        'storage_unavailable',
        'config_write_refused',
      ].includes(error.code)
    )
      throw error;
    writeRecordLines(ctx.io, [
      {
        schemaVersion: 1,
        action,
        status: error.code === 'storage_unavailable' ? 'failed' : 'refused',
        reason: error.code,
      },
    ]);
    return error.exitCode;
  }
}
