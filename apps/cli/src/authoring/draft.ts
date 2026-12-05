import { WorkflowParseError } from '@relavium/core';
import { warnSnapshotLiterals } from './snapshot-notice.js';
import { scrubSecrets } from '@relavium/llm';
import { randomUUID } from 'node:crypto';
import { lstatSync, mkdirSync, realpathSync } from 'node:fs';
import { dirname, relative } from 'node:path';

import {
  AuthoringError,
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

const MAX_DRAFT_CHARS = 48_000;
const MAX_REQUEST_CHARS = 8_000;
const MAX_ATTEMPTS = 2;

export type DraftRoute = Pick<AgentDefinition, 'provider' | 'model'>;
export interface ArtifactDraft {
  readonly kind: AuthoredKind;
  readonly slug: string;
  readonly content: string;
  readonly generated: boolean;
  readonly tools: readonly string[];
  readonly routes: readonly string[];
  readonly notices: readonly string[];
}
export interface DraftDestination {
  readonly rootIdentity: string;
  readonly path: string;
  readonly display: string;
  readonly projectDirectory: string;
}
export interface SavedDraft {
  readonly generated: boolean;
  readonly slug: string;
  readonly path: string;
  readonly display: string;
  readonly digest: string;
  readonly kind: AuthoredKind;
}
export interface DraftHostOptions {
  readonly cwd: string;
  readonly home: string;
  readonly configPath?: string | undefined;
  readonly route?: (() => DraftRoute) | undefined;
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
  ].sort();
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
  return [...routes].sort();
}

export function draftFromParsed(
  parsed: ParsedAuthored,
  generated: boolean,
  options: DraftHostOptions,
): ArtifactDraft {
  if (generated)
    withAuthoringFacts(options.home, (facts) => validateGeneratedArtifact(parsed, facts));
  const target = catalogPath(
    resolveProjectConfigDir(options.cwd, options.home),
    parsed.kind,
    parsed.slug,
  );
  const prepared = prepareAuthoredDocument(parsed, target, options.home);
  const content = serializeAuthored(prepared.parsed);
  if (generated && scrubSecrets(content) !== content)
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
  warnSnapshotLiterals(prepared.parsed.definition, { writeErr: (line) => warnings.unshift(line) });
  return Object.freeze({
    kind: prepared.parsed.kind,
    slug: prepared.parsed.slug,
    content,
    generated,
    tools: Object.freeze(artifactTools(prepared.parsed)),
    routes: Object.freeze(artifactRoutes(prepared.parsed)),
    notices: Object.freeze(warnings),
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
  if (draft.generated && !sandboxed(options))
    throw new CliError('invalid_invocation', 'Generated drafts require sandboxed project scope.');
  const { cwd, home } = options;
  const projectDirectory = resolveProjectConfigDir(cwd, home);
  assertSlugAvailable({
    projectConfigDir: projectDirectory,
    cwd,
    homeDir: home,
    kind: draft.kind,
    slug: draft.slug,
    force: false,
  });
  const target = catalogPath(projectDirectory, draft.kind, draft.slug);
  assertProjectArtifactPath(target, home);
  const { writeTarget, targetDisplay } = confineCatalogTarget({
    projectConfigDir: projectDirectory,
    cwd,
    target,
  });
  if (lstatSync(writeTarget, { throwIfNoEntry: false }) !== undefined)
    throw new CliError('invalid_invocation', 'The destination exists. Choose a different name.');
  const root = realpathSync.native(dirname(projectDirectory));
  const identity = lstatSync(root, { bigint: true });
  if (!identity.isDirectory())
    throw new CliError('invalid_invocation', 'The project root is unavailable.');
  return {
    path: writeTarget,
    display: targetDisplay,
    projectDirectory,
    rootIdentity: `${root}:${identity.dev}:${identity.ino}`,
  };
}

function sameDestination(a: DraftDestination, b: DraftDestination): boolean {
  return (
    a.path === b.path &&
    a.projectDirectory === b.projectDirectory &&
    a.rootIdentity === b.rootIdentity
  );
}

/** The exact reviewed draft is published once through the native no-clobber path. */
export async function saveDraft(
  draft: ArtifactDraft,
  destination: DraftDestination,
  options: DraftHostOptions,
  signal: AbortSignal,
): Promise<SavedDraft> {
  const recheck = (): void => {
    signal.throwIfAborted();
    options.assertAdmitting?.();
    if (options.canSave?.() === false)
      throw new CliError('invalid_invocation', 'Switch out of Plan mode to save.');
    if (!sameDestination(draftDestination(draft, options), destination))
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
  mkdirSync(dirname(destination.path), { recursive: true, mode: 0o700 });
  const parentPath = dirname(destination.path);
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
    destination.path,
    stageMask,
    parent.dev.toString(),
    parent.ino.toString(),
  );
  try {
    checkParent();
    await runNativeStage({
      adapter,
      prepared,
      before: null,
      after: Buffer.from(draft.content),
      home: options.home,
      nonce: randomUUID().replaceAll('-', ''),
      stageMask,
      signal,
      creationMask: async () => {
        const mask = await captureMask();
        checkParent();
        return mask;
      },
    });
  } finally {
    await adapter.releaseNewMetadata(prepared).catch(() => {
      throw nativeWriteAttentionFailure();
    });
  }
  return {
    kind: draft.kind,
    generated: draft.generated,
    slug: draft.slug,
    path: destination.path,
    display: destination.display,
    digest: workflowSourceDigest(draft.content),
  };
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
  if (request.trim() === '' || request.length > MAX_REQUEST_CHARS)
    throw new CliError('invalid_invocation', 'Describe the workflow in 1–8,000 characters.');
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
      throw new CliError(
        'invalid_invocation',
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
      if (
        !(error instanceof AuthoringError) &&
        !(error instanceof WorkflowParseError) &&
        !(error instanceof CliError && error.code === 'invalid_invocation')
      )
        throw error;
      // Only fixed, value-free correction guidance goes back to the provider.
      correction =
        'The candidate did not meet the schema, graph, model or generated-effect policy. Return a smaller valid workflow using inline agents, ordinary data inputs, declared edges and no effectful tools.';
    }
  }
  throw new CliError(
    'invalid_invocation',
    'The model could not produce a valid workflow in two attempts. Try a simpler description.',
  );
}

export function draftNextAction(saved: SavedDraft, options: DraftHostOptions): string {
  return saved.kind === 'agent'
    ? 'Use /agents from Home to start this agent.'
    : options.launch === undefined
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
    return { ...agent, ...model };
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
