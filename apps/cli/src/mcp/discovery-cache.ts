import { randomUUID } from 'node:crypto';
import { lstatSync, opendirSync, realpathSync, renameSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';

import { buildServerToolDefs, INGRESS_BOUNDS, type McpDiscovery } from '@relavium/mcp';
import {
  canonicalJson,
  GlobalConfigSchema,
  mcpServerNamespace,
  ProjectConfigSchema,
  stripTerminalControls,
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
const VERSION = /^\d{4}-\d{2}-\d{2}$/u;

const recordSchema = z
  .object({
    v: z.literal(1),
    connection: z.string().regex(HEX),
    startedAt: z.number().int().nonnegative(),
    observedAt: z.number().int().nonnegative(),
    protocolVersion: z.string().regex(VERSION),
    peerVersion: z.string().min(1).max(128),
    server: z
      .string()
      .min(1)
      .max(128)
      .regex(/^[A-Za-z0-9_-]+$/u),
    tools: z
      .array(
        z
          .object({
            name: z.string().min(1).max(128),
            description: z.string().max(INGRESS_BOUNDS.transportMessageBytes).optional(),
            inputSchema: z.record(z.string(), z.unknown()),
          })
          .strict(),
      )
      .max(INGRESS_BOUNDS.toolsPerServer),
  })
  .strict();

type DiscoveryRecord = z.infer<typeof recordSchema>;

function cacheFolder(home: string, create: boolean) {
  const operator = instructionStateDirectory(home, create);
  const root =
    operator === undefined ? undefined : instructionStateChild(operator, 'mcp-cache', create);
  return root === undefined ? undefined : instructionStateChild(root, 'v1', create);
}

export function hasMcpDiscoveryCache(home: string): boolean {
  try {
    return cacheFolder(home, false) !== undefined;
  } catch {
    return false;
  }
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
    registration.auth !== undefined ||
    Object.keys(registration.env ?? {}).length > 0 ||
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
    proof = [
      fingerprint(spawn),
      String(executable.dev),
      String(executable.ino),
      String(executable.ctimeNs),
    ];
  } else {
    if (registration.url === undefined) return undefined;
    proof = new URL(registration.url).href;
  }
  const { dev, ino, ctimeNs } = revision.stat;
  return mcpDigest([
    'mcp-discovery-v1',
    source,
    path,
    project ?? null,
    String(dev),
    String(ino),
    String(ctimeNs),
    canonicalJson(registration),
    proof,
    realpathSync.native(context.cwd),
  ]);
}

function checkedRecord(value: unknown): DiscoveryRecord | undefined {
  const parsed = recordSchema.safeParse(value);
  if (!parsed.success) return undefined;
  const record = parsed.data;
  if (
    record.observedAt < record.startedAt ||
    stripTerminalControls(record.peerVersion) !== record.peerVersion ||
    containsCredentialText(record)
  )
    return undefined;
  const admitted = buildServerToolDefs(
    record.server,
    record.tools.map(({ name, inputSchema, description }) => ({
      name,
      inputSchema,
      ...(description === undefined ? {} : { description }),
    })),
  );
  if (admitted.skipped.length > 0 || admitted.defs.length !== record.tools.length) return undefined;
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

export function lastCompleteMcpCheck(
  home: string,
  key: string,
  now: number,
):
  | { readonly status: 'complete' | 'stale'; readonly checkedAt: number; readonly tools: number }
  | undefined {
  if (!HEX.test(key)) return undefined;
  try {
    const directory = cacheFolder(home, false);
    const previous = directory === undefined ? undefined : readRecord(directory, key);
    if (previous === undefined || previous.observedAt > now) return undefined;
    return {
      status: now - previous.observedAt > TTL_MS ? 'stale' : 'complete',
      checkedAt: previous.observedAt,
      tools: previous.tools.length,
    };
  } catch {
    return undefined;
  }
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
): Promise<boolean> {
  if (!HEX.test(key)) return false;
  const home = resolveHomeDir(context);
  const server = mcpServerNamespace(entry.registration.name);
  const record = checkedRecord({
    v: 1,
    connection: key,
    startedAt,
    observedAt: Date.now(),
    protocolVersion: live.identity.protocolVersion,
    peerVersion: stripTerminalControls(live.identity.peerVersion),
    server,
    tools: live.tools.map(({ name, description, inputSchema }) => ({
      name,
      ...(description === undefined ? {} : { description: stripTerminalControls(description) }),
      inputSchema,
    })),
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
