import { lstatSync } from 'node:fs';
import { join } from 'node:path';

import {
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
import { projectModelKey } from '../config/project-model-default.js';
import { globalConfigPath } from '../config/write.js';
import { fingerprint, resolveStdioSpawn, type ResolvedStdioSpawn } from '../engine/mcp-consent.js';
import { CONSENT_PATH_UNSHOWN, exactPath } from '../engine/mcp-consent-gate.js';
import { scrubPopupText } from '../popups/popup-text.js';
import { CliError } from '../process/cli-error.js';
import { containsCredentialText } from '../providers/definition-text-safety.js';
import { mcpDigest } from './authority-store.js';
import { isMcpCredentialOption } from './registration-field-safety.js';
import {
  readMcpRegistrations,
  type LocalMcpRegistration,
  type McpRegistrationContext,
} from './registrations.js';
import { operatorMcpRegistrationVersion } from './registration-version.js';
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

function registrationSnapshot(
  context: McpRegistrationContext,
  entry: LocalMcpRegistration,
): string | undefined {
  const { registration, source } = entry;
  if (source === 'operator-alternate' || registration.disabled === true) return undefined;
  const home = resolveHomeDir(context);
  const projectDir =
    source === 'operator' ? undefined : loadRepositoryConfig(context.cwd, home).projectConfigDir;
  if (source !== 'operator' && projectDir === undefined) return undefined;
  const path =
    projectDir === undefined
      ? globalConfigPath(home)
      : join(projectDir, source === 'workspace' ? 'workspace.toml' : 'project.toml');
  const revision = readConfigRevision(path, false, true);
  if (revision === undefined) return undefined;
  const config =
    projectDir === undefined
      ? parseConfigRevision(path, GlobalConfigSchema, revision)
      : parseConfigRevision(path, ProjectConfigSchema, revision, { projectLayer: true, home });
  const current = config.mcp_servers?.find((row) => row.name === registration.name);
  if (current === undefined || canonicalJson(registration) !== canonicalJson(current))
    return undefined;
  if (source === 'operator') return operatorMcpRegistrationVersion(home, current);
  const { dev, ino, ctimeNs } = revision.stat;
  return mcpDigest([
    path,
    String(dev),
    String(ino),
    String(ctimeNs),
    revision.bytes.toString('base64'),
  ]);
}

function credentialRevisions(
  home: string,
  entry: LocalMcpRegistration,
  testOnly: boolean,
): readonly unknown[] | undefined {
  const result: unknown[] = [];
  for (const authored of Object.values(entry.registration.env ?? {}).sort()) {
    const name = /^\{\{secrets\.([A-Za-z0-9._-]+)\}\}$/u.exec(authored)?.[1];
    if (name === undefined) {
      if (!testOnly || /[{}]/u.test(authored)) return undefined;
      continue;
    }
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

/** Explicit connection tests can admit safe literal env values already supported by the stdio host. */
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
    containsCredentialText(registration) ||
    registration.args?.some(isMcpCredentialOption) === true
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
  const proof = spawnProof(resolveHomeDir(context), entry, spawn, testOnly);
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
  testOnly: boolean,
): string | undefined {
  const credentials = credentialRevisions(home, entry, testOnly);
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

/** Synchronous final check while holding the cooperating operator claim. */
export function currentMcpAttachmentTarget(target: McpAttachmentTarget): boolean {
  try {
    const { context, name, scope, entry, spawn } = target;
    const current = readMcpRegistrations(context).find(
      ({ registration }) => registration.name === name,
    );
    return (
      current !== undefined &&
      current.source === entry.source &&
      mcpAttachmentSubject(context, name, scope) === target.subject &&
      registrationSnapshot(context, current) === target.registrationRevision &&
      spawnProof(resolveHomeDir(context), current, spawn, target.testOnly === true) === target.proof
    );
  } catch {
    return false;
  }
}
