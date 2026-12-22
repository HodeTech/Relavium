import { createHash } from 'node:crypto';
import {
  closeSync,
  constants,
  fstatSync,
  lstatSync,
  openSync,
  readFileSync,
  realpathSync,
} from 'node:fs';
import { join } from 'node:path';
import { parseDocument } from 'yaml';
import { z } from 'zod';
import {
  connectValidated,
  nodeEgressDeps,
  withEgressTimeout,
  type EgressDeps,
  type EgressWorkOptions,
} from '@relavium/db';
import { parseWireJson } from '../../signed-catalog/wire-json.js';
import { digest, refused } from './offline-project.js';
import type { OfflineInput } from './offline-engine.js';

const registry = 'registry.npmjs.org';
const totalLimit = 6 * 1024 * 1024;
const fileLimit = 2 * 1024 * 1024;
const name = z
  .string()
  .max(160)
  .regex(/^(?:@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*$/u)
  .refine((value) => !['constructor', 'prototype'].includes(value));
const version = z
  .string()
  .max(48)
  .regex(/^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)$/u);
const group = z.record(name, z.object({ specifier: z.string().min(1).max(80), version }).strict());
const resolution = z
  .object({
    integrity: z
      .string()
      .regex(/^sha512-[a-zA-Z0-9+/]{86}==$/u)
      .refine((value) => {
        const bytes = Buffer.from(value.slice(7), 'base64');
        return bytes.length === 64 && 'sha512-' + bytes.toString('base64') === value;
      }),
  })
  .strict();
const lock = z
  .object({
    lockfileVersion: z.literal('9.0'),
    settings: z
      .object({ autoInstallPeers: z.literal(true), excludeLinksFromLockfile: z.literal(false) })
      .strict()
      .optional(),
    importers: z
      .object({
        '.': z
          .object({ dependencies: group.optional(), devDependencies: group.optional() })
          .strict(),
      })
      .strict(),
    packages: z.record(
      z.string(),
      z
        .object({
          resolution,
          engines: z.record(z.string(), z.string()).optional(),
          hasBin: z.boolean().optional(),
        })
        .strict(),
    ),
    snapshots: z.record(
      z.string(),
      z.object({ dependencies: z.record(name, version).optional() }).strict(),
    ),
  })
  .strict();

export interface PackageRequest {
  readonly id: string;
  readonly path: string;
  readonly integrity: string;
}
export interface PreparedPackage {
  readonly path: string;
  readonly base64: string;
}
// Only stable numeric triples and exact, caret or tilde requests are supported.
function matchesVersion(range: string, resolved: string) {
  const base = version.safeParse(range.replace(/^[~^]/u, ''));
  if (!base.success) return false;
  if (base.data === resolved) return true;
  if (!range.startsWith('~') && !range.startsWith('^')) return false;
  const [major, minor, patch] = base.data.split('.').map(BigInt);
  const [nextMajor, nextMinor, nextPatch] = resolved.split('.').map(BigInt);
  if (
    major !== nextMajor ||
    minor === undefined ||
    nextMinor === undefined ||
    patch === undefined ||
    nextPatch === undefined
  )
    return false;
  if (minor !== nextMinor) return range.startsWith('^') && major !== 0n && nextMinor > minor;
  return nextPatch > patch && (range.startsWith('~') || major !== 0n || minor !== 0n);
}

export function packagePlan(files: readonly OfflineInput[]): PackageRequest[] {
  const content = files.find((f) => f.name === 'pnpm-lock.yaml')?.text;
  const manifest = files.find((f) => f.name === 'package.json')?.text;
  if (
    !manifest ||
    !content ||
    Buffer.byteLength(content) > 256 * 1024 ||
    files.some((f) => f.name === 'pnpm-workspace.yaml' || f.name.endsWith('/package.json'))
  )
    throw refused();
  const meta = z
    .object({
      dependencies: z.record(name, z.string()).optional(),
      devDependencies: z.record(name, z.string()).optional(),
      packageManager: z.literal('pnpm@9.12.3').optional(),
      pnpm: z.never().optional(),
      devEngines: z.never().optional(),
      dependenciesMeta: z.object({}).strict().optional(),
      publishConfig: z.object({ directory: z.never().optional() }).optional(),
      workspaces: z.never().optional(),
      optionalDependencies: z.never().optional(),
      peerDependencies: z.never().optional(),
    })
    .parse(parseWireJson(Buffer.from(manifest), 1024 * 1024));
  const doc = parseDocument(content, {
    schema: 'core',
    stringKeys: true,
    uniqueKeys: true,
    merge: false,
  });
  if (doc.errors.length || doc.warnings.length) throw refused();
  const data = lock.parse(doc.toJS({ maxAliasCount: 0 }));
  const root = data.importers['.'];
  if (
    Object.keys(root.dependencies ?? {}).some((id) => Object.hasOwn(root.devDependencies ?? {}, id))
  )
    throw refused();
  const keys = Object.keys(data.packages);
  if (!keys.length || keys.length > 32 || Object.keys(data.snapshots).length !== keys.length)
    throw refused();
  const requests = new Map<string, PackageRequest>();
  function add(pkg: string, v: string) {
    const id = pkg + '@' + v;
    if (requests.has(id)) return;
    const item = data.packages[id],
      snapshot = data.snapshots[id];
    if (!item || !snapshot) throw refused();
    const path = '/' + pkg + '/-/' + pkg.slice(pkg.lastIndexOf('/') + 1) + '-' + v + '.tgz';
    requests.set(id, { id, path, integrity: item.resolution.integrity });
    for (const [child, resolved] of Object.entries(snapshot.dependencies ?? {}))
      add(child, resolved);
  }
  for (const key of ['dependencies', 'devDependencies'] as const) {
    const deps = root[key] ?? {};
    if (Object.keys(meta[key] ?? {}).length !== Object.keys(deps).length) throw refused();
    for (const [pkg, entry] of Object.entries(deps)) {
      if (meta[key]?.[pkg] !== entry.specifier || !matchesVersion(entry.specifier, entry.version))
        throw refused();
      add(pkg, entry.version);
    }
  }
  if (requests.size !== keys.length) throw refused();
  return [...requests.values()];
}

