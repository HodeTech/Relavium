import { classified, incident, propagateFailure } from '../diagnostics/source.js';
import type { ProviderResolver } from '../engine/providers.js';
import { isWithinFsRoot } from '../engine/tool-host/fs-policy.js';
import {
  observePathIdentity,
  samePathIdentity,
  type PathIdentity,
  type AuthoredLaunchIdentity,
} from '../run-core/artifact-identity.js';
import { prepareProjectInit, type PreparedProjectInit } from './project-init.js';
import { warnSnapshotLiterals, type SnapshotNotice } from './snapshot-notice.js';
import { scrubSecrets } from '@relavium/llm';
import { byCodeUnit } from '@relavium/shared';
import type { ReviewedModelDeployment } from '@relavium/shared/provider-definition';
import { randomUUID } from 'node:crypto';
import { lstatSync, realpathSync } from 'node:fs';
import { dirname, relative } from 'node:path';

import {
  AuthoringError,
  GeneratedPolicyError,
  toSlug,
  buildAuthored,
  detectAndParse,
  serializeAuthored,
  validateGeneratedArtifact,
  type CreateSpec,
  type ParsedAuthored,
  type AuthoredKind,
} from '@relavium/authoring';
import {
  AUTHORING_EXAMPLE,
  WorkflowValidationError,
  WorkflowParseError,
  parseWorkflow,
  type AgentSession,
  type AgentDefinition,
} from '@relavium/core';

import {
  assertSlugAvailable,
  catalogPath,
  confineCatalogTarget,
  resolveProjectConfigDir,
} from './authoring.js';
import {
  preflightInvocation,
  prepareAuthoredDocument,
  withAuthoringFacts,
  advisoryLines,
} from './preflight.js';
import { assertProjectArtifactPath } from '../config/project-directory.js';
import { loadResolvedConfig } from '../config/load.js';
import { workflowSourceDigest } from '../run-core/source-digest.js';
import { captureRequiredCreationMask } from '../engine/tool-host/fs-creation-mask.js';
import { loadNativeMetadataWriteAdapter } from '../engine/tool-host/fs-native-metadata.js';
import {
  nativeWriteAttentionFailure,
  runNativeStage,
} from '../engine/tool-host/fs-native-write.js';
import { normalizeNodeFsIdentity } from '../engine/tool-host/fs-stage-inventory.js';
import {
  createNativeProcessController,
  type NativeProcessController,
} from '../process/native-process-owner.js';
import { CliError } from '../process/errors.js';

import {
  assertGenerationRequest,
  generatePrivateDraft,
  incompleteDraft,
} from './private-drafts.js';
import { assertCatalogDraftBindings, type CatalogDraftBinding } from './catalog-draft-route.js';
import { MAX_AUTHORING_REQUEST_CHARS, MAX_DRAFT_CHARS } from './limits.js';

export { MAX_AUTHORING_REQUEST_CHARS } from './limits.js';
const MAX_ATTEMPTS = 2;

