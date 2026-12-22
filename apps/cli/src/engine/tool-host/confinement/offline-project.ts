import { createHash, randomUUID } from 'node:crypto';
import { lstatSync, realpathSync } from 'node:fs';
import { opendir } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { redactSecretShapedText, type FsCapability } from '@relavium/core';
import { z } from 'zod';
import {
  appendStateFile,
  instructionStateDirectory,
  instructionStateChild,
  readStateFile,
  withStateFile,
} from '../../../instructions/owned-state.js';
import { withOwnedStateClaim } from '../../../instructions/owned-state-claim.js';
import { namesInstructionPath } from '../../../instructions/write-floor.js';
import { toolUndoOutcome } from '../fs-touch.js';
import { undoCoverageText, offlineInventory, isProtectedPath, isSensitiveReadPath } from '../fs.js';
import { namesProjectCredentialPath } from './operator-protected-paths.js';
import type { OfflineInput } from './offline-engine.js';

const hex = z.string().regex(/^[0-9a-f]{64}$/u);
const grant = z
  .object({
    revision: z.string().uuid(),
    version: z.union([z.literal(1), z.literal(2)]),
    enabled: z.boolean(),
    root: hex,
    endpoint: hex,
    image: z.string().regex(/^sha256:[0-9a-f]{64}$/u),
    names: hex,
  })
  .strict();
export type OfflineGrant = z.infer<typeof grant>;
export const refused = () => new Error('Review Offline tools in /settings safeguards.');
export const digest = (text: string) => createHash('sha256').update(text).digest('hex');
export const room = (path: string) => {
  const dir = lstatSync(path, { bigint: true });
  if (!dir.isDirectory() || realpathSync.native(path) !== path) throw refused();
  return digest([path, dir.dev, dir.ino, dir.birthtimeNs].join(':'));
};

export function projectRecord(home: string, root: string) {
  const project = resolve(root);
  const name = digest(project);
  function directory(create: boolean) {
    const folder = instructionStateDirectory(home, create);
    if (!folder) return undefined;
    if (folder.path === project || folder.path.startsWith(project + '/')) throw refused();
    return instructionStateChild(folder, 'offline-tools', create);
  }
  const read = () => {
    const dir = directory(false);
    if (!dir) return undefined;
    return withStateFile(dir, name, 'read', (file) => {
      const text = Buffer.from(readStateFile(file, 512 * 1024).bytes).toString('utf8');
      const lines = text.split('\n');
      if (lines.pop() !== '' || !lines.length) throw refused();
      return grant.parse(JSON.parse(lines.at(-1) ?? ''));
    });
  };
  return {
    read,
    save: (seen: OfflineGrant | undefined, next: Omit<OfflineGrant, 'revision' | 'version'>) => {
      const folder = directory(true);
      if (!folder) throw refused();
      withOwnedStateClaim(folder, name + '.lock', () => {
        if (read()?.revision !== seen?.revision) throw refused();
        const value = grant.parse({ ...next, revision: randomUUID(), version: 2 });
        const bytes = Buffer.from(JSON.stringify(value) + '\n');
        withStateFile(folder, name, 'append', (file) => {
          if (file.stat.size + BigInt(bytes.length) + (next.enabled ? 512n : 0n) > 512n * 1024n)
            throw refused();
          appendStateFile(file, file.stat, [bytes]);
        });
        if (read()?.revision !== value.revision) throw refused();
      });
    },
  };
}

const SOURCE = /\.[cm]?[jt]sx?$/u;
const ARTIFACT = /^dist\/[a-zA-Z0-9_-]+\.(?:js|cjs|mjs|json|txt|css)$/u;
export function allowedInput(name: string, root: string, extras: readonly string[]) {
  const path = join(root, name);
  return (
    name.length <= 180 &&
    name
      .split('/')
      .every(
        (part) =>
          /^[A-Za-z0-9_@-][A-Za-z0-9_.@-]*$/u.test(part) &&
          !/^(?:node_modules|dist|coverage|vendor|build|secrets?|credentials?)$/iu.test(part),
      ) &&
    (SOURCE.test(name) ||
      /(?:^|\/)(?:package\.json|tsconfig(?:\.[a-z-]+)?\.json|turbo\.json|pnpm-(?:lock|workspace)\.yaml)$/u.test(
        name,
      )) &&
    !isProtectedPath(path) &&
    !isSensitiveReadPath(path) &&
    !namesProjectCredentialPath(name) &&
    !namesInstructionPath(path, root, extras)
  );
}