/** Absence permits a fresh review. Only a root-owned, non-writable-by-others file may narrow it. */
export function checkPackagePolicy(bytes: Uint8Array) {
  z.object({ version: z.literal(1), packageRegistry: z.literal(registry) })
    .strict()
    .parse(parseWireJson(bytes, 1024));
}

export function packagePolicy() {
  const base = realpathSync.native('/etc');
  if (base !== '/etc' && base !== '/private/etc') throw refused();
  const folder = join(base, 'relavium');
  const path = join(folder, 'offline-tools.json');
  for (const directory of [base, folder]) {
    const st = lstatSync(directory, { throwIfNoEntry: false });
    if (!st) return 'absent';
    if (!st.isDirectory() || st.uid !== 0 || st.mode & 0o022) throw refused();
  }
  const st = lstatSync(path, { throwIfNoEntry: false, bigint: true });
  if (!st) return 'absent';
  if (!st.isFile() || st.nlink !== 1n || st.uid !== 0n || st.mode & 0o022n || st.size > 1024n)
    throw refused();
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const checked = fstatSync(fd, { bigint: true });
    if (checked.dev !== st.dev || checked.ino !== st.ino || checked.ctimeNs !== st.ctimeNs)
      throw refused();
    const text = readFileSync(fd);
    checkPackagePolicy(text);
    return digest([st.dev, st.ino, st.ctimeNs, text].join(':'));
  } finally {
    closeSync(fd);
  }
}

export function fetchPackages(
  plan: readonly PackageRequest[],
  signal: AbortSignal,
  admit: () => void,
  contact: () => void,
  work?: EgressWorkOptions,
  deps: EgressDeps = nodeEgressDeps,
) {
  const deadline = performance.now() + 45000;
  function check(cancel: AbortSignal) {
    cancel.throwIfAborted();
    admit();
    cancel.throwIfAborted();
    if (performance.now() >= deadline) throw refused();
  }
  return withEgressTimeout(
    signal,
    45000,
    async (cancel, owner) => {
      let total = 0;
      const files: PreparedPackage[] = [];
      for (const item of plan) {
        check(cancel);
        const response = await connectValidated(
          'https://' + registry + item.path,
          { method: 'GET' },
          {
            resolveHost: deps.resolveHost,
            openConnection(request, stop, lifetime) {
              check(stop);
              contact();
              return deps.openConnection(request, stop, lifetime);
            },
          },
          cancel,
          owner,
        );
        try {
          const encoding = response.headers?.['content-encoding'];
          if (
            response.status !== 200 ||
            response.location !== undefined ||
            (encoding !== undefined && encoding !== 'identity')
          )
            throw refused();
          const data = Buffer.alloc(fileLimit);
          const integrity = createHash('sha512');
          let offset = 0;
          for await (const chunk of response.body) {
            cancel.throwIfAborted();
            total += chunk.byteLength;
            if (total > totalLimit || offset + chunk.byteLength > fileLimit) throw refused();
            data.set(chunk, offset);
            integrity.update(chunk);
            offset += chunk.byteLength;
          }
          if (!offset || 'sha512-' + integrity.digest('base64') !== item.integrity) throw refused();
          files.push({ path: item.path, base64: data.subarray(0, offset).toString('base64') });
        } finally {
          response.dispose();
        }
      }
      check(cancel);
      return files;
    },
    work,
  );
}
