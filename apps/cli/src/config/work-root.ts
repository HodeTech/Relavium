import { createHash } from 'node:crypto';
import { lstatSync } from 'node:fs';
import { dirname, join, parse, resolve, sep } from 'node:path';

import { foldPathComponent } from '@relavium/shared';

import { canonicalProjectPath, findProjectConfigDir, projectPathIsAllowed } from './paths.js';

const MAX_ROOT_DIRS = 64;
const MAX_CHAIN_DIRS = 32;

export interface WorkRoot {
  readonly root: string;
  readonly cwd: string;
  readonly via: 'git' | 'relavium' | 'cwd' | 'none';
  readonly key: string;
}

function policyParts(path: string): readonly string[] {
  const root = parse(path).root;
  const tail = path.slice(root.length).split(sep).filter(Boolean);
  return [root.toLowerCase(), ...tail.map((component) => foldPathComponent(component))];
}

/** Conservative root comparison for home boundaries and policy names. */
export function isAtOrBelowPolicyRoot(root: string, path: string): boolean {
  const candidate = policyParts(path);
  return policyParts(root).every((part, index) => part === candidate[index]);
}

function workRoot(root: string, cwd: string, via: WorkRoot['via']): WorkRoot {
  const key = createHash('sha256')
    .update('relavium-instruction-root-v1\0')
    .update(root)
    .digest('hex');
  return { root, cwd, via, key };
}

/** Instructions, Notes and skills share this root. The retired command grants' housekeeping keeps its own root (`projectStateRoot`). */
export function resolveWorkRoot(cwd: string, home: string): WorkRoot {
  const requested = resolve(cwd);
  const start = canonicalProjectPath(requested);
  const physicalHome = canonicalProjectPath(home);
  if (physicalHome === undefined) return workRoot(requested, requested, 'none');
  if (start === undefined) return workRoot(requested, requested, 'cwd');
  if (
    dirname(start) === start ||
    isAtOrBelowPolicyRoot(start, physicalHome) ||
    !projectPathIsAllowed(start, home)
  )
    return workRoot(start, start, 'none');

  let current = start;
  try {
    for (let visited = 0; visited < MAX_ROOT_DIRS; visited += 1) {
      if (isAtOrBelowPolicyRoot(current, physicalHome)) break;
      const marker = lstatSync(join(current, '.git'), { throwIfNoEntry: false });
      if (marker?.isDirectory() === true || marker?.isFile() === true)
        return workRoot(current, start, 'git');
      const parent = dirname(current);
      if (parent === current) break;
      current = parent;
    }
    const config = findProjectConfigDir(start, home, MAX_ROOT_DIRS);
    if (config !== undefined && !isAtOrBelowPolicyRoot(dirname(config), physicalHome))
      return workRoot(dirname(config), start, 'relavium');
  } catch {
    // Failed ancestry cannot confer a broader project root.
  }
  return workRoot(start, start, 'cwd');
}

/** Return the root-to-cwd chain, retaining the closest directories when the limit is reached. */
export function workRootChain(root: WorkRoot): {
  readonly directories: readonly string[];
  readonly cut: boolean;
} {
  if (root.via === 'none') return { directories: [], cut: false };
  const closest: string[] = [];
  let current = root.cwd;
  for (let count = 0; count < MAX_CHAIN_DIRS; count += 1) {
    closest.push(current);
    if (current === root.root) return { directories: closest.reverse(), cut: false };
    current = dirname(current);
  }
  return { directories: closest.reverse(), cut: true };
}
