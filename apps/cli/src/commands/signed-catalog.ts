import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';

import {
  createClient,
  type Db,
  type EgressWorkOptions,
  createSignedCatalogStore,
  isOwnedStorageFailure,
  openReadOnlyClient,
  runMigrations,
  SignedCatalogStateError,
} from '@relavium/db';
import { CATALOG_SHA256 } from '@relavium/llm';
import { GlobalConfigSchema } from '@relavium/shared';
import { ProviderDigestSchema } from '@relavium/shared/provider-definition';

import { loadConfigFile, resolveHomeDir } from '../config/load.js';
import { globalConfigDir } from '../config/paths.js';
import {
  CatalogRateLimitError,
  updateSignedCatalog,
} from '../engine/signed-catalog/catalog-download.js';
import {
  readCatalogExchangeFile,
  writeCatalogExchangeFile,
} from '../engine/signed-catalog/catalog-files.js';
import {
  catalogUptimeMs,
  exportInstalledCatalog,
  installOfflineCatalog,
  pinInstalledCatalog,
  readInstalledCatalog,
  type CatalogInstallContext,
} from '../engine/signed-catalog/catalog-install.js';
import {
  catalogChannelProfile,
  type CatalogChannelProfile,
} from '../engine/signed-catalog/catalog-profile.js';
import { CatalogWireError } from '../engine/signed-catalog/wire-json.js';
import { acquireCommandResource, withCommandLifetime } from '../process/command-lifetime.js';
import { EXIT_CODES, type ExitCode } from '../process/exit-codes.js';
import { writeRecordLines } from '../render/records.js';
import { CLI_VERSION } from '../version.js';
import type { CatalogOperation } from './descriptors.js';
import type { CommandInput, DispatchContext } from './input.js';

const readers: ReadonlySet<CatalogOperation> = new Set(['status', 'verify', 'diff', 'export']);

const repair = {
  unconfigured:
    'This build has no signed catalog trust profile. The shipped model list is available offline.',
  empty:
    'There is no installed signed catalog. Install a verified update or import an offline package.',
  invalid_generation: 'Use the full manifest digest shown by catalog status.',
  invalid_file: 'Choose an existing readable input file or a new export path.',
  revoked:
    'This catalog generation no longer has execution authority. Install a current verified update.',
  verification_failed:
    'The catalog could not be verified. Check for a current package and try again.',
  storage_unavailable:
    'The catalog store is unavailable. Check the local permissions and try again.',
  concurrent_change: 'Another operation changed the catalog. Read the current status and retry.',
  stale_candidate: 'A newer catalog is already known. Check the current catalog before retrying.',
  clock_changed:
    'The catalog clock readings disagree. Check the system clock and update the catalog.',
  rate_limited:
    'The catalog service is rate limiting updates. The previous verified view remains available.',
  cancelled: 'Catalog operation cancelled.',
} as const;
type Reason = keyof typeof repair;

export interface CatalogOperationOutcome {
  readonly record: Readonly<Record<string, unknown>>;
  readonly message: string;
  readonly exit: ExitCode;
}

function report(
  ctx: DispatchContext,
  action: CatalogOperation,
  outcome: CatalogOperationOutcome,
): ExitCode {
  if (ctx.global.json)
    writeRecordLines(ctx.io, [
      { schemaVersion: 1, action: 'catalog ' + action, ...outcome.record },
    ]);
  else if (outcome.exit === EXIT_CODES.success) ctx.io.writeOut(outcome.message + '\n');
  else ctx.io.writeErr(outcome.message + '\n');
  return outcome.exit;
}

function refuse(
  reason: Reason,
  statusOnly = false,
  detail?: Readonly<Record<string, unknown>>,
): CatalogOperationOutcome {
  return {
    record: {
      status: statusOnly ? 'partial' : 'refused',
      reason,
      channel: 'stable',
      ...(statusOnly ? { seedSha256: CATALOG_SHA256, source: 'shipped_seed' } : {}),
      ...detail,
    },
    message: repair[reason],
    exit: statusOnly ? EXIT_CODES.success : EXIT_CODES.invalidInvocation,
  };
}

function digest(position: unknown): string | undefined {
  const value = ProviderDigestSchema.safeParse(position);
  return value.success ? value.data : undefined;
}

function diagnostics(error: unknown, signal: AbortSignal): Reason {
  if (signal.aborted) return 'cancelled';
  if (error instanceof SignedCatalogStateError)
    return error.reason === 'unavailable' ? 'storage_unavailable' : error.reason;
  if (error instanceof CatalogRateLimitError) return 'rate_limited';
  if (error instanceof CatalogWireError) return 'verification_failed';
  if (isOwnedStorageFailure(error)) return 'storage_unavailable';
  if (error instanceof Error && 'code' in error && typeof error.code === 'string') {
    if (['ENOENT', 'EEXIST', 'ENOTDIR', 'EISDIR', 'EACCES', 'EPERM'].includes(error.code))
      return 'invalid_file';
  }
  return 'verification_failed';
}

