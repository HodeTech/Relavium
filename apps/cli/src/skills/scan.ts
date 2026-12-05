import { lstatSync, opendirSync, realpathSync, type Dirent } from 'node:fs';
import { dirname, join, relative, sep } from 'node:path';

import {
  parseRuleHeader,
  parseSkillHeader,
  type RuleHeader,
  type SkillHeader,
} from '@relavium/core';
import { SKILL_BOUNDS, SkillNameSchema } from '@relavium/shared';

import { workRootChain, type WorkRoot } from '../config/work-root.js';
import { isProtectedPath, isSensitiveReadPath } from '../engine/tool-host/fs.js';
import {
  checkedInstructionSource,
  instructionIdentity,
  type DiscoveredInstructionPath,
  GLOBAL_INSTRUCTION_ROOT,
  type InstructionSkipReason,
  type InstructionSource,
} from '../instructions/discover.js';
import { decodeInstructionBytes, normalizeInstructionText } from '../instructions/text.js';
import {
  inspectGlobalSkillsJail,
  inspectInstructionPath,
  inspectProjectJail,
  inspectRulesJail,
  inspectSkillFolder,
  readCheckedInstruction,
  recheckSkillFolder,
  type CheckedInstructionRoute,
  type InstructionJail,
  type SkillFolderWitness,
} from '../permissions/instruction-file-state.js';

type Scope = 'project' | 'global';
type ReadReason = InstructionSkipReason | 'scan_limit';

interface SkillLocation {
  readonly name: string;
  readonly scope: Scope;
  readonly path: string;
}

export type ScannedSkill = SkillLocation &
  (
    | {
        readonly status: 'checked';
        readonly source: InstructionSource;
        readonly header: Extract<SkillHeader, { readonly ok: true }>;
        readonly folder: SkillFolderWitness;
        readonly manifest: string;
        readonly jail: InstructionJail;
      }
    | { readonly status: 'shadowed'; readonly nearer: string }
    | {
        readonly status: 'skipped';
        readonly reason: ReadReason;
        readonly fault?: Extract<SkillHeader, { readonly ok: false }>['fault'];
      }
  );

export type ScannedRule = { readonly path: string } & (
  | {
      readonly status: 'checked';
      readonly source: InstructionSource;
      readonly header: Extract<RuleHeader, { readonly ok: true }>;
      readonly file: string;
      readonly jail: InstructionJail;
    }
  | {
      readonly status: 'skipped';
      readonly reason: ReadReason;
      readonly fault?: Extract<RuleHeader, { readonly ok: false }>;
    }
);

export interface SkillsScan {
  readonly skills: readonly ScannedSkill[];
  readonly rules: readonly ScannedRule[];
  readonly skillsLimited: boolean;
  readonly rulesLimited: boolean;
  readonly invalidSkillNames: number;
  readonly paths: readonly DiscoveredInstructionPath[];
}

function within(root: string, path: string): boolean {
  return path === root || path.startsWith(root.endsWith(sep) ? root : root + sep);
}

function labelFrom(root: string, path: string): string {
  return relative(root, path).split(sep).join('/');
}

function listCheckedDirectory(
  path: string,
  admits: (real: string) => boolean,
  limit: number,
): { readonly entries: readonly Dirent[]; readonly limited: boolean } {
  try {
    const lexical = lstatSync(path, { bigint: true, throwIfNoEntry: false });
    if (lexical === undefined) return { entries: [], limited: false };
    const real = realpathSync.native(path);
    if (!admits(real)) return { entries: [], limited: true };
    const start = lstatSync(real, { bigint: true });
    if (!start.isDirectory()) return { entries: [], limited: false };
    const open = opendirSync(real);
    try {
      const entries: Dirent[] = [];
      while (entries.length < limit) {
        const next = open.readSync();
        if (next === null) break;
        entries.push(next);
      }
      const end = lstatSync(real, { bigint: true });
      if (
        realpathSync.native(path) !== real ||
        end.dev !== start.dev ||
        end.ino !== start.ino ||
        end.ctimeNs !== start.ctimeNs ||
        !end.isDirectory()
      )
        return { entries: [], limited: true };
      entries.sort(({ name: a }, { name: b }) => (a < b ? -1 : a > b ? 1 : 0));
      return { entries, limited: entries.length === limit };
    } finally {
      open.closeSync();
    }
  } catch {
    return { entries: [], limited: true };
  }
}

