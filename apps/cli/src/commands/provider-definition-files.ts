import { incident } from '../diagnostics/source.js';
import { resolve } from 'node:path';
import {
  CustomProviderIdentitySchema,
  type ProviderDefinitionV1,
} from '@relavium/shared/provider-definition';

import { EXIT_CODES, type ExitCode } from '../process/exit-codes.js';
import {
  definitionFormatFromPath,
  publishProviderDefinition,
  renderProviderDefinition,
  scaffoldProviderDefinition,
} from '../providers/definition-output.js';
import { containsProviderCredentialText } from '../providers/definition-text-safety.js';
import { writeRecordLines } from '../render/records.js';
import type { CommandInput, DispatchContext } from './input.js';

type FileAction = 'provider init' | 'provider export';

function fileActionFailure(
  ctx: DispatchContext,
  action: FileAction,
  reason: 'invalid_definition' | 'conflict' | 'commit_failed',
  message: string,
): ExitCode {
  const failed = reason === 'commit_failed';
  if (failed) incident('storage_failed');
  if (reason === 'invalid_definition') incident('validation_failed');
  if (ctx.global.json) {
    writeRecordLines(ctx.io, [
      { schemaVersion: 1, action, status: failed ? 'failed' : 'refused', reason },
    ]);
  } else ctx.io.writeErr(message + '\n');
  return failed ? EXIT_CODES.workflowFailed : EXIT_CODES.invalidInvocation;
}

/** Both portable file commands serialize and publish through the same bounded path. */
export function outputProviderDefinition(
  action: FileAction,
  definition: ProviderDefinitionV1,
  input: CommandInput,
  ctx: DispatchContext,
): ExitCode {
  const requested = input.options['format'];
  const output = input.options['output'];
  const extension = typeof output === 'string' ? definitionFormatFromPath(output) : undefined;
  if (
    (requested !== undefined && requested !== 'toml' && requested !== 'yaml') ||
    (output !== undefined &&
      (typeof output !== 'string' ||
        /[/\\]$/u.test(output) ||
        extension === undefined ||
        (requested !== undefined && requested !== extension)))
  ) {
    return fileActionFailure(
      ctx,
      action,
      'invalid_definition',
      'Use TOML or YAML and choose an output file with a matching extension.',
    );
  }
  const format = requested ?? extension ?? 'toml';
  if (containsProviderCredentialText(definition)) {
    return fileActionFailure(
      ctx,
      action,
      'invalid_definition',
      'Remove credential-shaped text from the definition before writing a portable copy.',
    );
  }
  const success = { schemaVersion: 1, action, status: 'ok', provider: definition.id, format };
  if (ctx.global.json && output === undefined) {
    writeRecordLines(ctx.io, [{ ...success, definition }]);
    return EXIT_CODES.success;
  }
  const text = renderProviderDefinition(definition, format);
  if (text === undefined) {
    return fileActionFailure(
      ctx,
      action,
      'invalid_definition',
      'The definition exceeds 256 KiB in this format. Try the other format or shorten the definition.',
    );
  }
  if (typeof output === 'string') {
    const result = publishProviderDefinition(resolve(ctx.global.cwd, output), text);
    if (result === 'conflict') {
      return fileActionFailure(
        ctx,
        action,
        result,
        'The output path already exists. Choose a new file.',
      );
    }
    if (result === 'commit_failed') {
      return fileActionFailure(
        ctx,
        action,
        result,
        'Could not publish the definition. Check the destination, then try a new file or stdout.',
      );
    }
  }
  if (ctx.global.json) {
    writeRecordLines(ctx.io, [{ ...success, output: 'written' }]);
  } else if (output === undefined) ctx.io.writeOut(text);
  else ctx.io.writeOut('Wrote the portable provider definition.\n');
  return EXIT_CODES.success;
}

export function providerInitCommand(input: CommandInput, ctx: DispatchContext): ExitCode {
  if (ctx.invocation?.registry.termination !== undefined) return EXIT_CODES.success;
  const action = 'provider init';
  const identity = CustomProviderIdentitySchema.safeParse(input.positionals[0]);
  if (!identity.success) {
    return fileActionFailure(
      ctx,
      action,
      'invalid_definition',
      'Choose a valid custom provider ID outside the reserved namespaces.',
    );
  }
  return outputProviderDefinition(action, scaffoldProviderDefinition(identity.data), input, ctx);
}
