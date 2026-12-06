import { createHash } from 'node:crypto';
import { opendirSync } from 'node:fs';
import { join, sep } from 'node:path';

import { SKILL_FILE_TOO_LARGE, SKILL_FILE_UNAVAILABLE, SKILL_UNAVAILABLE } from '@relavium/core';
import {
  SKILL_BOUNDS,
  byCodeUnit,
  foldPathComponent,
  sanitizeModelBoundText,
} from '@relavium/shared';

import { isProtectedPath, isSensitiveReadPath } from '../engine/tool-host/fs.js';
import { instructionRouteDigest } from '../instructions/discover.js';
import { decodeInstructionBytes, normalizeInstructionText } from '../instructions/text.js';
import {
  inspectInstructionPath,
  inspectSkillFolder,
  readCheckedInstruction,
  recheckSkillFolder,
} from '../permissions/instruction-file-state.js';

import { builtinSkill } from './builtin.js';
import type { BuiltinSkillEntry, RuleInventoryEntry, SkillInventoryEntry } from './inventory.js';

export type CheckedSkillEntry = Extract<SkillInventoryEntry, { readonly manifest: string }>;
/** A skill whose body/helpers can be opened: file-backed or product-owned. */
export type SkillEntry = CheckedSkillEntry | BuiltinSkillEntry;
export type CheckedRuleEntry = Extract<RuleInventoryEntry, { readonly file: string }>;

const deviceName = /^(?:con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?:\.|$)/u;

