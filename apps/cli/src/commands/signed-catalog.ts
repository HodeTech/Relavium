import { incident } from '../diagnostics/source.js';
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
  CatalogExportWithdrawalError,
  catalogUptimeMs,
  exportInstalledCatalog,
  installOfflineCatalog,
  pinInstalledCatalog,
  readCatalogRecovery,
  readIncompatibleCatalogReceipt,
  readInstalledCatalog,
  type CatalogInstallContext,
} from '../engine/signed-catalog/catalog-install.js';
import {
  catalogChannelProfile,
  type CatalogChannelProfile,
} from '../engine/signed-catalog/catalog-profile.js';
import { CatalogUpgradeRequiredError } from '../engine/signed-catalog/catalog-version.js';
import { CatalogWireError } from '../engine/signed-catalog/wire-json.js';
import { acquireCommandResource, withCommandLifetime } from '../process/command-lifetime.js';
import { EXIT_CODES, type ExitCode } from '../process/exit-codes.js';
import { sanitizeInline } from '../render/sanitize.js';
import { writeRecordLines } from '../render/records.js';
import { CLI_VERSION } from '../version.js';
import type { CatalogOperation } from './descriptors.js';
import type { CommandInput, DispatchContext } from './input.js';

const readers: ReadonlySet<CatalogOperation> = new Set(['status', 'verify', 'diff', 'export']);

