import { incident } from '../diagnostics/source.js';
import { join, resolve } from 'node:path';

import {
  createRoutePriceOverrideStore,
  isOwnedStorageFailure,
  openExistingRegistryWriter,
  RoutePriceOverrideError,
} from '@relavium/db';
import {
  CustomProviderIdentitySchema,
  ProviderRouteIdSchema,
  UpstreamModelIdSchema,
} from '@relavium/shared/provider-definition';
import { RoutePriceRecordSchema, type RoutePriceRecord } from '@relavium/shared/route-price';

import { readConfigRevision, resolveHomeDir } from '../config/load.js';
import { globalConfigDir } from '../config/paths.js';
import { CatalogWireError, parseWireJson } from '../engine/signed-catalog/wire-json.js';
import { preparePermissionState } from '../engine/tool-host/fs-native-metadata.js';
import { acquireCommandResource, withCommandLifetime } from '../process/command-lifetime.js';
import { EXIT_CODES, type ExitCode } from '../process/exit-codes.js';
import { admitProviderRoute, ProviderRouteAdmissionError } from '../providers/approved-route.js';
import { containsCredentialText } from '../providers/definition-text-safety.js';
import { approvedPriceScope, routeRateUnitMatches } from '../providers/route-pricing.js';
import { previewRouteRates } from '../providers/route-spending.js';
import { writeRecordLines } from '../render/records.js';
import type { CommandInput, DispatchContext } from './input.js';

const legacyFlags = ['input', 'output', 'cached', 'image', 'audio', 'video'];
const PRICE_BYTES = 65536;

function describeRates(price: RoutePriceRecord | null): string {
  if (price === null) return 'no verified schedule';
  const base = price.rates.map(
    (rate) => `${rate.meter} ${rate.amount} per ${String(rate.per)} ${rate.quantityUnit}`,
  );
  const conditions = price.contextTiers.length + (price.timeRules?.length ?? 0);
  return (
    `${price.unit} · ${base.join(', ')} · from ${price.effectiveFrom}` +
    (price.effectiveUntil === undefined ? '' : ` until ${price.effectiveUntil}`) +
    (conditions > 0 ? ` · ${String(conditions)} conditions (see --json)` : '')
  );
}

function refuse(ctx: DispatchContext, reason: string, message: string): ExitCode {
  const failed = reason === 'storage_unavailable';
  if (failed || reason === 'registry_unavailable') incident('storage_failed');
  if (reason === 'invalid_price') incident('validation_failed');
  if (reason === 'invalid_route_pricing' || reason === 'invalid_revision')
    incident('invocation_refused');
  if (ctx.global.json)
    writeRecordLines(ctx.io, [
      { schemaVersion: 1, action: 'models pricing', status: failed ? 'failed' : 'refused', reason },
    ]);
  else ctx.io.writeErr(message + '\n');
  return failed ? EXIT_CODES.workflowFailed : EXIT_CODES.invalidInvocation;
}