function helperSegments(path: string): readonly string[] | undefined {
  if (
    path.length === 0 ||
    path.length > 2 * SKILL_BOUNDS.helperPathPoints ||
    [...path].length > SKILL_BOUNDS.helperPathPoints ||
    /[\p{Cc}\\:*?"<>|]/u.test(path) ||
    path !== path.normalize('NFC')
  )
    return undefined;
  const segments = path.split('/');
  if (
    segments.some((segment) => {
      const folded = foldPathComponent(segment);
      return (
        folded === '' ||
        segment.endsWith('.') ||
        segment.endsWith(' ') ||
        deviceName.test(folded) ||
        Buffer.byteLength(folded) > 128
      );
    })
  )
    return undefined;
  return segments;
}

function isSkillFilePath(path: string): boolean {
  return !isProtectedPath(path) && !isSensitiveReadPath(path);
}

/** Revalidate the admitted bytes, canonical routing and the checked directory before use. */
export function loadSkillBody(entry: SkillEntry): string | undefined {
  if ('builtin' in entry) {
    const skill = builtinSkill(entry.name);
    return skill === undefined || skill.sha256 !== entry.sha256
      ? undefined
      : normalizeInstructionText(skill.manifest.slice(skill.header.bodyOffset));
  }
  if (entry.status !== 'available' || !recheckSkillFolder(entry.folder, entry.jail)) return;
  const route = inspectInstructionPath(entry.manifest, entry.jail);
  if (
    route.kind !== 'checked' ||
    !isSkillFilePath(route.path) ||
    !isSkillFilePath(route.real) ||
    instructionRouteDigest(route) !== entry.realDigest
  )
    return;
  const read = readCheckedInstruction(route, entry.jail, [], SKILL_BOUNDS.manifestBytes);
  if (
    read.kind !== 'bytes' ||
    createHash('sha256').update(read.bytes).digest('hex') !== entry.sha256 ||
    !recheckSkillFolder(entry.folder, entry.jail)
  )
    return;
  const text = decodeInstructionBytes(read.bytes);
  if (text === undefined) return;
  return normalizeInstructionText(text.slice(entry.header.bodyOffset));
}

export function loadRuleBody(entry: CheckedRuleEntry): string | undefined {
  if (entry.status !== 'available') return;
  const route = inspectInstructionPath(entry.file, entry.jail);
  if (route.kind !== 'checked' || instructionRouteDigest(route) !== entry.realDigest) return;
  const read = readCheckedInstruction(route, entry.jail, [], SKILL_BOUNDS.ruleBytes);
  if (
    read.kind !== 'bytes' ||
    createHash('sha256').update(read.bytes).digest('hex') !== entry.sha256
  )
    return;
  const text = decodeInstructionBytes(read.bytes);
  return text === undefined
    ? undefined
    : normalizeInstructionText(text.slice(entry.header.bodyOffset));
}

function checkHelperRoute(entry: CheckedSkillEntry, path: string) {
  const segments = helperSegments(path);
  if (segments === undefined || !isSkillFilePath(path)) return;
  const lexical = join(entry.folder.lexical, ...segments);
  const route = inspectInstructionPath(lexical, entry.jail);
  if (
    route.kind !== 'checked' ||
    route.stat.nlink !== 1n ||
    !route.real.startsWith(entry.folder.path + sep) ||
    !isSkillFilePath(route.path) ||
    !isSkillFilePath(route.real)
  )
    return;
  // Detect a spelling alias in the resolved path. Opening a permitted link is still
  // subject to the same two directory boundaries and the descriptor identity check.
  if (!route.linked && route.real !== join(entry.folder.path, ...segments)) return;
  return route;
}

export function readSkillHelper(entry: SkillEntry, path: string): string {
  if ('builtin' in entry) {
    if (helperSegments(path) === undefined) return SKILL_FILE_UNAVAILABLE;
    const skill = builtinSkill(entry.name);
    const text =
      skill !== undefined && Object.hasOwn(skill.helpers, path) ? skill.helpers[path] : undefined;
    return text === undefined
      ? SKILL_FILE_UNAVAILABLE
      : sanitizeModelBoundText(normalizeInstructionText(text)).text;
  }
  if (loadSkillBody(entry) === undefined) return SKILL_UNAVAILABLE;
  const route = checkHelperRoute(entry, path);
  if (route === undefined || !recheckSkillFolder(entry.folder, entry.jail))
    return SKILL_FILE_UNAVAILABLE;
  const read = readCheckedInstruction(route, entry.jail, [], SKILL_BOUNDS.helperBytes);
  if (!recheckSkillFolder(entry.folder, entry.jail)) return SKILL_FILE_UNAVAILABLE;
  if (read.kind === 'skipped')
    return read.reason === 'too_large' ? SKILL_FILE_TOO_LARGE : SKILL_FILE_UNAVAILABLE;
  const text = decodeInstructionBytes(read.bytes);
  return text === undefined
    ? SKILL_FILE_UNAVAILABLE
    : sanitizeModelBoundText(normalizeInstructionText(text)).text;
}

/** Discover helper labels on demand. A huge directory cannot turn an open into an unbounded walk. */
export function listSkillFiles(entry: SkillEntry): readonly {
  readonly path: string;
  readonly script: boolean;
}[] {
  if ('builtin' in entry) {
    const skill = builtinSkill(entry.name);
    return skill === undefined
      ? []
      : Object.keys(skill.helpers)
          .sort(byCodeUnit)
          .map((path) => ({ path, script: false }));
  }
  if (!recheckSkillFolder(entry.folder, entry.jail)) return [];
  const queue = [''];
  const files: { path: string; script: boolean }[] = [];
  let visited = 0;
  for (const directory of queue) {
    if (visited >= 256 || files.length >= SKILL_BOUNDS.helperNames) break;
    try {
      const path = join(entry.folder.path, directory);
      if (inspectSkillFolder(path, entry.jail)?.path !== path) continue;
      const dir = opendirSync(path);
      try {
        while (visited < 256 && files.length < SKILL_BOUNDS.helperNames) {
          const child = dir.readSync();
          if (child === null) break;
          visited++;
          const path = directory === '' ? child.name : directory + '/' + child.name;
          if (path === 'SKILL.md' || helperSegments(path) === undefined || !isSkillFilePath(path))
            continue;
          if (child.isDirectory()) {
            queue.push(path);
            continue;
          }
          const route = checkHelperRoute(entry, path);
          if (route !== undefined)
            files.push({
              path,
              script: path.split('/')[0] === 'scripts' || (route.stat.mode & 0o111n) !== 0n,
            });
        }
      } finally {
        dir.closeSync();
      }
    } catch {
      // Only successfully checked names are useful. A disappearing entry adds nothing.
    }
  }
  return recheckSkillFolder(entry.folder, entry.jail)
    ? files.sort((a, b) => byCodeUnit(a.path, b.path))
    : [];
}
