import { lstatSync } from 'node:fs';
import { join } from 'node:path';
import type { ProviderDraft, StageProviderDraftResult } from '@relavium/db/provider-drafts';
import {
  CustomProviderIdentitySchema,
  ProviderIdentitySchema,
} from '@relavium/shared/provider-definition';

import { resolveHomeDir } from '../config/load.js';
import { globalConfigDir } from '../config/paths.js';
import { EXIT_CODES, type ExitCode } from '../process/exit-codes.js';
import {
  readProviderDefinition,
  type ProviderDefinitionDiagnostic,
} from '../providers/definition-file.js';
import { writeRecordLines } from '../render/records.js';
import type { CommandInput, DispatchContext } from './input.js';

function refusedDefinition(
  ctx: DispatchContext,
  action: 'provider validate' | 'provider import',
  diagnostics: readonly ProviderDefinitionDiagnostic[],
): ExitCode {
  if (ctx.global.json) {
    writeRecordLines(ctx.io, [
      {
        schemaVersion: 1,
        action,
        status: 'refused',
        reason: 'invalid_definition',
        valid: false,
        diagnostics,
      },
    ]);
  } else {
    ctx.io.writeErr('Review the provider definition and try again.\n');
    for (const { fieldPath, line, column, message } of diagnostics) {
      const field = fieldPath.length > 0 ? fieldPath.join('.') : '';
      const location = line === undefined ? '' : `line ${line}, column ${column ?? 1}`;
      const context = [field, location].filter(Boolean).join(' · ');
      ctx.io.writeErr(`  ${context === '' ? '' : `${context} — `}${message}\n`);
    }
  }
  return EXIT_CODES.invalidInvocation;
}

export function providerValidateCommand(input: CommandInput, ctx: DispatchContext): ExitCode {
  const result = readProviderDefinition(input.positionals[0] ?? '', ctx.global.cwd);
  if (!result.valid) return refusedDefinition(ctx, 'provider validate', result.diagnostics);
  const localImportIdAllowed = CustomProviderIdentitySchema.safeParse(result.definition.id).success;
  if (ctx.global.json) {
    writeRecordLines(ctx.io, [
      {
        schemaVersion: 1,
        action: 'provider validate',
        status: 'ok',
        valid: true,
        localImportIdAllowed,
        provider: result.definition.id,
        definitionSha256: result.definitionSha256,
        diagnostics: [],
      },
    ]);
  } else {
    ctx.io.writeOut('Provider definition is valid.\n');
    if (!localImportIdAllowed) {
      ctx.io.writeOut(
        'This ID is reserved for a built-in provider. Choose a custom ID to import.\n',
      );
    }
  }
  return EXIT_CODES.success;
}

function draftSummary(draft: ProviderDraft) {
  return {
    provider: draft.definition.id,
    state: 'draft',
    definitionSha256: draft.definitionSha256,
    revision: draft.revision,
    createdAt: draft.createdAt,
    protocol: draft.definition.protocol,
    routeCount: 1 + (draft.definition.routes?.length ?? 0),
    modelCount: draft.definition.models?.length ?? 0,
  };
}

function refusal(
  ctx: DispatchContext,
  action: 'provider import' | 'provider explain',
  reason: string,
  message: string,
  definitionSha256?: string,
): ExitCode {
  if (ctx.global.json) {
    const validation =
      definitionSha256 === undefined ? {} : { valid: true, diagnostics: [], definitionSha256 };
    writeRecordLines(ctx.io, [
      { schemaVersion: 1, action, status: 'refused', reason, ...validation },
    ]);
  } else ctx.io.writeErr(`${message}\n`);
  return EXIT_CODES.invalidInvocation;
}

function registryFailure(
  ctx: DispatchContext,
  action: 'provider import' | 'provider explain',
  reason: 'commit_failed' | 'registry_unavailable' | 'invalid_saved_draft',
  definitionSha256?: string,
): ExitCode {
  if (ctx.global.json) {
    writeRecordLines(ctx.io, [
      {
        schemaVersion: 1,
        action,
        status: 'failed',
        reason,
        ...(definitionSha256 === undefined
          ? {}
          : { valid: true, diagnostics: [], definitionSha256 }),
      },
    ]);
  } else {
    ctx.io.writeErr(
      reason === 'invalid_saved_draft'
        ? 'The saved provider draft failed integrity checks. Restore a verified local registry backup or use a different provider ID.\n'
        : action === 'provider import'
          ? 'Could not save the provider draft. Check access to the local registry and try again.\n'
          : 'Could not read provider drafts. Check access to the local registry and try again.\n',
    );
  }
  return EXIT_CODES.workflowFailed;
}