const repair = {
  unconfigured:
    'This build has no signed catalog trust profile. The shipped model list is available offline.',
  empty: 'Using bundled models. Run catalog update or import a signed catalog. Updates are manual.',
  invalid_generation: 'Use the full manifest digest shown by catalog status.',
  invalid_file: 'Choose an existing readable input file or a new export path.',
  revoked:
    'This generation no longer permits new work. Run catalog status to check the current trust requirements and pin.',
  upgrade_required:
    'This manifest requires a newer CLI. Upgrade or use catalog import with a compatible generation and the current key chain. Check catalog status for the minimum sequence.',
  withdrawals_missing:
    'The selected manifest omits a known withdrawal. Export a current generation that includes all withdrawals.',
  verification_failed:
    'The catalog could not be verified. Run catalog status before retrying. Verified trust changes still apply.',
  storage_unavailable:
    'The catalog store is unavailable. Check the local permissions and try again.',
  concurrent_change: 'Another operation changed the catalog. Read the current status and retry.',
  stale_candidate: 'A newer catalog is already known. Check the current catalog before retrying.',
  clock_changed:
    'The catalog clock readings disagree. Check the system clock and update the catalog.',
  rate_limited:
    'The catalog service is rate limiting updates. Check catalog status for the current local view.',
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
  channel: CatalogChannelProfile['channel'],
  reason: Reason,
  statusOnly = false,
  detail?: Readonly<Record<string, unknown>>,
): CatalogOperationOutcome {
  const catalogFailure = () => {
    if (reason === 'storage_unavailable') return 'storage_failed';
    if (reason === 'invalid_file' || reason === 'invalid_generation') return 'validation_failed';
    return 'catalog_unavailable';
  };
  if (reason !== 'cancelled' && !(statusOnly && (reason === 'empty' || reason === 'unconfigured')))
    incident(catalogFailure());
  return {
    record: {
      status: statusOnly ? 'partial' : 'refused',
      reason,
      channel,
      ...(statusOnly ? { seedSha256: CATALOG_SHA256, source: 'shipped_seed' } : {}),
      ...detail,
    },
    message: repair[reason],
    exit: statusOnly
      ? EXIT_CODES.success
      : [
            'storage_unavailable',
            'verification_failed',
            'rate_limited',
            'clock_changed',
            'concurrent_change',
          ].includes(reason)
        ? EXIT_CODES.workflowFailed
        : EXIT_CODES.invalidInvocation,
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
  if (error instanceof CatalogUpgradeRequiredError) return 'upgrade_required';
  if (error instanceof CatalogExportWithdrawalError) return 'withdrawals_missing';
  if (error instanceof CatalogWireError) return 'verification_failed';
  if (isOwnedStorageFailure(error)) return 'storage_unavailable';
  if (error instanceof Error && 'code' in error && typeof error.code === 'string') {
    if (['ENOENT', 'EEXIST', 'ENOTDIR', 'EISDIR', 'EACCES', 'EPERM'].includes(error.code))
      return 'invalid_file';
  }
  return 'verification_failed';
}

function recoveryLines(
  { head, recovery, withdrawals }: NonNullable<ReturnType<typeof readCatalogRecovery>>,
  selectedEligible: boolean,
): string[] {
  const { trustEpoch, minSequence, minimumImportSequence, downloadPending } = recovery;
  const lines = [
    `Trust epoch ${trustEpoch} · minimum sequence ${minSequence} · key set ${head.keySetVersion}`,
  ];
  if (withdrawals > 0) lines.push(`Known withdrawals · ${withdrawals}`);
  if (downloadPending)
    lines.push(
      `Sequence ${minimumImportSequence} is awaiting installation. Retry catalog update or import that exact manifest or a newer correction.`,
    );
  else if (!selectedEligible)
    lines.push(
      `Run catalog update or import a compatible generation at sequence ${minimumImportSequence} or higher with the current key chain. Upgrade the CLI if none is available.`,
    );
  const active = digest(head.activeSha256);
  if (head.pinnedSha256 !== null && active !== undefined && head.pinnedSha256 !== active)
    lines.push(
      `Review the active generation with catalog diff ${active} before using catalog unpin.`,
    );
  return lines;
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
    const pinned = local.store.head(profile.channel)?.pinnedSha256;
    const differentPin = pinned != null && pinned !== updated.manifestSha256;
    return ok(
      { generation: updated, ...(differentPin ? { pinnedManifestSha256: pinned } : {}) },
      'Verified catalog generation ' +
        String(updated.sequence) +
        ' is installed.' +
        (differentPin
          ? ' A different generation remains pinned. Review catalog status before using catalog unpin.'
          : ''),
    );
  }
  if (action === 'pin') {
    if (argument === undefined) return refuse(profile.channel, 'invalid_generation');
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
  // A first interrupted installation has a manifest receipt but no selected object.
  const status =
    view === undefined && (action === 'status' || action === 'verify')
      ? readCatalogRecovery(local)
      : action === 'status' && view !== undefined
        ? { head: view.anchor, recovery: view.recovery, withdrawals: view.revocations.length }
        : undefined;
  const head = status?.head;
  const recorded =
    head === undefined
      ? {}
      : {
          latestManifestSha256: head.latestSha256,
          activeManifestSha256: head.activeSha256,
          pinnedManifestSha256: head.pinnedSha256,
          keySetVersion: head.keySetVersion,
          clockRewound: local.now() < head.observedAt,
          ...status?.recovery,
          withdrawals: status?.withdrawals,
        };
  const selected = head?.pinnedSha256 ?? head?.activeSha256;
  const recovery = status === undefined ? [] : recoveryLines(status, view?.canExecute === true);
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
          ...(selected == null ? [] : ['Selected local generation ' + selected]),
          ...recovery,
        ].join('\n'),
        exit: EXIT_CODES.success,
      };
    return refuse(profile.channel, 'empty', action === 'status');
  }
  if (action === 'verify' && view.clockRewound) return refuse(profile.channel, 'clock_changed');
  if (action === 'verify' && !view.canExecute) return refuse(profile.channel, 'revoked');
  const generation = view.manifest.identity;
  const ageDays = Math.max(0, Math.floor((local.now() - view.admittedAt) / 86_400_000));
  const onlineExpired = local.now() >= view.manifest.expiresAt;
  const installed = {
    ageDays,
    onlineExpired,
    bundledModelsSha256: CATALOG_SHA256,
    pinned: view.pinned,
    source: view.pinned ? 'pinned_generation' : 'installed_generation',
  };
  if (action === 'diff') {
    return ok(
      { generation, ...installed, changes: view.bundle.changes, revocations: view.revocations },
      [
        ...view.revocations
          .slice(0, 20)
          .map(
            ({ kind, id, reason }) =>
              'Withdrawn ' +
              sanitizeInline(kind) +
              ' ' +
              sanitizeInline(id) +
              ' · ' +
              sanitizeInline(reason),
          ),
        ...(view.revocations.length > 20
          ? [
              'Showing 20 of ' +
                String(view.revocations.length) +
                ' withdrawals. Use --json for the complete list.',
            ]
          : []),
        ...(view.bundle.changes.length === 0 && view.revocations.length === 0
          ? ['This generation lists no published changes.']
          : []),
        ...view.bundle.changes
          .slice(0, 20)
          .map(
            ({ provider, action, summary }) =>
              sanitizeInline(provider) +
              ' ' +
              sanitizeInline(action) +
              ' · ' +
              sanitizeInline(summary),
          ),
        ...(view.bundle.changes.length > 20
          ? [
              'Showing 20 of ' +
                String(view.bundle.changes.length) +
                ' changes. Use --json for the complete list.',
            ]
          : []),
      ].join('\n'),
    );
  }
  return ok(
    {
      generation,
      ...recorded,
      ...installed,
      verified: view.canExecute,
      clockRewound: view.clockRewound,
      installedAt: view.installedAt,
      admittedAt: view.admittedAt,
      ...(profile.setupOnly
        ? {
            scope: 'setup',
            refresh: 'manual',
            deployments: view.bundle.providers.reduce((sum, p) => sum + (p.models?.length ?? 0), 0),
          }
        : {}),
      providers: view.bundle.providers.length,
      prices: view.bundle.prices.length,
      withdrawals: view.revocations.length,
    },
    [
      'Generation ' + String(generation.epoch) + '/' + String(generation.sequence),
      ...(profile.setupOnly
        ? ['Signed model and connection data · manual updates · local pricing']
        : []),
      'Digest ' + generation.manifestSha256,
      'Manifest accepted ' +
        String(ageDays) +
        (ageDays === 1 ? ' day ago' : ' days ago') +
        (view.pinned ? ' · pinned' : ''),
      'Bundled model snapshot ' + CATALOG_SHA256,
      view.canExecute
        ? 'Signature and local data verified.'
        : 'This generation no longer permits new work.',
      ...recovery,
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
  if (profile === undefined) return refuse('stable', 'unconfigured', action === 'status');
  const isGeneration = action === 'pin' || action === 'diff';
  const argument = isGeneration ? digest(raw) : raw?.trim() === '' ? undefined : raw;
  if (raw !== undefined && argument === undefined)
    return refuse(profile.channel, isGeneration ? 'invalid_generation' : 'invalid_file');
  if ((action === 'import' || action === 'export') && argument === undefined)
    return refuse(profile.channel, 'invalid_file');
  const run = async (db: Db) => {
    const local = {
      directory: join(directory, 'catalog-objects'),
      policy: { ...profile, clientVersion: profile.clientVersion ?? CLI_VERSION },
      store: createSignedCatalogStore(db),
      now: Date.now,
      uptimeMs: catalogUptimeMs,
      signal,
    };
    try {
      return await useCatalog(action, local, profile, argument, access.cwd, access.work);
    } catch (error) {
      // A rejected candidate has no receipt. Only local reads can diagnose an
      // earlier acceptance by a different reader without admitting that data.
      if (
        signal.aborted ||
        !(error instanceof CatalogUpgradeRequiredError) ||
        action === 'update' ||
        action === 'import'
      )
        throw error;
      const receipt = readIncompatibleCatalogReceipt(local);
      let canRetry = false;
      if (receipt.downloadPending) {
        try {
          const latest = readCatalogRecovery(local);
          canRetry =
            latest?.head.latestSha256 === receipt.latestManifestSha256 &&
            latest.recovery.downloadPending;
        } catch (failure) {
          if (!(failure instanceof CatalogUpgradeRequiredError)) throw failure;
        }
      }
      const active = receipt.activeManifestSha256;
      const pin = receipt.pinnedManifestSha256;
      const requested = isGeneration ? argument : undefined;
      // An old pinned or explicitly requested manifest can be the only
      // incompatible one. Give a recovery path only after independently
      // reading the active object and latest withdrawals with this reader.
      const other =
        active !== null && active !== (requested ?? pin ?? active)
          ? await readInstalledCatalog(local, active).catch(() => undefined)
          : undefined;
      signal.throwIfAborted();
      const compatible =
        other?.canExecute &&
        !other.clockRewound &&
        other.anchor.activeSha256 === active &&
        other.anchor.pinnedSha256 === pin &&
        other.anchor.latestSha256 === receipt.latestManifestSha256
          ? other.manifest.identity.manifestSha256
          : undefined;
      return {
        ...refuse(profile.channel, 'upgrade_required', action === 'status', {
          ...receipt,
          verified: false,
          incompatibleLocalManifest: true,
          ...(requested === undefined ? {} : { requestedManifestSha256: requested }),
          ...(compatible === undefined ? {} : { compatibleActiveManifestSha256: compatible }),
        }),
        message: [
          `This home already accepted ${receipt.acceptedEpoch}/${receipt.acceptedSequence}. A local manifest requires a newer CLI.`,
          `Trust epoch ${receipt.trustEpoch} · minimum import sequence ${receipt.minimumImportSequence}.`,
          ...(pin === null ? [] : ['Pinned generation ' + pin]),
          ...(requested === undefined ? [] : ['Requested generation ' + requested]),
          canRetry
            ? 'Complete the compatible pending installation with catalog update or import its exact exchange. Then run catalog verify. Upgrade the CLI if verification still requires it.'
            : compatible === undefined
              ? 'Upgrade the CLI before using the signed catalog. An older generation cannot lower the accepted sequence.'
              : requested !== undefined
                ? 'Upgrade the CLI to inspect the requested generation. The active generation is compatible.'
                : `Review the compatible active generation with catalog diff ${compatible} before using catalog unpin. Then run catalog verify.`,
        ].join('\n'),
      };
    }
  };
  try {
    signal.throwIfAborted();
    if (access.db !== undefined) return await run(access.db);
    const history = join(directory, 'history.db');
    const readOnly = readers.has(action);
    if (readOnly && !existsSync(history))
      return refuse(profile.channel, 'empty', action === 'status');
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
      profile.channel,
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
