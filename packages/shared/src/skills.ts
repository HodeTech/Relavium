import { z } from 'zod';

export const SKILL_DEFAULTS = Object.freeze({ enabled: true, catalogTokens: 0 });

export const SKILL_BOUNDS = Object.freeze({
  namePoints: 64,
  descriptionPoints: 1_024,
  headerBytes: 8_192,
  manifestBytes: 128 * 1_024,
  helperBytes: 128 * 1_024,
  helperPathPoints: 256,
  helperNames: 30,
  manifests: 200,
  manifestScanBytes: 16 * 1_024 * 1_024,
  visitedNames: 8_192,
  namesPerRoot: 1_000,
  rulesPerRoot: 50,
  ruleBytes: 256 * 1_024,
  ruleScanBytes: 16 * 1_024 * 1_024,
  patternsPerRule: 16,
  activeItems: 32,
  activeRules: 16,
  usesPerTurn: 4,
  nestedDirectories: 16,
  touchWork: 1_000_000,
  includeDepth: 3,
  includesPerSource: 8,
  includeTargets: 64,
  includeBytes: 64 * 1_024,
  includeScanBytes: 4 * 1_024 * 1_024,
});

export const SkillNameSchema = z
  .string()
  .min(1)
  .max(SKILL_BOUNDS.namePoints)
  .regex(/^[a-z0-9-]+$/u);

export const OperatorSkillsSchema = z
  .object({
    enabled: z.boolean().optional(),
    catalog_tokens: z.union([z.literal(0), z.number().int().min(200).max(8_000)]).optional(),
  })
  .strict();
