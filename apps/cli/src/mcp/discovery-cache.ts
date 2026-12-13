import { soleMcpSecretName } from './secret-reference.js';
import { randomUUID } from 'node:crypto';
import { lstatSync, opendirSync, realpathSync, renameSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';

import {
  buildServerToolDefs,
  INGRESS_BOUNDS,
  isMcpProtocolVersion,
  type McpDiscovery,
} from '@relavium/mcp';
import {
  canonicalJson,
  GlobalConfigSchema,
  mcpServerNamespace,
  ProjectConfigSchema,
} from '@relavium/shared';
import { z } from 'zod';

import {
  loadRepositoryConfig,
  parseConfigRevision,
  readConfigRevision,
  resolveHomeDir,
} from '../config/load.js';
import { projectModelKey } from '../config/project-model-default.js';
import { globalConfigPath, withMcpOperatorClaim } from '../config/write.js';
import { fingerprint, resolveStdioSpawn } from '../engine/mcp-consent.js';
import {
  appendStateFile,
  assertStateDirectory,
  assertStateFilePath,
  instructionStateChild,
  instructionStateDirectory,
  readStateFile,
  syncStateDirectory,
  withStateFile,
  type InstructionStateDirectory,
} from '../instructions/owned-state.js';
import { containsCredentialText } from '../providers/definition-text-safety.js';
import { mcpDigest } from './authority-store.js';
import { inspectMcpNetworkCredential, readMcpNetworkTarget } from './network-custody.js';
import { operatorMcpRegistrationVersion } from './registration-version.js';
import { inspectStdioSecret } from './stdio-custody.js';
import {
  readMcpRegistrations,
  type LocalMcpRegistration,
  type McpRegistrationContext,
} from './registrations.js';

const RECORD_LIMIT = 2 * 1024 * 1024;
const MAX_RECORDS = 64;
const MAX_DIRECTORY_ENTRIES = 256;
const TTL_MS = 60 * 60 * 1_000;
const HEX = /^[0-9a-f]{64}$/u;
const hash = z.string().regex(HEX);

const recordSchema = z
  .object({
    v: z.literal(1),
    connection: hash,
    registration: hash,
    startedAt: z.number().int().nonnegative(),
    observedAt: z.number().int().nonnegative(),
    protocolVersion: z.string().refine(isMcpProtocolVersion),
    peer: hash,
    unsupported: z.literal(true).optional(),
    tools: z.array(hash).max(INGRESS_BOUNDS.toolsPerServer),
  })
  .strict();

function registrationCacheId(entry: LocalMcpRegistration): string {
  return mcpDigest(['mcp-discovery-registration-v1', entry.source, entry.registration.name]);
}

type DiscoveryRecord = z.infer<typeof recordSchema>;

function cacheFolder(home: string, create: boolean) {
  const operator = instructionStateDirectory(home, create);
  const root =
    operator === undefined ? undefined : instructionStateChild(operator, 'mcp-cache', create);
  return root === undefined ? undefined : instructionStateChild(root, 'v1', create);
}

/** Compute a cache partition from one exact local declaration and its effective program or destination. */
export async function mcpDiscoveryKey(
  context: McpRegistrationContext,
  entry: LocalMcpRegistration,
): Promise<string | undefined> {
  const { source, registration } = entry;
  if (
    source === 'operator-alternate' ||
    registration.disabled === true ||
    containsCredentialText(registration)
  )
    return undefined;
  const home = resolveHomeDir(context);
  const project = source === 'operator' ? undefined : projectModelKey(context.cwd, home);
  const configDirectory =
    source === 'operator' ? undefined : loadRepositoryConfig(context.cwd, home).projectConfigDir;
  if (source !== 'operator' && (project === undefined || configDirectory === undefined))
    return undefined;
  const path =
    configDirectory === undefined
      ? globalConfigPath(home)
      : join(configDirectory, source === 'project' ? 'project.toml' : 'workspace.toml');
  const revision = readConfigRevision(path, false, true);
  if (revision === undefined) return undefined;
  const current =
    configDirectory === undefined
      ? parseConfigRevision(path, GlobalConfigSchema, revision)
      : parseConfigRevision(path, ProjectConfigSchema, revision, { projectLayer: true, home });
  const row = current.mcp_servers?.find((candidate) => candidate.name === registration.name);
  if (row === undefined || canonicalJson(row) !== canonicalJson(registration)) return undefined;
  let proof: unknown;
  if (registration.transport === 'stdio') {
    if (registration.command === undefined) return undefined;
    const spawn = await resolveStdioSpawn(
      {
        serverId: mcpServerNamespace(registration.name),
        provenance: { kind: 'registration', name: registration.name },
        command: registration.command,
        args: registration.args,
        env: registration.env,
      },
      context.cwd,
    );
    const executable = lstatSync(spawn.resolvedCommand, { bigint: true });
    const credentials: string[] = [];
    for (const ref of Object.values(registration.env ?? {})) {
      const name = soleMcpSecretName(ref);
      if (name === undefined) return undefined;
      const credential = inspectStdioSecret(home, name);
      if (!credential.current || credential.state === 'pending' || credential.state === 'withdrawn')
        return undefined;
      // Unmanaged environment fallback has no known credential revision to partition on.
      if (credential.state !== 'approved') return undefined;
      credentials.push(credential.token);
    }
    proof = [
      fingerprint(spawn),
      String(executable.dev),
      String(executable.ino),
      String(executable.ctimeNs),
      credentials,
    ];
  } else {
    if (registration.url === undefined) return undefined;
    if (registration.auth === undefined) proof = new URL(registration.url).href;
    else {
      const target = readMcpNetworkTarget(context, registration.name, entry);
      const binding = target === undefined ? undefined : inspectMcpNetworkCredential(home, target);
      if (binding?.ready !== true) return undefined;
      proof = [target?.endpoint, binding.bindingVersion];
    }
  }
  const { dev, ino, ctimeNs } = revision.stat;
  return mcpDigest([
    'mcp-discovery-v1',
    source,
    path,
    project ?? null,
    source === 'operator'
      ? operatorMcpRegistrationVersion(home, registration)
      : [String(dev), String(ino), String(ctimeNs), canonicalJson(registration)],
    proof,
    realpathSync.native(context.cwd),
  ]);
}

function checkedRecord(value: unknown): DiscoveryRecord | undefined {
  const parsed = recordSchema.safeParse(value);
  if (!parsed.success) return undefined;
  const record = parsed.data;
  if (
    (record.unsupported === true && record.tools.length > 0) ||
    record.observedAt < record.startedAt ||
    new Set(record.tools).size !== record.tools.length
  )
    return undefined;
  return record;
}

function readRecord(
  directory: InstructionStateDirectory,
  key: string,
): DiscoveryRecord | undefined {
  try {
    return withStateFile(directory, key, 'read', (entry) => {
      const { bytes } = readStateFile(entry, RECORD_LIMIT);
      const wire: unknown = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
      const record = checkedRecord(wire);
      return record?.connection === key ? record : undefined;
    });
  } catch {
    return undefined;
  }
}

function removeVerified(directory: InstructionStateDirectory, key: string): boolean {
  try {
    return (
      withStateFile(directory, key, 'read', (file) => {
        assertStateFilePath(directory, file.path, file.stat);
        unlinkSync(file.path);
        return true;
      }) === true
    );
  } catch {
    return false;
  }
}

function makeRoom(directory: InstructionStateDirectory, replacing: string): boolean {
  const contents = opendirSync(directory.path);
  const records: { key: string; stamp: bigint }[] = [];
  try {
    let inspected = 0;
    for (let entry = contents.readSync(); entry !== null; entry = contents.readSync()) {
      inspected += 1;
      if (inspected > MAX_DIRECTORY_ENTRIES) return false;
      if (entry.name === replacing || !HEX.test(entry.name)) continue;
      const stat = lstatSync(join(directory.path, entry.name), {
        bigint: true,
        throwIfNoEntry: false,
      });
      if (stat !== undefined) records.push({ key: entry.name, stamp: stat.mtimeNs });
    }
  } finally {
    contents.closeSync();
  }
  if (records.length < MAX_RECORDS) return true;
  records.sort((a, b) => (a.stamp < b.stamp ? -1 : a.stamp > b.stamp ? 1 : 0));
  let count = records.length;
  for (const { key } of records) {
    if (removeVerified(directory, key)) count -= 1;
    if (count < MAX_RECORDS) return true;
  }
  return false;
}

interface CacheSummary {
  readonly status: 'complete' | 'stale' | 'not_supported';
  readonly checkedAt: number;
  readonly tools: number;
}

/** Read each bounded cache file once and verify connection proofs only for indexed registrations. */
export function readMcpDiscoverySummaries(home: string, now = Date.now()) {
  const indexed = new Map<string, Map<string, CacheSummary>>();
  try {
    const directory = cacheFolder(home, false);
    if (directory !== undefined) {
      const contents = opendirSync(directory.path);
      try {
        for (let inspected = 0; inspected < MAX_DIRECTORY_ENTRIES; inspected += 1) {
          const entry = contents.readSync();
          if (entry === null) break;
          if (!HEX.test(entry.name)) continue;
          const record = readRecord(directory, entry.name);
          if (record === undefined || record.observedAt > now) continue;
          const byKey = indexed.get(record.registration) ?? new Map<string, CacheSummary>();
          byKey.set(entry.name, {
            status:
              now - record.observedAt > TTL_MS
                ? 'stale'
                : record.unsupported === true
                  ? 'not_supported'
                  : 'complete',
            checkedAt: record.observedAt,
            tools: record.tools.length,
          });
          indexed.set(record.registration, byKey);
        }
      } finally {
        contents.closeSync();
      }
    }
  } catch {
    indexed.clear();
  }
  return async (
    context: McpRegistrationContext,
    entry: LocalMcpRegistration,
  ): Promise<CacheSummary | undefined> => {
    const records = indexed.get(registrationCacheId(entry));
    if (records === undefined) return undefined;
    const key = await mcpDiscoveryKey(context, entry).catch(() => undefined);
    return key === undefined ? undefined : records.get(key);
  };
}

function toolDigests(server: string, live: McpDiscovery): readonly string[] | undefined {
  if (live.hasUnadmittedTools === true) return undefined;
  const admitted = buildServerToolDefs(server, live.tools);
  if (admitted.skipped.length !== 0 || admitted.defs.length !== live.tools.length) return undefined;
  return admitted.defs.map((tool) => mcpDigest([tool.id, canonicalJson(tool.llmVisibleParams)]));
}

// Capture before the listing starts. An event or a contradictory first listing can
// only invalidate the exact generation present at the beginning of this connection.
export function mcpDiscoveryInvalidation(home: string, key: string) {
  const directory = cacheFolder(home, false);
  const previous = directory === undefined ? undefined : readRecord(directory, key);
  if (directory === undefined || previous === undefined) return undefined;
  const invalidate = () => {
    try {
      withMcpOperatorClaim(home, (verify) => {
        verify();
        const current = readRecord(directory, key);
        if (current !== undefined && canonicalJson(current) === canonicalJson(previous))
          removeVerified(directory, key);
      });
    } catch {
      // A failed cache cleanup cannot restore runtime authority.
    }
  };
  return (server: string, live: McpDiscovery) => {
    const expected = toolDigests(server, live);
    if (
      expected === undefined ||
      previous.unsupported === true ||
      previous.protocolVersion !== live.identity.protocolVersion ||
      previous.peer !== mcpDigest([live.identity.peerVersion]) ||
      canonicalJson(previous.tools) !== canonicalJson(expected)
    )
      invalidate();
    return invalidate;
  };
}

/** A checked copy of complete discovery is local display evidence only. */
export async function retainMcpDiscovery(
  context: McpRegistrationContext,
  entry: LocalMcpRegistration,
  key: string,
  live: McpDiscovery,
  startedAt: number,
  assertAdmitting: () => void,
  stillCurrent: () => boolean,
  unsupported = false,
): Promise<boolean> {
  if (!HEX.test(key)) return false;
  const home = resolveHomeDir(context);
  const server = mcpServerNamespace(entry.registration.name);
  const tools = toolDigests(server, live);
  if (tools === undefined) return false;
  const record = checkedRecord({
    v: 1,
    connection: key,
    startedAt,
    observedAt: Date.now(),
    ...(unsupported ? { unsupported: true } : {}),
    protocolVersion: live.identity.protocolVersion,
    peer: mcpDigest([live.identity.peerVersion]),
    registration: registrationCacheId(entry),
    tools,
  });
  if (record === undefined) return false;
  const bytes = Buffer.from(JSON.stringify(record), 'utf8');
  if (bytes.length > RECORD_LIMIT) return false;
  try {
    const current = readMcpRegistrations(context).find(
      ({ registration }) => registration.name === entry.registration.name,
    );
    if (current === undefined || (await mcpDiscoveryKey(context, current)) !== key) return false;
    assertAdmitting();
    return withMcpOperatorClaim(
      home,
      (verify) => {
        const directory = cacheFolder(home, true);
        if (directory === undefined) return false;
        const previous = readRecord(directory, key);
        if (previous !== undefined && previous.startedAt >= startedAt) return true;
        if (!makeRoom(directory, key)) return false;
        const staged = '.pending-' + randomUUID();
        return (
          withStateFile(directory, staged, 'new', (file) => {
            let published = false;
            try {
              const finished = appendStateFile(file, file.stat, [bytes]);
              verify();
              assertAdmitting();
              if (!stillCurrent()) return false;
              assertStateFilePath(directory, file.path, finished);
              assertStateDirectory(directory);
              renameSync(file.path, join(directory.path, key));
              published = true;
              syncStateDirectory(directory);
              return true;
            } finally {
              if (!published) removeVerified(directory, staged);
            }
          }) === true
        );
      },
      true,
    );
  } catch {
    return false;
  }
}
