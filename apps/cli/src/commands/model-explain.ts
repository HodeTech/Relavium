import { incident } from '../diagnostics/source.js';
import { shellTable } from '../render/shell-table.js';
import { interactiveReport } from '../process/terminal-display.js';
import {
  bundledFeatures,
  isBundledSetup,
  describeFeatures,
  describePrices,
  type CatalogFeatures,
} from '../engine/signed-catalog/setup-proposals.js';
import { compareCodeUnits } from '@relavium/shared';
import { BuiltInProviderIdSchema, CATALOG_SNAPSHOT } from '@relavium/llm';
import { deploymentIndex } from '../engine/deployment-index.js';
import { browserListings } from '../engine/signed-catalog/browser-listings.js';
import { catalogDeploymentId } from '@relavium/shared/signed-catalog';
import { nativeApiFacts, readInstalledModelRoster } from '../engine/published-model-roster.js';
import {
  parseQualifiedModelReference,
  ProviderRouteIdSchema,
  type QualifiedModelReference,
} from '@relavium/shared/provider-definition';

import { resolveHomeDir } from '../config/load.js';
import { globalConfigDir } from '../config/paths.js';
import { EXIT_CODES, type ExitCode } from '../process/exit-codes.js';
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
  if (code === EXIT_CODES.workflowFailed)
    incident(reason === 'invalid_saved_draft' ? 'validation_failed' : 'storage_failed');
  if (reason === 'invalid_model_reference' || reason === 'invalid_route')
    incident('invocation_refused');
  if (ctx.global.json) {
    const status = code === EXIT_CODES.workflowFailed ? 'failed' : 'refused';
    writeRecordLines(ctx.io, [{ ...record, status, reason, message, ...detail }]);
  } else {
    ctx.io.writeErr(message + '\n');
  }
  return code;
}

function wrongRoute(ctx: DispatchContext, routes: string[]): ExitCode {
  const only = routes[0];
  const message =
    routes.length === 1 && only !== undefined
      ? 'Use --route ' + only + ' for this model.'
      : 'Select one route with --route. Available routes: ' + routes.join(', ') + '.';
  return refuse(ctx, 'model_route_not_found', message, { routes });
}

