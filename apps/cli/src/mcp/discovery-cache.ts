import { incident } from '../diagnostics/source.js';
import {
  checkedDisplay,
  displayEntry,
  displaySchema,
  displayTool,
  matchesObservation,
  type DisplayEntry,
} from './discovery-display.js';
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

function cacheRoot(home: string, create: boolean) {
  const operator = instructionStateDirectory(home, create);
  const root =
    operator === undefined ? undefined : instructionStateChild(operator, 'mcp-cache', create);
  return root;
}
function cacheFolder(home: string, create: boolean) {
  const root = cacheRoot(home, create);
  return root && instructionStateChild(root, 'v1', create);
}

/** Compute a cache partition from one exact local declaration and its effective program or destination. */
export async function mcpDiscoveryKey(
  context: McpRegistrationContext,
  entry: LocalMcpRegistration,
): Promise<string | undefined> {
  const proof = await prepareDiscoveryProof(context, entry);
  return proof?.();
}

async function prepareDiscoveryProof(context: McpRegistrationContext, entry: LocalMcpRegistration) {
  const { source, registration } = entry;
  if (
    source === 'operator-alternate' ||
    registration.disabled === true ||
    containsCredentialText(registration)
  )
    return undefined;
  const home = resolveHomeDir(context);
  const spawn =
    registration.transport === 'stdio' && registration.command !== undefined
      ? await resolveStdioSpawn(
          {
            serverId: mcpServerNamespace(registration.name),
            provenance: { kind: 'registration', name: registration.name },
            command: registration.command,
            args: registration.args,
            env: registration.env,
          },
          context.cwd,
        )
      : undefined;

  const credentialVersions = () => {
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
    return credentials;
  };
  const transportProof = () => {
    if (registration.transport === 'stdio') {
      if (registration.command === undefined || !spawn) return undefined;
      const executable = lstatSync(spawn.resolvedCommand, { bigint: true });
      const credentials = credentialVersions();
      if (!credentials) return undefined;
      return [
        fingerprint(spawn),
        String(executable.dev),
        String(executable.ino),
        String(executable.ctimeNs),
        credentials,
      ];
    }
    if (registration.url === undefined) return undefined;
    if (registration.auth === undefined) return new URL(registration.url).href;
    const target = readMcpNetworkTarget(context, registration.name, entry);
    const binding = target === undefined ? undefined : inspectMcpNetworkCredential(home, target);
    if (binding?.ready !== true) return undefined;
    return [target?.endpoint, binding.bindingVersion];
  };
  return () => {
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
    const proof = transportProof();
    if (proof === undefined) return undefined;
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
  };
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

// The same private slot can instead hold a retirement. A reader of the
// digest-only v1 format sees a miss. No partial projection is retained.
const retirementSchema = z
  .object({
    v: z.literal('retired-v1'),
    connection: hash,
    startedAt: z.number().int().nonnegative(),
    observedAt: z.number().int().nonnegative(),
  })
  .strict();

type CacheSlot =
  | {
      readonly record: DiscoveryRecord;
      readonly marker?: never;
      readonly generation: string;
      readonly size: number;
    }
  | {
      readonly marker: z.infer<typeof retirementSchema>;
      readonly record?: never;
      readonly size: number;
    };
function readSlot(directory: InstructionStateDirectory, key: string): CacheSlot | undefined {
  try {
    return withStateFile(directory, key, 'read', (entry) => {
      const { bytes, stat } = readStateFile(entry, RECORD_LIMIT);
      const wire: unknown = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
      const retirement = retirementSchema.safeParse(wire);
      if (retirement.success) {
        const marker = retirement.data;
        return marker.connection === key && marker.startedAt <= marker.observedAt
          ? { marker, size: bytes.length }
          : undefined;
      }
      const record = checkedRecord(wire);
      return record?.connection === key
        ? {
            record,
            size: bytes.length,
            generation: mcpDigest([String(stat.dev), String(stat.ino), String(stat.ctimeNs)]),
          }
        : undefined;
    });
  } catch {
    return undefined;
  }
}

function readStamped(directory: InstructionStateDirectory, key: string) {
  const slot = readSlot(directory, key);
  return slot?.record ? slot : undefined;
}

function orderedThrough(directory: InstructionStateDirectory, key: string): number {
  const slot = readSlot(directory, key);
  return slot?.record?.startedAt ?? slot?.marker?.startedAt ?? -1;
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

const DISPLAY = 'display-v1';
function readDisplay(root: InstructionStateDirectory): DisplayEntry[] {
  try {
    return (
      withStateFile(root, DISPLAY, 'read', (file) => {
        const { bytes } = readStateFile(file, RECORD_LIMIT);
        const parsed = displaySchema.parse(
          JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)),
        );
        return parsed.entries;
      }) ?? []
    );
  } catch {
    // A damaged private index cannot supply names, even for a valid v1 count.
    return [];
  }
}

