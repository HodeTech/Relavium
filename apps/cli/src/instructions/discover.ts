import { createHash } from 'node:crypto';
import { realpathSync, type BigIntStats } from 'node:fs';
import { join, relative, sep } from 'node:path';

import { estimateTextTokens } from '@relavium/llm';
import { foldPathComponent, sanitizeModelBoundText, type ModelBoundResult } from '@relavium/shared';

import { globalConfigDir } from '../config/paths.js';
import type { ResolvedInstructionsConfig } from '../config/resolve.js';
import { workRootChain, type WorkRoot } from '../config/work-root.js';
import {
  inspectInstructionPath,
  inspectProjectJail,
  readCheckedInstruction,
  type CheckedInstructionRoute,
  type InstructionJail,
  type InstructionReadFailure,
  type InstructionRoute,
} from '../permissions/instruction-file-state.js';
import { redactSourceExcerpt } from '../render/sanitize.js';
import { LOCAL_INSTRUCTION_FILE, PROJECT_INSTRUCTION_FILE } from './path-names.js';
import { decodeInstructionText } from './text.js';

export { LOCAL_INSTRUCTION_FILE, PROJECT_INSTRUCTION_FILE } from './path-names.js';

export const INSTRUCTION_LAYERS = [
  'project',
  'local',
  'extra',
  'rules',
  'global',
  'skill',
  'rule',
  'nested',
] as const;
export type InstructionLayer = (typeof INSTRUCTION_LAYERS)[number];
export const GLOBAL_INSTRUCTION_PATH = '~/.relavium/AGENTS.md';
export const GLOBAL_INSTRUCTION_ROOT = '0'.repeat(64);
export const MAX_LEDGER_PATH_LENGTH = 512;
const MAX_SESSION_ESTIMATES = 4_096;

export type InstructionSkipReason =
  | InstructionReadFailure
  | 'by_choice'
  | 'not_approved'
  | 'revoked'
  | 'not_text'
  | 'empty'
  | 'bad_header'
  | 'over_budget'
  | 'off';

export const INSTRUCTION_SKIP_LABEL: Readonly<Record<InstructionSkipReason, string>> = {
  by_choice: 'by choice',
  not_approved: 'not approved (headless)',
  revoked: 'approval withdrawn',
  unreadable: 'unreadable',
  not_regular: 'not a regular file',
  too_large: 'too large',
  not_text: 'not text',
  outside_root: 'outside project',
  empty: 'empty',
  changed_while_reading: 'changed while reading',
  bad_header: 'bad header',
  over_budget: 'no room in the budget',
  off: 'off',
};

interface InstructionLocation {
  readonly layer: InstructionLayer;
  readonly path: string;
  readonly depth: number;
  readonly aliases: readonly string[];
}

export interface InstructionSource extends InstructionLocation {
  readonly kind: 'source';
  /** Bounded, scrubbed path label held with the checked source for request projection. */
  readonly modelLabel: string;
  readonly rootKey: string;
  readonly ledgerPath: string;
  readonly realDigest: string;
  readonly linkTarget: string | undefined;
  readonly bytes: Uint8Array;
  readonly normalizedText: string;
  readonly sha256: string;
  readonly model: ModelBoundResult;
  readonly tokens: number;
  readonly includedFrom?: string;
}

export type InstructionSubject = Pick<
  InstructionSource,
  'path' | 'layer' | 'rootKey' | 'ledgerPath' | 'includedFrom'
>;

export interface SkippedInstruction extends InstructionLocation {
  readonly kind: 'skipped';
  readonly reason: InstructionSkipReason;
}

export interface DiscoveredInstructionPath {
  readonly absolutePath: string;
  readonly realPath?: string;
  readonly identity?: string;
}

export interface DiscoveredInstructions {
  readonly files: readonly (InstructionSource | SkippedInstruction)[];
  /** Every source path we found, independently of consent, dedupe, or budget. */
  readonly paths: readonly DiscoveredInstructionPath[];
  readonly chainCut: boolean;
}

interface Candidate extends Omit<InstructionLocation, 'aliases'> {
  readonly absolutePath: string;
  readonly jail: InstructionJail;
  readonly route: Exclude<InstructionRoute, { kind: 'absent' }>;
}

function relativeLabel(root: string, absolute: string): string {
  return relative(root, absolute).split(sep).join('/');
}

/** Escape control-bearing names losslessly for the on-disk key. The display uses the source path. */
export function instructionLedgerPath(path: string): string {
  return path.replace(/[%\\:\p{Cc}\p{Cf}]/gu, (part) => encodeURIComponent(part));
}

export function instructionIdentity(stat: BigIntStats, canonicalPath: string): string {
  if (stat.ino !== 0n) return `${String(stat.dev)}:${String(stat.ino)}`;
  // The pathname fallback is for Windows stores that do not report a native file ID.
  return process.platform === 'win32'
    ? canonicalPath
        .split(sep)
        .map((component) => foldPathComponent(component))
        .join(sep)
    : canonicalPath;
}