export function modelsRoutePricingCommand(
  input: CommandInput,
  ctx: DispatchContext,
): Promise<ExitCode> {
  const provider = CustomProviderIdentitySchema.safeParse(input.options['provider']);
  const model = UpstreamModelIdSchema.safeParse(input.positionals[0]);
  const route = ProviderRouteIdSchema.safeParse(input.options['route'] ?? 'default');
  const rateFile = input.options['rateFile'];
  const bindingPolicy = input.options['bindingPolicy'];
  const clear = input.options['clear'] === true;
  const preview = input.options['dryRun'] === true;
  const expected = input.options['ifRevision'];
  if (
    expected !== undefined &&
    (typeof expected !== 'string' ||
      !/^(?:0|[1-9][0-9]*)$/u.test(expected) ||
      !Number.isSafeInteger(Number(expected)))
  )
    return Promise.resolve(
      refuse(ctx, 'invalid_revision', 'Use the revision reported by --dry-run.'),
    );
  if (
    !provider.success ||
    !model.success ||
    !route.success ||
    containsCredentialText([provider.data, model.data, route.data]) ||
    legacyFlags.some((key) => input.options[key] !== undefined) ||
    (clear ? rateFile !== undefined : typeof rateFile !== 'string' || rateFile.trim() === '')
  )
    return Promise.resolve(
      refuse(
        ctx,
        'invalid_route_pricing',
        'Choose an imported provider, exact model and route with either --rate-file or --clear.',
      ),
    );
  return withCommandLifetime(ctx, async (owned) => {
    const signal = owned.commandLifetime?.work.signal ?? new AbortController().signal;
    let proposed: RoutePriceRecord | null = null;
    if (typeof rateFile === 'string') {
      try {
        const bytes = readConfigRevision(resolve(owned.global.cwd, rateFile), false, true)?.bytes;
        if (bytes === undefined) throw new CatalogWireError('Missing price file.');
        const parsed = RoutePriceRecordSchema.safeParse(
          parseWireJson(bytes, PRICE_BYTES, undefined, signal),
        );
        if (
          !parsed.success ||
          parsed.data.provider !== provider.data ||
          parsed.data.route !== route.data ||
          parsed.data.model !== model.data ||
          containsCredentialText(parsed.data)
        )
          throw new CatalogWireError('Invalid price file.');
        proposed = parsed.data;
      } catch {
        if (!signal.aborted) incident('validation_failed');
        return refuse(
          owned,
          'invalid_rate_file',
          'Use a bounded JSON rate file for the exact reviewed deployment.',
        );
      }
    }
    try {
      await preparePermissionState();
      const home = resolveHomeDir({});
      const directory = globalConfigDir(home);
      const connection = admitProviderRoute({
        home,
        directory,
        cwd: owned.global.cwd,
        provider: provider.data,
        route: route.data,
        operation: 'generate',
        env: owned.io.env,
        ...(typeof bindingPolicy === 'string' ? { policyFile: bindingPolicy } : {}),
      });
      if (
        !connection.definition.models?.some(
          (item) => item.id === model.data && (item.route ?? 'default') === route.data,
        )
      )
        return refuse(
          owned,
          'model_route_not_declared',
          'Declare this exact model on the selected route before adding its price.',
        );
      if (proposed !== null && !routeRateUnitMatches(connection, proposed))
        return refuse(
          owned,
          'billing_unit_not_authorized',
          'Use the reviewed billing unit and scale for this provider account.',
        );
      const resource = acquireCommandResource(owned.commandLifetime, (captureClose) => {
        const opened = openExistingRegistryWriter(join(directory, 'history.db'), captureClose);
        return { db: opened.db, close: () => opened.sqlite.close() };
      });
      try {
        const store = createRoutePriceOverrideStore(resource.db);
        const scope = approvedPriceScope(connection, model.data);
        const before = store.latest(scope);
        const revision = before?.revision ?? 0;
        if (expected !== undefined && Number(expected) !== revision)
          return refuse(
            owned,
            'override_changed',
            'The price changed. Check --dry-run before saving.',
          );
        const now = Date.now();
        const effective = previewRouteRates(
          connection,
          model.data,
          resource.db,
          directory,
          now,
          proposed,
        );
        const previous = before?.status === 'present' ? before.value : null;
        const row = preview
          ? undefined
          : store.replace(scope, proposed, before?.revision, now, (tx) =>
              connection.assertSnapshot(tx, signal),
            );
        if (owned.global.json)
          writeRecordLines(owned.io, [
            {
              schemaVersion: 1,
              action: 'models pricing',
              status: 'ok',
              preview,
              provider: provider.data,
              route: route.data,
              model: model.data,
              previousRevision: revision,
              revision: row?.revision ?? revision,
              source: proposed === null ? 'cleared' : 'operator',
              previous,
              proposed,
              effective,
              ...(proposed === null
                ? {}
                : {
                    unit: proposed.unit,
                    scale: proposed.scale,
                    evidenceRef: proposed.evidenceRef,
                  }),
            },
          ]);
        else
          owned.io.writeOut(
            [
              `${provider.data}/${model.data} · route ${route.data}`,
              'Previous override  ' + describeRates(previous),
              'Proposed override  ' + (proposed === null ? 'remove' : describeRates(proposed)),
              'Effective before  ' + describeRates(effective.before),
              'Effective after   ' + describeRates(effective.after),
              preview
                ? `Preview only. Replace --dry-run with --if-revision ${String(revision)} to apply.`
                : proposed === null
                  ? 'Cleared the override.'
                  : 'Saved the override.',
            ].join('\n') + '\n',
          );
        return EXIT_CODES.success;
      } finally {
        if (owned.commandLifetime === undefined) resource.close();
      }
    } catch (error) {
      if (error instanceof ProviderRouteAdmissionError)
        return refuse(
          owned,
          error.reason,
          'Review the current provider route approval before changing its price.',
        );
      if (error instanceof RoutePriceOverrideError)
        return refuse(owned, error.reason, 'Review the saved route price and try again.');
      if (isOwnedStorageFailure(error))
        return refuse(
          owned,
          'storage_unavailable',
          'Check the local provider registry before changing the price.',
        );
      throw error;
    }
  });
}