function inventory(folder: InstructionStateDirectory, root: boolean) {
  assertStateDirectory(folder);
  const contents = opendirSync(folder.path);
  const names: string[] = [];
  try {
    for (let entry = contents.readSync(); entry !== null; entry = contents.readSync()) {
      if (names.length >= MAX_DIRECTORY_ENTRIES) throw new Error('Incomplete MCP inventory.');
      const name = entry.name;
      if (root && name === 'v1') {
        names.push(name);
        continue;
      }
      if (!(/^\.pending-[a-f0-9-]{36}$/u.test(name) || (root ? name === DISPLAY : HEX.test(name))))
        throw new Error('Unexpected MCP cache entry.');
      withStateFile(folder, name, 'read', () => true);
      names.push(name);
    }
  } finally {
    contents.closeSync();
  }
  assertStateDirectory(folder);
  return names;
}

function replace(
  folder: InstructionStateDirectory,
  key: string,
  bytes: Buffer,
  current: () => void,
) {
  if (bytes.length > RECORD_LIMIT) throw new Error('MCP cache record too large.');
  const staged = '.pending-' + randomUUID();
  return (
    withStateFile(folder, staged, 'new', (file) => {
      let published = false;
      try {
        const finished = appendStateFile(file, file.stat, [bytes]);
        current();
        assertStateFilePath(folder, file.path, finished);
        assertStateDirectory(folder);
        renameSync(file.path, join(folder.path, key));
        published = true;
        syncStateDirectory(folder);
        return true;
      } finally {
        if (!published) removeVerified(folder, staged);
      }
    }) === true
  );
}
const encode = (entries: DisplayEntry[]) => Buffer.from(JSON.stringify({ v: 1, entries }));

/** Both files are managed under the existing operator claim. No names are
 * carried forward without the exact private file and its generation. */
