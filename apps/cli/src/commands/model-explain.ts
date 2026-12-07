import { BuiltInProviderIdSchema, CATALOG_SNAPSHOT } from '@relavium/llm';
import {
  parseQualifiedModelReference,
  ProviderRouteIdSchema,
  type QualifiedModelReference,
} from '@relavium/shared/provider-definition';

import { resolveHomeDir } from '../config/load.js';
import { globalConfigDir } from '../config/paths.js';
import { EXIT_CODES, type ExitCode } from '../process/exit-codes.js';
import { findAccountModelObservations } from '../providers/account-observation.js';
import { inspectProviderDraft } from '../providers/draft-registry.js';
import { containsProviderCredentialText } from '../providers/definition-text-safety.js';
import { writeRecordLines } from '../render/records.js';
import { sanitizeInline } from '../render/sanitize.js';
import type { CommandInput, DispatchContext } from './input.js';

const record = { schemaVersion: 1, action: 'models explain' } as const;

function refuse(
  ctx: DispatchContext,
  reason: string,
  message: string,
  detail: { readonly routes?: readonly string[] } = {},
  code: ExitCode = EXIT_CODES.invalidInvocation,
): ExitCode {
  if (ctx.global.json) {
    const status = code === EXIT_CODES.workflowFailed ? 'failed' : 'refused';
    writeRecordLines(ctx.io, [{ ...record, status, reason, message, ...detail }]);
  } else {
    ctx.io.writeErr(message + '\n');
  }
  return code;
}

interface ModelExplanation {
  readonly reference: QualifiedModelReference;
  readonly route: string;
  readonly source: 'operator-draft' | 'builtin-catalog' | 'account-observation';
  readonly observedAt?: number;
  readonly revision?: number;
  readonly contextTokens?: number;
  readonly maxOutputTokens?: number;
  readonly lifecycle?: 'active' | 'deprecated' | 'retired';
  readonly replacement?: QualifiedModelReference;
}

function displayReference({ provider, model }: QualifiedModelReference): string {
  return sanitizeInline(provider + '/' + model).replace(/[\u2028\u2029]/gu, (separator) =>
    separator === '\u2028' ? '\\u2028' : '\\u2029',
  );
}

function show(ctx: DispatchContext, explanation: ModelExplanation): ExitCode {
  if (ctx.global.json) {
    writeRecordLines(ctx.io, [{ ...record, status: 'ok', ...explanation }]);
    return EXIT_CODES.success;
  }
  const { provider } = explanation.reference;
  const { route, source, contextTokens, maxOutputTokens, lifecycle, replacement } = explanation;
  ctx.io.writeOut(displayReference(explanation.reference) + '\n');
  if (source === 'operator-draft') {
    ctx.io.writeOut('Route ' + route + ' · Local draft · Revision ' + explanation.revision + '\n');
    ctx.io.writeOut('Model limits shown here are declared by the operator.\n');
  } else if (source === 'account-observation') {
    ctx.io.writeOut('Route ' + route + ' · Last complete account listing\n');
    ctx.io.writeOut('Observed  ' + new Date(explanation.observedAt ?? 0).toISOString() + '\n');
  } else {
    ctx.io.writeOut('Route default · Shipped metadata · Account availability unchecked\n');
  }
  ctx.io.writeOut('Context window  ' + (contextTokens ?? 'Unknown') + '\n');
  ctx.io.writeOut('Maximum output  ' + (maxOutputTokens ?? 'Unknown') + '\n');
  if (lifecycle !== undefined) ctx.io.writeOut('Lifecycle  ' + lifecycle + '\n');
  if (replacement !== undefined)
    ctx.io.writeOut('Suggested replacement  ' + displayReference(replacement) + '\n');
  if (source !== 'builtin-catalog') {
    ctx.io.writeOut(
      'Inspect this connection with relavium provider explain ' +
        provider +
        ' --route ' +
        route +
        '.\n',
    );
  }
  return EXIT_CODES.success;
}