export type DraftRoute = Pick<AgentDefinition, 'provider' | 'model'> & {
  readonly deployment?: ReviewedModelDeployment;
};
export interface ArtifactDraft {
  readonly kind: AuthoredKind;
  readonly slug: string;
  readonly content: string;
  readonly generated: boolean;
  /** Private preview cannot enter publication or launch until managed provenance is implemented. */
  readonly reviewOnly?: true;
  /** Set only by the attended host. Missing legacy provenance stays review-only. */
  readonly privateOrigin?: 'generated' | 'pasted' | 'library';
  readonly tools: readonly string[];
  readonly routes: readonly string[];
  readonly notices: readonly string[];
  /** Closed classifications carried to publication, never derived from display text. */
  readonly noticeSites?: readonly (SnapshotNotice | 'authoring_advisory')[];
  /** In-memory evidence. This field is never written into the artifact. */
  readonly catalogBindings?: readonly CatalogDraftBinding[];
}
export interface DraftDestination {
  readonly rootIdentity: PathIdentity;
  readonly workspaceIdentity: PathIdentity;
  readonly parentIdentity?: PathIdentity | undefined;
  readonly path: string;
  readonly display: string;
  readonly projectDirectory: string;
}
export interface SavedDraft {
  readonly identity: AuthoredLaunchIdentity;
  readonly generated: boolean;
  readonly slug: string;
  readonly path: string;
  readonly display: string;
  readonly digest: string;
  readonly kind: AuthoredKind;
}
export interface DraftHostOptions {
  readonly repeatQuestions?: () => readonly import('./repeat-question.js').RepeatQuestion[];
  readonly readOperator?: () => import('@relavium/shared').GlobalConfig | undefined;
  /** Bind an already published draft to its chat before asking about launch. */
  /** A foreground popup can close before an admitted publication settles. */
  readonly onInterruptedSave?: (message: string) => void;
  readonly onSaved?: (draft: SavedDraft) => void;
  readonly ownerSessionId?: string;
  readonly cwd: string;
  readonly home: string;
  readonly configPath?: string | undefined;
  readonly route?: (() => DraftRoute) | undefined;
  /** Keyless facts of the actual session adapter, for strict text-route preparation. */
  readonly providers?: ProviderResolver | undefined;
  readonly generate?: (
    input: Parameters<AgentSession['runAuxiliaryRequest']>[0],
  ) => ReturnType<AgentSession['runAuxiliaryRequest']>;
  readonly canSave?: (() => boolean) | undefined;
  readonly assertAdmitting?: (() => void) | undefined;
  readonly processes?: NativeProcessController | undefined;
  readonly launch?: ((draft: SavedDraft) => Promise<string>) | undefined;
}

function artifactTools(parsed: ParsedAuthored): string[] {
  return [
    ...new Set(
      parsed.kind === 'agent'
        ? (parsed.definition.tools ?? [])
        : (parsed.definition.workflow.agents ?? []).flatMap((agent) =>
            '$ref' in agent ? [] : (agent.tools ?? []),
          ),
    ),
  ].sort(byCodeUnit);
}

function artifactRoutes(parsed: ParsedAuthored): string[] {
  const agents =
    parsed.kind === 'agent'
      ? [parsed.definition]
      : (parsed.definition.workflow.agents ?? []).filter(
          (agent): agent is AgentDefinition => !('$ref' in agent),
        );
  const routes = new Set(
    agents.flatMap((agent) => [
      `${agent.provider} / ${agent.model}`,
      ...(agent.fallback_chain ?? []).map((entry) => `${entry.provider} / ${entry.model}`),
    ]),
  );
  if (parsed.kind === 'workflow')
    for (const node of parsed.definition.workflow.nodes) {
      if (node.type !== 'agent' || node.model === undefined) continue;
      const agent = agents.find((item) => item.id === node.agent_ref);
      if (agent !== undefined) routes.add(`${agent.provider} / ${node.model}`);
    }
  return [...routes].sort(byCodeUnit);
}

export function draftFromParsed(
  parsed: ParsedAuthored,
  generated: boolean,
  options: DraftHostOptions,
  catalogBindings?: readonly CatalogDraftBinding[],
): ArtifactDraft {
  assertCatalogDraftBindings(catalogBindings, options, true);
  if (generated)
    withAuthoringFacts(options.home, (facts) => validateGeneratedArtifact(parsed, facts));
  const target = catalogPath(
    resolveProjectConfigDir(options.cwd, options.home),
    parsed.kind,
    parsed.slug,
  );
  const prepared = prepareAuthoredDocument(
    parsed,
    target,
    options.home,
    catalogBindings === undefined
      ? undefined
      : (provider, model) =>
          catalogBindings.some(
            ({ deployment }) => deployment.provider === provider && deployment.model === model,
          ),
  );
  const content = serializeAuthored(prepared.parsed);
  if (scrubSecrets(content) !== content)
    throw new CliError(
      'invalid_invocation',
      'The draft contains a recognized credential shape. Remove secret values.',
    );
  if (content.length > MAX_DRAFT_CHARS)
    throw new CliError(
      'invalid_invocation',
      'The draft is too large to review. Make a smaller workflow.',
    );
  const warnings = advisoryLines(prepared.advisories);
  const sites: (SnapshotNotice | 'authoring_advisory')[] = [];
  // Draft construction is repeatable and may never reach a review.
  warnSnapshotLiterals(
    prepared.parsed.definition,
    { writeErr: (line) => warnings.unshift(line) },
    (site) => sites.push(site),
  );
  if (prepared.advisories.length) sites.push('authoring_advisory');
  return Object.freeze({
    kind: prepared.parsed.kind,
    slug: prepared.parsed.slug,
    content,
    generated,
    ...(catalogBindings === undefined ? {} : { catalogBindings }),
    tools: Object.freeze(artifactTools(prepared.parsed)),
    routes: Object.freeze(artifactRoutes(prepared.parsed)),
    notices: Object.freeze(warnings),
    ...(sites.length ? { noticeSites: Object.freeze(sites) } : {}),
  });
}