function makeRoom(
  root: InstructionStateDirectory,
  directory: InstructionStateDirectory,
  key: string,
  now: number,
  verify: () => void,
) {
  const roots = inventory(root, true);
  const files = inventory(directory, false);
  const old = readDisplay(root);
  const kept: {
    name: string;
    time: number;
    size: number;
    barrier: boolean;
    display?: DisplayEntry | undefined;
  }[] = [];
  const remove = (folder: InstructionStateDirectory, name: string) => {
    verify();
    if (!removeVerified(folder, name)) throw new Error('MCP cache cleanup incomplete.');
  };
  for (const name of roots) if (name.startsWith('.pending-')) remove(root, name);
  const consider = (name: string) => {
    if (name === key) return;
    const stamp = HEX.test(name) ? readSlot(directory, name) : undefined;
    if (stamp?.marker) {
      // An unexpired retirement still orders concurrent checks. Drop it
      // only once all starts it excludes are too old to publish anyway.
      if (now - stamp.marker.startedAt > TTL_MS) remove(directory, name);
      else kept.push({ name, time: stamp.marker.observedAt, size: stamp.size, barrier: true });
      return;
    }
    if (!stamp || stamp.record.observedAt > now || now - stamp.record.observedAt > TTL_MS) {
      remove(directory, name);
      return;
    }
    const item = old.find((row) => row.connection === name);
    const display =
      item &&
      matchesObservation(stamp.record, stamp.generation, item) &&
      stamp.size + Buffer.byteLength(JSON.stringify(item)) <= RECORD_LIMIT
        ? item
        : undefined;
    kept.push({ name, time: stamp.record.observedAt, size: stamp.size, display, barrier: false });
  };
  for (const name of files) consider(name);
  kept.sort(
    (a, b) =>
      Number(b.barrier) - Number(a.barrier) || b.time - a.time || (a.name < b.name ? -1 : 1),
  );
  // The next observation and sibling each have a 2 MiB ceiling. Leave
  // room for the old sibling until its atomic replacement as well.
  let remaining = (MAX_RECORDS - 3) * RECORD_LIMIT;
  const entries: DisplayEntry[] = [];
  for (const [i, record] of kept.entries()) {
    if (i >= MAX_RECORDS - 1 || remaining < record.size) {
      if (record.barrier) throw new Error('MCP cache has no available slot.');
      remove(directory, record.name);
      continue;
    }
    remaining -= record.size;
    if (record.display) entries.push(record.display);
  }
  syncStateDirectory(directory);
  return entries;
}

function writeDisplay(
  root: InstructionStateDirectory,
  entries: DisplayEntry[],
  current: () => void,
) {
  let bytes = encode(entries);
  while (bytes.length > RECORD_LIMIT) {
    entries.pop();
    bytes = encode(entries);
  }
  return replace(root, DISPLAY, bytes, current);
}

function verifiedDisplay(
  root: InstructionStateDirectory,
  directory: InstructionStateDirectory,
  key: string,
  server: string,
  temporary?: DisplayEntry,
) {
  const snapshot = readStamped(directory, key);
  if (!snapshot) return undefined;
  // A failed sibling write can supply names for this view only. The same
  // schema, generation, size, digests and current registration must still match.
  const item = temporary
    ? displaySchema.parse({ v: 1, entries: [temporary] }).entries[0]
    : readDisplay(root).find((row) => row.connection === key);
  if (
    !item ||
    snapshot.size + Buffer.byteLength(JSON.stringify(item)) > RECORD_LIMIT ||
    !matchesObservation(snapshot.record, snapshot.generation, item)
  )
    return undefined;
  const tools = checkedDisplay(server, item);
  if (!tools || readStamped(directory, key)?.generation !== snapshot.generation) return undefined;
  return { tools, record: snapshot.record, generation: snapshot.generation };
}

/** Used only by the TUI for a selected row. Do not put tool names on the shell list. */
export async function readMcpToolDisplay(
  context: McpRegistrationContext,
  entry: LocalMcpRegistration,
  temporary?: DisplayEntry,
) {
  try {
    const home = resolveHomeDir(context);
    const root = cacheRoot(home, false);
    const directory = cacheFolder(home, false);
    if (!root || !directory) return undefined;
    const proof = await prepareDiscoveryProof(context, entry);
    const key = proof?.();
    if (!key) return undefined;
    const record = verifiedDisplay(
      root,
      directory,
      key,
      mcpServerNamespace(entry.registration.name),
      temporary,
    );
    const now = Date.now();
    if (
      !record ||
      retired.has(record.generation) ||
      withheld(home, key, record.record.startedAt) ||
      record.record.registration !== registrationCacheId(entry) ||
      record.record.unsupported ||
      record.record.observedAt > now ||
      now - record.record.observedAt > TTL_MS ||
      proof?.() !== key
    )
      return undefined;
    return {
      rows: record.tools,
      checkedAt: record.record.observedAt,
      generation: record.generation,
    };
  } catch {
    return undefined;
  }
}

interface CacheSummary {
  readonly status: 'complete' | 'stale' | 'not_supported';
  readonly checkedAt: number;
  readonly tools: number;
}