function version(path: string) {
  const s = lstatSync(path, { bigint: true });
  if (!s.isFile() || s.nlink !== 1n || s.size > 1024n * 1024n || realpathSync.native(path) !== path)
    throw refused();
  return [s.dev, s.ino, s.size, s.mtimeNs, s.ctimeNs].join(':');
}
export interface ProjectFiles {
  readonly root: string;
  readonly fs: FsCapability;
  readonly extras: readonly string[];
}
function inventoryVersion(path: string) {
  const st = lstatSync(path, { bigint: true, throwIfNoEntry: false });
  if (!st) return 'absent';
  return [st.dev, st.ino, st.size, st.mtimeNs, st.ctimeNs].join(':');
}

export async function snapshot(project: ProjectFiles, signal: AbortSignal, transfer = false) {
  const { root, fs, extras } = project;
  const identity = room(root);
  // Before registry contact, also detect a new input inside a previously empty
  // directory or changes to membership rules. Publication has its own rescan
  // because an approved sibling write can itself change a directory stamp.
  const membership = new Map<string, string>();
  const observe = (path: string) => {
    if (!membership.has(path)) membership.set(path, inventoryVersion(path));
  };
  if (transfer) {
    observe(root);
    observe(join(root, '.gitignore'));
    observe(join(root, '.relaviumignore'));
  }
  const found = await offlineInventory(
    fs,
    (name) => allowedInput(name, root, extras),
    signal,
    transfer ? observe : undefined,
  );
  if (!found || found.stats.limit || found.stats.unreadable) throw refused();
  const names = found.files
    .map((file) => file.path)
    .filter((name) => allowedInput(name, root, extras))
    .sort();
  if (!names.length || names.length > 512 || new Set(names).size !== names.length) throw refused();
  let bytes = 0;
  const files: OfflineInput[] = [];
  const versions = new Map<string, string>();
  const parents = new Map<string, string>();
  const hashes = new Map<string, string>();
  async function read(name: string) {
    signal.throwIfAborted();
    const path = join(root, name);
    const parent = dirname(path);
    if (!parents.has(parent)) parents.set(parent, room(parent));
    const current = version(path);
    const file = await fs.readFile(name, {}, signal);
    bytes += file.sizeBytes;
    if (
      bytes > 4 * 1024 * 1024 ||
      file.media ||
      file.range ||
      file.content.includes('\0') ||
      file.sizeBytes !== Buffer.byteLength(file.content) ||
      current !== version(path)
    )
      throw refused();
    versions.set(name, current);
    hashes.set(name, digest(file.content));
    return { name, text: file.content };
  }
  // Limit concurrent file opens, join even a refused batch, and retain deterministic order.
  for (let offset = 0; offset < names.length; offset += 4) {
    const batch = await Promise.allSettled(names.slice(offset, offset + 4).map(read));
    for (const entry of batch) {
      if (entry.status === 'rejected') {
        signal.throwIfAborted();
        throw refused();
      }
      files.push(entry.value);
    }
  }
  const verify = () => {
    if (identity !== room(root)) throw refused();
    for (const [path, stamp] of membership) if (inventoryVersion(path) !== stamp) throw refused();
    for (const [parent, id] of parents) if (room(parent) !== id) throw refused();
    for (const [name, stamp] of versions) if (version(join(root, name)) !== stamp) throw refused();
  };
  verify();
  const signature = digest(JSON.stringify(names));
  const revalidate = async (cancel: AbortSignal, fresh: ProjectFiles = project) => {
    verify();
    const next = await snapshot(fresh, cancel);
    if (next.names !== signature || next.identity !== identity) throw refused();
    for (const [name, hash] of hashes) if (next.hashes.get(name) !== hash) throw refused();
    verify();
  };
  async function accepted(name: string, text: string, cancel: AbortSignal) {
    const path = join(root, name);
    const stamp = version(path);
    const file = await fs.readFile(name, {}, cancel);
    if (file.content !== text || stamp !== version(path)) throw refused();
    versions.set(name, stamp);
    hashes.set(name, digest(text));
  }
  return {
    files,
    names: signature,
    identity,
    versions,
    verify,
    bytes,
    revalidate,
    hashes,
    accepted,
  };
}
export type Snapshot = Awaited<ReturnType<typeof snapshot>>;

