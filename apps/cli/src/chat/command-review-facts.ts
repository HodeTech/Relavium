/**
 * What the reviewer's gate needs to know about a command line ([ADR-0158](../../../../docs/decisions/0158-a-second-model-may-approve-what-auto-would-ask-and-can-never-refuse-or-grant.md)
 * sections 2 and 3, conditions 3 and 4): how many hard stops it matches, the one command that carries the stop, whether it is a command the
 * reviewer is never asked about, and the operands it removes.
 *
 * Pure and total over plain values, read from the same layer reading as {@link commandStop} so that the gate and the card agree on what a line is.
 * Everything here narrows: a line the reading cannot vouch for is a carve-out, never a guess.
 */
import { dirname, resolve, relative, isAbsolute, sep } from 'node:path';

import {
  machineWideEffect,
  plainRemoverOperands,
  pushesMirror,
  readStopLayers,
  temporaryRoots,
  type StopFacts,
} from './command-stops.js';

export interface CommandReviewFacts {
  /** How many hard stops the line matches: one per (command, stop) pair, and one more when the line was not read to its end. */
  readonly matchedStops: number;
  /** The one command that carries the stop, wrappers read through; the whole argv when no single command does. */
  readonly stopLayer: readonly string[];
  /** A command the reviewer is never put: a machine-wide effect, the removal of the project or something above it, `git push --mirror`, an unread tail, a moved directory. */
  readonly carveOut: boolean;
  /** For `outside`: every operand the command deletes (`rm`, `rmdir` only), as the argv gives it. Empty for any other program, so that it is never fit. */
  readonly removedOperands: readonly string[];
}

/** Directories that are the machine's own, below the top level, by name. A removal of one of these takes the system with it. */
const SYSTEM_DIRECTORIES: ReadonlySet<string> = new Set([
  '/usr/bin',
  '/usr/lib',
  '/usr/local',
  '/usr/sbin',
  '/usr/share',
  '/var/lib',
  '/var/log',
  '/private/etc',
  '/private/var',
  '/system/library',
  'c:\\windows\\system32',
  'c:\\program files',
  'c:\\program files (x86)',
  'c:\\programdata',
]);

/** The machine's own trees: a removal of anything AT or BELOW one of these is not put to the reviewer, whatever the person typed (ADR-0158 section 2). */
const SYSTEM_TREES: readonly string[] = [
  '/etc',
  '/usr',
  '/bin',
  '/sbin',
  '/boot',
  '/lib',
  '/lib64',
  '/dev',
  '/proc',
  '/sys',
  '/root',
  '/system',
  '/library',
  '/private/etc',
  '/var/lib',
  '/var/log',
  'c:\\windows',
  'c:\\program files',
  'c:\\program files (x86)',
  'c:\\programdata',
];

function within(root: string, path: string): boolean {
  const rel = relative(root, path);
  return rel === '' || (rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel));
}

/** A path with no parent but itself (the root of a drive) or whose parent has none: `/`, `/usr`, `C:\`, `C:\Windows`. */
function isTopLevel(path: string): boolean {
  const parent = dirname(path);
  return parent === path || dirname(parent) === parent;
}

/** Whether removing `operand` takes the project root, something above it, the home folder or a system directory (ADR-0158 section 2). */
function removesTooMuch(operand: string, facts: StopFacts, home: string | undefined): boolean {
  let expanded = operand;
  if (operand.startsWith('~')) {
    // `~` and `~/x` are the person's home; `~other` names someone else's, which cannot be read here.
    if (home === undefined || (operand !== '~' && !operand.startsWith('~/'))) return true;
    expanded = `${home}${operand.slice(1)}`;
  }
  const base = facts.cwd === '' ? facts.workRoot : facts.cwd;
  const absolute = resolve(base, expanded);
  const roots = [facts.workRoot, ...facts.authorisedRoots].map((root) => resolve(root));
  if (roots.some((root) => within(absolute, root))) return true;
  if (home !== undefined && within(absolute, resolve(home))) return true;
  if (isTopLevel(absolute)) return true;
  const lowered = absolute.toLowerCase();
  if (SYSTEM_DIRECTORIES.has(lowered)) return true;
  if (SYSTEM_TREES.some((tree) => within(tree, lowered))) return true;
  return temporaryRoots(facts).some((root) => relative(root, absolute) === '');
}

/**
 * Read a command line for the reviewer's gate. `facts` is what the classifier measured the line against; `home` is the person's home folder
 * (`undefined` when unknown, which makes every `~` operand a carve-out).
 */
export function commandReviewFacts(
  argv: readonly string[],
  facts: StopFacts,
  home: string | undefined,
): CommandReviewFacts {
  const { layers, truncated } = readStopLayers(argv, facts);
  const carrying = layers.filter((layer) => layer.stops.size > 0);
  const matchedStops =
    (truncated ? 1 : 0) + carrying.reduce((sum, layer) => sum + layer.stops.size, 0);
  const only = matchedStops === 1 && carrying.length === 1 ? carrying[0] : undefined;
  const removed =
    only !== undefined && only.stops.has('outside') ? (plainRemoverOperands(only.argv) ?? []) : [];
  const carveOut =
    truncated ||
    layers.some(
      (layer) => layer.moved || machineWideEffect(layer.argv) || pushesMirror(layer.argv),
    ) ||
    (only !== undefined && removed.some((operand) => removesTooMuch(operand, only.facts, home)));
  return {
    matchedStops,
    stopLayer: only?.argv ?? argv,
    carveOut,
    removedOperands: removed,
  };
}