/** Read each bounded cache file once and verify connection proofs only for indexed registrations. */
export function readMcpDiscoverySummaries(home: string, now = Date.now()) {
  type Cached = { summary: CacheSummary; generation: string; startedAt: number };
  const indexed = new Map<string, Map<string, Cached>>();
  try {
    const directory = cacheFolder(home, false);
    if (directory !== undefined) {
      const contents = opendirSync(directory.path);
      try {
        for (let inspected = 0; inspected < MAX_DIRECTORY_ENTRIES; inspected += 1) {
          const entry = contents.readSync();
          if (entry === null) break;
          if (!HEX.test(entry.name)) continue;
          const stamp = readStamped(directory, entry.name);
          if (!stamp || stamp.record.observedAt > now || retired.has(stamp.generation)) continue;
          const record = stamp.record;
          const byKey = indexed.get(record.registration) ?? new Map<string, Cached>();
          byKey.set(entry.name, {
            startedAt: record.startedAt,
            generation: stamp.generation,
            summary: {
              status:
                now - record.observedAt > TTL_MS
                  ? 'stale'
                  : record.unsupported === true
                    ? 'not_supported'
                    : 'complete',
              checkedAt: record.observedAt,
              tools: record.tools.length,
            },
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
    if (key === undefined) return undefined;
    const hit = records.get(key);
    return hit && !retired.has(hit.generation) && !withheld(home, key, hit.startedAt)
      ? hit.summary
      : undefined;
  };
}

function displayRows(server: string, live: McpDiscovery) {
  if (live.hasUnadmittedTools === true || live.ambiguousIds?.length || live.omittedCount)
    return undefined;
  const admitted = buildServerToolDefs(server, live.tools);
  if (admitted.skipped.length !== 0 || admitted.defs.length !== live.tools.length) return undefined;
  return Array.from(admitted.admitted, ([tool, source]) =>
    displayTool(
      server,
      mcpDigest([tool.id, canonicalJson(tool.llmVisibleParams)]),
      tool.id,
      source.name,
    ),
  );
}

// Registration revisions invalidate old views even if later physical cleanup fails.
export function retireMcpDisplay(home: string, entry: LocalMcpRegistration): boolean {
  try {
    const root = cacheRoot(home, false);
    if (!root) return true;
    return withMcpOperatorClaim(home, (verify) => {
      // A previous retirement may have removed a digest but failed to
      // replace display-v1. Keep names only for other verified observations.
      const folder = cacheFolder(home, false);
      const previous = new Map(readDisplay(root).map((item) => [item.connection, item]));
      const surviving: DisplayEntry[] = [];
      let complete = true;
      // Both indexes can have a verified private stage after an interrupted
      // publication. Under the operator claim no stage belongs to a live writer.
      const files = folder ? inventory(folder, false) : [];
      for (const name of inventory(root, true)) {
        if (!name.startsWith('.pending-')) continue;
        verify();
        if (!removeVerified(root, name)) complete = false;
      }
      if (folder) {
        const registration = registrationCacheId(entry);
        const retain = (key: string) => {
          if (key.startsWith('.pending-')) {
            verify();
            if (!removeVerified(folder, key)) complete = false;
            return;
          }
          const slot = readSlot(folder, key);
          if (!slot) {
            complete = false;
            return;
          }
          if (slot.marker) return;
          if (slot.record.registration === registration) {
            verify();
            if (!removeVerified(folder, key)) complete = false;
            return;
          }
          const item = previous.get(key);
          if (item && matchesObservation(slot.record, slot.generation, item)) surviving.push(item);
        };
        for (const key of files) retain(key);
        syncStateDirectory(folder);
      }
      return writeDisplay(root, surviving, verify) && complete;
    });
  } catch {
    return false;
  }
}

const retired = new Set<string>();
// Optional storage may be busy. Suppress late completions in this process
// until a newer check succeeds. Other processes need a durable marker.
const uncertain = new Map<string, number>();
function withheld(home: string, key: string, startedAt: number) {
  return (uncertain.get(mcpDigest([home, key])) ?? -1) >= startedAt;
}
function rememberUncertain(home: string, key: string, through: number) {
  const partition = mcpDigest([home, key]);
  uncertain.set(partition, Math.max(uncertain.get(partition) ?? -1, through));
  if (uncertain.size > MAX_DIRECTORY_ENTRIES) uncertain.delete(uncertain.keys().next().value ?? '');
  return false;
}

// This replaces a digest atomically, never removes it first. An interrupted
// display cleanup cannot reauthorize an orphaned name. The operator claim
// covers the inventory, the ordering check and both publications.
function recordRetirement(home: string, key: string, through: number, verify: () => void) {
  verify();
  const root = cacheRoot(home, true);
  const directory = cacheFolder(home, true);
  const now = Date.now();
  if (
    !root ||
    !directory ||
    through > now ||
    !Number.isSafeInteger(through) ||
    through < 0 ||
    !HEX.test(key)
  )
    return false;
  const entries = makeRoom(root, directory, key, now, verify);
  const marker = retirementSchema.parse({
    v: 'retired-v1',
    connection: key,
    startedAt: through,
    observedAt: now,
  });
  if (!replace(directory, key, Buffer.from(JSON.stringify(marker)), verify)) return false;
  return writeDisplay(root, entries, verify);
}

// Live connections pin their event handler to the generation that existed
// before connecting. Explicit checks have a start time and reconcile the
// winner at listing time, even if the cache was initially empty.
function discoverySnapshot(home: string, key: string, startedAt?: number) {
  let directory;
  try {
    directory = cacheFolder(home, false);
  } catch {
    // A registration can be readable for an explicit keyless check without
    // private operator state. There is no verified generation to retire.
    return undefined;
  }
  const stamp = directory && readStamped(directory, key);
  if (!directory || !stamp) return undefined;
  const previous = stamp.record;
  if (startedAt !== undefined && previous.startedAt >= startedAt) return undefined;
  const retire = () => {
    retired.add(stamp.generation);
    if (retired.size > MAX_DIRECTORY_ENTRIES) retired.delete(retired.values().next().value ?? '');
  };
  const remove = (verify: () => void) => {
    verify();
    const current = readSlot(directory, key);
    if (!current)
      return lstatSync(join(directory.path, key), { throwIfNoEntry: false }) === undefined;
    if (!current.record || current.generation !== stamp.generation) return true;
    return recordRetirement(home, key, previous.startedAt, verify);
  };
  const invalidate = () => {
    retire();
    try {
      if (withMcpOperatorClaim(home, remove)) return true;
    } catch {
      // Preserve the exact local retirement even if publication is unavailable.
    }
    return rememberUncertain(home, key, previous.startedAt);
  };
  const contradicts = (server: string, live: McpDiscovery, unsupported: boolean) => {
    const projected = displayRows(server, live);
    const expected = projected?.map((row) => row.digest);
    const root = cacheRoot(home, false);
    const display = root && verifiedDisplay(root, directory, key, server);
    return (
      expected === undefined ||
      (display &&
        canonicalJson(display.record) === canonicalJson(previous) &&
        canonicalJson(display.tools) !== canonicalJson(projected)) ||
      (previous.unsupported === true) !== unsupported ||
      previous.protocolVersion !== live.identity.protocolVersion ||
      previous.peer !== mcpDigest([live.identity.peerVersion]) ||
      canonicalJson(previous.tools) !== canonicalJson(expected)
    );
  };
  return { invalidate, contradicts, retire };
}

type DiscoveryObserver<T> = (server: string, live: McpDiscovery, unsupported?: boolean) => T;

export function mcpDiscoveryInvalidation(
  home: string,
  key: string,
  notify?: (message: string) => void,
): DiscoveryObserver<() => void> | undefined;
export function mcpDiscoveryInvalidation(
  home: string,
  key: string,
  startedAt: number,
): DiscoveryObserver<boolean>;
export function mcpDiscoveryInvalidation(
  home: string,
  key: string,
  observation?: number | ((message: string) => void),
) {
  if (typeof observation !== 'number') {
    const initial = discoverySnapshot(home, key);
    if (!initial) return undefined;
    let warned = false;
    const invalidate = () => {
      if (initial.invalidate() || warned) return;
      warned = true;
      incident('cleanup_failed', { stage: 'cleanup' });
      try {
        observation?.('Older MCP check may appear elsewhere. Test again.');
      } catch {
        // A notification cannot interrupt live tool retirement.
      }
    };
    return (server: string, live: McpDiscovery, unsupported = false) => {
      let changed = true;
      try {
        changed = !!initial.contradicts(server, live, unsupported);
      } catch {
        // Unreadable display evidence cannot support these names.
      }
      if (changed) invalidate();
      return invalidate;
    };
  }
  const startedAt = observation;
  return (server: string, live: McpDiscovery, unsupported = false) => {
    const current = () => discoverySnapshot(home, key, startedAt);
    const partial = displayRows(server, live) === undefined;
    const observed = current();
    const through = partial ? startedAt : startedAt - 1;
    if (!partial && !observed) return true;
    try {
      return withMcpOperatorClaim(
        home,
        (verify) => {
          verify();
          const directory = cacheFolder(home, false);
          if (directory && orderedThrough(directory, key) >= startedAt) return true;
          const winner = current();
          if (!partial && !winner?.contradicts(server, live, unsupported)) return true;
          winner?.retire();
          // This exact complete check can still publish after review. A
          // partial result excludes tied starts too, even on an empty cache.
          return (
            recordRetirement(home, key, through, verify) || rememberUncertain(home, key, through)
          );
        },
        partial,
      );
    } catch {
      // Retire the exact local generation even when its physical cleanup
      // cannot be confirmed. A different process may still have the data.
      if (!partial && !observed?.contradicts(server, live, unsupported)) return true;
      observed?.retire();
      return rememberUncertain(home, key, through);
    }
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
  onPublished?: (generation: string, temporary?: DisplayEntry) => void,
): Promise<boolean> {
  if (!HEX.test(key)) return false;
  const home = resolveHomeDir(context);
  const server = mcpServerNamespace(entry.registration.name);
  const rows = displayRows(server, live);
  if (!rows) return false;
  const tools = rows.map((row) => row.digest);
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

    if (
      current?.source !== entry.source ||
      canonicalJson(current.registration) !== canonicalJson(entry.registration)
    )
      return false;
    const proof = await prepareDiscoveryProof(context, current);
    if (!proof || proof() !== key) return false;
    assertAdmitting();
    return withMcpOperatorClaim(
      home,
      (verify) => {
        const guard = () => {
          assertAdmitting();
          verify();
          if (!stillCurrent() || proof() !== key)
            throw new Error('MCP discovery is no longer current.');
        };
        guard();
        const root = cacheRoot(home, true);
        const directory = cacheFolder(home, true);
        if (!root || !directory) return false;
        if (
          withheld(home, key, startedAt) ||
          orderedThrough(directory, key) >= startedAt ||
          Date.now() - startedAt > TTL_MS
        )
          return false;
        const entries = makeRoom(root, directory, key, Date.now(), guard);
        if (!replace(directory, key, bytes, guard)) return false;
        const winner = readStamped(directory, key);
        if (!winner || canonicalJson(winner.record) !== canonicalJson(record)) return false;
        const display = displayEntry(record, winner.generation, rows);
        if (winner.size + Buffer.byteLength(JSON.stringify(display)) > RECORD_LIMIT) return false;
        let saved = false;
        try {
          saved = writeDisplay(root, [display, ...entries], guard);
        } catch {
          // The checked digest may still support a single in-memory view.
        }
        guard();
        const temporary = saved ? undefined : display;
        if (
          verifiedDisplay(root, directory, key, server, temporary)?.generation !== winner.generation
        )
          return false;
        guard();
        onPublished?.(winner.generation, temporary);
        return saved;
      },
      true,
    );
  } catch {
    return false;
  }
}
