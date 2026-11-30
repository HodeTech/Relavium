import { dirname, isAbsolute, relative, sep } from 'node:path';

import { foldPathComponent, matchGlob, SKILL_BOUNDS } from '@relavium/shared';

import { workRootChain, type WorkRoot } from '../config/work-root.js';
import {
  discoverNestedInstructions,
  instructionLedgerPath,
  readNestedInstruction,
  type DiscoveredInstructionPath,
  type InstructionSource,
} from '../instructions/discover.js';

import { activeSource } from './active.js';
import type { ChatSkills } from './session.js';

const maxNewPerTouch = 4;
const touchBudgetReached = new Error('Scoped rule matching reached its work limit.');

export interface TouchActivation {
  readonly kind: 'rule' | 'instructions';
  readonly path: string;
}

interface NestedHint {
  readonly path: string;
  readonly ledgerPath: string;
}

/** Owned by the checked snapshot. A model reseat may reuse the directory cache. */
export class SkillTouches {
  readonly #startup: ReadonlySet<string>;
  readonly #directories = new Map<string, readonly NestedHint[]>();
  readonly #work: WorkRoot;
  readonly #home: string;
  readonly #extraFiles: readonly string[];

  constructor(work: WorkRoot, home: string, extraFiles: readonly string[]) {
    this.#work = work;
    this.#home = home;
    this.#extraFiles = extraFiles;
    this.#startup = new Set([...workRootChain(work).directories, work.root]);
  }

  async touch(
    actor: ChatSkills,
    canonical: string,
    sameTurn: boolean,
    signal: AbortSignal,
    admit: (sources: readonly InstructionSource[]) => Promise<ReadonlySet<InstructionSource>>,
    observePaths?: (paths: readonly DiscoveredInstructionPath[]) => void,
  ): Promise<{ limited: number; skipped: number; activated: readonly TouchActivation[] }> {
    const path = relative(this.#work.root, canonical).split(sep).join('/').normalize('NFC');
    if (
      this.#work.via === 'none' ||
      path === '' ||
      isAbsolute(path) ||
      path === '..' ||
      path.startsWith('../')
    )
      return { limited: 0, skipped: 0, activated: [] };
    signal.throwIfAborted();
    let remaining = maxNewPerTouch;
    let limited = 0;
    let work = 0;
    const activated: TouchActivation[] = [];
    const meter = () => {
      if (++work > SKILL_BOUNDS.touchWork) throw touchBudgetReached;
    };
    try {
      for (const entry of actor.inventory?.rules ?? []) {
        if (entry.status !== 'available' || entry.header.mode !== 'scoped') continue;
        const source = activeSource(entry);
        if (actor.isActiveOrStaged(source) || actor.isSuppressed(source)) continue;
        if (!entry.header.patterns.some((pattern) => matchGlob(pattern, path, meter))) continue;
        signal.throwIfAborted();
        const outcome = remaining > 0 ? actor.stageRule(entry, sameTurn) : 'limit';
        if (outcome === 'active') {
          remaining--;
          activated.push({ kind: 'rule', path: source.path });
        }
        if (outcome === 'limit') limited++;
      }
    } catch (cause) {
      if (cause !== touchBudgetReached) throw cause;
      limited++;
    }
    const nested = this.#nested(actor, canonical, path, remaining, signal, observePaths);
    const approved = await admit(nested.sources);
    signal.throwIfAborted();
    for (const source of approved) {
      const outcome = actor.stageNested(source, sameTurn);
      if (outcome === 'limit') limited++;
      if (outcome === 'active') activated.push({ kind: 'instructions', path: source.path });
    }
    return {
      limited: limited + nested.limited,
      skipped: nested.sources.length - approved.size,
      activated,
    };
  }

  #nested(
    actor: ChatSkills,
    canonical: string,
    path: string,
    remaining: number,
    signal: AbortSignal,
    observePaths: ((paths: readonly DiscoveredInstructionPath[]) => void) | undefined,
  ) {
    if (path.split('/').some((part) => ['node_modules', '.git'].includes(foldPathComponent(part))))
      return { sources: [], limited: 0 };
    const newDirectories: string[] = [];
    let directory = dirname(canonical);
    while (
      !this.#startup.has(directory) &&
      newDirectories.length < SKILL_BOUNDS.nestedDirectories
    ) {
      newDirectories.push(directory);
      directory = dirname(directory);
    }
    let limited = this.#startup.has(directory) ? 0 : 1;
    const sources: InstructionSource[] = [];
    for (const folder of newDirectories.reverse()) {
      signal.throwIfAborted();
      const known = this.#directories.get(folder);
      if (known !== undefined) {
        for (const hint of known) {
          if (actor.hasBody('nested_instruction', hint.ledgerPath)) continue;
          if (sources.length >= remaining) {
            limited++;
            continue;
          }
          const source = readNestedInstruction(
            this.#work,
            this.#home,
            hint.path,
            this.#extraFiles,
            (witness) => observePaths?.([witness]),
          );
          if (source !== undefined) sources.push(source);
        }
      } else if (this.#directories.size < SKILL_BOUNDS.visitedNames) {
        const found = discoverNestedInstructions(
          this.#work,
          this.#home,
          folder,
          this.#extraFiles,
          remaining - sources.length,
        );
        observePaths?.(found.paths);
        const files = found.files.filter((entry) => entry.kind === 'source');
        const checked = found.paths.flatMap(({ absolutePath, realPath }) => {
          if (realPath === undefined) return [];
          const relativePath = relative(this.#work.root, absolutePath).split(sep).join('/');
          return [{ path: relativePath, ledgerPath: instructionLedgerPath(relativePath) }];
        });
        if (sources.length + files.length >= remaining)
          limited += Math.max(0, checked.length - files.length);
        this.#directories.set(folder, checked);
        sources.push(...files);
      } else limited++;
    }
    return { sources, limited };
  }
}