interface ModelExplanation {
  readonly reference: QualifiedModelReference;
  readonly route: string;
  readonly source:
    | 'operator-draft'
    | 'builtin-catalog'
    | 'builtin-snapshot'
    | 'published-catalog'
    | 'browser-only';
  readonly providerFeatures?: CatalogFeatures;
  readonly toolRoundTrip?: 'verified' | 'unverified';
  readonly textStreaming?: 'recorded' | 'unverified';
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

function shippedModel({ provider, model }: QualifiedModelReference) {
  const entry = Object.hasOwn(CATALOG_SNAPSHOT, model) ? CATALOG_SNAPSHOT[model] : undefined;
  return entry?.provider === provider ? entry : undefined;
}

function supplementalEntry(reference: QualifiedModelReference): ModelExplanation | undefined {
  const listing = browserListings.find(
    (item) => item.provider === reference.provider && item.model === reference.model,
  );
  if (listing !== undefined)
    return {
      reference,
      route: listing.route,
      source: 'browser-only',
      contextTokens: listing.contextTokens,
      maxOutputTokens: listing.maxOutputTokens,
      toolRoundTrip: 'unverified',
      textStreaming: 'unverified',
    };
  const shipped = shippedModel(reference);
  if (shipped === undefined) return undefined;
  return {
    reference,
    route: 'default',
    source: 'builtin-snapshot',
    contextTokens: shipped.contextWindowTokens,
    maxOutputTokens: shipped.maxOutputTokens,
  };
}

function showLimits(ctx: DispatchContext, explanation: ModelExplanation): void {
  const { source, contextTokens, maxOutputTokens } = explanation;
  const snapshot = source === 'builtin-catalog' ? shippedModel(explanation.reference) : undefined;
  const different =
    snapshot !== undefined &&
    (snapshot.contextWindowTokens !== contextTokens ||
      snapshot.maxOutputTokens !== maxOutputTokens);
  const label = different ? 'Published catalog · ' : '';
  if (interactiveReport(ctx.io)) {
    const row = shellTable(ctx.io, [
      [different ? 'Published catalog' : 'Limit', 24],
      ['Tokens', 18],
    ]);
    row(['Context window', contextTokens?.toLocaleString('en-US') ?? 'Unknown']);
    row(['Maximum output', maxOutputTokens?.toLocaleString('en-US') ?? 'Unknown']);
  } else {
    ctx.io.writeOut(label + 'Context window  ' + (contextTokens ?? 'Unknown') + '\n');
    ctx.io.writeOut(label + 'Maximum output  ' + (maxOutputTokens ?? 'Unknown') + '\n');
  }
  if (snapshot === undefined) return;
  const differences = [];
  if (snapshot.contextWindowTokens !== explanation.contextTokens)
    differences.push('Context window ' + snapshot.contextWindowTokens);
  if (snapshot.maxOutputTokens !== explanation.maxOutputTokens)
    differences.push('Maximum output ' + snapshot.maxOutputTokens);
  if (differences.length > 0)
    ctx.io.writeOut('Built-in snapshot · ' + differences.join(' · ') + '\n');
  if (snapshot.maxOutputTokens !== maxOutputTokens)
    ctx.io.writeOut(
      'On the official built-in connection, an explicit output cap is limited to the snapshot maximum.\n',
    );
}

function show(ctx: DispatchContext, explanation: ModelExplanation): ExitCode {
  if (ctx.global.json) {
    writeRecordLines(ctx.io, [
      { ...record, status: 'ok', ...explanation.reference, ...explanation },
    ]);
    return EXIT_CODES.success;
  }
  const { provider } = explanation.reference;
  const { route, source, lifecycle, replacement } = explanation;
  ctx.io.writeOut(displayReference(explanation.reference) + '\n');
  if (source === 'operator-draft') {
    ctx.io.writeOut('Route ' + route + ' · Local draft · Revision ' + explanation.revision + '\n');
    ctx.io.writeOut('Model limits shown here are declared by the operator.\n');
  } else if (source === 'browser-only') {
    ctx.io.writeOut('Route ' + route + ' · Public listing only\n');
    ctx.io.writeOut(
      'No setup or verified rate is bundled for this model.\nRun relavium models to inspect installed choices.\n',
    );
  } else {
    if (source === 'builtin-snapshot') {
      ctx.io.writeOut('Route default · Built-in snapshot · Account availability unchecked\n');
      ctx.io.writeOut(
        'Compatibility record only. Check current availability with your provider.\n',
      );
    } else {
      ctx.io.writeOut('Route ' + route + ' · Published catalog · Account availability unchecked\n');
    }
    const builtin = BuiltInProviderIdSchema.safeParse(provider);
    if (builtin.success) {
      const facts = nativeApiFacts(builtin.data, explanation.reference.model, 'unchecked');
      ctx.io.writeOut('Native API ' + facts.nativeApi + ' · Destination unchecked\n');
      if (provider === 'openai' && route === 'responses')
        ctx.io.writeOut('Selecting this model does not switch APIs.\n');
      if (facts.toolRestriction !== undefined) ctx.io.writeOut(facts.toolRestriction + '\n');
    }
  }
  if (explanation.toolRoundTrip !== undefined && explanation.textStreaming !== undefined)
    ctx.io.writeOut(
      'Catalog route evidence · Text streaming ' +
        explanation.textStreaming +
        ' · Tool round trip ' +
        explanation.toolRoundTrip +
        '\n',
    );
  if (explanation.providerFeatures)
    for (const line of [
      ...describeFeatures(explanation.providerFeatures),
      ...describePrices(explanation.providerFeatures),
    ])
      ctx.io.writeOut(line + '\n');
  showLimits(ctx, explanation);
  if (lifecycle !== undefined) ctx.io.writeOut('Lifecycle  ' + lifecycle + '\n');
  if (replacement !== undefined)
    ctx.io.writeOut('Suggested replacement  ' + displayReference(replacement) + '\n');
  if (source === 'operator-draft') {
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
  const directory = globalConfigDir(resolveHomeDir({}));
  const builtin = BuiltInProviderIdSchema.safeParse(reference.provider).success;
  const inspected = builtin
    ? { kind: 'draft_not_found' as const }
    : await inspectProviderDraft(
        directory,
        reference.provider,
        undefined,
        () => ctx.invocation?.registry.termination !== undefined,
      );
  if (inspected.kind === 'stopped' || ctx.invocation?.registry.termination !== undefined)
    return EXIT_CODES.success;
  if (inspected.kind !== 'found' && inspected.kind !== 'draft_not_found')
    return refuse(
      ctx,
      inspected.kind,
      'The local provider registry could not be read. Inspect its storage and retry.',
      {},
      EXIT_CODES.workflowFailed,
    );

  // Even built-in routes can have a signed withdrawal.
  const local =
    inspected.kind === 'found' &&
    inspected.draft.origin === 'operator' &&
    !inspected.draft.catalogManaged;
  const roster = local ? undefined : readInstalledModelRoster(directory, Date.now());
  if (roster?.unavailable)
    return refuse(
      ctx,
      'registry_unavailable',
      'The local catalog could not be verified. Check catalog status before retrying.',
      {},
      EXIT_CODES.workflowFailed,
    );
  const publication = roster?.definitions.find(({ id }) => id === reference.provider);
  const variants =
    publication === undefined
      ? undefined
      : deploymentIndex(publication).byModel.get(reference.model);
  // Only supplement an entirely absent model. A named route, private
  // declaration or a signed withdrawal still owns its namespace.
  if (
    (inspected.kind === 'draft_not_found' ||
      (inspected.kind === 'found' && inspected.draft.origin === 'catalog')) &&
    variants === undefined
  ) {
    const extra = supplementalEntry(reference);
    if (
      extra !== undefined &&
      (roster?.packaged === true ||
        roster?.permitsSupplement?.(reference.provider, extra.route, reference.model) === true)
    ) {
      if (route !== undefined && route !== extra.route) return wrongRoute(ctx, [extra.route]);
      return show(ctx, extra);
    }
  }
  if (
    roster?.catalogProviderIds.has(reference.provider) &&
    (inspected.kind === 'draft_not_found' ||
      (inspected.kind === 'found' && inspected.draft.origin !== 'operator'))
  ) {
    if (variants === undefined)
      return refuse(
        ctx,
        'model_not_found',
        'The published catalog has no model with this exact provider and ID.',
      );
    const routes = [...variants.keys()].sort(compareCodeUnits);
    if (route === undefined && routes.length > 1)
      return refuse(
        ctx,
        'ambiguous_route',
        'Select one model route with --route. Available routes: ' + routes.join(', ') + '.',
        { routes },
      );
    const found = variants.get(route ?? routes[0] ?? 'default');
    if (found === undefined) return wrongRoute(ctx, routes);
    const facts =
      publication !== undefined && isBundledSetup(publication)
        ? bundledFeatures(reference.provider, found.route ?? 'default', found.id)
        : undefined;
    return show(ctx, {
      reference,
      route: found.route ?? 'default',
      ...(facts ? { providerFeatures: facts } : {}),
      toolRoundTrip: roster.hasToolQualification?.(
        catalogDeploymentId(reference.provider, found.route ?? 'default', found.id),
      )
        ? 'verified'
        : 'unverified',
      textStreaming: found.capabilities?.streaming === true ? 'recorded' : 'unverified',
      source: builtin ? 'builtin-catalog' : 'published-catalog',
      ...(found.limits?.context_tokens === undefined
        ? {}
        : { contextTokens: found.limits.context_tokens }),
      ...(found.limits?.max_output_tokens === undefined
        ? {}
        : { maxOutputTokens: found.limits.max_output_tokens }),
      ...(found.status === undefined ? {} : { lifecycle: found.status }),
      ...(found.replacement === undefined ? {} : { replacement: found.replacement }),
    });
  }

  if (inspected.kind !== 'found')
    return refuse(
      ctx,
      inspected.kind,
      'Import this provider before inspecting its declared models.',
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
  if (draft.catalogManaged)
    return refuse(
      ctx,
      'model_not_found',
      'No current published model has this exact provider and ID.',
    );
  const declared = deploymentIndex(draft.definition).byModel.get(reference.model);
  const routes = [...(declared?.keys() ?? [])].sort(compareCodeUnits);
  if (routes.length === 0)
    return refuse(
      ctx,
      'model_not_found',
      'No published or locally declared model has this exact ID.',
    );
  if (route === undefined && routes.length > 1)
    return refuse(
      ctx,
      'ambiguous_route',
      'Select one model route with --route. Available routes: ' + routes.join(', ') + '.',
      { routes },
    );
  const model = declared?.get(route ?? routes[0] ?? 'default');
  if (model === undefined) return wrongRoute(ctx, routes);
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
