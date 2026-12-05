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
  WorkflowParseError,
  type WorkflowDefinition,
  type WorkflowIssue,
} from '@relavium/core';
import { createModelCatalogStore, llmProviders, openReadOnlyClient } from '@relavium/db';
import { catalogModel } from '@relavium/llm';
import { isNull } from 'drizzle-orm';

import { globalConfigDir } from '../config/paths.js';
import { createWorkflowModelCatalog } from '../engine/media-wiring.js';
import { KNOWN_PROVIDERS, KNOWN_PROVIDER_IDS } from '../engine/providers.js';
import { unwiredToolArms } from '../engine/tool-host/assemble.js';
import { CliError } from '../process/errors.js';
import { resolveWorkflowAgents, type ResolvedWorkflowAgents } from '../workflows/catalog.js';

/** The CLI workflow host wires neither the OS nor egress built-in arm. */
const CLI_WORKFLOW_ARMS = unwiredToolArms('workflow-read-write');

const offlineFacts: AuthoringFacts = {
  catalog: () => undefined,
  unwired: CLI_WORKFLOW_ARMS,
  maxOutputTokens: (provider, model) => {
    const entry = catalogModel(model);
    return entry?.provider === provider ? entry.maxOutputTokens : undefined;
  },
};

/** Use the same local capability rows as run preparation, with no key access or migration. */
export function withAuthoringFacts<T>(homeDir: string, action: (facts: AuthoringFacts) => T): T {
  const path = join(globalConfigDir(homeDir), 'history.db');
  if (!lstatSync(path, { throwIfNoEntry: false })?.isFile()) return action(offlineFacts);
  const client = openReadOnlyClient(path);
  try {
    const storeDeps = { uuid: randomUUID, now: Date.now };
    const routes = client.db
      .select({ name: llmProviders.name, baseUrl: llmProviders.baseUrl })
      .from(llmProviders)
      .where(isNull(llmProviders.deletedAt))
      .all();
    const custom = new Set(
      routes
        .filter((provider) =>
          KNOWN_PROVIDER_IDS.some(
            (id) => id === provider.name && provider.baseUrl !== KNOWN_PROVIDERS[id].baseUrl,
          ),
        )
        .map(({ name }) => name),
    );
    const catalog = createWorkflowModelCatalog(createModelCatalogStore(client.db, storeDeps));
    return action({
      ...offlineFacts,
      catalog,
      customEndpoint: (provider) => custom.has(provider),
    });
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
      error instanceof AgentParseError
    )
      throw new CliError('invalid_invocation', error.message, { cause: error });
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

/** Common static validation. Keep shell input admission ahead of capability refusals. */
export function checkAuthoredWorkflow(
  definition: WorkflowDefinition,
  homeDir: string,
): readonly WorkflowIssue[] {
  return preflightInvocation(() => {
    const validate = (facts: AuthoringFacts) => validateAuthoredWorkflow(definition, facts);
    return definition.workflow.nodes.some((node) => node.type === 'agent')
      ? withAuthoringFacts(homeDir, validate)
      : validate(offlineFacts);
  });
}

export function prepareAuthoredWorkflow(
  definition: WorkflowDefinition,
  source: string,
  homeDir: string,
): ResolvedWorkflowAgents & { readonly advisories: readonly WorkflowIssue[] } {
  const resolved = resolveAuthoredWorkflow(definition, source, homeDir);
  return { ...resolved, advisories: checkAuthoredWorkflow(resolved.definition, homeDir) };
}

/** The publication plan owns inlined, fully checked bytes, not later reads of dependency paths. */
export function prepareAuthoredDocument(
  parsed: ParsedAuthored,
  source: string,
  homeDir: string,
): {
  readonly parsed: ParsedAuthored;
  readonly advisories: readonly WorkflowIssue[];
  readonly embeddedReferences?: true;
} {
  if (parsed.kind === 'agent') {
    const advisories = preflightInvocation(() =>
      withAuthoringFacts(homeDir, (facts) => validateAuthoredAgent(parsed.definition, facts)),
    );
    return { parsed, advisories };
  }
  const prepared = prepareAuthoredWorkflow(parsed.definition, source, homeDir);
  return {
    parsed: { ...parsed, definition: prepared.definition },
    advisories: prepared.advisories,
    ...(prepared.referenceDigest === undefined ? {} : { embeddedReferences: true }),
  };
}

export function advisoryLines(issues: readonly WorkflowIssue[]): string[] {
  return issues.map(({ field, message }) => `warning: ${field}: ${message}\n`);
}
