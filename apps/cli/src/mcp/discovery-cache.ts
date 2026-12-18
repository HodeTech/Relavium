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
    let proof: unknown;
    if (registration.transport === 'stdio') {
      if (registration.command === undefined) return undefined;
      if (!spawn) return undefined;
      const executable = lstatSync(spawn.resolvedCommand, { bigint: true });
      const credentials: string[] = [];
      for (const ref of Object.values(registration.env ?? {})) {
        const name = soleMcpSecretName(ref);
        if (name === undefined) return undefined;
        const credential = inspectStdioSecret(home, name);
        if (
          !credential.current ||
          credential.state === 'pending' ||
          credential.state === 'withdrawn'
        )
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
        const binding =
          target === undefined ? undefined : inspectMcpNetworkCredential(home, target);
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

function readStamped(directory: InstructionStateDirectory, key: string) {
  try {
    return withStateFile(directory, key, 'read', (entry) => {
      const { bytes, stat } = readStateFile(entry, RECORD_LIMIT);
      const wire: unknown = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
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

function readRecord(directory: InstructionStateDirectory, key: string) {
  return readStamped(directory, key)?.record;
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
  const kept = [];
  const remove = (folder: InstructionStateDirectory, name: string) => {
    verify();
    if (!removeVerified(folder, name)) throw new Error('MCP cache cleanup incomplete.');
  };
  for (const name of roots) if (name.startsWith('.pending-')) remove(root, name);
  for (const name of files) {
    if (name === key) continue;
    const stamp = HEX.test(name) ? readStamped(directory, name) : undefined;
    if (!stamp || stamp.record.observedAt > now || now - stamp.record.observedAt > TTL_MS) {
      remove(directory, name);
      continue;
    }
    const item = old.find((row) => row.connection === name);
    const display =
      item &&
      matchesObservation(stamp.record, stamp.generation, item) &&
      stamp.size + Buffer.byteLength(JSON.stringify(item)) <= RECORD_LIMIT
        ? item
        : undefined;
    kept.push({ name, time: stamp.record.observedAt, size: stamp.size, display });
  }
  kept.sort((a, b) => b.time - a.time || (a.name < b.name ? -1 : 1));
  // The next observation and sibling each have a 2 MiB ceiling. Leave
  // room for the old sibling until its atomic replacement as well.
  let remaining = (MAX_RECORDS - 3) * RECORD_LIMIT;
  const entries: DisplayEntry[] = [];
  for (const [i, record] of kept.entries()) {
    if (i >= MAX_RECORDS - 1 || remaining < record.size) {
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
    const folder = cacheFolder(home, false);
    if (!root || !folder) return true;
    return withMcpOperatorClaim(home, (verify) => {
      const files = inventory(folder, false);
      const removed = new Set<string>();
      for (const key of files) {
        if (!HEX.test(key) || readRecord(folder, key)?.registration !== registrationCacheId(entry))
          continue;
        verify();
        if (!removeVerified(folder, key)) return false;
        removed.add(key);
      }
      syncStateDirectory(folder);
      return writeDisplay(
        root,
        readDisplay(root).filter((item) => !removed.has(item.connection)),
        verify,
      );
    });
  } catch {
    return false;
  }
}

const retired = new Set<string>();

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
    if (readStamped(directory, key)?.generation !== stamp.generation) return;
    if (!removeVerified(directory, key)) return;
    syncStateDirectory(directory);
    const root = cacheRoot(home, false);
    if (root)
      writeDisplay(
        root,
        readDisplay(root).filter((item) => item.connection !== key),
        verify,
      );
  };
  const invalidate = () => {
    retire();
    try {
      withMcpOperatorClaim(home, remove);
    } catch {
      // A failed cache cleanup cannot restore runtime authority.
    }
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
  return { invalidate, contradicts, remove, retire };
}

type DiscoveryObserver<T> = (server: string, live: McpDiscovery, unsupported?: boolean) => T;

export function mcpDiscoveryInvalidation(
  home: string,
  key: string,
): DiscoveryObserver<() => void> | undefined;
export function mcpDiscoveryInvalidation(
  home: string,
  key: string,
  startedAt: number,
): DiscoveryObserver<void>;
export function mcpDiscoveryInvalidation(home: string, key: string, startedAt?: number) {
  if (startedAt === undefined) {
    const initial = discoverySnapshot(home, key);
    if (!initial) return undefined;
    return (server: string, live: McpDiscovery, unsupported = false) => {
      if (initial.contradicts(server, live, unsupported)) initial.invalidate();
      return initial.invalidate;
    };
  }
  return (server: string, live: McpDiscovery, unsupported = false) => {
    const current = () => discoverySnapshot(home, key, startedAt);
    const observed = current();
    if (!observed) return;
    try {
      withMcpOperatorClaim(home, (verify) => {
        verify();
        const winner = current();
        if (!winner?.contradicts(server, live, unsupported)) return;
        winner.retire();
        winner.remove(verify);
      });
    } catch {
      // If publication is busy, retire only the contradicted local
      // generation. Never retry an uncertain removal.
      if (observed.contradicts(server, live, unsupported)) observed.retire();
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
      !current ||
      current.source !== entry.source ||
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
        const previous = readRecord(directory, key);
        if (previous && previous.startedAt >= startedAt) return false;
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