/** Local inventory only. Neither a declaration nor a shipped entry certifies execution. */
export async function modelExplainCommand(
  input: CommandInput,
  ctx: DispatchContext,
): Promise<ExitCode> {
  const suppliedProvider = input.options['provider'];
  if (suppliedProvider !== undefined && typeof suppliedProvider !== 'string')
    return refuse(ctx, 'invalid_model_reference', 'Use an exact provider ID with --provider.');
  const reference = parseQualifiedModelReference(input.positionals[0] ?? '', suppliedProvider);
  if (reference === undefined) {
    return refuse(
      ctx,
      'invalid_model_reference',
      'Use provider/model or pass the exact model ID with --provider.',
    );
  }
  const requestedRoute = input.options['route'];
  const checkedRoute =
    requestedRoute === undefined ? undefined : ProviderRouteIdSchema.safeParse(requestedRoute);
  if (checkedRoute?.success === false) {
    return refuse(ctx, 'invalid_route', 'Use a valid route ID.');
  }
  const route = checkedRoute?.data;
  if (BuiltInProviderIdSchema.safeParse(reference.provider).success) {
    if (route !== undefined && route !== 'default')
      return refuse(
        ctx,
        'route_not_found',
        'The shipped provider catalog has one route named default.',
      );
    const found = Object.hasOwn(CATALOG_SNAPSHOT, reference.model)
      ? CATALOG_SNAPSHOT[reference.model]
      : undefined;
    if (found?.provider !== reference.provider)
      return refuse(
        ctx,
        'model_not_found',
        'The shipped catalog has no model with this exact provider and ID.',
      );
    return show(ctx, {
      reference,
      route: 'default',
      source: 'builtin-catalog',
      ...(found.contextWindowTokens > 0 ? { contextTokens: found.contextWindowTokens } : {}),
      ...(found.maxOutputTokens > 0 ? { maxOutputTokens: found.maxOutputTokens } : {}),
    });
  }

  const directory = globalConfigDir(resolveHomeDir({}));
  const inspected = await inspectProviderDraft(
    directory,
    reference.provider,
    undefined,
    () => ctx.invocation?.registry.termination !== undefined,
  );
  if (inspected.kind === 'stopped' || ctx.invocation?.registry.termination !== undefined)
    return EXIT_CODES.success;
  if (inspected.kind === 'draft_not_found')
    return refuse(
      ctx,
      inspected.kind,
      'Import this provider before inspecting its declared models.',
    );
  if (inspected.kind !== 'found')
    return refuse(
      ctx,
      inspected.kind,
      'The local provider registry could not be read. Inspect its storage and retry.',
      {},
      EXIT_CODES.workflowFailed,
    );

  const { draft } = inspected;
  if (containsProviderCredentialText(draft.definition))
    return refuse(
      ctx,
      'invalid_saved_draft',
      'The local provider draft failed its integrity checks. Inspect its storage and retry.',
      {},
      EXIT_CODES.workflowFailed,
    );
  const models = (draft.definition.models ?? []).filter(({ id }) => id === reference.model);
  const routes = models.map((model) => model.route ?? 'default').sort();
  if (models.length === 0) {
    const observations = findAccountModelObservations(directory, draft, reference.model);
    if (route === undefined && observations.length > 1) {
      const eligible = observations.map((entry) => entry.route);
      return refuse(
        ctx,
        'ambiguous_route',
        'Select one model route with --route. Available routes: ' + eligible.join(', ') + '.',
        { routes: eligible },
      );
    }
    const observed =
      route === undefined ? observations[0] : observations.find((entry) => entry.route === route);
    if (observed === undefined)
      return refuse(
        ctx,
        'model_not_found',
        'No local declaration or account listing has this exact model ID.',
      );
    return show(ctx, {
      reference,
      source: 'account-observation',
      route: observed.route,
      observedAt: observed.observedAt,
      ...(observed.model.contextTokens === undefined
        ? {}
        : { contextTokens: observed.model.contextTokens }),
      ...(observed.model.maxOutputTokens === undefined
        ? {}
        : { maxOutputTokens: observed.model.maxOutputTokens }),
    });
  }
  if (route === undefined && models.length > 1)
    return refuse(
      ctx,
      'ambiguous_route',
      'Select one model route with --route. Available routes: ' + routes.join(', ') + '.',
      { routes },
    );
  const model =
    route === undefined ? models[0] : models.find((entry) => (entry.route ?? 'default') === route);
  if (model === undefined)
    return refuse(
      ctx,
      'model_route_not_found',
      'This model is declared on: ' + routes.join(', ') + '.',
      { routes },
    );
  return show(ctx, {
    reference,
    route: model.route ?? 'default',
    source: 'operator-draft',
    revision: draft.revision,
    ...(model.limits?.context_tokens === undefined
      ? {}
      : { contextTokens: model.limits.context_tokens }),
    ...(model.limits?.max_output_tokens === undefined
      ? {}
      : { maxOutputTokens: model.limits.max_output_tokens }),
    ...(model.status === undefined ? {} : { lifecycle: model.status }),
    ...(model.replacement === undefined ? {} : { replacement: model.replacement }),
  });
}