function parsedDraft(draft: ArtifactDraft): ParsedAuthored {
  return detectAndParse(
    draft.content,
    'draft',
    draft.kind === 'workflow' ? '.relavium.yaml' : '.agent.yaml',
  );
}

function sandboxed(options: DraftHostOptions): boolean {
  return (
    (loadResolvedConfig({ cwd: options.cwd, home: options.home, configPath: options.configPath })
      .config.fsScope ?? 'sandboxed') === 'sandboxed'
  );
}

export function draftDestination(
  draft: ArtifactDraft,
  options: DraftHostOptions,
): DraftDestination {
  return locateDraft(draft, options, 'save');
}

/** Prepare the proposed file and pin its directory without looking up a
 * model-supplied name. saveDraft checks the full destination after consent. */
export function workflowReviewDestination(
  draft: ArtifactDraft,
  options: DraftHostOptions,
): DraftDestination {
  return locateDraft(draft, options, 'review');
}

function locateDraft(
  draft: ArtifactDraft,
  options: DraftHostOptions,
  phase: 'review' | 'save',
): DraftDestination {
  if (draft.reviewOnly === true)
    throw new CliError('invalid_invocation', 'This private draft is for review only.');
  if (draft.generated && !sandboxed(options))
    throw new CliError('invalid_invocation', 'Generated drafts require sandboxed project scope.');
  const { cwd, home } = options;
  const projectDirectory = resolveProjectConfigDir(cwd, home);
  if (phase === 'save')
    assertSlugAvailable({
      projectConfigDir: projectDirectory,
      cwd,
      homeDir: home,
      kind: draft.kind,
      slug: draft.slug,
      force: false,
    });
  const target = catalogPath(projectDirectory, draft.kind, draft.slug);
  assertProjectArtifactPath(phase === 'save' ? target : dirname(target), home);
  const { writeTarget, targetDisplay } = confineCatalogTarget({
    projectConfigDir: projectDirectory,
    cwd,
    target,
  });
  if (phase === 'save' && lstatSync(writeTarget, { throwIfNoEntry: false }) !== undefined)
    throw new CliError('invalid_invocation', 'The destination exists. Choose a different name.');
  const rootIdentity = observePathIdentity(dirname(projectDirectory), 'directory');
  const workspaceIdentity = observePathIdentity(cwd, 'directory');
  // The native publication must remain beneath the actual project, not an aliased configuration root.
  if (!isWithinFsRoot(rootIdentity.path, writeTarget))
    throw new CliError('invalid_invocation', 'The catalog is outside the reviewed project.');
  const parentPath = dirname(writeTarget);
  const parentIdentity =
    lstatSync(parentPath, { throwIfNoEntry: false }) === undefined
      ? undefined
      : observePathIdentity(parentPath, 'directory');
  return {
    path: writeTarget,
    display: targetDisplay,
    projectDirectory,
    rootIdentity,
    workspaceIdentity,
    parentIdentity,
  };
}

function sameDestinationParent(
  actual: PathIdentity | undefined,
  reviewed: PathIdentity | undefined,
): boolean {
  if (reviewed === undefined) return actual === undefined;
  return actual !== undefined && samePathIdentity(actual, reviewed);
}

export function sameDraftDestination(
  a: DraftDestination,
  b: DraftDestination,
  created?: PathIdentity,
): boolean {
  return (
    a.path === b.path &&
    a.projectDirectory === b.projectDirectory &&
    samePathIdentity(a.rootIdentity, b.rootIdentity) &&
    samePathIdentity(a.workspaceIdentity, b.workspaceIdentity) &&
    sameDestinationParent(a.parentIdentity, b.parentIdentity ?? created)
  );
}

