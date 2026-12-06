import { lstatSync, type BigIntStats } from 'node:fs';
import { join } from 'node:path';
import type { ProviderDraft, StageProviderDraftResult } from '@relavium/db/provider-drafts';
import {
  CustomProviderIdentitySchema,
  ProviderIdentitySchema,
} from '@relavium/shared/provider-definition';

import { resolveHomeDir } from '../config/load.js';
import { globalConfigDir } from '../config/paths.js';
import { projectCliError } from '../process/cli-error.js';
import { EXIT_CODES, type ExitCode } from '../process/exit-codes.js';
import {
  readProviderDefinition,
  type ProviderDefinitionDiagnostic,
  type ProviderDefinitionResult,
} from '../providers/definition-file.js';
import { previewProviderRoute, type ProviderRoutePreview } from '../providers/route-preview.js';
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
        ...definitionEvidence(result),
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

type DefinitionEvidence = Readonly<{ definitionSha256: string }> & Partial<ProviderRoutePreview>;

function definitionEvidence(
  result: Extract<ProviderDefinitionResult, { valid: true }>,
): DefinitionEvidence {
  return { definitionSha256: result.definitionSha256, ...previewProviderRoute(result.definition) };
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

type DraftRegistryState =
  | { readonly kind: 'unavailable' }
  | { readonly kind: 'missing'; readonly parent?: BigIntStats }
  | { readonly kind: 'regular'; readonly parent: BigIntStats; readonly file: BigIntStats };

function draftRegistryState(directory: string): DraftRegistryState {
  try {
    const parent = lstatSync(directory, { bigint: true, throwIfNoEntry: false });
    if (parent === undefined) return { kind: 'missing' };
    if (!parent.isDirectory() || parent.ino === 0n) return { kind: 'unavailable' };
    const path = join(directory, 'history.db');
    for (const suffix of [
      '-wal',
      '-shm',
      '-journal',
      '.migrate.lock',
      '.migrate.lock-wal',
      '.migrate.lock-shm',
      '.migrate.lock-journal',
    ]) {
      const sidecar = lstatSync(path + suffix, { bigint: true, throwIfNoEntry: false });
      if (sidecar !== undefined && !isRegistryFile(sidecar)) return { kind: 'unavailable' };
    }
    const file = lstatSync(path, { bigint: true, throwIfNoEntry: false });
    if (file === undefined) return { kind: 'missing', parent };
    return isRegistryFile(file) ? { kind: 'regular', parent, file } : { kind: 'unavailable' };
  } catch {
    return { kind: 'unavailable' };
  }
}

function isRegistryFile(file: BigIntStats): boolean {
  return file.isFile() && file.nlink === 1n && file.ino !== 0n;
}

function sameRegistry(before: DraftRegistryState, after: DraftRegistryState): boolean {
  return (
    before.kind === 'regular' &&
    after.kind === 'regular' &&
    sameFileIdentity(before.parent, after.parent) &&
    sameFileIdentity(before.file, after.file)
  );
}

function sameFileIdentity(before: BigIntStats, after: BigIntStats): boolean {
  return before.dev === after.dev && before.ino === after.ino;
}

function refusal(
  ctx: DispatchContext,
  action: 'provider import' | 'provider explain' | 'provider export',
  reason: string,
  message: string,
  evidence?: DefinitionEvidence,
): ExitCode {
  if (ctx.global.json) {
    const validation = evidence === undefined ? {} : { valid: true, diagnostics: [], ...evidence };
    writeRecordLines(ctx.io, [
      { schemaVersion: 1, action, status: 'refused', reason, ...validation },
    ]);
  } else ctx.io.writeErr(`${message}\n`);
  return EXIT_CODES.invalidInvocation;
}

function registryFailure(
  ctx: DispatchContext,
  action: 'provider import' | 'provider explain' | 'provider export',
  reason: 'commit_failed' | 'registry_unavailable' | 'invalid_saved_draft',
  evidence?: DefinitionEvidence,
): ExitCode {
  if (ctx.global.json) {
    writeRecordLines(ctx.io, [
      {
        schemaVersion: 1,
        action,
        status: 'failed',
        reason,
        ...(evidence === undefined ? {} : { valid: true, diagnostics: [], ...evidence }),
      },
    ]);
  } else {
    ctx.io.writeErr(
      reason === 'invalid_saved_draft'
        ? 'The saved provider draft failed integrity checks. Restore a verified local registry backup or use a different provider ID.\n'
        : action === 'provider import'
          ? 'Could not save the provider draft. Check that the local registry is a regular writable file and try again.\n'
          : 'Could not read provider drafts. Check that the local registry is a regular readable file and try again.\n',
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
  const evidence = definitionEvidence(result);
  if (!CustomProviderIdentitySchema.safeParse(result.definition.id).success) {
    return refusal(
      ctx,
      action,
      'conflict',
      'Choose a custom provider ID. Built-in provider IDs are reserved.',
      evidence,
    );
  }
  const [
    { openLocalDb },
    { createProviderDraftStore, ProviderDraftStorageError },
    { isOwnedStorageFailure },
    lifetime,
  ] = await Promise.all([
    import('../db/open.js'),
    import('@relavium/db/provider-drafts'),
    import('@relavium/db'),
    import('../process/command-lifetime.js'),
  ]);
  if (ctx.invocation?.registry.termination !== undefined) return EXIT_CODES.success;
  return lifetime.withCommandLifetime(ctx, (owned) => {
    const home = resolveHomeDir({});
    const directory = globalConfigDir(home);
    const previous = draftRegistryState(directory);
    if (previous.kind === 'unavailable') {
      return Promise.resolve(registryFailure(owned, action, 'commit_failed', evidence));
    }
    let opened: ReturnType<typeof openLocalDb>;
    try {
      opened = lifetime.acquireCommandResource(owned.commandLifetime, (capture) =>
        openLocalDb(home, undefined, capture, {
          io: owned.io,
          invocation: owned.invocation,
        }),
      );
    } catch (cause) {
      if (owned.commandLifetime?.work.isStoppedFailure(cause) === true) throw cause;
      if (projectCliError(cause)?.code !== 'storage_unavailable') throw cause;
      return Promise.resolve(registryFailure(owned, action, 'commit_failed', evidence));
    }
    try {
      owned.commandLifetime?.work.assertAdmitting();
      const current = draftRegistryState(directory);
      if (
        current.kind !== 'regular' ||
        (previous.parent !== undefined && !sameFileIdentity(previous.parent, current.parent)) ||
        (previous.kind === 'regular' && !sameFileIdentity(previous.file, current.file))
      ) {
        return Promise.resolve(registryFailure(owned, action, 'commit_failed', evidence));
      }
      let staged: StageProviderDraftResult;
      try {
        staged = createProviderDraftStore(opened.db).stage(result.definition);
      } catch (cause) {
        if (!(cause instanceof ProviderDraftStorageError) && !isOwnedStorageFailure(cause))
          throw cause;
        return Promise.resolve(
          registryFailure(
            owned,
            action,
            cause instanceof ProviderDraftStorageError ? 'invalid_saved_draft' : 'commit_failed',
            evidence,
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
              evidence,
            ),
          );
        case 'legacy_provider':
          return Promise.resolve(
            refusal(
              owned,
              action,
              'conflict',
              'This ID belongs to a registered connection. Choose a different ID for the draft.',
              evidence,
            ),
          );
        case 'conflict':
          return Promise.resolve(
            refusal(
              owned,
              action,
              'conflict',
              'A different draft already uses this ID. Inspect it with relavium provider explain or choose a different ID.',
              evidence,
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
                ...evidence,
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

async function readProviderDraftCommand(
  input: CommandInput,
  ctx: DispatchContext,
  action: 'provider explain' | 'provider export',
): Promise<ExitCode> {
  const identity = ProviderIdentitySchema.safeParse(input.positionals[0]);
  if (!identity.success)
    return refusal(ctx, action, 'invalid_definition', 'Choose a valid provider ID.');
  const directory = globalConfigDir(resolveHomeDir({}));
  const state = draftRegistryState(directory);
  if (state.kind === 'missing')
    return refusal(
      ctx,
      action,
      'draft_not_found',
      'No imported draft for this ID. Use relavium provider list for registered connections.',
    );
  if (state.kind === 'unavailable') return registryFailure(ctx, action, 'registry_unavailable');
  const [
    { openReadOnlyClient, isOwnedStorageFailure },
    { createProviderDraftStore, ProviderDraftStorageError },
  ] = await Promise.all([import('@relavium/db'), import('@relavium/db/provider-drafts')]);
  if (ctx.invocation?.registry.termination !== undefined) return EXIT_CODES.success;
  if (!sameRegistry(state, draftRegistryState(directory)))
    return registryFailure(ctx, action, 'registry_unavailable');
  let opened: ReturnType<typeof openReadOnlyClient>;
  try {
    opened = openReadOnlyClient(join(directory, 'history.db'));
  } catch (cause) {
    if (!isOwnedStorageFailure(cause)) throw cause;
    return registryFailure(ctx, action, 'registry_unavailable');
  }
  let draft: ProviderDraft | undefined;
  try {
    if (!sameRegistry(state, draftRegistryState(directory)))
      return registryFailure(ctx, action, 'registry_unavailable');
    draft = createProviderDraftStore(opened.db).get(identity.data);
  } catch (cause) {
    if (!(cause instanceof ProviderDraftStorageError) && !isOwnedStorageFailure(cause)) throw cause;
    return registryFailure(
      ctx,
      action,
      cause instanceof ProviderDraftStorageError ? 'invalid_saved_draft' : 'registry_unavailable',
    );
  } finally {
    opened.sqlite.close();
  }
  if (!sameRegistry(state, draftRegistryState(directory)))
    return registryFailure(ctx, action, 'registry_unavailable');
  if (draft === undefined)
    return refusal(
      ctx,
      action,
      'draft_not_found',
      'No imported draft for this ID. Use relavium provider list for registered connections.',
    );
  if (action === 'provider export') {
    const { outputProviderDefinition } = await import('./provider-definition-files.js');
    if (ctx.invocation?.registry.termination !== undefined) return EXIT_CODES.success;
    return outputProviderDefinition(action, draft.definition, input, ctx);
  }
  const requested = input.options['route'];
  const preview = previewProviderRoute(
    draft.definition,
    typeof requested === 'string' ? requested : undefined,
  );
  if (preview === undefined)
    return refusal(
      ctx,
      action,
      'route_not_found',
      'The draft has no route with that ID. Choose a route declared in the imported definition.',
    );
  const summary = draftSummary(draft);
  if (ctx.global.json)
    writeRecordLines(ctx.io, [{ schemaVersion: 1, action, status: 'ok', ...summary, ...preview }]);
  else {
    ctx.io.writeOut(`${summary.provider} · Draft · Revision ${summary.revision}\n`);
    ctx.io.writeOut(
      `Route ${preview.route} · ${preview.protocol} · ${summary.routeCount} routes · ${summary.modelCount} model entries\n`,
    );
    ctx.io.writeOut(`Route SHA-256 ${preview.routeKey}\n`);
    ctx.io.writeOut(`Definition SHA-256 ${summary.definitionSha256}\nRoute approval required.\n`);
  }
  return EXIT_CODES.success;
}

export function providerExplainDraftCommand(
  input: CommandInput,
  ctx: DispatchContext,
): Promise<ExitCode> {
  return readProviderDraftCommand(input, ctx, 'provider explain');
}

export function providerExportDraftCommand(
  input: CommandInput,
  ctx: DispatchContext,
): Promise<ExitCode> {
  return readProviderDraftCommand(input, ctx, 'provider export');
}