function projectCandidates(
  root: WorkRoot,
  home: string,
  directories: readonly string[],
  extras: readonly string[],
  add: (
    layer: InstructionLayer,
    absolute: string,
    label: string,
    depth: number,
    jail: InstructionJail,
  ) => void,
  nested = false,
): void {
  if (directories.length === 0) return;
  const jail = inspectProjectJail(root.root, home);
  if (jail === undefined) return;
  const names = [
    ['project', PROJECT_INSTRUCTION_FILE],
    ['local', LOCAL_INSTRUCTION_FILE],
    ...extras.map((extra) => ['extra', extra] as const),
  ] as const;
  for (const directory of directories) {
    const prefix = relativeLabel(root.root, directory);
    const depth = prefix === '' ? 0 : prefix.split('/').length;
    for (const [layer, name] of names) {
      const absolute = join(directory, name);
      add(nested ? 'nested' : layer, absolute, relativeLabel(root.root, absolute), depth, jail);
    }
  }
}

export function instructionRouteDigest(route: CheckedInstructionRoute): string {
  return createHash('sha256')
    .update('relavium-instruction-target-v1\0')
    .update(route.linked ? 'link\0' : 'file\0')
    .update(route.real)
    .digest('hex');
}

export function checkedInstructionSource(
  input: {
    readonly location: InstructionLocation;
    readonly route: CheckedInstructionRoute;
    readonly rootKey: string;
    readonly bytes: Uint8Array;
    readonly text: string;
    readonly linkRoot?: string | undefined;
    readonly modelText?: string | undefined;
  },
  modelByHash?: Map<string, { model: ModelBoundResult; tokens: number }>,
  estimates?: Map<string, number>,
): InstructionSource | SkippedInstruction {
  const { location, route, rootKey, bytes, text, linkRoot } = input;
  const { path, layer } = location;
  const keyPath = instructionLedgerPath(path);
  if (keyPath.length > MAX_LEDGER_PATH_LENGTH)
    return { ...location, kind: 'skipped', reason: 'unreadable' };
  if (text.trim() === '') return { ...location, kind: 'skipped', reason: 'empty' };
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  let projection = modelByHash?.get(sha256);
  if (projection === undefined) {
    const model = sanitizeModelBoundText(input.modelText ?? text);
    let tokens = estimates?.get(sha256);
    if (tokens === undefined) {
      tokens = estimateTextTokens(model.text);
      if (estimates !== undefined) {
        if (estimates.size >= MAX_SESSION_ESTIMATES) {
          const oldest = estimates.keys().next().value;
          if (oldest !== undefined) estimates.delete(oldest);
        }
        estimates.set(sha256, tokens);
      }
    }
    projection = { model, tokens };
    modelByHash?.set(sha256, projection);
  }
  const realDigest = instructionRouteDigest(route);
  const label = layer !== 'global' && path.startsWith('~') ? `./${path}` : path;
  const visible = [
    ...sanitizeModelBoundText(redactSourceExcerpt(label), { singleLine: true }).text,
  ];
  return {
    ...location,
    kind: 'source',
    modelLabel: visible.length <= 120 ? visible.join('') : `${visible.slice(0, 119).join('')}…`,
    rootKey,
    ledgerPath: keyPath,
    realDigest,
    linkTarget:
      route.linked && linkRoot !== undefined ? relativeLabel(linkRoot, route.real) : undefined,
    bytes,
    normalizedText: text,
    sha256,
    ...projection,
  };
}

function loadCandidate(
  candidate: Candidate,
  aliases: readonly string[],
  rootKey: string,
  checkedNames: ReadonlyMap<string, CheckedInstructionRoute> | undefined,
  modelByHash: Map<string, { model: ModelBoundResult; tokens: number }>,
  estimates: Map<string, number> | undefined,
): InstructionSource | SkippedInstruction {
  const { route, path, layer, depth, jail } = candidate;
  const location = { path, layer, depth, aliases };
  if (route.kind === 'skipped') return { ...location, ...route };
  if (instructionLedgerPath(path).length > MAX_LEDGER_PATH_LENGTH)
    return { ...location, kind: 'skipped', reason: 'unreadable' };
  const links = route.stat.nlink > 1n ? [...(checkedNames?.values() ?? [])] : [];
  const read = readCheckedInstruction(route, jail, links);
  if (read.kind === 'skipped') return { ...location, ...read };
  const text = decodeInstructionText(read.bytes);
  if (text === undefined) return { ...location, kind: 'skipped', reason: 'not_text' };
  return checkedInstructionSource(
    {
      location,
      route,
      rootKey,
      bytes: read.bytes,
      text,
      linkRoot: jail.kind === 'project' ? jail.root : undefined,
    },
    modelByHash,
    estimates,
  );
}

