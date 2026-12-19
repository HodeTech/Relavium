import { incident } from '../diagnostics/source.js';
import { join } from 'node:path';
import {
  createModelDiagnosticStore,
  isOwnedStorageFailure,
  openExistingRegistryWriter,
  RouteSpendStateError,
} from '@relavium/db';
import {
  CustomProviderIdentitySchema,
  ProviderRouteIdSchema,
  UpstreamModelIdSchema,
} from '@relavium/shared/provider-definition';

import { loadResolvedConfig, resolveHomeDir } from '../config/load.js';
import { requiresVerifiedChatPricing } from '../config/resolve.js';
import { globalConfigDir } from '../config/paths.js';
import { preparePermissionState } from '../engine/tool-host/fs-native-metadata.js';
import { acquireCommandResource, withCommandLifetime } from '../process/command-lifetime.js';
import { EXIT_CODES, type ExitCode } from '../process/exit-codes.js';
import { admitProviderRoute, ProviderRouteAdmissionError } from '../providers/approved-route.js';
import { diagnosticUsage, PRIOR_CHECK } from '../providers/model-diagnostic.js';
import { containsCredentialText } from '../providers/definition-text-safety.js';
import { runProviderTextProbe } from '../providers/route-adapter.js';
import { authorizeProviderProbeSpend } from '../providers/route-spending.js';
import { writeRecordLines } from '../render/records.js';
import type { CommandInput, DispatchContext } from './input.js';

type ProbeSelection = { readonly provider: string; readonly route: string; readonly model: string };

function report(
  ctx: DispatchContext,
  status: 'refused' | 'fail' | 'unsupported' | 'skipped_budget',
  reason: string,
  message: string,
  selected?: ProbeSelection,
): ExitCode {
  const terminal = status === 'fail' ? 'failed' : 'refused';
  if (reason === 'registry_unavailable' || reason === 'accounting_unavailable')
    incident('storage_failed');
  if (reason === 'invalid_probe_selection') incident('invocation_refused');
  if (ctx.global.json) {
    writeRecordLines(ctx.io, [
      {
        schemaVersion: 1,
        action: 'provider probe',
        status: terminal,
        reason,
        ...selected,
        evidence: { text: { status, reason } },
      },
    ]);
  } else {
    ctx.io.writeErr(message + '\n');
  }
  return terminal === 'failed' ? EXIT_CODES.workflowFailed : EXIT_CODES.invalidInvocation;
}

