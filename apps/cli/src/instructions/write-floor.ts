import { lstatSync, readlinkSync, realpathSync } from 'node:fs';
import {
  basename,
  dirname,
  isAbsolute,
  join,
  parse,
  resolve,
  sep,
  toNamespacedPath,
} from 'node:path';

import type { ToolApprovalLiveContext, ToolApprovalRequest } from '@relavium/core';
import { foldPathComponent, type AbortSignalLike } from '@relavium/shared';

import { namedCommandPathOperands } from '../chat/command-facts.js';
import { isAtOrBelowPolicyRoot, resolveWorkRoot, type WorkRoot } from '../config/work-root.js';
import { isWithinFsRoot } from '../engine/tool-host/fs-policy.js';
import {
  instructionIdentity,
  LOCAL_INSTRUCTION_FILE,
  PROJECT_INSTRUCTION_FILE,
  type DiscoveredInstructionPath,
} from './discover.js';
import { PROJECT_SKILLS_PATH } from './path-names.js';

export const INSTRUCTION_PATH_NAMES = {
  files: [foldPathComponent(PROJECT_INSTRUCTION_FILE), foldPathComponent(LOCAL_INSTRUCTION_FILE)],
  skills: PROJECT_SKILLS_PATH,
} as const;
const MAX_COMMAND_PROBES = 16;
const MAX_ROUTE_STEPS = 128;

function foldedParts(path: string): readonly string[] {
  return path
    .replaceAll('\\', '/')
    .split('/')
    .map((component) => foldPathComponent(component));
}

export function namesInstructionPath(
  path: string,
  workRoot: string | undefined,
  extras: readonly string[],
): boolean {
  const parts = foldedParts(path);
  if (INSTRUCTION_PATH_NAMES.files.some((name) => parts.at(-1) === name)) return true;
  const [first, second] = INSTRUCTION_PATH_NAMES.skills;
  if (parts.some((part, index) => part === first && parts[index + 1] === second)) return true;
  if (workRoot === undefined || path === workRoot || !isAtOrBelowPolicyRoot(workRoot, path))
    return false;
  const relativeParts = parts.slice(foldedParts(workRoot).length);
  return extras.some((extra) => {
    const suffix = foldedParts(extra);
    if (suffix.length > relativeParts.length) return false;
    const start = relativeParts.length - suffix.length;
    return suffix.every((name, index) => relativeParts[start + index] === name);
  });
}

type FloorView =
  | { readonly kind: 'failed' | 'absent' }
  | { readonly kind: 'checked'; readonly real: string; readonly identity?: string };

export type InstructionFloorProbe = (
  absolute: string,
  includeMissing: boolean,
  commandRoot?: string,
) => FloorView;

function commandParts(path: string, root: string): string[] | undefined {
  const native = sep === '\\' ? path.replaceAll('/', '\\') : path;
  // Node may return a junction target with a Windows namespace prefix.
  for (const candidate of [root, toNamespacedPath(root)]) {
    if (native === candidate) return [];
    const prefix = candidate.endsWith(sep) ? candidate : candidate + sep;
    if (native.startsWith(prefix)) return native.slice(prefix.length).split(sep).filter(Boolean);
  }
  return undefined;
}

/** Inspect a command path without traversing an out-of-scope link, even at an intermediate component. */
function commandRoute(absolute: string, root: string): string | FloorView {
  let current = root;
  const pending = commandParts(absolute, root);
  if (pending === undefined || pending.length > MAX_ROUTE_STEPS) return { kind: 'failed' };
  for (let steps = 0; pending.length > 0; steps += 1) {
    if (steps === MAX_ROUTE_STEPS) return { kind: 'failed' };
    const part = pending.shift();
    if (part === '.') continue;
    if (part === '..') {
      if (current === root) return { kind: 'failed' };
      current = dirname(current);
      continue;
    }
    if (part === undefined) break;
    const next = join(current, part);
    const stat = lstatSync(next, { throwIfNoEntry: false });
    if (stat === undefined) return { kind: 'absent' };
    if (!stat.isSymbolicLink()) {
      if (pending.length > 0 && !stat.isDirectory()) return { kind: 'absent' };
      current = next;
      continue;
    }
    const target = readlinkSync(next);
    if (isAbsolute(target)) {
      const redirected = commandParts(target, root);
      if (redirected === undefined || redirected.length + pending.length > MAX_ROUTE_STEPS)
        return { kind: 'failed' };
      pending.unshift(...redirected);
      current = root;
    } else {
      if (parse(target).root !== '') return { kind: 'failed' };
      const relative = commandParts(`${root}${sep}${target}`, root);
      if (relative === undefined || relative.length + pending.length > MAX_ROUTE_STEPS)
        return { kind: 'failed' };
      pending.unshift(...relative);
    }
  }
  return current;
}

/**
 * The real path a name that does not exist yet would have: its nearest existing ancestor resolved through links, then the names
 * below it, which cannot be links because they do not exist. This is what `write_file` with `createDirs` into a new folder needs.
 * A dangling link, a file where a folder should be, or a path with no existing ancestor within the step bound throws, and the
 * caller reads that as unknown (the floor then names the path).
 */
