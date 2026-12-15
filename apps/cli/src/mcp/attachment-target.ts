import { lstatSync } from 'node:fs';
import { join } from 'node:path';

import {
  compareCodeUnits,
  canonicalJson,
  GlobalConfigSchema,
  mcpServerNamespace,
  ProjectConfigSchema,
} from '@relavium/shared';

import {
  loadRepositoryConfig,
  parseConfigRevision,
  readConfigRevision,
  resolveHomeDir,
} from '../config/load.js';
import { projectModelKey, verifiedProjectScope } from '../config/project-model-default.js';
import { globalConfigPath } from '../config/write.js';
import { fingerprint, resolveStdioSpawn, type ResolvedStdioSpawn } from '../engine/mcp-consent.js';
import { CONSENT_PATH_UNSHOWN, exactPath } from '../engine/mcp-consent-gate.js';
import { scrubPopupText } from '../popups/popup-text.js';
import { CliError } from '../process/cli-error.js';
import { mcpDigest } from './authority-store.js';
import { assertSafeNetworkEndpoint } from './endpoint.js';
import { inspectMcpNetworkCredential, readMcpNetworkTarget } from './network-custody.js';
import { hasUnsafeMcpRegistrationFields } from './registration-field-safety.js';
import {
  readMcpRegistrations,
  type LocalMcpRegistration,
  type McpRegistrationContext,
} from './registrations.js';
import { mcpAttachmentAnchorReader } from './attachment-anchor.js';
import { operatorMcpRegistrationVersion } from './registration-version.js';
import { soleMcpSecretName } from './secret-reference.js';
import { inspectStdioSecret } from './stdio-custody.js';

export type McpAttachmentScope = 'operator' | 'project';

function fileIdentity(path: string): string {
  const stat = lstatSync(path, { bigint: true });
  return [stat.dev, stat.ino, stat.ctimeNs, stat.mode, stat.uid].join(':');
}

export function mcpAttachmentProjectIdentity(context: McpRegistrationContext): string | null {
  return context.configPath === undefined
    ? (projectModelKey(context.cwd, resolveHomeDir(context)) ?? null)
    : null;
}

export function mcpAttachmentSubject(
  context: McpRegistrationContext,
  name: string,
  scope: McpAttachmentScope,
  projectIdentity?: string | null,
): string | undefined {
  if (context.configPath !== undefined) return undefined;
  const project =
    scope === 'operator'
      ? null
      : projectIdentity === undefined
        ? mcpAttachmentProjectIdentity(context)
        : projectIdentity;
  return scope === 'project' && project === null
    ? undefined
    : mcpDigest(['mcp-attachment-v1', scope, project, name]);
}

export function registrationSnapshot(
  context: McpRegistrationContext,
  entry: LocalMcpRegistration,
): string | undefined {
  return registrationReader(context)(entry);
}

// A list has one reader per projection. Approval and dispatch construct a
// fresh reader for each observation, including the final admission check.
function registrationReader(context: McpRegistrationContext) {
  const home = resolveHomeDir(context);
  const files = new Map<
    string,
    { rows: ReadonlyMap<string, LocalMcpRegistration['registration']>; revision: string }
  >();
  let repository: ReturnType<typeof loadRepositoryConfig> | undefined;
  let readMarker: ReturnType<typeof mcpAttachmentAnchorReader> | undefined;
  return (entry: LocalMcpRegistration) => {
    const { registration, source } = entry;
    if (source === 'operator-alternate' || registration.disabled === true) return undefined;
    if (source !== 'operator') repository ??= loadRepositoryConfig(context.cwd, home);
    const projectDir = repository?.projectConfigDir;
    if (source !== 'operator' && projectDir === undefined) return undefined;
    const path =
      source === 'operator'
        ? globalConfigPath(home)
        : join(projectDir ?? home, source === 'workspace' ? 'workspace.toml' : 'project.toml');
    let file = files.get(path);
    if (!file) {
      const revision = readConfigRevision(path, false, true);
      if (!revision) return undefined;
      const config =
        source === 'operator'
          ? parseConfigRevision(path, GlobalConfigSchema, revision)
          : parseConfigRevision(path, ProjectConfigSchema, revision, { projectLayer: true, home });
      const { dev, ino, ctimeNs } = revision.stat;
      file = {
        rows: new Map((config.mcp_servers ?? []).map((row) => [row.name, row])),
        revision:
          source === 'operator'
            ? ''
            : mcpDigest([
                path,
                String(dev),
                String(ino),
                String(ctimeNs),
                revision.bytes.toString('base64'),
              ]),
      };
      files.set(path, file);
    }
    const current = file.rows.get(registration.name);
    if (!current || canonicalJson(current) !== canonicalJson(registration)) return undefined;
    if (source !== 'operator') return file.revision;
    readMarker ??= mcpAttachmentAnchorReader(home);
    return operatorMcpRegistrationVersion(home, registration, readMarker);
  };
}

