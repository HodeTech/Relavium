import { join } from 'node:path';
import {
  createProviderObservationStore,
  isOwnedStorageFailure,
  openExistingRegistryWriter,
  openReadOnlyClient,
} from '@relavium/db';
import { ProviderDraftStorageError } from '@relavium/db/provider-drafts';
import {
  CustomProviderIdentitySchema,
  ProviderRouteIdSchema,
} from '@relavium/shared/provider-definition';

import { resolveHomeDir } from '../config/load.js';
import { globalConfigDir } from '../config/paths.js';
import { preparePermissionState } from '../engine/tool-host/fs-native-metadata.js';
import { acquireCommandResource, withCommandLifetime } from '../process/command-lifetime.js';
import { EXIT_CODES, type ExitCode } from '../process/exit-codes.js';
import { admitProviderRoute, ProviderRouteAdmissionError } from '../providers/approved-route.js';
import { containsCredentialText } from '../providers/definition-text-safety.js';
import { discoverRouteModels, type RouteDiscovery } from '../providers/route-discovery.js';
import { writeRecordLines } from '../render/records.js';
import { sanitizeUntrustedInline } from '../render/sanitize.js';
import type { CommandInput, DispatchContext } from './input.js';

const REMEDY = {
  invalid_route: 'Choose an imported provider ID and a declared route.',
  registry_unavailable: 'Check the local provider registry and its permissions.',
  route_not_approved: 'Review the route with relavium provider rebind.',
  route_changed: 'The provider approval or credential changed. Inspect the route and retry.',
  policy_required: 'Pass the approved operator policy with --binding-policy.',
  policy_changed: 'Review the current operator policy and approve the route again.',
  operation_refused: 'Approve a policy that includes the discover operation.',
  credential_missing: 'Connect the credential source selected during route review.',
  keychain_unavailable: 'Unlock the OS keychain or repair registry access and retry.',
  destination_unsupported: 'Review the intranet destination before using this network route.',
  unsupported: 'This route has no supported model listing. Enter the model ID manually.',
  credential_refused: 'Review the credential configured for this account.',
  permission_denied: 'Check whether the approved account can list models.',
  quota_exhausted: 'Check the quota for the approved account.',
  rate_limited: 'Wait for the provider rate limit to reset.',
  route_busy: 'Wait for an active request on this route to finish, then retry.',
  unsafe_native_diagnostics:
    'Disable HTTP and stream diagnostics in NODE_DEBUG and retry the account check.',
  unavailable: 'Check that the approved endpoint is reachable and retry.',
  invalid_response:
    'Review the discovery profile and try again. The response could not be verified.',
  cache_unavailable:
    'The model listing could not be saved. Check the local registry or re-import the definition to upgrade it.',
  limit_reached: 'The listing exceeded the refresh bounds. Narrow the discovery profile.',
  deadline: 'The provider did not finish listing models in time. Try again.',
  cancelled: 'Model discovery cancelled.',
} as const;

type Reason = keyof typeof REMEDY;

function refused(
  ctx: DispatchContext,
  action: string,
  reason: Reason,
  exit: ExitCode,
  identity?: { readonly provider: string; readonly route: string },
): ExitCode {
  if (ctx.global.json) {
    writeRecordLines(ctx.io, [
      { schemaVersion: 1, action, ...identity, status: 'refused', reason },
    ]);
  } else {
    ctx.io.writeErr(REMEDY[reason] + '\n');
  }
  return exit;
}

function displayDiscovery(
  ctx: DispatchContext,
  action: string,
  identity: { readonly provider: string; readonly route: string },
  result: Exclude<RouteDiscovery, { readonly kind: 'unsupported' }>,
  saved: boolean,
): ExitCode {
  const complete = result.kind === 'complete';
  if (ctx.global.json) {
    writeRecordLines(ctx.io, [
      {
        schemaVersion: 1,
        action,
        ...identity,
        status: result.kind === 'complete' ? 'ok' : result.kind,
        evidence: { discovery: { status: result.kind } },
        modelCount: result.models.length,
        ...(action === 'provider refresh' ? { saved } : {}),
        ...(result.kind === 'complete' ? {} : { reason: result.reason }),
        models: result.models,
      },
    ]);
  } else if (complete) {
    const name = `${identity.provider} / ${identity.route}`;
    if (action === 'provider test') {
      ctx.io.writeOut(`Connection verified for ${name}. ${result.models.length} models listed.\n`);
    } else {
      ctx.io.writeOut(`${result.models.length} models listed for ${name}.\n`);
      const visible = (value: string) =>
        sanitizeUntrustedInline(value)
          .replaceAll('\u2028', '\\u2028')
          .replaceAll('\u2029', '\\u2029');
      const sorted = [...result.models].sort((a, b) => a.id.localeCompare(b.id, 'en'));
      for (const model of sorted.slice(0, 20)) {
        ctx.io.writeOut(
          `  ${visible(model.id)}${model.name === undefined || model.name === model.id ? '' : `  ${visible(model.name)}`}\n`,
        );
      }
      if (sorted.length > 20) ctx.io.writeOut('Use --json for the full list.\n');
      if (!saved) ctx.io.writeOut('This listing was displayed for the current invocation.\n');
    }
  } else {
    ctx.io.writeErr(REMEDY[result.reason] + '\n');
    if (result.kind === 'partial')
      ctx.io.writeErr(
        `${result.models.length} entries were observed before the listing stopped.\n`,
      );
  }
  return complete ? EXIT_CODES.success : EXIT_CODES.workflowFailed;
}

