import { classified, incident } from '../diagnostics/source.js';
import { deploymentIndex } from '../engine/deployment-index.js';
import { join } from 'node:path';
import { setTimeout } from 'node:timers/promises';
import type {
  ProviderDraft,
  ProviderDraftVersion,
  StageProviderDraftResult,
} from '@relavium/db/provider-drafts';
import {
  CustomProviderIdentitySchema,
  ProviderIdentitySchema,
} from '@relavium/shared/provider-definition';

import { resolveHomeDir } from '../config/load.js';
import { globalConfigDir } from '../config/paths.js';
import { preparePermissionState } from '../engine/tool-host/fs-native-metadata.js';
import { projectCliError } from '../process/cli-error.js';
import { EXIT_CODES, type ExitCode } from '../process/exit-codes.js';
import type { InvocationWorkOwner } from '../process/invocation-work-owner.js';
import { approvalRegistryState } from '../providers/approval-registry.js';
import {
  readProviderDefinition,
  type ProviderDefinitionDiagnostic,
  type ProviderDefinitionResult,
} from '../providers/definition-file.js';
import { containsCredentialText } from '../providers/definition-text-safety.js';
import {
  draftRegistryState,
  formatDraftVersion,
  parseDraftVersion,
  inspectProviderDraft,
  sameFileIdentity,
  sameRegistry,
  type DraftRegistryState,
} from '../providers/draft-registry.js';
import { previewProviderRoute, type ProviderRoutePreview } from '../providers/route-preview.js';
import { writeRecordLines } from '../render/records.js';
import type { CommandInput, DispatchContext } from './input.js';

function refusedDefinition(
  ctx: DispatchContext,
  action: 'provider validate' | 'provider import' | 'provider add' | 'models add',
  diagnostics: readonly ProviderDefinitionDiagnostic[],
): ExitCode {
  incident('validation_failed');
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
    replaceVersion: formatDraftVersion(draft),
    createdAt: draft.createdAt,
    protocol: draft.definition.protocol,
    routeCount: 1 + (draft.definition.routes?.length ?? 0),
    modelCount: draft.definition.models?.length ?? 0,
  };
}

function refusal(
  ctx: DispatchContext,
  action:
    | 'provider import'
    | 'provider add'
    | 'models add'
    | 'provider explain'
    | 'provider export',
  reason: string,
  message: string,
  evidence?: DefinitionEvidence,
): ExitCode {
  if (reason === 'invalid_definition') incident('validation_failed');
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
  action:
    | 'provider import'
    | 'provider add'
    | 'models add'
    | 'provider explain'
    | 'provider export',
  reason: 'commit_failed' | 'registry_unavailable' | 'invalid_saved_draft',
  evidence?: DefinitionEvidence,
  cause?: unknown,
): ExitCode {
  classified(reason === 'invalid_saved_draft' ? 'validation_failed' : 'storage_failed', cause);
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
        ? 'The saved provider draft or registry failed integrity checks. Inspect it or restore a verified backup.\n'
        : action === 'provider import' || action === 'provider add' || action === 'models add'
          ? 'Could not save the provider draft. Check that the local registry is a regular writable file and try again.\n'
          : 'Could not read provider drafts. Check that the local registry is a regular readable file and try again.\n',
    );
  }
  return EXIT_CODES.workflowFailed;
}

export function providerImportCommand(
  input: CommandInput,
  ctx: DispatchContext,
): Promise<ExitCode> {
  const action = 'provider import';
  const rawReplacement = input.options['replace'];
  const expected = parseDraftVersion(rawReplacement);
  if (rawReplacement !== undefined && expected === undefined)
    return Promise.resolve(
      refusal(
        ctx,
        action,
        'invalid_definition',
        'Pass the revision and SHA-256 shown by provider explain to --replace.',
      ),
    );
  return saveProviderProposal(
    ctx,
    action,
    readProviderDefinition(input.positionals[0] ?? '', ctx.global.cwd),
    expected === undefined ? undefined : { expected },
  );
}

type ProposalAction = 'provider import' | 'provider add' | 'models add';
type ProposalOptions = { readonly expected?: ProviderDraftVersion; readonly catalogManaged?: true };
type SavedDraft = Extract<StageProviderDraftResult, { readonly draft: ProviderDraft }>;

