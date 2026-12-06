import type { SkillHeader } from '@relavium/core';

import type { InstructionSource } from '../instructions/discover.js';

import {
  BUILTIN_SKILLS,
  BUILTIN_SKILL_NAMES,
  BUILTIN_SKILL_ROOT,
  type BuiltinSkill,
} from './builtin.js';
import type { ScannedRule, ScannedSkill, SkillsScan } from './scan.js';

type CheckedSkill = Extract<ScannedSkill, { readonly status: 'checked' }>;
type CheckedRule = Extract<ScannedRule, { readonly status: 'checked' }>;

interface SourceVersion {
  readonly rootKey: string;
  readonly ledgerPath: string;
  readonly sha256: string;
  readonly realDigest: string;
}

type SettledSource<T> = Omit<T, 'source' | 'status'> &
  SourceVersion & {
    readonly status: 'available' | 'not_approved';
  };

/**
 * A product-owned skill shipped in the CLI package. It has no file, no consent entry and no ledger source; the
 * pseudo route exists so the active-set rows and `/skills` have a stable identity. `manifest` is the pseudo
 * path the file-backed consumers read as "this entry has a manifest"; `builtin` marks the read branch.
 */
export interface BuiltinSkillEntry {
  readonly name: string;
  readonly scope: 'builtin';
  readonly path: string;
  readonly manifest: string;
  readonly status: 'available';
  readonly header: Extract<SkillHeader, { readonly ok: true }>;
  readonly rootKey: string;
  readonly ledgerPath: string;
  readonly sha256: string;
  readonly realDigest: string;
  readonly builtin: true;
}

export type SkillInventoryEntry = Exclude<ScannedSkill, CheckedSkill> | SettledSource<CheckedSkill>;
export type RuleInventoryEntry = Exclude<ScannedRule, CheckedRule> | SettledSource<CheckedRule>;

function builtinEntry(skill: BuiltinSkill): BuiltinSkillEntry {
  const path = `relavium://skills/${skill.name}/SKILL.md`;
  return {
    name: skill.name,
    scope: 'builtin',
    path,
    manifest: path,
    status: 'available',
    header: skill.header,
    rootKey: BUILTIN_SKILL_ROOT,
    ledgerPath: path,
    sha256: skill.sha256,
    realDigest: skill.realDigest,
    builtin: true,
  };
}

export interface SkillsInventory extends Omit<SkillsScan, 'skills' | 'rules'> {
  readonly skills: readonly SkillInventoryEntry[];
  /** Product-owned skills, separate from the project/global scan (they have no consent entry). */
  readonly builtins: readonly BuiltinSkillEntry[];
  readonly rules: readonly RuleInventoryEntry[];
}

function version(source: InstructionSource): SourceVersion {
  return {
    rootKey: source.rootKey,
    ledgerPath: source.ledgerPath,
    sha256: source.sha256,
    realDigest: source.realDigest,
  };
}

export function settledSkill(entry: CheckedSkill, available: boolean): SettledSource<CheckedSkill> {
  const { source, ...facts } = entry;
  return { ...facts, ...version(source), status: available ? 'available' : 'not_approved' };
}

export function settledRule(entry: CheckedRule, available: boolean): SettledSource<CheckedRule> {
  const { source, ...facts } = entry;
  return { ...facts, ...version(source), status: available ? 'available' : 'not_approved' };
}

/** Keep descriptions and route witnesses, and release the manifest bytes after the consent step. */
export function settleSkillsScan(
  scan: SkillsScan,
  allowed: ReadonlySet<InstructionSource>,
): SkillsInventory {
  return {
    paths: scan.paths,
    skillsLimited: scan.skillsLimited,
    rulesLimited: scan.rulesLimited,
    invalidSkillNames: scan.invalidSkillNames,
    // Scanned skills keep their nearest-first order; product-owned skills are a separate list (no consent
    // entry, no scan budget). A project/global skill with a reserved name is shadowed by the built-in.
    skills: scan.skills.map((entry): SkillInventoryEntry => {
      if (entry.status !== 'checked') return entry;
      if (BUILTIN_SKILL_NAMES.has(entry.name))
        return {
          name: entry.name,
          scope: entry.scope,
          path: entry.path,
          status: 'shadowed',
          nearer: 'builtin',
        };
      return settledSkill(entry, allowed.has(entry.source));
    }),
    builtins: BUILTIN_SKILLS.map(builtinEntry),
    rules: scan.rules.map((entry) => {
      if (entry.status !== 'checked') return entry;
      return settledRule(entry, allowed.has(entry.source));
    }),
  };
}