export async function providerImportCommand(
  input: CommandInput,
  ctx: DispatchContext,
): Promise<ExitCode> {
  const action = 'provider import';
  const result = readProviderDefinition(input.positionals[0] ?? '', ctx.global.cwd);
  if (!result.valid) return refusedDefinition(ctx, action, result.diagnostics);
  if (!CustomProviderIdentitySchema.safeParse(result.definition.id).success) {
    return refusal(
      ctx,
      action,
      'conflict',
      'Choose a custom provider ID. Built-in provider IDs are reserved.',
      result.definitionSha256,
    );
  }
  const [{ openLocalDb }, { createProviderDraftStore, ProviderDraftStorageError }, lifetime] =
    await Promise.all([
      import('../db/open.js'),
      import('@relavium/db/provider-drafts'),
      import('../process/command-lifetime.js'),
    ]);
  if (ctx.invocation?.registry.termination !== undefined) return EXIT_CODES.success;
  return lifetime.withCommandLifetime(ctx, (owned) => {
    let opened: ReturnType<typeof openLocalDb>;
    try {
      opened = lifetime.acquireCommandResource(owned.commandLifetime, (capture) =>
        openLocalDb(resolveHomeDir({}), undefined, capture, {
          io: owned.io,
          invocation: owned.invocation,
        }),
      );
    } catch (cause) {
      if (owned.commandLifetime?.work.isStoppedFailure(cause) === true) throw cause;
      return Promise.resolve(
        registryFailure(owned, action, 'commit_failed', result.definitionSha256),
      );
    }
    try {
      owned.commandLifetime?.work.assertAdmitting();
      let staged: StageProviderDraftResult;
      try {
        staged = createProviderDraftStore(opened.db).stage(result.definition);
      } catch (cause) {
        return Promise.resolve(
          registryFailure(
            owned,
            action,
            cause instanceof ProviderDraftStorageError ? 'invalid_saved_draft' : 'commit_failed',
            result.definitionSha256,
          ),
        );
      }
      switch (staged.kind) {
        case 'reserved_id':
          return Promise.resolve(
            refusal(
              owned,
              action,
              'conflict',
              'Choose a custom provider ID. Built-in provider IDs are reserved.',
              result.definitionSha256,
            ),
          );
        case 'legacy_provider':
          return Promise.resolve(
            refusal(
              owned,
              action,
              'conflict',
              'This ID belongs to a registered connection. Choose a different ID for the draft.',
              result.definitionSha256,
            ),
          );
        case 'conflict':
          return Promise.resolve(
            refusal(
              owned,
              action,
              'conflict',
              'A different draft already uses this ID. Inspect it with relavium provider explain or choose a different ID.',
              result.definitionSha256,
            ),
          );
        case 'invalid_definition':
          return Promise.resolve(refusedDefinition(owned, action, []));
        case 'created':
        case 'unchanged':
          if (owned.global.json) {
            writeRecordLines(owned.io, [
              {
                schemaVersion: 1,
                action,
                status: 'ok',
                valid: true,
                diagnostics: [],
                ...draftSummary(staged.draft),
              },
            ]);
          } else {
            const verb = staged.kind === 'created' ? 'Saved draft' : 'Draft already saved for';
            owned.io.writeOut(`${verb} ${staged.draft.definition.id}. Route approval required.\n`);
          }
          return Promise.resolve(EXIT_CODES.success);
      }
    } finally {
      if (owned.commandLifetime === undefined) opened.close();
    }
  });
}

export async function providerExplainDraftCommand(
  input: CommandInput,
  ctx: DispatchContext,
): Promise<ExitCode> {
  const action = 'provider explain';
  const identity = ProviderIdentitySchema.safeParse(input.positionals[0]);
  if (!identity.success)
    return refusal(ctx, action, 'invalid_definition', 'Choose a valid provider ID.');
  const path = join(globalConfigDir(resolveHomeDir({})), 'history.db');
  let entry: ReturnType<typeof lstatSync> | undefined;
  try {
    entry = lstatSync(path, { throwIfNoEntry: false });
  } catch {
    return registryFailure(ctx, action, 'registry_unavailable');
  }
  if (entry === undefined)
    return refusal(
      ctx,
      action,
      'draft_not_found',
      'No imported draft for this ID. Use relavium provider list for registered connections.',
    );
  if (!entry.isFile()) return registryFailure(ctx, action, 'registry_unavailable');
  const [{ openReadOnlyClient }, { createProviderDraftStore, ProviderDraftStorageError }] =
    await Promise.all([import('@relavium/db'), import('@relavium/db/provider-drafts')]);
  if (ctx.invocation?.registry.termination !== undefined) return EXIT_CODES.success;
  let draft: ProviderDraft | undefined;
  try {
    const opened = openReadOnlyClient(path);
    try {
      draft = createProviderDraftStore(opened.db).get(identity.data);
    } finally {
      opened.sqlite.close();
    }
  } catch (cause) {
    return registryFailure(
      ctx,
      action,
      cause instanceof ProviderDraftStorageError ? 'invalid_saved_draft' : 'registry_unavailable',
    );
  }
  if (draft === undefined)
    return refusal(
      ctx,
      action,
      'draft_not_found',
      'No imported draft for this ID. Use relavium provider list for registered connections.',
    );
  const summary = draftSummary(draft);
  if (ctx.global.json)
    writeRecordLines(ctx.io, [{ schemaVersion: 1, action, status: 'ok', ...summary }]);
  else {
    ctx.io.writeOut(`${summary.provider} · Draft · Revision ${summary.revision}\n`);
    ctx.io.writeOut(
      `${summary.protocol} · ${summary.routeCount} routes · ${summary.modelCount} models\n`,
    );
    ctx.io.writeOut(`Definition SHA-256 ${summary.definitionSha256}\nRoute approval required.\n`);
  }
  return EXIT_CODES.success;
}