function readCandidate(
  route: CheckedInstructionRoute,
  jail: InstructionJail,
  fileLimit: number,
  budget: { bytes: number },
) {
  if (route.stat.size > fileLimit) return { kind: 'skipped', reason: 'too_large' } as const;
  // Charge the descriptor's extra growth probe even if a changing source fails its final identity check.
  const reservation = Number(route.stat.size) + 1;
  if (reservation > budget.bytes) return { kind: 'skipped', reason: 'scan_limit' } as const;
  budget.bytes -= reservation;
  const read = readCheckedInstruction(route, jail, [], fileLimit);
  if (read.kind === 'skipped') return read;
  const text = decodeInstructionBytes(read.bytes);
  return text === undefined
    ? ({ kind: 'skipped', reason: 'not_text' } as const)
    : ({ kind: 'text', text, bytes: read.bytes } as const);
}

/** Read bounds are local to a scan. Only these held candidates can enter the consent check. */
export function scanSkills(work: WorkRoot, home: string): SkillsScan {
  const chain = workRootChain(work).directories;
  const project = chain.length === 0 ? undefined : inspectProjectJail(work.root, home);
  const global = inspectGlobalSkillsJail(home);
  const skillRoots: {
    readonly scope: Scope;
    readonly directory: string;
    readonly depth: number;
    readonly jail: InstructionJail;
  }[] = [];
  if (project !== undefined) {
    for (const directory of [...chain].reverse()) {
      const path = labelFrom(work.root, directory);
      skillRoots.push({
        scope: 'project',
        directory: join(directory, '.agents', 'skills'),
        depth: path === '' ? 0 : path.split('/').length,
        jail: project,
      });
    }
  }
  if (global !== undefined)
    skillRoots.push({ scope: 'global', directory: global.root, depth: 0, jail: global });

  const skills: ScannedSkill[] = [];
  const paths: DiscoveredInstructionPath[] = [];
  const nearest = new Map<string, string>();
  const skillBudget = { bytes: SKILL_BOUNDS.manifestScanBytes };
  let namesLeft: number = SKILL_BOUNDS.visitedNames;
  let invalidSkillNames = 0;
  let skillsLimited = false;
  for (const { scope, directory, depth, jail } of skillRoots) {
    if (namesLeft === 0 || skills.length >= SKILL_BOUNDS.manifests) {
      skillsLimited = true;
      break;
    }
    const boundary = scope === 'global' ? directory : work.root;
    const listed = listCheckedDirectory(
      directory,
      (real) => within(boundary, real) && !isProtectedPath(real),
      Math.min(SKILL_BOUNDS.namesPerRoot, namesLeft),
    );
    namesLeft -= listed.entries.length;
    for (const entry of listed.entries) {
      if (!entry.isDirectory() && !entry.isSymbolicLink()) continue;
      const name = SkillNameSchema.safeParse(entry.name);
      if (!name.success) {
        invalidSkillNames++;
        continue;
      }
      if (skills.length >= SKILL_BOUNDS.manifests) {
        skillsLimited = true;
        break;
      }
      const manifest = join(directory, name.data, 'SKILL.md');
      const route = inspectInstructionPath(manifest, jail);
      if (route.kind === 'absent') continue;
      paths.push(
        route.kind === 'checked'
          ? {
              absolutePath: manifest,
              realPath: route.real,
              identity: instructionIdentity(route.stat, route.real),
            }
          : { absolutePath: manifest },
      );
      const path =
        scope === 'global'
          ? `~/.agents/skills/${name.data}/SKILL.md`
          : labelFrom(work.root, manifest);
      const location = { name: name.data, scope, path };
      const winner = nearest.get(name.data);
      if (winner !== undefined) {
        skills.push({ ...location, status: 'shadowed', nearer: winner });
        continue;
      }
      nearest.set(name.data, path);
      if (route.kind === 'skipped') {
        skills.push({ ...location, status: 'skipped', reason: route.reason });
        continue;
      }
      const folder = inspectSkillFolder(dirname(manifest), jail);
      if (
        folder === undefined ||
        isSensitiveReadPath(route.real) ||
        isSensitiveReadPath(route.path)
      ) {
        skills.push({ ...location, status: 'skipped', reason: 'outside_root' });
        continue;
      }
      const read = readCandidate(route, jail, SKILL_BOUNDS.manifestBytes, skillBudget);
      if (read.kind === 'skipped') {
        skills.push({ ...location, status: 'skipped', reason: read.reason });
        if (read.reason === 'scan_limit') {
          skillsLimited = true;
          break;
        }
        continue;
      }
      if (!recheckSkillFolder(folder, jail)) {
        skills.push({ ...location, status: 'skipped', reason: 'changed_while_reading' });
        continue;
      }
      const header = parseSkillHeader(read.text, name.data);
      if (!header.ok) {
        skills.push({ ...location, status: 'skipped', reason: 'bad_header', fault: header.fault });
        continue;
      }
      const source = checkedInstructionSource({
        location: { layer: scope === 'global' ? 'global' : 'skill', path, depth, aliases: [] },
        route,
        rootKey: scope === 'global' ? GLOBAL_INSTRUCTION_ROOT : work.key,
        bytes: read.bytes,
        text: normalizeInstructionText(read.text),
        linkRoot: boundary,
      });
      if (source.kind === 'skipped') {
        skills.push({ ...location, status: 'skipped', reason: source.reason });
        continue;
      }
      skills.push({
        ...location,
        status: 'checked',
        source,
        header,
        folder,
        manifest,
        jail,
      });
    }
    if (skillsLimited || listed.limited) {
      skillsLimited = true;
      break;
    }
  }

  const rules: ScannedRule[] = [];
  const ruleBudget = { bytes: SKILL_BOUNDS.ruleScanBytes };
  let rulesLimited = false;
  if (project !== undefined) {
    for (const [depth, directory] of chain.entries()) {
      if (namesLeft === 0 || ruleBudget.bytes === 0) {
        rulesLimited = true;
        break;
      }
      const jail = inspectRulesJail(project, directory);
      if (jail === undefined) continue;
      const listed = listCheckedDirectory(
        jail.root,
        (real) => real === jail.root,
        Math.min(SKILL_BOUNDS.namesPerRoot, namesLeft),
      );
      namesLeft -= listed.entries.length;
      rulesLimited ||= listed.limited;
      const files = listed.entries.filter((entry) => entry.name.endsWith('.md'));
      rulesLimited ||= files.length > SKILL_BOUNDS.rulesPerRoot;
      for (const entry of files.slice(0, SKILL_BOUNDS.rulesPerRoot)) {
        const file = join(jail.root, entry.name);
        const path = labelFrom(work.root, file);
        const route = inspectInstructionPath(file, jail);
        if (route.kind !== 'checked') {
          rules.push({
            status: 'skipped',
            path,
            reason: route.kind === 'absent' ? 'unreadable' : route.reason,
          });
          continue;
        }
        const read = readCandidate(route, jail, SKILL_BOUNDS.ruleBytes, ruleBudget);
        if (read.kind === 'skipped') {
          rules.push({ status: 'skipped', path, reason: read.reason });
          rulesLimited ||= read.reason === 'scan_limit';
          continue;
        }
        const header = parseRuleHeader(read.text);
        if (!header.ok) {
          rules.push({ status: 'skipped', path, reason: 'bad_header', fault: header });
          continue;
        }
        const source = checkedInstructionSource({
          location: {
            layer: header.mode === 'always' ? 'rules' : 'rule',
            path,
            depth,
            aliases: [],
          },
          route,
          rootKey: work.key,
          bytes: read.bytes,
          text: normalizeInstructionText(read.text),
          modelText: read.text.slice(header.bodyOffset).replaceAll('\r\n', '\n'),
        });
        if (source.kind === 'skipped') {
          rules.push({ status: 'skipped', path, reason: source.reason });
          continue;
        }
        rules.push({ status: 'checked', path, source, header, file, jail });
      }
    }
  }
  return { skills, rules, skillsLimited, rulesLimited, invalidSkillNames, paths };
}
