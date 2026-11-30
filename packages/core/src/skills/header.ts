import {
  SKILL_BOUNDS,
  SkillNameSchema,
  compileGlob,
  utf8ByteLength,
  type CompiledGlob,
  type GlobError,
} from '@relavium/shared';
import { LineCounter } from 'yaml';
import { z } from 'zod';

import { decodeHardenedYaml } from '../yaml-decode.js';

export type SkillHeaderFault =
  | 'no_frontmatter'
  | 'unclosed_frontmatter'
  | 'bad_yaml'
  | 'not_mapping'
  | 'name_missing'
  | 'name_invalid'
  | 'name_mismatch'
  | 'description_missing'
  | 'description_not_text'
  | 'description_too_long';

export type SkillHeader =
  | {
      readonly ok: true;
      readonly name: string;
      readonly description: string;
      readonly bodyOffset: number;
      readonly ignoredAllowedTools: boolean;
      readonly otherKeys: readonly string[];
    }
  | { readonly ok: false; readonly fault: SkillHeaderFault };

type RuleMode = 'always' | 'manual' | 'scoped';
type LoadedGlob = Extract<CompiledGlob, { readonly ok: true }>;

export type RuleHeader =
  | {
      readonly ok: true;
      readonly mode: RuleMode;
      readonly paths: readonly string[];
      readonly patterns: readonly LoadedGlob[];
      readonly bodyOffset: number;
    }
  | {
      readonly ok: false;
      readonly fault:
        | 'bad_yaml'
        | 'unknown_key'
        | 'paths_not_list'
        | 'too_many_globs'
        | 'glob_too_long'
        | 'too_large';
    }
  | { readonly ok: false; readonly fault: 'bad_glob'; readonly reason: GlobError };

type Frontmatter =
  | { readonly kind: 'present'; readonly yaml: string; readonly bodyOffset: number }
  | { readonly kind: 'absent' | 'unclosed' };

function lineEnd(text: string, start: number): number {
  const newline = text.indexOf('\n', start);
  return newline < 0 ? text.length : newline + 1;
}

function frontmatter(text: string, byteLimit: number): Frontmatter {
  const bom = text.startsWith('\uFEFF') ? 1 : 0;
  const first = lineEnd(text, bom);
  if (first - bom > 5 || text.slice(bom, first).replace(/\r?\n$/u, '') !== '---')
    return { kind: 'absent' };

  let used = utf8ByteLength(text.slice(0, first));
  for (let at = first; at < text.length; ) {
    const end = lineEnd(text, at);
    if (end - at > byteLimit - used) break;
    const line = text.slice(at, end);
    used += utf8ByteLength(line);
    if (used > byteLimit) break;
    if (line === '---\n' || line === '---\r\n' || line === '---')
      return { kind: 'present', yaml: text.slice(first, at), bodyOffset: end };
    at = end;
  }
  return { kind: 'unclosed' };
}

type Mapping =
  | { readonly ok: true; readonly record: Readonly<Record<string, unknown>> }
  | { readonly ok: false; readonly fault: 'bad_yaml' | 'not_mapping' };

function isMapping(value: unknown): value is Readonly<Record<string, unknown>> {
  return (
    typeof value === 'object' && value !== null && Object.getPrototypeOf(value) === Object.prototype
  );
}

function readMapping(text: string): Mapping {
  try {
    const result = decodeHardenedYaml(text, new LineCounter());
    if (!isMapping(result)) return { ok: false, fault: 'not_mapping' };
    if (Object.hasOwn(result, '<<')) return { ok: false, fault: 'bad_yaml' };
    return { ok: true, record: result };
  } catch {
    return { ok: false, fault: 'bad_yaml' };
  }
}

/** Parse only the bounded header. The caller keeps the checked bytes and chooses when to open the body. */
export function parseSkillHeader(text: string, folderName: string): SkillHeader {
  const header = frontmatter(text, SKILL_BOUNDS.headerBytes);
  if (header.kind !== 'present')
    return {
      ok: false,
      fault: header.kind === 'unclosed' ? 'unclosed_frontmatter' : 'no_frontmatter',
    };
  const mapping = readMapping(header.yaml);
  if (!mapping.ok) return mapping;
  const { record } = mapping;
  if (!Object.hasOwn(record, 'name')) return { ok: false, fault: 'name_missing' };
  const name = SkillNameSchema.safeParse(record['name']);
  if (!name.success) return { ok: false, fault: 'name_invalid' };
  if (name.data !== folderName) return { ok: false, fault: 'name_mismatch' };
  if (!Object.hasOwn(record, 'description')) return { ok: false, fault: 'description_missing' };
  const rawDescription = record['description'];
  if (typeof rawDescription !== 'string') return { ok: false, fault: 'description_not_text' };
  const description = rawDescription.replace(/\s+/gu, ' ').trim();
  if (description === '') return { ok: false, fault: 'description_missing' };
  if (Array.from(description).length > SKILL_BOUNDS.descriptionPoints)
    return { ok: false, fault: 'description_too_long' };
  return {
    ok: true,
    name: name.data,
    description,
    bodyOffset: header.bodyOffset,
    ignoredAllowedTools: Object.hasOwn(record, 'allowed-tools'),
    otherKeys: Object.keys(record).filter(
      (key) => key !== 'name' && key !== 'description' && key !== 'allowed-tools',
    ),
  };
}

const Paths = z.array(z.string());

export function parseRuleHeader(text: string): RuleHeader {
  if (utf8ByteLength(text) > SKILL_BOUNDS.ruleBytes) return { ok: false, fault: 'too_large' };
  const header = frontmatter(text, SKILL_BOUNDS.ruleBytes);
  if (header.kind === 'absent')
    return {
      ok: true,
      mode: 'always',
      paths: [],
      patterns: [],
      bodyOffset: text.startsWith('\uFEFF') ? 1 : 0,
    };
  if (header.kind !== 'present') return { ok: false, fault: 'bad_yaml' };
  const mapping = readMapping(header.yaml);
  if (!mapping.ok) return { ok: false, fault: 'bad_yaml' };
  if (Object.keys(mapping.record).some((key) => key !== 'paths'))
    return { ok: false, fault: 'unknown_key' };
  if (!Object.hasOwn(mapping.record, 'paths'))
    return { ok: true, mode: 'always', paths: [], patterns: [], bodyOffset: header.bodyOffset };

  const paths = Paths.safeParse(mapping.record['paths']);
  if (!paths.success) return { ok: false, fault: 'paths_not_list' };
  if (paths.data.length > SKILL_BOUNDS.patternsPerRule)
    return { ok: false, fault: 'too_many_globs' };
  const patterns: LoadedGlob[] = [];
  for (const pattern of paths.data) {
    const glob = compileGlob(pattern);
    if (!glob.ok) {
      if (glob.error === 'length' && pattern !== '') return { ok: false, fault: 'glob_too_long' };
      return { ok: false, fault: 'bad_glob', reason: glob.error };
    }
    patterns.push(glob);
  }
  return {
    ok: true,
    mode: patterns.length === 0 ? 'manual' : 'scoped',
    paths: paths.data,
    patterns,
    bodyOffset: header.bodyOffset,
  };
}