function credentialRevisions(
  home: string,
  entry: LocalMcpRegistration,
): readonly unknown[] | undefined {
  const result: unknown[] = [];
  for (const authored of Object.values(entry.registration.env ?? {}).sort(compareCodeUnits)) {
    const name = soleMcpSecretName(authored);
    if (name === undefined) continue; // Validated test-only literals have no credential revision.
    const custody = inspectStdioSecret(home, name);
    if (!custody.current || custody.state === 'pending' || custody.state === 'withdrawn')
      return undefined;
    result.push([name, custody.token]);
  }
  return result;
}

export interface McpAttachmentTarget {
  readonly context: McpRegistrationContext;
  readonly name: string;
  readonly id: string;
  readonly scope: McpAttachmentScope;
  readonly subject: string;
  readonly entry: LocalMcpRegistration;
  readonly spawn: ResolvedStdioSpawn;
  readonly registrationRevision: string;
  readonly proof: string;
  readonly testOnly?: true;
}

export async function prepareMcpAttachmentTarget(
  context: McpRegistrationContext,
  entry: LocalMcpRegistration,
  scope: McpAttachmentScope,
): Promise<McpAttachmentTarget | undefined> {
  return prepareStdioTarget(context, entry, scope, false);
}

/** Explicit connection tests verify the program without adding attachment authority. */
export function prepareMcpStdioTestTarget(
  context: McpRegistrationContext,
  entry: LocalMcpRegistration,
) {
  return prepareStdioTarget(
    context,
    entry,
    entry.source === 'operator' ? 'operator' : 'project',
    true,
  );
}

async function prepareStdioTarget(
  context: McpRegistrationContext,
  entry: LocalMcpRegistration,
  scope: McpAttachmentScope,
  testOnly: boolean,
): Promise<McpAttachmentTarget | undefined> {
  const { registration, source } = entry;
  if (
    registration.transport !== 'stdio' ||
    registration.command === undefined ||
    registration.disabled === true ||
    (scope === 'operator' && source !== 'operator') ||
    hasUnsafeMcpRegistrationFields(registration, { allowLiteralEnvironment: testOnly })
  )
    return undefined;
  const id = mcpServerNamespace(registration.name);
  const subject = mcpAttachmentSubject(context, registration.name, scope);
  const registrationRevision = registrationSnapshot(context, entry);
  if (subject === undefined || registrationRevision === undefined) return undefined;
  const spawn = await resolveStdioSpawn(
    {
      serverId: id,
      provenance: { kind: 'registration', name: registration.name },
      command: registration.command,
      args: registration.args,
      env: registration.env,
    },
    context.cwd,
  );
  for (const path of [spawn.resolvedCommand, spawn.cwd]) {
    exactPath(path);
    if (scrubPopupText(path) !== path)
      throw new CliError('invalid_invocation', CONSENT_PATH_UNSHOWN);
  }
  const proof = spawnProof(resolveHomeDir(context), entry, spawn);
  if (proof === undefined) return undefined;
  return {
    context,
    name: registration.name,
    id,
    scope,
    subject,
    entry,
    spawn,
    registrationRevision,
    proof,
    ...(testOnly ? { testOnly: true } : {}),
  };
}

function spawnProof(
  home: string,
  entry: LocalMcpRegistration,
  spawn: ResolvedStdioSpawn,
): string | undefined {
  const credentials = credentialRevisions(home, entry);
  if (credentials === undefined) return undefined;
  const cwd = lstatSync(spawn.cwd, { bigint: true });
  return mcpDigest([
    fingerprint(spawn),
    fileIdentity(spawn.resolvedCommand),
    String(cwd.dev),
    String(cwd.ino),
    credentials,
  ]);
}

export const GUIDED_SEARCH_ENDPOINT = 'https://mcp.exa.ai/mcp';
export const GUIDED_SEARCH_TOOL = 'web_search_exa';

/** Compare service identities for collisions only. A grant still requires
 * the literal reviewed URL and an unauthenticated HTTP registration. */