/** The exact reviewed draft is published once through the native no-clobber path. */
export async function saveDraft(
  draft: ArtifactDraft,
  destination: DraftDestination,
  options: DraftHostOptions,
  signal: AbortSignal,
  reviewedInit?: PreparedProjectInit,
): Promise<SavedDraft> {
  let initialized: PathIdentity | undefined;
  const recheck = (): void => {
    signal.throwIfAborted();
    options.assertAdmitting?.();
    if (options.canSave?.() === false)
      throw new CliError('invalid_invocation', 'Switch out of Plan mode to save.');
    assertCatalogDraftBindings(draft.catalogBindings, options, true);
    if (!sameDraftDestination(draftDestination(draft, options), destination, initialized))
      throw new CliError(
        'invalid_invocation',
        'The project destination changed. Review the draft again.',
      );
  };
  recheck();
  const parsed = parsedDraft(draft);
  if (draft.generated) {
    if (!sandboxed(options))
      throw new CliError('invalid_invocation', 'Generated drafts require sandboxed project scope.');
    withAuthoringFacts(options.home, (facts) => validateGeneratedArtifact(parsed, facts));
  }
  const adapter = await loadNativeMetadataWriteAdapter();
  if (typeof adapter.preparePrivateNewMetadata !== 'function')
    throw new CliError('invalid_invocation', 'Safe publication is unavailable on this filesystem.');
  recheck();
  if (destination.parentIdentity === undefined) {
    const init =
      reviewedInit ?? prepareProjectInit(options.cwd, options.home, { repairCatalogs: true });
    if (init.projectConfigDir !== destination.projectDirectory || init.alreadyInitialized)
      throw new CliError('invalid_invocation', 'The project destination changed. Review it again.');
    recheck();
    const result = init.publish(() => {
      signal.throwIfAborted();
      options.assertAdmitting?.();
      assertCatalogDraftBindings(draft.catalogBindings, options, true);
    });
    initialized = result.provisioned?.find((entry) => entry.path === dirname(destination.path));
    if (initialized === undefined)
      throw new CliError(
        'invalid_invocation',
        'Catalog directory provisioning changed. Review the destination again.',
      );
    recheck();
  }
  const artifact = await publishDraftFile(
    adapter,
    destination.path,
    draft.content,
    options,
    signal,
    recheck,
  );
  for (const site of draft.noticeSites ?? []) incident(site);
  const identity: AuthoredLaunchIdentity = {
    artifact,
    project: destination.rootIdentity,
    workspace: destination.workspaceIdentity,
  };
  return {
    identity,
    kind: draft.kind,
    generated: draft.generated,
    slug: draft.slug,
    path: destination.path,
    display: destination.display,
    digest: workflowSourceDigest(draft.content),
  };
}

/** One reviewed, no-clobber publication inside an existing pinned
 * catalog. The caller revalidates the admitted destination and bytes. */
