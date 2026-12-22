import { classified } from '../diagnostics/source.js';
import { randomUUID } from 'node:crypto';
import { lstatSync } from 'node:fs';
import { join } from 'node:path';

import {
  AuthoringError,
  validateAuthoredAgent,
  validateAuthoredWorkflow,
  type AuthoringFacts,
  type ParsedAuthored,
} from '@relavium/authoring';
import {
  AgentParseError,
  parseWorkflow,
  serializeWorkflow,
  validateWorkflowToolArms,
  WorkflowParseError,
  WorkflowValidationError,
  type WorkflowDefinition,
  type WorkflowIssue,
} from '@relavium/core';
import {
  createModelMetadataStore,
  createModelCatalogStore,
  llmProviders,
  openReadOnlyClient,
} from '@relavium/db';
import {
  inspectProviderDraftSnapshot,
  ProviderDraftStorageError,
} from '@relavium/db/provider-drafts';
import { catalogModel, configuredEndpointKind } from '@relavium/llm';
import { isBuiltInLlmProviderId } from '@relavium/shared';
import type { ProviderDefinitionV1 } from '@relavium/shared/provider-definition';
import { isNull } from 'drizzle-orm';

import { globalConfigDir } from '../config/paths.js';
import { installCatalogFromDb } from '../engine/catalog-metadata.js';
import { createWorkflowModelCatalog } from '../engine/media-wiring.js';
import { KNOWN_PROVIDER_IDS, type ProviderResolver } from '../engine/providers.js';
import { verifiedOfficialTextRoute } from '../engine/verified-text-route.js';
import { unwiredToolArms } from '../engine/tool-host/assemble.js';
import { CliError } from '../process/errors.js';
import { resolveWorkflowAgents, type ResolvedWorkflowAgents } from '../workflows/catalog.js';

function isLegacyCatalogSchemaError(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  const cause: unknown = error.cause ?? error;
  return (
    cause instanceof Error &&
    'code' in cause &&
    cause.code === 'SQLITE_ERROR' &&
    /^(?:no such table|no such column):/u.test(cause.message)
  );
}

/** The CLI workflow host wires neither the OS nor egress built-in arm. */
const CLI_WORKFLOW_ARMS = unwiredToolArms('workflow-read-write');

const offlineFacts: AuthoringFacts = {
  catalog: () => undefined,
  unwired: CLI_WORKFLOW_ARMS,
  routeStatus: (provider) => (isBuiltInLlmProviderId(provider) ? undefined : 'unavailable'),
  maxOutputTokens: (provider, model) => catalogModel(model, provider)?.maxOutputTokens,
};