function savedMessage(staged: SavedDraft) {
  const id = staged.draft.definition.id;
  if (staged.kind === 'created') return `Saved draft ${id}. Route approval required.\n`;
  if (staged.kind === 'updated')
    return `Saved revision ${staged.draft.revision} of ${id}. Review its routes before use.\n`;
  return `Draft already saved for ${id}. Use relavium provider explain ${id} to inspect its routes.\n`;
}

function reportSaved(
  ctx: DispatchContext,
  action: ProposalAction,
  evidence: DefinitionEvidence,
  staged: SavedDraft,
): ExitCode {
  const removed =
    staged.kind === 'updated'
      ? staged.removedRoutes.filter((id) => !containsCredentialText(id))
      : [];
  const omittedRoutes = staged.kind === 'updated' && removed.length < staged.removedRoutes.length;
  if (ctx.global.json) {
    writeRecordLines(ctx.io, [
      {
        schemaVersion: 1,
        action,
        status: 'ok',
        valid: true,
        diagnostics: [],
        ...draftSummary(staged.draft),
        ...(staged.kind === 'updated' ? { removedRoutes: removed } : {}),
        ...(omittedRoutes ? { removedRouteIdentifiersOmitted: true } : {}),
        ...evidence,
      },
    ]);
  } else {
    const id = staged.draft.definition.id;
    ctx.io.writeOut(savedMessage(staged));
    for (const route of removed) {
      ctx.io.writeOut(
        `Removed route ${route}. If you stored an API key for it, remove it for this revision with:\n  relavium provider remove-key ${id} --route ${route} --if-draft ${formatDraftVersion(staged.draft)}\n`,
      );
    }
    if (omittedRoutes)
      ctx.io.writeOut(
        'A former route identifier was omitted. Inspect local registry integrity before key cleanup.\n',
      );
  }
  return EXIT_CODES.success;
}

function conflictMessage({ expected, catalogManaged }: ProposalOptions) {
  if (catalogManaged)
    return 'A saved catalog connection has a different definition. Open /providers and choose Review catalog setup.';
  if (expected === undefined)
    return 'A different draft already uses this ID. Use relavium provider explain to review its current revision.';
  return 'The draft changed since inspection. Use relavium provider explain to review the latest revision.';
}

function reportProposal(
  ctx: DispatchContext,
  action: ProposalAction,
  evidence: DefinitionEvidence,
  staged: StageProviderDraftResult,
  options: ProposalOptions,
): ExitCode {
  switch (staged.kind) {
    case 'reserved_id':
      return refusal(
        ctx,
        action,
        'conflict',
        'Choose a custom provider ID. Built-in provider IDs are reserved.',
        evidence,
      );
    case 'legacy_provider':
      return refusal(
        ctx,
        action,
        'conflict',
        'This ID belongs to a registered connection. Choose a different ID for the draft.',
        evidence,
      );
    case 'draft_not_found':
      return refusal(
        ctx,
        action,
        'draft_not_found',
        'Import the provider before replacing its draft.',
        evidence,
      );
    case 'registry_changed':
      return refusal(
        ctx,
        action,
        'conflict',
        'The local registry changed while saving. Inspect the current draft and retry.',
        evidence,
      );
    case 'conflict':
      return refusal(ctx, action, 'conflict', conflictMessage(options), evidence);
    case 'invalid_definition':
      return refusedDefinition(ctx, action, []);
    case 'created':
    case 'updated':
    case 'unchanged':
      return reportSaved(ctx, action, evidence, staged);
  }
}

function openedRegistryMatches(
  previous: Exclude<DraftRegistryState, { kind: 'unavailable' }>,
  current: DraftRegistryState,
): boolean {
  if (current.kind !== 'regular') return false;
  if (previous.parent !== undefined && !sameFileIdentity(previous.parent, current.parent))
    return false;
  return previous.kind !== 'regular' || sameFileIdentity(previous.file, current.file);
}

function replacementWork(work: InvocationWorkOwner | undefined) {
  if (!work) return {};
  return {
    assertAdmitting: work.assertAdmitting,
    sleep: async (ms: number) => {
      try {
        await setTimeout(ms, undefined, { signal: work.signal });
      } catch (cause) {
        work.signal.throwIfAborted();
        throw cause;
      }
    },
  };
}