async function useCatalog(
  action: CatalogOperation,
  local: CatalogInstallContext,
  profile: CatalogChannelProfile,
  argument: string | undefined,
  cwd: string,
  work?: EgressWorkOptions,
): Promise<CatalogOperationOutcome> {
  const ok = (
    value: Readonly<Record<string, unknown>>,
    message: string,
  ): CatalogOperationOutcome => ({
    record: { status: 'ok', channel: profile.channel, ...value },
    message,
    exit: EXIT_CODES.success,
  });
  if (action === 'update' || action === 'import') {
    const updated =
      action === 'update'
        ? await updateSignedCatalog(local, {
            base: profile.base,
            ...(work === undefined ? {} : { work }),
          })
        : await installOfflineCatalog(
            local,
            await readCatalogExchangeFile(resolve(cwd, argument ?? ''), local.signal),
          );
    return ok(
      { generation: updated },
      'Verified catalog generation ' + String(updated.sequence) + ' is installed.',
    );
  }
  if (action === 'pin') {
    if (argument === undefined) return refuse('invalid_generation');
    await pinInstalledCatalog(local, argument);
    return ok({ pinned: argument }, 'The verified generation is pinned for local use.');
  }
  if (action === 'unpin') {
    const { head } = local.store.snapshot(profile.channel);
    if (head !== undefined) local.store.pin(profile.channel, null, head);
    return ok({ pinned: null }, 'The local catalog pin is cleared.');
  }
  if (action === 'export') {
    const exchange = await exportInstalledCatalog(local);
    await writeCatalogExchangeFile(resolve(cwd, argument ?? ''), exchange, local.signal);
    return ok({}, 'The portable signed catalog was exported.');
  }
  const head = action === 'status' ? local.store.head(profile.channel) : undefined;
  const recorded =
    head === undefined
      ? {}
      : {
          latestManifestSha256: head.latestSha256,
          activeManifestSha256: head.activeSha256,
          pinnedManifestSha256: head.pinnedSha256,
          keySetVersion: head.keySetVersion,
          clockRewound: local.now() < head.observedAt,
        };
  const selected = head?.pinnedSha256 ?? head?.activeSha256;
  const view = await readInstalledCatalog(local, action === 'diff' ? argument : undefined).catch(
    (error: unknown) => {
      if (
        action !== 'status' ||
        local.signal.aborted ||
        (diagnostics(error, local.signal) !== 'verification_failed' &&
          diagnostics(error, local.signal) !== 'invalid_file')
      )
        throw error;
      return undefined;
    },
  );
  if (view === undefined) {
    if (action === 'status' && head !== undefined)
      return {
        record: {
          status: 'partial',
          channel: profile.channel,
          ...recorded,
          seedSha256: CATALOG_SHA256,
          source: 'shipped_seed',
          reason: selected == null ? 'empty' : 'verification_failed',
        },
        message: [
          'The shipped model list is available offline.',
          ...(head.latestSha256 === null ? [] : ['Latest signed manifest ' + head.latestSha256]),
          ...(selected == null
            ? []
            : [
                'Selected local generation ' + selected,
                'Use catalog update or import to repair the verified local generation.',
              ]),
        ].join('\n'),
        exit: EXIT_CODES.success,
      };
    return refuse('empty', action === 'status');
  }
  if (action === 'verify' && !view.canExecute) return refuse('revoked');
  const generation = view.manifest.identity;
  const ageDays = Math.max(0, Math.floor((local.now() - view.admittedAt) / 86_400_000));
  const onlineExpired = local.now() >= view.manifest.expiresAt;
  const installed = {
    ageDays,
    onlineExpired,
    seedSha256: CATALOG_SHA256,
    pinned: view.pinned,
    source: view.pinned ? 'pinned_generation' : 'installed_generation',
  };
  if (action === 'diff') {
    return ok(
      { generation, ...installed, changes: view.bundle.changes, revocations: view.revocations },
      view.bundle.changes.length === 0
        ? 'This generation lists no published changes.'
        : view.bundle.changes
            .slice(0, 20)
            .map(({ provider, action, summary }) => provider + ' ' + action + ' · ' + summary)
            .concat(
              view.bundle.changes.length > 20
                ? [
                    `Showing 20 of ${view.bundle.changes.length} changes. Use --json for the complete list.`,
                  ]
                : [],
            )
            .join('\n'),
    );
  }
  return ok(
    {
      generation,
      ...recorded,
      ...installed,
      verified: view.canExecute,
      clockRewound: view.clockRewound,
      installedAt: view.admittedAt,
      providers: view.bundle.providers.length,
      prices: view.bundle.prices.length,
      withdrawals: view.revocations.length,
    },
    [
      'Generation ' + String(generation.epoch) + '/' + String(generation.sequence),
      'Digest ' + generation.manifestSha256,
      'Installed ' +
        String(ageDays) +
        (ageDays === 1 ? ' day ago' : ' days ago') +
        (view.pinned ? ' · pinned' : ''),
      'Model catalog seed ' + CATALOG_SHA256,
      view.canExecute ? 'Signature and local data verified.' : repair.revoked,
      ...(onlineExpired
        ? ['The publication window has ended. Use catalog update before sharing this generation.']
        : []),
      ...(head?.latestSha256 == null || head.latestSha256 === generation.manifestSha256
        ? []
        : ['Latest signed manifest ' + head.latestSha256]),
      ...(view.clockRewound ? [repair.clock_changed] : []),
    ].join('\n'),
  );
}