/** Use the same local capability rows as run preparation, with no key access or migration. */
export function withAuthoringFacts<T>(
  homeDir: string,
  action: (facts: AuthoringFacts) => T,
  providers?: ProviderResolver,
): T {
  const withRoute = (
    facts: AuthoringFacts,
    mediaSurface?: (
      model: string,
      provider: Parameters<NonNullable<AuthoringFacts['customEndpoint']>>[0],
    ) => string | undefined,
  ): AuthoringFacts =>
    providers === undefined
      ? facts
      : {
          ...facts,
          customEndpoint: (provider) =>
            facts.customEndpoint?.(provider) === true ||
            providers.endpointKind?.(provider) === 'custom',
          // A sparse UI/pricing row is not a capability denial. The narrow fallback
          // requires the actual official adapter and explicit shipped/current text
          // metadata; a known generative surface still vetoes it.
          verifiedTextChatRoute: (provider, model) =>
            facts.customEndpoint?.(provider) !== true &&
            mediaSurface?.(model, provider) !== 'generative' &&
            verifiedOfficialTextRoute(providers, provider, model) !== undefined,
        };
  const path = join(globalConfigDir(homeDir), 'history.db');
  if (!lstatSync(path, { throwIfNoEntry: false })?.isFile()) return action(withRoute(offlineFacts));
  const client = openReadOnlyClient(path);
  try {
    // Hold one read snapshot through schema checks, metadata and lazy draft facts.
    return client.sqlite.transaction(() => {
      // An older DB is still a valid source for subsequent normal migration, not a failed
      // authoring request. Never migrate on preflight. Only defer a missing table/column.
      const storeDeps = { uuid: randomUUID, now: Date.now };
      try {
        installCatalogFromDb(createModelMetadataStore(client.db, { now: Date.now }));
      } catch (error) {
        if (!isLegacyCatalogSchemaError(error)) throw error;
      }
      const routes = client.db
        .select({ id: llmProviders.id, name: llmProviders.name, baseUrl: llmProviders.baseUrl })
        .from(llmProviders)
        .where(isNull(llmProviders.deletedAt))
        .all();
      const custom = new Set(
        routes
          .filter((provider) =>
            KNOWN_PROVIDER_IDS.some(
              (id) =>
                id === provider.name && configuredEndpointKind(id, provider.baseUrl) === 'custom',
            ),
          )
          .map(({ name }) => name),
      );
      const providerNames = new Map(routes.map(({ id, name }) => [id, name]));
      const store = createModelCatalogStore(client.db, storeDeps);
      const catalog = createWorkflowModelCatalog(store, undefined, providerNames);
      const drafts = new Map<string, ProviderDefinitionV1 | undefined>();
      const routeStatus: NonNullable<AuthoringFacts['routeStatus']> = (provider, model) => {
        if (isBuiltInLlmProviderId(provider)) return undefined;
        if (!drafts.has(provider))
          drafts.set(provider, inspectProviderDraftSnapshot(client.db, provider)?.draft.definition);
        const models = drafts.get(provider)?.models;
        const matching = models?.filter(({ id }) => id === model).length ?? 0;
        return matching === 0 ? 'unavailable' : matching > 1 ? 'ambiguous' : 'draft';
      };

      return action(
        withRoute(
          {
            ...offlineFacts,
            catalog: (model, provider) =>
              provider !== undefined && !isBuiltInLlmProviderId(provider)
                ? undefined
                : catalog(model, provider),
            routeStatus,
            customEndpoint: (provider) => custom.has(provider),
          },
          (model, provider) => {
            const providerId = routes.find((entry) => entry.name === provider)?.id;
            return providerId === undefined
              ? undefined
              : store.resolveMediaSurface(model, providerId);
          },
        ),
      );
    })();
  } catch (error) {
    if (isLegacyCatalogSchemaError(error)) return action(withRoute(offlineFacts));
    throw error;
  } finally {
    client.sqlite.close();
  }
}

/** Common exit-code boundary for safe, typed authored failures. */
export function preflightInvocation<T>(action: () => T): T {
  try {
    return action();
  } catch (error) {
    if (
      error instanceof AuthoringError ||
      error instanceof WorkflowParseError ||
      error instanceof WorkflowValidationError ||
      error instanceof ProviderDraftStorageError ||
      error instanceof AgentParseError
    )
      throw classified(
        'validation_failed',
        new CliError('invalid_invocation', error.message, { cause: error }),
      );
    throw error;
  }
}

/** Read and freeze admitted references before any invocation inputs or services are consumed. */
export function resolveAuthoredWorkflow(
  definition: WorkflowDefinition,
  source: string,
  homeDir: string,
): ResolvedWorkflowAgents {
  return preflightInvocation(() => {
    const resolved = resolveWorkflowAgents(definition, source, homeDir);
    // Materialisation must repeat the parser's static checks on the actual inline content.
    const effective =
      resolved.referenceDigest === undefined
        ? resolved.definition
        : parseWorkflow(serializeWorkflow(resolved.definition));
    return { ...resolved, definition: effective };
  });
}

/** Provider-independent refusals must precede construction of any key service. */
export function checkAuthoredWorkflowToolArms(definition: WorkflowDefinition): void {
  preflightInvocation(() => validateWorkflowToolArms(definition, { unwired: CLI_WORKFLOW_ARMS }));
}