export async function publishDraftFile(
  adapter: Awaited<ReturnType<typeof loadNativeMetadataWriteAdapter>>,
  path: string,
  content: string,
  options: DraftHostOptions,
  signal: AbortSignal,
  recheck: () => void,
): Promise<PathIdentity> {
  if (typeof adapter.preparePrivateNewMetadata !== 'function')
    throw new CliError('invalid_invocation', 'Safe publication is unavailable on this filesystem.');
  recheck();
  const parentPath = dirname(path);
  const parent = normalizeNodeFsIdentity(lstatSync(parentPath, { bigint: true }));
  const checkParent = (): void => {
    recheck();
    const now = normalizeNodeFsIdentity(lstatSync(parentPath, { bigint: true }));
    if (
      realpathSync.native(parentPath) !== parentPath ||
      now.dev !== parent.dev ||
      now.ino !== parent.ino
    )
      throw new CliError('invalid_invocation', 'The reviewed directory changed.');
  };
  const processes = options.processes ?? createNativeProcessController();
  const captureMask = () =>
    captureRequiredCreationMask(processes, adapter.requiresCreationMaskProbe() === true, signal);
  const stageMask = await captureMask();
  checkParent();
  const prepared = await adapter.preparePrivateNewMetadata(
    path,
    stageMask,
    parent.dev.toString(),
    parent.ino.toString(),
  );
  let published: Awaited<ReturnType<typeof runNativeStage>>;
  try {
    checkParent();
    published = await runNativeStage({
      adapter,
      prepared,
      before: null,
      after: Buffer.from(content),
      home: options.home,
      nonce: randomUUID().replaceAll('-', ''),
      stageMask,
      signal,
      creationMask: captureMask,
      beforePublish: () => {
        checkParent();
        return Promise.resolve();
      },
    });
  } finally {
    await adapter.releaseNewMetadata(prepared).catch(() => {
      throw nativeWriteAttentionFailure();
    });
  }
  let artifact: PathIdentity;
  try {
    artifact = observePathIdentity(path, 'file');
  } catch (cause) {
    throw nativeWriteAttentionFailure(cause);
  }
  if (published?.dev !== artifact.dev || published?.ino !== artifact.ino)
    throw nativeWriteAttentionFailure();
  return artifact;
}

export function makeManualDraft(spec: CreateSpec, options: DraftHostOptions): ArtifactDraft {
  return preflightInvocation(() => draftFromParsed(buildAuthored(spec), false, options));
}

/** This example requires no provider or tools and validates through the same artifact path. */
export function makeStarterDraft(options: DraftHostOptions): ArtifactDraft {
  const definition = parseWorkflow(`schema_version: '1.0'
workflow:
  id: first-workflow
  name: First workflow
  inputs:
    - { name: text, type: string, required: true }
  nodes:
    - { id: input, type: input }
    - { id: format, type: transform, transform: '({ message: inputs.text })' }
    - { id: output, type: output }
  edges:
    - { from: input, to: format }
    - { from: format, to: output }
`);
  return draftFromParsed(
    { kind: 'workflow', slug: definition.workflow.id, definition },
    false,
    options,
  );
}

