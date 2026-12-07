import {
  CustomProviderIdentitySchema,
  ProviderRouteIdSchema,
  UpstreamModelIdSchema,
} from '@relavium/shared/provider-definition';

import { resolveHomeDir } from '../config/load.js';
import { globalConfigDir } from '../config/paths.js';
import { preparePermissionState } from '../engine/tool-host/fs-native-metadata.js';
import { withCommandLifetime } from '../process/command-lifetime.js';
import { EXIT_CODES, type ExitCode } from '../process/exit-codes.js';
import { admitProviderRoute, ProviderRouteAdmissionError } from '../providers/approved-route.js';
import { containsCredentialText } from '../providers/definition-text-safety.js';
import { runProviderTextProbe } from '../providers/route-adapter.js';
import { writeRecordLines } from '../render/records.js';
import type { CommandInput, DispatchContext } from './input.js';

function report(ctx: DispatchContext, status: string, reason: string, message: string): ExitCode {
  if (ctx.global.json) {
    writeRecordLines(ctx.io, [{ schemaVersion: 1, action: 'provider probe', status, reason }]);
  } else {
    ctx.io.writeErr(message + '\n');
  }
  return status === 'fail' ? EXIT_CODES.workflowFailed : EXIT_CODES.invalidInvocation;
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
    try {
      const route = admitProviderRoute({
        ...selected,
        operation: 'probe',
        home,
        directory: globalConfigDir(home),
        cwd: owned.global.cwd,
        env: owned.io.env,
        ...(typeof policyFile === 'string' ? { policyFile } : {}),
      });
      const evidence = await runProviderTextProbe(
        route,
        selected.model,
        owner === undefined
          ? {}
          : {
              signal: owner.signal,
              work: owner.work,
            },
      );
      if (evidence.status === 'pass') {
        if (owned.global.json)
          writeRecordLines(owned.io, [{ schemaVersion: 1, action: 'provider probe', ...evidence }]);
        else owned.io.writeOut('The synthetic response was verified.\n');
        return EXIT_CODES.success;
      }
      const guidance =
        evidence.reason === 'token_bounds_unavailable'
          ? 'Review the model context window and output limit before probing.'
          : evidence.status === 'skipped_budget'
            ? 'The route needs spending approval for a synthetic model request. Use provider test to verify account discovery.'
            : 'Review the model declaration and protocol on the approved route.';
      return report(owned, evidence.status, evidence.reason, guidance);
    } catch (cause) {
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
      );
    }
  });
}