type CurrentAuthoredRoute = (
  ...coordinates: Parameters<NonNullable<AuthoringFacts['routeStatus']>>
) => boolean;

function withCurrentRouteAdvisories(
  facts: AuthoringFacts,
  current?: CurrentAuthoredRoute,
): AuthoringFacts {
  if (current === undefined) return facts;
  return {
    ...facts,
    routeStatus: (provider, model) =>
      current(provider, model) ? undefined : facts.routeStatus?.(provider, model),
  };
}

/** Common static validation. Keep shell input admission ahead of capability refusals. */
export function checkAuthoredWorkflow(
  definition: WorkflowDefinition,
  homeDir: string,
  customEndpoint?: AuthoringFacts['customEndpoint'],
  currentRoute?: CurrentAuthoredRoute,
): readonly WorkflowIssue[] {
  return preflightInvocation(() => {
    const validate = (facts: AuthoringFacts) =>
      validateAuthoredWorkflow(
        definition,
        withCurrentRouteAdvisories(
          customEndpoint === undefined ? facts : { ...facts, customEndpoint },
          currentRoute,
        ),
      );
    return definition.workflow.nodes.some((node) => node.type === 'agent')
      ? withAuthoringFacts(homeDir, validate)
      : validate(offlineFacts);
  });
}

export function prepareAuthoredWorkflow(
  definition: WorkflowDefinition,
  source: string,
  homeDir: string,
  currentRoute?: CurrentAuthoredRoute,
): ResolvedWorkflowAgents & { readonly advisories: readonly WorkflowIssue[] } {
  const resolved = resolveAuthoredWorkflow(definition, source, homeDir);
  return {
    ...resolved,
    advisories: checkAuthoredWorkflow(resolved.definition, homeDir, undefined, currentRoute),
  };
}

/** The publication plan owns inlined, fully checked bytes, not later reads of dependency paths. */
export function prepareAuthoredDocument(
  parsed: ParsedAuthored,
  source: string,
  homeDir: string,
  currentRoute?: CurrentAuthoredRoute,
): {
  readonly parsed: ParsedAuthored;
  readonly advisories: readonly WorkflowIssue[];
  readonly embeddedReferences?: true;
} {
  if (parsed.kind === 'agent') {
    const advisories = preflightInvocation(() =>
      withAuthoringFacts(homeDir, (facts) =>
        validateAuthoredAgent(parsed.definition, withCurrentRouteAdvisories(facts, currentRoute)),
      ),
    );
    return { parsed, advisories };
  }
  const prepared = prepareAuthoredWorkflow(parsed.definition, source, homeDir, currentRoute);
  return {
    parsed: { ...parsed, definition: prepared.definition },
    advisories: prepared.advisories,
    ...(prepared.referenceDigest === undefined ? {} : { embeddedReferences: true }),
  };
}

export function advisoryLines(issues: readonly WorkflowIssue[]): string[] {
  return issues.map(({ field, message }) => `warning: ${field}: ${message}\n`);
}

export function advisorySummary(issues: readonly WorkflowIssue[]): string | undefined {
  const first = advisoryLines(issues.slice(0, 1))[0];
  if (first === undefined) return undefined;
  return issues.length === 1 ? first : `${first.trimEnd()} (+${issues.length - 1} more)\n`;
}

/** Compact popup notices without hiding the structural disclosures that precede them. */
export function reviewWarnings(lines: readonly string[]): string[] {
  const structural = lines.filter((line) => !line.startsWith('warning: '));
  const advisory = lines.filter((line) => line.startsWith('warning: '));
  const first = advisory[0];
  return first === undefined
    ? structural
    : [
        ...structural,
        advisory.length === 1
          ? first
          : `${first.trimEnd()} (+${advisory.length - 1} more advisories)`,
      ];
}