function correctionFor(error: unknown): string {
  if (error instanceof GeneratedPolicyError) return `${error.field}: ${error.reason}`;
  const detail = error instanceof AuthoringError ? (error.cause ?? error) : error;
  if (detail instanceof WorkflowValidationError) {
    const fields = detail.issues.slice(0, 8).map(({ field }) => {
      const known =
        /(?:^|\.)(agents|nodes|edges|inputs|model|tools|agent_ref|output_modalities|system_prompt|max_tokens|schema_version)(?:$|[.[])/u.exec(
          field,
        )?.[1];
      return known === undefined ? 'workflow' : `workflow.${known}`;
    });
    return `Correct the fields ${[...new Set(fields)].join(', ')}. Use inline agents, declared nodes and edges, and ordinary data inputs.`;
  }
  return 'Return one valid YAML document with schema_version 1.0 and workflow id, nodes and edges. Use inline agents and no effectful tools.';
}

function isCorrectableDraftError(error: unknown): boolean {
  return (
    error instanceof AuthoringError ||
    error instanceof WorkflowParseError ||
    (error instanceof CliError && error.code === 'invalid_invocation')
  );
}

export async function generateDraft(
  request: string,
  options: DraftHostOptions,
  signal: AbortSignal,
): Promise<ArtifactDraft> {
  const model = options.route?.();
  if (model === undefined || options.generate === undefined)
    throw new CliError(
      'invalid_invocation',
      'Open a chat with a configured model to describe a workflow.',
    );
  if (request.trim() === '' || request.length > MAX_AUTHORING_REQUEST_CHARS)
    throw new CliError('invalid_invocation', 'Describe the workflow in 1–4,096 characters.');
  if (model.deployment !== undefined) {
    const { draft } = await generatePrivateDraft(
      'workflow',
      request,
      {
        ...options,
        parentGrants: () => new Set<string>(),
        assertAdmitting: () => options.assertAdmitting?.(),
      },
      signal,
      true,
    );
    return draftFromParsed(parsedDraft(draft), true, options, draft.catalogBindings);
  }
  // The legacy `/create` describe path shares the private draft's admission: a recognized credential shape
  // never reaches the provider, and the selected route must have positive official-text proof.
  assertGenerationRequest(request, model, options);
  let correction = '';
  for (let round = 0; round < MAX_ATTEMPTS; round++) {
    signal.throwIfAborted();
    options.assertAdmitting?.();
    const result = await options.generate({
      prompt: 'authoring',
      model: model.model,
      maxOutputTokens: 4096,
      signal,
      user: JSON.stringify({ request, provider: model.provider, model: model.model, correction }),
    });
    if (result.kind !== 'completed')
      throw new CliError(
        'invalid_invocation',
        result.kind === 'budget'
          ? 'The authoring request exceeds your chat budget.'
          : 'The authoring request did not complete. Try again when ready.',
      );
    if (result.text.length > MAX_DRAFT_CHARS || result.stopReason !== 'stop')
      throw incompleteDraft(
        result.stopReason,
        'The draft was incomplete or too large. Ask for a smaller workflow.',
      );
    try {
      const raw = result.text
        .trim()
        .replace(/^\x60{3}(?:yaml|yml)?\s*\n/u, '')
        .replace(/\n\x60{3}$/u, '');
      const parsed = detectAndParse(raw, 'generated draft', '.relavium.yaml');
      return draftFromParsed(parsed, true, options);
    } catch (error) {
      if (!isCorrectableDraftError(error)) throw error;
      // Only fixed, value-free correction guidance goes back to the provider.
      classified('validation_failed', error, { stage: 'validation' });
      correction = correctionFor(error);
    }
  }
  throw propagateFailure(
    new CliError(
      'invalid_invocation',
      `The model could not produce a valid workflow in two attempts. ${correction}`,
    ),
  );
}

export function draftNextAction(saved: SavedDraft, options: DraftHostOptions): string {
  if (saved.kind === 'agent') return 'Use /agents from Home to start this agent.';
  return options.launch === undefined
    ? 'Open Home and use /run to launch this workflow.'
    : 'Run this workflow through the normal input and confirmation flow.';
}
export function draftRelativePath(saved: SavedDraft, options: DraftHostOptions): string {
  return relative(options.cwd, saved.path);
}

/** A provider-backed starter using the route explicitly shown in the current chat. */
export function makeModelStarterDraft(options: DraftHostOptions): ArtifactDraft {
  const model = options.route?.();
  if (model === undefined)
    throw new CliError('invalid_invocation', 'Choose a model in a chat first.');
  const definition = parseWorkflow(AUTHORING_EXAMPLE);
  const agents = (definition.workflow.agents ?? []).map((agent) => {
    if ('$ref' in agent) throw new Error('The starter must be inline.');
    return { ...agent, provider: model.provider, model: model.model };
  });
  return draftFromParsed(
    {
      kind: 'workflow',
      slug: definition.workflow.id,
      definition: { ...definition, workflow: { ...definition.workflow, agents } },
    },
    false,
    options,
  );
}

export function renameDraft(
  draft: ArtifactDraft,
  name: string,
  options: DraftHostOptions,
): ArtifactDraft {
  if (draft.reviewOnly === true)
    throw new CliError(
      'invalid_invocation',
      'Review a new definition rather than renaming a private preview.',
    );
  return preflightInvocation(() => {
    const id = toSlug(name);
    const parsed = parsedDraft(draft);
    return draftFromParsed(
      parsed.kind === 'agent'
        ? { ...parsed, slug: id, definition: { ...parsed.definition, id, name: name.trim() } }
        : {
            ...parsed,
            slug: id,
            definition: {
              ...parsed.definition,
              workflow: { ...parsed.definition.workflow, id, name: name.trim() },
            },
          },
      draft.generated,
      options,
      draft.catalogBindings,
    );
  });
}

export function makeAgentStarterDraft(options: DraftHostOptions): ArtifactDraft {
  const route = options.route?.();
  if (route === undefined)
    throw new CliError('invalid_invocation', 'Choose a model in a chat first.');
  return makeManualDraft(
    {
      kind: 'agent',
      name: 'Text reviewer',
      provider: route.provider,
      model: route.model,
      systemPrompt: 'Review the provided text for clarity and suggest concise improvements.',
      tools: [],
    },
    options,
  );
}