export async function saveProviderProposal(
  ctx: DispatchContext,
  action: ProposalAction,
  result: ProviderDefinitionResult,
  options: ProposalOptions = {},
): Promise<ExitCode> {
  const { expected, catalogManaged } = options;
  if (!result.valid) return refusedDefinition(ctx, action, result.diagnostics);
  const { definition } = result;
  const evidence = definitionEvidence(result);
  if (!CustomProviderIdentitySchema.safeParse(definition.id).success) {
    return refusal(
      ctx,
      action,
      'conflict',
      'Choose a custom provider ID. Built-in provider IDs are reserved.',
      evidence,
    );
  }
  const {
    openLocalDb,
    createProviderDraftStore,
    ProviderDraftStorageError,
    isOwnedStorageFailure,
    openExistingRegistryWriter,
    readPublishedModelRoster,
    withCommandLifetime,
    acquireCommandResource,
  } = await import('./provider-commit-runtime.js');
  if (ctx.invocation?.registry.termination !== undefined) return EXIT_CODES.success;
  return withCommandLifetime(ctx, async (owned) => {
    const home = resolveHomeDir({});
    const directory = globalConfigDir(home);
    const work = owned.commandLifetime?.work;
    if (expected !== undefined) {
      await preparePermissionState();
      work?.assertAdmitting();
    }
    const inspectRegistry = () =>
      expected === undefined ? draftRegistryState(directory) : approvalRegistryState(directory);
    const previous = inspectRegistry();
    if (previous.kind === 'unavailable') {
      return registryFailure(owned, action, 'commit_failed', evidence);
    }
    if (previous.kind === 'missing' && expected !== undefined)
      return refusal(
        owned,
        action,
        'draft_not_found',
        'Import the provider before replacing its draft.',
        evidence,
      );
    let opened: Pick<ReturnType<typeof openLocalDb>, 'db' | 'close'>;
    try {
      opened = acquireCommandResource(owned.commandLifetime, (capture) => {
        if (expected !== undefined) {
          const client = openExistingRegistryWriter(join(directory, 'history.db'), capture);
          return { db: client.db, close: () => client.sqlite.close() };
        }
        return openLocalDb(home, undefined, capture, {
          io: owned.io,
          invocation: owned.invocation,
        });
      });
    } catch (cause) {
      if (work?.isStoppedFailure(cause) === true) throw cause;
      if (!isOwnedStorageFailure(cause) && projectCliError(cause)?.code !== 'storage_unavailable')
        throw cause;
      return registryFailure(owned, action, 'commit_failed', evidence, cause);
    }
    try {
      work?.assertAdmitting();
      if (!openedRegistryMatches(previous, inspectRegistry()))
        return registryFailure(owned, action, 'commit_failed', evidence);
      return await stageAndReport(opened.db);
    } finally {
      if (owned.commandLifetime === undefined) opened.close();
    }

    async function stageAndReport(db: ReturnType<typeof openLocalDb>['db']): Promise<ExitCode> {
      let staged: StageProviderDraftResult;
      try {
        const store = createProviderDraftStore(db);
        const existing =
          expected === undefined || catalogManaged ? undefined : store.inspect(definition.id);
        const reconnect =
          action === 'provider import' &&
          existing?.draft.origin === 'operator' &&
          existing.lifecycle.state === 'removed'
            ? { reconnect: { state: 'removed' as const, revision: existing.lifecycle.revision } }
            : {};
        if (
          catalogManaged !== true &&
          existing?.draft.origin !== 'operator' &&
          readPublishedModelRoster(db, directory, Date.now()).catalogProviderIds.has(definition.id)
        )
          return refusal(
            owned,
            action,
            'conflict',
            'This provider is catalog-managed. Use Add from catalog to connect it or choose a custom provider ID.',
            evidence,
          );
        const managed = catalogManaged === true ? ({ catalogManaged } as const) : undefined;
        staged =
          expected === undefined
            ? store.stage(definition, managed)
            : await store.replace(definition, expected, {
                verifyRegistry: () => sameRegistry(previous, inspectRegistry()),
                ...reconnect,
                ...managed,
                ...replacementWork(work),
              });
      } catch (cause) {
        if (!(cause instanceof ProviderDraftStorageError) && !isOwnedStorageFailure(cause))
          throw cause;
        return registryFailure(
          owned,
          action,
          cause instanceof ProviderDraftStorageError ? 'invalid_saved_draft' : 'commit_failed',
          evidence,
          cause,
        );
      }
      return reportProposal(owned, action, evidence, staged, options);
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
  const requested = input.options['route'];
  const route = typeof requested === 'string' ? requested : 'default';
  const inspected = await inspectProviderDraft(
    globalConfigDir(resolveHomeDir({})),
    identity.data,
    action === 'provider explain' ? route : undefined,
    () => ctx.invocation?.registry.termination !== undefined,
  );
  if (inspected.kind !== 'found') {
    if (inspected.kind === 'stopped') return EXIT_CODES.success;
    if (inspected.kind !== 'draft_not_found') return registryFailure(ctx, action, inspected.kind);
    return refusal(
      ctx,
      action,
      'draft_not_found',
      'No imported draft for this ID. Use relavium provider list for registered connections.',
    );
  }
  const { draft, approval } = inspected;
  if (action === 'provider export') {
    const { outputProviderDefinition } = await import('./provider-definition-files.js');
    if (ctx.invocation?.registry.termination !== undefined) return EXIT_CODES.success;
    return outputProviderDefinition(action, draft.definition, input, ctx);
  }
  const preview = previewProviderRoute(draft.definition, route);
  if (preview === undefined)
    return refusal(
      ctx,
      action,
      'route_not_found',
      'The draft has no route with that ID. Choose a route declared in the imported definition.',
    );
  const summary = draftSummary(draft);
  const matchingApproval =
    approval?.routeKey === preview.routeKey &&
    approval.draftRevision === draft.revision &&
    approval.definitionSha256 === draft.definitionSha256
      ? {
          state:
            inspected.catalogBlock ??
            (approval.authority.kind === 'policy' && approval.authority.expiresAt <= Date.now()
              ? 'expired'
              : 'approved'),
          revision: approval.revision,
          credentialSource: approval.authority.credentialSource,
          approvedAt: approval.approvedAt,
        }
      : undefined;
  const keyCustody =
    matchingApproval !== undefined && inspected.keyBindingRevision !== undefined
      ? { state: 'recorded', revision: inspected.keyBindingRevision }
      : undefined;
  if (ctx.global.json)
    writeRecordLines(ctx.io, [
      {
        schemaVersion: 1,
        action,
        status: 'ok',
        ...summary,
        ...preview,
        lifecycle: inspected.lifecycle,
        ...(inspected.catalogBlock === undefined ? {} : { catalogBlock: inspected.catalogBlock }),
        ...(inspected.providerUuid === undefined ? {} : { providerUuid: inspected.providerUuid }),
        ...(matchingApproval === undefined ? {} : { routeApproval: matchingApproval }),
        ...(keyCustody === undefined ? {} : { keyCustody }),
      },
    ]);
  else {
    const state = inspected.lifecycle.state === 'enabled' ? 'Draft' : inspected.lifecycle.state;
    ctx.io.writeOut(`${summary.provider} · ${state} · Revision ${summary.revision}\n`);
    ctx.io.writeOut(
      `Route ${preview.route} · ${preview.protocol} · ${summary.routeCount} routes · ${summary.modelCount} model entries\n`,
    );
    const count = deploymentIndex(draft.definition).byRoute.get(preview.route)?.size ?? 0;
    ctx.io.writeOut(`${count} declared on this route · Account access unchecked\n`);
    ctx.io.writeOut(`Route SHA-256 ${preview.routeKey}\n`);
    ctx.io.writeOut(`Definition SHA-256 ${summary.definitionSha256}\n`);
    ctx.io.writeOut(`Replace version ${summary.replaceVersion}\n`);
    if (inspected.catalogBlock !== undefined) {
      ctx.io.writeOut(
        inspected.catalogBlock === 'withdrawn'
          ? 'The catalog withdrew this route or cannot authorize it. Choose another connection.\n'
          : 'Check the catalog and review the registration origin before use.\n',
      );
    } else if (matchingApproval?.state === 'expired') {
      ctx.io.writeOut('Route policy expired. Renew it and review the route again.\n');
    } else if (matchingApproval?.state === 'approved') {
      ctx.io.writeOut(
        keyCustody === undefined
          ? 'Route approved. Connection activation is pending.\n'
          : 'Route approved with a recorded API key. Connection activation is pending.\n',
      );
    } else ctx.io.writeOut('Route approval required.\n');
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