export interface CatalogOperationAccess {
  readonly db?: Db;
  readonly directory: string;
  readonly cwd: string;
  readonly signal: AbortSignal;
  readonly profile?: CatalogChannelProfile;
  readonly work?: EgressWorkOptions;
}

/** Shared by the catalog command and the operator Settings. A status read never connects. */
export async function runCatalogOperation(
  action: CatalogOperation,
  raw: string | undefined,
  access: CatalogOperationAccess,
  lifetime?: DispatchContext['commandLifetime'],
): Promise<CatalogOperationOutcome> {
  const { profile, signal, directory } = access;
  if (profile === undefined) return refuse('unconfigured', action === 'status');
  const isGeneration = action === 'pin' || action === 'diff';
  const argument = isGeneration ? digest(raw) : raw?.trim() === '' ? undefined : raw;
  if (raw !== undefined && argument === undefined)
    return refuse(isGeneration ? 'invalid_generation' : 'invalid_file');
  if ((action === 'import' || action === 'export') && argument === undefined)
    return refuse('invalid_file');
  const run = (db: Db) =>
    useCatalog(
      action,
      {
        directory: join(directory, 'catalog-objects'),
        policy: { ...profile, clientVersion: profile.clientVersion ?? CLI_VERSION },
        store: createSignedCatalogStore(db),
        now: Date.now,
        uptimeMs: catalogUptimeMs,
        signal,
      },
      profile,
      argument,
      access.cwd,
      access.work,
    );
  try {
    signal.throwIfAborted();
    if (access.db !== undefined) return await run(access.db);
    const history = join(directory, 'history.db');
    const readOnly = readers.has(action);
    if (readOnly && !existsSync(history)) return refuse('empty', action === 'status');
    const resource = acquireCommandResource(lifetime, (captureClose) => {
      const opened = readOnly ? openReadOnlyClient(history) : createClient(history, captureClose);
      return { db: opened.db, close: () => opened.sqlite.close() };
    });
    try {
      if (!readOnly) runMigrations(resource.db);
      return await run(resource.db);
    } finally {
      if (lifetime === undefined) resource.close();
    }
  } catch (error) {
    return refuse(
      diagnostics(error, signal),
      action === 'status',
      error instanceof CatalogRateLimitError && error.retryAt !== undefined
        ? { retryAt: new Date(error.retryAt).toISOString() }
        : undefined,
    );
  }
}

export function signedCatalogCommand(
  action: CatalogOperation,
  input: CommandInput,
  ctx: DispatchContext,
  profile?: CatalogChannelProfile,
): Promise<ExitCode> {
  return withCommandLifetime(ctx, async (owned) => {
    const work = owned.commandLifetime?.work;
    const directory = globalConfigDir(resolveHomeDir({}));
    const config =
      profile === undefined
        ? loadConfigFile(
            resolve(owned.global.configPath ?? join(directory, 'config.toml')),
            GlobalConfigSchema,
          )
        : undefined;
    const activeProfile = profile ?? catalogChannelProfile('stable', config?.catalog?.mirror_url);
    const outcome = await runCatalogOperation(
      action,
      input.positionals[0],
      {
        directory,
        cwd: owned.global.cwd,
        signal: work?.signal ?? new AbortController().signal,
        ...(work === undefined ? {} : { work: work.work }),
        ...(activeProfile === undefined ? {} : { profile: activeProfile }),
      },
      owned.commandLifetime,
    );
    return report(owned, action, outcome);
  });
}