export async function providerRouteDiscoveryCommand(
  action: 'provider refresh' | 'provider test',
  input: CommandInput,
  ctx: DispatchContext,
): Promise<ExitCode> {
  const provider = CustomProviderIdentitySchema.safeParse(input.positionals[0]);
  const route = ProviderRouteIdSchema.safeParse(input.options['route'] ?? 'default');
  if (
    !provider.success ||
    !route.success ||
    containsCredentialText(provider.data) ||
    containsCredentialText(route.data)
  )
    return refused(ctx, action, 'invalid_route', EXIT_CODES.invalidInvocation);
  const identity = { provider: provider.data, route: route.data };
  const policyFile = input.options['bindingPolicy'];
  return withCommandLifetime(ctx, async (owned) => {
    const owner = owned.commandLifetime?.work;
    await preparePermissionState();
    owner?.assertAdmitting();
    const home = resolveHomeDir({});
    const directory = globalConfigDir(home);
    let connection: ReturnType<typeof admitProviderRoute>;
    try {
      connection = admitProviderRoute({
        ...identity,
        home,
        directory,
        cwd: owned.global.cwd,
        operation: 'discover',
        env: owned.io.env,
        ...(typeof policyFile !== 'string' ? {} : { policyFile }),
      });
    } catch (cause) {
      if (!(cause instanceof ProviderRouteAdmissionError)) throw cause;
      return refused(owned, action, cause.reason, EXIT_CODES.invalidInvocation, identity);
    }
    const signal = owner?.signal ?? new AbortController().signal;
    const canPersist =
      action === 'provider refresh' && connection.credentialSource !== 'environment';
    if (canPersist) {
      try {
        const opened = openReadOnlyClient(join(directory, 'history.db'));
        try {
          createProviderObservationStore(opened.db).assertAvailable();
          connection.assertCurrent(signal);
        } finally {
          opened.sqlite.close();
        }
      } catch (cause) {
        if (cause instanceof ProviderRouteAdmissionError)
          return refused(owned, action, cause.reason, EXIT_CODES.invalidInvocation, identity);
        if (cause instanceof ProviderDraftStorageError || isOwnedStorageFailure(cause))
          return refused(owned, action, 'cache_unavailable', EXIT_CODES.workflowFailed, identity);
        throw cause;
      }
    }
    const limits = connection.limits;
    const discover = () =>
      discoverRouteModels({
        ...connection,
        ...(limits === undefined
          ? { limits: {} }
          : {
              limits: {
                ...(limits.max_concurrency === undefined
                  ? {}
                  : { maxConcurrency: limits.max_concurrency }),
                ...(limits.request_timeout_ms === undefined
                  ? {}
                  : { deadlineMs: limits.request_timeout_ms }),
                ...(limits.stream_idle_ms === undefined ? {} : { idleMs: limits.stream_idle_ms }),
                ...(limits.max_response_bytes === undefined
                  ? {}
                  : { maxBytes: limits.max_response_bytes }),
              },
            }),
        ...(owner === undefined ? {} : { signal: owner.signal, work: owner.work }),
      });
    const startedAt = Date.now();
    const result = await (owner === undefined ? discover() : owner.work.retainWork(discover));
    owner?.assertAdmitting();
    if (
      result.kind === 'failed' &&
      (result.reason === 'route_changed' || result.reason === 'unsafe_native_diagnostics')
    )
      return refused(owned, action, result.reason, EXIT_CODES.invalidInvocation, identity);
    try {
      connection.assertCurrent(signal);
    } catch (cause) {
      if (!(cause instanceof ProviderRouteAdmissionError)) throw cause;
      return refused(owned, action, cause.reason, EXIT_CODES.invalidInvocation, identity);
    }
    let saved = false;
    if (canPersist) {
      try {
        const resource = acquireCommandResource(owned.commandLifetime, (captureClose) => {
          const opened = openExistingRegistryWriter(join(directory, 'history.db'), captureClose);
          return { db: opened.db, close: () => opened.sqlite.close() };
        });
        try {
          saved =
            createProviderObservationStore(resource.db).record(
              {
                providerUuid: connection.providerUuid,
                routeId: connection.route.route,
                approvalRevision: connection.approvalRevision,
                bindingRevision: connection.keyBindingRevision ?? 0,
              },
              {
                checkedAt: startedAt,
                status: result.kind,
                ...('reason' in result ? { reason: result.reason } : {}),
                models: result.kind === 'unsupported' ? [] : result.models,
              },
              (tx) => connection.assertSnapshot(tx, signal),
            ) === 'stored';
        } finally {
          if (owned.commandLifetime === undefined) resource.close();
        }
      } catch (cause) {
        if (cause instanceof ProviderRouteAdmissionError)
          return refused(owned, action, cause.reason, EXIT_CODES.invalidInvocation, identity);
        if (cause instanceof ProviderDraftStorageError || isOwnedStorageFailure(cause))
          return refused(owned, action, 'cache_unavailable', EXIT_CODES.workflowFailed, identity);
        throw cause;
      }
    }
    if (result.kind === 'unsupported')
      return refused(owned, action, 'unsupported', EXIT_CODES.invalidInvocation, identity);
    return displayDiscovery(owned, action, identity, result, saved);
  });
}
