import { lstatSync, realpathSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';

import { estimateTextTokens } from '@relavium/llm';
import { sanitizeModelBoundText, SKILL_BOUNDS } from '@relavium/shared';

import type { WorkRoot } from '../config/work-root.js';
import { isProtectedPath, isSensitiveReadPath } from '../engine/tool-host/fs.js';
import {
  inspectGlobalIncludeJail,
  inspectInstructionPath,
  inspectProjectJail,
  readCheckedInstruction,
  recheckSkillFolder,
  type InstructionJail,
} from '../permissions/instruction-file-state.js';
import type { CheckedSkillEntry } from '../skills/files.js';

import {
  checkedInstructionSource,
  instructionIdentity,
  type DiscoveredInstructionPath,
  type InstructionSource,
} from './discover.js';
import { decodeInstructionText } from './text.js';

type Reason =
  | 'not found'
  | 'too large'
  | 'too deep'
  | 'cycle or duplicate'
  | 'outside the project'
  | 'too many includes'
  | 'not text'
  | 'not approved';

interface Boundary {
  readonly root: string;
  readonly labelFrom: string;
  readonly homeRelative: boolean;
  readonly file: string;
  readonly jail: InstructionJail;
}

interface Directive {
  readonly line: number;
  readonly target: string;
}

export type IncludeParent = Pick<InstructionSource, 'path' | 'layer' | 'rootKey' | 'depth'>;

interface IncludeTree<T extends IncludeParent = IncludeParent> {
  readonly source: T;
  readonly lines: readonly string[];
  readonly includes: ReadonlyMap<number, IncludeTree<InstructionSource> | Reason>;
}

export interface IncludeBudget {
  targets: number;
  bytes: number;
  readonly visited: Set<string>;
  readonly paths: DiscoveredInstructionPath[];
}

export const newIncludeBudget = (): IncludeBudget => ({
  targets: SKILL_BOUNDS.includeTargets,
  bytes: SKILL_BOUNDS.includeScanBytes,
  visited: new Set(),
  paths: [],
});

function enclosed(root: string, candidate: string): boolean {
  return candidate.startsWith(root + sep);
}

function directives(lines: readonly string[]): Directive[] {
  let fence: string | undefined;
  const found: Directive[] = [];
  for (const [line, text] of lines.entries()) {
    const mark = /^ {0,3}(`{3,}|~{3,})(.*)$/u.exec(text);
    if (mark !== null) {
      const token = mark[1] ?? '';
      const tail = mark[2] ?? '';
      if (fence === undefined && (token[0] === '~' || !tail.includes('`'))) fence = token;
      else if (
        fence !== undefined &&
        token[0] === fence[0] &&
        token.length >= fence.length &&
        tail.trim() === ''
      )
        fence = undefined;
      continue;
    }
    if (fence === undefined && text.startsWith('@include '))
      found.push({ line, target: text.slice(9).trim() });
  }
  return found;
}

function boundary(
  source: IncludeParent,
  work: WorkRoot,
  home: string,
  skill: CheckedSkillEntry | undefined,
): Boundary | undefined {
  if (skill !== undefined) {
    if (!recheckSkillFolder(skill.folder, skill.jail)) return;
    const global = skill.scope === 'global';
    if (global && skill.jail.kind !== 'global_skills') return undefined;
    return {
      root: skill.folder.path,
      labelFrom:
        skill.jail.kind === 'global_skills' ? dirname(dirname(skill.jail.root)) : work.root,
      homeRelative: global,
      file: skill.manifest,
      jail: skill.jail,
    };
  }
  if (source.layer === 'global') {
    const jail = inspectGlobalIncludeJail(home);
    if (jail === undefined) return;
    return {
      root: jail.root,
      labelFrom: jail.root,
      homeRelative: true,
      file: join(jail.root, source.path.slice(2)),
      jail,
    };
  }
  if (work.via === 'none') return;
  const jail = inspectProjectJail(work.root, home);
  if (jail !== undefined)
    return {
      root: work.root,
      labelFrom: work.root,
      homeRelative: false,
      file: join(work.root, source.path),
      jail,
    };
  return undefined;
}

function localLabel(route: Boundary, path: string): string {
  return (route.homeRelative ? '~/' : '') + relative(route.labelFrom, path).split(sep).join('/');
}

function includePath(rule: Boundary, from: string, target: string): string | undefined {
  if (
    target === '' ||
    target.length > 512 ||
    isAbsolute(target) ||
    /[\\:\p{Cc}\p{Cf}]/u.test(target) ||
    !/\.(?:md|markdown|txt)$/iu.test(target)
  )
    return;
  const path = resolve(dirname(from), target);
  // A lexical skill folder can be an admitted link. Check the canonical target against its pinned tree below.
  if (!enclosed(rule.root, path) && !enclosed(dirname(rule.file), path)) return;
  if (!isProtectedPath(path) && !isSensitiveReadPath(path)) return path;
  return undefined;
}

/** Find include edges from one checked source. Child bytes are held only while admitting the set. */
export function discoverIncludes(
  source: IncludeParent,
  body: string,
  work: WorkRoot,
  home: string,
  budget: IncludeBudget,
  skill?: CheckedSkillEntry,
): IncludeTree | undefined {
  if (!body.includes('@include ')) return;
  const rule = boundary(source, work, home, skill);
  const seen = budget.visited;
  if (rule !== undefined) {
    try {
      const real = realpathSync.native(rule.file);
      const stat = lstatSync(real, { bigint: true });
      seen.add(instructionIdentity(stat, real));
    } catch {
      // A vanished parent cannot authorize a new edge.
      return undefined;
    }
  }
  let rest: number = SKILL_BOUNDS.includesPerSource;
  const walk = <T extends IncludeParent>(
    current: T,
    text: string,
    file: string,
    depth: number,
  ): IncludeTree<T> => {
    const lines = text.split('\n');
    const includes = new Map<number, IncludeTree<InstructionSource> | Reason>();
    for (const directive of directives(lines)) {
      const next = read(current, file, directive.target, depth);
      includes.set(directive.line, next);
    }
    return { source: current, lines, includes };
  };
  function read(
    current: IncludeParent,
    from: string,
    target: string,
    depth: number,
  ): IncludeTree<InstructionSource> | Reason {
    if (depth >= SKILL_BOUNDS.includeDepth) return 'too deep';
    if (rest === 0 || budget.targets === 0) return 'too many includes';
    rest--;
    budget.targets--;
    if (rule === undefined) return 'outside the project';
    const path = includePath(rule, from, target);
    if (path === undefined) return 'outside the project';
    const checked = inspectInstructionPath(path, rule.jail);
    if (checked.kind === 'absent') return 'not found';
    if (
      checked.kind !== 'checked' ||
      checked.stat.nlink !== 1n ||
      !enclosed(rule.root, checked.real) ||
      isSensitiveReadPath(checked.real) ||
      isProtectedPath(checked.real)
    )
      return 'outside the project';
    const identity = instructionIdentity(checked.stat, checked.real);
    budget.paths.push({ absolutePath: path, realPath: checked.real, identity });
    if (seen.has(identity)) return 'cycle or duplicate';
    seen.add(identity);
    if (checked.stat.size > SKILL_BOUNDS.includeBytes) return 'too large';
    const bytes = Number(checked.stat.size) + 1;
    if (bytes > budget.bytes) return 'too many includes';
    budget.bytes -= bytes;
    const read = readCheckedInstruction(checked, rule.jail, [], SKILL_BOUNDS.includeBytes);
    if (read.kind !== 'bytes') return read.reason === 'too_large' ? 'too large' : 'not found';
    const text = decodeInstructionText(read.bytes);
    if (text === undefined || text.trim() === '') return 'not text';
    const child = checkedInstructionSource({
      location: {
        layer: current.layer,
        path: localLabel(rule, path),
        depth: current.depth,
        aliases: [],
      },
      route: checked,
      rootKey: current.rootKey,
      bytes: read.bytes,
      text,
      linkRoot: rule.root,
    });
    if (child.kind !== 'source') return 'not found';
    return walk({ ...child, includedFrom: current.path }, text, path, depth + 1);
  }
  const tree = walk(source, body, rule?.file ?? '', 0);
  return tree.includes.size === 0 ? undefined : tree;
}

export function includedSources(tree: IncludeTree): InstructionSource[] {
  return [...tree.includes.values()].flatMap((child) =>
    typeof child === 'string' ? [] : [child.source, ...includedSources(child)],
  );
}

/** Keep the authorized input for later projection without retaining declined bytes. */
export function retainIncludedTree<T extends IncludeParent>(
  tree: IncludeTree<T>,
  isApproved: (source: InstructionSource) => boolean,
): IncludeTree<T> {
  const includes = new Map<number, IncludeTree<InstructionSource> | Reason>();
  for (const [line, child] of tree.includes) {
    includes.set(
      line,
      typeof child === 'string'
        ? child
        : isApproved(child.source)
          ? retainIncludedTree(child, isApproved)
          : 'not approved',
    );
  }
  return { ...tree, includes };
}

export function includeIssueCount(
  tree: IncludeTree,
  isApproved: (source: InstructionSource) => boolean,
): number {
  let issues = 0;
  for (const child of tree.includes.values()) {
    if (typeof child === 'string' || !isApproved(child.source)) issues++;
    else issues += includeIssueCount(child, isApproved);
  }
  return issues;
}

/** Keep each admitted target in its own model frame, after its immediate parent. */
export function projectIncludes(
  tree: IncludeTree,
  isApproved: (source: InstructionSource) => boolean,
): {
  model: InstructionSource['model'];
  tokens: number;
  children: InstructionSource[];
  incomplete?: true;
} {
  let incomplete = false;
  const children: InstructionSource[] = [];
  const model = sanitizeModelBoundText(
    tree.lines
      .map((line, index) => {
        const child = tree.includes.get(index);
        if (child === undefined) return line;
        const reason = typeof child === 'string' ? child : 'not approved';
        if (typeof child === 'string' || !isApproved(child.source)) {
          incomplete = true;
          return `[relavium: include not loaded: ${reason}]`;
        }
        const projected = projectIncludes(child, isApproved);
        if (projected.incomplete) incomplete = true;
        children.push(
          { ...child.source, model: projected.model, tokens: projected.tokens },
          ...projected.children,
        );
        return line;
      })
      .join('\n'),
  );
  return {
    model,
    tokens: estimateTextTokens(model.text),
    children,
    ...(incomplete ? { incomplete: true as const } : {}),
  };
}
