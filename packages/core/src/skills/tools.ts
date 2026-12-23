import { SKILL_BOUNDS, type AbortSignalLike } from '@relavium/shared';

import { isNotesTool } from '../notes/tools.js';

export const USE_SKILL = 'use_skill';
export const READ_SKILL_FILE = 'read_skill_file';

export const SKILL_UNAVAILABLE = 'That skill is not available.';
export const SKILL_FILE_UNAVAILABLE = 'That file is not available.';
export const SKILL_FILE_TOO_LARGE = `That file is larger than ${SKILL_BOUNDS.helperBytes / 1024} KiB and was not read.`;

export interface SkillToolTurn {
  readonly useSkill?: (name: string | null, signal?: AbortSignalLike) => Promise<string>;
  readonly readSkillFile?: (
    name: string,
    path: string,
    signal?: AbortSignalLike,
  ) => Promise<string>;
}

export interface SkillSessionPort {
  beginTurn(): SkillToolTurn;
}

export function isPrivateContextTool(name: string): boolean {
  return name === USE_SKILL || name === READ_SKILL_FILE || isNotesTool(name);
}

export function skillOpenSummary(result: unknown): string {
  return result === SKILL_UNAVAILABLE ? 'Skill unavailable' : 'Skill opened';
}

export function skillReadSummary(result: unknown): string {
  if (result === SKILL_UNAVAILABLE || result === SKILL_FILE_UNAVAILABLE)
    return 'Skill file unavailable';
  if (result === SKILL_FILE_TOO_LARGE) return 'Skill file too large';
  return 'Skill file read';
}