export async function providerRouteProbeCommand(
  input: CommandInput,
  ctx: DispatchContext,
): Promise<ExitCode> {
  const provider = CustomProviderIdentitySchema.safeParse(input.positionals[0]);
  const route = ProviderRouteIdSchema.safeParse(input.options['route'] ?? 'default');
  const model = UpstreamModelIdSchema.safeParse(input.options['model']);
  if (
    !provider.success ||
    !route.success ||
    !model.success ||
    containsCredentialText([provider.data, route.data, model.data])
  )
    return report(
      ctx,
      'refused',
      'invalid_probe_selection',
      'Choose an imported provider, its route and exact --model ID.',
    );
  const selected = { provider: provider.data, route: route.data, model: model.data };
  const policyFile = input.options['bindingPolicy'];
  return withCommandLifetime(ctx, async (owned) => {
    const owner = owned.commandLifetime?.work;
    await preparePermissionState();
    owner?.assertAdmitting();
    const home = resolveHomeDir({});
    const directory = globalConfigDir(home);
    // A route credit limit and the operator's chat cap have different owners.
    // A separately owned diagnostic cannot draw on the latter.
    const capped = () =>
      requiresVerifiedChatPricing(
        loadResolvedConfig({ home, cwd: owned.global.cwd, configPath: owned.global.configPath })
          .config.chat,
      );
    try {
      const route = admitProviderRoute({
        ...selected,
        operation: 'probe',
        home,
        directory,
        cwd: owned.global.cwd,
        env: owned.io.env,
        ...(typeof policyFile === 'string' ? { policyFile } : {}),
      });
      const evidence = await runProviderTextProbe(route, selected.model, {
        ...(owner === undefined ? {} : { signal: owner.signal, work: owner.work }),
        authorize: async (request) => {
          const target = route.route;
          owner?.assertAdmitting();
          request.signal.throwIfAborted();
          const resource = acquireCommandResource(owned.commandLifetime, (captureClose) => {
            const opened = openExistingRegistryWriter(join(directory, 'history.db'), captureClose);
            return { db: opened.db, close: () => opened.sqlite.close() };
          });
          let closeHere = owned.commandLifetime === undefined;
          try {
            const unresolved = createModelDiagnosticStore(resource.db).latestUnresolved({
              provider: target.provider,
              model: selected.model,
              routeKey: route.routeKey,
              bindingRevision: route.keyBindingRevision ?? 0,
            });
            await owned.io.writeErrAcknowledged(
              `One potentially paid text generation · ${target.scheme}://${target.host}:${target.port} · ${target.protocol} · ${selected.model} · up to ${request.maxInputTokens} input and ${request.maxOutputTokens} output tokens · 30 s.\n` +
                (unresolved === null ? '' : PRIOR_CHECK + '\n'),
            );
            request.signal.throwIfAborted();
            owner?.assertAdmitting();
            if (capped()) return { reason: 'diagnostic_cap_unavailable' };
            const grant = await authorizeProviderProbeSpend(
              route,
              request,
              resource.db,
              directory,
              Date.now,
              { unresolved },
            );
            if (typeof grant === 'boolean' || 'reason' in grant) return grant;
            const closeOnFinish = closeHere;
            closeHere = false;
            return {
              ...grant,
              assertCurrent: () => {
                grant.assertCurrent();
                owner?.assertAdmitting();
                if (capped()) throw new ProviderRouteAdmissionError('operation_refused');
              },
              finish: (outcome) => {
                try {
                  return grant.finish(outcome);
                } finally {
                  if (closeOnFinish) resource.close();
                }
              },
            };
          } finally {
            if (closeHere) resource.close();
          }
        },
      });
      if (evidence.status === 'pass') {
        if (owned.global.json)
          writeRecordLines(owned.io, [
            {
              schemaVersion: 1,
              action: 'provider probe',
              status: 'ok',
              ...selected,
              evidence: { text: evidence },
            },
          ]);
        else
          owned.io.writeOut(`Verified ${selected.model} · ${diagnosticUsage(evidence.usage)}.\n`);
        return EXIT_CODES.success;
      }
      const guidance: Readonly<Record<string, string>> = {
        invalid_key: 'Check the credential for this route before another probe.',
        quota_exhausted: 'Check the provider account balance and quota before another probe.',
        permission_denied: 'Verify the account has permission to use this model.',
        model_unavailable: 'Check the exact upstream model ID and the approved endpoint.',
        token_bounds_unavailable:
          'Review the model context window and output limit before probing.',
        price_admission_unavailable:
          'Add a reviewed price for this model and route, or use provider test to verify the account listing.',
        diagnostic_cap_unavailable:
          'This standalone test cannot enforce the chat spending cap. Use provider test to check the account listing.',
        price_admission_refused: 'Review the spending policy for the approved model and route.',
        accounting_unconfirmed:
          'The provider answered, but the charge could not be confirmed. Review Diagnostic usage in /providers before another test.',
        outcome_unknown:
          'The provider did not confirm the outcome. Check the account before repeating the probe.',
        unexpected_response:
          'The provider returned unexpected text. Verify that this endpoint serves the selected model.',
        deadline: 'The probe reached its deadline before sending the synthetic request.',
        cancelled: 'The probe was cancelled before sending the synthetic request.',
      };
      return report(
        owned,
        evidence.status,
        evidence.reason,
        guidance[evidence.reason] ??
          'Review the model declaration and protocol on the approved route.',
        selected,
      );
    } catch (cause) {
      if (cause instanceof RouteSpendStateError || isOwnedStorageFailure(cause))
        return report(
          owned,
          'fail',
          'accounting_unavailable',
          'Probe accounting could not be confirmed. Check the route and account before retrying.',
          selected,
        );
      if (!(cause instanceof ProviderRouteAdmissionError)) throw cause;
      return report(
        owned,
        'refused',
        cause.reason,
        cause.reason === 'policy_required'
          ? 'Pass the approved policy with --binding-policy.'
          : cause.reason === 'operation_refused'
            ? 'Review an operator policy that permits probe.'
            : 'Inspect the current route approval and credential before probing.',
        selected,
      );
    }
  });
}