function outputParent(root: string) {
  const path = join(root, 'dist');
  return lstatSync(path, { throwIfNoEntry: false }) ? room(path) : undefined;
}
/** Only new direct children of dist are publishable. Existing files never get replaced. */
export async function buildTargets(root: string) {
  let parent = outputParent(root);
  const existing = new Set<string>();
  if (parent) {
    const dir = await opendir(join(root, 'dist'));
    for await (const entry of dir) {
      if (existing.size >= 4096) throw refused();
      existing.add('dist/' + entry.name);
    }
  }
  return (name: string, accepted = false) => {
    if (accepted) {
      if (parent !== undefined) return;
      parent = room(join(root, 'dist'));
      return;
    }
    if (
      !ARTIFACT.test(name) ||
      existing.has(name) ||
      parent !== outputParent(root) ||
      lstatSync(join(root, name), { throwIfNoEntry: false })
    )
      throw refused();
  };
}

export interface OfflineReview {
  readonly transfer?: true;
  readonly lines: readonly string[];
  readonly confirm: (signal: AbortSignal, admit: () => void) => Promise<string>;
}
function show(text: string) {
  if (
    Buffer.byteLength(text) > 16384 ||
    redactSecretShapedText(text) !== text ||
    /[\p{Cf}\p{Cc}]/u.test(text.replace(/[\n\r\t]/gu, ''))
  )
    throw refused();
  // The settings report trims each wrapped edge. Keep every content space inside
  // quotes and mark continuations explicitly, even at the smallest width.
  const lines: string[] = [];
  for (const line of text.split('\n')) {
    let part = '',
      prefix = '';
    const flush = () => {
      lines.push(prefix + '"' + part + '"');
      prefix = 'cont. ';
      part = '';
    };
    for (const character of line) {
      const encoded = JSON.stringify(character)
        .slice(1, -1)
        .replace(
          /[\u005b\u005d]|[^\x20-\x7e]/g,
          (unit) => String.raw`\u` + (unit.codePointAt(0) ?? 0).toString(16).padStart(4, '0'),
        );
      if (part.length + encoded.length > 46) flush();
      part += encoded;
    }
    flush();
  }
  return lines;
}

export function proposal(
  project: ProjectFiles,
  original: Snapshot,
  change: OfflineInput,
  format: boolean,
  output: Awaited<ReturnType<typeof buildTargets>> | undefined,
  admitGrant: () => void,
  fresh: () => ProjectFiles,
): OfflineReview {
  const { name, text } = change;
  const source = original.files.find((file) => file.name === name);
  const before = format && SOURCE.test(name) && source ? source.text : null;
  if (before === null && !output) throw refused();
  const parent = room(dirname(join(project.root, before === null ? 'dist' : name)));
  const verify = () => {
    admitGrant();
    original.verify();
    if (namesInstructionPath(join(project.root, name), project.root, fresh().extras))
      throw refused();
    if (before === null) output?.(name);
    else if (
      !allowedInput(name, project.root, project.extras) ||
      room(dirname(join(project.root, name))) !== parent
    )
      throw refused();
  };
  verify();
  const lines = [
    'Review one file - ' + name,
    'Only this change will be applied. Quoted text uses JSON escapes. Lines marked cont. continue the previous line.',
    ...(before === null ? ['New file'] : show(before).map((line) => '- ' + line)),
    ...show(text).map((line) => '+ ' + line),
  ];
  if (lines.length > 300) throw refused();
  return {
    lines,
    confirm: async (signal, admit) => {
      admit();
      verify();
      await original.revalidate(signal, fresh());
      const write = await project.fs.prepareWrite?.(
        { kind: 'write', path: name, content: text, createDirs: before === null },
        signal,
      );
      if (!write) throw refused();
      let started = false,
        applied = false;
      let message = 'Applied one reviewed file.';
      let undo = '';
      let refusal: Error | undefined;
      try {
        if (write.before !== before || write.after !== text) throw refused();
        verify();
        admit();
        started = true;
        const written = await write.execute(signal);
        applied = true;
        const coverage = toolUndoOutcome(written);
        undo = ' Undo ' + (coverage ? undoCoverageText(coverage) : 'not recorded') + '.';
        if (before === null) output?.(name, true);
        else await original.accepted(name, text, signal);
      } catch (error) {
        const describeWriteFailure = () => {
          if (!started) refusal = error instanceof Error ? error : refused();
          message = applied
            ? 'File applied. Check the project before reviewing other changes.'
            : 'Write outcome uncertain. Check the file and its folder before retrying.';
        };
        describeWriteFailure();
      } finally {
        try {
          await write.release();
        } catch {
          refusal = undefined;
          message = applied
            ? 'File applied. Cleanup unconfirmed. Inspect the project.'
            : 'Cleanup unconfirmed. Check the file and its folder before retrying.';
        }
      }
      if (refusal !== undefined) throw refusal;
      return message + undo;
    },
  };
}
