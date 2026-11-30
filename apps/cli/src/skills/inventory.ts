import type { InstructionSource } from '../instructions/discover.js';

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

export type SkillInventoryEntry = Exclude<ScannedSkill, CheckedSkill> | SettledSource<CheckedSkill>;
export type RuleInventoryEntry = Exclude<ScannedRule, CheckedRule> | SettledSource<CheckedRule>;

export interface SkillsInventory extends Omit<SkillsScan, 'skills' | 'rules'> {
  readonly skills: readonly SkillInventoryEntry[];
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
    skills: scan.skills.map((entry) => {
      if (entry.status !== 'checked') return entry;
      return settledSkill(entry, allowed.has(entry.source));
    }),
    rules: scan.rules.map((entry) => {
      if (entry.status !== 'checked') return entry;
      return settledRule(entry, allowed.has(entry.source));
    }),
  };
}