function resolveMissing(absolute: string): string {
  const missing: string[] = [];
  let current = absolute;
  for (let step = 0; step <= MAX_ROUTE_STEPS; step += 1) {
    if (lstatSync(current, { throwIfNoEntry: false }) !== undefined)
      return join(realpathSync.native(current), ...missing.reverse());
    const parent = dirname(current);
    if (parent === current) break;
    missing.push(basename(current));
    current = parent;
  }
  throw new Error('no existing ancestor');
}

function probe(absolute: string, includeMissing: boolean, commandRoot?: string): FloorView {
  try {
    if (commandRoot !== undefined) {
      const candidate = commandRoute(absolute, commandRoot);
      if (typeof candidate !== 'string') return candidate;
      absolute = candidate;
    }
    const visible = lstatSync(absolute, { bigint: true, throwIfNoEntry: false });
    if (visible === undefined)
      return includeMissing
        ? { kind: 'checked', real: resolveMissing(absolute) }
        : { kind: 'absent' };
    const real = realpathSync.native(absolute);
    if (commandRoot !== undefined && !isWithinFsRoot(commandRoot, real)) return { kind: 'failed' };
    const info =
      real === absolute && !visible.isSymbolicLink() ? visible : lstatSync(real, { bigint: true });
    return { kind: 'checked', real, identity: instructionIdentity(info, real) };
  } catch {
    return { kind: 'failed' };
  }
}

function ensureActive(signal: AbortSignalLike | undefined): void {
  if (signal?.aborted === true)
    throw new DOMException('Instruction path inspection was cancelled.', 'AbortError');
}

function matchingPath(path: string, other: string): boolean {
  return foldedParts(path).join('/') === foldedParts(other).join('/');
}

export interface InstructionWriteFloor {
  readonly namesWrite: (
    request: ToolApprovalRequest,
    live: ToolApprovalLiveContext | undefined,
    signal: AbortSignalLike | undefined,
  ) => boolean;
  readonly namesCommand: (
    argv: readonly string[],
    cwd: string,
    signal: AbortSignalLike | undefined,
  ) => boolean;
}

/** This is an approval floor. Filesystem admission and the eventual write remain in the file host. */
export function createInstructionWriteFloor(options: {
  readonly cwd: string;
  readonly home: string;
  readonly extras: readonly string[];
  readonly discovery: () =>
    | {
        readonly root: WorkRoot | undefined;
        readonly paths: readonly DiscoveredInstructionPath[];
        readonly skillFolders?: readonly string[] | undefined;
        readonly pathsLimited?: boolean;
      }
    | undefined;
  readonly probe?: InstructionFloorProbe;
}): InstructionWriteFloor {
  const inspect = options.probe ?? probe;
  let fallback: WorkRoot | undefined;
  const rootFor = (current: ReturnType<typeof options.discovery>): string | undefined => {
    const candidate = current?.root ?? (fallback ??= resolveWorkRoot(options.cwd, options.home));
    return candidate.via === 'none' ? undefined : candidate.root;
  };

  function matches(absolute: string, root: string | undefined): boolean {
    return namesInstructionPath(absolute, root, options.extras);
  }

  function inspected(
    view: FloorView,
    root: string | undefined,
    current: ReturnType<typeof options.discovery>,
  ): boolean {
    if (view.kind === 'failed') return true;
    if (view.kind !== 'checked') return false;
    return (
      matches(view.real, root) ||
      current?.skillFolders?.some((folder) => isAtOrBelowPolicyRoot(folder, view.real)) === true ||
      current?.paths.some(
        ({ absolutePath, realPath, identity }) =>
          (view.identity !== undefined && view.identity === identity) ||
          matchingPath(view.real, realPath ?? absolutePath),
      ) === true
    );
  }

  return {
    namesWrite: (request, live, signal) => {
      ensureActive(signal);
      const raw = request.unredactedPreview?.path ?? request.preview.path;
      const target = live?.preview.target;
      const names = [
        ...new Set(
          [raw, target, ...(request.targets ?? [])].flatMap((path) =>
            path === undefined ? [] : [resolve(options.cwd, path)],
          ),
        ),
      ];
      const current = options.discovery();
      const root = rootFor(current);
      if (current?.pathsLimited === true) return true;
      if (names.length === 0) return true;
      if (names.some((name) => matches(name, root))) return true;
      for (const name of names) {
        ensureActive(signal);
        const view = inspect(name, true);
        ensureActive(signal);
        if (inspected(view, root, current)) return true;
      }
      return false;
    },
    namesCommand: (argv, cwd, signal) => {
      ensureActive(signal);
      const current = options.discovery();
      const root = rootFor(current);
      const paths = new Set<string>();
      for (const raw of namedCommandPathOperands(argv)) {
        if (current?.pathsLimited === true) return true;
        const path = resolve(cwd, raw);
        if (matches(path, root)) return true;
        if (root !== undefined) {
          const literal = isAbsolute(raw) ? raw : `${cwd}${sep}${raw}`;
          if (!isWithinFsRoot(root, path)) {
            if (commandParts(literal, root)?.includes('..') === true) return true;
            continue;
          }
          if (!isAbsolute(raw) && parse(raw).root !== '') return true;
          // The program receives literal argv. Parent components must be evaluated after links.
          paths.add(literal);
        }
      }
      let remaining = MAX_COMMAND_PROBES;
      for (const path of paths) {
        ensureActive(signal);
        if (remaining-- === 0) return true;
        const view = inspect(path, false, root);
        ensureActive(signal);
        if (inspected(view, root, current)) return true;
      }
      return false;
    },
  };
}