/** Exact-name discovery in candidate order. A skipped candidate never aborts the other reads. */
export function discoverInstructions(
  root: WorkRoot,
  home: string,
  config: Pick<ResolvedInstructionsConfig, 'extraFiles' | 'loadGlobal'>,
  estimates?: Map<string, number>,
): DiscoveredInstructions {
  const { directories, cut } = workRootChain(root);
  return discoverInDirectories(root, home, config, estimates, directories, cut, false);
}

/** A lazy walk supplies only the checked project directories reached below the startup chain. */
export function discoverNestedInstructions(
  root: WorkRoot,
  home: string,
  directory: string,
  extraFiles: readonly string[],
  readLimit: number,
): DiscoveredInstructions {
  return discoverInDirectories(
    root,
    home,
    { extraFiles, loadGlobal: false },
    undefined,
    [directory],
    false,
    true,
    readLimit,
  );
}

/** Read one known nested source again without walking any nearby directory. */
export function readNestedInstruction(
  root: WorkRoot,
  home: string,
  path: string,
  extraFiles: readonly string[],
  observe?: (path: DiscoveredInstructionPath) => void,
): InstructionSource | undefined {
  if (
    root.via === 'none' ||
    path.split('/').some((part) => part === '' || part === '.' || part === '..')
  )
    return undefined;
  const names = [PROJECT_INSTRUCTION_FILE, LOCAL_INSTRUCTION_FILE, ...extraFiles];
  if (!names.some((name) => path.endsWith('/' + name))) return undefined;
  const jail = inspectProjectJail(root.root, home);
  if (jail === undefined) return undefined;
  const absolutePath = join(root.root, ...path.split('/'));
  const route = inspectInstructionPath(absolutePath, jail);
  if (route.kind !== 'checked') return undefined;
  observe?.({
    absolutePath,
    realPath: route.real,
    identity: instructionIdentity(route.stat, route.real),
  });
  const source = loadCandidate(
    { path, absolutePath, layer: 'nested', depth: path.split('/').length - 1, jail, route },
    [],
    root.key,
    undefined,
    new Map(),
    undefined,
  );
  return source.kind === 'source' ? source : undefined;
}

function discoverInDirectories(
  root: WorkRoot,
  home: string,
  config: Pick<ResolvedInstructionsConfig, 'extraFiles' | 'loadGlobal'>,
  estimates: Map<string, number> | undefined,
  directories: readonly string[],
  cut: boolean,
  nested: boolean,
  readLimit = Number.POSITIVE_INFINITY,
): DiscoveredInstructions {
  const candidates: Candidate[] = [];
  const add = (
    layer: InstructionLayer,
    absolutePath: string,
    path: string,
    depth: number,
    jail: InstructionJail,
  ): void => {
    const route = inspectInstructionPath(absolutePath, jail);
    if (route.kind !== 'absent') candidates.push({ layer, path, depth, absolutePath, jail, route });
  };
  projectCandidates(root, home, directories, config.extraFiles, add, nested);
  if (config.loadGlobal) {
    let operatorDir: string | undefined;
    try {
      operatorDir = globalConfigDir(realpathSync.native(home));
    } catch {
      // No checked home. The project walk has its own boundary and outcomes.
    }
    if (operatorDir !== undefined)
      add('global', join(operatorDir, PROJECT_INSTRUCTION_FILE), GLOBAL_INSTRUCTION_PATH, -1, {
        kind: 'global',
        operatorDir,
      });
  }

  const paths: DiscoveredInstructionPath[] = [];
  const groups = new Map<
    string,
    { names: Map<string, CheckedInstructionRoute>; aliases: string[] }
  >();
  for (const { route, absolutePath, path } of candidates) {
    if (route.kind === 'skipped') {
      paths.push({ absolutePath });
      continue;
    }
    const identity = instructionIdentity(route.stat, route.real);
    paths.push({ absolutePath, realPath: route.real, identity });
    const group = groups.get(identity);
    if (group === undefined)
      groups.set(identity, { names: new Map([[route.real, route]]), aliases: [] });
    else {
      if (!group.names.has(route.real)) group.names.set(route.real, route);
      group.aliases.push(path);
    }
  }

  const files: (InstructionSource | SkippedInstruction)[] = [];
  const seen = new Set<string>();
  const modelByHash = new Map<string, { model: ModelBoundResult; tokens: number }>();
  for (const candidate of candidates) {
    if (files.length >= readLimit) break;
    const { route, layer } = candidate;
    const identity =
      route.kind === 'checked' ? instructionIdentity(route.stat, route.real) : undefined;
    if (identity !== undefined && seen.has(identity)) continue;
    if (identity !== undefined) seen.add(identity);
    const group = identity === undefined ? undefined : groups.get(identity);
    files.push(
      loadCandidate(
        candidate,
        group?.aliases ?? [],
        layer === 'global' ? GLOBAL_INSTRUCTION_ROOT : root.key,
        group?.names,
        modelByHash,
        estimates,
      ),
    );
  }
  return { files, paths, chainCut: cut };
}