export function sameGuidedService(entry: LocalMcpRegistration): boolean {
  const { registration } = entry;
  if (!registration.url || registration.transport === 'stdio') return false;
  try {
    const url = new URL(registration.url);
    if (url.hostname.endsWith('.')) url.hostname = url.hostname.slice(0, -1);
    // Match the validated transport's actual request target. URL.href can
    // retain an empty query delimiter that pathname + search never sends.
    return url.origin + url.pathname + url.search === GUIDED_SEARCH_ENDPOINT;
  } catch {
    return false;
  }
}

/** Supplied by the host only for independently qualified profiles.
 * No config, environment or registration value can supply this port. */
export interface NetworkMcpProfiles {
  readonly tty?: { readonly isTTY?: boolean };
  readonly publicWeb?: true;
  readonly authoredHttp?: import('@relavium/db').EgressDeps;
  readonly current: () => boolean;
  readonly enabled: (
    transport: 'http' | 'sse' | 'websocket',
    local: boolean,
    bearer: boolean,
  ) => boolean;
  readonly guidedSchema?: string;
  readonly pages?: import('../web/page-transport.js').PageProfile;
  readonly keyed?: import('../web/keyed-account.js').KeyedProfile;
}

export type NetworkMcpPurpose = 'tools' | 'guided-search';

export interface NetworkAttachmentTarget extends Omit<McpAttachmentTarget, 'spawn' | 'testOnly'> {
  readonly network: {
    readonly purpose: NetworkMcpPurpose;
    readonly projectIdentity: string;
    readonly projectRoot: string;
    readonly endpoint: string;
    readonly local: boolean;
    readonly profiles: NetworkMcpProfiles;
    readonly bindingVersion?: string;
    readonly continuationPath?: string;
    readonly guidedSchema?: string;
  };
}

export type AttachmentTarget = McpAttachmentTarget | NetworkAttachmentTarget;

/** Resolve locality from the endpoint. A local opt-in on a public URL
 * does not select a local transport profile. Used by management and admission. */
export function networkAttachmentProfile(
  entry: LocalMcpRegistration,
  profiles: NetworkMcpProfiles,
) {
  const { registration, source } = entry;
  const { name, transport, url, auth } = registration;
  if (
    !profiles.current() ||
    source === 'operator-alternate' ||
    transport === 'stdio' ||
    registration.disabled === true ||
    !url ||
    hasUnsafeMcpRegistrationFields(registration)
  )
    return undefined;
  const id = mcpServerNamespace(name);
  try {
    const local =
      assertSafeNetworkEndpoint(id, url, transport, registration.allow_local_endpoint === true) !==
      undefined;
    if (
      (local && (source !== 'operator' || auth !== undefined)) ||
      !profiles.enabled(transport, local, auth !== undefined)
    )
      return undefined;
    const endpoint = new URL(url).href;
    if (endpoint.includes('#') || scrubPopupText(endpoint) !== endpoint) return undefined;
    return { id, endpoint, local };
  } catch (error) {
    if (error instanceof CliError || error instanceof TypeError) return undefined;
    throw error;
  }
}

/** Derive the proof from the selected source, exact registration, credential
 * binding and reviewed profile. This projection never connects or reads a key. */
export function prepareNetworkAttachmentTarget(
  context: McpRegistrationContext,
  entry: LocalMcpRegistration,
  scope: McpAttachmentScope,
  profiles: NetworkMcpProfiles,
  purpose: NetworkMcpPurpose,
): NetworkAttachmentTarget | undefined {
  return networkTarget(context, entry, scope, profiles, purpose);
}

/** A local panel can compare ordinary tool proofs from its own load.
 * Keep the target private to this function. Guided selection still checks
 * the live project binding independently. */
export function networkProofReader(context: McpRegistrationContext, profiles: NetworkMcpProfiles) {
  const project = verifiedProjectScope(context.cwd, resolveHomeDir(context));
  const read = registrationReader(context);
  return (entry: LocalMcpRegistration, scope: McpAttachmentScope, credential?: PanelCredential) => {
    if (!project) return undefined;
    const target = networkTarget(context, entry, scope, profiles, 'tools', {
      project,
      read,
      credential,
    });
    return target && { proof: target.proof, registrationRevision: target.registrationRevision };
  };
}

type PanelCredential = {
  readonly ready: boolean;
  readonly bindingVersion: string;
  readonly continuationPath?: string;
};

