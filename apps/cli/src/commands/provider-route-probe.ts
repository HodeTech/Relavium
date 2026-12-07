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

type ProbeSelection = { readonly provider: string; readonly route: string; readonly model: string };

function report(
  ctx: DispatchContext,
  status: 'refused' | 'fail' | 'unsupported' | 'skipped_budget',
  reason: string,
  message: string,
  selected?: ProbeSelection,
): ExitCode {
  const terminal = status === 'fail' ? 'failed' : 'refused';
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
          writeRecordLines(owned.io, [
            {
              schemaVersion: 1,
              action: 'provider probe',
              status: 'ok',
              ...selected,
              evidence: { text: evidence },
            },
          ]);
        else owned.io.writeOut('The synthetic response was verified.\n');
        return EXIT_CODES.success;
      }
      const guidance: Readonly<Record<string, string>> = {
        token_bounds_unavailable:
          'Review the model context window and output limit before probing.',
        price_admission_unavailable:
          'Spending admission is unavailable for this probe. Use provider test to verify the account listing.',
        price_admission_refused: 'Review the spending policy for the approved model and route.',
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