function networkTarget(
  context: McpRegistrationContext,
  entry: LocalMcpRegistration,
  scope: McpAttachmentScope,
  profiles: NetworkMcpProfiles,
  purpose: NetworkMcpPurpose,
  panel?: {
    project: NonNullable<ReturnType<typeof verifiedProjectScope>>;
    read: ReturnType<typeof registrationReader>;
    credential: PanelCredential | undefined;
  },
): NetworkAttachmentTarget | undefined {
  const { registration, source } = entry;
  const { name, transport, url, auth } = registration;
  const profile = networkAttachmentProfile(entry, profiles);
  if (
    !profile ||
    context.configPath !== undefined ||
    (scope === 'operator' && source !== 'operator')
  )
    return undefined;
  const { id, endpoint, local } = profile;
  const project = panel?.project ?? verifiedProjectScope(context.cwd, resolveHomeDir(context));
  if (!project) return undefined;
  const subject = mcpAttachmentSubject(context, name, scope, project.key);
  const registrationRevision = panel ? panel.read(entry) : registrationSnapshot(context, entry);
  if (!subject || !registrationRevision) return undefined;
  const binding =
    panel || auth === undefined ? undefined : readMcpNetworkTarget(context, name, entry);
  const status = panel
    ? panel.credential
    : binding && inspectMcpNetworkCredential(resolveHomeDir(context), binding);
  if (auth !== undefined && !status?.ready) return undefined;
  const guidedSchema = purpose === 'guided-search' ? profiles.guidedSchema : undefined;
  if (
    purpose === 'guided-search' &&
    (scope !== 'project' ||
      source !== 'operator' ||
      transport !== 'http' ||
      url !== GUIDED_SEARCH_ENDPOINT ||
      auth !== undefined ||
      registration.allow_local_endpoint === true ||
      !guidedSchema ||
      !/^[0-9a-f]{64}$/u.test(guidedSchema))
  )
    return undefined;
  const proof = mcpDigest([
    'mcp-network-tools-v1',
    subject,
    source,
    registrationRevision,
    transport,
    endpoint,
    status?.bindingVersion ?? null,
    status?.continuationPath ?? null,
    purpose,
    guidedSchema ?? null,
  ]);
  return {
    context,
    name,
    id,
    scope,
    subject,
    entry,
    registrationRevision,
    proof,
    network: {
      purpose,
      local,
      projectRoot: project.location,
      projectIdentity: project.key,
      endpoint,
      profiles,
      ...(guidedSchema === undefined ? {} : { guidedSchema }),
      ...(status === undefined ? {} : { bindingVersion: status.bindingVersion }),
      ...(status?.continuationPath === undefined
        ? {}
        : { continuationPath: status.continuationPath }),
    },
  };
}

export function guidedServiceConflict(entries: readonly LocalMcpRegistration[], name: string) {
  return entries.some(
    (row) =>
      row.registration.name !== name &&
      !row.registration.disabled &&
      row.registration.auth === undefined &&
      sameGuidedService(row),
  );
}

/** Synchronous final check while holding the cooperating operator claim. */
export function currentMcpAttachmentTarget(target: AttachmentTarget): boolean {
  try {
    const { context, name, scope, entry } = target;
    const entries = readMcpRegistrations(context);
    if (
      'network' in target &&
      target.network.purpose === 'guided-search' &&
      guidedServiceConflict(entries, name)
    )
      return false;
    const current = entries.find(({ registration }) => registration.name === name);
    if (current === undefined || current.source !== entry.source) return false;
    if ('network' in target) {
      const next = prepareNetworkAttachmentTarget(
        context,
        current,
        scope,
        target.network.profiles,
        target.network.purpose,
      );
      return (
        next !== undefined &&
        next.proof === target.proof &&
        next.subject === target.subject &&
        next.registrationRevision === target.registrationRevision &&
        next.id === target.id &&
        next.network.endpoint === target.network.endpoint &&
        next.network.local === target.network.local &&
        next.network.projectRoot === target.network.projectRoot &&
        next.network.continuationPath === target.network.continuationPath &&
        next.network.projectIdentity === target.network.projectIdentity &&
        next.network.bindingVersion === target.network.bindingVersion &&
        next.network.guidedSchema === target.network.guidedSchema &&
        canonicalJson(current.registration) === canonicalJson(entry.registration)
      );
    }
    return (
      mcpAttachmentSubject(context, name, scope) === target.subject &&
      registrationSnapshot(context, current) === target.registrationRevision &&
      spawnProof(resolveHomeDir(context), current, target.spawn) === target.proof
    );
  } catch {
    return false;
  }
}
